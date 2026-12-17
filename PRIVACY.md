# Privacy policy: LeetCode Mentor

_Last updated: 17 December 2026_

LeetCode Mentor has no server and no account. The developer collects no data.

## What stays on your device
Your Gemini API key, settings, chats, hint progress, Practice logs, activity log, study plan and the mentor's memory note are stored in your browser (`chrome.storage.local` in the extension, `localStorage` on the web version). Uninstalling the extension or clearing site data deletes them. The 🗑 button deletes them per problem, or all Profile data from the Profile view.

## What is sent, and where
- **Gemini API (Google)**, only when you choose it: the problem statement, your questions, your code when you press Review, Trace or Finish, and, if "Use my past submissions" is on, the submission details the model asks for. Google's terms apply: https://ai.google.dev/gemini-api/terms. On the free tier Google may use this content to improve its models.
- **On-device Gemini Nano**: nothing leaves your computer.
- **LeetCode**: the extension reads the problem, your editor and your own submissions from the open LeetCode tab with your existing session. Nothing is sent anywhere else.
- **Web version proxy** (optional, only if you set one): the problem slug, to fetch the public problem statement.

## Permissions
- `sidePanel`: shows the mentor next to LeetCode.
- `storage`: keeps your settings and history locally.
- `scripting`, `tabs` and the leetcode.com host permission: read the open problem, your editor and your submissions.
- `generativelanguage.googleapis.com`: talk to the Gemini API with your key.

## Contact
Open an issue at https://github.com/AnnieMahajan454/leetcode-mentor/issues.
