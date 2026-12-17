import { test } from "node:test";
import assert from "node:assert/strict";
import { Retriever, buildChunks, tokenize, BM25, formatContext, sectionsFor, packVectors, unpackVectors, embedTexts, loadOrBuildVectors, buildQuery, EMBED_DIMS } from "../rag.js";
import { PATTERNS } from "../kb.js";
import { EVAL_SET } from "../eval/retrieval-set.js";
import { evaluate } from "../scripts/eval-retrieval.mjs";
import { systemPrompt } from "../prompts.js";

test("knowledge base is well formed", () => {
  const ids = new Set();
  for (const p of PATTERNS) {
    assert.ok(!ids.has(p.id), `duplicate id ${p.id}`);
    ids.add(p.id);
    for (const f of ["name", "signals", "idea", "pitfalls", "problems"]) assert.ok(p[f] && p[f].length > 10, `${p.id}.${f}`);
    assert.ok(p.tags.length);
  }
  assert.equal(buildChunks().length, PATTERNS.length * 4);
  for (const e of EVAL_SET) for (const id of e.expect) assert.ok(ids.has(id), `eval expects unknown pattern ${id}`);
});

test("tokenizer stems and drops stopwords", () => {
  assert.deepEqual(tokenize("The subarrays are counting"), ["subarray", "count"]);
  assert.ok(tokenize("answer modulo 10^9 + 7").includes("modulo"));
});

test("BM25 ranks the matching document first", () => {
  const bm = new BM25(["binary search on sorted array", "hash map lookup of complement", "sliding window substring"]);
  const s = bm.scores("sorted array search");
  assert.equal(s.indexOf(Math.max(...s)), 0);
});

test("retrieval quality on the eval set (keyword + tags)", () => {
  const r = evaluate(new Retriever(), EVAL_SET);
  assert.ok(r.recallK >= 0.9, `Recall@3 = ${r.recallK}`);
  assert.ok(r.mrr >= 0.8, `MRR = ${r.mrr}`);
});

test("dense vectors join the fusion", () => {
  const chunks = buildChunks();
  const r = new Retriever(chunks);
  const target = chunks.findIndex((c) => c.id === "trie#idea");
  const vecs = chunks.map((_, i) => { const v = new Array(4).fill(0); v[i === target ? 0 : 1] = 1; return v; });
  r.attachVectors(vecs);
  assert.equal(r.mode, "hybrid");
  const hits = r.search({ query: "unrelated words entirely", queryVector: [1, 0, 0, 0], k: 3 });
  assert.equal(hits[0].chunk.id, "trie#idea");
  assert.ok(hits[0].via.includes("semantic"));
});

test("spoiler control and diversity", () => {
  const r = new Retriever();
  const hits = r.search({ query: "longest substring without repeating characters window", sections: sectionsFor("hint", 1), k: 6 });
  assert.ok(hits.every((h) => h.chunk.section !== "idea" && h.chunk.section !== "practice"));
  const per = {};
  for (const h of r.search({ query: "sliding window substring", k: 8 })) per[h.chunk.patternId] = (per[h.chunk.patternId] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n <= 2));
  assert.equal(sectionsFor("logic"), null);
});

test("context block and sources", () => {
  const r = new Retriever();
  const { context, sources } = formatContext(r.search({ query: "two numbers add up to target", tags: ["Hash Table"], k: 2 }));
  assert.ok(context.startsWith("## Reference notes"));
  assert.ok(context.includes("[1] ") && context.includes("[2] "));
  assert.equal(sources.length, 2);
  assert.ok(systemPrompt({ title: "T", topicTags: [], hints: [] }, "x", "beginner", false, "", context).includes("## Reference notes"));
  assert.deepEqual(formatContext([]), { context: "", sources: [] });
  assert.ok(buildQuery({ problem: { title: "Two Sum", topicTags: [{ name: "Array" }] }, problemText: "abc", question: "hint" }).includes("Two Sum"));
});

test("vector packing round-trips", () => {
  const v = [[0.5, -0.25, 1], [0, 0.125, -1]];
  assert.deepEqual(unpackVectors(packVectors(v), 3), v);
});

test("embedding index is built once, then read from storage", async () => {
  let calls = 0;
  const fake = async (url, opt) => {
    calls++;
    const n = JSON.parse(opt.body).requests.length;
    return { ok: true, json: async () => ({ embeddings: Array.from({ length: n }, (_, i) => ({ values: Array.from({ length: EMBED_DIMS }, (_, d) => ((i + d) % 7) - 3) })) }) };
  };
  const mem = {};
  const store = { get: async (k) => Object.fromEntries(k.map((x) => [x, mem[x]])), set: async (o) => Object.assign(mem, o) };
  const chunks = buildChunks();
  const a = await loadOrBuildVectors({ store, apiKey: "k", chunks, fetchImpl: fake });
  assert.equal(a.length, chunks.length);
  assert.equal(calls, Math.ceil(chunks.length / 100));
  const b = await loadOrBuildVectors({ store, apiKey: "k", chunks, fetchImpl: fake });
  assert.equal(calls, Math.ceil(chunks.length / 100));
  assert.ok(Math.abs(b[3][5] - a[3][5]) < 1e-6);
  const bad = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "nope" } }) });
  await assert.rejects(embedTexts({ apiKey: "k", texts: ["x"], taskType: "RETRIEVAL_QUERY", fetchImpl: bad }), /nope/);
});
