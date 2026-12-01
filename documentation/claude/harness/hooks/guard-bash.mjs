#!/usr/bin/env node
// Claude Code hook: PreToolUse on Bash | PowerShell.
//
// Blocks three kinds of command that are hard to undo:
//   1. git force-pushes
//   2. recursive deletes of broad paths (the repo root, home, a drive, top-level project folders)
//   3. database commands aimed at a database that is not on this machine
//
// Exit code 2 blocks the command and shows the message on stderr to Claude.
// Anything else exits 0 and the command runs (subject to the normal permission rules).

import path from "node:path";
import { fileURLToPath } from "node:url";

// This script lives at <repo>/documentation/claude/harness/hooks/.
const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const PROTECTED_TOP_LEVEL = new Set([".git", ".claude", "documentation", "assets", "web-app"]);

const BROAD_TARGETS = new Set([
  "", "/", "/*", "~", "~/*", "$home", "${home}", "$env:userprofile", "%userprofile%",
  ".", "./*", "..", "../*", "*",
  ".git", ".claude", "documentation", "assets", "web-app",
]);

const DB_COMMAND = /\bdrizzle-kit\s+(push|migrate|drop)\b|\bdb:(push|migrate|drop|reset)\b|\bpsql\b|\bpg_restore\b|\bdropdb\b/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"]);

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

function block(reason) {
  process.stderr.write(`Blocked by guard-bash: ${reason}\nIf the owner really wants this, ask them to confirm or to run it themselves.\n`);
  process.exit(2);
}

/** Splits a command line into simple commands, then each into unquoted tokens. */
function segments(command) {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) => (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((token) => token.replace(/^["']|["']$/g, "")))
    .filter((tokens) => tokens.length > 0);
}

function isBroadTarget(token, cwd) {
  const cleaned = token.replace(/\\/g, "/").replace(/\/+$/, "").replace(/^\.\//, "").toLowerCase();
  if (BROAD_TARGETS.has(cleaned)) return true;
  if (/^[a-z]:$/.test(cleaned) || /^[a-z]:\/\*$/.test(cleaned)) return true; // a whole drive
  if (/[*?$%~]/.test(token)) return false; // patterns and variables: only the literal list above applies

  // Resolve the path and compare it with the repo: block the repo root, anything
  // above it, and the top-level project folders, however the path was written.
  const windowsStyle = token.replace(/^\/([a-zA-Z])\//, "$1:/"); // Git Bash writes C:\ as /c/
  const absolute = path.resolve(cwd, windowsStyle);
  const upToRepo = path.relative(absolute, REPO_ROOT);
  const isRepoOrAbove = upToRepo === "" || (!upToRepo.startsWith("..") && !path.isAbsolute(upToRepo));
  if (isRepoOrAbove) return true;
  return PROTECTED_TOP_LEVEL.has(path.relative(REPO_ROOT, absolute).replace(/\\/g, "/").toLowerCase());
}

function checkForcePush(tokens) {
  const git = tokens.indexOf("git");
  if (git === -1 || !tokens.slice(git).includes("push")) return;
  const forced = tokens.some(
    (token) => token === "--force" || token.startsWith("--force-with-lease") || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(token),
  );
  if (forced) block("force-pushing rewrites history that others (and Render deploys) depend on.");
}

function checkBroadDelete(tokens, cwd) {
  const start = tokens[0] === "sudo" ? 1 : 0;
  const name = (tokens[start] ?? "").toLowerCase();
  const args = tokens.slice(start + 1);

  const unixDelete = name === "rm";
  const powershellDelete = ["remove-item", "ri", "rd", "rmdir", "del", "erase"].includes(name);
  if (!unixDelete && !powershellDelete) return;

  const recursive = args.some((arg) =>
    unixDelete
      ? arg === "--recursive" || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(arg)
      : /^-r(ecurse)?$/i.test(arg) || /^\/s$/i.test(arg),
  );
  if (!recursive) return;

  const targets = args.filter((arg) => !arg.startsWith("-") && !/^\/[sq]$/i.test(arg));
  const broad = targets.find((target) => isBroadTarget(target, cwd));
  if (broad !== undefined) {
    block(`recursive delete of a broad path ("${broad}"). Delete specific files or subfolders instead.`);
  }
}

function checkRemoteDatabase(command) {
  if (!DB_COMMAND.test(command)) return;

  const urls = command.match(/postgres(?:ql)?:\/\/[^\s"']+/gi) ?? [];
  if (urls.length === 0 && process.env.DATABASE_URL) urls.push(process.env.DATABASE_URL);

  for (const url of urls) {
    let host;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!LOCAL_HOSTS.has(host)) {
      block(`this database command targets "${host}", which is not a local database. Production data changes need the owner's explicit go-ahead.`);
    }
  }
}

let payload;
try {
  payload = JSON.parse(await readStdin());
} catch {
  process.exit(0);
}

const command = payload?.tool_input?.command;
if (typeof command !== "string" || command.trim() === "") process.exit(0);

const cwd = typeof payload?.cwd === "string" ? payload.cwd : process.cwd();
for (const tokens of segments(command)) {
  checkForcePush(tokens);
  checkBroadDelete(tokens, cwd);
}
checkRemoteDatabase(command);

process.exit(0);
