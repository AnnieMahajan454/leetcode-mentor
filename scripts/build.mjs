// Builds two outputs with no dependencies:
//   dist/extension/      the Chrome extension (zipped to dist/leetcode-mentor-<version>.zip for the Web Store)
//   dist/site/           the web version for GitHub Pages (index.html = the side panel page)
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SHARED = [
  "sidepanel.html", "sidepanel.css", "sidepanel.js", "ai.js", "gemini.js", "nano.js", "leetcode.js", "prompts.js",
  "practice.js", "visualize.js", "profile.js", "web.js", "rag.js", "kb.js", "openai.js", "lib", "icons",
];
const EXTENSION = [...SHARED, "manifest.json", "background.js"];
const SITE = [...SHARED, "demo.js", "assets"];

const { version } = JSON.parse(readFileSync("manifest.json", "utf8"));
rmSync("dist", { recursive: true, force: true });

mkdirSync("dist/extension", { recursive: true });
for (const f of EXTENSION) cpSync(f, `dist/extension/${f}`, { recursive: true });

mkdirSync("dist/site", { recursive: true });
for (const f of SITE) cpSync(f, `dist/site/${f}`, { recursive: true });
copyFileSync("dist/site/sidepanel.html", "dist/site/index.html");
writeFileSync("dist/site/.nojekyll", "");

// The demo data isn't needed in the extension: sidepanel.js only imports it on the web.
const zip = `leetcode-mentor-${version}.zip`;
try {
  execFileSync("zip", ["-qr", `../${zip}`, "."], { cwd: "dist/extension" });
  console.log(`dist/${zip}`);
} catch {
  console.log("zip not found: skipped the zip (dist/extension is ready to load unpacked).");
}
console.log("dist/extension and dist/site are ready.");
