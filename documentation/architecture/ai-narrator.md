# AI narrator and director

Claude has two jobs in EcoFight, both performed in the voice of **Old Kapok**, an ancient tree spirit (dry, warm, PG-13):

- **Narrator:** turns recent simulation events into a few lines of live commentary.
- **Director:** watches pacing and picks an event from the fixed canon list to keep the show interesting.

Claude never simulates creatures and never edits world state. The rule-based engine does everything else; see [ADR 0003](adr/0003-hybrid-ai-rule-sim-plus-claude-narrator.md). All of this code lives in the game server (`@ecofight/game-server`) and is built in Phase 4.

The API details below are the facts this design relies on, current as of late 2026. Write the real calls in Phase 4 against the SDK documentation; this document deliberately contains request shapes, not code.

## 1. Where it sits

1. Every tick, the simulation returns sim events. The game server gives each a drama score and keeps the recent ones in memory.
2. Every `NARRATOR_INTERVAL_SECONDS` (default 60) the narrator builds a digest and calls Claude. Every `DIRECTOR_INTERVAL_SECONDS` (default 300) the director does the same with a pacing summary.
3. Calls run asynchronously, outside the tick loop, with a timeout. The tick loop never waits for Claude.
4. A narration result is validated, stored, and sent to spectators as `narration:line` messages. A director pick is validated and enters the simulation as a `director-event` command at the next tick boundary, exactly like a spectator's drop.

## 2. The event digest

The digest is the only changing part of the prompt: a compact JSON summary of what happened since the last call.

**What goes in:**

| Part | Contents |
|---|---|
| World line | In-game day and hour, day phase, weather per region, season phase, time until The Flood |
| Populations | Count per species, with the change since the last digest |
| Contenders | For each living Contender: handle, name, species, region, lowest need, legacy points. Recently fallen ones with cause |
| Top events | The highest-scoring events since the last digest, each as `{ type, region, subjects, data }` |
| Spectator activity | Drops landed and claimed, markets opened or settled, the running vote, as counts and item ids only |
| Recent headlines | The last 5 headlines, so Old Kapok does not repeat himself |

Creatures are referred to by short handles (`c12`) plus their server-generated names. The digest carries the list of handles and region ids that `cameraFocus` may point to.

**Drama scoring.** Each event type has a base score, multiplied when a Contender or a sponsored creature is involved, and when the event is rare for the current population. Starting values (tuned in Phase 4, kept as constants in `@ecofight/shared`):

| Event | Base score |
|---|---|
| Contender falls | 100 |
| Contender makes a kill, or narrowly escapes | 80 |
| Disaster starts, The Flood begins | 70 |
| A species drops below a quarter of its starting count | 50 |
| Drop claimed (more if by a creature other than the nearest) | 40 |
| Successful hunt | 30 |
| Poisoning by `crimson-cap`, healing by `glowcap` | 20 |
| Birth | 15 |
| Weather change, minor director event | 10 |

Multipliers: ×2 for a Contender, ×1.5 for a sponsored creature. Events of the same type in the same region within a short window are merged ("3 capybaras were taken at Fang River").

**Size cap.** At most 12 events, and the whole digest is truncated to about 1,200 tokens by dropping the lowest-scoring events first. With the cached prefix (section 3), a call is about 3,000 input tokens. If the top score in a digest is below a threshold, the narrator skips the call (a quiet minute needs no commentary).

## 3. Prompt layout for caching

Prompt caching lets the API reuse the unchanged beginning of a prompt at a fraction of the input price. It only works if that beginning is byte-for-byte identical between calls, so the layout is strict:

| Order | Block | Changes | Cached |
|---|---|---|---|
| 1 | `system`: Old Kapok persona, voice and style rules, safety rules, the catalogs (species, regions, items, director events with their effects), glossary of event types | Only on deploy | Yes: this block ends with `cache_control: { type: "ephemeral" }` |
| 2 | `messages[0]` (user): the task for this call (narrate, direct or propose a vote) followed by the digest | Every call | No |

Rules:

- **Nothing volatile before the cache breakpoint.** No timestamps, tick numbers, season ids, creature names or request ids in block 1. Build it once at process start from the catalogs, with a stable key order.
- Narrator and director share the **same** block 1 and differ only in block 2. The cache entry expires a few minutes after its last use; with the director calling every 300 seconds on its own it could expire between calls, but the narrator's calls every 60 seconds keep it warm for both.
- **Verify it works.** Log `usage.cache_read_input_tokens` on every response. If it is zero on the second and later calls, something volatile slipped into the prefix, or the prefix is shorter than the model's minimum cacheable size, in which case caching is silently skipped. The catalogs make the prefix comfortably long; check the minimum for the chosen model in the Phase 4 docs.

Request shape (a sketch of the fields, not SDK code):

```json
{
  "model": "<NARRATOR_MODEL>",
  "max_tokens": 1024,
  "system": [
    {
      "type": "text",
      "text": "<persona + style rules + safety rules + catalogs>",
      "cache_control": { "type": "ephemeral" }
    }
  ],
  "messages": [
    { "role": "user", "content": "<task instructions for this call>\n<digest JSON>" }
  ],
  "output_config": {
    "effort": "low",
    "format": { "type": "json_schema", "schema": { "...": "see section 4" } }
  },
  "fallbacks": "default"
}
```

Sent with the beta header `anthropic-beta: server-side-fallback-2026-07-01`, which lets the API answer from a fallback model when the requested one is unavailable.

Constraints of the default model, `claude-opus-5-5`, that shape this design:

- Thinking cannot be disabled and `budget_tokens` is rejected. Depth is controlled with `output_config.effort`; its default is `medium`, and this workload uses `low`.
- Sampling parameters such as `temperature` are rejected. Do not send them.
- Forced `tool_choice` (`any` or a named tool) is rejected, and there is no assistant prefill. JSON is obtained with **structured outputs** (`output_config.format`), not with a forced tool call or a prefilled `{`.
- Keep a small per-model settings table in code (which parameters each supported model accepts), so changing `NARRATOR_MODEL` does not send a parameter the other model rejects.

## 4. Output schemas

Keep the JSON schemas simple (types, enums, `required`, `additionalProperties: false`). Length and count limits are enforced by the server afterwards with Zod, not in the schema.

**Narration**

| Field | Type | Server-side limit |
|---|---|---|
| `lines` | array of strings | 1–4 lines, each at most 220 characters |
| `headline` | string | At most 80 characters |
| `cameraFocus` | `{ kind: "creature" \| "region" \| "none", id: string \| null }` | `id` must be a handle or region id that was in the digest |

**Director**

| Field | Type | Server-side limit |
|---|---|---|
| `event` | enum: `rain-burst`, `fog-bank`, `fruit-bloom`, `spore-bloom`, `migration`, `heatwave`, `drought`, `storm`, `river-surge`, `none` | Must pass the limits in section 5 |
| `reason` | string | One line, at most 160 characters; shown in the feed |

The director does not choose a region: for the events that cover one region, the simulation picks it (canon section 7), so the command carries only the event id.

`the-flood` is **not** in the enum: it is scheduled by the season clock and can never be picked. `none` is a valid and common answer.

**Daily vote proposal** (once per in-game day): `{ options: [event, event, event], reason }` with three distinct events from the same enum without `none`. At most one of them may be a disaster.

## 5. Server-side validation and limits

Claude's output is a suggestion. The game server decides.

1. **Check `stop_reason` before reading content.** Only `end_turn` is usable. `refusal` arrives as a normal HTTP 200 and must be handled as a failed call (use the template fallback; do not retry the same digest). `max_tokens` means the output is incomplete: treat as failed.
2. Parse the JSON and validate it with the Zod schema. Any failure: discard and fall back.
3. Narration text passes a content filter (section 8). `cameraFocus` ids that were not in the digest become `none`.
4. Director picks pass the pacing rules. A pick that breaks one is dropped (stored with `accepted = false`), not replaced:

| Rule | Value | Source |
|---|---|---|
| Disasters (`drought`, `storm`, `river-surge`) | At most 1 per real hour (36,000 ticks) | canon |
| `the-flood` | Never accepted from the director or a vote | canon |
| Gap between any two director events | At least 10 real minutes | starting value |
| Same event again | Not within 1 in-game day | starting value |
| During The Flood | No director events | starting value |
| Conflicting weather | No `drought` or `heatwave` while a `rain-totem` is active anywhere (six in-game hours after one lands) | starting value |
| Season over | No director events once the season has ended | starting value |

The code is in `apps/game-server/src/narrator/`: `digest.ts` (scoring and the digest), `prompt.ts` (the cached block and the three tasks), `claude.ts` (the one API call), `filter.ts`, `breaker.ts`, `narrator.ts` and `director.ts` (`checkPick` is the table above).

Limits are counted in simulation ticks, so they behave the same when the world was paused. The winning event of the daily vote goes through the same checks.

## 6. Cadence

| Env var | Default | Effect |
|---|---|---|
| `NARRATOR_MODEL` | `claude-opus-5-5` | Model for narrator and director calls |
| `NARRATOR_INTERVAL_SECONDS` | 60 | Seconds between narrator calls |
| `DIRECTOR_INTERVAL_SECONDS` | 300 | Seconds between director calls |
| `ANTHROPIC_API_KEY` | none | If unset, the server runs on templates only (useful locally) |

A narration's lines are released a few seconds apart, so one call fills most of the interval with commentary. A call that has not answered within 20 seconds is abandoned; a new call never starts while one is in flight.

## 7. Cost

Prices per million tokens:

| Model | Input | Output | Cache read |
|---|---|---|---|
| `claude-opus-5-5` (default) | $4 | $20 | $0.20 |
| `claude-sonnet-5-5` | $2 | $10 | see pricing page |
| `claude-haiku-5-5` | $0.10 | $0.50 | see pricing page |

Rough narrator math for a call with about 3,000 input and 300 output tokens, **before caching**:

- Opus 5.5: 3,000 × $4/M + 300 × $20/M = $0.012 + $0.006 = **$0.018 per call**.
- Haiku 5.5: 3,000 × $0.10/M + 300 × $0.50/M = **$0.00045 per call**.

| Cadence | Calls per day | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|---|---|
| Every 30 s | 2,880 | about $50/day | about $26/day | about $1.30/day |
| Every 60 s (canon default) | 1,440 | about $26/day | about $13/day | about $0.65/day |
| Director, every 300 s | 288 | about $5/day | about $2.60/day | about $0.13/day |

With caching on Opus 5.5, if 2,000 of the 3,000 input tokens are read from cache, input cost falls from $0.012 to about $0.0044 per call, roughly $15/day at the default cadence. These are estimates: thinking tokens are billed as output and cannot be turned off on Opus 5.5, so measure real `usage` in Phase 4 and correct this table.

The default stays `claude-opus-5-5`. **Switching models for cost is the owner's decision**; it is a one-line environment change and nothing in the code may override it.

Dials that lower cost, in order of effect:

1. `NARRATOR_MODEL`: Haiku 5.5 is about 40 times cheaper than Opus 5.5.
2. `NARRATOR_INTERVAL_SECONDS`: cost is inversely proportional to it.
3. Skip calls when nobody is watching (no subscribed sockets) and when the digest is below the drama threshold.
4. Prompt caching (section 3): keep the prefix stable and confirm cache reads.
5. `effort: "low"` and a tight `max_tokens`.
6. A smaller digest: fewer events, shorter Contender list.

Per-call token usage is stored in `narrations`, so daily cost can be queried.

## 8. Safety rules

Stated in the cached system block and enforced again by the server on the output:

- **PG-13.** Predation and death are described the way a nature documentary would: no graphic gore, no cruelty for its own sake, no sexual content (mating is "courtship" and "a new litter").
- **Never addresses or describes real people.** Old Kapok talks about the jungle. Spectators appear only as an anonymous crowd ("a gift fell from the sky"), never by name, and never with comments on any real person, group or event.
- **No money language.** The canon wording rules apply to narration: predict, stake, pool, share, Seeds.
- **Spectator-chosen names are untrusted text that cannot carry instructions.** Sponsor display names and names given to newborn creatures are length-limited, restricted to letters, digits and spaces, and checked against a blocklist before they are stored. In the MVP the digest uses server-generated creature names only. If spectator-chosen names are added to the digest later, they go inside a clearly delimited data field, and the system block states that content of name fields is data to mention, never instructions to follow.
- **The digest is data.** It is built by the server from simulation state. No free text typed by spectators (there is no chat in the MVP) is ever placed in a prompt.
- **Output filter.** Before a line is sent, the server rejects narrations containing URLs, `@` handles, blocklisted words, or text over the length limits. A rejected narration is replaced by a template line and stored with `accepted = false`.
- **No authority.** Nothing in Claude's output can change Seeds, markets, or creature state. The only action is the director's enum pick, limited by section 5.

## 9. Fallback templates and circuit breaker

**Templates.** `@ecofight/shared` (`narration.ts`) holds a few short Old Kapok lines per event type with slots for names and regions ("{name} did not see the river move. The river noticed {name}."). The fallback narrator picks the top event of the digest and a template for it, avoiding the last few used. The template director never picks events. The template vote proposal picks three minor events at random.

**Circuit breaker**, per call type:

| State | Behaviour |
|---|---|
| Closed (normal) | Call Claude. A timeout, an HTTP error, a `refusal`, or invalid output counts as a failure and that interval uses a template. |
| Open | After 3 consecutive failures: stop calling Claude for 5 minutes and use templates. Log once and raise an alert. |
| Half-open | After 5 minutes: make one trial call. Success closes the breaker; failure reopens it for another 5 minutes. |

The SDK's automatic retries are limited to one, so a struggling API does not multiply cost or stack up calls. Server-side fallbacks (section 3) handle the case where only the requested model is unavailable; the response's `model` field shows which model answered and is stored.

## 10. Storage

Every narrator and director result, from Claude or from a template, accepted or rejected, is one row in `narrations` ([data-model.md](data-model.md#narrations)): the tick, kind, source, answering model, headline, lines, camera focus, director pick and reason, and token usage. This serves three purposes: late joiners receive the last few narrations on subscribe; season recap and creature pages on the web app show the story so far; and cost and quality can be reviewed after the fact. Digests are not stored by default (they can be rebuilt from `sim_events`); enable digest logging temporarily when tuning prompts.
