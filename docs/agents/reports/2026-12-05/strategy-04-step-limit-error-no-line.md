status: fixed
title: [script] Step-limit error does not show the line number, unlike parse and range errors
labels: trader-report, ux, persona:strategy-dev

**Persona / goal:** strategy-dev — a nested loop in my script runs too long; find the slow line
**What I did:**

1. Open `?demo=1&tf=1h`, Editor tab.
2. Enter this script and click "Update chart" (or "Add to chart"):

```
x = 0
for i in range(1000000):
    for j in range(1000000):
        x = x + 1
plot("x", close)
```

3. Read the error in the status bar.
   **Expected:** the error names the line that exceeded the budget (line 3 here), as parse errors do ("Line 2: ...") and as the range-limit error does ("Line 2: range: too many items ...").
   **Actual:** the status bar shows only "Script exceeded the step limit (too many loop iterations or function calls)". No line number. The UI stays responsive and the editor remains usable, which is good.
   **Evidence:** `img/s5-nested-loop.png` (1440x900, status bar at the bottom)
   **Severity:** annoying
   **TradingView does:** n/a
