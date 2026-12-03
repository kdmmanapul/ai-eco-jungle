import type { MarketUpdate, VoteOpen } from "@ecofight/shared";
import type { MarketRow } from "./markets";
import type { VoteRow } from "./votes";

// Rows as the protocol sends them (documentation/architecture/realtime-protocol.md).

export function marketMessage(row: MarketRow, seasonId: string): MarketUpdate {
  return {
    marketId: row.id,
    seasonId,
    kind: row.kind,
    status: row.status,
    subject: row.subject,
    opensAtTick: row.opensAtTick,
    locksAtTick: row.locksAtTick,
    options: row.options.map((o) => ({ optionId: o.id, key: o.key, label: o.label, poolSeeds: o.poolSeeds })),
    poolSeeds: row.poolSeeds,
    winningOptionId: row.winningOptionId,
    cutSeeds: row.cutSeeds,
  };
}

export function voteMessage(row: VoteRow): VoteOpen {
  return {
    voteId: row.id,
    inGameDay: row.inGameDay,
    status: row.status,
    options: row.options.map((o) => ({ eventId: o.eventId, tally: o.tally })),
    closesAtTick: row.closesAtTick,
    winnerEventId: row.winnerEventId,
  };
}
