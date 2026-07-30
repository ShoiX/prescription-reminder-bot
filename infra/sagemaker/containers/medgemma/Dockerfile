# Matches the paddleocr-vl container's base for consistency; torch bundles
# its own CUDA runtime via pip deps regardless, so this isn't as strict a
# requirement here as it is for paddlepaddle-gpu. bfloat16 needs compute
# capability >= 8.0 (Ampere+), matching the ml.g5.* instance type used in
# deploy_endpoint.py.
FROM nvidia/cuda:12.6.2-runtime-ubuntu22.04

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/program

# transformers>=4.50.0 is required for Gemma 3 / MedGemma support.
# accelerate is required for device_map="auto" in inference.py.
# pillow is required too — confirmed from a real deploy failure:
# AutoProcessor.from_pretrained needs to construct MedGemma's image
# sub-processor even though we only ever send text (it's a multimodal
# model's combined processor), and errors with "Missing optional
# dependencies: torchvision, Pillow" without one of the two installed.
# Pillow is the lighter of the two documented options.
# TODO: pin torch/transformers versions too once this has been run
# end-to-end.
RUN pip3 install --no-cache-dir \
    torch \
    "transformers>=4.50.0" \
    accelerate \
    pillow \
    flask \
    gunicorn

COPY inference.py .

# TODO: bake the model weights into the image at build time (needs HF_TOKEN
# as a build secret, since google/medgemma-4b-it is gated) so cold start
# doesn't also pay for a first-time weights download from the Hub.

# SageMaker's container contract: serve on 8080, respond to GET /ping and
# POST /invocations. Standalone single-model endpoint, not a pipeline — no
# port-binding requirements.
EXPOSE 8080

# --timeout 900, not 180: confirmed from a real deploy failure —
# gunicorn's own worker-timeout killed the worker (SIGKILL) mid-model-load
# on a fresh instance, since weights aren't baked into the image and a
# first-time ~8GB download from the Hub took longer than 180s. Not an OOM
# despite gunicorn's generic "perhaps out of memory?" log line — no CUDA/
# memory exception preceded the kill, just the timeout. 900s gives
# generous headroom for a slow first download; only costs anything on a
# fresh/cold instance, not on an already-warm one.
ENTRYPOINT ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--timeout", "900", "inference:app"]
