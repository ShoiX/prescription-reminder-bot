"""SageMaker inference server for the MedGemma endpoint.

This is a standalone endpoint, independent from the PaddleOCR-VL endpoint
(see infra/sagemaker/README.md for why these are two separate
endpoints/processes rather than one shared container).

Contract:
  - GET  /ping         -> 200 once the model is loaded.
  - POST /invocations  -> accepts application/json {"raw_text": "<ocr text>"}
                           (parser-worker feeds it the paddleocr-vl
                           endpoint's own async output object directly —
                           same content-type, no transformation needed),
                           returns application/json matching
                           packages/shared-schemas/src/model-output.schema.js's
                           envelope exactly:
                             {"status": "ok", "medications": [{"medicine": "...", "schedule": {...}}, ...]}
                             {"status": "no_sig_found", "reason": "..."}
                             {"status": "unreadable", "reason": "..."}
                           `medications` is an array, not a single object —
                           one prescription photo commonly lists more than
                           one drug. Each entry gets its own medicine name
                           and schedule; a medication that can't be read
                           confidently is left out of the array rather than
                           guessed (see SIG_SYSTEM_PROMPT).
"""

import json
import logging
import os
import re

import torch
from flask import Flask, request, jsonify
from transformers import AutoModelForImageTextToText, AutoProcessor

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("medgemma")

app = Flask(__name__)

# Pinned deliberately, not env-configurable — see CLAUDE.md's note on why
# MedGemma 4B (not 27B) was chosen. Swapping the model here should be a
# reviewed code change, not a runtime config flip.
MODEL_ID = "google/medgemma-4b-it"

SIG_SYSTEM_PROMPT = """You convert medication instructions (sig) into structured JSON. A single prescription commonly lists more than one medication — extract every medication you can confidently read, not just the first one.

First, check the input:
- If the text contains no recognizable medication dosing instruction at all (e.g. it's
  blank, random OCR noise, a doctor's letterhead, patient demographics, or unrelated
  text), respond with: {"status": "no_sig_found", "reason": "<brief reason>"}
- If the text clearly contains prescription content but none of it can be parsed
  confidently (e.g. entirely illegible or garbled), respond with:
  {"status": "unreadable", "reason": "<brief reason>"}
- Otherwise, respond with:
  {"status": "ok", "medications": [{"medicine": "...", "schedule": {...}}, ...]}
  — one entry per medication you can confidently read. If the prescription lists
  several medications but only some are legible, include only the legible ones.

Each medication entry:
{
  "medicine": "<drug name and strength as written, e.g. 'Amoxicillin 500mg'>",
  "schedule": {
    "kind": "fixed_times" | "every_x_hours" | "as_needed",
    "times": ["HH:MM", ...],
    "interval_hours": int,
    "anchor": "HH:MM",
    "duration": {"kind": "days"|"doses"|"ongoing", "value": int},
    "dose": {"amount": number, "unit": string},
    "food": "before_meal" | "after_meal" | "with_food" | null
  }
}

Rules:
- BID = 2 times/day (08:00, 20:00). TID = 3. QID = 4.
- PRN = as_needed, no times.
- Do not guess a medicine name, dose, frequency, or duration that isn't actually
  present in the text. Uncertainty about a specific medication means leaving it out
  of the array, not a best-effort guess.
- Output ONLY the JSON object. No explanation outside it, no markdown fences.

Examples:
sig: "Amoxicillin 500mg 1 tab PO BID x 7 days"
{"status":"ok","medications":[{"medicine":"Amoxicillin 500mg","schedule":{"kind":"fixed_times","times":["08:00","20:00"],"duration":{"kind":"days","value":7},"dose":{"amount":1,"unit":"tablet"},"food":null}}]}

sig: "Amoxicillin 500mg 1 tab PO BID x 7 days\\nIbuprofen 400mg 1 tab PO PRN pain"
{"status":"ok","medications":[{"medicine":"Amoxicillin 500mg","schedule":{"kind":"fixed_times","times":["08:00","20:00"],"duration":{"kind":"days","value":7},"dose":{"amount":1,"unit":"tablet"},"food":null}},{"medicine":"Ibuprofen 400mg","schedule":{"kind":"as_needed","dose":{"amount":1,"unit":"tablet"},"food":null}}]}

sig: "Patient: Juan Dela Cruz, DOB 03/14, Rm 204B"
{"status":"no_sig_found","reason":"text is patient demographic info, not a dosing instruction"}

sig: "1 t-- q_h x ? day"
{"status":"unreadable","reason":"dose amount and frequency are illegible"}
"""

_model = None
_processor = None

_JSON_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


def _assert_gpu_available():
    """Refuses to serve on CPU, and logs why the GPU is missing when it is.

    This exists because of a real, expensive failure: the endpoint was
    deployed on an instance type its region does not offer, came up
    InService, passed health checks, and answered every request correctly —
    on CPU, at roughly 22 minutes per inference instead of seconds, while
    billing at GPU rates. Nothing in the logs said so. It took a CloudWatch
    dashboard showing GPUUtilization flat at 0.0 to notice.

    `torch.cuda.is_available()` is not enough on its own: it catches and
    discards the underlying exception, so it tells you *that* there is no
    GPU and never *why*. Calling `torch.cuda.init()` directly surfaces the
    real error (driver mismatch, no device, broken CUDA libs), which is the
    difference between a five-minute fix and another afternoon of guessing.

    Raising here means the container fails its /ping health check and the
    deploy visibly fails. A deploy that fails is obvious; one that quietly
    runs hundreds of times slower is not.
    """
    try:
        torch.cuda.init()
        init_error = None
    except Exception as exc:  # noqa: BLE001 - the whole point is to report it
        init_error = repr(exc)

    available = torch.cuda.is_available()
    device_count = torch.cuda.device_count() if available else 0
    device_name = torch.cuda.get_device_name(0) if device_count else None
    capability = torch.cuda.get_device_capability(0) if device_count else None

    log.info(
        "gpu check: torch=%s cuda_build=%s available=%s devices=%s name=%s "
        "capability=%s init_error=%s LD_LIBRARY_PATH=%s",
        torch.__version__,
        torch.version.cuda,
        available,
        device_count,
        device_name,
        capability,
        init_error,
        os.environ.get("LD_LIBRARY_PATH"),
    )

    if not available:
        raise RuntimeError(
            "CUDA is not available - refusing to load MedGemma on CPU. "
            f"torch={torch.__version__} cuda_build={torch.version.cuda} "
            f"init_error={init_error}. Check that the endpoint's instance "
            "type is a GPU type actually offered in this region: a service "
            "quota existing for a type does not mean the region has it."
        )


def _load_model():
    global _model, _processor
    # Check both, not just _model — confirmed from a real deploy failure:
    # if the model load succeeds but the processor load then fails, _model
    # is left non-None, and a naive `if _model is None` guard would skip
    # retrying on every subsequent call, permanently returning a None
    # _processor until the container restarts.
    if _model is None or _processor is None:
        _assert_gpu_available()

        # google/medgemma-4b-it is a gated model on Hugging Face — HF_TOKEN
        # (with the Health AI Developer Foundation terms accepted for that
        # account) must be set in the container environment, see
        # deploy_endpoint.py / README.md.
        #
        # bfloat16, NOT float16 — even though this runs on ml.g4dn.2xlarge
        # (T4, Turing cc 7.5) where bf16 is emulated rather than native.
        #
        # Confirmed from a real deploy: fp16 was tried first, on the
        # reasoning that a pre-Ampere card should use the dtype it supports
        # natively. The endpoint came up, the GPU was genuinely used (86%
        # utilisation), inference took 62s — and the model returned text
        # that wasn't valid JSON, so every request fell through to the
        # "unreadable" fallback below. Gemma is trained in bf16 and is
        # numerically unstable in fp16: the narrower exponent range
        # produces garbage logits. Emulated-but-correct beats
        # native-but-wrong.
        #
        # Roughly 8GB either way, comfortably inside the T4's 16GB. If this
        # endpoint ever moves to an Ampere-or-newer card (A10G/L4), bf16
        # becomes native and this gets faster for free — no code change.
        model_kwargs = dict(torch_dtype=torch.bfloat16, device_map="auto")
        _model = AutoModelForImageTextToText.from_pretrained(MODEL_ID, **model_kwargs)
        _processor = AutoProcessor.from_pretrained(MODEL_ID)
    return _model, _processor


def _strip_markdown_fence(text):
    """Defensive only — the prompt forbids fences, but models don't always comply."""
    return _JSON_FENCE_RE.sub("", text).strip()


@app.get("/ping")
def ping():
    _load_model()
    return "", 200


@app.post("/invocations")
def invocations():
    if request.content_type != "application/json":
        return jsonify(error=f"unsupported content type: {request.content_type}"), 415

    body = request.get_json(silent=True) or {}
    raw_text = body.get("raw_text")
    if raw_text is None:
        return jsonify(error="missing 'raw_text' field"), 400

    model, processor = _load_model()

    messages = [
        {"role": "system", "content": [{"type": "text", "text": SIG_SYSTEM_PROMPT}]},
        {"role": "user", "content": [{"type": "text", "text": raw_text}]},
    ]

    inputs = processor.apply_chat_template(
        messages,
        add_generation_prompt=True,
        tokenize=True,
        return_dict=True,
        return_tensors="pt",
    ).to(model.device)
    input_len = inputs["input_ids"].shape[-1]

    with torch.inference_mode():
        # 1024, not 512 — a prescription with several medications needs
        # more room than the single-schedule case this was originally sized
        # for. Untested at this new size; revisit if real multi-medication
        # output gets truncated before the closing brace.
        generation = model.generate(**inputs, max_new_tokens=1024, do_sample=False)
        generation = generation[0][input_len:]

    response_text = processor.decode(generation, skip_special_tokens=True)

    # This container only guards against non-JSON model output. Validating
    # the envelope shape itself (status enum, schedule fields) is
    # parser-worker's job against shared-schemas/src/model-output.schema.js
    # — not duplicated here.
    try:
        envelope = json.loads(_strip_markdown_fence(response_text))
    except json.JSONDecodeError:
        envelope = {"status": "unreadable", "reason": "model did not return valid JSON"}

    return jsonify(envelope)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
