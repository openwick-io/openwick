status: fixed
title: [ui] "Strategy" tab accessible name reads "Strategy1" because the count badge is inside the button
labels: trader-report, bug, persona:strategy-dev

**Persona / goal:** strategy-dev — switch to the Strategy tab with a screen reader or a test
**What I did:**

1. Open the app with `?demo=1&tf=1h`, add the "EMA Cross" strategy from the library.
2. Look at the bottom tab bar, then query `getByRole('button', { name: 'Strategy', exact: true })`.
   **Expected:** the tab is announced as "Strategy" (the count, if shown, as a separate description or outside the name). Exact-name lookup finds it.
   **Actual:** the tab's accessible name is "Strategy1" (`page.getByRole('button').allTextContents()` returns `"Strategy1"`). The visible badge "1" is part of the name, so an exact-name query times out. Screen readers read "Strategy 1" without a clear meaning.
   **Evidence:** `img/s3-00-editor.png` shows the badge; the button name was captured in the run log.
   **Severity:** cosmetic (screen reader and test selectors only)
   **TradingView does:** n/a
