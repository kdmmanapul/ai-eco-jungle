import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The simulation must have no hidden inputs (documentation/claude/rules/simulation.md). The edit hook catches most
// slips as they are typed; this test catches the rest, whoever or whatever made the change.
// It lives here, not in packages/sim, because it reads files and the engine's package has no file access at all.

const SIM_SRC = fileURLToPath(new URL("../../../packages/sim/src/", import.meta.url));

const BANNED: { pattern: RegExp; name: string }[] = [
  { pattern: /\bMath\.random\s*\(/, name: "Math.random()" },
  { pattern: /\bcrypto\.(randomUUID|getRandomValues)\s*\(/, name: "crypto randomness" },
  { pattern: /\bDate\.now\s*\(/, name: "Date.now()" },
  { pattern: /\bnew\s+Date\s*\(/, name: "new Date()" },
  { pattern: /\bperformance\.now\s*\(/, name: "performance.now()" },
  { pattern: /\bset(Timeout|Interval)\s*\(/, name: "setTimeout or setInterval" },
  { pattern: /\bprocess\.(env|hrtime|stdout|stderr)\b/, name: "process" },
  { pattern: /\bconsole\.\w+\s*\(/, name: "console output" },
  { pattern: /\b(async\s+function|await\s|new\s+Promise\b)/, name: "async code" },
  {
    pattern: /\bMath\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log|log2|log10|cbrt|hypot)\s*\(/,
    name: "a Math function whose last digits vary",
  },
  { pattern: /from\s+"node:|require\s*\(/, name: "a Node module" },
];

/** Removes comments, so that a rule may be named in one without tripping the scan. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

describe("the simulation package", () => {
  const files = sourceFiles(SIM_SRC);

  it("has source files to scan", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("makes no call that brings in a hidden input", () => {
    const problems: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      const code = stripComments(lines.join("\n")).split("\n");
      code.forEach((line, i) => {
        if ((lines[i] ?? "").includes("determinism-ok:")) return;
        for (const rule of BANNED) if (rule.pattern.test(line)) problems.push(`${file}:${i + 1} uses ${rule.name}`);
      });
    }
    expect(problems).toEqual([]);
  });

  it("imports nothing but @ecofight/shared and its own files", () => {
    const problems: string[] = [];
    for (const file of files) {
      const source = stripComments(readFileSync(file, "utf8"));
      for (const match of source.matchAll(/from\s+"([^"]+)"/g)) {
        const from = match[1] ?? "";
        if (from !== "@ecofight/shared" && !from.startsWith("./")) problems.push(`${file} imports ${from}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
