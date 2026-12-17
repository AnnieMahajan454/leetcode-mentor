"""
Mentor API: a small, self-hosted, OpenAI-compatible API for LeetCode Mentor.

It sits in front of an open-source model served by llama.cpp (in the Docker image) or Ollama (on a laptop)
and adds what a public endpoint needs: API keys, per-key rate limits, request limits, CORS for the
extension and the web app, a fixed model, and a health check. No third-party AI service is involved.

    Extension ──HTTPS, Bearer key──▶ Mentor API (this file) ──▶ llama.cpp / Ollama ──▶ open model
"""
from __future__ import annotations

import hmac
import json
import os
import time
from collections import defaultdict, deque

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse


def env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


UPSTREAM_URL = os.environ.get("UPSTREAM_URL", "http://127.0.0.1:8080/v1").rstrip("/")
UPSTREAM_MODEL = os.environ.get("UPSTREAM_MODEL", "local")          # e.g. "qwen2.5-coder:1.5b" for Ollama
PUBLIC_MODEL = os.environ.get("MODEL_NAME", "mentor-qwen2.5-coder-1.5b")
API_KEYS = {k.strip() for k in os.environ.get("MENTOR_API_KEYS", "").split(",") if k.strip()}
RATE_PER_MIN = env_int("RATE_LIMIT_PER_MIN", 20)
MAX_BODY_BYTES = env_int("MAX_BODY_BYTES", 200_000)
MAX_TOKENS = env_int("MAX_TOKENS", 2048)
TIMEOUT_S = env_int("UPSTREAM_TIMEOUT_S", 300)
ORIGIN_REGEX = os.environ.get(
    "ALLOWED_ORIGIN_REGEX",
    r"^(chrome-extension://[a-p]{32}|https://[a-z0-9-]+\.github\.io|http://(localhost|127\.0\.0\.1)(:\d+)?)$",
)

app = FastAPI(title="Mentor API", version="1.0.0", docs_url="/docs", redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=ORIGIN_REGEX,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

_hits: dict[str, deque] = defaultdict(deque)


def error(status: int, message: str, kind: str = "invalid_request_error") -> JSONResponse:
    # OpenAI-style error body, so any OpenAI client shows the message.
    return JSONResponse({"error": {"message": message, "type": kind}}, status_code=status)


def check_key(request: Request) -> str:
    if not API_KEYS:
        raise HTTPException(503, "The server has no API keys configured. Set MENTOR_API_KEYS.")
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not any(hmac.compare_digest(token, k) for k in API_KEYS):
        raise HTTPException(401, "Invalid API key.")
    return token


def check_rate(key: str, now: float | None = None) -> None:
    now = time.monotonic() if now is None else now
    q = _hits[key]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_PER_MIN:
        raise HTTPException(429, f"Rate limit: {RATE_PER_MIN} requests per minute. Try again shortly.")
    q.append(now)


@app.exception_handler(HTTPException)
async def http_error(_request: Request, exc: HTTPException):
    kind = {401: "authentication_error", 429: "rate_limit_error"}.get(exc.status_code, "invalid_request_error")
    return error(exc.status_code, str(exc.detail), kind)


def upstream_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=httpx.Timeout(TIMEOUT_S, connect=10))


@app.get("/")
async def root():
    return {"name": "Mentor API", "model": PUBLIC_MODEL, "endpoints": ["/health", "/v1/models", "/v1/chat/completions"]}


@app.get("/health")
async def health():
    try:
        async with upstream_client() as c:
            r = await c.get(f"{UPSTREAM_URL}/models", timeout=5)
        ready = r.status_code == 200
    except httpx.HTTPError:
        ready = False
    return {"status": "ok" if ready else "starting", "model": PUBLIC_MODEL, "model_ready": ready}


@app.get("/v1/models")
async def models(request: Request):
    check_key(request)
    return {"object": "list", "data": [{"id": PUBLIC_MODEL, "object": "model", "owned_by": "self-hosted"}]}


ALLOWED_FIELDS = {
    "messages", "stream", "temperature", "top_p", "max_tokens", "stop", "response_format",
    "tools", "tool_choice", "seed", "presence_penalty", "frequency_penalty",
}


def clean_request(body: dict) -> dict:
    """Keep only known fields, pin the model and cap the output length."""
    if not isinstance(body.get("messages"), list) or not body["messages"]:
        raise HTTPException(400, "'messages' must be a non-empty list.")
    out = {k: v for k, v in body.items() if k in ALLOWED_FIELDS}
    out["model"] = UPSTREAM_MODEL
    out["max_tokens"] = max(1, min(int(out.get("max_tokens") or MAX_TOKENS), MAX_TOKENS))
    return out


@app.post("/v1/chat/completions")
async def chat(request: Request):
    key = check_key(request)
    raw = await request.body()
    if len(raw) > MAX_BODY_BYTES:
        raise HTTPException(413, f"Request too large (limit {MAX_BODY_BYTES} bytes).")
    try:
        body = json.loads(raw)
    except json.JSONDecodeError:
        raise HTTPException(400, "Body must be JSON.")
    check_rate(key)
    payload = clean_request(body)

    if not payload.get("stream"):
        try:
            async with upstream_client() as c:
                r = await c.post(f"{UPSTREAM_URL}/chat/completions", json=payload)
        except httpx.HTTPError:
            return error(503, "The model server isn't reachable yet. It may still be loading; try again in a minute.", "server_error")
        data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"error": {"message": r.text}}
        if isinstance(data, dict) and "model" in data:
            data["model"] = PUBLIC_MODEL
        return JSONResponse(data, status_code=r.status_code)

    client = upstream_client()
    try:
        req = client.build_request("POST", f"{UPSTREAM_URL}/chat/completions", json=payload)
        r = await client.send(req, stream=True)
    except httpx.HTTPError:
        await client.aclose()
        return error(503, "The model server isn't reachable yet. It may still be loading; try again in a minute.", "server_error")
    if r.status_code != 200:
        text = (await r.aread()).decode(errors="replace")
        await r.aclose()
        await client.aclose()
        try:
            return JSONResponse(json.loads(text), status_code=r.status_code)
        except json.JSONDecodeError:
            return error(r.status_code, text[:500] or "Model server error.", "server_error")

    async def relay():
        try:
            async for chunk in r.aiter_raw():
                yield chunk
        finally:
            await r.aclose()
            await client.aclose()

    return StreamingResponse(relay(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
