# The harness

"Harness" here means two things:

1. **The Claude Code harness:** the hooks, permissions, subagents and skills that shape how Claude works in this repo. Described on this page.
2. **The simulation harness:** a headless tool that tests the jungle's balance. Specified in [sim-harness-spec.md](sim-harness-spec.md); built in Phase 1.

## Hooks

Hooks are scripts that Claude Code runs automatically around tool calls. They are wired up in `.claude/settings.json` and the scripts live in [hooks/](hooks/). They are plain Node scripts so they behave the same on Windows, macOS and Linux.

| Script | Runs | What it does |
|---|---|---|
| `guard-bash.mjs` | Before every shell command | Blocks git force-pushes, recursive deletes of broad paths (the repo root or anything above it, a drive, the top-level project folders), and database commands aimed at a database that is not on this machine. |
| `sim-determinism-guard.mjs` | After every file edit | If the file is in `web-app/packages/sim`, rejects calls that break determinism: `Math.random`, `crypto` randomness, `Date.now`, `new Date`, `performance.now`, timers and `process.env`. Tests and benchmarks are exempt. A line ending in `// determinism-ok: <reason>` is allowed. |
| `format-on-edit.mjs` | After every file edit | Formats the file with Biome if it is under `web-app/`. Does nothing until Biome is installed, and never blocks. |

How a hook talks back: it reads a JSON description of the tool call on standard input. Exit code `0` means carry on. Exit code `2` means stop, and whatever the script wrote to standard error is shown to Claude so it can correct itself.

### Testing a hook by hand

Pipe a sample payload into the script and look at the exit code:

```
echo '{"tool_input":{"command":"git push --force"}}' | node documentation/claude/harness/hooks/guard-bash.mjs; echo "exit $?"
```

### Adding a hook

1. Write the script in `hooks/` as a Node `.mjs` file. Read the payload from standard input, exit `0` on anything you do not understand, and keep it fast: it runs on every matching tool call.
2. Register it in `.claude/settings.json` under `PreToolUse` or `PostToolUse` with a matcher for the tool names.
3. Test it by hand as above, including a payload it should ignore.
4. Add it to the table on this page.

Claude Code reads hook settings when a session starts, so a new or changed hook takes effect in the next session.

## Permissions

Also in `.claude/settings.json`:

- **Allowed without asking:** the workspace's typecheck, test, lint and harness commands, and read-only git commands.
- **Denied:** reading `.env` files, so secrets never enter a conversation. `.env.example` files stay readable.

Personal overrides go in `.claude/settings.local.json`, which is not committed.

## Subagents

Subagents are specialists Claude can hand a task to. Claude Code only discovers them in `.claude/agents/`, so they live there.

| Subagent | Use it for | Can edit files |
|---|---|---|
| `sim-balancer` | Tuning the ecosystem with the simulation harness after a rule or number change. | Yes: simulation, shared catalogs, canon |
| `economy-reviewer` | Reviewing any change that moves Seeds for double spends, races, minting and rounding errors. | No |
| `asset-artist` | Drawing or fixing SVG art in the project style. | Yes: `assets/` |

## Skills

Skills are step-by-step routines for recurring tasks. Claude Code discovers them in `.claude/skills/`. Type `/<name>` to run one, or Claude picks it up when the task matches.

| Skill | Use it for |
|---|---|
| `add-species` | Adding an animal, insect colony, plant or fungus end to end. |
| `add-drop-item` | Adding an item spectators can drop. |
| `run-sim-harness` | Running the simulation harness and reading its report. |
| `deploy-render` | Preparing and checking a deploy to Render. |
