// "Visualize": the model returns a step-by-step execution trace as JSON (structured output),
// and the panel plays it back as an animated dry run. Nothing from the model is injected as HTML.

export const VAR_KINDS = ["array", "grid", "map", "set", "stack", "queue", "value"];
export const MAX_STEPS = 24;

const T = { type: "STRING" };
const INT = { type: "INTEGER" };

// Gemini responseSchema for one trace.
export const TRACE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: T,
    input: T,
    idea: T,
    steps: {
      type: "ARRAY",
      minItems: 2,
      maxItems: MAX_STEPS,
      items: {
        type: "OBJECT",
        properties: {
          line: T,
          note: T,
          vars: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                name: T,
                kind: { type: "STRING", format: "enum", enum: VAR_KINDS },
                value: T,
                highlight: { type: "ARRAY", items: INT },
                pointers: {
                  type: "ARRAY",
                  items: { type: "OBJECT", properties: { label: T, index: INT }, required: ["label", "index"] },
                },
              },
              required: ["name", "kind", "value"],
            },
          },
        },
        required: ["line", "note", "vars"],
      },
    },
    answer: T,
    complexity: T,
  },
  required: ["title", "input", "idea", "steps", "answer", "complexity"],
  propertyOrdering: ["title", "input", "idea", "steps", "answer", "complexity"],
};

export function traceSystemPrompt(problemBlockText) {
  return `You are an algorithm visualizer. You produce an exact, step-by-step execution trace as JSON that a UI animates.

## Rules
- Trace REAL execution. Every value must be what the code would actually hold at that step. Never guess.
- 6 to ${MAX_STEPS} steps. If the run is longer, group repetitive iterations into one step and say so in "note".
- "line": the single line of code or pseudocode executing at this step (short, no comments).
- "note": 1-2 plain-language sentences: what happens AND why.
- "vars": the 1-4 variables that matter at this step, in the same order every step.
  - kind "array", "stack", "queue", "set": value is a JSON array, e.g. "[2,7,11,15]". Stack top is the LAST element.
  - kind "grid": value is a JSON 2-D array. Highlight cells by flat index row*cols+col.
  - kind "map": value is a JSON object, e.g. "{\\"2\\":0,\\"7\\":1}".
  - kind "value": value is a JSON scalar, e.g. "9", "true", "\\"abc\\"".
  - "highlight": indices of cells being read or written now (arrays and grids only).
  - "pointers": named indices such as {"label":"i","index":2} or {"label":"lo","index":0}.
- "input": the exact input you trace. "answer": the returned value. "complexity": time and space with a short reason.

${problemBlockText}`;
}

export function tracePrompt({ target, lang, code, input }) {
  const on = input ? `on this input: ${input}` : "on Example 1 from the statement";
  if (target === "mine" && code) {
    return `Trace MY code below ${on}, exactly as it runs (bugs included). If it goes wrong, the step where it goes wrong must say so in "note".

\`\`\`${lang || ""}
${code}
\`\`\``;
  }
  return `Trace the optimal solution ${on}. Use clear pseudocode for "line".`;
}

// ---------- validation ----------

const str = (v, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const ints = (v, max = 64) => (Array.isArray(v) ? v.map(Number).filter(Number.isInteger).slice(0, max) : []);

// Parse a value string as JSON, falling back to the raw text.
export function parseValue(raw) {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function cleanVar(v) {
  if (!v || typeof v !== "object") return null;
  const name = str(v.name, 40);
  if (!name) return null;
  const kind = VAR_KINDS.includes(v.kind) ? v.kind : "value";
  const pointers = Array.isArray(v.pointers)
    ? v.pointers.filter((p) => p && Number.isInteger(+p.index)).map((p) => ({ label: str(p.label, 12) || "?", index: +p.index })).slice(0, 6)
    : [];
  return { name, kind, value: parseValue(typeof v.value === "string" ? v.value : JSON.stringify(v.value)), highlight: ints(v.highlight), pointers };
}

// Returns a safe trace object, or null if the JSON is unusable.
export function parseTrace(text) {
  let o;
  try {
    o = typeof text === "string" ? JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, "")) : text;
  } catch {
    return null;
  }
  if (!o || !Array.isArray(o.steps)) return null;
  const steps = o.steps
    .filter((s) => s && typeof s === "object")
    .slice(0, MAX_STEPS)
    .map((s) => ({ line: str(s.line, 200), note: str(s.note), vars: (Array.isArray(s.vars) ? s.vars : []).map(cleanVar).filter(Boolean).slice(0, 5) }));
  if (!steps.length) return null;
  return {
    title: str(o.title, 120) || "Dry run",
    input: str(o.input, 300),
    idea: str(o.idea),
    steps,
    answer: str(o.answer, 200),
    complexity: str(o.complexity, 200),
  };
}

// Short text kept in the chat history (what the model sees in later turns).
export function traceSummary(t) {
  return `(Visual dry run shown in the panel) ${t.title}. Input: ${t.input}. Idea: ${t.idea} ${t.steps.length} steps. Answer: ${t.answer}. ${t.complexity}`;
}

// Which cells changed since the previous step, for the same variable (used for the "changed" highlight).
export function changedCells(prev, cur) {
  if (!prev || prev.kind !== cur.kind) return new Set();
  const a = prev.value, b = cur.value;
  const out = new Set();
  if (Array.isArray(a) && Array.isArray(b)) {
    const flat = (x) => (cur.kind === "grid" ? x.flat() : x);
    const fa = flat(a), fb = flat(b);
    fb.forEach((v, i) => { if (JSON.stringify(v) !== JSON.stringify(fa[i])) out.add(i); });
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.add(k);
  } else if (JSON.stringify(a) !== JSON.stringify(b)) out.add("value");
  return out;
}

// ---------- rendering ----------

// An icon from the sprite in sidepanel.html.
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "i");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

const show = (v) => (typeof v === "string" ? v : JSON.stringify(v));

function renderCells(v, changed) {
  const arr = Array.isArray(v.value) ? v.value.slice(0, 40) : [];
  const row = el("div", `vz-cells ${v.kind}`);
  const hl = new Set(v.highlight);
  arr.forEach((x, i) => {
    const cell = el("div", "vz-cell");
    if (hl.has(i)) cell.classList.add("hl");
    if (changed.has(i)) cell.classList.add("changed");
    cell.append(el("span", "vz-val", show(x)));
    if (v.kind === "array") cell.append(el("span", "vz-idx", String(i)));
    const ps = v.pointers.filter((p) => p.index === i).map((p) => p.label);
    if (ps.length) cell.append(el("span", "vz-ptr", "↑ " + ps.join(",")));
    row.append(cell);
  });
  if (!arr.length) row.append(el("span", "muted small", "(empty)"));
  return row;
}

function renderGrid(v, changed) {
  const rows = Array.isArray(v.value) ? v.value.slice(0, 12) : [];
  const cols = Math.max(0, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
  const table = el("table", "vz-grid");
  const hl = new Set(v.highlight);
  rows.forEach((r, ri) => {
    const tr = el("tr");
    (Array.isArray(r) ? r.slice(0, 12) : []).forEach((x, ci) => {
      const flat = ri * cols + ci;
      const td = el("td", null, show(x));
      if (hl.has(flat)) td.classList.add("hl");
      if (changed.has(flat)) td.classList.add("changed");
      tr.append(td);
    });
    table.append(tr);
  });
  return table;
}

function renderMap(v, changed) {
  const box = el("div", "vz-map");
  const obj = v.value && typeof v.value === "object" ? v.value : {};
  const keys = Object.keys(obj).slice(0, 30);
  for (const k of keys) {
    const chip = el("span", "vz-kv", `${k} → ${show(obj[k])}`);
    if (changed.has(k)) chip.classList.add("changed");
    box.append(chip);
  }
  if (!keys.length) box.append(el("span", "muted small", "{ }"));
  return box;
}

function renderVar(raw, rawPrev) {
  // Values may still be JSON text (e.g. saved demo data); parse them before drawing.
  const v = { ...raw, highlight: raw.highlight || [], pointers: raw.pointers || [], value: parseValue(raw.value) };
  const prev = rawPrev && { ...rawPrev, value: parseValue(rawPrev.value) };
  const changed = changedCells(prev, v);
  const wrap = el("div", "vz-var");
  wrap.append(el("div", "vz-name", `${v.name}${v.kind === "value" ? "" : ` · ${v.kind}`}`));
  if (v.kind === "grid") wrap.append(renderGrid(v, changed));
  else if (v.kind === "map") wrap.append(renderMap(v, changed));
  else if (v.kind === "value") {
    const val = el("span", "vz-scalar", show(v.value));
    if (changed.size) val.classList.add("changed");
    wrap.append(val);
  } else wrap.append(renderCells(v, changed));
  return wrap;
}

// The player: header, code line, variables, note, and controls. Returns the root element.
export function renderTrace(trace) {
  const root = el("div", "msg model trace");
  const head = el("div", "vz-head");
  head.append(el("div", "sc-title", trace.title), el("span", "sc-badge", "dry run"));
  root.append(head);
  if (trace.idea) root.append(el("p", "sc-comment", trace.idea));
  if (trace.input) root.append(el("div", "vz-input", `Input: ${trace.input}`));

  const stage = el("div", "vz-stage");
  const line = el("pre", "vz-line");
  const vars = el("div", "vz-vars");
  const note = el("p", "vz-note");
  stage.append(line, vars, note);
  root.append(stage);

  const bar = el("div", "vz-controls");
  const btn = (name, title) => {
    const b = Object.assign(el("button"), { title, type: "button" });
    b.setAttribute("aria-label", title);
    b.append(icon(name));
    return b;
  };
  const first = btn("first", "First step"), prev = btn("prev", "Previous step"), play = btn("play", "Play"), next = btn("next", "Next step"), last = btn("last", "Last step");
  play.classList.add("play");
  const setPlay = (playing) => { play.replaceChildren(icon(playing ? "pause" : "play")); play.title = playing ? "Pause" : "Play"; };
  const slider = Object.assign(el("input"), { type: "range", min: 0, max: trace.steps.length - 1, value: 0 });
  const count = el("span", "small muted");
  bar.append(first, prev, play, next, last, slider, count);
  root.append(bar);

  const foot = el("div", "vz-foot small");
  if (trace.answer) foot.append(el("div", null, `Answer: ${trace.answer}`));
  if (trace.complexity) foot.append(el("div", "muted", trace.complexity));
  root.append(foot);

  let i = 0, timer = null;
  const draw = () => {
    const s = trace.steps[i];
    const before = i > 0 ? trace.steps[i - 1] : null;
    line.textContent = s.line || " ";
    vars.replaceChildren(...s.vars.map((v) => renderVar(v, before && before.vars.find((p) => p.name === v.name))));
    note.textContent = s.note;
    slider.value = i;
    count.textContent = `Step ${i + 1}/${trace.steps.length}`;
    prev.disabled = first.disabled = i === 0;
    next.disabled = last.disabled = i === trace.steps.length - 1;
  };
  const go = (n) => { i = Math.max(0, Math.min(trace.steps.length - 1, n)); draw(); };
  const stop = () => { clearInterval(timer); timer = null; setPlay(false); };
  first.onclick = () => { stop(); go(0); };
  prev.onclick = () => { stop(); go(i - 1); };
  next.onclick = () => { stop(); go(i + 1); };
  last.onclick = () => { stop(); go(trace.steps.length - 1); };
  slider.oninput = () => { stop(); go(+slider.value); };
  play.onclick = () => {
    if (timer) return stop();
    if (i === trace.steps.length - 1) go(0);
    setPlay(true);
    timer = setInterval(() => (i >= trace.steps.length - 1 ? stop() : go(i + 1)), 1400);
  };
  draw();
  return root;
}
