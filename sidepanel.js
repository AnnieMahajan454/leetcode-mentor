import {
  slugFromUrl, isLeetCodeUrl, getActiveTab, fetchProblem, readEditor, problemHtmlToText,
  runTool, describeToolResult, getProfileStats,
} from "./leetcode.js";
import { listModels, pickDefaultModel, DEFAULT_MODEL, SUBMISSION_TOOLS } from "./gemini.js";
import { chat, json, needsKey, supportsTools, resolveProvider, providerLabel } from "./ai.js";
import { testConnection } from "./openai.js";
import { nanoAvailability, nanoWarmup } from "./nano.js";
import {
  LANGS, MODES, systemPrompt, starterSnippet, problemBlock,
  practiceSystemPrompt, feedbackSystemPrompt, feedbackPrompt, SCORECARD_SCHEMA,
} from "./prompts.js";
import { DEFAULT_MINUTES, newSession, formatClock, remainingMs, logPrompt, parseScorecard, renderScorecard } from "./practice.js";
import { TRACE_SCHEMA, traceSystemPrompt, tracePrompt, parseTrace, traceSummary, renderTrace } from "./visualize.js";
import { recordActivity, tagSummary, PLAN_SCHEMA, PLAN_SYSTEM, planPrompt, parsePlan, renderBars, renderPlan } from "./profile.js";
import { customProblem, fetchViaProxy, parseSlugInput } from "./web.js";
import { Retriever, buildQuery, formatContext, sectionsFor, loadOrBuildVectors, embedTexts } from "./rag.js";
import { PATTERNS } from "./kb.js";

// Outside the extension (GitHub Pages, or a local server) the same UI runs as a web app:
// problems are loaded by URL through an optional proxy or pasted, and a code box stands in for the editor.
const WEB = !(globalThis.chrome && chrome.tabs);
const demo = WEB ? await import("./demo.js") : null;

const $ = (id) => document.getElementById(id);
const MAX_HISTORY = 24; // messages sent back to the model (keeps free-tier token use low)

const store = {
  async get(keys) {
    if (WEB) return Object.fromEntries(keys.map((k) => [k, JSON.parse(localStorage.getItem(k) || "null")]));
    return chrome.storage.local.get(keys);
  },
  async set(obj) {
    if (WEB) return Object.entries(obj).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)));
    return chrome.storage.local.set(obj);
  },
  async remove(keys) {
    if (WEB) return keys.forEach((k) => localStorage.removeItem(k));
    return chrome.storage.local.remove(keys);
  },
};

const state = {
  settings: {
    provider: "auto", apiKey: "", model: "", level: "beginner", lang: "auto",
    useSubmissions: true, useMemory: true, useRag: true, proxyUrl: "", theme: "dark",
    customUrl: "", customKey: "",
  },
  tabId: null, slug: null, problem: null, problemText: "",
  history: [], hintLevel: 1, editorLang: null, controller: null, loading: false,
  view: "tutor", // "tutor" | "practice" | "profile"
  practice: newSession(),
  activity: {}, plan: null, memory: "", stats: null, statsLoading: false,
  retriever: new Retriever(), ragFailed: false,
};

const inPractice = () => state.view === "practice";
const inProfile = () => state.view === "profile";
const activeHistory = () => (inPractice() ? state.practice.history : state.history);
const modelName = () => state.settings.model || DEFAULT_MODEL;

// ---------------- rendering ----------------
function renderMarkdown(el, text) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text || ""));
  el.querySelectorAll("a").forEach((a) => { a.target = "_blank"; a.rel = "noopener"; });
  el.querySelectorAll("pre").forEach((pre) => {
    const b = document.createElement("button");
    b.className = "copy"; b.textContent = "Copy";
    b.onclick = () => {
      navigator.clipboard.writeText(pre.querySelector("code")?.innerText ?? pre.innerText);
      b.textContent = "Copied!"; setTimeout(() => (b.textContent = "Copy"), 1200);
    };
    pre.appendChild(b);
  });
}

function hideWelcome() {
  $("welcome").hidden = true;
  $("practice-welcome").hidden = true;
  document.body.classList.add("compact");
}

// Compact layout whenever the visible chat has messages.
function updateCompact() {
  document.body.classList.toggle("compact", !inProfile() && !!$("chat").querySelector(".msg"));
}

function addBubble(role, text) {
  hideWelcome();
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  if (role === "model") renderMarkdown(el, text);
  else el.textContent = text;
  $("chat").appendChild(el);
  el.scrollIntoView({ block: "end" });
  return el;
}

// Small status line above an answer, one per tool call, so the agent step is visible.
function addToolChip(bubble, text, kind) {
  const chip = document.createElement("div");
  chip.className = `tool-chip ${kind || ""}`;
  chip.textContent = text;
  bubble.before(chip);
  return chip;
}

// "Sources" line under an answer: the knowledge-base notes that were retrieved for it.
function addSources(bubble, sources) {
  const box = document.createElement("details");
  box.className = "sources";
  const names = [...new Set(sources.map((s) => s.pattern.replace(/\s*\(.*\)$/, "")))];
  const sum = document.createElement("summary");
  sum.append(
    Object.assign(document.createElement("span"), { className: "sources-label", textContent: `${sources.length} sources` }),
    Object.assign(document.createElement("span"), { className: "sources-names", textContent: names.join(" · ") })
  );
  box.append(sum);
  const list = document.createElement("ol");
  for (const s of sources) {
    const li = document.createElement("li");
    li.append(
      Object.assign(document.createElement("b"), { textContent: `${s.pattern} · ${s.section}` }),
      Object.assign(document.createElement("p"), { textContent: s.text.replace(/^[^:]*:\s*/, "") }),
      Object.assign(document.createElement("span"), { className: "via", textContent: `matched by ${(s.via || []).join(" + ")}` })
    );
    list.append(li);
  }
  box.append(list);
  bubble.after(box);
  return box;
}

// Chips sit right before their answer; remove them when that answer fails.
function removeChipsBefore(bubble) {
  while (bubble.previousElementSibling && bubble.previousElementSibling.classList.contains("tool-chip")) {
    bubble.previousElementSibling.remove();
  }
}

function renderHistory() {
  if (inProfile()) return renderProfileView();
  $("chat").querySelectorAll(".msg, .tool-chip").forEach((m) => m.remove());
  const history = activeHistory();
  for (const m of history) {
    let el;
    if (m.trace) {
      hideWelcome();
      el = renderTrace(m.trace);
      $("chat").appendChild(el);
    } else {
      el = addBubble(m.role, m.role === "user" ? m.label || m.text : m.text);
      if (m.sources && m.sources.length) addSources(el, m.sources);
    }
    for (const t of m.tools || []) addToolChip(el, t.text, t.kind);
  }
  if (inPractice()) renderFeedback();
  const empty = !$("chat").querySelector(".msg");
  $("welcome").hidden = inPractice() || !empty;
  $("practice-welcome").hidden = !inPractice() || !empty;
  updateCompact();
  const last = $("chat").lastElementChild;
  if (history.length && last) last.scrollIntoView({ block: "start" });
}

function renderProblem() {
  const p = state.problem;
  $("problem-empty").hidden = !!p || WEB;
  $("problem-info").hidden = !p;
  $("web-loader").hidden = !WEB || (!!p && !state.changingProblem);
  $("p-change").hidden = !WEB || !p;
  $("p-change").textContent = state.changingProblem ? "cancel" : "change";
  if (!WEB && !p && state.loading) $("problem-empty").textContent = "Loading problem…";
  if (!p) return;
  $("p-title").textContent = `${p.questionFrontendId ? p.questionFrontendId + ". " : ""}${p.title}`;
  $("p-diff").textContent = p.difficulty || "";
  $("p-diff").className = `diff ${p.difficulty || ""}`;
  $("p-tags").replaceChildren(
    ...(p.topicTags || []).map((t) => Object.assign(document.createElement("span"), { className: "tag", textContent: t.name }))
  );
}

function updateHintButton() {
  const label = state.hintLevel > 4 ? "All hints used" : `Hint ${state.hintLevel}`;
  $("btn-hint").querySelector("span").textContent = label;
  $("btn-hint").title = `${label}: one hint at a time, up to 4`;
  $("btn-hint").dataset.n = state.hintLevel > 4 ? "" : state.hintLevel;
}

function setBusy(busy) {
  document
    .querySelectorAll("#actions button, .tabs button, #pr-finish, #pf-generate, #pf-refresh")
    .forEach((b) => (b.disabled = busy));
  $("btn-send").hidden = busy;
  $("btn-stop").hidden = !busy;
}

function showError(msg) {
  if (inProfile()) {
    const box = $("profile-view").querySelector(".pf-error") || $("profile-view").appendChild(Object.assign(document.createElement("div"), { className: "msg error pf-error" }));
    box.textContent = msg;
    box.scrollIntoView({ block: "end" });
    return;
  }
  addBubble("error", msg);
}

function updateProviderPill() {
  const p = resolveProvider(state.settings);
  $("provider-pill").textContent = p === "nano" ? "on-device" : p === "custom" ? "own api" : modelName().replace(/^gemini-/, "");
  $("provider-pill").title = `Model in use: ${providerLabel(state.settings)} (change in Settings)`;
}

// ---------------- theme ----------------
function applyTheme(theme) {
  const t = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("theme", t); } catch {} // read before first paint by sidepanel.html
  $("btn-theme").querySelector("use").setAttribute("href", t === "dark" ? "#i-sun" : "#i-moon");
  $("btn-theme").title = t === "dark" ? "Switch to light theme" : "Switch to dark theme";
}

async function toggleTheme() {
  state.settings.theme = state.settings.theme === "light" ? "dark" : "light";
  applyTheme(state.settings.theme);
  await store.set({ settings: state.settings });
}

// The input grows with its text, up to the CSS max-height.
function autosize() {
  const t = $("input");
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
}

// ---------------- language ----------------
function fillLangSelect(sel, withAuto) {
  sel.replaceChildren();
  if (withAuto) sel.append(new Option("Auto (match editor)", "auto"));
  for (const [id, name] of Object.entries(LANGS)) sel.append(new Option(name, id));
}

function currentLangId() {
  const v = $("lang").value;
  if (v !== "auto") return v;
  return state.editorLang || (state.settings.lang !== "auto" ? state.settings.lang : "java");
}
const langName = (id) => LANGS[id] || id;

function updateLangNote() {
  $("lang-note").textContent =
    $("lang").value === "auto" && !WEB ? (state.editorLang ? `editor: ${langName(state.editorLang)}` : "editor not detected, using Java") : "";
}

// The code to review / trace / grade: LeetCode's editor in the extension, the code box on the web.
async function getEditor() {
  if (WEB) {
    const code = $("web-code").value;
    return code.trim() ? { code, lang: currentLangId() } : null;
  }
  return readEditor(state.tabId);
}

// ---------------- problem loading ----------------
async function refreshProblem() {
  if (WEB) return;
  const tab = await getActiveTab();
  const slug = slugFromUrl(tab && tab.url);
  if (!slug) return; // not on a problem page: keep showing the last problem
  if (slug === state.slug) { state.tabId = tab.id; return; }
  await loadProblem(tab.id, slug);
}

async function loadProblem(tabId, slug, preset) {
  if (state.controller) state.controller.abort();
  Object.assign(state, { tabId, slug, problem: null, history: [], loading: true, changingProblem: false });
  renderProblem();
  renderHistory();

  let res = preset ? { ok: true, q: preset } : null;
  for (let attempt = 0; !res && !WEB && attempt < 3; attempt++) {
    try { res = await fetchProblem(tabId, slug); } catch (e) { res = null; }
    if (!res || !res.ok) { res = null; await new Promise((r) => setTimeout(r, 1500)); }
  }
  if (slug !== state.slug) return; // user moved on meanwhile
  state.loading = false;
  if (!res) {
    renderProblem();
    $("problem-empty").textContent = "Couldn't read this problem. Reload the LeetCode tab and reopen the panel.";
    return;
  }
  state.problem = res.q;
  state.problemText = problemHtmlToText(res.q.content);

  const saved = await store.get([`chat:${slug}`, `hint:${slug}`, `practice:${slug}`]);
  const sample = WEB && preset === demo.problem;
  state.history = saved[`chat:${slug}`] || (sample ? demo.history : []);
  state.hintLevel = saved[`hint:${slug}`] || 1;
  state.practice = saved[`practice:${slug}`] || (sample ? demo.practice : newSession(DEFAULT_MINUTES));

  if (WEB) {
    if (sample && !$("web-code").value.trim()) $("web-code").value = demo.editor.code;
    await store.set({ "web:problem": res.q });
  } else {
    const ed = await readEditor(tabId);
    state.editorLang = ed && LANGS[ed.lang] ? ed.lang : null;
  }

  renderProblem();
  renderHistory();
  updateHintButton();
  updateLangNote();
  renderPractice();
  warmUp();
}

// On-device AI: prepare the model with this problem in the background, so the first answer starts sooner.
function warmUp() {
  if (!state.problem || resolveProvider(state.settings) !== "nano") return;
  const memory = state.settings.useMemory !== false ? state.memory : "";
  nanoWarmup(systemPrompt(state.problem, state.problemText, state.settings.level, false, memory, "", true));
}

async function saveChat() {
  await store.set({
    [`chat:${state.slug}`]: state.history,
    [`hint:${state.slug}`]: state.hintLevel,
    [`practice:${state.slug}`]: state.practice,
  });
}

async function logActivity(kind, value) {
  recordActivity(state.activity, state.problem, kind, value);
  await store.set({ activity: state.activity });
}

// ---------------- web version: choosing a problem ----------------
function webStatus(msg, kind) {
  $("w-status").textContent = msg;
  $("w-status").className = `small ${kind || "muted"}`;
}

async function webLoadSlug(input) {
  const slug = parseSlugInput(input);
  if (!slug) return webStatus("Enter a LeetCode problem URL or slug, e.g. two-sum.", "err");
  if (!state.settings.proxyUrl) {
    $("w-paste").hidden = false;
    return webStatus("Loading by URL needs a problem proxy (Settings). For now, paste the statement below.", "err");
  }
  webStatus("Loading…");
  try {
    const q = await fetchViaProxy(state.settings.proxyUrl, slug);
    webStatus("");
    history.replaceState(null, "", `?problem=${encodeURIComponent(slug)}`);
    await loadProblem(null, q.titleSlug, q);
  } catch (e) {
    $("w-paste").hidden = false;
    webStatus(`${e.message} You can paste the statement instead.`, "err");
  }
}

async function webUsePasted() {
  const text = $("w-text").value.trim();
  if (text.length < 40) return webStatus("Paste the whole statement, with the examples and constraints.", "err");
  const q = customProblem($("w-title").value, text);
  $("w-text").value = ""; $("w-title").value = ""; $("w-paste").hidden = true;
  webStatus("");
  history.replaceState(null, "", location.pathname);
  await loadProblem(null, q.titleSlug, q);
}

async function initWeb() {
  document.body.classList.add("web");
  $("web-hero").hidden = false;
  $("web-code-box").hidden = false;
  $("s-proxy-row").hidden = false;
  $("s-proxy-note").hidden = false;
  $("s-subs-row").hidden = true; // no LeetCode session on the web
  $("s-subs-note").hidden = true;
  const wanted = new URLSearchParams(location.search).get("problem");
  const { "web:problem": last } = await store.get(["web:problem"]);
  if (wanted && state.settings.proxyUrl) return webLoadSlug(wanted);
  if (last) return loadProblem(null, last.titleSlug, last);
  if (wanted) $("w-slug").value = wanted;
  renderProblem();
}

// ---------------- talking to the model ----------------
const toolsAllowed = () => !WEB && state.settings.useSubmissions !== false && supportsTools(state.settings);

// Runs one tool the model asked for, in the LeetCode tab, and shows its chip.
function makeToolRunner(bubble, chips) {
  return async (name, args) => {
    const chip = addToolChip(bubble, "Checking your LeetCode submissions…", "pending");
    const result = await runTool(state.tabId, state.slug, name, args);
    const entry = { text: describeToolResult(name, result), kind: result.ok ? "" : "warn" };
    chip.textContent = entry.text;
    chip.className = `tool-chip ${entry.kind}`;
    chips.push(entry);
    return result;
  };
}

// Shown while Chrome downloads Gemini Nano the first time.
const progressTo = (bubble) => (p) => renderMarkdown(bubble, `*Downloading the on-device model (one time)… ${Math.round(p * 100)}%*`);

// Checks shared by every request. Returns false (after showing why) if we can't send.
function canSend() {
  if (!state.problem) { showError(WEB ? "Pick a problem first (top of the page)." : "Open a LeetCode problem first."); return false; }
  if (needsKey(state.settings)) { openSettings(); return false; }
  if (state.controller) return false;
  return true;
}

// useTools: let the model look up the user's past submissions first (agent step).
// Returns true when an answer was received.
// ---------------- retrieval (RAG) ----------------
const ragOn = () => state.settings.useRag !== false;
const semanticOn = () => ragOn() && resolveProvider(state.settings) === "gemini" && !!state.settings.apiKey && !state.ragFailed;

// Builds (once) and caches the embedding index. Failures fall back to keyword search for this session.
async function ensureVectors() {
  if (!semanticOn() || state.retriever.vectors) return;
  try {
    state.retriever.attachVectors(await loadOrBuildVectors({ store, apiKey: state.settings.apiKey, chunks: state.retriever.chunks }));
  } catch (e) {
    state.ragFailed = true;
    console.warn("Semantic search unavailable, using keyword search:", e.message);
  }
}

// Returns { context, sources } for a request. question: what is being asked; mode/hintLevel limit spoilers.
async function retrieve({ question, mode, hintLevel, tags, k = 4 }) {
  if (!ragOn()) return { context: "", sources: [] };
  await ensureVectors();
  const query = state.problem ? buildQuery({ problem: state.problem, problemText: state.problemText, question }) : question;
  let queryVector = null;
  if (state.retriever.vectors) {
    try {
      [queryVector] = await embedTexts({ apiKey: state.settings.apiKey, texts: [query.slice(0, 2000)], taskType: "RETRIEVAL_QUERY" });
    } catch { /* keyword + tags still work */ }
  }
  const problemTags = tags || (state.problem ? (state.problem.topicTags || []).map((t) => t.name) : []);
  const hits = state.retriever.search({ query, tags: problemTags, queryVector, k, sections: sectionsFor(mode, hintLevel) });
  return formatContext(hits);
}

async function send(text, label, useTools = false, rag = {}) {
  if (!canSend()) return false;
  const practice = inPractice();
  if (practice && state.practice.status !== "running") {
    showError("Press Start to begin the practice round, then use this chat as your AI assistant.");
    return false;
  }

  const slug = state.slug;
  const history = activeHistory(); // the mode switch is disabled while a reply streams
  if (practice) logPrompt(state.practice, text, Date.now());
  history.push({ role: "user", text, label });
  addBubble("user", label || text);
  const bubble = addBubble("model", "");
  bubble.classList.add("streaming");
  setBusy(true);
  state.controller = new AbortController();
  const withTools = useTools && toolsAllowed();
  const chips = [];
  const memory = state.settings.useMemory !== false ? state.memory : "";
  let sources = [];

  // "Thinking · 3s" until the first words arrive, so a slow model doesn't look stuck.
  const started = Date.now();
  bubble.innerHTML = '<span class="thinking">Thinking…</span>';
  const ticker = setInterval(() => {
    const th = bubble.querySelector(".thinking");
    if (th) th.textContent = `Thinking · ${Math.round((Date.now() - started) / 1000)}s`;
  }, 1000);

  let latest = "", queued = false;
  const onText = (t) => {
    clearInterval(ticker);
    latest = t;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const nearBottom = $("chat").scrollHeight - $("chat").scrollTop - $("chat").clientHeight < 80;
      renderMarkdown(bubble, latest);
      if (nearBottom) $("chat").scrollTop = $("chat").scrollHeight;
    });
  };

  try {
    const compact = resolveProvider(state.settings) === "nano";
    const found = await retrieve({ question: rag.question || text, mode: rag.mode, hintLevel: rag.hintLevel, k: compact ? 2 : 4 });
    sources = found.sources;
    // Retrieved notes travel with the question, not in the system prompt: the system prompt then stays the
    // same for the whole problem, so the on-device model can reuse its prepared session (much faster).
    const turns = history.slice(-MAX_HISTORY).map(({ role, text }) => ({ role, text }));
    if (found.context) turns[turns.length - 1] = { role: "user", text: `${found.context}\n\n---\n\n${text}` };
    const full = await chat({
      settings: state.settings,
      system: practice
        ? practiceSystemPrompt(state.problem, state.problemText, withTools, "", compact)
        : systemPrompt(state.problem, state.problemText, state.settings.level, withTools, memory, "", compact),
      history: turns,
      onText,
      signal: state.controller.signal,
      tools: withTools ? SUBMISSION_TOOLS : null,
      runTool: withTools ? makeToolRunner(bubble, chips) : null,
      onProgress: progressTo(bubble),
    });
    renderMarkdown(bubble, full);
    if (sources.length) addSources(bubble, sources);
    history.push({ role: "model", text: full, tools: chips, sources });
    await saveChat();
    return true;
  } catch (e) {
    if (slug !== state.slug) return false; // the user opened another problem: nothing to show or save here
    if (e.name === "AbortError" && latest) {
      const partial = latest + "\n\n> *Stopped.*";
      renderMarkdown(bubble, partial);
      history.push({ role: "model", text: partial, tools: chips, sources });
      await saveChat();
    } else {
      removeChipsBefore(bubble);
      bubble.remove();
      history.pop(); // drop the unanswered question so a retry starts clean
      if (e.name !== "AbortError") showError(e.message || String(e));
    }
    return false;
  } finally {
    clearInterval(ticker);
    bubble.classList.remove("streaming");
    state.controller = null;
    setBusy(false);
  }
}

// Visualize / Trace my code: structured JSON trace -> animated player.
async function visualize(target) {
  if (!canSend()) return;
  let ed = null;
  if (target === "mine") {
    ed = await getEditor();
    if (!ed || !ed.code.trim()) {
      return showError(WEB ? "Write or paste your code in the “Your code” box first." : "Couldn't read the code editor. Keep the LeetCode tab open with your code in it.");
    }
  }
  const input = $("input").value.trim();
  if (input) $("input").value = "";
  const label = `${target === "mine" ? "Trace my code" : "Visualize the solution"}${input ? ` on ${input}` : ""}`;

  const slug = state.slug;
  state.history.push({ role: "user", text: label, label });
  addBubble("user", label);
  const bubble = addBubble("model", "*Building the dry run…*");
  bubble.classList.add("streaming");
  setBusy(true);
  state.controller = new AbortController();
  try {
    const text = await json({
      settings: state.settings,
      system: traceSystemPrompt(problemBlock(state.problem, state.problemText)),
      prompt: tracePrompt({ target, lang: ed && langName(ed.lang), code: ed && ed.code, input }),
      schema: TRACE_SCHEMA,
      signal: state.controller.signal,
      onProgress: progressTo(bubble),
    });
    if (slug !== state.slug) return;
    const trace = parseTrace(text);
    if (!trace) throw new Error("The dry run didn't come back in a usable shape. Try again.");
    state.history.push({ role: "model", text: traceSummary(trace), trace });
    await saveChat();
    await logActivity("visualize");
    const player = renderTrace(trace);
    bubble.replaceWith(player);
    player.scrollIntoView({ block: "start" });
  } catch (e) {
    if (slug !== state.slug) return;
    bubble.remove();
    state.history.pop();
    if (e.name !== "AbortError") showError(e.message || String(e));
  } finally {
    bubble.classList.remove("streaming");
    state.controller = null;
    setBusy(false);
  }
}

async function runMode(mode) {
  const lang = currentLangId();
  switch (mode) {
    case "understand":
    case "logic":
      return send(MODES[mode].prompt(), MODES[mode].label, false, { mode, question: MODES[mode].label });
    case "hint": {
      if (state.hintLevel > 4) return showError("You've used all 4 hints. Try Build logic for the full reasoning.");
      const n = state.hintLevel;
      state.hintLevel++;
      updateHintButton();
      const ok = await send(MODES.hint.prompt(n), MODES.hint.label(n), true, { mode: "hint", hintLevel: n, question: "hint key observation" });
      if (!ok) { state.hintLevel = n; updateHintButton(); } // give the hint back if it didn't arrive
      else await logActivity("hint", n);
      return saveChat();
    }
    case "topics":
      return send(MODES.topics.prompt(langName(lang)), MODES.topics.label, false, { mode, question: "topics concepts interview traps pitfalls" });
    case "code": {
      const ok = await send(MODES.code.prompt(langName(lang), starterSnippet(state.problem, lang)), `${MODES.code.label} (${langName(lang)})`, false, { mode, question: "approach pitfalls" });
      if (ok) await logActivity("code");
      return;
    }
    case "review": {
      const ed = await getEditor();
      if (!ed || !ed.code.trim()) {
        return showError(WEB
          ? "Paste your code in the “Your code” box first."
          : "Couldn't read the code editor. Keep the LeetCode tab open with your code in it, or paste your code in the box below and ask \"review this\".");
      }
      if (LANGS[ed.lang]) state.editorLang = ed.lang;
      updateLangNote();
      const ok = await send(MODES.review.prompt(langName(ed.lang), ed.code), MODES.review.label, true, { mode, question: `code review bugs pitfalls\n${ed.code.slice(0, 1500)}` });
      if (ok) await logActivity("review");
      return;
    }
    case "visualize":
      return visualize("solution");
    case "trace":
      return visualize("mine");
  }
}

// ---------------- views ----------------
function setView(view) {
  state.view = view;
  store.set({ view });
  renderPractice();
  if (view === "profile") loadStats();
  renderHistory();
  updateCompact();
}

function renderPractice() {
  const p = state.practice;
  const profile = inProfile();
  $("tutor-controls").hidden = inPractice() || profile;
  $("practice-controls").hidden = !inPractice();
  $("chat").hidden = profile;
  $("composer").hidden = profile;
  $("profile-view").hidden = !profile;
  $("problem").hidden = profile;
  $("web-code-box").hidden = !WEB || profile;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  $("input").placeholder = inPractice() ? "Ask your AI assistant… (every prompt is logged)" : "Ask a follow-up…";
  $("pr-minutes").value = p.minutes;
  $("pr-minutes").disabled = p.status !== "idle";
  $("pr-start").hidden = p.status !== "idle";
  $("pr-finish").hidden = p.status !== "running";
  $("pr-new").hidden = p.status !== "done";
  updateClock();
}

// Called every second. Shows time left (time used once finished) and a one-line status.
function updateClock() {
  const p = state.practice;
  const ms =
    p.status === "idle" ? p.minutes * 60000
    : p.status === "running" ? remainingMs(p, Date.now())
    : p.endedAt - p.startedAt;
  $("pr-clock").textContent = formatClock(ms);
  $("pr-clock").classList.toggle("low", p.status === "running" && ms < 5 * 60000);
  const prompts = `${p.log.length} prompt${p.log.length === 1 ? "" : "s"} logged`;
  const where = WEB ? "Write your solution in the “Your code” box." : "Solve it in the LeetCode editor.";
  $("pr-status").textContent =
    p.status === "idle" ? "Set a time limit and press Start. The chat becomes your AI assistant."
    : p.status === "running" ? (ms <= 0 ? `Time's up. Finish when ready. ${prompts}.` : `${prompts}. ${where}`)
    : `Finished: ${formatClock(ms)} used of ${p.minutes}:00. ${prompts}.`;
}

async function startPractice() {
  if (!state.problem) return showError(WEB ? "Pick a problem first (top of the page)." : "Open a LeetCode problem first.");
  const minutes = Math.min(120, Math.max(5, Math.round(+$("pr-minutes").value) || DEFAULT_MINUTES));
  state.practice = { ...newSession(minutes), status: "running", startedAt: Date.now() };
  await saveChat();
  renderPractice();
  renderHistory();
  $("input").focus();
}

async function resetPractice() {
  state.practice = newSession(state.practice.minutes);
  await saveChat();
  renderPractice();
  renderHistory();
}

// Latest submission for this problem through the agent tools, so it shows the same chips.
async function latestSubmission(runner) {
  if (!toolsAllowed()) return null;
  const list = await runner("get_my_submissions", { limit: 1 });
  const last = list.ok && list.submissions[0];
  if (!last) return null;
  const details = await runner("get_submission_code", { submission_id: last.id });
  return {
    ...last,
    details: details.ok ? details : null,
    duringSession: Number(last.timestamp) * 1000 >= state.practice.startedAt,
  };
}

async function finishPractice() {
  if (needsKey(state.settings)) return openSettings();
  if (state.controller) return;
  const p = state.practice;
  const slug = state.slug;
  p.status = "done";
  p.endedAt = Date.now();
  renderPractice();

  const bubble = addBubble("model", "Grading your session…");
  bubble.classList.add("streaming");
  setBusy(true);
  state.controller = new AbortController();
  const chips = [];
  try {
    const editor = await getEditor();
    const submission = await latestSubmission(makeToolRunner(bubble, chips));
    const text = await json({
      settings: state.settings,
      system: feedbackSystemPrompt(state.problem, state.problemText),
      prompt: feedbackPrompt({ session: p, usedTime: formatClock(p.endedAt - p.startedAt), editor, submission }),
      schema: SCORECARD_SCHEMA,
      signal: state.controller.signal,
      onProgress: progressTo(bubble),
    });
    if (slug !== state.slug) return;
    p.scorecard = parseScorecard(text);
    p.rawFeedback = p.scorecard ? null : text || "(The reply was empty.)";
    p.tools = chips;
    await saveChat();
    if (p.scorecard) await logActivity("practice", p.scorecard.overallScore);
    renderHistory();
  } catch (e) {
    if (slug !== state.slug) return;
    removeChipsBefore(bubble);
    bubble.remove();
    Object.assign(p, { status: "running", endedAt: null }); // let the user press Finish again
    renderPractice();
    if (e.name !== "AbortError") showError(e.message || String(e));
  } finally {
    bubble.classList.remove("streaming");
    state.controller = null;
    setBusy(false);
  }
}

// The scorecard (or the raw reply, if the JSON couldn't be read) goes after the practice chat.
function renderFeedback() {
  const p = state.practice;
  if (!p.scorecard && !p.rawFeedback) return;
  let el;
  if (p.scorecard) {
    el = renderScorecard(p.scorecard);
    $("chat").appendChild(el);
  } else {
    el = addBubble("model", `> *The feedback didn't come back in the expected format, so here is the raw reply.*\n\n${p.rawFeedback}`);
  }
  for (const t of p.tools || []) addToolChip(el, t.text, t.kind);
  el.scrollIntoView({ block: "start" });
}

// ---------------- profile view ----------------
const node = (tag, className, text) => Object.assign(document.createElement(tag), className ? { className } : {}, text != null ? { textContent: text } : {});

// LeetCode stats come from any open leetcode.com tab (signed in).
async function loadStats(force) {
  if (WEB || state.statsLoading || (state.stats && !force)) return;
  const tab = await getActiveTab();
  const tabId = tab && isLeetCodeUrl(tab.url) ? tab.id : state.tabId;
  if (!tabId) { state.stats = { ok: false, error: "Open any leetcode.com page to include your LeetCode stats." }; return renderProfileView(); }
  state.statsLoading = true;
  renderProfileView();
  try { state.stats = await getProfileStats(tabId); }
  catch (e) { state.stats = { ok: false, error: e.message }; }
  state.statsLoading = false;
  renderProfileView();
}

function renderProfileView() {
  if (!inProfile()) return;
  const root = $("profile-view");
  root.replaceChildren();

  const head = node("div", "pf-head");
  head.append(node("h3", null, "Your skill profile"));
  const gen = node("button", "primary", state.plan ? "Update study plan" : "Build my study plan");
  gen.id = "pf-generate";
  gen.onclick = generatePlan;
  head.append(gen);
  root.append(head);

  // From LeetCode
  const st = state.stats;
  if (WEB) {
    root.append(node("p", "muted small", "The web version uses your activity in this browser. In the extension, your LeetCode stats are added too."));
  } else if (state.statsLoading) {
    root.append(node("p", "muted small", "Reading your LeetCode stats…"));
  } else if (st && st.ok) {
    const tone = { Easy: "good", Medium: "mid", Hard: "low" };
    root.append(renderBars(`Solved on LeetCode (@${st.username})`, st.solved.map((s) => ({ label: s.difficulty, value: s.count, tone: tone[s.difficulty] }))));
    if (st.tags.length) root.append(renderBars("Top topics you've solved", st.tags.slice(0, 8).map((t) => ({ label: t.tag, value: t.solved }))));
  } else if (st) {
    const p = node("p", "muted small", `${st.error} `);
    const retry = node("button", "link small", "Retry");
    retry.id = "pf-refresh";
    retry.onclick = () => loadStats(true);
    p.append(retry);
    root.append(p);
  }

  // From the local activity log
  const tags = tagSummary(state.activity).filter((t) => t.hints || t.codes).slice(0, 8);
  const problems = Object.keys(state.activity).length;
  if (tags.length) {
    root.append(renderBars("Where you asked for the most help (hints + full solutions)", tags.map((t) => ({ label: t.tag, value: t.hints + t.codes, tone: "mid" }))));
  } else {
    root.append(node("p", "muted small", `${problems ? `${problems} problem${problems > 1 ? "s" : ""} logged so far.` : "No activity logged yet."} Use hints, reviews, Visualize and Practice and this fills in.`));
  }

  if (state.plan) {
    root.append(renderPlan(state.plan));
    if (state.memory) {
      const mem = node("div", "pf-card pf-memory");
      mem.append(node("div", "sc-label", "What the mentor remembers about you"), node("p", "sc-comment", state.memory));
      const forget = node("button", "link small", "Forget this");
      forget.onclick = async () => { state.memory = ""; await store.remove(["profile:memory"]); renderProfileView(); };
      mem.append(forget);
      if (state.settings.useMemory === false) mem.append(node("p", "muted small", "Memory is off in Settings, so Tutor answers don't use it."));
      root.append(mem);
    }
    root.append(node("p", "muted small", `Plan made ${new Date(state.plan.createdAt).toLocaleDateString()}.`));
  }
}

async function generatePlan() {
  if (needsKey(state.settings)) return openSettings();
  if (state.controller) return;
  if (!Object.keys(state.activity).length && !(state.stats && state.stats.ok)) {
    return showError("There's no data to plan from yet. Work on a few problems (hints, reviews, Practice) or open leetcode.com while signed in.");
  }
  setBusy(true);
  state.controller = new AbortController();
  const btn = $("pf-generate");
  if (btn) btn.textContent = "Thinking about your progress…";
  try {
    // Retrieve notes for the topics where the student needed the most help.
    const weak = tagSummary(state.activity).sort((a, b) => b.hints + b.codes - (a.hints + a.codes)).slice(0, 4).map((t) => t.tag);
    const found = weak.length ? await retrieve({ question: `practice problems ${weak.join(" ")}`, tags: weak, k: 5 }) : { context: "" };
    const text = await json({
      settings: state.settings,
      system: PLAN_SYSTEM,
      prompt: planPrompt({ activity: state.activity, stats: state.stats, retrieved: found.context }),
      schema: PLAN_SCHEMA,
      signal: state.controller.signal,
    });
    const plan = parsePlan(text);
    if (!plan) throw new Error("The plan didn't come back in a usable shape. Try again.");
    state.plan = plan;
    state.memory = plan.memory;
    await store.set({ "profile:plan": plan, "profile:memory": plan.memory });
  } catch (e) {
    if (e.name !== "AbortError") { renderProfileView(); return showError(e.message || String(e)); }
  } finally {
    state.controller = null;
    setBusy(false);
  }
  renderProfileView();
}

// ---------------- settings ----------------
function updateRagStatus() {
  const n = state.retriever.chunks.length;
  const how = state.retriever.vectors
    ? "hybrid search (BM25 keywords + Gemini embeddings + topic tags)"
    : semanticOn() ? "keyword search now; semantic search turns on with the first question" : "keyword search (BM25) + topic tags";
  $("s-rag-status").textContent = `${PATTERNS.length} patterns, ${n} chunks. ${how}.`;
}

async function loadSettings() {
  const r = await store.get(["settings", "view", "activity", "profile:plan", "profile:memory"]);
  Object.assign(state.settings, r.settings || {});
  if (r.view === "practice" || r.view === "profile") state.view = r.view;
  state.activity = r.activity || {};
  state.plan = r["profile:plan"] || null;
  state.memory = r["profile:memory"] || "";
}

function setModelOptions(names, selected) {
  const sel = $("s-model");
  sel.replaceChildren(...names.map((n) => new Option(n, n)));
  if (selected && !names.includes(selected)) sel.prepend(new Option(selected, selected));
  sel.value = selected || names[0] || "";
}

function setStatus(msg, kind) {
  $("s-status").textContent = msg;
  $("s-status").className = `small ${kind || ""}`;
}

const NANO_TEXT = {
  available: "✓ On-device model is ready on this computer.",
  downloadable: "On-device model can be used. Chrome downloads it (about 2-4 GB) the first time you ask something.",
  downloading: "Chrome is downloading the on-device model…",
  unavailable: "On-device model isn't available here. It needs desktop Chrome 138+ (extension) or 148+ (web), and a GPU with more than 4 GB VRAM or 16 GB RAM.",
};

async function openSettings() {
  $("s-provider").value = state.settings.provider || "auto";
  $("s-key").value = state.settings.apiKey;
  $("s-level").value = state.settings.level;
  $("s-lang").value = state.settings.lang;
  $("s-subs").checked = state.settings.useSubmissions !== false;
  $("s-memory").checked = state.settings.useMemory !== false;
  $("s-rag").checked = ragOn();
  updateRagStatus();
  $("s-proxy").value = state.settings.proxyUrl || "";
  $("s-curl").value = state.settings.customUrl || "";
  $("s-ckey").value = state.settings.customKey || "";
  $("s-cstatus").textContent = "";
  showProviderFields();
  $("s-theme").value = state.settings.theme === "light" ? "light" : "dark";
  setModelOptions([], modelName());
  setStatus(needsKey(state.settings) ? "Add your free Gemini API key, or choose the on-device model." : "");
  $("settings").hidden = false;
  $("s-nano").textContent = "Checking on-device AI…";
  $("s-nano").textContent = NANO_TEXT[await nanoAvailability()] || "";
}

function showProviderFields() {
  const p = $("s-provider").value;
  $("s-custom").hidden = p !== "custom" && !(p === "auto" && $("s-curl").value);
  $("s-gemini").hidden = p === "custom" || p === "nano";
  $("s-nano").hidden = p === "custom" || p === "gemini";
}

// The extension may only call hosts it has permission for: ask for the API's origin once (needs a click).
async function allowOrigin(url) {
  if (WEB || !chrome.permissions) return true;
  let origin;
  try { origin = `${new URL(url).origin}/*`; } catch { return false; }
  try {
    if (await chrome.permissions.contains({ origins: [origin] })) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

async function testCustom() {
  const url = $("s-curl").value.trim();
  if (!url) return ($("s-cstatus").textContent = "Add the URL first.");
  $("s-cstatus").textContent = "Connecting…";
  $("s-cstatus").className = "small muted";
  try {
    if (!(await allowOrigin(url))) throw new Error("Permission to contact this URL was not granted.");
    const model = await testConnection(url, $("s-ckey").value.trim());
    $("s-cstatus").textContent = `Connected ✓ ${model}`;
    $("s-cstatus").className = "small ok";
  } catch (e) {
    $("s-cstatus").textContent = e.message;
    $("s-cstatus").className = "small err";
  }
}

async function loadModelList() {
  const key = $("s-key").value.trim();
  if (!key) return setStatus("Paste your API key first.", "err");
  setStatus("Loading models…");
  try {
    const names = await listModels(key);
    const keep = names.includes($("s-model").value) ? $("s-model").value : pickDefaultModel(names);
    setModelOptions(names, keep);
    setStatus(`Key works ✓ (${names.length} models available)`, "ok");
    return true;
  } catch (e) {
    setStatus(e.message, "err");
    return false;
  }
}

async function saveSettings() {
  const key = $("s-key").value.trim();
  if (key && key !== state.settings.apiKey && $("s-model").options.length <= 1) {
    if (!(await loadModelList())) return;
  }
  const provider = $("s-provider").value;
  if (provider === "gemini" && !key) return setStatus("The Gemini API needs a key. Paste one, or pick the on-device model.", "err");
  const customUrl = $("s-curl").value.trim().replace(/\/+$/, "");
  if (provider === "custom" && !customUrl) return setStatus("Add your API's URL first.", "err");
  if (customUrl && !(await allowOrigin(customUrl))) return setStatus("Chrome needs permission to contact your API. Press Save again and choose Allow.", "err");
  state.settings = {
    provider,
    apiKey: key,
    model: $("s-model").value,
    level: $("s-level").value,
    lang: $("s-lang").value,
    useSubmissions: $("s-subs").checked,
    useMemory: $("s-memory").checked,
    useRag: $("s-rag").checked,
    customUrl,
    customKey: $("s-ckey").value.trim(),
    proxyUrl: $("s-proxy").value.trim().replace(/\/+$/, ""),
    theme: $("s-theme").value,
  };
  applyTheme(state.settings.theme);
  await store.set({ settings: state.settings });
  updateProviderPill();
  $("settings").hidden = true;
}

// ---------------- wiring ----------------
function bind() {
  document.querySelectorAll("#actions button").forEach((b) => (b.onclick = () => runMode(b.dataset.mode)));
  $("btn-send").onclick = () => {
    const t = $("input").value.trim();
    if (!t) return;
    $("input").value = "";
    autosize();
    send(t, undefined, true);
  };
  $("input").addEventListener("input", autosize);
  $("btn-theme").onclick = toggleTheme;
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("btn-send").click(); }
  });
  $("btn-stop").onclick = () => state.controller && state.controller.abort();
  $("btn-clear").onclick = async () => {
    if (inProfile()) {
      if (!confirm("Clear your activity log, study plan and the mentor's memory?")) return;
      Object.assign(state, { activity: {}, plan: null, memory: "" });
      await store.remove(["activity", "profile:plan", "profile:memory"]);
      return renderProfileView();
    }
    if (!state.slug) return;
    if (inPractice()) {
      if (confirm("Reset this practice session? The prompt log and feedback will be deleted.")) await resetPractice();
      return;
    }
    if (!confirm("Clear the chat and hints for this problem?")) return;
    state.history = []; state.hintLevel = 1;
    await store.remove([`chat:${state.slug}`, `hint:${state.slug}`]);
    renderHistory(); updateHintButton();
  };
  $("btn-settings").onclick = openSettings;
  $("provider-pill").onclick = openSettings;
  $("s-cancel").onclick = () => ($("settings").hidden = true);
  $("s-load").onclick = loadModelList;
  $("s-save").onclick = saveSettings;
  $("s-provider").onchange = showProviderFields;
  $("s-ctest").onclick = testCustom;
  $("lang").onchange = updateLangNote;
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $("pr-start").onclick = startPractice;
  $("pr-finish").onclick = finishPractice;
  $("pr-new").onclick = resetPractice;
  setInterval(() => inPractice() && updateClock(), 1000);

  if (WEB) {
    $("w-load").onclick = () => webLoadSlug($("w-slug").value);
    $("w-slug").addEventListener("keydown", (e) => e.key === "Enter" && $("w-load").click());
    $("w-paste-toggle").onclick = () => ($("w-paste").hidden = !$("w-paste").hidden);
    $("w-use").onclick = webUsePasted;
    $("w-sample").onclick = () => { history.replaceState(null, "", location.pathname); loadProblem(null, demo.problem.titleSlug, demo.problem); };
    $("p-change").onclick = () => { state.changingProblem = !state.changingProblem; renderProblem(); };
  } else {
    chrome.tabs.onActivated.addListener(() => refreshProblem());
    chrome.tabs.onUpdated.addListener((_id, info, tab) => {
      if (tab.active && (info.url || info.status === "complete")) refreshProblem();
    });
  }
}

(async function init() {
  fillLangSelect($("lang"), true);
  fillLangSelect($("s-lang"), true);
  await loadSettings();
  $("lang").value = state.settings.lang;
  applyTheme(state.settings.theme);
  bind();
  updateProviderPill();
  renderPractice();
  renderProblem();
  if (WEB) await initWeb();
  else await refreshProblem();
  if (state.view === "profile") { loadStats(); renderProfileView(); }
  // First run: no key and no on-device model means nothing can answer yet, so show Settings.
  if (!WEB && (needsKey(state.settings) || (resolveProvider(state.settings) === "nano" && (await nanoAvailability()) === "unavailable"))) openSettings();
})();
