status: fixed
title: [ui] Community library dialog has no data-testid, drivable only by text and roles
labels: trader-report, bug, persona:strategy-dev

**Persona / goal:** strategy-dev — find and add a strategy from the library (press `/`)
**What I did:**

1. Open `http://localhost:4180/?demo=1&symbol=BTCUSDT&tf=1h`.
2. Press `/` to open "Indicators & Strategies".
3. Click the kind button "Strategies", then the result "EMA Cross", then "Add to chart".
   **Expected:** every control a test or agent needs has a stable `data-testid` (CONTRIBUTING.md: "New UI needs data-testids / ARIA"; list in docs/agents/harness.md).
   **Actual:** the dialog, kind filter, category chips, result list and detail buttons have no `data-testid` (`grep data-testid` over `apps/app/src/components/Library.tsx` returns nothing). The flow works only through accessible names: `getByRole('option', { name: /EMA Cross/ })`, `getByRole('button', { name: 'Strategies', exact: true })`. The "Add to chart" name is shared by the row button and the detail button, so selectors need `.first()`. Flow itself worked; no console errors.
   **Evidence:** `img/s1-02-detail.png` (viewport 1440x900)
   **Severity:** annoying
   **TradingView does:** n/a (testing concern, not a trader-facing feature)
