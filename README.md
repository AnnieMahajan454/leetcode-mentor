# LeetCode Mentor

An AI mentor for LeetCode that teaches instead of just answering: step-by-step hints, **animated dry runs** of the solution or of *your* code, an agent that reads your past submissions, **AI-assisted mock interviews** with a scorecard, and a **personal study plan** with long-term memory of your weak spots. Answers are grounded with **RAG** over a curated knowledge base of 34 DSA patterns, retrieved by hybrid search (BM25 + Gemini embeddings + topic tags). It runs on **your own self-hosted API** (an open-source model behind a FastAPI gateway, in [server/](server/)), on the Gemini API (free key), or **fully on-device** with Chrome's built-in Gemini Nano.

**Live demo: [anniemahajan454.github.io/leetcode-mentor](https://anniemahajan454.github.io/leetcode-mentor/)** (click *try a sample* to see a dry run without a key)

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Gemini API](https://img.shields.io/badge/Gemini%20API-free%20tier-8E75B2?logo=googlegemini&logoColor=white)
![On-device AI](https://img.shields.io/badge/On--device-Gemini%20Nano-34A853?logo=googlechrome&logoColor=white)
![CI](https://github.com/AnnieMahajan454/leetcode-mentor/actions/workflows/ci.yml/badge.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

| Visualize: animated dry run | Agent: reads your submissions | Skill profile and study plan |
|---|---|---|
| ![Animated dry run](assets/visualize.png) | ![Tutor with tool-call chips](assets/tutor-agent.png) | ![Skill profile](assets/profile.png) |

## What's new in 2.2: your own API

- **[server/](server/)**: a self-hosted, OpenAI-compatible **Mentor API**. A FastAPI gateway (API keys, per-key rate limits, size limits, CORS, pinned model, health check) runs in front of **llama.cpp** serving **Qwen2.5-Coder** (open weights, GGUF).
- **Deploy free** on Hugging Face Spaces (Docker, CPU basic), or run it locally with Docker or Ollama. No third-party AI account is needed.
- **Every feature works on it**: streaming answers, the tool-calling agent (OpenAI `tools` format), and structured output through `response_format: json_schema`, which llama.cpp enforces with a grammar.
- **Extension:** Settings → Model provider → **My own API**, with URL, key and *Test connection*. Chrome asks for permission to contact that one host (`optional_host_permissions`).
- **Tests:** 8 gateway tests (pytest, with a fake model server) and 5 client tests. An end-to-end run (fake model → real gateway → extension UI) covered hints with tool calls, Visualize, Practice grading and key rejection.

## What's new in 2.1: RAG

- **Knowledge base.** [kb.js](kb.js) holds original notes on 34 DSA patterns (hash map lookup, sliding window, monotonic stack, binary search on the answer, topological sort, knapsack DP, …). Each pattern is split into 4 chunks: *when to use*, *approach*, *pitfalls* and *practice problems* (136 chunks).
- **Hybrid retrieval.** [rag.js](rag.js) ranks chunks three ways and merges the rankings with Reciprocal Rank Fusion:
  - **BM25 keyword search**, which works offline with no key;
  - **semantic search**: cosine similarity of `gemini-embedding-001` vectors (256 dimensions), built once in the browser in 2 batch calls and cached as packed Float32 data;
  - **topic-tag overlap** with the problem's LeetCode tags, counted at half weight.
- **Grounded answers with citations.** The top 4 chunks (at most 2 per pattern) go into the system prompt. The model cites them as [1], [2], and a collapsible *Sources* line under each answer shows which notes were used and which retriever matched them.
- **Spoiler-aware retrieval.** *Understand* and Hints 1-2 only retrieve *when to use* and *pitfalls* chunks, never the *approach*, so the retrieved notes can't leak the solution.
- **Grounded study plans.** The Profile plan retrieves notes for your weakest topics and prefers their practice problems.
- **Measured.** `npm run eval` scores retrieval on a labelled set of 30 problem descriptions ([eval/retrieval-set.js](eval/retrieval-set.js)). Keyword + tags: **Recall@1 0.87, Recall@3 0.97, MRR 0.92**. With `GEMINI_API_KEY` set it also measures the hybrid retriever. CI fails if Recall@3 drops below 0.9. The set was written alongside the knowledge base, so treat these numbers as a regression check rather than a benchmark.

## What's new in 2.0

- **Visualize / Trace my code (generative UI).** The model returns a step-by-step execution trace as schema-checked JSON (code line, variables, highlighted cells, named pointers), and the panel plays it back with play/pause, a scrubber and highlights for every value that changed. *Trace my code* runs **your** code, bugs included, and stops at the step where it goes wrong. Type an input like `[3,2,4], 6` before pressing it to trace that input.
- **Skill profile and study plan with long-term memory.** A local activity log (hints used per topic, full-solution requests, Practice scores) plus your LeetCode stats (solved per difficulty and per topic) become a 7-day study plan with strengths and weak spots, each backed by your own numbers. The plan also writes a short note about you, which is added to every Tutor answer, so the mentor remembers your weak spots across problems. You can read it, turn it off or delete it.
- **On-device AI.** Pick *On-device Gemini Nano* in Settings and everything runs locally through Chrome's built-in Prompt API: free, offline, private and with no key. *Auto* uses Gemini when a key is saved and on-device AI otherwise. Structured output (scorecards, traces, plans) works on both, through `responseSchema` on Gemini and `responseConstraint` on Nano.
- **Live web version.** The same UI runs as a web page on GitHub Pages: paste a statement (or load by URL through an optional free Cloudflare Worker), write code in the code box, and use Tutor, Visualize, Practice and Profile.
- **Fixes.** The Practice scorecard could come back cut off on thinking models (reasoning tokens counted against a small output limit). Gemini 3 models were sent a low temperature they aren't tuned for. A hint could be used up without an answer. The default model pointed at an older generation. See [CHANGELOG.md](CHANGELOG.md).
- **Redesign.** Dark-first, editor-style UI with a light theme toggle, an SVG icon set and a compact toolbar.
- **Engineering.** Unit tests (`npm test`), CI on every push, auto-deploy of the web version, and a release workflow that attaches the installable zip.

## Features

| Area | Feature | What it does |
|---|---|---|
| **Tutor** | Understand | The problem in plain words, a walkthrough of Example 1, easy-to-miss rules, edge cases, and what the constraints say about the complexity you can afford. No spoilers. |
| | Hint 1 → 4 | One hint at a time: observation → key insight → state / data structure → algorithm outline. |
| | Build logic | Brute force → why it is too slow → key observation → optimized approach, with a dry-run table and complexity. |
| | Topics & traps | Each concept from scratch, with a code template, how to recognize it, interview traps and related problems. |
| | Write code | A solution in your language with LeetCode's exact signature and a line-by-line *why*. |
| | Review my code | Reads your editor, gives a verdict, a failing input (expected vs actual) and the minimal fix. |
| | Visualize / Trace | Animated, step-by-step dry run of the optimal solution or of your own code. |
| **Agent** | Past submissions | For hints, reviews and follow-ups, Gemini can call tools that read your LeetCode submissions (status, failing test, code) and adapts its answer. Each call is shown as a chip. |
| **Practice** | Timed AI-assisted round | A timer, and the chat acts as your AI assistant. Every prompt is logged with its time. |
| | Scorecard | JSON scorecard: problem solving, **how well you used the AI**, code quality, correctness, 3 tips and a hire verdict. |
| **Profile** | Skills and plan | Real stats as bar charts, then a 7-day plan with strengths, weak spots and a memory note for the mentor. |
| **Models** | Gemini or on-device | Gemini API (free key; best quality and the only one with tools) or Chrome's Gemini Nano (no key, offline). |

## How it works

```mermaid
flowchart LR
    subgraph Browser["Your browser"]
        SP["Side panel / web page<br/>sidepanel.js"]
        AI["ai.js<br/>provider router"]
        CS["Script in the LeetCode tab<br/>leetcode.js"]
        N["Gemini Nano<br/>(Prompt API)"]
    end
    SP --> AI
    SP -- "query" --> R["rag.js<br/>BM25 + embeddings + tags → RRF"]
    R -- "top-k notes" --> SP
    KB[("kb.js<br/>34 patterns, 136 chunks")] --> R
    R -. "embedContent" .-> G
    AI -- "on-device" --> N
    AI -- "streamGenerateContent<br/>generateContent (JSON)" --> G["Gemini API"]
    G -. "functionCall" .-> SP
    SP -- "chrome.scripting" --> CS
    CS -- "GraphQL with your session" --> LC[("leetcode.com/graphql")]
```

There is no backend. The extension talks to the LeetCode tab (same-origin requests with your own session) and to the model you picked. The web version uses an optional tiny proxy only to read *public* problem statements.

### The agent loop

```mermaid
sequenceDiagram
    participant P as Side panel
    participant G as Gemini
    participant L as LeetCode tab
    P->>G: Hint 2 + tool declarations
    G-->>P: functionCall get_my_submissions
    P->>L: questionSubmissionList
    L-->>P: 3 Wrong Answer, 1 TLE
    P->>G: functionResponse
    G-->>P: functionCall get_submission_code
    P->>L: submissionDetails
    L-->>P: failing input, expected, actual
    P->>G: functionResponse
    G-->>P: streamed hint text
```

1. The request goes to Gemini with three function declarations: `get_my_submissions`, `get_submission_code` and `get_recent_accepted`.
2. If the reply contains `functionCall` parts, the panel runs each one in the LeetCode tab and sends the results back as `functionResponse` parts (thought signatures are kept, as Gemini 3 requires).
3. This repeats at most 3 times. After that, tools are switched off (`functionCallingConfig.mode = "NONE"`) so the model must answer.

Code: `streamChat` in [gemini.js](gemini.js) and `runTool` in [leetcode.js](leetcode.js).

### Structured output as UI ("generative UI")

Three features ask the model for JSON with a fixed schema and draw it with plain DOM (`textContent`, never model HTML):

| Feature | Schema | Drawn as |
|---|---|---|
| Visualize | `TRACE_SCHEMA` in [visualize.js](visualize.js): steps → line, note, vars (array / grid / map / stack / value), highlights, pointers | Animated player; changed cells are computed by diffing steps |
| Scorecard | `SCORECARD_SCHEMA` in [prompts.js](prompts.js): integer scores, enums for verdicts, exactly 3 tips | Score bars and badges |
| Study plan | `PLAN_SCHEMA` in [profile.js](profile.js): strengths, weak spots with evidence, 7 days, memory note | Cards and day accordions; the charts use real numbers, not model output |

Every reply is validated again before drawing: values are clamped, unknown enums replaced, lists trimmed and bad steps dropped. The same Gemini-dialect schema is converted to standard JSON Schema for Gemini Nano (`toJsonSchema` in [nano.js](nano.js)).

### RAG pipeline

```mermaid
flowchart LR
    Q["Mode + question + problem title, tags, statement"] --> BM["BM25 keyword rank"]
    Q --> EM["Query embedding<br/>gemini-embedding-001"] --> DS["Cosine rank vs cached index"]
    Q --> TG["Tag-overlap rank"]
    BM --> F["Reciprocal Rank Fusion<br/>max 2 chunks per pattern<br/>spoiler filter by mode"]
    DS --> F
    TG --> F
    F --> C["Top 4 notes → system prompt<br/>cited as [n]"] --> A["Answer + Sources"]
```

Without a Gemini key (or with on-device AI) retrieval runs on BM25 and tags only, so RAG still works offline. Code: `Retriever.search` in [rag.js](rag.js) and `retrieve` in [sidepanel.js](sidepanel.js).

### Long-term memory

The study plan returns a 2-3 sentence `memory` note (e.g. *"Struggles to define DP states; prompt them to state dp[i] in words first"*). It is stored locally and added to the Tutor system prompt as background, so hints on a new DP problem lean on your known weak spot. It's visible in the Profile view, can be deleted with one click, and has its own switch in Settings.

## Tech stack and design decisions

- **Plain JavaScript (ES modules), Manifest V3, no build step to run it.** The folder loads as-is with "Load unpacked". `npm run build` only packages the zip and the web version.
- **One UI, two targets.** `sidepanel.html` is the extension panel and, when `chrome.tabs` doesn't exist, the web app (problem picker and code box instead of the LeetCode tab).
- **Provider router.** [ai.js](ai.js) hides whether Gemini or Gemini Nano answers; the UI only calls `chat()` and `json()`.
- **No backend, zero cost.** Gemini's free tier or the on-device model. The optional proxy is a Cloudflare Worker on the free plan.
- **Function calling instead of always sending submissions.** The model decides when past attempts matter.
- **Model-aware requests.** Gemini 3+ keeps its default temperature; JSON calls leave room for thinking tokens and report truncation clearly.
- **Tested.** Pure logic (parsers, schema conversion, activity log, URL parsing) has unit tests in [test/](test/); CI runs them on every push.

## Install

### Chrome or Edge extension

1. Download the latest `leetcode-mentor-x.y.z.zip` from [Releases](https://github.com/AnnieMahajan454/leetcode-mentor/releases) and unzip it, or `git clone https://github.com/AnnieMahajan454/leetcode-mentor.git`.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder.
4. Open a problem such as `https://leetcode.com/problems/two-sum/` and press **Alt+M**.
5. In Settings, either paste a free Gemini key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (no credit card) and click **Load models**, or choose **On-device Gemini Nano**.

On-device AI needs desktop Chrome 138+ and a GPU with more than 4 GB of VRAM or 16 GB of RAM. Chrome downloads the model the first time.

### Web version

Open the [live demo](https://anniemahajan454.github.io/leetcode-mentor/). To load problems by URL there, deploy the proxy once:

```bash
npm i -g wrangler && wrangler login
cd proxy && wrangler deploy
```

Paste the printed `https://leetcode-mentor-proxy.<you>.workers.dev` URL into Settings → Problem proxy URL. The worker only forwards one fixed public query, accepts only `*.github.io` and localhost origins, and caches each problem for a day.

### Develop

```bash
npm test          # unit tests (includes the retrieval quality check)
npm run eval      # retrieval metrics: Recall@1, Recall@3, MRR
npm run build     # dist/extension, dist/site and the zip
npm run serve     # then open http://localhost:8000/sidepanel.html
```

## Privacy

- **Sent to the model:** the problem text, your questions, your code when you click Review, Trace or finish a Practice round, and (if the setting is on) the submission data the model asks for. With on-device AI, nothing leaves your computer.
- **Stays in your browser:** API key, chats, hint progress, Practice logs, the activity log, study plan and memory note (`chrome.storage.local`, or `localStorage` on the web).
- **Free-tier note:** on Gemini's free tier, Google may use prompts to improve its models. Don't send anything confidential.

Full policy: [PRIVACY.md](PRIVACY.md).

## Project structure

```
manifest.json     extension config (Manifest V3)
background.js     opens the side panel on icon click
sidepanel.*       the UI: Tutor, Practice and Profile views, settings, web mode
ai.js             provider router: your own API, Gemini API or on-device Gemini Nano
openai.js         client for OpenAI-compatible APIs (your server): streaming, tool calls, JSON schema
server/           the self-hosted Mentor API: FastAPI gateway + llama.cpp + open model (Docker, HF Spaces)
gemini.js         Gemini client: streaming, agent loop, tool declarations, JSON output
nano.js           Chrome Prompt API client and schema conversion
rag.js            RAG: chunking, BM25, Gemini embeddings, fusion, prompt context
kb.js             knowledge base: 34 DSA pattern notes
eval/             labelled retrieval evaluation set
leetcode.js       runs in the LeetCode tab: problem, editor, submission and profile tools
prompts.js        system prompts, mode templates, Practice prompts, scorecard schema
visualize.js      trace schema, validation and the animated player
profile.js        activity log, study-plan schema, charts
practice.js       Practice timer helpers, scorecard validation and rendering
web.js            web version helpers: slug parsing, pasted problems, proxy client
demo.js           sample problem, chat, trace and scorecard for the web demo
proxy/            optional Cloudflare Worker for the web version
scripts/build.mjs packages the extension zip and the web version
test/             unit tests (node --test)
lib/              marked (MIT) and DOMPurify (Apache-2.0 / MPL-2.0), unmodified
```

## Limitations

- LeetCode has no official API. The GraphQL queries match leetcode.com today and may need updates if LeetCode changes its schema.
- The on-device model is small: fine for hints and explanations, weaker on long traces and grading. Tools (past submissions) need the Gemini API.
- With tools on, one answer can use up to 4 Gemini requests. If you hit free-tier per-minute limits, pick a Flash-Lite model.

## Roadmap

- Publish on the Microsoft Edge Add-ons store (free) and the Chrome Web Store.
- Voice mode for Practice: think out loud and get a communication score.

## Author

**Annie Mahajan**: [GitHub](https://github.com/AnnieMahajan454) · [LinkedIn](https://www.linkedin.com/in/annie-mahajan-1v7i0v4u/)

Released under the [MIT License](LICENSE).
