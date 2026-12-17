# Changelog

## 2.2.1 (2026-12-17)

### Changed
- Much more room for the chat. Mode tabs moved into the header and the language picker into the composer. Once a conversation starts, the problem card shrinks to one line and the 8 actions become a single row: icons in the side panel with names in tooltips, icons with names in wide windows. On a 750 px tall window the chat now starts at about 150 px instead of about 550 px.
- A "Thinking · Ns" timer shows until the first words arrive.

### Faster on-device answers
- Gemini Nano keeps one prepared session per problem and clones it for every answer, so it no longer re-reads the whole statement each time. The session is warmed up in the background when a problem opens (only if the model is already downloaded).
- Retrieved notes are sent with the question instead of in the system prompt, so the system prompt stays the same for the whole problem.
- On-device answers are asked to stay under about 180 words and get 2 retrieved notes instead of 4.

## 2.2.0 (2026-12-17)

### Added
- `server/`: self-hosted Mentor API. FastAPI gateway with API keys, per-key rate limits, size and token caps, CORS and a pinned model, in front of llama.cpp serving Qwen2.5-Coder 1.5B (GGUF). Dockerfile for Hugging Face Spaces, docker-compose, and an Ollama option. 8 pytest tests with a fake model server.
- "My own API" provider in the extension (`openai.js`): OpenAI-compatible streaming, tool calls for the submissions agent, `json_schema` structured output, Test connection, and a per-host permission request.

### Fixed
- Settings opened on every start for users without a Gemini key, even when another provider was set up.

## 2.1.0 (2026-12-17)

### Added
- RAG: a knowledge base of 34 original DSA pattern notes (`kb.js`, 136 chunks) and a hybrid retriever (`rag.js`) that fuses BM25, Gemini embeddings (`gemini-embedding-001`, cached in the browser) and topic-tag overlap with Reciprocal Rank Fusion.
- Retrieved notes are added to Tutor and Practice prompts and to study-plan generation. Answers cite them as [n], and a collapsible Sources line shows each note and which retriever matched it.
- Spoiler control: Understand and Hints 1-2 never retrieve "approach" chunks.
- Setting "Ground answers in the pattern knowledge base (RAG)", with index status.
- Retrieval evaluation (`npm run eval`): 30 labelled queries; keyword + tags scores Recall@3 0.97 and MRR 0.92. Unit tests check that Recall@3 stays at or above 0.9.

## 2.0.0 (2026-12-17)

### Added
- 🎬 **Visualize** and 🐞 **Trace my code**: the model returns a JSON execution trace (`TRACE_SCHEMA`) and the panel animates it with play/pause, a scrubber, highlighted cells, named pointers and change highlighting. Trace my code replays your own code and marks the step where it goes wrong. Text typed in the input box is used as the input to trace.
- 📈 **Profile** view: LeetCode stats (solved per difficulty and topic, via `matchedUser`), a local activity log, and a 7-day study plan (`PLAN_SCHEMA`) with strengths and weak spots backed by your numbers.
- **Long-term memory**: the plan's memory note is added to Tutor prompts. Visible and deletable in Profile, with a Settings switch.
- ⚡ **On-device AI** through Chrome's Prompt API (Gemini Nano), with streaming, structured output (`responseConstraint`) and download progress. New "AI model runs on" setting: Auto, Gemini API or On-device.
- `ai.js` provider router so every feature works on both models.
- 🌐 **Web version** for GitHub Pages: pick a problem by pasting its statement or by URL through an optional Cloudflare Worker (`proxy/`), a code box for Review, Trace and Practice, and a no-key sample with a preview dry run.
- Model pill in the header showing which model answers.
- Unit tests (`npm test`), CI, a GitHub Pages deploy workflow and a release workflow that attaches the extension zip. `PRIVACY.md` and a store listing in `store/`.

### Changed
- New UI: dark theme by default (light theme in the header or Settings), SVG icons instead of emoji, a compact 4-column toolbar, segmented tabs, an editor-style composer and monospace accents for code, tags and stats.

### Fixed
- Practice scorecards could come back cut off or empty on thinking models: JSON calls now leave room for reasoning tokens and report truncation clearly instead of showing a broken reply.
- Gemini 3+ models were sent `temperature: 0.4`, which Google advises against for them (it can cause loops). They now keep their default.
- A hint could be used up without an answer if the request never started (e.g. no key yet).
- The default model fell back to `gemini-2.5-flash`; it now uses the `gemini-flash-latest` alias until models are loaded.
- The chat jumped to the wrong place after switching between Tutor and Practice.
- The README's LinkedIn link was a placeholder.

## 1.1.0 (2026-11-25)

### Added
- Agentic tool calling: Gemini can call `get_my_submissions`, `get_submission_code` and `get_recent_accepted`, which read your own LeetCode submissions through GraphQL in the LeetCode tab. Used for hints, code reviews, follow-ups and Practice feedback, with up to 3 tool rounds per answer.
- Tool-call chips above answers, e.g. "🔧 Checked your last 5 submissions (3 Wrong Answer, 1 TLE)".
- Settings toggle "Use my past submissions" (on by default).
- Practice mode (AI-assisted interview): a timer, a chat that acts as your AI assistant, and a per-problem log of every prompt with its time.
- "Finish & get feedback": a JSON scorecard (Gemini `responseSchema`) for problem solving, AI usage, code quality and correctness, with 3 tips and a hire verdict.
- README with architecture diagrams and screenshots, MIT license, `.gitignore`.

### Fixed
- A reply that was stopped while switching problems could be saved into the new problem's chat.

## 1.0.0

### Added
- Side panel Tutor: Understand, Hint 1-4, Build logic, Topics & traps, Write code, Review my code, and a follow-up chat.
- Live problem fetch through LeetCode's GraphQL API, with a page-reading fallback.
- Streaming Gemini answers, three explanation levels, and per-problem chat and hint memory.
