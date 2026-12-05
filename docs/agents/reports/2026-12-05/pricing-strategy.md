# Pricing review: Strategy Developer persona (AI opinion, not market research)

**Verdict 1:** Openwick Signals at €5 is the easy yes; I would buy it the day a feed I follow has a live record.
**Verdict 2:** The Backtest ladder is upside down: Pro €15 per 1,000 credits is worse than a €10 pack, and Quant €49 is the best value on the page.
**Verdict 3:** Do not sell "verified" reports until every local sweep counts as a trial, and the 14-day live rule needs a trade-count minimum.

## What I would buy

- **Signals €5 alone:** yes, once a feed has a public log. The 24/7 alerts and email/Telegram are the only things I would pay for.
- **Backtest Pro €15:** only in optimisation weeks. I would buy a €10 pack instead unless I need verified reports.
- **Quant €49:** no, unless I need the API or 1s data (guess: I would not reach 6,000 credits).
- **Bundle €17:** only if I am on Pro anyway. Saving €3/month is small; it matters more to people who also buy a feed.

## Price by product (my guesses; no real data)

| Item                      | Price                 | View                                                                                                                               |
| ------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Signals                   | €5/mo, €48/yr         | Fair.                                                                                                                              |
| Signals + one feed at €10 | €15/mo total          | Above my pain point. Expect feeds to cluster at €3–8.                                                                              |
| Backtest Pro              | €15 for 1,000 credits | High. Pack is €10/1,000 and Quant is €8.17/1,000. Try €10–12, or 1,500 credits for €15.                                            |
| Backtest Quant            | €49 for 6,000 credits | Fair to cheap. Jump from Pro is +€34 for 6x credits, so Pro reads as a decoy. A middle tier (~€29 for 2,500) would fix it (guess). |
| Bundle Signals + Pro      | €17/mo                | Fair if Signals stays at €5.                                                                                                       |

## Credit model

- **Understandable: partly.** "Bar-evaluations" is jargon. Show "≈ € per run" or "≈ seconds of compute". The exact estimate before each run is the best part.
- **Checked the arithmetic:** 1 year of 1m is ~525k bars, so ~0.5 credit per combination. A 100-combo sweep is ~50 credits, which is exactly the Free allowance. Borderline; say so.
- **Not stated:** whether multi-symbol runs multiply by symbol count, the cost of multi-timeframe, intrabar fills, Monte Carlo and portfolio tests.
- **Expiry is confusing:** packs last 12 months, Pro credits roll over only one month.
- **Free/paid line:** fair. Everything local is free, and 50 credits is generous for trying. The catch is that verified reports are paywalled, so free users cannot prove a result.

## What would make me churn

- A surprise bill: Signals + feed + Pro + WhatsApp pack in one month.
- A feed goes silent, is delisted, or changes rules mid-subscription.
- A rerun link does not reproduce a verified number to the last digit.
- A signal repaints, or a data gap appears unexplained.
- Credits expire or roll over differently than the page implied.

## What I do not trust

- **Verified reports signed by Openwick.** Trust reduces to trust in Openwick. Acceptable only if the rerun is open and the engine is open source (it is).
- **Trial counts.** Local grids (up to 2,000 combinations) are free and unlogged, so the cloud "number of trials" can hide the real search. A deflated Sharpe on a partial count is meaningless. Count all sweeps on the same script, or disclose them.
- **Live R-multiples** assume fills at the signal price. No fill model is stated for the live record.
- **Look-ahead check by truncation** is a useful test but a weak one on its own.

## 15% fee and 14-day live rule

- **15% of net:** acceptable (guess). I have not checked competitors; this is from general knowledge and unverified.
- **14 days alone is too weak.** An hourly feed produces ~336 bars in 14 days, which can be 0–3 trades. Require a minimum of closed trades (e.g. 30) or 90 days before any paid price above the floor. §5.3.3 already shows the trade count; make it a gate.
- **Version pinning is a loophole.** A creator can publish v1–v10 and pitch only the best record. Show every version's record, or link them, so the history cannot be cherry-picked.

## Two products vs one

- **Better:** I do not pay for data I do not use. A feed trader does not need Backtest, and the trust rules are clearer when Signals is its own product.
- **Worse:** up to three bills plus creator feeds. The "€5 for unlimited signals" wording (§5.2) is misleading, because the feed costs extra. The "one total price" promise (§3.4) must actually hold.

## Missing or confusing

- "100 alerts" (§3.1): per rule, per symbol-timeframe, or per account? "Unlimited" (§5.2) contradicts it.
- Cancelling one feed versus cancelling Signals: not described.
- Annual bundle shows 14% in §3.3 but the headline says 15%. Minor, but it looks sloppy.
- I cannot judge the Backtest price without knowing the data source (§7.2 blocker). Treat all Backtest numbers as placeholders.
