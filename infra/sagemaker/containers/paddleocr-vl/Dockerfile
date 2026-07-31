# CUDA base image — PaddleOCR-VL runs on GPU (see inference.py). Matches
# the medgemma container's base and, critically, the 12.6 driver SageMaker's
# GPU hosts run: a CUDA build newer than the host driver makes the GPU
# silently unavailable, which is exactly how medgemma spent a day running on
# CPU at GPU prices.
#
# This was CPU-only until it was measured: PaddleOCR-VL is a 0.9B
# autoregressive vision-language model, not a classic detect+recognise OCR
# pipeline, and generating markdown token-by-token on 4 vCPUs took a
# confirmed 423 seconds per page. The original CPU choice was made to avoid
# contending with medgemma for one capped GPU quota — but ml.g4dn.xlarge and
# ml.g4dn.2xlarge have separate quotas (2 each), so the two endpoints can
# both be on GPU without competing.
FROM nvidia/cuda:12.6.2-runtime-ubuntu22.04

# libgomp1 (GNU OpenMP runtime) is a real native dependency of paddle's
# compiled core (libpaddle.so) regardless of CPU or GPU build — confirmed
# from a real deploy failure: `ImportError: libgomp.so.1: cannot open
# shared object file`.
#
# gcc/g++/python3-dev are needed at RUNTIME: paddle's cpp_extension can
# compile operators on demand (the CPU logs already warned "No ccache
# found. Please be aware that recompiling all source files may be
# required"). The medgemma container hit the equivalent failure with
# triton — "RuntimeError: Failed to find C compiler" — which only surfaced
# on the first real GPU inference, long after health checks passed.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip python3-dev gcc g++ libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/program

# paddlepaddle-gpu from PaddlePaddle's own cu126 index — the GPU wheels are
# not on plain PyPI, and the CUDA version must match the host driver (12.6).
# Same failure mode as medgemma's torch: a cu13x build against a 12.6
# driver reports no GPU at all, and paddle would fall back to CPU silently.
RUN pip3 install --no-cache-dir paddlepaddle-gpu==3.2.0 \
    -i https://www.paddlepaddle.org.cn/packages/stable/cu126/

# paddleocr[doc-parser] (not plain paddleocr) is required specifically for
# the PaddleOCR-VL pipeline — confirmed from a real deploy failure:
# `PaddleOCR-VL-1.6 requires additional dependencies` /
# `paddlex.utils.deps.DependencyError` at pipeline creation without it.
# TODO: pin the exact paddleocr version too once this has been run
# end-to-end on GPU.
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
# same risk applies here.
ENTRYPOINT ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--timeout", "900", "inference:app"]
