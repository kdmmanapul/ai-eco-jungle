# Economy rules (Seeds, predictions, drops)

Seeds are free play currency today, but the ledger is built as if they were money, so that a paid currency can be added later without a rewrite and so that bugs cannot mint or destroy balances. Design and numbers: `documentation/product/economy.md` and `documentation/canon.md` sections 5 and 6.

## Ledger

- The ledger is append-only. A balance changes only by inserting a ledger row; rows are never updated or deleted. A mistake is corrected with a new, opposite row.
- Every row has a reason, a reference to what caused it (drop, stake, settlement, daily claim), and a unique idempotency key.
- Seeds are integers. No fractions are ever stored.
- A balance can never go below zero. The check and the insert happen in one transaction with the user's wallet row locked.
- Every source of new Seeds has a cap from canon (daily claim, watch time). Enforce caps on the server.

## Prediction markets

- A market moves one way through its states: `open` → `locked` → `settled` (or `voided`). No stakes after lock.
- Settlement is idempotent: running it twice produces the same ledger rows once.
- Shares are rounded down to whole Seeds. The rounding remainder is removed along with the 5% cut, so the pool never pays out more than it holds.
- If a market cannot be decided, or nobody picked the winning option, void it and return every stake in full.
- Markets settle only on simulation events, never on narrator text or client reports.

## Drops

- The server computes the price from the canon formula at the moment of purchase and charges that amount. The price shown in the client is a preview.
- The spend commits before the item enters the world. If the simulation later rejects the command (for example the tile became invalid), refund with a new ledger row.

## Wording

In UI text, identifiers, tables and message names use **predict**, **stake**, **pool**, **share** and **Seeds**. Do not use "bet", "wager", "odds", "cash" or "payout".

## Real money

There is none, by decision (`documentation/architecture/adr/0002-no-real-money-mvp.md`). Do not add payment libraries, purchase flows, cash-out, transfers between users, or anything that gives Seeds a real-world price. If a task seems to call for one of these, stop and ask the owner.

## Review

After changing anything in this area, run the `economy-reviewer` subagent on the diff and address what it finds before reporting the work as done.
