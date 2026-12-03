import { readFileSync } from "node:fs";
import { type Command, commandSchema, type TuningOverrides } from "@ecofight/shared";
import { createWorld } from "@ecofight/sim";
import { UsageError } from "./args";

// Reading the two input files a run can take: scripted commands and tuning overrides.

function readJson(path: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new UsageError(`Cannot read the ${what} file "${path}"`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`The ${what} file "${path}" is not valid JSON`);
  }
}

/** A JSON array of commands, each stamped with `seq` and `applyAtTick`, checked against the shared schema. */
export function loadCommands(path: string): Command[] {
  const data = readJson(path, "commands");
  if (!Array.isArray(data)) throw new UsageError(`The commands file "${path}" must hold a JSON array`);
  return data.map((entry, i) => {
    const parsed = commandSchema.safeParse(entry);
    if (!parsed.success) throw new UsageError(`Command ${i} in "${path}" is not valid: ${parsed.error.message}`);
    return parsed.data;
  });
}

/** Tuning overrides: any subset of the tuning object in `@ecofight/shared`. Unknown names are an error. */
export function loadTuning(path: string): TuningOverrides {
  const data = readJson(path, "config");
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new UsageError(`The config file "${path}" must hold a JSON object`);
  }
  // safe: createWorld below checks every name and type against the default tuning and throws on a mismatch
  const tuning = data as TuningOverrides;
  try {
    createWorld({ seed: 1, size: 24, populationScale: 0, tuning });
  } catch (error) {
    throw new UsageError(
      `The config file "${path}" is not valid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return tuning;
}
