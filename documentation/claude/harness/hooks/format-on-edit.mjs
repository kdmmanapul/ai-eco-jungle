#!/usr/bin/env node
// Claude Code hook: PostToolUse on Edit | Write | MultiEdit.
//
// Formats the edited file with Biome so formatting never shows up in diffs.
// It does nothing until Biome is installed in the workspace (Phase 1), nothing
// for files outside web-app/, and it never blocks: it always exits 0.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FORMATTABLE = new Set([".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".json", ".jsonc", ".css"]);

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

try {
  const payload = JSON.parse(await readStdin());
  const filePath = payload?.tool_input?.file_path;
  if (typeof filePath !== "string") process.exit(0);

  // This script lives at <repo>/documentation/claude/harness/hooks/.
  const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
  const webApp = path.join(repoRoot, "web-app");
  const absolute = path.resolve(filePath);

  const relative = path.relative(webApp, absolute);
  const insideWebApp = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  const skipped = relative.split(path.sep).some((part) => part === "node_modules" || part === ".next" || part === "dist");
  if (!insideWebApp || skipped || !FORMATTABLE.has(path.extname(absolute)) || !existsSync(absolute)) {
    process.exit(0);
  }

  // Run Biome's Node entry point directly: no shell, so it behaves the same on Windows.
  const biome = path.join(webApp, "node_modules", "@biomejs", "biome", "bin", "biome");
  if (!existsSync(biome)) process.exit(0);

  spawnSync(process.execPath, [biome, "format", "--write", absolute], {
    cwd: webApp,
    stdio: "ignore",
    timeout: 15_000,
  });
} catch {
  // Formatting is a convenience. Never fail the edit because of it.
}
process.exit(0);
