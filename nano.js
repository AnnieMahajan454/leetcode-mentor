// On-device AI: Chrome's built-in Gemini Nano through the Prompt API (LanguageModel).
// Free, private and works offline once the model is downloaded. No API key.
// Docs: https://developer.chrome.com/docs/ai/prompt-api

const LM = () => globalThis.LanguageModel;
const LANG = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

// "unavailable" | "downloadable" | "downloading" | "available"
export async function nanoAvailability() {
  if (!LM()) return "unavailable";
  try {
    return await LM().availability(LANG);
  } catch {
    return "unavailable";
  }
}

function friendly(e) {
  if (e && e.name === "AbortError") return e;
  const name = (e && e.name) || "";
  if (name === "QuotaExceededError") {
    return new Error("This is too long for the on-device model. Clear the chat, or switch to the Gemini API in Settings.");
  }
  if (name === "NotAllowedError") {
    return new Error("Chrome needs a click to start the on-device model. Press the button again.");
  }
  if (name === "NotSupportedError" || name === "InvalidStateError") {
    return new Error("The on-device model isn't ready on this computer. Use the Gemini API in Settings.");
  }
  return new Error(`On-device model error: ${(e && e.message) || e}`);
}

async function createSession(system, history, signal, onProgress) {
  const status = await nanoAvailability();
  if (status === "unavailable") {
    throw new Error(
      "On-device AI isn't available in this browser. It needs desktop Chrome 138+ with enough memory (see Settings), or use the Gemini API."
    );
  }
  const initialPrompts = [{ role: "system", content: system }];
  for (const h of history) initialPrompts.push({ role: h.role === "model" ? "assistant" : "user", content: h.text });
  try {
    return await LM().create({
      ...LANG,
      initialPrompts,
      signal,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => onProgress && onProgress(e.loaded));
      },
    });
  } catch (e) {
    throw friendly(e);
  }
}

// One prepared session per system prompt (the problem). Each answer clones it, so the model doesn't
// re-read the whole problem statement every time. Creating it early ("warm up") hides the start-up cost.
let base = null; // { key, promise }

function baseSession(system, onProgress) {
  if (base && base.key === system) return base.promise;
  if (base) base.promise.then((s) => s.destroy()).catch(() => {});
  const promise = createSession(system, [], undefined, onProgress);
  base = { key: system, promise };
  promise.catch(() => { if (base && base.promise === promise) base = null; });
  return promise;
}

export async function nanoWarmup(system) {
  if ((await nanoAvailability()) !== "available") return; // never trigger a multi-GB download unasked
  try { await baseSession(system); } catch { /* the real request will report it */ }
}

const asPrompts = (history) => history.map((h) => ({ role: h.role === "model" ? "assistant" : "user", content: h.text }));

// Same contract as streamChat in gemini.js, without tools: the last history entry is the new prompt.
export async function nanoStreamChat({ system, history, onText, signal, onProgress }) {
  const past = history.slice(0, -1);
  const last = history[history.length - 1];
  let session;
  try {
    const prepared = await baseSession(system, onProgress);
    session = await prepared.clone({ signal });
    if (past.length) await session.append(asPrompts(past), { signal });
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    if (session) session.destroy();
    session = await createSession(system, past, signal, onProgress); // older Chrome without clone/append
  }
  let full = "";
  try {
    const stream = session.promptStreaming(last.text, { signal });
    for await (const chunk of stream) {
      full += chunk;
      onText(full);
    }
    return full;
  } catch (e) {
    throw friendly(e);
  } finally {
    session.destroy();
  }
}

// Gemini's schema dialect (OpenAPI subset, "OBJECT", format: "enum") -> standard JSON Schema for responseConstraint.
export function toJsonSchema(s) {
  if (Array.isArray(s)) return s.map(toJsonSchema);
  if (!s || typeof s !== "object") return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "propertyOrdering" || (k === "format" && v === "enum")) continue;
    if (k === "type" && typeof v === "string") out.type = v.toLowerCase();
    else if (k === "properties") out.properties = Object.fromEntries(Object.entries(v).map(([n, p]) => [n, toJsonSchema(p)]));
    else out[k] = toJsonSchema(v);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

export async function nanoGenerateJson({ system, prompt, schema, signal, onProgress }) {
  const session = await createSession(system, [], signal, onProgress);
  try {
    return await session.prompt(prompt, { responseConstraint: toJsonSchema(schema), signal });
  } catch (e) {
    throw friendly(e);
  } finally {
    session.destroy();
  }
}
