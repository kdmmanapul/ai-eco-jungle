# EcoFight economy: Seeds

**Seeds** (🌱) are EcoFight's play currency. They are free to earn, cannot be bought, cannot be sent to another account and cannot be exchanged for money or anything else. There is no real money anywhere in the MVP. This document covers how Seeds enter and leave the economy, how predictions and drop prices work, the ledger rules, the exploit risks and what would have to change if real money were ever added.

Every number here comes from [canon](../canon.md) and is a starting value. The game rules behind the items and markets are in [game design](game-design.md). The database tables are in [data model](../architecture/data-model.md).

## 1. Where Seeds come from and where they go

A **source** creates new Seeds. A **sink** destroys them. Winning a prediction is neither: it moves Seeds between spectators.

### Sources

| Source | Amount | Rule |
|---|---|---|
| Signup bonus | 500 🌱 | Once per account. |
| Daily claim | 100 🌱, plus 10 🌱 per streak day | The streak bonus is capped at +100, so the most one claim can give is 200 🌱. Missing a day resets the streak. |
| Watch-time drip | 5 🌱 per 5 active minutes | Capped at 100 🌱 per day, which is 100 active minutes. The server checks once a minute who is active: signed in, watching, and has sent something (moved the view, inspected, spent) in the last five minutes. Time counts only between two checks in a row that found the spectator active; each full five minutes of it pays once and the count restarts. An unfinished count is kept through short breaks and forgotten after an hour away or a server restart. |

This doc reads the streak rule as: the first day of a streak gives 100 🌱, the second 110 🌱, and so on up to 200 🌱 from the eleventh day.

An account that claims every day and watches 100 minutes a day earns at most 300 🌱 a day once its streak is full. Across a default 5-day season a brand-new account can earn at most 500 + (100 + 110 + 120 + 130 + 140) + 500 = 1,600 🌱 from sources. That is the budget the drop prices are set against: about ten first aid kits, or three hornet nests, per season for a spectator who never wins a prediction.

### Sinks

| Sink | Amount | Status |
|---|---|---|
| Drops | 60–500 🌱 base, up to 3× with demand | MVP |
| Prediction cut | 5% of every settled pool | MVP |
| Vote boost | Not priced yet | MVP, price to be set |
| Cosmetics | Not priced yet | Planned, after the MVP |
| Naming a newborn creature by auction | Highest offer wins, all of it is removed | Planned, after the MVP |

### Movement between spectators

| Flow | Rule |
|---|---|
| Prediction share | Winners split the pool after the cut, in proportion to their stakes. |
| Refund | If a market is voided, every stake is returned in full and no cut is taken. |

There are no gifts, trades or transfers between accounts. This is deliberate: it removes most of the reason to farm Seeds on extra accounts.

## 2. Predictions

### How a parimutuel pool works

All four markets are **parimutuel**: every stake on a market goes into one pool, and when the outcome is known the winners split the pool in proportion to what each staked. Nobody stakes against the house and no price is fixed in advance. What a winner receives depends on how the other spectators staked, and it keeps changing until the market locks.

Rules that apply to every market:

- Minimum stake 10 🌱, maximum 1,000 🌱 per spectator per market.
- A stake cannot be changed or withdrawn once placed.
- At **lock**, the market stops taking stakes. At **settle**, the outcome is known and shares are paid.
- 5% of the pool is removed from the economy. The rest is split among the winners.
- Shares are whole Seeds, rounded down. The few Seeds left over from rounding are removed along with the cut.

### Worked example

Market: `survive-the-night` for a jaguar Contender named Kira. Five spectators stake before the market locks at dusk.

| Spectator | Outcome chosen | Stake |
|---|---|---|
| Ana | Survives | 100 🌱 |
| Ben | Survives | 200 🌱 |
| Chi | Survives | 300 🌱 |
| Dev | Does not survive | 400 🌱 |
| Eli | Does not survive | 1,000 🌱 (the maximum) |

- Pool: 100 + 200 + 300 + 400 + 1,000 = **2,000 🌱**
- Cut: 5% of 2,000 = **100 🌱**, removed from the economy
- To be shared: 2,000 − 100 = **1,900 🌱**

**If Kira survives**, the "Survives" side staked 600 🌱 in total and splits the 1,900:

| Winner | Calculation | Share | Net result |
|---|---|---|---|
| Ana | 1,900 × 100 ÷ 600 = 316.67 | 316 🌱 | +216 |
| Ben | 1,900 × 200 ÷ 600 = 633.33 | 633 🌱 | +433 |
| Chi | 1,900 × 300 ÷ 600 = 950 | 950 🌱 | +650 |

The shares add up to 1,899 🌱. The 1 🌱 left over from rounding is removed, so 101 🌱 leave the economy in total. Dev and Eli receive nothing.

**If Kira does not survive**, the other side staked 1,400 🌱 and splits the same 1,900:

| Winner | Calculation | Share | Net result |
|---|---|---|---|
| Dev | 1,900 × 400 ÷ 1,400 = 542.86 | 542 🌱 | +142 |
| Eli | 1,900 × 1,000 ÷ 1,400 = 1,357.14 | 1,357 🌱 | +357 |

Two things follow from the example. The less popular side gains more per Seed staked when it is right. And if everyone picks the same outcome and it wins, everyone gets back 95% of their stake: the cut makes agreeing with the crowd slightly costly, which rewards having a view of your own.

### The four markets

| Market id | Question | Opens | Locks | Settles |
|---|---|---|---|---|
| `season-winner` | Which Contender wins the season? | Season start | Season midpoint | Season end |
| `survive-the-night` | Will this Contender be alive at the next dawn? | Dawn | Dusk | Next dawn |
| `next-to-fall` | Which Contender dies next? | After each Contender death | 2 in-game hours later | The next Contender death |
| `population-over-under` | Will a species' count at the next dawn be over or under a set line? | Dawn | Midday | Next dawn |

Notes on each:

- **`season-winner`** has one outcome per Contender. With the default 5-day season the lock is 60 real hours in. Stakes sit in the pool for days, so this is the market for spectators who follow a whole season.
- **`survive-the-night`** runs once per in-game day (every 24 real minutes) for each living Contender, with two outcomes. This doc takes "dawn" as in-game 05:00 and "dusk" as 18:00, the start of each phase, so spectators see the day's events before the lock and the night decides the result.
- **`next-to-fall`** has one outcome per living Contender. The first market of a season opens at season start. No market opens when one Contender is left.
- **`population-over-under`** names a species and a line when it opens. The line is a half number (for example 37.5 capybaras), so the result is always over or under.

Cases the rules need to handle:

| Case | Handling |
|---|---|
| Nobody staked on the winning outcome | Market voided, all stakes refunded, no cut. |
| Only one spectator staked, or stakes on one outcome only | Market voided, all stakes refunded, no cut. |
| The subject of a `survive-the-night` market dies before the lock | Market voided, all stakes refunded. |
| The season ends with a `next-to-fall` market unsettled | Market voided, all stakes refunded. |
| A market is decided while it is still open (a Contender falls in a `next-to-fall` market's first two in-game hours, or the season ends before the `season-winner` lock) | It settles at once on that event. Stakes placed at or after the tick that decided it are returned in full, because they were placed once the answer was known; the earlier stakes share the pool as usual. |
| Two Contenders fall in the same tick while a `next-to-fall` market is running | There is no single answer, so that market is voided and every stake returned in full. A new market opens for the Contenders still standing. |
| The server restarts mid-market | Markets and stakes are in the database, so they resume. Settlement runs once per market and is safe to retry. The jungle restarts from its last snapshot and lives again through the moments since (at most about 45 real seconds when snapshots are being saved). Stakes are refused until it is past them, because spectators who watched those moments know how they end. |
| A payout fails, or the server stops in the middle of one | How a market ended is written to the database before anything is paid, and never changes. A failed payout is retried until it goes through; after a restart the market is paid as it was decided, never decided again by what happens later in the replayed jungle. If the season ends first, ending it settles the market as decided. |

## 3. Drop pricing

Each item has a base price. The current price rises with recent demand for that item:

```
price = base × (1 + 0.15 × purchases of that item in the last 10 real minutes)
capped at 3 × base
```

Each recent purchase adds 15% of the base price. The cap is reached at 14 recent purchases. As purchases age past 10 minutes, the price comes back down.

### Worked example

`first-aid-kit` has a base price of 150 🌱. A popular Contender is hurt and spectators rush to help.

| Purchases in the last 10 real minutes | Calculation | Price |
|---|---|---|
| 0 | 150 × 1.00 | 150 🌱 |
| 1 | 150 × 1.15 | 173 🌱 (172.5 rounded up) |
| 4 | 150 × 1.60 | 240 🌱 |
| 10 | 150 × 2.50 | 375 🌱 |
| 13 | 150 × 2.95 | 443 🌱 (442.5 rounded up) |
| 14 or more | 150 × 3.10, capped at 3× | 450 🌱 |

The spectator pays the price at the moment the server accepts the drop. The browser sends the most the spectator agreed to pay; if the price has risen past it, the drop is refused at no cost and the new price is shown. The count covers purchases across the whole world, not per region, and fractions round up to a whole Seed.

### Base prices and limits

| Item | Base | Price at the 3× cap | Extra limit |
|---|---|---|---|
| `water-canteen` | 60 🌱 | 180 🌱 | |
| `fruit-crate` | 80 🌱 | 240 🌱 | |
| `fertilizer` | 100 🌱 | 300 🌱 | |
| `meat-cache` | 120 🌱 | 360 🌱 | |
| `first-aid-kit` | 150 🌱 | 450 🌱 | |
| `smoke-bomb` | 180 🌱 | 540 🌱 | |
| `camo-paint` | 200 🌱 | 600 🌱 | |
| `rain-totem` | 400 🌱 | 1,200 🌱 | One per region per in-game day |
| `hornet-nest` | 500 🌱 | 1,500 🌱 | At most 3 per in-game day, worldwide |

Limits that apply to every item: 1 drop per spectator every 20 real seconds, and 30 real seconds between drops of the same item in the same region. A drop refused by a limit costs nothing.

A drop enters the jungle half a second after the server accepts it, at a tick fixed when it is accepted. If the payment takes longer than that to go through, the drop is not put in the world late. Its price comes straight back as a refund row and the spectator is asked to try again. A paid drop that the jungle itself refuses (a point at the very edge of the map) is refunded the same way.

Demand pricing does two jobs. It makes a crowd's rescue attempt cost more for each next person, so one popular Contender cannot be kept alive cheaply. And it is the economy's main sink, taking the most Seeds exactly when spectators are most engaged.

## 4. Ledger principles

The ledger is the record of every Seeds movement. It is built to the standard of a real payment ledger from day one, so that nothing has to be rebuilt later.

- **Append-only.** Ledger rows are inserted and never updated or deleted. A mistake is corrected by a new row that reverses it.
- **Every change is a row.** A balance never changes without a ledger row that says how much, why (signup bonus, daily claim, drip, stake, share, refund, drop, vote boost) and what it relates to (the market, drop or vote id).
- **Idempotency key on every spend.** Each spend request carries a unique key chosen by the client. The key is unique in the database, so a request that is retried after a timeout or sent twice by a double click is charged once. The second attempt returns the result of the first.
- **The balance is derived, or kept in sync in one transaction.** A spectator's balance is the sum of their ledger rows. If a stored balance is kept for speed, it is updated in the same database transaction as the ledger insert, so the two cannot drift.
- **No negative balances.** A spend checks the balance and writes the row inside one transaction that locks the account, so two simultaneous spends cannot both pass the check.
- **The server is the only authority.** The browser never states a price or a balance. It asks; the game server computes the price, checks the rules and writes the ledger.
- **Whole numbers only.** Seeds are integers. Rounding always goes against the spectator by less than 1 🌱 and the remainder is removed.
- **Settlement runs once.** Settling a market writes all shares and the cut in one transaction and marks the market settled. Running it again does nothing.
- **A scheduled check proves it.** A job re-adds the ledger and compares it with stored balances and with pool totals. Any mismatch is an alert.

## 5. Abuse and exploit risks

Seeds have no money value, which keeps the incentive to cheat low. The counter-measures still matter, because leaderboards mean something to players and because the same holes would be serious if money were ever involved.

| Risk | How it works | Counter-measures |
|---|---|---|
| Multi-accounting for claims | One person makes many accounts to collect signup bonuses and daily claims. | Seeds cannot be transferred, so extra accounts cannot feed a main one directly. Guests cannot hold Seeds. Verified email to claim. Signup rate limits per network address and device. |
| Feeding a main account through a pool | Extra accounts stake on the losing side of a small market so the main account takes their Seeds. | The 1,000 🌱 stake maximum and the 5% cut limit the gain. Markets with stakes on one side only are voided. Flag accounts that repeatedly lose to the same account in thin markets. |
| Bots farming watch time | A script keeps a tab open to collect the drip. | The drip counts active minutes only, added up from check to check, so showing up briefly earns nothing. Active means a watching tab that has sent something in the last five minutes; the server cannot see whether a tab is visible, so a script that keeps moving the view still counts. One drip stream per account however many tabs are open. The 100 🌱 daily cap bounds the gain. |
| Stake, then drop to help | A spectator stakes on a Contender and then drops items to help it, or hazards to hurt its rivals. | **None. This is intended.** See below. |
| Griefing with hazards | Repeated hornet nests or smoke bombs on one creature. | Worldwide cap of 3 hornet nests per in-game day, region cooldowns, the per-spectator rate limit and demand pricing. |
| Flooding the server to make others' drops late | One account sends hundreds of drop requests that are bound to be refused (too soon, or a top price of 1), so the database queues up and honest drops are paid after their tick and refunded. With a stake on the outcome, this could swing a market. | Each account has one spend in progress at a time, at most 3 drop requests and 20 spend requests (retries included) per 10 seconds, all checked before any database work. Database calls give up after a few seconds instead of queueing forever, and a refusal for a changed price refreshes the prices at most once a second. |
| Phantom drops at the map edge | A drop aimed where the jungle refuses it is refunded, so it would cost nothing, yet while pending it would count toward region cooldowns, demand prices and daily caps, blocking others. | The server refuses before charging any point the jungle would refuse; both use the same check. |
| Staking with late knowledge | Staking after the outcome is nearly decided. | Markets lock well before they settle. The exception is `next-to-fall`, which settles on the fall even inside its open window; stakes placed at or after the deciding tick are returned. After a server restart, stakes wait until the jungle is past the moments already shown. Stake requests are judged by the server's clock. |
| Double spending | Retries or simultaneous requests charge once but act twice, or act once and charge nothing. | Idempotency keys and the single transaction per spend. |
| Tampered requests | A modified client sends a lower price or a forbidden target. | Every message is validated on the server. Prices are computed on the server. |
| Offensive names | Display names on sponsored creatures, and later auctioned creature names. | Name filter, report button, and manual review before a name is shown publicly. See the risks in the [roadmap](roadmap.md). |

### Why staking and then dropping is allowed

A spectator who stakes on a Contender and then spends Seeds to keep it alive is doing exactly what the product is for. It is the sponsor mechanic from *The Hunger Games*: you back someone and you send them help. It works as a design because of four things.

- Everyone can do it, and everyone can see it. Drops are public and credited in the feed.
- A drop is not a guarantee. It lands after a delay and any creature can claim it.
- Helping costs Seeds, and the price rises as more people help. Spending 450 🌱 on a first aid kit to protect a 200 🌱 stake is a choice, not an exploit.
- It is play currency. Nobody loses money because someone else spent more.

That last point carries the argument. If Seeds ever had money value, this interaction would have to be rethought. See section 8.

## 6. Inflation control

**Inflation** here means Seeds piling up faster than they are spent, until prices mean nothing and stakes always hit the maximum. The opposite failure, too few Seeds, leaves new spectators unable to do anything.

What to watch, per day and per season:

| Measure | Healthy sign | Warning sign |
|---|---|---|
| Seeds created ÷ Seeds destroyed | Close to 1 over a season; above 1 while the audience is growing | Above 1.5 for several days with a flat audience |
| Median balance of active accounts | Enough for a few drops, 300–1,500 🌱 | Climbing every week |
| Share of stakes at the 1,000 🌱 maximum | Small | Most stakes at the maximum |
| Time each item spends at its 3× price cap | Occasional peaks | Constant: prices are too low |
| Share of active accounts that cannot afford the cheapest drop | Small | Large: sources are too tight |
| Balance held by the top 1% of accounts | Stable | Growing fast: check for farming |

The band in the first row is a starting target set in this document, not a canon number.

Dials to turn, mildest first:

1. Drop base prices, per item.
2. The demand slope (0.15 per purchase), the window (10 real minutes) and the cap (3×).
3. New sinks: the vote boost price, then cosmetics and naming auctions.
4. The prediction cut (5%).
5. The watch-time drip cap and the daily claim amounts.
6. The stake maximum (1,000 🌱).

Change one dial at a time, record it in [canon](../canon.md) and compare the measures a week later. Do not reset balances between seasons; a spectator's balance is their history.

## 7. Wording rules

From [canon](../canon.md): the product never uses real-money or gambling words. This applies to the interface, narration, notifications, share pages, marketing copy and these docs.

| Do not say | Say |
|---|---|
| bet, wager | predict, stake |
| odds | pool, share of the pool |
| payout, winnings | share |
| cash, cash out, money, coins with a price | Seeds |
| jackpot, pot | pool |

Old Kapok's narration follows the same rules; they are part of the narrator's instructions. Code identifiers follow them too: the message is `prediction:place`, and tables and functions use `stake`, `pool` and `share`.

## 8. If real money is added later

Nothing in this section is built or scheduled. It records the intended shape so the ledger and the wording do not close the door on it.

The plan:

- Add a **second, separate currency that is paid for**. It would be usable only for **drops and cosmetics**.
- **Predictions stay on Seeds.** Seeds remain free, cannot be purchased, and cannot be exchanged for money, paid currency or goods. The paid currency could never be staked, and a prediction could never return it.
- The two currencies would never convert into each other in either direction.
- The ledger already supports this: each row can carry a currency, and the same append-only and idempotency rules apply.

The reason for the split is that a product where people pay to stake on an uncertain outcome and can win something of value is treated as gambling in many places. Keeping purchases on one side (drops, cosmetics) and predictions on the other (free Seeds with no value) is intended to keep the two apart.

What must happen before any of this launches:

- **A lawyer's review, country by country.** Rules on gambling, prize promotions, virtual currencies, consumer protection, age limits and payments differ between countries and sometimes between regions of one country. The split above is a design intention, not a legal conclusion. Some countries may need to be excluded.
- **Rethinking the drop-and-prediction interaction.** Today a spectator can stake Seeds on a Contender and then drop items to help it, and section 5 explains why that is fine with play currency. With paid drops, a spectator could spend real money to influence the result of a prediction, and Seeds gained that way would have been bought indirectly. Options to examine with counsel include blocking drops that affect a market the spectator has a stake in, limiting paid items to ones with no effect on outcomes, or removing Seeds leaderboard rewards.
- **A check on whether Seeds have value.** If Seeds can ever buy something a person would pay for, the claim that predictions are free of value weakens. Seeds-only cosmetics need the same review.
- **Payment basics.** Refunds, chargebacks, tax, age checks and spending limits.

This document is a product design, written by people who are not lawyers. It is not legal advice, and nothing here should be relied on as a statement of what is lawful anywhere.
