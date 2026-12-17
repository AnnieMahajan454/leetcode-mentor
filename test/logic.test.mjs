// Unit tests for the pure logic (no browser needed): node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { slugFromUrl, isLeetCodeUrl, describeToolResult } from "../leetcode.js";
import { pickDefaultModel, majorVersion, DEFAULT_MODEL } from "../gemini.js";
import { toJsonSchema } from "../nano.js";
import { resolveProvider, needsKey, supportsTools } from "../ai.js";
import { parseScorecard, formatClock } from "../practice.js";
import { parseTrace, changedCells, traceSummary, TRACE_SCHEMA } from "../visualize.js";
import { recordActivity, tagSummary, parsePlan, planPrompt, MAX_PROBLEMS } from "../profile.js";
import { parseSlugInput, customProblem, fetchViaProxy } from "../web.js";
import { SCORECARD_SCHEMA, systemPrompt } from "../prompts.js";

test("problem URLs", () => {
  assert.equal(slugFromUrl("https://leetcode.com/problems/two-sum/description/"), "two-sum");
  assert.equal(slugFromUrl("https://leetcode.com/problemset/"), null);
  assert.ok(isLeetCodeUrl("https://leetcode.com/u/annie/"));
  assert.ok(!isLeetCodeUrl("https://evil.com/leetcode.com/"));
});

test("model choice prefers the newest stable Flash", () => {
  const names = ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-3.8-flash-lite", "gemini-3.9-flash-preview", "gemini-2.5-pro"];
  assert.equal(pickDefaultModel(names), "gemini-3.8-flash");
  assert.equal(pickDefaultModel([]), DEFAULT_MODEL);
  assert.equal(majorVersion("gemini-3.8-flash"), 3);
  assert.equal(majorVersion("gemini-2.5-flash"), 2);
});

test("provider resolution", () => {
  assert.equal(resolveProvider({ provider: "auto", apiKey: "k" }), "gemini");
  assert.equal(resolveProvider({ provider: "auto", apiKey: "" }), "nano");
  assert.equal(resolveProvider({ provider: "nano", apiKey: "k" }), "nano");
  assert.ok(needsKey({ provider: "gemini", apiKey: "" }));
  assert.ok(!needsKey({ provider: "auto", apiKey: "" }));
  assert.ok(!supportsTools({ provider: "nano" }));
});

test("Gemini schema converts to JSON Schema for the on-device model", () => {
  const s = toJsonSchema(SCORECARD_SCHEMA);
  assert.equal(s.type, "object");
  assert.equal(s.additionalProperties, false);
  assert.equal(s.propertyOrdering, undefined);
  assert.deepEqual(s.properties.interviewerVerdict, { type: "string", enum: ["Strong hire", "Hire", "Lean no", "No"] });
  assert.equal(toJsonSchema(TRACE_SCHEMA).properties.steps.items.properties.vars.items.properties.highlight.items.type, "integer");
});

test("scorecard is clamped and coerced", () => {
  const c = parseScorecard(JSON.stringify({ overallScore: 14, problemSolving: { score: -2 }, aiUsage: {}, codeQuality: {}, correctness: { verdict: "Great" }, improvements: ["a", "b", "c", "d"], interviewerVerdict: "Maybe" }));
  assert.equal(c.overallScore, 10);
  assert.equal(c.problemSolving.score, 0);
  assert.equal(c.correctness.verdict, "Not attempted");
  assert.equal(c.improvements.length, 3);
  assert.equal(c.interviewerVerdict, "Lean no");
  assert.equal(parseScorecard("not json"), null);
  assert.equal(formatClock(1500000), "25:00");
});

test("trace parsing is defensive", () => {
  const t = parseTrace("```json\n" + JSON.stringify({
    title: "t", input: "[1,2]", idea: "i", answer: "3", complexity: "O(n)",
    steps: [
      { line: "a", note: "n", vars: [{ name: "nums", kind: "array", value: "[1,2]", highlight: [0, "x"], pointers: [{ label: "i", index: 0 }, { label: "bad" }] }] },
      { line: "b", note: "n", vars: [{ name: "x", kind: "weird", value: "not json" }, { kind: "value" }] },
      "junk",
    ],
  }) + "\n```");
  assert.equal(t.steps.length, 2);
  assert.deepEqual(t.steps[0].vars[0].value, [1, 2]);
  assert.deepEqual(t.steps[0].vars[0].highlight, [0]);
  assert.equal(t.steps[0].vars[0].pointers.length, 1);
  assert.equal(t.steps[1].vars.length, 1);
  assert.equal(t.steps[1].vars[0].kind, "value");
  assert.equal(t.steps[1].vars[0].value, "not json");
  assert.ok(traceSummary(t).includes("Answer: 3"));
  assert.equal(parseTrace("{}"), null);
});

test("changed cells between steps", () => {
  const a = { kind: "array", value: [1, 2, 3] }, b = { kind: "array", value: [1, 5, 3, 4] };
  assert.deepEqual([...changedCells(a, b)], [1, 3]);
  assert.deepEqual([...changedCells({ kind: "map", value: { x: 1 } }, { kind: "map", value: { x: 1, y: 2 } })], ["y"]);
  assert.deepEqual([...changedCells({ kind: "grid", value: [[0, 0], [0, 0]] }, { kind: "grid", value: [[0, 0], [0, 7]] })], [3]);
  assert.equal(changedCells(null, b).size, 0);
});

test("activity log and tag summary", () => {
  const act = {};
  const p = { titleSlug: "two-sum", title: "Two Sum", difficulty: "Easy", topicTags: [{ name: "Array" }, { name: "Hash Table" }] };
  recordActivity(act, p, "hint", 1);
  recordActivity(act, p, "hint", 3);
  recordActivity(act, p, "code");
  recordActivity(act, p, "practice", 7);
  assert.equal(act["two-sum"].hints, 3);
  assert.deepEqual(act["two-sum"].practice, [7]);
  const tags = tagSummary(act);
  assert.equal(tags[0].hints, 3);
  for (let i = 0; i < MAX_PROBLEMS + 5; i++) recordActivity(act, { titleSlug: `p${i}`, title: "x", topicTags: [] }, "review");
  assert.equal(Object.keys(act).length, MAX_PROBLEMS);
  assert.ok(planPrompt({ activity: act, stats: null }).includes("Not available"));
});

test("plan parsing", () => {
  const plan = parsePlan(JSON.stringify({ headline: "h", strengths: [{ topic: "A", evidence: "e" }], weakSpots: [], plan: [{ day: 1, focus: "f", goal: "g", problems: [{ name: "1. Two Sum", why: "w" }, {}] }], memory: "m" }));
  assert.equal(plan.plan[0].problems.length, 1);
  assert.equal(plan.memory, "m");
  assert.equal(parsePlan("{}"), null);
});

test("memory goes into the tutor prompt only when given", () => {
  const prob = { title: "T", topicTags: [], hints: [] };
  assert.ok(systemPrompt(prob, "text", "beginner", false, "weak at DP").includes("weak at DP"));
  assert.ok(!systemPrompt(prob, "text", "beginner", false, "").includes("What you know about this student"));
});

test("web helpers", async () => {
  assert.equal(parseSlugInput("https://leetcode.com/problems/two-sum/description/"), "two-sum");
  assert.equal(parseSlugInput("1. Two Sum"), "two-sum");
  assert.equal(parseSlugInput("   "), null);
  const q = customProblem("", "Two Sum\n\nGiven <nums> & target.\nReturn indices.");
  assert.equal(q.title, "Two Sum");
  assert.ok(q.content.includes("&lt;nums&gt; &amp; target.<br>Return"));
  assert.equal(customProblem("", "same").titleSlug, customProblem("", "same").titleSlug);

  const ok = async () => ({ ok: true, status: 200, json: async () => ({ question: { titleSlug: "two-sum", content: "<p>x</p>" } }) });
  assert.equal((await fetchViaProxy("https://p", "two-sum", ok)).titleSlug, "two-sum");
  const missing = async () => ({ ok: false, status: 404, json: async () => ({ error: "No problem with that slug." }) });
  await assert.rejects(fetchViaProxy("https://p", "nope", missing), /No problem/);
});

test("tool chips read well", () => {
  const r = { ok: true, submissions: [{ statusDisplay: "Wrong Answer" }, { statusDisplay: "Time Limit Exceeded" }, { statusDisplay: "Wrong Answer" }] };
  assert.equal(describeToolResult("get_my_submissions", r), "Checked your last 3 submissions (2 Wrong Answer, 1 TLE)");
});
