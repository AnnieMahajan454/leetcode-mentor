// Measures retrieval quality on eval/retrieval-set.js.
//   node scripts/eval-retrieval.mjs                    keyword (BM25) + tags
//   GEMINI_API_KEY=... node scripts/eval-retrieval.mjs adds the semantic (embedding) retriever
import { Retriever, buildChunks, embedTexts } from "../rag.js";
import { EVAL_SET } from "../eval/retrieval-set.js";

export function evaluate(retriever, set, queryVectors = null, k = 3) {
  let hits1 = 0, hitsK = 0, rr = 0;
  const rows = [];
  set.forEach((item, i) => {
    const res = retriever.search({ query: item.q, tags: item.tags, queryVector: queryVectors && queryVectors[i], k: 8, perPattern: 1 });
    const ids = res.map((r) => r.chunk.patternId);
    const rank = ids.findIndex((id) => item.expect.includes(id));
    if (rank === 0) hits1++;
    if (rank >= 0 && rank < k) hitsK++;
    if (rank >= 0) rr += 1 / (rank + 1);
    rows.push({ q: item.q.slice(0, 60), expected: item.expect[0], got: ids.slice(0, 3).join(", "), rank: rank < 0 ? "-" : rank + 1 });
  });
  const n = set.length;
  return { n, recall1: hits1 / n, recallK: hitsK / n, mrr: rr / n, rows };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const fmt = (x) => x.toFixed(2);
  const chunks = buildChunks();
  const keyword = new Retriever(chunks);
  const a = evaluate(keyword, EVAL_SET);
  console.log(`Knowledge base: ${chunks.length} chunks. Eval set: ${a.n} queries.\n`);
  console.log(`keyword + tags   Recall@1 ${fmt(a.recall1)}   Recall@3 ${fmt(a.recallK)}   MRR ${fmt(a.mrr)}`);
  const key = process.env.GEMINI_API_KEY;
  if (key) {
    const hybrid = new Retriever(chunks);
    hybrid.attachVectors(await embedTexts({ apiKey: key, texts: chunks.map((c) => c.text), titles: chunks.map((c) => c.pattern), taskType: "RETRIEVAL_DOCUMENT" }));
    const qv = await embedTexts({ apiKey: key, texts: EVAL_SET.map((e) => e.q), taskType: "RETRIEVAL_QUERY" });
    const b = evaluate(hybrid, EVAL_SET, qv);
    console.log(`hybrid (+ dense) Recall@1 ${fmt(b.recall1)}   Recall@3 ${fmt(b.recallK)}   MRR ${fmt(b.mrr)}`);
  } else {
    console.log("(set GEMINI_API_KEY to also measure the hybrid retriever with embeddings)");
  }
  const misses = a.rows.filter((r) => r.rank === "-" || r.rank > 1);
  if (misses.length) {
    console.log("\nNot ranked first (keyword + tags):");
    for (const r of misses) console.log(`  rank ${r.rank}  expected ${r.expected}  got ${r.got}  | ${r.q}`);
  }
}
