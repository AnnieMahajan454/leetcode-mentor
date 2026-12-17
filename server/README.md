---
title: Mentor API
colorFrom: gray
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
license: mit
short_description: Self-hosted open-model API for LeetCode Mentor
---

# Mentor API

Your own AI API for LeetCode Mentor. It runs an **open-source code model** (Qwen2.5-Coder 1.5B by default) with **llama.cpp**, behind a small **FastAPI** gateway. No Gemini, OpenAI or Anthropic account or key is involved: the model runs on a machine you control.

```
LeetCode Mentor ──HTTPS + your key──▶ gateway (app.py) ──▶ llama.cpp server ──▶ Qwen2.5-Coder (GGUF, Q4)
                                       keys, rate limit,      private port 8080
                                       CORS, size limits
```

**What the gateway adds on top of the model server**
- OpenAI-compatible `POST /v1/chat/completions` (streaming and JSON), `GET /v1/models`, `GET /health`, docs at `/docs`
- API keys (`MENTOR_API_KEYS`), checked in constant time
- Per-key rate limit (`RATE_LIMIT_PER_MIN`, default 20), body size limit and an output-token cap
- The model is pinned server-side, and unknown request fields are dropped
- CORS only for Chrome extensions, `*.github.io` and localhost
- Structured output: `response_format: json_schema` is passed to llama.cpp, which turns it into a grammar, so even a small model returns valid JSON for traces, scorecards and plans
- Tool calling for the "past submissions" agent (llama.cpp `--jinja` with Qwen's chat template)

## Option A: free hosting on Hugging Face Spaces

1. Create a free account at [huggingface.co](https://huggingface.co) and click **New Space**.
2. Name it (e.g. `mentor-api`), choose **Docker** → **Blank**, hardware **CPU basic (free)**, then **Create Space**.
3. Open **Files → Add file → Upload files** and upload everything in this folder: `Dockerfile`, `app.py`, `start.sh`, `requirements.txt`, `README.md`.
4. Open **Settings → Variables and secrets → New secret**. Name: `MENTOR_API_KEYS`. Value: a key you make up, e.g. `lm_` followed by 30 random letters and digits.
5. Wait for the build and the first model download (a few minutes). `https://<your-username>-mentor-api.hf.space/health` should show `"model_ready": true`.
6. In LeetCode Mentor go to **Settings → Model provider → My own API**, paste the URL and the key, then click **Test connection**.

Free Spaces sleep after a period without traffic. The first request after that wakes the Space, which takes about a minute.

## Option B: your own computer with Docker

```bash
cd server
cp .env.example .env        # then put your own key in MENTOR_API_KEYS
docker compose up --build
```

API URL: `http://localhost:7860`.

## Option C: your own computer with Ollama (no Docker)

```bash
# 1. Install Ollama from ollama.com, then:
ollama pull qwen2.5-coder:1.5b
# 2. Start the gateway in front of it
cd server
pip install -r requirements.txt
MENTOR_API_KEYS=lm_yourkey UPSTREAM_URL=http://127.0.0.1:11434/v1 UPSTREAM_MODEL=qwen2.5-coder:1.5b uvicorn app:app --port 7860
```

On Windows PowerShell, set the variables first: `$env:MENTOR_API_KEYS="lm_yourkey"; $env:UPSTREAM_URL="http://127.0.0.1:11434/v1"; $env:UPSTREAM_MODEL="qwen2.5-coder:1.5b"`, then run `uvicorn app:app --port 7860`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MENTOR_API_KEYS` | (required) | Comma-separated keys allowed to call the API |
| `MODEL_HF` | `Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF:Q4_K_M` | Model llama.cpp downloads (Docker only) |
| `MODEL_NAME` | `mentor-qwen2.5-coder-1.5b` | Name the API reports |
| `UPSTREAM_URL` | `http://127.0.0.1:8080/v1` | OpenAI-compatible model server behind the gateway |
| `UPSTREAM_MODEL` | `local` | Model name sent upstream (needed for Ollama) |
| `RATE_LIMIT_PER_MIN` | `20` | Requests per minute per key |
| `MAX_TOKENS` | `2048` | Output-token cap per request |
| `CTX_SIZE` | `8192` | Context window for llama.cpp |

## Honest limits

- A 1.5B model on a free 2-vCPU machine is **much slower and weaker** than Gemini: expect a few words per second, and simpler explanations. A 3B model (`MODEL_HF=Qwen/Qwen2.5-Coder-3B-Instruct-GGUF:Q4_K_M`) is better but slower; on a laptop with a GPU, Ollama is fast.
- Semantic RAG search uses Gemini embeddings, so with your own API RAG runs on keyword (BM25) and tag search.
- Rate limits are kept in memory, per process.

## Tests

```bash
pip install -r requirements.txt pytest
pytest -q            # runs against a fake model server, so no model download is needed
```
