// Helpers for the web version (GitHub Pages), where there is no LeetCode tab to read from.

// "https://leetcode.com/problems/two-sum/description/" | "two-sum" | "Two Sum" -> "two-sum"
export function parseSlugInput(input) {
  const s = String(input || "").trim();
  const m = /leetcode\.(?:com|cn)\/problems\/([^/?#\s]+)/i.exec(s);
  if (m) return m[1].toLowerCase();
  const slug = s.toLowerCase().replace(/^\d+\.\s*/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// A pasted statement becomes a problem object with the same shape as LeetCode's GraphQL answer.
export function customProblem(title, text) {
  const clean = String(text || "").trim();
  const firstLine = clean.split("\n")[0].replace(/^\d+\.\s*/, "").trim();
  const name = String(title || "").trim() || (firstLine.length <= 80 ? firstLine : "My problem");
  let hash = 0;
  for (const ch of clean) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return {
    questionFrontendId: "",
    title: name,
    titleSlug: `custom-${(hash >>> 0).toString(36)}`,
    content: clean.split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join(""),
    difficulty: "",
    topicTags: [],
    hints: [],
    exampleTestcases: "",
    codeSnippets: [],
  };
}

// The proxy (proxy/worker.js) answers GET ?slug=two-sum with LeetCode's public question data.
export async function fetchViaProxy(proxyUrl, slug, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${proxyUrl}?slug=${encodeURIComponent(slug)}`);
  } catch {
    throw new Error("Couldn't reach the problem proxy.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.question) throw new Error(body.error || `The problem proxy returned HTTP ${res.status}.`);
  if (body.question.isPaidOnly && !body.question.content) throw new Error("That's a Premium problem.");
  return body.question;
}
