import { parseArgs, USAGE, UsageError } from "./args";
import { diffReports } from "./diff";
import { replayCommand } from "./replay";
import { renderConsole } from "./report";
import { runCommand } from "./run";

// The entry point of `pnpm -C web-app sim:harness`. Exit codes: 0 all checks passed, 1 a check failed,
// 2 the run crashed or the arguments were wrong.

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  switch (args.command) {
    case "run": {
      const { summary, dir } = await runCommand(args);
      process.stdout.write(args.json ? `${JSON.stringify(summary)}\n` : `${renderConsole(summary, dir)}\n`);
      return summary.passed ? 0 : 1;
    }
    case "diff":
      process.stdout.write(`${diffReports(args.a, args.b)}\n`);
      return 0;
    case "replay":
      process.stdout.write(`${replayCommand(args)}\n`);
      return 0;
    default: {
      const unhandled: never = args;
      throw new Error(`Unhandled command ${JSON.stringify(unhandled)}`);
    }
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError) process.stderr.write(`${error.message}\n\n${USAGE}\n`);
    else
      process.stderr.write(
        `sim-harness crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      );
    process.exitCode = 2;
  },
);
