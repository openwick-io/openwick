status: fixed
title: [ui] Bottom panel tabs (Signals log, Strategy, Editor) and script editor controls have no data-testid
labels: trader-report, bug, persona:strategy-dev

**Persona / goal:** strategy-dev — write a script in the Editor tab, run it, read the Strategy tab
**What I did:**

1. Open `/?demo=1&symbol=BTCUSDT&tf=1h`.
2. Click the "Editor" tab, fill the "Script source" textarea, click "Add to chart" (becomes "Update chart" after the first run).
3. Click the "Strategy" tab.
   **Expected:** stable test ids for the tabs, the Save/New/Run buttons, the Kind select and the source editor (contributing rule; harness.md lists the ids that exist).
   **Actual:** `apps/app/src/components/BottomPanel.tsx` (`tabBtn`) and `EditorPanel.tsx` have no `data-testid`. Agents must rely on text and labels. The run button changes its name from "Add to chart" to "Update chart" after the first run, so selectors must accept both. The tab's accessible name is "Strategy1" (see the separate count-badge issue).
   **Evidence:** `img/s3-00-editor.png` (1440x900)
   **Severity:** annoying
   **TradingView does:** n/a
