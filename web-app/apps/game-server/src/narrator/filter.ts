import type { NarrationOutput } from "@ecofight/shared";
import type { Digest } from "./digest";

// The last check before a line reaches spectators (documentation/architecture/ai-narrator.md, section 8).
// Claude's output is plain text to display, never markup, and never trusted to follow the rules by itself.

/** Words the product does not use about Seeds (canon wording rules), plus a short list no nature programme needs. */
const BLOCKED = [
  /\bbets?\b/i,
  /\bbetting\b/i,
  /\bwagers?\b/i,
  /\bodds\b/i,
  /\bcash\b/i,
  /\bpayouts?\b/i,
  /\bgambl/i,
  /\bfuck/i,
  /\bshit/i,
  /\bbitch/i,
  /\bcunt/i,
  /\bnigg/i,
  /\bfagg/i,
  /\brape/i,
];
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz)\b/i;
const MENTION = /(^|\s)@\w/;

/** Why a piece of text may not be shown, or null when it is fine. */
export function textProblem(text: string): string | null {
  if (LINK.test(text)) return "contains a link";
  if (MENTION.test(text)) return "contains an @ handle";
  if (/[<>]/.test(text)) return "contains markup";
  for (const word of BLOCKED) if (word.test(text)) return "contains a blocked word";
  return null;
}

/**
 * Checks a narration and repairs what can be repaired: a camera focus that names something the digest did not
 * offer becomes "none". Returns the reason when the narration must be thrown away.
 */
export function checkNarration(
  output: NarrationOutput,
  digest: Digest,
): { ok: true; output: NarrationOutput } | { ok: false; reason: string } {
  for (const text of [output.headline, ...output.lines]) {
    const problem = textProblem(text);
    if (problem) return { ok: false, reason: problem };
  }
  const { kind, id } = output.cameraFocus;
  const offered =
    kind === "creature"
      ? id !== null && digest.focus.creatures.includes(id)
      : kind === "region"
        ? id !== null && digest.focus.regions.some((r) => r === id)
        : true;
  return { ok: true, output: offered ? output : { ...output, cameraFocus: { kind: "none", id: null } } };
}
