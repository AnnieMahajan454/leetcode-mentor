import { test } from "node:test";
import assert from "node:assert/strict";
import { readStream, toOpenAiTools, openaiStreamChat, openaiGenerateJson } from "../openai.js";
import { SUBMISSION_TOOLS } from "../gemini.js";
import { resolveProvider, needsKey, supportsTools } from "../ai.js";

const sse = (events) => {
  const text = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
  return new Response(new Blob([text]).stream(), { status: 200, headers: { "content-type": "text/event-stream" } });
};

test("own-API provider resolution", () => {
  assert.equal(resolveProvider({ provider: "auto", apiKey: "", customUrl: "http://localhost:7860" }), "custom");
  assert.equal(resolveProvider({ provider: "auto", apiKey: "k", customUrl: "http://x" }), "gemini");
  assert.ok(needsKey({ provider: "custom", customUrl: "" }));
  assert.ok(supportsTools({ provider: "custom", customUrl: "http://x" }));
});

test("tool declarations convert to OpenAI format", () => {
  const t = toOpenAiTools(SUBMISSION_TOOLS);
  assert.equal(t.length, 3);
  assert.equal(t[0].type, "function");
  assert.equal(t[0].function.parameters.type, "object");
  assert.equal(t[1].function.parameters.properties.submission_id.type, "string");
});

test("stream parser joins text and fragmented tool calls", async () => {
  let seen = "";
  const r = await readStream(sse([
    { choices: [{ delta: { content: "Hi " } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "get_my_", arguments: '{"li' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "submissions", arguments: 'mit":2}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
    "[DONE]",
  ]), (t) => (seen = t));
  assert.equal(seen, "Hi ");
  assert.deepEqual(r.toolCalls, [{ id: "c1", name: "get_my_submissions", args: '{"limit":2}' }]);
  assert.equal(r.finish, "tool_calls");
});

test("agent loop runs tools, then streams the answer", async () => {
  const bodies = [];
  globalThis.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    bodies.push(body);
    assert.equal(opt.headers.Authorization, "Bearer lm_k");
    assert.ok(url.endsWith("/v1/chat/completions"));
    if (bodies.length === 1) return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "get_my_submissions", arguments: "{}" } }] }, finish_reason: "tool_calls" }] }]);
    return sse([{ choices: [{ delta: { content: "Your last try failed." }, finish_reason: "stop" }] }]);
  };
  const calls = [];
  const full = await openaiStreamChat({
    baseUrl: "http://localhost:7860/v1/", apiKey: "lm_k", system: "sys", history: [{ role: "user", text: "hint" }],
    onText: () => {}, tools: SUBMISSION_TOOLS, runTool: async (n, a) => { calls.push(n); return { ok: true, submissions: [] }; },
  });
  assert.equal(full, "Your last try failed.");
  assert.deepEqual(calls, ["get_my_submissions"]);
  assert.equal(bodies[1].messages.at(-1).role, "tool");
  assert.equal(bodies[1].messages.at(-2).tool_calls[0].id, "t1");
});

test("JSON output uses json_schema and reports errors clearly", async () => {
  globalThis.fetch = async (_url, opt) => {
    const b = JSON.parse(opt.body);
    assert.equal(b.response_format.type, "json_schema");
    assert.equal(b.response_format.json_schema.schema.type, "object");
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' }, finish_reason: "stop" }] }), { status: 200 });
  };
  assert.equal(await openaiGenerateJson({ baseUrl: "http://x", apiKey: "k", system: "s", prompt: "p", schema: { type: "OBJECT", properties: { a: { type: "INTEGER" } } } }), '{"a":1}');
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: "bad" } }), { status: 401 });
  await assert.rejects(openaiGenerateJson({ baseUrl: "http://x", apiKey: "k", system: "s", prompt: "p", schema: {} }), /API key was rejected/);
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(openaiGenerateJson({ baseUrl: "http://x", apiKey: "k", system: "s", prompt: "p", schema: {} }), /Couldn't reach your API/);
});
