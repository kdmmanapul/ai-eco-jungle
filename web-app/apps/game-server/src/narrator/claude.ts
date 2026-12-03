import Anthropic from "@anthropic-ai/sdk";

// The one place the game server talks to the Claude API (documentation/claude/rules/ai-narrator.md).
// Calls run off the tick loop; a slow or failing API costs a template line, never a tick.

export interface ModelCall {
  system: string;
  task: string;
  /** JSON schema of the answer. */
  schema: Record<string, unknown>;
  maxTokens: number;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface ModelReply {
  /** The parsed JSON, not yet checked against a schema. */
  json: unknown;
  /** The model that actually answered: a server-side fallback may differ from the one asked for. */
  model: string;
  usage: ModelUsage;
}

export type ModelFailure = "timeout" | "api-error" | "refusal" | "incomplete" | "bad-json";

export class ModelCallError extends Error {
  readonly code: ModelFailure;
  constructor(code: ModelFailure, message: string) {
    super(message);
    this.name = "ModelCallError";
    this.code = code;
  }
}

/** Asks the model one question and returns its JSON answer. Throws `ModelCallError`. */
export type ModelClient = (call: ModelCall) => Promise<ModelReply>;

/**
 * What each supported model accepts, so changing NARRATOR_MODEL never sends a parameter the new model rejects.
 * None of them takes sampling parameters, a thinking budget, a forced tool choice or an assistant prefill, so none is sent.
 * A model not listed here gets the settings of the default.
 */
const MODEL_SETTINGS: Record<string, { effort: boolean; structured: boolean }> = {
  "claude-opus-5-5": { effort: true, structured: true },
  "claude-sonnet-5-5": { effort: true, structured: true },
  "claude-haiku-5-5": { effort: true, structured: true },
};
const DEFAULT_SETTINGS = { effort: true, structured: true };

/** A call that has not answered in this long is abandoned (ai-narrator.md, section 6). */
export const CALL_TIMEOUT_MS = 20_000;

export function anthropicClient(options: { apiKey: string; model: string }): ModelClient {
  // one retry at most, so a struggling API does not multiply cost or stack up calls
  const client = new Anthropic({ apiKey: options.apiKey, timeout: CALL_TIMEOUT_MS, maxRetries: 1 });
  const settings = MODEL_SETTINGS[options.model] ?? DEFAULT_SETTINGS;
  return async (call) => {
    let response: Awaited<ReturnType<typeof client.beta.messages.create>>;
    try {
      response = await client.beta.messages.create({
        model: options.model,
        max_tokens: call.maxTokens,
        // the stable block, cached by the API; everything that changes is in the user message after it
        system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: call.task }],
        output_config: {
          ...(settings.effort ? { effort: "low" as const } : {}),
          ...(settings.structured ? { format: { type: "json_schema" as const, schema: call.schema } } : {}),
        },
        // if the requested model declines, the API answers from its default fallback inside the same call
        fallbacks: "default",
        betas: ["server-side-fallback-2026-07-01"],
      });
    } catch (error) {
      if (error instanceof Anthropic.APIConnectionTimeoutError)
        throw new ModelCallError("timeout", "the call timed out");
      if (error instanceof Anthropic.APIError)
        throw new ModelCallError("api-error", `API error ${error.status ?? ""}`.trim());
      throw new ModelCallError("api-error", error instanceof Error ? error.message : "unknown error");
    }
    // a refusal arrives as an ordinary reply: check why the model stopped before reading what it wrote
    if (response.stop_reason === "refusal") throw new ModelCallError("refusal", "the model declined");
    if (response.stop_reason !== "end_turn")
      throw new ModelCallError("incomplete", `stopped: ${response.stop_reason ?? "unknown"}`);
    let text = "";
    for (const block of response.content) if (block.type === "text") text += block.text;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ModelCallError("bad-json", "the answer was not JSON");
    }
    return {
      json,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      },
    };
  };
}
