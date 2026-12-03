// The public surface of @ecofight/db. Other packages import from here only (test support is `@ecofight/db/testing`).
// The web app may use only the read functions; every write belongs to the game server (data-model.md section 2).

export { checkLedger, type LedgerMismatch, type LedgerMismatchKind } from "./check-ledger";
export { type ConnectOptions, connect, type Db, type DbHandle, type Executor, type Tx } from "./client";
export {
  attachDropEntity,
  countDropPurchasesSince,
  countDropsSinceTick,
  type DropRef,
  type DropRules,
  findDropByClientKey,
  findDropByCommandSeq,
  findDropByEntity,
  getDrop,
  lastDropInRegion,
  listUserDrops,
  type MarkDropInput,
  markDrop,
  type PlaceDropCommand,
  type PlaceDropInput,
  type PlaceDropResult,
  placeDrop,
  type RefundDropResult,
  refundDrop,
} from "./drops";
export {
  DB_ERROR_CODES,
  DbError,
  type DbErrorCode,
  DuplicateRequestError,
  GuestNotAllowedError,
  InsufficientSeedsError,
  InvalidInputError,
  InvalidStateError,
  InvariantViolationError,
  ItemLimitReachedError,
  MarketNotOpenError,
  NotFoundError,
  OptionConflictError,
  PriceChangedError,
  RateLimitedError,
  RegionCooldownError,
  SeasonAlreadyActiveError,
  SeasonNotRunningError,
  StakeOutOfRangeError,
  VoteClosedError,
} from "./errors";
export {
  adminAdjustKey,
  clientSpendKey,
  dailyClaimKey,
  dropRefundKey,
  settleKey,
  signupKey,
  utcDay,
  watchDripKey,
  watchDripSlot,
} from "./keys";
export { type AppendResult, adjustBalance, getBalance, listLedgerEntries } from "./ledger";
export {
  type CloseMarketResult,
  decideMarket,
  findStakeByClientKey,
  getMarket,
  listMarkets,
  listUserStakes,
  lockMarket,
  type MarketDecision,
  type MarketView,
  type OpenMarketInput,
  openMarket,
  type PlaceStakeInput,
  type PlaceStakeResult,
  placeStake,
  type SettleMarketInput,
  type StakeCredit,
  settleMarket,
  voidMarket,
} from "./markets";
export {
  type ContenderStanding,
  getCreatureEvents,
  getSeasonSummary,
  listSeasons,
  type PredictorStanding,
  type SeasonSummary,
  topContenders,
  topPredictors,
} from "./public-queries";
export * as schema from "./schema";
export type { Drop, DropStatus } from "./schema/drops";
export type { LedgerEntry, WalletRow } from "./schema/ledger";
export type { MarketOption, MarketRow, MarketSubject, Stake, StakeStatus } from "./schema/markets";
export type { Contender, ContenderStatus, Season, SeasonStatus } from "./schema/seasons";
export type { Sponsorship } from "./schema/sponsorships";
export type { VoteBallot, VoteOptions, VoteRow, VoteStatus } from "./schema/votes";
export type {
  CameraFocus,
  EventPayload,
  Narration,
  NarrationKind,
  NarrationLines,
  NarrationSource,
  SimEventKind,
  SimEventRow,
  SnapshotKind,
  WorldSnapshot,
} from "./schema/world";
export { computeShares, type ShareResult, type StakeForShares, type VoidReason } from "./shares";
export {
  endSponsorshipsFor,
  getActiveSponsorship,
  getCreatureSponsor,
  listActiveSponsorships,
  type SetSponsorshipInput,
  type SetSponsorshipResult,
  setSponsorship,
} from "./sponsorships";
export type { TlsOptions } from "./tls";
export {
  ballotWeight,
  type CastVoteInput,
  type CastVoteResult,
  castVote,
  closeVote,
  findBallotByClientKey,
  getOpenVote,
  getVote,
  listVoteDays,
  type OpenVoteInput,
  openVote,
  type VoteOptionTally,
  type VoteView,
} from "./votes";
export {
  claimDaily,
  type DailyClaimResult,
  dailyClaimPreview,
  type GrantResult,
  getWallet,
  grantSignupBonus,
  grantWatchDrip,
  type WalletView,
  type WatchDripResult,
} from "./wallet";
export {
  type ContenderInput,
  type CreateSeasonInput,
  commandsAfter,
  createSeason,
  type EndSeasonResult,
  endSeason,
  eventRecord,
  getActiveSeason,
  getSeason,
  getSeasonByNumber,
  type LoggedEvent,
  type LoggedEventInput,
  lastLoggedEventTick,
  listContenders,
  listSnapshots,
  loadLatestSnapshot,
  logCommand,
  logEvents,
  type NarrationView,
  pruneSnapshots,
  recentEvents,
  recentNarrations,
  type SaveNarrationInput,
  type SaveSnapshotInput,
  type SnapshotInfo,
  saveNarration,
  saveSnapshot,
  startSeasonFlood,
  upsertContenders,
} from "./world";
export { acquireWorldLock, type WorldLock, type WorldLockOptions } from "./world-lock";
