"""SageMaker inference server for the PaddleOCR-VL endpoint.

This is a standalone endpoint, independent from the MedGemma endpoint (see
infra/sagemaker/README.md for why these are two separate endpoints/processes
rather than one shared container — a merged single-container version hit a
real, confirmed CUDA conflict between paddlepaddle-gpu and torch).

Contract:
  - GET  /ping         -> 200 once the model is loaded.
  - POST /invocations  -> accepts image/jpeg or image/png, returns
                           application/json: {"raw_text": "<ocr text>"}.
                           parser-worker feeds this straight into the
                           medgemma endpoint as its request body — same
                           content-type, no transformation needed. In fact
                           this endpoint's own async output S3 object can be
                           reused directly as the medgemma endpoint's async
                           input location.
"""

import io

import numpy as np
from flask import Flask, request, jsonify
from paddleocr import PaddleOCRVL
from PIL import Image

app = Flask(__name__)

_pipeline = None


def _load_model():
    global _pipeline
    if _pipeline is None:
        # device="cpu" deliberately — PaddleOCR-VL is much lighter than
        # MedGemma, and running it on CPU (a plain ml.m5.* instance, not a
        # GPU one — see deploy_endpoint.py) puts it on a separate service
        # quota from MedGemma's ml.g5.xlarge, so the two endpoints don't
        # contend for the same capped GPU-instance quota. Not related to
        # the earlier CUDA-fork conflict that affected the old merged
        # single-container design — this container never shared a process
        # with torch/MedGemma in the first place, GPU would be equally safe
        # here now; CPU is purely a quota/cost choice.
        _pipeline = PaddleOCRVL(device="cpu")
    return _pipeline


@app.get("/ping")
def ping():
    _load_model()
    return "", 200


@app.post("/invocations")
def invocations():
    content_type = request.content_type or ""
    if not content_type.startswith("image/"):
        return jsonify(error=f"unsupported content type: {content_type}"), 415

    image = Image.open(io.BytesIO(request.get_data())).convert("RGB")
    image_array = np.array(image)

    pipeline = _load_model()
    results = pipeline.predict(image_array)

    # `result.json["res"]["rec_texts"]` (the general OCR pipeline's shape)
    # doesn't exist on PaddleOCR-VL's result object — confirmed from a real
    # deploy failure: no error, just a silently empty raw_text, since the
    # dict .get() chain masked the wrong-key assumption instead of raising.
    # PaddleOCR-VL is a document-parsing pipeline; its extracted text lives
    # under `result.markdown["markdown_texts"]` instead (same attribute
    # shape as its sibling PP-StructureV3 pipeline).
    text_chunks = []
    for result in results:
        markdown_texts = result.markdown.get("markdown_texts", "")
        if isinstance(markdown_texts, list):
            text_chunks.extend(chunk for chunk in markdown_texts if chunk)
        elif markdown_texts:
            text_chunks.append(markdown_texts)

    return jsonify(raw_text="\n".join(text_chunks))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
