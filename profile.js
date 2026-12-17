// Skill profile: a local activity log (learner memory) + LeetCode stats -> a personalised 7-day study plan.
// The plan's "memory" paragraph is fed back into every Tutor prompt, so the mentor remembers weak spots
// across problems. Everything is stored in the browser.

export const MAX_PROBLEMS = 60;

// activity: { [slug]: { title, difficulty, tags, hints, reviews, visuals, codes, practice: [scores], firstAt, lastAt } }
export function recordActivity(activity, problem, kind, value) {
  if (!problem || !problem.titleSlug) return activity;
  const now = Date.now();
  const a = activity[problem.titleSlug] || {
    title: problem.title, difficulty: problem.difficulty || "", tags: (problem.topicTags || []).map((t) => t.name).slice(0, 6),
    hints: 0, reviews: 0, visuals: 0, codes: 0, practice: [], firstAt: now,
  };
  a.lastAt = now;
  if (kind === "hint") a.hints = Math.max(a.hints, value || a.hints + 1);
  else if (kind === "review") a.reviews++;
  else if (kind === "visualize") a.visuals++;
  else if (kind === "code") a.codes++;
  else if (kind === "practice" && Number.isFinite(value)) a.practice = [...a.practice, value].slice(-5);
  activity[problem.titleSlug] = a;

  // Keep only the most recent problems.
  const slugs = Object.keys(activity);
  if (slugs.length > MAX_PROBLEMS) {
    slugs.sort((x, y) => activity[x].lastAt - activity[y].lastAt);
    for (const s of slugs.slice(0, slugs.length - MAX_PROBLEMS)) delete activity[s];
  }
  return activity;
}

// Per-tag summary of the local log: how often help was needed per topic.
export function tagSummary(activity) {
  const tags = {};
  for (const a of Object.values(activity)) {
    for (const t of a.tags) {
      const s = (tags[t] = tags[t] || { tag: t, problems: 0, hints: 0, codes: 0, practice: [] });
      s.problems++;
      s.hints += a.hints;
      s.codes += a.codes;
      s.practice.push(...a.practice);
    }
  }
  return Object.values(tags).sort((x, y) => y.problems - x.problems);
}

const T = { type: "STRING" };
const topic = { type: "OBJECT", properties: { topic: T, evidence: T }, required: ["topic", "evidence"] };

export const PLAN_SCHEMA = {
  type: "OBJECT",
  properties: {
    headline: T,
    strengths: { type: "ARRAY", maxItems: 3, items: topic },
    weakSpots: {
      type: "ARRAY",
      maxItems: 3,
      items: { type: "OBJECT", properties: { topic: T, evidence: T, fix: T }, required: ["topic", "evidence", "fix"] },
    },
    plan: {
      type: "ARRAY",
      minItems: 7,
      maxItems: 7,
      items: {
        type: "OBJECT",
        properties: {
          day: { type: "INTEGER" },
          focus: T,
          problems: {
            type: "ARRAY",
            maxItems: 3,
            items: { type: "OBJECT", properties: { name: T, why: T }, required: ["name", "why"] },
          },
          goal: T,
        },
        required: ["day", "focus", "problems", "goal"],
      },
    },
    memory: T,
  },
  required: ["headline", "strengths", "weakSpots", "plan", "memory"],
  propertyOrdering: ["headline", "strengths", "weakSpots", "plan", "memory"],
};

export const PLAN_SYSTEM = `You are a DSA interview coach. From a student's real activity data, find their strengths and weak spots and write a focused 7-day study plan.
- Base every claim on the data. Quote numbers as evidence (e.g. "needed all 4 hints on 3 of 4 Graph problems").
- Weak spots: topics with many hints, "write code" requests, low practice scores, or few solved problems for an interview-critical topic.
- Plan: 7 days, 2-3 real LeetCode problems per day as "<number>. <title>", easy → hard, each with one line on why. Mix weak spots with spaced review of strengths.
- "memory": 2-3 sentences a tutor should remember about this student for future problems (weak spots, habits). Plain text, no lists.
- Be encouraging but honest. No filler.`;

export function planPrompt({ activity, stats, retrieved = "" }) {
  const tags = tagSummary(activity)
    .slice(0, 15)
    .map((t) => `- ${t.tag}: ${t.problems} problems, ${t.hints} hints, ${t.codes} full-code requests${t.practice.length ? `, practice scores ${t.practice.join("/")}` : ""}`)
    .join("\n") || "- No activity logged yet.";
  const recent = Object.values(activity)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 15)
    .map((a) => `- ${a.title} (${a.difficulty || "?"}; ${a.tags.join(", ")}): hints ${a.hints}, reviews ${a.reviews}, visualized ${a.visuals}, code requests ${a.codes}${a.practice.length ? `, practice ${a.practice.join("/")}` : ""}`)
    .join("\n") || "- none";
  let lc = "Not available (not signed in to LeetCode, or using the web version).";
  if (stats && stats.ok) {
    const solved = stats.solved.map((s) => `${s.difficulty}: ${s.count}`).join(", ");
    const tagLine = stats.tags.slice(0, 25).map((t) => `${t.tag} ${t.solved}`).join(", ");
    lc = `Solved: ${solved}\nSolved per topic: ${tagLine}\nRecently accepted: ${stats.recent.map((r) => r.title).join(", ") || "none"}`;
  }
  return `## Help the student needed in LeetCode Mentor, per topic
${tags}

## Recent problems in LeetCode Mentor
${recent}

## LeetCode profile
${lc}
${retrieved ? `\n${retrieved}\nPrefer practice problems listed in these notes for the weak spots.\n` : ""}
Return the profile JSON.`;
}

const s = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);

export function parsePlan(text) {
  let o;
  try {
    o = typeof text === "string" ? JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, "")) : text;
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || !Array.isArray(o.plan)) return null;
  return {
    headline: s(o.headline),
    strengths: arr(o.strengths, 3).map((x) => ({ topic: s(x && x.topic, 60), evidence: s(x && x.evidence) })).filter((x) => x.topic),
    weakSpots: arr(o.weakSpots, 3).map((x) => ({ topic: s(x && x.topic, 60), evidence: s(x && x.evidence), fix: s(x && x.fix) })).filter((x) => x.topic),
    plan: arr(o.plan, 7).map((d, i) => ({
      day: Number.isInteger(d && d.day) ? d.day : i + 1,
      focus: s(d && d.focus, 80),
      goal: s(d && d.goal),
      problems: arr(d && d.problems, 3).map((p) => ({ name: s(p && p.name, 100), why: s(p && p.why, 200) })).filter((p) => p.name),
    })),
    memory: s(o.memory, 600),
    createdAt: Date.now(),
  };
}

// ---------- rendering ----------

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

// Horizontal bars, drawn from real numbers (not from the model).
export function renderBars(title, rows, unit) {
  const box = el("div", "pf-card");
  box.append(el("div", "sc-label", title));
  const max = Math.max(1, ...rows.map((r) => r.value));
  for (const r of rows) {
    const row = el("div", "pf-bar-row");
    row.append(el("span", "pf-bar-label", r.label));
    const bar = el("div", "sc-bar");
    const fill = el("div", `sc-fill ${r.tone || "good"}`);
    fill.style.width = `${Math.max(4, (r.value / max) * 100)}%`;
    bar.append(fill);
    row.append(bar, el("span", "pf-bar-val small muted", `${r.value}${unit || ""}`));
    box.append(row);
  }
  return box;
}

export function renderPlan(plan) {
  const root = el("div", "pf-plan");
  if (plan.headline) root.append(el("p", "pf-headline", plan.headline));
  const two = el("div", "pf-two");
  const list = (title, items, cls) => {
    const c = el("div", `pf-card ${cls}`);
    c.append(el("div", "sc-label", title));
    for (const it of items) {
      const p = el("p", "sc-comment");
      p.append(el("b", null, it.topic + ": "), document.createTextNode(it.evidence + (it.fix ? ` → ${it.fix}` : "")));
      c.append(p);
    }
    if (!items.length) c.append(el("p", "muted small", "Not enough data yet."));
    return c;
  };
  two.append(list("Strengths", plan.strengths, "good"), list("Weak spots", plan.weakSpots, "weak"));
  root.append(two);

  const days = el("div", "pf-days");
  for (const d of plan.plan) {
    const card = el("details", "pf-day");
    if (d.day === 1) card.open = true;
    const sum = el("summary");
    sum.append(el("b", null, `Day ${d.day}`), document.createTextNode(` · ${d.focus}`));
    card.append(sum);
    const ul = el("ul");
    for (const p of d.problems) {
      const li = el("li");
      li.append(el("b", null, p.name), document.createTextNode(` · ${p.why}`));
      ul.append(li);
    }
    card.append(ul);
    if (d.goal) card.append(el("p", "small muted", `Goal: ${d.goal}`));
    days.append(card);
  }
  root.append(days);
  return root;
}
