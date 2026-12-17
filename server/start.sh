#!/bin/sh
# Starts the model server (private, port 8080) and the public gateway (port $PORT).
set -e
/app/llama-server -hf "$MODEL_HF" --host 127.0.0.1 --port 8080 \
  --ctx-size "${CTX_SIZE:-8192}" --threads "${THREADS:-$(nproc)}" --jinja --alias local &
exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-7860}" --proxy-headers
