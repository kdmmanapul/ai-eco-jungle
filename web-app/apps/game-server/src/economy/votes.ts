import { type PickableEventId, TIME, VOTE } from "@ecofight/shared";
import type { World } from "@ecofight/sim";
import { isDawn } from "./markets";

// The daily vote (canon section 7): at each dawn Old Kapok proposes three events, spectators vote for six in-game hours,
// and the winner is started through the same pacing rules as any director pick. Ballots and Seeds are the store's job.

export interface VoteRow {
  id: string;
  inGameDay: number;
  status: "open" | "closed";
  options: { eventId: PickableEventId; tally: number }[];
  closesAtTick: number;
  winnerEventId: PickableEventId | null;
}

export interface VoteStore {
  open(vote: {
    inGameDay: number;
    options: PickableEventId[];
    opensAtTick: number;
    closesAtTick: number;
  }): Promise<VoteRow>;
  /** Closes the vote and returns it with its final tallies. */
  close(voteId: string, winnerEventId: PickableEventId | null): Promise<VoteRow>;
}

export interface VoteManagerOptions {
  world(): World;
  store: VoteStore;
  /** Three events to choose between (the director's proposal, or three minor ones at random). */
  propose(): Promise<PickableEventId[]>;
  /** Starts the winning event if the pacing rules allow; returns why not, or null. */
  start(eventId: PickableEventId): string | null;
  changed(vote: VoteRow): void;
  log?(message: string, details: Record<string, unknown>): void;
}

export interface VoteManager {
  /** The open vote found in the database at start-up, if any. */
  resume(vote: VoteRow | null, daysAlreadyVoted: readonly number[]): void;
  observe(): void;
  /** A ballot was stored: add its weight (1, plus any boost) to the running tally. */
  counted(voteId: string, eventId: PickableEventId, weight: number): void;
  current(): VoteRow | null;
  idle(): Promise<void>;
  reset(): void;
}

/** The option with the most votes; the one listed first wins a tie. Null when nobody voted. */
export function winnerOf(vote: VoteRow): PickableEventId | null {
  let best: VoteRow["options"][number] | null = null;
  for (const option of vote.options)
    if (option.tally > 0 && (best === null || option.tally > best.tally)) best = option;
  return best?.eventId ?? null;
}

export function createVoteManager(options: VoteManagerOptions): VoteManager {
  let vote: VoteRow | null = null;
  const days = new Set<number>();
  let jobs: Promise<void> = Promise.resolve();
  const enqueue = (what: string, job: () => Promise<void>): void => {
    jobs = jobs.then(job).catch((error: unknown) => {
      options.log?.(`vote job failed: ${what}`, { error: error instanceof Error ? error.message : String(error) });
    });
  };

  return {
    resume(found, daysAlreadyVoted) {
      vote = found;
      for (const day of daysAlreadyVoted) days.add(day);
      if (found) days.add(found.inGameDay);
    },
    observe() {
      const world = options.world();
      const tick = world.meta.tick;
      const open = vote;
      if (open && open.status === "open" && tick >= open.closesAtTick) {
        const closing = { ...open, status: "closed" as const };
        vote = closing; // closed at once, so a ballot arriving while the database works is refused
        enqueue(`close ${open.id}`, async () => {
          // the final tallies are the database's: a ballot may have been stored after the last one counted here
          const final = await options.store.close(open.id, null);
          const winner = winnerOf(final);
          const refusal = winner ? options.start(winner) : null;
          if (winner && refusal) options.log?.("the vote's winner could not be started", { winner, refusal });
          const closed = winner ? await options.store.close(open.id, winner) : final;
          vote = closed;
          options.changed(closed);
        });
      }
      if (!isDawn(tick) || world.env.seasonEnded || tick >= world.meta.floodStartTick) return; // no votes during The Flood
      const day = Math.floor(tick / TIME.ticksPerDay) + 1;
      if (days.has(day)) return;
      days.add(day);
      enqueue(`open day ${day}`, async () => {
        const proposed = await options.propose();
        if (proposed.length !== VOTE.options) return;
        const opened = await options.store.open({
          inGameDay: day,
          options: proposed,
          opensAtTick: tick,
          closesAtTick: tick + VOTE.openHours * TIME.ticksPerHour,
        });
        vote = opened;
        options.changed(opened);
      });
    },
    counted(voteId, eventId, weight) {
      if (!vote || vote.id !== voteId || vote.status !== "open") return;
      vote = {
        ...vote,
        options: vote.options.map((o) => (o.eventId === eventId ? { ...o, tally: o.tally + weight } : o)),
      };
      options.changed(vote);
    },
    current: () => vote,
    idle: () => jobs,
    reset() {
      vote = null;
      days.clear();
    },
  };
}
