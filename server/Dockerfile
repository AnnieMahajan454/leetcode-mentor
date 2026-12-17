# Mentor API: llama.cpp model server + the FastAPI gateway in one container.
# Works on Hugging Face Spaces (Docker, free CPU) and on any machine with Docker.
FROM ghcr.io/ggml-org/llama.cpp:server

RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv curl \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py start.sh ./
RUN chmod +x start.sh

# Defaults: a small open code model that fits a free 2-vCPU / 16 GB machine.
ENV MODEL_HF="Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF:Q4_K_M" \
    MODEL_NAME="mentor-qwen2.5-coder-1.5b" \
    CTX_SIZE=8192 \
    UPSTREAM_URL="http://127.0.0.1:8080/v1" \
    PORT=7860 \
    LLAMA_CACHE=/srv/models \
    HOME=/srv

# Hugging Face Spaces runs containers as user 1000.
RUN mkdir -p /srv/models && chown -R 1000:1000 /srv
USER 1000

EXPOSE 7860
ENTRYPOINT ["/srv/start.sh"]
