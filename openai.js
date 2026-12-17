// Client for any OpenAI-compatible chat API: your own Mentor API (server/), llama.cpp or Ollama.
// Same contract as gemini.js: streaming text, an agent loop with tool calls, and JSON-schema output.
import { toJsonSchema } from "./nano.js";

const MAX_TOOL_ROUNDS = 3;

function friendly(status, message) {
  if (status === 401) return "Your API key was rejected. Check it in Settings.";
  if (status === 429) return message || "Rate limit reached on your API. Wait a minute and try again.";
  if (status === 503) return message || "Your model server is still starting. Try again in a minute.";
  return message || `Your API returned HTTP ${status}.`;
}

const base = (url) => String(url || "").replace(/\/+$/, "").replace(/\/v1$/, "");

async function post({ baseUrl, apiKey, body, signal }) {
  let res;
  try {
    res = await fetch(`${base(baseUrl)}/v1/chat/completions`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Error("Couldn't reach your API. Check the URL in Settings (and that the server is running).");
  }
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(friendly(res.status, json.error && json.error.message));
  }
  return res;
}

// Gemini-style tool declarations -> OpenAI "tools".
export function toOpenAiTools(geminiTools) {
  const out = [];
  for (const group of geminiTools || []) {
    for (const f of group.functionDeclarations || []) {
      out.push({ type: "function", function: { name: f.name, description: f.description, parameters: toJsonSchema(f.parameters || { type: "OBJECT", properties: {} }) } });
    }
  }
  return out;
}

// Reads an SSE stream of chat.completion.chunk events. Returns { text, toolCalls, finish }.
export async function readStream(res, onText) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "", text = "", finish = "";
  const calls = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let evt;
      try { evt = JSON.parse(data); } catch { continue; }
      const ch = evt.choices && evt.choices[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta || {};
      if (d.content) {
        text += d.content;
        onText(text);
      }
      // Tool calls arrive in pieces: an index, then the name and the arguments in fragments.
      for (const tc of d.tool_calls || []) {
        const i = tc.index ?? calls.length;
        const c = (calls[i] = calls[i] || { id: "", name: "", args: "" });
        if (tc.id) c.id = tc.id;
        if (tc.function && tc.function.name) c.name += tc.function.name;
        if (tc.function && tc.function.arguments) c.args += tc.function.arguments;
      }
    }
  }
  return { text, toolCalls: calls.filter(Boolean), finish };
}

export async function openaiStreamChat({ baseUrl, apiKey, system, history, onText, signal, tools, runTool }) {
  const messages = [{ role: "system", content: system }, ...history.map((h) => ({ role: h.role === "model" ? "assistant" : "user", content: h.text }))];
  const oaTools = tools && runTool ? toOpenAiTools(tools) : null;

  for (let round = 0; ; round++) {
    const canCall = !!oaTools && round < MAX_TOOL_ROUNDS;
    const body = { messages, stream: true, temperature: 0.4, max_tokens: 2048 };
    if (oaTools) {
      body.tools = oaTools;
      body.tool_choice = canCall ? "auto" : "none";
    }
    const res = await post({ baseUrl, apiKey, body, signal });
    const turn = await readStream(res, onText);
    if (!turn.toolCalls.length || !canCall) {
      let full = turn.text;
      if (turn.finish === "length") {
        full += "\n\n> *Reply was cut off at the length limit. Ask \"continue\" to get the rest.*";
        onText(full);
      }
      return full;
    }
    // Agent step: run each tool and hand the results back.
    const ids = turn.toolCalls.map((c, i) => c.id || `call_${round}_${i}`);
    messages.push({
      role: "assistant",
      content: turn.text || null,
      tool_calls: turn.toolCalls.map((c, i) => ({ id: ids[i], type: "function", function: { name: c.name, arguments: c.args || "{}" } })),
    });
    for (const [i, c] of turn.toolCalls.entries()) {
      let args = {};
      try { args = JSON.parse(c.args || "{}"); } catch { /* the model sent bad JSON: run with defaults */ }
      const result = await runTool(c.name, args);
      messages.push({ role: "tool", tool_call_id: ids[i], content: JSON.stringify(result) });
    }
  }
}

export async function openaiGenerateJson({ baseUrl, apiKey, system, prompt, schema, signal }) {
  const res = await post({
    baseUrl,
    apiKey,
    signal,
    body: {
      messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 2048,
      // llama.cpp turns the schema into a grammar, so even a small model returns valid JSON.
      response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: toJsonSchema(schema) } },
    },
  });
  const json = await res.json();
  const ch = json.choices && json.choices[0];
  if (!ch) throw new Error("Your API returned no answer.");
  if (ch.finish_reason === "length") throw new Error("The answer was too long for your model's limit. Try again, or raise MAX_TOKENS on the server.");
  return (ch.message && ch.message.content) || "";
}

// Settings → "Test connection".
export async function testConnection(baseUrl, apiKey) {
  let res;
  try {
    res = await fetch(`${base(baseUrl)}/v1/models`, { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} });
  } catch {
    throw new Error("Couldn't reach that URL. Is the server running?");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendly(res.status, json.error && json.error.message));
  const id = json.data && json.data[0] && json.data[0].id;
  return id || "connected";
}
