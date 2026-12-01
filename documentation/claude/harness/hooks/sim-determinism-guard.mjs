#!/usr/bin/env node
// Claude Code hook: PostToolUse on Edit | Write | MultiEdit.
//
// The simulation in web-app/packages/sim must be deterministic: the same seed
// and commands always give the same world (see documentation/claude/rules/simulation.md).
// After an edit to a file in that package, this script scans the file for calls
// that bring in hidden inputs. If it finds one it exits with code 2 and explains
// on stderr, which Claude Code feeds back to Claude so it can fix the edit.
//
// Escape hatch: end the line with  // determinism-ok: <reason>
// Tests (*.test.ts) and benchmarks (*.bench.ts) are not checked.

import { existsSync, readFileSync } from "node:fs";

const BANNED = [
  { re: /\bMath\.random\s*\(/, name: "Math.random()", fix: "use the seeded generator from the world context" },
  { re: /\bcrypto\.(randomUUID|getRandomValues)\s*\(/, name: "crypto randomness", fix: "use the seeded generator from the world context" },
  { re: /\bDate\.now\s*\(/, name: "Date.now()", fix: "use the tick counter; it is the only clock in the simulation" },
  { re: /\bnew\s+Date\s*\(/, name: "new Date()", fix: "use the tick counter; it is the only clock in the simulation" },
  { re: /\bperformance\.now\s*\(/, name: "performance.now()", fix: "use the tick counter; measure timing in the harness instead" },
  { re: /\bset(Timeout|Interval)\s*\(/, name: "setTimeout/setInterval", fix: "a tick is synchronous; schedule by tick number" },
  { re: /\bprocess\.env\b/, name: "process.env", fix: "pass configuration in through the world config object" },
];

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

/** Removes comments from one line, carrying block-comment state across lines. */
function stripComments(line, state) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (state.inBlock) {
      const end = line.indexOf("*/", i);
      if (end === -1) return out;
      state.inBlock = false;
      i = end + 2;
      continue;
    }
    if (line.startsWith("/*", i)) {
      state.inBlock = true;
      i += 2;
      continue;
    }
    if (line.startsWith("//", i)) return out;
    out += line[i];
    i += 1;
  }
  return out;
}

const raw = await readStdin();
let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0); // not a payload we understand; never get in the way
}

const filePath = payload?.tool_input?.file_path;
if (typeof filePath !== "string") process.exit(0);

const normalized = filePath.replace(/\\/g, "/").toLowerCase();
const inSim = normalized.includes("/web-app/packages/sim/");
const isSource = /\.(ts|tsx|mts)$/.test(normalized);
const isExempt = /\.(test|bench)\.(ts|tsx|mts)$/.test(normalized);
if (!inSim || !isSource || isExempt || !existsSync(filePath)) process.exit(0);

const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
const state = { inBlock: false };
const problems = [];

lines.forEach((line, index) => {
  const code = stripComments(line, state);
  if (line.includes("determinism-ok:")) return;
  for (const rule of BANNED) {
    if (rule.re.test(code)) {
      problems.push(`  ${filePath}:${index + 1}  ${rule.name}: ${rule.fix}`);
    }
  }
});

if (problems.length === 0) process.exit(0);

process.stderr.write(
  [
    "The simulation package must stay deterministic (same seed and commands, same world).",
    "This edit adds a hidden input:",
    ...problems,
    "Fix the lines above. If a line truly needs the call, end it with `// determinism-ok: <reason>`.",
    "Rules: documentation/claude/rules/simulation.md",
    "",
  ].join("\n"),
);
process.exit(2);
