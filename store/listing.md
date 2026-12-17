# Store listing (Chrome Web Store / Microsoft Edge Add-ons)

**Name:** LeetCode Mentor

**Summary (132 characters max):**
AI mentor for LeetCode: hints, animated dry runs, code review, mock interviews and a study plan. Gemini or on-device AI.

**Category:** Education (Chrome) / Developer tools or Education (Edge)

**Description:**
LeetCode Mentor opens next to any LeetCode problem and teaches you to solve it, instead of just handing you the answer.

• Understand: the problem in plain words, edge cases and what the constraints allow, with no spoilers
• Hints 1 to 4: one nudge at a time
• Build logic: brute force → key insight → optimized approach, with the why behind every step
• Visualize: an animated, step-by-step dry run of the solution
• Trace my code: replays YOUR code and stops at the step where it goes wrong
• Review my code: a verdict, a failing input and the minimal fix
• Reads your past submissions (optional) to tailor hints to what you already tried
• Practice: a timed AI-assisted interview with a scorecard that grades how well you used AI
• Profile: your strengths, weak spots and a 7-day study plan, and the mentor remembers your weak spots

Runs on your own free Gemini API key, or fully on your computer with Chrome's built-in Gemini Nano (no key, offline). No account, no server: your data stays in your browser.

**Single purpose:** Help users understand and practise LeetCode problems with an AI tutor in the side panel.

**Permission justifications:**
- sidePanel: the tutor UI lives in the side panel.
- storage: saves settings, chats and progress locally.
- scripting: reads the problem, the code editor and the user's own submissions from the LeetCode tab.
- tabs: knows which LeetCode problem is open, to load it automatically.
- Host leetcode.com / leetcode.cn: same as scripting.
- Host generativelanguage.googleapis.com: sends the user's requests to the Gemini API with their own key.

**Data usage disclosures:** collects no data. Website content and user-written code are sent to Google's Gemini API only when the user asks for an answer and chose the Gemini API.

**Privacy policy URL:** https://github.com/AnnieMahajan454/leetcode-mentor/blob/main/PRIVACY.md

**Screenshots (1280×800):** run `npm run serve`, open sidepanel.html, click "try a sample", and capture Tutor, Visualize, Practice and Profile.
