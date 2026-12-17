// Sample data used only when sidepanel.html is opened outside the extension (UI preview).
export const problem = {
  questionFrontendId: "3665",
  title: "Twisted Mirror Path Count",
  titleSlug: "twisted-mirror-path-count",
  difficulty: "Medium",
  topicTags: [{ name: "Array" }, { name: "Dynamic Programming" }, { name: "Matrix" }],
  hints: [],
  codeSnippets: [{ langSlug: "java", code: "class Solution {\n    public int uniquePaths(int[][] grid) {\n        \n    }\n}" }],
  content: "<p>Given an <code>m x n</code> binary grid where 1 is a mirror… Return the number of paths modulo 10<sup>9</sup> + 7.</p>",
};

export const editor = {
  lang: "java",
  code: "class Solution {\n    public int uniquePaths(int[][] grid) {\n        // ...\n        dp[0][0][0] = 1;\n        dp[0][0][1] = 1;\n    }\n}",
};

export const history = [
  { role: "user", label: "🔍 Review my code", text: "(review prompt)" },
  {
    role: "model",
    tools: [
      { text: "Checked your last 5 submissions (3 Wrong Answer, 1 TLE, 1 Compile Error)" },
      { text: "Read your submission #1432871 (Wrong Answer, Java)" },
    ],
    text: `*Your last 3 attempts failed with an answer exactly twice the expected one, so this review starts with how the start cell is seeded.*

### Verdict
**Has bugs.** Every answer comes out exactly doubled.

### Bugs
**Line:** \`dp[0][0][1] = 1;\`

The start cell is empty, and on an empty cell both directions do the *same* thing (push right and push down). Seeding both slots sends **2** ways out of the start instead of 1.

| Grid | Expected | Yours |
|---|---|---|
| \`[[0,0],[0,0]]\` | 2 | 4 |
| \`[[0,1,0],[0,0,1],[1,0,0]]\` | 5 | 10 |

### Minimal fix
\`\`\`java
dp[0][0][0] = 1;   // keep
// dp[0][0][1] = 1; ← delete
\`\`\`

### Complexity
O(m·n) time, O(m·n) space. Fine for the constraints.`,
  },
];

// A "Trace my code" result, to preview the animated dry run without an API key.
const g = (rows) => JSON.stringify(rows);
history.push(
  { role: "user", label: "🐞 Trace my code on [[0,0],[0,0]]", text: "🐞 Trace my code on [[0,0],[0,0]]" },
  {
    role: "model",
    text: "(Visual dry run shown in the panel) Your code on a 2×2 empty grid returns 4 instead of 2.",
    trace: {
      title: "Your code on a 2×2 empty grid",
      input: "grid = [[0,0],[0,0]]",
      idea: "ways[i][j] = dp[i][j][0] + dp[i][j][1], the number of ways to reach each cell. Watch the start cell.",
      steps: [
        { line: "dp[0][0][0] = 1; dp[0][0][1] = 1;", note: "Both directions are seeded, so the start already counts 2 ways. It should be 1: an empty start cell has only one way to begin.",
          vars: [{ name: "ways", kind: "grid", value: g([[2, 0], [0, 0]]), highlight: [0], pointers: [] }, { name: "expected at start", kind: "value", value: "1", highlight: [], pointers: [] }] },
        { line: "ways[0][1] += ways[0][0]   // move right", note: "Every way into (0,0) carries over to (0,1), including the extra one.",
          vars: [{ name: "ways", kind: "grid", value: g([[2, 2], [0, 0]]), highlight: [1], pointers: [] }, { name: "expected at start", kind: "value", value: "1", highlight: [], pointers: [] }] },
        { line: "ways[1][0] += ways[0][0]   // move down", note: "Same for the cell below: 2 instead of 1.",
          vars: [{ name: "ways", kind: "grid", value: g([[2, 2], [2, 0]]), highlight: [2], pointers: [] }, { name: "expected at start", kind: "value", value: "1", highlight: [], pointers: [] }] },
        { line: "ways[1][1] = ways[0][1] + ways[1][0]", note: "The target adds both neighbours: 2 + 2 = 4.",
          vars: [{ name: "ways", kind: "grid", value: g([[2, 2], [2, 4]]), highlight: [3], pointers: [] }, { name: "expected at start", kind: "value", value: "1", highlight: [], pointers: [] }] },
        { line: "return ways[m-1][n-1]   // 4, expected 2", note: "This is where it goes wrong: every path was counted twice because of the double seed. Delete dp[0][0][1] = 1.",
          vars: [{ name: "returned", kind: "value", value: "4", highlight: [], pointers: [] }, { name: "expected", kind: "value", value: "2", highlight: [], pointers: [] }] },
      ],
      answer: "4 (expected 2)",
      complexity: "O(m·n) time and space: fine for the constraints once the seed is fixed.",
    },
  }
);

// A finished Practice round, to preview the scorecard.
const start = Date.parse("2026-11-20T18:00:00Z");
export const practice = {
  status: "done",
  minutes: 30,
  startedAt: start,
  endedAt: start + 24 * 60000 + 13000,
  log: [
    { at: "2026-11-20T18:04:10Z", elapsed: "04:10", text: "What does the mirror do to the direction exactly? Is it a turn from right to down only?" },
    { at: "2026-11-20T18:11:32Z", elapsed: "11:32", text: "I'm thinking dp[i][j][dir]. Is O(m*n) states enough for m, n up to 500?" },
    { at: "2026-11-20T18:19:05Z", elapsed: "19:05", text: "My answer for [[0,0],[0,0]] is 4, expected 2. Why?" },
    { at: "2026-11-20T18:21:40Z", elapsed: "21:40", text: "just give me the fixed code" },
  ],
  history: [
    { role: "user", text: "My answer for [[0,0],[0,0]] is 4, expected 2. Why?" },
    { role: "model", text: "You seed **both** directions at the start cell. On an empty cell both directions move the same way, so every path is counted twice. Seed only `dp[0][0][0] = 1`." },
  ],
  tools: [
    { text: "Checked your last 1 submission (1 Accepted)" },
    { text: "Read your submission #1432990 (Accepted, Java)" },
  ],
  scorecard: {
    overallScore: 7,
    problemSolving: { score: 8, comment: "Found the 3-D DP state early and checked the complexity against the constraints before coding." },
    aiUsage: {
      score: 6,
      comment: "Most prompts were specific and checkable. The last one asked for finished code instead of applying the explained one-line fix.",
      goodPrompts: [
        "I'm thinking dp[i][j][dir]. Is O(m*n) states enough for m, n up to 500?",
        "My answer for [[0,0],[0,0]] is 4, expected 2. Why?",
      ],
      weakPrompts: ["just give me the fixed code"],
    },
    codeQuality: { score: 7, comment: "Clear loops and names. The modulo is repeated in three places; one helper would read better." },
    correctness: { verdict: "Correct", comment: "Accepted on LeetCode at 23:50, during the session." },
    improvements: [
      "Dry-run the smallest grid by hand before submitting; it shows the double-seeding bug in seconds.",
      "When the AI explains a fix, apply it yourself and ask it to check your version.",
      "Say the state definition out loud before coding, e.g. dp[i][j][d] = ways to reach (i, j) moving in direction d.",
    ],
    interviewerVerdict: "Hire",
  },
  rawFeedback: null,
};
