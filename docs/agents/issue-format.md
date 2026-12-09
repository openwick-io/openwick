# Issue format (trader reports)

Title: `[<area>] <what is wrong, in one line>` — areas: `chart`, `drawing`, `timeframe`, `indicator`,
`script`, `backtest`, `watchlist`, `ui`, `perf`.

Labels: `trader-report` + one of `bug` · `ux` · `missing-feature` · `perf`. Add `persona:<name>`.

```md
**Persona / goal:** scalper — place a quick long/short on the 1m chart
**What I did:** numbered, exact steps (URL with query string, tools, clicks)
**Expected:** what a trader of TradingView would expect
**Actual:** what happened (include console errors if any)
**Evidence:** screenshot path / attached image, viewport size
**Severity:** blocker (can't do the job) · annoying · cosmetic
**TradingView does:** one line, only if relevant
```

Rules: search for duplicates first and comment on the existing issue instead. One problem per issue.
Don't file wishes that contradict [FEATURES.md](../FEATURES.md) "Not in scope".
