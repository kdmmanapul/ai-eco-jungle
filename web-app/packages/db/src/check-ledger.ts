import { ECONOMY } from "@ecofight/shared";
import { type SQL, sql } from "drizzle-orm";
import type { Executor } from "./client";

// The scheduled proof that the ledger adds up (data-model.md section 6, invariants 2 and 6; economy.md section 4).
// Read-only. It re-adds everything from the rows themselves and reports each disagreement; an empty list means clean.

export type LedgerMismatchKind =
  /** A spectator's latest `balance_after` is not the sum of their amounts. */
  | "balance"
  /** A row's `balance_after` is not the running sum up to it. */
  | "running-balance"
  /** A spectator's `seq` does not run 1, 2, 3... without a gap. */
  | "seq-gap"
  /** A market's pool is not the sum of its options' pools, or an option's pool is not the sum of its stakes. */
  | "market-options"
  /** A market's pool is not the sum of its stakes. */
  | "market-stakes"
  /** A settled or void market's awards plus its cut are not its pool (or a void market took a cut). */
  | "market-settlement"
  /** A stake's debit is not minus the stake, or its closing credit is not what it was awarded. */
  | "stake-ledger"
  /** A drop's debit is not minus its price, or its refund does not match its status. */
  | "drop-ledger"
  /** A boosted ballot's debit is not minus its boost. */
  | "ballot-ledger"
  /** A spectator got more in one UTC day than a source's cap allows. */
  | "source-cap"
  /** A row whose reason, key or amount does not match what it says caused it (an orphan credit, a wrong bonus). */
  | "ledger-origin"
  /** A settled market's cut is below 5% of the shared pool, or more than rounding can explain. */
  | "market-cut";

export interface LedgerMismatch {
  readonly kind: LedgerMismatchKind;
  /** The user, market, option, stake, drop or ballot it is about. */
  readonly subject: string;
  readonly expected: number;
  readonly actual: number;
  readonly detail: string;
}

/** What each check selects. Postgres returns bigint sums as strings, so the numbers are converted after. */
type CheckRow = {
  subject: string;
  expected: string | number;
  actual: string | number | null;
  detail: string;
};

const num = (value: number): SQL => sql.raw(String(value));
const MAX_CLAIM = num(ECONOMY.dailyClaim + ECONOMY.dailyStreakBonusCap);
const DRIP_CAP = num(ECONOMY.watchDripDailyCap);
const CUT = num(ECONOMY.predictionCutPercent);

const CHECKS: readonly (readonly [LedgerMismatchKind, SQL])[] = [
  [
    "balance",
    sql`select l.user_id as subject, sums.total as expected, l.balance_after as actual,
          'latest balance_after against the sum of amounts' as detail
        from (select user_id, sum(amount) as total, max(seq) as top from ledger_entries group by user_id) sums
        join ledger_entries l on l.user_id = sums.user_id and l.seq = sums.top
        where l.balance_after <> sums.total`,
  ],
  [
    "running-balance",
    sql`select subject, expected, actual, detail from (
          select user_id as subject, sum(amount) over (partition by user_id order by seq) as expected,
            balance_after as actual, 'balance_after of seq ' || seq as detail
          from ledger_entries) running
        where expected <> actual`,
  ],
  [
    "seq-gap",
    sql`select user_id as subject, count(*) as expected, max(seq) as actual,
          'row count against the highest seq; the lowest is ' || min(seq) as detail
        from ledger_entries group by user_id
        having count(*) <> max(seq) or min(seq) <> 1`,
  ],
  [
    "market-options",
    sql`select m.id::text as subject, m.pool_total as expected, coalesce(sum(o.pool_total), 0) as actual,
          'market pool against its options' as detail
        from markets m left join market_options o on o.market_id = m.id
        group by m.id having m.pool_total <> coalesce(sum(o.pool_total), 0)`,
  ],
  [
    "market-options",
    sql`select o.id::text as subject, o.pool_total as expected, coalesce(sum(s.amount), 0) as actual,
          'option pool against its stakes' as detail
        from market_options o left join stakes s on s.option_id = o.id
        group by o.id having o.pool_total <> coalesce(sum(s.amount), 0)`,
  ],
  [
    "market-stakes",
    sql`select m.id::text as subject, m.pool_total as expected, coalesce(sum(s.amount), 0) as actual,
          'market pool against its stakes' as detail
        from markets m left join stakes s on s.market_id = m.id
        group by m.id having m.pool_total <> coalesce(sum(s.amount), 0)`,
  ],
  [
    "market-settlement",
    sql`select m.id::text as subject, m.pool_total as expected,
          coalesce(sum(s.awarded_amount), 0) + coalesce(m.cut_amount, 0) as actual,
          m.status || ' market: awards plus cut against the pool' as detail
        from markets m left join stakes s on s.market_id = m.id
        where m.status in ('settled', 'void')
        group by m.id
        having m.cut_amount is null
          or coalesce(bool_or(s.status = 'active'), false)
          or coalesce(sum(s.awarded_amount), 0) + m.cut_amount <> m.pool_total
          or (m.status = 'void' and m.cut_amount <> 0)`,
  ],
  [
    "stake-ledger",
    sql`select s.id::text as subject, -s.amount as expected, l.amount as actual, 'stake debit' as detail
        from stakes s left join ledger_entries l on l.id = s.ledger_entry_id
        where l.amount is distinct from -s.amount or l.user_id is distinct from s.user_id
          or l.reason is distinct from 'stake'`,
  ],
  [
    "stake-ledger",
    sql`select s.id::text as subject, coalesce(s.awarded_amount, 0) as expected, coalesce(l.amount, 0) as actual,
          'closing credit of a ' || s.status || ' stake' as detail
        from stakes s left join ledger_entries l on l.idempotency_key = 'settle:' || s.id::text
        where coalesce(l.amount, 0) <> coalesce(s.awarded_amount, 0)
          or (l.id is not null and (l.user_id <> s.user_id
            or l.reason <> case s.status when 'won' then 'stake-award' else 'stake-refund' end))`,
  ],
  [
    "drop-ledger",
    sql`select d.id::text as subject, -d.price as expected, l.amount as actual, 'drop debit' as detail
        from drops d left join ledger_entries l on l.id = d.ledger_entry_id
        where l.amount is distinct from -d.price or l.user_id is distinct from d.user_id
          or l.reason is distinct from 'drop'`,
  ],
  [
    "drop-ledger",
    sql`select d.id::text as subject, case when d.status = 'refunded' then d.price else 0 end as expected,
          coalesce(l.amount, 0) as actual, 'refund of a ' || d.status || ' drop' as detail
        from drops d left join ledger_entries l on l.idempotency_key = 'refund:' || d.id::text
        where coalesce(l.amount, 0) <> case when d.status = 'refunded' then d.price else 0 end
          or (l.id is not null and (l.user_id <> d.user_id or l.reason <> 'drop-refund'))`,
  ],
  [
    "ballot-ledger",
    sql`select b.id::text as subject, -b.boost_seeds as expected, coalesce(l.amount, 0) as actual,
          'boost debit' as detail
        from vote_ballots b left join ledger_entries l on l.id = b.ledger_entry_id
        where (b.boost_seeds > 0 or l.id is not null) and (l.amount is distinct from -b.boost_seeds
          or l.user_id is distinct from b.user_id or l.reason is distinct from 'vote-boost')`,
  ],
  [
    "source-cap",
    sql`select user_id || ' on ' || coalesce(ref_id, '?') as subject,
          case reason when 'daily-claim' then ${MAX_CLAIM} else ${DRIP_CAP} end as expected,
          sum(amount) as actual, reason || ': ' || count(*) || ' rows that day' as detail
        from ledger_entries
        where reason in ('daily-claim', 'watch-drip')
        group by user_id, reason, ref_id
        having (reason = 'daily-claim' and (count(*) > 1 or sum(amount) > ${MAX_CLAIM}))
          or (reason = 'watch-drip' and sum(amount) > ${DRIP_CAP})`,
  ],
  [
    "market-settlement",
    sql`select s.id::text as subject, m.settled_at_tick as expected, s.placed_at_tick as actual,
          'a ' || s.status || ' stake of a settled market against the tick its outcome was known' as detail
        from stakes s join markets m on m.id = s.market_id
        where m.status = 'settled'
          and ((s.status = 'refunded' and s.placed_at_tick < m.settled_at_tick)
            or (s.status in ('won', 'lost') and s.placed_at_tick >= m.settled_at_tick))`,
  ],
  [
    "market-cut",
    sql`select m.id::text as subject,
          (m.pool_total - coalesce(sum(s.amount) filter (where s.status = 'refunded'), 0)) * ${CUT} as expected,
          m.cut_amount * 100 as actual,
          'cut x 100 against ' || ${CUT} || '% of the shared pool, with ' || count(*) filter (where s.status = 'won')
            || ' winners' as detail
        from markets m join stakes s on s.market_id = m.id
        where m.status = 'settled'
        group by m.id
        having m.cut_amount * 100 < (m.pool_total - coalesce(sum(s.amount) filter (where s.status = 'refunded'), 0)) * ${CUT}
          or m.cut_amount * 100 >= (m.pool_total - coalesce(sum(s.amount) filter (where s.status = 'refunded'), 0)) * ${CUT}
            + 100 * count(*) filter (where s.status = 'won')`,
  ],
  // ---- from the ledger to what caused each row ----
  [
    "ledger-origin",
    sql`select id::text as subject, ${num(ECONOMY.signupBonus)} as expected, amount as actual,
          'signup bonus with key ' || idempotency_key as detail
        from ledger_entries
        where reason = 'signup-bonus'
          and (idempotency_key <> 'signup:' || user_id or amount <> ${num(ECONOMY.signupBonus)})`,
  ],
  [
    "ledger-origin",
    sql`with claims as (
          select id, user_id, amount, idempotency_key, ref_type, ref_id, created_at,
            case when ref_id ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then ref_id::date end as day
          from ledger_entries where reason = 'daily-claim'
        ), runs as (
          select *, day - (row_number() over (partition by user_id order by day))::integer as run from claims
        ), streaks as (
          select *, row_number() over (partition by user_id, run order by day) as streak_day from runs
        )
        select id::text as subject,
          ${num(ECONOMY.dailyClaim)} + least(${num(ECONOMY.dailyStreakBonusCap)},
            ${num(ECONOMY.dailyStreakStep)} * (streak_day - 1)) as expected,
          amount as actual, 'daily claim on day ' || streak_day || ' of a streak, key ' || idempotency_key as detail
        from streaks
        where day is null or ref_type is distinct from 'day'
          or idempotency_key <> 'daily:' || user_id || ':' || ref_id
          or ref_id > to_char((created_at + interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD')
          or ref_id < to_char((created_at - interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD')
          or amount <> ${num(ECONOMY.dailyClaim)} + least(${num(ECONOMY.dailyStreakBonusCap)},
            ${num(ECONOMY.dailyStreakStep)} * (streak_day - 1))`,
  ],
  [
    "ledger-origin",
    sql`select id::text as subject, ${num(ECONOMY.watchDrip)} as expected, amount as actual,
          'drip for ' || coalesce(ref_id, '?') || ' with key ' || idempotency_key || ', written '
            || to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as detail
        from (
          select *, substr(idempotency_key, length('drip:' || user_id || ':') + 1) as slot
          from ledger_entries where reason = 'watch-drip'
        ) drips
        where amount <> ${num(ECONOMY.watchDrip)}
          or idempotency_key not like 'drip:' || user_id || ':%'
          or slot !~ '^[0-9]+$'
          or ref_id is distinct from to_char(
            to_timestamp(slot::bigint * ${num(ECONOMY.watchDripEverySeconds)}) at time zone 'UTC', 'YYYY-MM-DD')
          or ref_id > to_char((created_at + interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD')
          or ref_id < to_char((created_at - interval '6 minutes') at time zone 'UTC', 'YYYY-MM-DD')`,
  ],
  [
    "ledger-origin",
    sql`select l.id::text as subject, 1 as expected, 0 as actual, l.reason || ' debit with no row it paid for' as detail
        from ledger_entries l
        where (l.reason = 'drop' and not exists (select 1 from drops d where d.ledger_entry_id = l.id))
          or (l.reason = 'stake' and not exists (select 1 from stakes s where s.ledger_entry_id = l.id))
          or (l.reason = 'vote-boost' and not exists (select 1 from vote_ballots b where b.ledger_entry_id = l.id))
          or (l.reason = 'sponsorship' and not exists (select 1 from sponsorships p where p.ledger_entry_id = l.id))
          or (l.reason in ('drop', 'stake', 'vote-boost') and l.idempotency_key not like 'u:' || l.user_id || ':%')`,
  ],
  [
    "ledger-origin",
    sql`select l.id::text as subject, coalesce(d.price, 0) as expected, l.amount as actual,
          'drop refund for ' || coalesce(l.ref_id, '?') as detail
        from ledger_entries l left join drops d on d.id::text = l.ref_id
        where l.reason = 'drop-refund'
          and (d.id is null or l.idempotency_key <> 'refund:' || d.id::text or d.user_id <> l.user_id
            or d.status <> 'refunded' or d.price <> l.amount)`,
  ],
  [
    "ledger-origin",
    sql`select l.id::text as subject, coalesce(s.awarded_amount, 0) as expected, l.amount as actual,
          l.reason || ' for stake ' || coalesce(l.ref_id, '?') as detail
        from ledger_entries l left join stakes s on s.id::text = l.ref_id
        where l.reason in ('stake-award', 'stake-refund')
          and (s.id is null or l.idempotency_key <> 'settle:' || s.id::text or s.user_id <> l.user_id
            or s.awarded_amount is distinct from l.amount
            or s.status <> case l.reason when 'stake-award' then 'won' else 'refunded' end)`,
  ],
  [
    "ledger-origin",
    sql`select id::text as subject, 0 as expected, amount as actual, 'correction with key ' || idempotency_key as detail
        from ledger_entries where reason = 'admin-adjust' and idempotency_key not like 'admin:%'`,
  ],
];

/**
 * Re-adds the ledger and the pools and returns every mismatch (an empty list means all is well):
 * - each spectator's latest `balance_after` equals the sum of their amounts, and every row's equals the running sum;
 * - each spectator's `seq` runs from 1 with no gap;
 * - each market's pool equals the sum of its options' pools and of its stakes, and each option's its stakes;
 * - each settled or void market's awards plus its cut equal its pool, and a void market's cut is 0;
 * - each stake, drop and boosted ballot agrees with its ledger rows;
 * - no UTC day gave a spectator two daily claims, a claim over the canon maximum, or drip over its cap;
 * - each settled market's cut is at least 5% of the pool it shared and less than 5% plus one Seed per winner, and
 *   exactly its stakes placed at or after the outcome tick were refunded;
 * - every ledger row matches what caused it: one 500 signup bonus under `signup:<user>`; each daily claim pays its
 *   streak day's canon amount under `daily:<user>:<day>` for the UTC day it was written; each drip is 5 Seeds for the
 *   day of its five-minute slot and that day is the one it was written on (allowing a minute of clock skew); each spend has the drop, stake, ballot or sponsorship it paid for;
 *   each refund and share belongs to a refunded drop or a closed stake of the same spectator for the same amount;
 *   each correction is keyed `admin:`.
 * Run it on a schedule and alert on anything it returns. It reads every row, so not on a hot path.
 */
export async function checkLedger(executor: Executor): Promise<LedgerMismatch[]> {
  const found: LedgerMismatch[] = [];
  for (const [kind, query] of CHECKS) {
    const result = await executor.execute<CheckRow>(query);
    for (const row of result.rows) {
      found.push({
        kind,
        subject: row.subject,
        expected: Number(row.expected),
        actual: row.actual === null ? Number.NaN : Number(row.actual),
        detail: row.detail,
      });
    }
  }
  return found;
}
