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
import logging
import os

import numpy as np
import paddle
from flask import Flask, request, jsonify
from paddleocr import PaddleOCRVL
from PIL import Image

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("paddleocr-vl")

app = Flask(__name__)

_pipeline = None


def _assert_gpu_available():
    """Refuses to serve on CPU, and logs why the GPU is missing when it is.

    The same guard as the medgemma container, for the same reason: paddle
    falls back to CPU silently when CUDA isn't usable. That failure is
    invisible — health checks pass, results are correct — and only shows up
    as latency nobody is watching. On this model it is the difference
    between seconds and a measured 423 seconds per page.

    The most likely cause of a miss here is a CUDA/driver version mismatch
    (a paddlepaddle-gpu wheel built against a newer CUDA than the host
    driver), so the compiled-CUDA version is logged alongside the device
    count to make that immediately diagnosable.
    """
    compiled_with_cuda = paddle.device.is_compiled_with_cuda()

    try:
        device_count = paddle.device.cuda.device_count() if compiled_with_cuda else 0
        probe_error = None
    except Exception as exc:  # noqa: BLE001 - the whole point is to report it
        device_count = 0
        probe_error = repr(exc)

    device_name = None
    if device_count:
        try:
            device_name = paddle.device.cuda.get_device_properties(0).name
        except Exception as exc:  # noqa: BLE001
            probe_error = repr(exc)

    log.info(
        "gpu check: paddle=%s compiled_with_cuda=%s cuda_version=%s devices=%s "
        "name=%s probe_error=%s LD_LIBRARY_PATH=%s",
        paddle.__version__,
        compiled_with_cuda,
        paddle.version.cuda(),
        device_count,
        device_name,
        probe_error,
        os.environ.get("LD_LIBRARY_PATH"),
    )

    if not compiled_with_cuda or device_count == 0:
        raise RuntimeError(
            "CUDA is not available - refusing to load PaddleOCR-VL on CPU. "
            f"paddle={paddle.__version__} compiled_with_cuda={compiled_with_cuda} "
            f"cuda_version={paddle.version.cuda()} devices={device_count} "
            f"probe_error={probe_error}. Check that the paddlepaddle-gpu wheel's "
            "CUDA version matches the host driver, and that the endpoint's "
            "instance type is a GPU type."
        )


def _load_model():
    global _pipeline
    if _pipeline is None:
        _assert_gpu_available()

        # device="gpu": PaddleOCR-VL is a 0.9B autoregressive
        # vision-language model that generates markdown token by token, not
        # a classic detect+recognise OCR pipeline. It was run on CPU
        # originally on the assumption that "much lighter than MedGemma"
        # meant light enough — measurement disagreed, at 423 seconds per
        # page on 4 vCPUs.
        #
        # There is no CUDA conflict to worry about here: the one that
        # killed the old merged single-container design was paddle and
        # torch sharing a process, and this container has always been
        # standalone.
        _pipeline = PaddleOCRVL(device="gpu")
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
