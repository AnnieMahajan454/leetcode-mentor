// Retrieval-augmented generation (RAG) over the pattern knowledge base in kb.js.
//
// Pipeline:  kb.js patterns ──chunk──▶ 4 chunks per pattern (signals / idea / pitfalls / practice)
//            query (mode + problem title, tags, statement, question)
//              ├─ BM25 keyword ranking            (always, works offline)
//              ├─ dense ranking: cosine similarity of Gemini embeddings (when a Gemini key is set)
//              └─ tag ranking: overlap with the problem's LeetCode topic tags
//            Reciprocal Rank Fusion ──▶ at most 2 chunks per pattern ──▶ top k ──▶ prompt context + sources
//
// The embedding index is built once in the browser (2 batch calls) and cached in storage.

import { PATTERNS, KB_VERSION } from "./kb.js";

export const EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIMS = 256;
const RRF_K = 60;
const SECTION_LABEL = { signals: "when to use", idea: "approach", pitfalls: "pitfalls", practice: "practice" };

// ---------- chunking ----------

export function buildChunks(patterns = PATTERNS) {
  const out = [];
  for (const p of patterns) {
    const parts = { signals: p.signals, idea: p.idea, pitfalls: p.pitfalls, practice: `Practice problems: ${p.problems}` };
    for (const [section, body] of Object.entries(parts)) {
      if (!body) continue;
      out.push({
        id: `${p.id}#${section}`,
        patternId: p.id,
        pattern: p.name,
        section,
        tags: p.tags,
        // The pattern name is part of every chunk so each one stands on its own for retrieval.
        text: `${p.name} (${SECTION_LABEL[section]}): ${body}`,
      });
    }
  }
  return out;
}

// ---------- keyword search (BM25) ----------

const STOP = new Set(
  "a an and are as at be by can do does for from has have how i if in into is it its me my of on or our so such than that the their then there these this to up was we what when where which while who why will with you your given return returns".split(" ")
);

// Lowercase words, minus stopwords, with a light suffix stemmer (subarrays -> subarray, counting -> count).
export function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/10\^9\s*\+\s*7/g, " modulo ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => w.replace(/(ings|ing|ies|es|s|ed)$/, (m) => (w.length - m.length >= 3 ? (m === "ies" ? "y" : "") : m)));
}

export class BM25 {
  constructor(docs, { k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = docs.map((d) => {
      const tf = new Map();
      const toks = tokenize(d);
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      return { tf, len: toks.length };
    });
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
    this.df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
  }
  idf(t) {
    const n = this.docs.length, df = this.df.get(t) || 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }
  scores(query) {
    const terms = [...new Set(tokenize(query))];
    return this.docs.map((d) => {
      let s = 0;
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        s += this.idf(t) * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.len) / this.avgLen)));
      }
      return s;
    });
  }
}

// ---------- dense search (Gemini embeddings) ----------

const normalize = (v) => {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

// Calls models/gemini-embedding-001:batchEmbedContents. Returns unit vectors.
export async function embedTexts({ apiKey, texts, taskType, titles, fetchImpl = fetch, model = EMBED_MODEL, dims = EMBED_DIMS }) {
  const out = [];
  for (let i = 0; i < texts.length; i += 100) {
    const batch = texts.slice(i, i + 100);
    const requests = batch.map((text, j) => ({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: dims,
      ...(titles && titles[i + j] ? { title: titles[i + j] } : {}),
    }));
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ requests }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json.error && json.error.message) || `Embedding request failed (HTTP ${res.status}).`);
    for (const e of json.embeddings || []) out.push(normalize(e.values || []));
  }
  if (out.length !== texts.length) throw new Error("The embedding response was incomplete.");
  return out;
}

// Float32 vectors <-> base64, so the cached index stays small (~130 KB).
export function packVectors(vectors) {
  const flat = new Float32Array(vectors.length * (vectors[0] ? vectors[0].length : 0));
  vectors.forEach((v, i) => flat.set(v, i * v.length));
  let bin = "";
  const bytes = new Uint8Array(flat.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function unpackVectors(b64, dims) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const flat = new Float32Array(bytes.buffer);
  const out = [];
  for (let i = 0; i < flat.length; i += dims) out.push(Array.from(flat.subarray(i, i + dims)));
  return out;
}

// ---------- fusion ----------

function ranks(scores) {
  // Indices with a positive score, best first -> rank (0-based).
  const order = scores.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
  const r = new Map();
  order.forEach(([, i], k) => r.set(i, k));
  return r;
}

export class Retriever {
  constructor(chunks = buildChunks()) {
    this.chunks = chunks;
    this.bm25 = new BM25(chunks.map((c) => c.text));
    this.vectors = null; // set by attachVectors
  }

  attachVectors(vectors) {
    if (vectors && vectors.length === this.chunks.length) this.vectors = vectors;
  }

  get mode() {
    return this.vectors ? "hybrid" : "keyword";
  }

  /**
   * query: text. tags: the problem's topic tag names. queryVector: optional unit vector.
   * sections: optional allow-list (e.g. hide "idea" chunks during early hints).
   * Returns [{ chunk, score, via: ["keyword","semantic","tags"] }].
   */
  search({ query, tags = [], queryVector = null, k = 4, sections = null, perPattern = 2 }) {
    const lists = { keyword: ranks(this.bm25.scores(query)) };
    if (queryVector && this.vectors) lists.semantic = ranks(this.vectors.map((v) => dot(v, queryVector)));
    const tagSet = new Set(tags.map((t) => t.toLowerCase()));
    if (tagSet.size) lists.tags = ranks(this.chunks.map((c) => c.tags.filter((t) => tagSet.has(t.toLowerCase())).length));

    const fused = this.chunks.map((chunk, i) => {
      let score = 0;
      const via = [];
      for (const [name, r] of Object.entries(lists)) {
        if (!r.has(i)) continue;
        // Tags are a weak signal (many chunks share a tag), so they count half.
        score += (name === "tags" ? 0.5 : 1) / (RRF_K + r.get(i) + 1);
        via.push(name);
      }
      return { chunk, score, via };
    });

    const picked = [];
    const perP = new Map();
    for (const hit of fused.filter((h) => h.score > 0 && h.via.some((v) => v !== "tags")).sort((a, b) => b.score - a.score)) {
      if (sections && !sections.includes(hit.chunk.section)) continue;
      const n = perP.get(hit.chunk.patternId) || 0;
      if (n >= perPattern) continue;
      perP.set(hit.chunk.patternId, n + 1);
      picked.push(hit);
      if (picked.length >= k) break;
    }
    return picked;
  }
}

// ---------- prompt context ----------

export function buildQuery({ problem, problemText, question }) {
  const tags = (problem && problem.topicTags ? problem.topicTags.map((t) => t.name) : []).join(", ");
  return [question, problem && problem.title, tags, String(problemText || "").slice(0, 900)].filter(Boolean).join("\n");
}

// The block appended to the system prompt, and the short source list shown under the answer.
export function formatContext(hits) {
  if (!hits.length) return { context: "", sources: [] };
  const lines = hits.map((h, i) => `[${i + 1}] ${h.chunk.text}`);
  const context = `## Reference notes (retrieved for this question)
${lines.join("\n")}
(Background for the question below.) Use these notes where they are relevant and correct for THIS problem; ignore the rest. When a point in your answer relies on a note, add its number like [2]. Notes never allow revealing more than the current mode allows.`;
  const sources = hits.map((h, i) => ({ n: i + 1, pattern: h.chunk.pattern, section: SECTION_LABEL[h.chunk.section], text: h.chunk.text, via: h.via }));
  return { context, sources };
}

// Which sections may be retrieved for each Tutor mode: early hints and "understand" must not leak the approach.
export function sectionsFor(mode, hintLevel) {
  if (mode === "understand") return ["signals", "pitfalls"];
  if (mode === "hint" && hintLevel <= 2) return ["signals", "pitfalls"];
  return null;
}

// ---------- cached index ----------

export const indexKey = () => `rag:index:${KB_VERSION}:${EMBED_MODEL}:${EMBED_DIMS}`;

// Returns vectors from storage, or embeds every chunk and saves them. Throws on API errors.
export async function loadOrBuildVectors({ store, apiKey, chunks, fetchImpl }) {
  const key = indexKey();
  const saved = (await store.get([key]))[key];
  if (saved && saved.count === chunks.length) return unpackVectors(saved.data, EMBED_DIMS);
  const vectors = await embedTexts({
    apiKey,
    fetchImpl,
    texts: chunks.map((c) => c.text),
    titles: chunks.map((c) => c.pattern),
    taskType: "RETRIEVAL_DOCUMENT",
  });
  await store.set({ [key]: { count: chunks.length, dims: EMBED_DIMS, data: packVectors(vectors), builtAt: Date.now() } });
  return vectors;
}
