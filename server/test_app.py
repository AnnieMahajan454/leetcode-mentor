# Tests for the gateway with a fake model server (no model download needed):  pytest -q
import json
import os

os.environ["MENTOR_API_KEYS"] = "lm_test,lm_other"
os.environ["RATE_LIMIT_PER_MIN"] = "3"
os.environ["MAX_TOKENS"] = "512"

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app as gateway  # noqa: E402

seen = []


def fake_upstream(request: httpx.Request) -> httpx.Response:
    if request.url.path.endswith("/models"):
        return httpx.Response(200, json={"data": [{"id": "local"}]})
    body = json.loads(request.content)
    seen.append(body)
    if body.get("stream"):
        chunks = [{"choices": [{"delta": {"content": "Hel"}}]}, {"choices": [{"delta": {"content": "lo"}, "finish_reason": "stop"}]}]
        sse = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
        # A real streaming body, like a live model server sends.
        return httpx.Response(200, stream=httpx.ByteStream(sse.encode()), headers={"content-type": "text/event-stream"})
    return httpx.Response(200, json={"model": "local", "choices": [{"message": {"role": "assistant", "content": '{"ok": true}'}, "finish_reason": "stop"}]})


@pytest.fixture(autouse=True)
def setup(monkeypatch):
    monkeypatch.setattr(gateway, "upstream_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(fake_upstream)))
    gateway._hits.clear()
    seen.clear()


client = TestClient(gateway.app)
AUTH = {"Authorization": "Bearer lm_test"}
MSG = {"messages": [{"role": "user", "content": "hi"}]}


def test_health_and_models():
    assert client.get("/health").json() == {"status": "ok", "model": gateway.PUBLIC_MODEL, "model_ready": True}
    assert client.get("/v1/models", headers=AUTH).json()["data"][0]["id"] == gateway.PUBLIC_MODEL


def test_requires_a_valid_key():
    r = client.post("/v1/chat/completions", json=MSG)
    assert r.status_code == 401 and r.json()["error"]["type"] == "authentication_error"
    assert client.post("/v1/chat/completions", json=MSG, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_non_streaming_pins_model_and_caps_tokens():
    r = client.post("/v1/chat/completions", json={**MSG, "model": "gpt-9", "max_tokens": 99999, "evil_field": 1,
                                                    "response_format": {"type": "json_schema", "json_schema": {"name": "x", "schema": {"type": "object"}}}}, headers=AUTH)
    assert r.status_code == 200
    assert r.json()["model"] == gateway.PUBLIC_MODEL
    sent = seen[-1]
    assert sent["model"] == "local" and sent["max_tokens"] == 512 and "evil_field" not in sent
    assert sent["response_format"]["type"] == "json_schema"


def test_streaming_is_relayed():
    with client.stream("POST", "/v1/chat/completions", json={**MSG, "stream": True}, headers=AUTH) as r:
        text = "".join(r.iter_text())
    assert r.status_code == 200
    assert '"Hel"' in text and "[DONE]" in text


def test_rate_limit_is_per_key():
    for _ in range(3):
        assert client.post("/v1/chat/completions", json=MSG, headers=AUTH).status_code == 200
    r = client.post("/v1/chat/completions", json=MSG, headers=AUTH)
    assert r.status_code == 429 and r.json()["error"]["type"] == "rate_limit_error"
    assert client.post("/v1/chat/completions", json=MSG, headers={"Authorization": "Bearer lm_other"}).status_code == 200


def test_bad_requests():
    assert client.post("/v1/chat/completions", content=b"not json", headers=AUTH).status_code == 400
    assert client.post("/v1/chat/completions", json={"messages": []}, headers=AUTH).status_code == 400
    big = {"messages": [{"role": "user", "content": "x" * 300_000}]}
    assert client.post("/v1/chat/completions", json=big, headers=AUTH).status_code == 413


def test_cors_allows_the_extension_and_pages_only():
    ext = "chrome-extension://" + "a" * 32
    ok = client.options("/v1/chat/completions", headers={"Origin": ext, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
    assert ok.headers.get("access-control-allow-origin") == ext
    gh = client.options("/v1/models", headers={"Origin": "https://anniemahajan454.github.io", "Access-Control-Request-Method": "GET"})
    assert gh.headers.get("access-control-allow-origin") == "https://anniemahajan454.github.io"
    bad = client.options("/v1/models", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in bad.headers


def test_upstream_down_gives_a_clear_error(monkeypatch):
    def down(_req):
        raise httpx.ConnectError("refused")
    monkeypatch.setattr(gateway, "upstream_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(down)))
    r = client.post("/v1/chat/completions", json=MSG, headers=AUTH)
    assert r.status_code == 503 and "loading" in r.json()["error"]["message"]
    assert client.get("/health").json()["status"] == "starting"
