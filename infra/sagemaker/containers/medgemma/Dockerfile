# Matches the paddleocr-vl container's base for consistency; torch bundles
# its own CUDA runtime via pip deps regardless, so this isn't as strict a
# requirement here as it is for paddlepaddle-gpu.
#
# Dtype note: this runs on ml.g4dn.2xlarge (T4, Turing, compute capability
# 7.5), where bf16 is emulated rather than native — but inference.py still
# uses bfloat16, because Gemma produces garbage in fp16. See the dtype
# comment there; it was tried the other way round first and the model
# returned unparseable JSON on every request.
FROM nvidia/cuda:12.6.2-runtime-ubuntu22.04

# gcc/g++/python3-dev are needed at RUNTIME, not just build time. Confirmed
# from a real deploy failure: triton (PyTorch's GPU kernel compiler)
# JIT-compiles CUDA kernels on the first inference and shells out to a C
# compiler to do it, failing with "RuntimeError: Failed to find C compiler"
# on a *-runtime base image. The model loads fine and /ping passes — the
# error only surfaces on the first real request, and only on GPU, since the
# CPU path never reaches triton at all.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip python3-dev gcc g++ \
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
# TODO: pin the transformers version once this has been run end-to-end.
# torch's CUDA variant is now constrained via the index URL below, which
# was the part that actually mattered.

# torch MUST come from the cu126 index, not plain PyPI. Confirmed from a
# real deploy failure: unpinned `pip install torch` resolved to
# 2.13.0+cu130 (built against CUDA 13.0), while SageMaker's GPU hosts run a
# CUDA 12.6 driver (reported as "found version 12060"). torch then refuses
# the GPU entirely -- `torch.cuda.is_available()` returns False with
# "The NVIDIA driver on your system is too old" -- and `device_map="auto"`
# silently places the model on CPU. The endpoint still passes health checks
# and returns correct results, at roughly 22 minutes per inference instead
# of seconds, while billing at GPU rates.
#
# The index URL is the fix, not a version pin: it guarantees a CUDA 12.x
# build regardless of which torch release is current. Deliberately left
# unpinned so this keeps resolving as the cu126 index moves forward; pin an
# exact version here if reproducible builds matter more than that.
RUN pip3 install --no-cache-dir --index-url https://download.pytorch.org/whl/cu126 torch

RUN pip3 install --no-cache-dir \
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
