# ADR 0002: No real money in the MVP

- **Date:** 2026-12-01
- **Status:** Accepted

## Context

Spectators predict outcomes and drop items onto the jungle. Both could be sold for real money, and predicting outcomes for money is regulated as gambling in most places: licences, age and location checks, payment compliance and legal review, per jurisdiction. None of that can be done responsibly before the product has shown that people want to watch it.

The product still needs a currency, because scarcity is what makes a drop or a prediction a meaningful choice.

## Decision

The MVP runs entirely on **Seeds**, a free play currency.

- Seeds are earned only inside the product: signup bonus, daily claim, watch-time drip and prediction results (numbers in [canon.md](../../canon.md)).
- Seeds cannot be bought, sold, transferred between spectators, or exchanged for anything of value.
- Product wording avoids real-money and gambling terms everywhere, including table, column and message names. The vocabulary is: predict, stake, pool, share, Seeds.
- No payment provider, no payment tables, no purchase UI.
- The ledger is built to the standard a paid currency would need anyway: append-only entries, a unique idempotency key on every entry, balances derived from entries, one writing service ([data-model.md](../data-model.md#6-invariants)).

## Consequences

- No licensing, payment or age-verification work blocks launch, and the product can be shown to anyone.
- No revenue from the MVP. Hosting and Claude API costs are carried by the owner; see the cost sections of [render.md](../../deployment/render.md) and [ai-narrator.md](../ai-narrator.md#7-cost).
- A free currency inflates unless Seeds leave the economy. The 5% prediction cut, drop prices that rise with demand, and earning caps are the controls; the harness and live data tune them ([economy.md](../../product/economy.md)).
- Abuse has low stakes (many accounts farming a free currency), so rate limits and earning caps are enough for now.
- Because the ledger is already strict, adding a second currency later is an extension, not a rewrite.

## Alternatives considered

- **Real-money predictions from day one.** Rejected: regulated activity, with legal cost and risk far beyond an unproven MVP.
- **Sell Seeds, keep predictions on Seeds.** Rejected: a purchasable currency that can be staked on outcomes raises the same legal questions as direct real-money predictions.
- **A paid currency for drops only, with predictions staying free.** This is the intended later direction, listed under "Later" in [roadmap.md](../../product/roadmap.md): a separate ledger currency that can buy drops and can never be staked. Not rejected, but deferred until after legal review and evidence of demand.
- **No currency at all (unlimited free actions).** Rejected: without scarcity, drops become spam and predictions carry no weight.
