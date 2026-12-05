# Products and pricing: Signals, Backtest, Marketplace

Status: **proposal for the founder to decide.** Nothing here is built. It extends [FEATURES.md](FEATURES.md) and builds on
[AUTH.md](AUTH.md) (login, tokens, server-side entitlements).

**How this was prepared.** The input is (a) the existing app and platform API, (b) three AI persona interviews (scalper, swing
trader, strategy developer; see [agents/personas](agents/personas)) and (c) general knowledge of how comparable products work.
The persona answers are structured intuition, **not market research**. Every price and number below is a hypothesis to
test with 10–20 real traders before launch (see §11). Legal and tax points are flags for a lawyer and accountant, not advice.

---

## 1. The line between free and paid

Openwick is open source, so the paid products must not look like a crippled free product. One rule decides everything:

> **Same input on your own laptop stays free. More data, more CPU, more reach or more trust costs money.**

| Always free (local, open source)                                                                                                      | Paid (costs us money or adds trust)                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Charts, all drawing tools, indicators, Studio, local backtest/optimisation/walk-forward on your own or imported candles, local alerts | Cloud compute and verification. **We ship no market data at launch**; later, licensed data may be added (§7.2) |
| The engine itself, including new fill models (fees, funding, intrabar) if you bring your own data                                     | Cloud compute (parallel sweeps, Monte Carlo, portfolio tests)                                                  |
| Browsing the whole marketplace, free listings, community library                                                                      | Alerts and signals that run **while your app is closed** (servers run 24/7)                                    |
| Exporting all your data and scripts, always                                                                                           | Verified, signed, reproducible reports; collaboration; API                                                     |

Consequence for engineering: improvements to the _simulator_ go into the open engine; the paid product is **data +
compute + verification + delivery**.

### 1.1 What is open source and what is hosted

| Open source (everything you can run yourself)                                                                                                                    | Hosted by Openwick (we run it, you pay for it)                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| All clients: web, desktop, and later Android and iOS apps                                                                                                        | The cloud backtest workers and a private per-user dataset store                           |
| Charts, drawing tools, indicators, Studio, engine, local backtests, local alerts, desktop notifications                                                          | Our always-on signal runner and delivery infrastructure (email, Telegram, push, WhatsApp) |
| The public API contract: auth, entitlements, marketplace, signal stream and device registration (documented, versioned)                                          | The entitlement, billing and marketplace services and their data                          |
| **`openwick-alertd`**: a small self-hostable daemon that evaluates _your own_ alerts on _your own_ server and sends to _your own_ Telegram bot, email or webhook | Creators' protected strategies, feed logs, verified reports and their signatures          |

Plain statements for the README and the pricing page:

- **Nothing is removed from the open-source app to make it paid.** No feature in the client is locked by a flag; paid things
  simply are not in the client because they run on our servers.
- **You can always run alerts on your own hardware for free** (the app open, or `openwick-alertd` on a server or a Raspberry Pi).
  You pay for the convenience and reliability of us doing it, for our data, our compute and our verification.
- **Forks cannot unlock paid features**, because the server decides (AUTH.md); they are free to build their own backend.
  The names "Openwick", "Openwick Signals" and the logo are trademarks with a short usage policy, so a fork cannot pose as the
  official service.

## 2. The products and how they connect

```
                        ┌─────────────── Openwick account (login, one entitlement service) ───────────────┐
                        │                                                                                   │
  FREE app (local)  ──► MARKETPLACE (browse/buy in the app)  ──►  SIGNALS (creator feeds, delivery)  ──►  BACKTEST (web, paid)
  charts/Studio/alerts   indicators, strategies, feeds            enable per symbol, alerts, track record     data + cloud engine + reports
```

- **Marketplace (no subscription):** creators sell indicators, strategies and signal feeds. Buyers browse and buy inside the app.
- **Openwick Signals (€5):** a creator's strategy runs on our servers on every bar close and emits signals to subscribers.
- **Openwick Backtest (Free/Pro/Quant):** our paid web product on top of the open engine. A creator can also use it to produce the verified
  live-vs-backtest record that the marketplace requires, which links the products.

## 3. Two products, one account (hypothesis)

Openwick sells **two separate subscription products** plus the marketplace. They have different customers and different
costs, so they are priced separately; they share one account, one login, one checkout and one customer portal, and a
**combination discount** applies when someone has both. (All three persona reviews preferred two products over one bundle; see
[the pricing reviews](agents/reports/2026-12-05).)

Prices in EUR incl. VAT shown to consumers; annual = 2 months free. Student/hobby: 50 % off with a verified student email.
Both products have a 14-day free trial.

**What stays free regardless of plan:** everything that runs on your own device, including **in-app alerts, in-app signal
markers and desktop notifications** (unlimited, no account), the Studio and local backtests. Money is only taken for what
needs our servers: sending to your phone/inbox, running while your app is closed, running creators' strategies, data and compute.

### 3.1 Openwick Signals: €5/month (€48/year)

For people who trade live and want to be told. One plan, no tiers. Precise limits (the reviews found the first wording
contradictory):

| Included                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **100 server-side alerts** of your own, in total (each alert = one condition on one symbol/timeframe). Subscribed feeds do **not** count against this. |
| **Unlimited messages** by email, Telegram, webhook and mobile push, under a fair-use rule (duplicate suppression, minimum interval per alert/feed)     |
| Delivery of **any feed you subscribe to** on those channels (the feed's own price is set by its creator, §5.2)                                         |
| Openwick starter feeds (§5.4)                                                                                                                          |
| A delivery log (sent, delivered, latency) and a kill switch                                                                                            |
| Cloud workspace sync                                                                                                                                   |

**WhatsApp is not part of the €5.** It has a real per-message cost and the persona reviews valued it at about €0 as an
included extra, €2–5 as an optional add-on. It will be a separate add-on (§5.5, working price **€3/month for 100 messages**,
packs beyond, to be confirmed against Meta's pricing). Free users get the same alerts and feed signals **in the app**
(markers, desktop notifications, mobile app while open), just not delivered outside it.

### 3.2 Openwick Backtest: Free / Pro €7 / Quant €19 per month

For people who build and verify strategies. **At launch it sells compute and verification only, not data** (§7.2): you bring your
own candles (fetched by the app from public exchange APIs on your device, or imported from CSV) and our servers run the open
engine on them. With no data licence to pay for, the plans are cheaper than in the first draft (Pro €15 → €7, Quant €49 → €19).
If licensed data is added later (decision 1), it comes as an **optional Data add-on or higher tier**, not as a price rise.

|                                          | **Free** | **Pro** €7/mo (€70/yr) | **Quant** €19/mo (€190/yr)       |
| ---------------------------------------- | -------- | ---------------------- | -------------------------------- |
| Local app, Studio, local tests           | all      | all                    | all                              |
| Cloud backtest credits / month           | 50       | 500                    | 4,000                            |
| Your own datasets in the cloud (private) | 1 GB     | 10 GB                  | 100 GB                           |
| Parallel sweeps, Monte Carlo             | basic    | yes                    | yes, priority queue              |
| Verified reports, rerun link             | –        | yes (once §7.4 holds)  | yes, plus team sharing (3 seats) |
| Portfolio tests, API access              | –        | –                      | yes                              |
| Cloud workspace sync                     | –        | yes                    | yes                              |

Credit value check: a pack is **€8 per 1,000 credits**, so Pro's 500 credits are worth €4 and the rest pays for storage, parallel
runs, verified reports and sync; Quant's 4,000 credits (€32 of packs for €19) are a deliberate volume discount. Compute is the
only variable cost, so margins are measured with a prototype (§8). Backtest plans contain **no** server alerts, delivery
channels or feeds; those belong to Signals only.

- **Credit packs** for bursts, no subscription needed: **€8 per 1,000 credits**, valid 12 months. Pro/Quant credits roll over one month.
- **Credit definition:** 1 credit = 1 million bar-evaluations (bars × parameter combinations). A one-year 1m run is about
  0.5 credit. The app shows an **exact cost estimate before every run**; identical script + data + settings hits a cache
  and costs nothing; failed compiles cost nothing. The Free allowance (50 credits) is about 100 single-year runs or one
  100-combination sweep. (Calibrate against real compute cost before publishing; see §8.)

### 3.3 Combination discount

| Combination              | Separate | **Together** | Saving |
| ------------------------ | -------- | ------------ | ------ |
| Signals + Backtest Pro   | €12/mo   | **€10/mo**   | ~15 %  |
| Signals + Backtest Quant | €24/mo   | **€20/mo**   | ~15 %  |
| Annual, Signals + Pro    | €118/yr  | **€100/yr**  | 15 %   |
| Annual, Signals + Quant  | €238/yr  | **€200/yr**  | 15 %   |

- Applied automatically as one Stripe coupon/price on the account when both subscriptions are active; the account page shows
  the combined monthly total. Cancelling one product removes the discount, nothing else changes.
- The reviews noted the discount only matters to someone who already wants Backtest Pro. That is intended: it is a thank-you for
  using both, not the reason to buy. If the fake-door test (§11) shows nobody wants both, drop it.
- The marketplace has **no subscription**. Purchases (indicators, strategies, feeds) are separate and are not discounted;
  that keeps the creators' price theirs. The marketplace is the bridge: buy a strategy, test it in Backtest, enable it as a
  feed in Signals.

### 3.4 Rules for both

- **One total price shown up front**: the cart and the account page show the monthly total of plans + subscribed feeds, so
  nothing creeps (a complaint from two personas).
- **Cancel anytime, your scripts stay yours, export everything.** Downgrading never locks your own drawings or scripts; it only
  stops server-side delivery or cloud compute.
- Every persona named 24/7 delivery as the one thing they would pay for, as long as in-app alerts stay free.

## 4. Marketplace (in the app)

### 4.1 What changes in the app

Today the Library dialog (`/`) has Built-in, Community, Installed, My scripts and a separate Marketplace section that needs an
account. The new behaviour:

1. **One catalogue, one search.** Built-in, Community and Marketplace appear in the same list with source badges; filters by
   kind (indicator / strategy / signal feed), timeframe, asset class, price, "has verified live record", "open source".
2. **Cards** show title, creator, price (with "what you pay / creator gets" on hover), sparkline, rating from **verified
   buyers only**, and a **live-record badge** (days live, trades, drawdown).
3. **Detail pane:** description, tiers, version history and changelog, open rules/source if the creator opted in, live log
   (for feeds), reviews, refund terms.
4. **Preview on chart:** adds the item temporarily without touching the layout or drawings; one click to keep or discard
   (scalper request). Paid monthly items can offer a creator-set trial (default 7 days).
5. **Buy:** opens secure checkout in the system browser; the app picks up the entitlement when the user returns (loopback /
   deep link from AUTH.md, plus polling as fallback). Installed purchases sync to every device.
6. **Open vs protected items.** _Open_ items are downloaded, SHA-256-verified and run locally (works offline, like community
   scripts). _Protected_ items run on our servers (`run:scripts` scope) so the source never leaves the creator. We say plainly
   that protection is limited: signals can be reverse-engineered, and we do not promise secrecy.
7. Everything stays optional. No account is needed to use or browse the free parts.

Existing pieces to reuse: `market/` client and `useMarketplace`, the `ListingCard`/`Tier` wire types, the signal SSE stream,
the Library dialog, the Marker API for signals on the chart.

### 4.2 Creator economics

- Creators set price per tier: one-time, monthly or yearly. Free listings allowed.
- **Openwick fee: 15 % of net revenue after payment-processing fees and tax**, shown transparently at checkout and in the
  creator dashboard. (Persona feedback: calculate on net, never hide it inside the price.)
- Payout monthly, net 30, minimum €50, via Stripe Connect (creator KYC handled by Stripe). Clear refund/clawback policy.
- **Immutable versions**: subscribers can pin a version; every signal carries the version id; changelog required.
- Creator dashboard: subscribers, churn, revenue, signal health. Creators keep their own copy of the source; if we hold
  source for server execution we hold it only for that purpose and delete it on delisting.
- **Never** delist without a stated reason and an appeal path; fee changes need 90 days' notice.

## 5. Signals

Interpretation of the request: creators register a strategy (or indicator with signal rules) in the marketplace; it runs on
our servers on every bar close; subscribers **enable a feed per symbol and timeframe in the app** and receive signals as chart
markers, alerts and push/webhook messages.

### 5.1 In the app

- New **Signals** panel: subscribed feeds, per-feed enable per symbol/timeframe, health (last signal, delivery latency,
  "feed silent" warning), per-feed outcome tracking (R-multiples, win rate, drawdown, computed from the signals) and a
  **kill switch** per feed and global.
- Signals appear as small chart markers via the existing Marker API (not popups over price) and raise the existing local
  alerts and desktop notifications. These are free, because they run on the user's device while the app is open.
- **Delivery channels** need the Openwick Signals because our servers send them and keep evaluating while the app is closed:
  email, Telegram, webhook (symbol mapping, de-duplication), mobile push and WhatsApp (§5.5). Each alert or feed
  subscription chooses its channels; a failed channel is retried and shown in a delivery log (sent, delivered, latency).
- Webhook payload carries `feed`, `version`, `symbol`, `timeframe`, `side`, `bar_time`, `emitted_at`, `price`, `stop`, `target`.

### 5.2 Pricing of feeds

- **Creator-priced**, suggested range €3–€25/month, minimum €2. Subscribers are billed by us; delivery over email, Telegram,
  webhook and push is included with Openwick Signals. There is no per-signal fee and no limit on signals: our marginal cost per
  subscriber is tiny because a feed runs once per bar for all its subscribers.
- **"€5 for unlimited signals"**: this is the Openwick Signals (all delivery channels except metered WhatsApp, 24/7 alerts, and
  Openwick's own starter feeds, §5.4), not "every creator's feed for €5", because creators must be paid. A flat pool ("Signals Pass": one fee, revenue shared by usage) is possible later but adds
  pricing opacity; it is deferred until there is data (§12).

### 5.5 Delivery channels: what each costs and what to watch

| Channel                      | Our marginal cost                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| In-app, desktop notification | none (device)                                                             | Free for everyone; uses the existing alerts engine                                                                                                                                                                                                                                                                                                                                         |
| Email                        | very low per message (transactional provider such as SES/Postmark/Resend) | Needs SPF/DKIM/DMARC and a dedicated sending domain; signals are transactional messages the user asked for, kept separate from any marketing mail                                                                                                                                                                                                                                          |
| Telegram                     | none (Bot API is free)                                                    | User links by starting our bot with a one-time code; respect Telegram's rate limits (batch bursts, per-chat limits)                                                                                                                                                                                                                                                                        |
| Webhook                      | none                                                                      | Signed payload (HMAC), retries with backoff, de-duplication key, symbol mapping                                                                                                                                                                                                                                                                                                            |
| Mobile push                  | low                                                                       | Web push now; native app later                                                                                                                                                                                                                                                                                                                                                             |
| **WhatsApp**                 | **real, per message**                                                     | Only through the WhatsApp Business Platform. Messages outside a 24-hour customer-service window must use **pre-approved templates**, billed per message by Meta at rates that depend on category and country. Needs explicit opt-in and a verified business. **Verify current Meta pricing and policy before pricing it**; it can easily cost more per message than a whole month of email |

WhatsApp policy proposal: **a separate add-on, not part of the €5**: working price **€3/month including 100 messages**, **message packs**
beyond that priced at cost plus a margin once Meta's current rates are checked, and a hard per-user cap against runaway alerts
(duplicate suppression and a minimum interval per feed). Launch with email, Telegram, webhook and push first and add WhatsApp as the
first metered add-on when template approval and costs are confirmed (Phase 2b, §10). SMS is deliberately not offered
(per-message cost, abuse risk).

### 5.6 Mobile apps (Android, iOS) and how signals reach them

**Principle: a phone never polls for signals.** Polling drains the battery, is throttled by iOS and Android in the background,
and would make every client a load on our servers. The rule is **servers push, clients receive**.

1. **Free, app open:** the app holds a live stream (SSE/WebSocket) to the signal stream, or runs local alerts on exchange data,
   and shows markers and notifications. Honest limit, stated in the app: when the app is closed, a free user gets nothing,
   because mobile systems do not let apps run reliably in the background.
2. **Openwick Signals, app closed:** the platform sends a **push notification** through Apple (APNs) and Google (FCM). The app
   registers its device token with the platform (`POST /v1/devices`, scope `delivery:channels`), the server sends one small
   message per signal, tapping it opens the chart at that bar. Latency is seconds, battery cost is near zero. Email, Telegram
   and webhook work in parallel.
3. **No background data fetching by the client:** the client never streams exchange data in the background. Server-side alert
   evaluation (the 100 alerts) is exactly what replaces it.
4. **Self-hosters** can point the client at `openwick-alertd` or any webhook/Telegram of their own and receive messages without us.
5. **App-store rules, to verify with current policy before building:** Apple and Google take a commission (up to 15–30 %) on
   digital subscriptions bought **inside** the app and restrict steering to outside payment, though the rules differ by region
   and have been changing. Options: (a) subscribe and buy **on the web only**, the app only shows what the account owns (a
   "reader"-style app); (b) offer in-app purchase at a higher price. Recommendation: start with (a), check the EU/US rules at
   build time. Financial apps also face store review for trading content: no brokerage, clear disclaimers (§9) and the
   "no investment advice" wording help.
6. **Web push** works for the web/PWA version now; the native apps come after Signals is live and proven.

### 5.3 Trust rules (mandatory, they are the product)

All three personas said a signal service lives or dies on trust. These are platform rules, not creator options:

1. **Immutable, server-timestamped signal log from day one.** Creators cannot edit or delete past signals. Losers are
   shown.
2. **Signals fire on closed bars only and never repaint.** The log stores `bar_time`, `emitted_at` and measured latency.
3. **Live record before sale:** a new feed publishes a free public log for **at least 14 days and at least 20 closed trades** before it can charge (a feed with two signals proves nothing), and the
   page says "live since" with days and trade count. Backtests are always labelled as backtests and shown next to live
   results, with the gap.
4. **Risk shown first:** max drawdown, losing streak, trade count, R-multiple distribution; ranking by risk-adjusted _live_
   performance, not sales.
5. **Version pinning and changelog;** material rule changes start a new version and a new record.
6. **Heartbeat:** a feed that goes silent beyond its normal cadence flags itself to subscribers.
7. **Refund:** 14 days, no hoops, for first purchases of subscriptions and items.
8. **Disclosures:** clear "not investment advice, past results do not predict" text; creators disclose positions held.

### 5.4 Openwick's own starter feeds, and the conflict of interest

Openwick earns from the marketplace while running its own feeds; the personas rightly flagged that. Policy:

- Starter feeds are **three or four clearly labelled, fully open reference strategies** (e.g. EMA cross, RSI reversion), published
  with complete live logs. They exist to demonstrate the system, not to compete for subscribers.
- They get **no ranking boost**; they are ranked by the same rules as everyone else.
- The 15 % fee, the ranking rules and the starter-feed list are public in one page.

## 6. Entitlements and billing (shared by all products)

- **One entitlement service** on the platform: plan + purchases + subscriptions + credit balance → token scopes and server-side
  checks (AUTH.md scopes: `read:library`, `read:feed`, `run:scripts`, plus new `alerts:server`, `delivery:channels`, `backtest:run`, `backtest:data`).
  The open-source client never decides who has paid.
- **Stripe** for everything: Billing (two subscription products, the combination discount, packs), Connect Express (creator payouts), Tax (VAT calculation), Checkout
  (hosted, so card data never touches our code). A merchant-of-record provider (Paddle, Lemon Squeezy) removes VAT filing work
  but does not handle creator payouts, so it would mean two systems; decide in §12.
- Ledger table for credits (grant, spend, expire) and a payout ledger for creators; every number reconcilable.
- Dunning: a failed payment downgrades after a grace period; server-side delivery and feeds pause, local alerts and everything else on the device never do.

## 7. Backtest (web, paid)

### 7.1 What it is

`openwick.io/backtest`: a web product that runs the **same open engine** on our servers, with compute you cannot get on a
laptop and results others can verify. The desktop/web app links to it ("Run in cloud" in the Studio sends the same script,
settings and the dataset). **At launch it ships no market data.**

### 7.2 Data: not shipped at launch (decided)

**Decision (2026-12-05): we do not provide data at launch.** Research (same date, partly from secondary sources; confirm with a
lawyer) showed that there is no large, free, commercially usable exchange dataset, and that standard vendor licences forbid a
backtesting service:

- **Binance public data:** CC BY-NC-SA 4.0 (personal and academic use; no selling, hosting or building into commercial products).
  **Bybit:** no data licence; the API agreement forbids commercial exploitation. **Kraken:** non-personal commercial use of public
  data reportedly needs prior written permission. **CryptoDataDownload:** non-commercial. **Coin Metrics community:** non-commercial.
- **Vendors:** Tardis.dev forbids using its data for "a data feed, an API or a backtesting platform"; Kaiko, CoinAPI and
  Amberdata prohibit redistribution of raw data (CoinAPI even for CSV export, under any plan incl. Enterprise). Custom
  redistribution or derived-results terms exist only by negotiation.

**How the launch product works without data**

1. **Data stays the user's.** The app fetches candles from the exchange's public API on the user's own device (as it does today)
   or the user imports CSVs they already hold. The user chooses the source and is responsible for having the right to use it.
2. **Private per-user datasets.** The user can upload a dataset to their own cloud storage; only that user's jobs can read it, it
   is never shown or downloadable to others, and it counts against the plan's storage quota. **Legal flag:** some source licences
   (for example Binance's non-commercial terms) may not allow uploading to a paid service; the upload dialog states that the user
   confirms the right to do so, and the lawyer reviews this before launch. Datasets from exchanges without such limits, or from
   vendors the user licensed, are the clean case.
3. **Results, not data.** Reports show results, trades and equity curves. A report records the **dataset hash** and its **source
   as declared by the user**, so reruns are exact, but "verified" then means the _computation_ is verified, not the data. The report
   says so in plain words.
4. **No claim of data quality:** the app still runs local gap and sanity checks on uploaded data and shows them, but we do not
   promise completeness, survivorship-bias freedom or funding/open-interest history.

**Later (optional, only with a written agreement):** a Data add-on with licensed history (futures, funding, open interest, deeper 1m)
if a vendor or exchange agrees in writing to a "run on our servers, results only" service. Routes, in order: an exchange partnership
or broker programme (exchanges want volume), a negotiated vendor licence (CoinAPI, Kaiko, Coin Metrics are the candidates; Tardis
excludes it in its standard terms), or an on-chain/decentralised source with a clear licence (Hyperliquid, dYdX: licences were
unclear in research). Order-book history stays out of scope.

**Signals still need live data.** The signal runner evaluates strategies on every bar close using live exchange feeds. Public
live feeds are used the same way the app already uses them, but running them in a paid, always-on service is also commercial use
of exchange APIs, so the lawyer review (§9) and per-exchange written permission or a licensed live feed cover **both** products.
Start with exchanges that allow it and keep the source list explicit.

### 7.3 Engine and compute

- Native Rust engine in the existing sandbox (`openwick-sandbox`), a job queue and autoscaled workers; results cached by
  `hash(script, data version, settings, engine version)`.
- Features beyond local: parallel optimisation (the local grid is one worker, max 2,000 combinations), walk-forward at scale,
  Monte Carlo, intrabar fills, portfolio tests, pattern scans across symbol lists (swing-trader request), **drawing objects as
  strategy inputs** (trendline break, Fib touch, pattern completion; the drawing registry already holds the geometry),
  multi-timeframe strategies **without look-ahead**.
- **Prerequisite:** the Studio simulator (TypeScript) and the engine's stats (Rust) currently differ. A verified product needs
  one source of truth: **move the simulator into the Rust engine** (fees, slippage, funding, sizing, fill models) and have the
  Studio call it. This also keeps "same input stays free".

### 7.4 Verified reports (what creators and buyers can trust)

**Gate:** "verified" is not sold until **every optimisation or sweep counts as a trial**, including local ones that the user
submits (the report asks for the number of trials, and unreported trials are flagged as unknown, never as zero). Without this
the label would be misleading (strategy-developer review).

Each report contains: script hash, version and parameters; engine build hash; data manifest hash with source, symbol,
timeframe, range and gap count; fee, slippage, funding and fill-model settings; sizing and capital; trade list and equity
curve; which simulator produced the stats; a **look-ahead check** (truncating the series must not change past signals); the
number of optimisation trials and a multiple-testing adjustment (e.g. deflated Sharpe), with the out-of-sample window fixed
before the run; a **server signature** and a **rerun link** that reproduces the numbers exactly. Reports are shareable by link
or image.

## 8. Unit economics (illustrative, to be replaced by real numbers)

- Openwick Signals: payment fees (~3 % + €0.25 → about €0.40 of €5), email and always-on evaluation cost little; **WhatsApp is the
  one channel with a real per-message cost**, hence the quota. Risks are deliverability, abuse and support load.
- Combination discount: 15 % off two subscriptions costs about €3 per month per bundled user; it should pay for itself through lower
  churn and a single checkout. Watch it in the first cohort.
- Marketplace: 15 % of net; our cost is review/moderation and Connect fees.
- Backtest: at launch the cost is **CPU + user-dataset storage only** (no data licence). Storage for private datasets is cheap
  (a few cents per GB-month); compute per credit decides the margin. **Measure real cost per credit with a prototype, then keep
  pack prices at a healthy multiple.** If a data licence is added later it is a separate, priced add-on.

## 9. Legal and compliance flags (talk to an Austrian/EU lawyer before launch)

- **Signals:** broadcast, non-personalised signals are not necessarily regulated advice, but EU rules on investment
  recommendations/crypto-asset services (MiFID II, MiCA, market-abuse and marketing rules) can apply depending on content and
  claims. Mandatory disclaimers, no performance guarantees, conflict disclosure (§5.3, §5.4).
- **Consumer law:** 14-day withdrawal right for digital services; the immediate-performance waiver needs explicit consent.
  Our 14-day refund policy is chosen to be safe.
- **VAT:** you are the seller of record unless you use a merchant of record; EU OSS registration and filing are yours. Stripe
  Tax calculates, it does not file.
- **Messaging channels:** email and messaging consent (ePrivacy/GDPR), opt-in and one-click unsubscribe per channel, WhatsApp
  Business and Telegram platform policies (no unsolicited messages), keep transactional signal mail separate from marketing.
- **Creators:** marketplace terms (IP ownership, takedown, no front-running, KYC via Stripe Connect), independent-contractor status.
- **Data licensing** (§7.2) and **GDPR** (account data minimal, delete-account endpoint, DPA with processors).
- **No trading, no custody, no brokerage** stays a product rule.

## 10. Phases and exit criteria

| Phase                        | Scope                                                                                                                                                                                        | Done when                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 0 Foundations                | Platform backend with OAuth (AUTH.md), entitlement service, Stripe (Billing, Connect, Tax) in test mode, simulator moved into the Rust engine, live-feed permission check for Signals (§7.2) | A test user can sign in, buy a plan and a listing, and entitlements show in the app                           |
| 1 In-app marketplace         | Unified catalogue, filters, detail pane, preview, checkout round-trip, installed sync, open vs protected items, creator onboarding and payouts                                               | A creator publishes, a buyer buys inside the app and runs it                                                  |
| 2 Signals + Openwick Signals | Feed runner on bar close, immutable log, trust rules, Signals panel, delivery by email, Telegram, webhook and push, delivery log, 24/7 server alerts, starter feeds                          | A feed accumulates a public live log; a subscriber gets an email/Telegram message within seconds of bar close |
| 2b WhatsApp                  | WhatsApp Business setup, templates, opt-in flow, quota and message packs                                                                                                                     | Templates approved, real cost per message measured, packs priced                                              |
| 3 Backtest (Pro)             | Cloud engine, private per-user datasets with manifests and hashes, credits and packs, verified reports, "Run in cloud" in the Studio, **no shipped data**                                    | A report reruns bit for bit; cost per credit measured and priced                                              |
| 3b Combination discount      | Both subscriptions on one account, automatic combined price, one portal                                                                                                                      | A user with both products sees one total and the discount                                                     |
| 5 Mobile apps                | Android and iOS clients (store review, push registration, web-only purchase, §5.6) and the `openwick-alertd` reference daemon                                                                | A phone gets a push within seconds of a bar close with the app closed                                         |
| 4b Data add-on (optional)    | Licensed history only with a written results-only agreement, priced as an add-on                                                                                                             | Written agreement in hand and priced above its cost                                                           |
| 4 Scale                      | Quant tier (API, portfolio tests), Signals Pass pool, analytics                                                                                                                              | Driven by real usage data                                                                                     |

**Order: Signals first, Backtest second.** Signals has the personas' clearest willingness to pay;
Backtest no longer waits for a data licence (it ships no data) but needs the Rust simulator, so it follows. A licensed Data add-on is a later optional phase. The marketplace (phase 1) goes first because
feeds are sold through it.

## 11. Validate before building

- Interview or survey 10–20 real traders (scalpers, swing traders, would-be creators): which of the two products (and the bundle) would they buy, price
  sensitivity (e.g. Van Westendorp), what they pay today.
- Fake-door test: an "Openwick Signals" page and an "Openwick Backtest" page with waitlists, testing the €10 bundle price too (the landing page already has a waitlist Worker) and a creator-interest form.
- Prototype data cost and compute cost per credit before fixing prices.
- Talk to the lawyer about signals and VAT before the first paid user.

## 12. Decisions needed from you

1. ~~Data licensing route~~ **Decided: no data shipped at launch** (§7.2). A licensed Data add-on stays optional for later.
2. **Plan shape:** two separate products (Signals €5; Backtest Free/Pro €7/Quant €19) with a 15 % combination discount (€10 and €20 bundles), and the free allowances: acceptable as the starting hypothesis?
3. **Signals Pass:** keep deferred (my recommendation), or do you want a flat "all feeds" plan early?
4. **Billing stack:** Stripe-only (my recommendation) or a merchant of record for platform subscriptions plus Stripe Connect.
5. **Creator fee:** 15 % of net, with the listed protections; fine, or a different level?
6. **Where the platform backend lives** and who builds it (AUTH.md open question). Phases 0–3 all depend on it.
7. **WhatsApp at launch or later?** My recommendation: launch with email, Telegram, webhook and push, and add WhatsApp as a separate €3 metered
   add-on after Meta's current pricing and template rules are confirmed.
8. **Live-record rule:** are you comfortable requiring 14 days and 20 trades of public live log before a feed may charge? It is the single
   strongest trust mechanism and the personas asked for it.
9. **Open-source boundary (§1.1):** are you comfortable keeping the hosted backend (private dataset store, signal runner, billing, marketplace)
   closed while all clients, the engine and the self-hostable `openwick-alertd` are open? This is the usual open-core line.
10. **Client licence and trademark:** permissive (MIT/Apache) or copyleft (AGPL) for the clients, plus a trademark policy for the
    Openwick name. Copyleft makes it harder for a competitor to resell a closed fork.
11. **Mobile purchases:** web-only subscriptions with the app as a "reader" (my recommendation) or in-app purchase with store commission.

**Decided 2026-12-05:** 9 open-core boundary as recommended (hosted backend closed, clients/engine/`openwick-alertd` open); 10 AGPL for
the clients plus a trademark policy; 11 web-only subscriptions with mobile as a "reader" app; WhatsApp later (Phase 2b, separate
add-on); creator fee 15 % of net at the start.
