# Plain Ubuntu, not a CUDA base image — PaddleOCR-VL runs on CPU here
# deliberately (see inference.py). Running the much lighter of the two
# models on CPU keeps it on a plain compute instance type (ml.m5.xlarge by
# default — see deploy_endpoint.py), which has its own separate service
# quota from ml.g5.xlarge — avoids contending with medgemma for the same
# capped GPU-instance quota entirely, rather than waiting on an increase.
FROM ubuntu:22.04

# libgomp1 (GNU OpenMP runtime) is a real native dependency of paddle's
# compiled core (libpaddle.so) regardless of CPU or GPU build — confirmed
# from a real deploy failure: `ImportError: libgomp.so.1: cannot open
# shared object file`.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/program

# CPU build (`paddlepaddle`), not `paddlepaddle-gpu` — a GPU-linked wheel
# expects CUDA to be present and may not import cleanly on a CPU-only
# instance with no GPU/driver at all. Plain PyPI, no special index needed
# (unlike the GPU build, which required PaddlePaddle's own cu126 index).
RUN pip3 install --no-cache-dir paddlepaddle==3.2.0

# paddleocr[doc-parser] (not plain paddleocr) is required specifically for
# the PaddleOCR-VL pipeline — confirmed from a real deploy failure:
# `PaddleOCR-VL-1.6 requires additional dependencies` /
# `paddlex.utils.deps.DependencyError` at pipeline creation without it.
# TODO: pin the exact paddleocr version too once this has been run
# end-to-end on CPU.
RUN pip3 install --no-cache-dir \
    "paddleocr[doc-parser]" \
    pillow \
    numpy \
    flask \
    gunicorn

COPY inference.py .

# TODO: warm the PaddleOCR-VL model cache into the image at build time
# (e.g. run a throwaway `pipeline.predict()` here) so cold start doesn't
# also pay for a first-time weights download.

# SageMaker's container contract: serve on 8080, respond to GET /ping and
# POST /invocations. Standalone single-model endpoint, not a pipeline — no
# port-binding requirements.
EXPOSE 8080

# --timeout 900, not 180: the medgemma container hit a real gunicorn
# worker-timeout SIGKILL on a fresh instance because its weights aren't
# baked into the image and a first-time download took longer than 180s —
# same risk applies here regardless of CPU vs GPU.
ENTRYPOINT ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--timeout", "900", "inference:app"]
