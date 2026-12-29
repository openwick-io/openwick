//! The tools that run in this process: script reference, script check, backtest, settings search and luck check.
//! Price history comes from the app, so every data source of the app works, including imported files.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use openwick_backtest::metrics::{self, Metrics, MetricsConfig};
use openwick_backtest::robustness::{
    grid_size, grid_sweep, split_index, McMethod, McSpec, Objective, OosSpec, ParamRange, Rng,
    SweepError,
};
use openwick_backtest::sim::{self, Execution, Fees, Intrabar, Settings, Sizing, SizingMode};
use openwick_script::simulate::{run_report, signals_from, sim_bars, ReportRequest};
use openwick_script::{
    compile_project, run_project, test_utils, Bar, Kind, Limits, Project, RunInput, RunResult,
    ScriptError,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::bridge::{self, Call};
use crate::tools::HISTORY;

pub const LANGUAGE: &str = include_str!("../../../openwick-engine/docs/LANGUAGE.md");

macro_rules! examples {
    ($($name:literal),* $(,)?) => {
        &[$(($name, include_str!(concat!("../../../openwick-engine/examples/", $name, ".star")))),*]
    };
}
const EXAMPLES: &[(&str, &str)] = examples!(
    "ema_cross",
    "rsi_reversion",
    "rsi2_pullback",
    "donchian_breakout",
    "bollinger_breakout",
    "keltner_reversion",
    "macd_momentum",
    "atr_trail",
    "triple_ema_swing",
    "squeeze_expansion",
    "supertrend_line",
    "vwap_bands",
    "stochastic",
    "macd_histogram",
);

const MAX_CELLS: usize = 2000;
/// The luck check repeats the whole search once per shuffled market.
const MAX_LUCK_CELLS: usize = 400;
/// Many clients give up after a minute.
const TIME_BUDGET: Duration = Duration::from_secs(40);
const MIN_LUCK_RUNS: usize = 20;
const HISTORY_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Args {
    source: Option<String>,
    script_id: Option<String>,
    symbol: Option<String>,
    timeframe: Option<String>,
    bars: Option<usize>,
    before: Option<i64>,
    params: Map<String, Value>,

    capital: Option<f64>,
    fee_pct: Option<f64>,
    slippage_pct: Option<f64>,
    funding_pct_per_8h: Option<f64>,
    allow_short: bool,
    leverage: Option<f64>,
    sizing: Option<Sizing>,
    stop_loss_pct: Option<f64>,
    take_profit_pct: Option<f64>,
    trailing_stop_pct: Option<f64>,
    time_stop_bars: Option<u32>,

    out_of_sample_pct: Option<f64>,
    monte_carlo: bool,
    trades: Option<usize>,
    trades_offset: usize,

    ranges: Vec<ParamRange>,
    objective: Option<Objective>,
    unseen_pct: Option<f64>,
    runs: Option<usize>,
    seed: Option<u64>,
}

impl Args {
    fn wanted(&self) -> usize {
        self.bars.unwrap_or(3000).clamp(100, 20_000)
    }

    fn settings(&self) -> Settings {
        Settings {
            initial_capital: self.capital.unwrap_or(10_000.0),
            sizing: self.sizing.unwrap_or(Sizing {
                mode: SizingMode::AllIn,
                value: 0.0,
            }),
            allow_short: self.allow_short,
            leverage: self.leverage.unwrap_or(1.0),
            fees: Fees {
                maker_pct: self.fee_pct.unwrap_or(0.1),
                taker_pct: self.fee_pct.unwrap_or(0.1),
            },
            slippage_pct: self.slippage_pct.unwrap_or(0.05),
            funding_pct_per_8h: self.funding_pct_per_8h,
            execution: Execution::NextOpen,
            intrabar: Intrabar::Pessimistic,
            stop_loss_pct: self.stop_loss_pct,
            take_profit_pct: self.take_profit_pct,
            trailing_stop_pct: self.trailing_stop_pct,
            time_stop_bars: self.time_stop_bars,
            ..Settings::default()
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct History {
    /// Full id, for example `binance:BTCUSDT`.
    symbol: String,
    timeframe: String,
    source: String,
    synthetic: bool,
    /// `[time, open, high, low, close, volume]`, closed bars only.
    rows: Vec<(i64, f64, f64, f64, f64, f64)>,
}

/// Everything one test needs.
struct Setup {
    project: Project,
    name: String,
    input: RunInput,
    history: Arc<History>,
    settings: Settings,
    /// Bars asked for.
    wanted: usize,
}

type HistoryKey = (Option<String>, Option<String>, usize, Option<i64>);

pub struct Lab {
    dir: PathBuf,
    history: Mutex<HashMap<HistoryKey, (Instant, Arc<History>)>>,
    /// Settings tried per market since the agent connected.
    tried: Mutex<HashMap<String, usize>>,
}

impl Lab {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            history: Mutex::default(),
            tried: Mutex::default(),
        }
    }

    pub fn run(&self, tool: &str, args: &Value, client: &str) -> Result<Value, String> {
        match tool {
            "script_reference" => reference(args.get("example").and_then(Value::as_str)),
            "check_script" => {
                let a: Args = parse(args)?;
                check(&self.script(&a, client)?.0)
            }
            "backtest" => self.backtest(&parse(args)?, client),
            "optimize_strategy" => self.optimize(&parse(args)?, client),
            "luck_check" => self.luck(&parse(args)?, client),
            _ => Err(format!("unknown tool: {tool}")),
        }
    }

    fn app(&self, tool: &str, args: Value, client: &str) -> Result<Value, String> {
        bridge::call(
            &self.dir,
            Call {
                tool: tool.into(),
                args,
                client: client.into(),
            },
        )
    }

    fn history(&self, a: &Args, client: &str) -> Result<Arc<History>, String> {
        let bars = a.wanted();
        let key = (a.symbol.clone(), a.timeframe.clone(), bars, a.before);
        // Without a market the focused chart decides, and that can change between two calls.
        let fixed = a.symbol.is_some() && a.timeframe.is_some();
        if fixed {
            if let Some((at, h)) = self.history.lock().unwrap().get(&key) {
                if at.elapsed() < HISTORY_TTL {
                    return Ok(h.clone());
                }
            }
        }
        let v = self.app(
            HISTORY,
            json!({ "symbol": a.symbol, "timeframe": a.timeframe, "bars": bars, "before": a.before }),
            client,
        )?;
        let h: History =
            serde_json::from_value(v).map_err(|e| format!("unexpected price data: {e}"))?;
        if h.rows.len() < 100 {
            return Err(format!(
                "Only {} closed bars are available for {} {}. A test needs at least 100.",
                h.rows.len(),
                h.symbol,
                h.timeframe
            ));
        }
        let h = Arc::new(h);
        if fixed {
            let mut cache = self.history.lock().unwrap();
            cache.retain(|_, (at, _)| at.elapsed() < HISTORY_TTL);
            if cache.len() >= 16 {
                cache.clear();
            }
            cache.insert(key, (Instant::now(), h.clone()));
        }
        Ok(h)
    }

    /// The code to test and its name.
    fn script(&self, a: &Args, client: &str) -> Result<(Project, String), String> {
        let read = |tool: &str, id: &str| self.app(tool, json!({ "id": id }), client);
        let name = |v: &Value| v["name"].as_str().unwrap_or_default().to_string();
        match (&a.source, &a.script_id) {
            (Some(s), None) => Ok((Project::single(s), "script".into())),
            (None, Some(id)) if id.starts_with("studio:") => {
                let v = read("studio_read", id)?;
                let files = v["files"].as_object().ok_or("unexpected project data")?;
                let files = files
                    .iter()
                    .map(|(path, body)| (path.as_str(), body.as_str().unwrap_or_default()));
                Ok((Project::from_files(files), name(&v)))
            }
            (None, Some(id)) => {
                let v = read("get_script", id)?;
                let source = v["source"].as_str().unwrap_or_default();
                Ok((Project::single(source), name(&v)))
            }
            _ => Err("Give either source or script_id.".into()),
        }
    }

    fn setup(&self, a: &Args, client: &str) -> Result<Setup, String> {
        let (project, name) = self.script(a, client)?;
        // Before the download: a typo should not cost the user a minute.
        compile_project(&project).map_err(|e| script_error(&project, &e))?;
        let declared = declared_params(&project);
        for wanted in a.params.keys().chain(a.ranges.iter().map(|r| &r.name)) {
            if !declared.iter().any(|(n, _)| n == wanted) {
                let names: Vec<_> = declared.iter().map(|(n, _)| n.as_str()).collect();
                return Err(format!(
                    "The script has no param(\"{wanted}\"). It has: {}.",
                    if names.is_empty() {
                        "none".into()
                    } else {
                        names.join(", ")
                    }
                ));
            }
        }
        let history = self.history(a, client)?;
        let bars: Vec<Bar> = history
            .rows
            .iter()
            .map(|&(t, o, h, l, c, v)| Bar { t, o, h, l, c, v })
            .collect();
        let symbol = history
            .symbol
            .rsplit(':')
            .next()
            .unwrap_or_default()
            .to_string();
        Ok(Setup {
            project,
            name,
            input: RunInput {
                bars: bars.into(),
                symbol,
                interval: history.timeframe.clone(),
                params: Value::Object(a.params.clone()),
                kind: Kind::Strategy,
            },
            history,
            settings: a.settings(),
            wanted: a.wanted(),
        })
    }

    fn count(&self, s: &Setup, n: usize) -> usize {
        let mut tried = self.tried.lock().unwrap();
        let t = tried
            .entry(format!("{} {}", s.history.symbol, s.history.timeframe))
            .or_default();
        *t += n;
        *t
    }

    fn backtest(&self, a: &Args, client: &str) -> Result<Value, String> {
        let s = self.setup(a, client)?;
        let report = run_report(
            &s.project,
            &s.input,
            &ReportRequest {
                settings: s.settings.clone(),
                sweep: None,
                monte_carlo: a.monte_carlo.then_some(McSpec {
                    runs: 1000,
                    seed: a.seed.unwrap_or(1),
                    method: McMethod::Bootstrap,
                }),
                oos: a.out_of_sample_pct.map(|split_pct| OosSpec { split_pct }),
                funding: None,
                metrics: None,
                max_sweep_cells: MAX_CELLS,
                dataset_hash: None,
                dataset_declared_source: s.history.source.clone(),
                engine_build: None,
                created_at: String::new(),
            },
            &Limits::default(),
        )
        .map_err(|e| s.error(&e))?;
        let total = report.trades.len();
        let trades: Vec<Value> = report
            .trades
            .iter()
            .rev()
            .skip(a.trades_offset)
            .take(a.trades.unwrap_or(10).min(200))
            .map(|t| {
                json!({
                    "side": t.side, "entry_time": t.entry_time, "entry_price": t.entry_price,
                    "exit_time": t.exit_time, "exit_price": t.exit_price, "exit_reason": t.exit_reason,
                    "pnl": r2(t.pnl), "pnl_pct": r2(t.pnl_pct), "fees": r2(t.fees), "bars": t.bars_held,
                    "note": t.note,
                })
            })
            .collect();
        let mut warnings: Vec<Value> = report.warnings.iter().map(|w| json!(w)).collect();
        warnings.extend(s.data_warnings());
        let mut out = s.head();
        out.insert("metrics".into(), brief(&report.metrics));
        if let (Some(o), Some(m)) = (&report.oos, &report.oos_metrics) {
            out.insert(
                "out_of_sample".into(),
                json!({ "from": date(o.split_time), "older_part": brief(&o.is_metrics), "newest_part": brief(m) }),
            );
        }
        if let Some(m) = &report.monte_carlo {
            out.insert(
                "monte_carlo".into(),
                json!({
                    "runs": m.runs, "chance_of_loss_pct": r2(m.prob_loss_pct),
                    "return_pct": { "bad_5pct": r2(m.p5_return_pct), "middle": r2(m.p50_return_pct), "good_5pct": r2(m.p95_return_pct) },
                    "max_drawdown_pct": { "middle": r2(m.p50_max_drawdown_pct), "bad_5pct": r2(m.p95_max_drawdown_pct) },
                }),
            );
        }
        out.insert("trades_total".into(), json!(total));
        out.insert("trades".into(), json!(trades));
        out.insert("warnings".into(), json!(warnings));
        out.insert(
            "settings_tried_on_this_market".into(),
            json!(self.count(&s, 1)),
        );
        Ok(Value::Object(out))
    }

    fn optimize(&self, a: &Args, client: &str) -> Result<Value, String> {
        let objective = a.objective.unwrap_or(Objective::NetReturn);
        let cells = grid(&a.ranges, MAX_CELLS)?;
        let s = self.setup(a, client)?;
        let bars = sim_bars(&s.input.bars);
        let split = split_index(bars.len(), a.unseen_pct.unwrap_or(30.0)).map_err(|e| e.0)?;
        let seen = &bars[..split];
        let deadline = Instant::now() + TIME_BUDGET;
        let results = parallel(cells.len(), deadline, |i| {
            s.cell(&s.input, seen, &a.ranges, &cells[i])
        });
        let done = results.iter().flatten().count();
        if done < cells.len() {
            return Err(format!(
                "Only {done} of {} settings finished in {} seconds. Use fewer bars or larger steps.",
                cells.len(),
                TIME_BUDGET.as_secs()
            ));
        }
        let mut found: HashMap<Vec<u64>, Metrics> = HashMap::new();
        for (cell, r) in cells.iter().zip(results) {
            found.insert(
                key(cell),
                r.expect("counted above").map_err(|e| s.error(&e))?,
            );
        }
        let sweep = grid_sweep(&a.ranges, objective, MAX_CELLS, &mut |v: &[f64]| {
            found.get(&key(v)).cloned().ok_or("missing cell")
        })
        .map_err(|e| match e {
            SweepError::Invalid(m) => m,
            SweepError::Run(m) => m.to_string(),
        })?;
        let named = |v: &[f64]| -> Value {
            a.ranges
                .iter()
                .zip(v)
                .map(|(r, x)| (r.name.clone(), number(*x)))
                .collect::<Map<_, _>>()
                .into()
        };
        let mut order: Vec<usize> = (0..sweep.cells.len()).collect();
        let score = |i: usize| sweep.cells[i].objective.unwrap_or(f64::NEG_INFINITY);
        order.sort_by(|&x, &y| score(y).total_cmp(&score(x)));
        let top: Vec<Value> = order
            .iter()
            .take(10)
            .map(|&i| {
                let c = &sweep.cells[i];
                json!({ "params": named(&c.values), "score": c.objective.map(r2), "neighbours": sweep.plateau[i].map(r2), "trades": c.trades })
            })
            .collect();
        let profitable = found.values().filter(|m| m.net_return_pct > 0.0).count();
        let mut returns: Vec<f64> = found.values().map(|m| m.net_return_pct).collect();
        returns.sort_by(f64::total_cmp);

        // The best setting on the part it has not seen. Indicators may use the older bars to warm up.
        let result = s.run(&s.input, &a.ranges, &sweep.best);
        if let Some(e) = &result.error {
            return Err(s.error(e));
        }
        let split_result = openwick_backtest::robustness::oos_split(
            &bars,
            &signals_from(&result),
            &s.settings,
            None,
            &OosSpec {
                split_pct: a.unseen_pct.unwrap_or(30.0),
            },
            &MetricsConfig::default(),
            objective,
        )
        .map_err(|e| e.0)?;
        let mut out = s.head();
        out.insert("objective".into(), json!(objective));
        out.insert("settings_tried".into(), json!(cells.len()));
        out.insert(
            "settings_tried_on_this_market".into(),
            json!(self.count(&s, cells.len())),
        );
        out.insert(
            "all_settings".into(),
            json!({ "profitable_pct": r2(100.0 * profitable as f64 / cells.len() as f64), "middle_net_return_pct": r2(returns[returns.len() / 2]) }),
        );
        out.insert("best".into(), named(&sweep.best));
        out.insert("best_on_older_part".into(), brief(&split_result.is_metrics));
        out.insert(
            "best_on_unseen_part".into(),
            json!({ "from": date(bars[split].t), "metrics": brief(&split_result.oos_metrics) }),
        );
        out.insert("top".into(), json!(top));
        out.insert(
            "note".into(),
            json!("The result on the unseen part is the honest one. A good setting has good neighbours (score of the settings around it). Each time you change the script or the ranges after looking at the unseen part, that part becomes less honest."),
        );
        out.insert("warnings".into(), json!(s.data_warnings()));
        Ok(Value::Object(out))
    }

    fn luck(&self, a: &Args, client: &str) -> Result<Value, String> {
        let objective = a.objective.unwrap_or(Objective::NetReturn);
        let cells = if a.ranges.is_empty() {
            vec![vec![]]
        } else {
            grid(&a.ranges, MAX_LUCK_CELLS)?
        };
        let s = self.setup(a, client)?;
        let started = Instant::now();
        let deadline = started + TIME_BUDGET;
        // The real market first: what is the best result the search finds there?
        let bars = sim_bars(&s.input.bars);
        let results = parallel(cells.len(), deadline, |i| {
            s.cell(&s.input, &bars, &a.ranges, &cells[i])
        });
        let mut real: Option<(f64, usize, Metrics)> = None;
        for (i, r) in results.into_iter().enumerate() {
            let m = r
                .ok_or("This takes too long. Use fewer bars or larger steps.")?
                .map_err(|e| s.error(&e))?;
            let Some(x) = objective.score(&m) else {
                continue;
            };
            if real.as_ref().is_none_or(|(best, _, _)| x > *best) {
                real = Some((x, i, m));
            }
        }
        let (real_score, best, real) = real
            .ok_or("The strategy makes no trades on this market, so there is nothing to check.")?;
        let runs = a.runs.unwrap_or(100).clamp(MIN_LUCK_RUNS, 500);
        let seed = a.seed.unwrap_or(1);
        // Every shuffled market gets the same search. `None`: out of time.
        let scores: Vec<f64> = parallel(runs, deadline, |r| {
            let shuffled = shuffle(&s.input.bars, seed.wrapping_add(r as u64));
            let bars = sim_bars(&shuffled);
            let input = RunInput {
                bars: shuffled.into(),
                ..s.input.clone()
            };
            let mut top = f64::NEG_INFINITY;
            for cell in &cells {
                if Instant::now() > deadline {
                    return None;
                }
                // A script that fails on a shuffled market found nothing there.
                if let Ok(m) = s.cell(&input, &bars, &a.ranges, cell) {
                    top = top.max(objective.score(&m).unwrap_or(f64::NEG_INFINITY));
                }
            }
            Some(top)
        })
        .into_iter()
        .flatten()
        .flatten()
        .collect();
        if scores.len() < MIN_LUCK_RUNS {
            return Err(format!(
                "Only {} shuffled markets finished in {} seconds, and {MIN_LUCK_RUNS} are needed. Use fewer bars or larger steps.",
                scores.len(),
                TIME_BUDGET.as_secs()
            ));
        }
        let mut out = s.head();
        out.extend(verdict(real_score, &real, scores));
        out.insert("objective".into(), json!(objective));
        out.insert("settings_searched".into(), json!(cells.len()));
        if !a.ranges.is_empty() {
            let best: Map<_, _> = a
                .ranges
                .iter()
                .zip(&cells[best])
                .map(|(r, x)| (r.name.clone(), number(*x)))
                .collect();
            out.insert("best".into(), Value::Object(best));
        }
        out.insert("real_market".into(), brief(&real));
        out.insert(
            "how_it_works".into(),
            json!("The same price moves in random order: same start, end and overall trend, but no patterns. The check covers only the settings given here, not other ideas tried before, and says nothing about the future."),
        );
        out.insert("warnings".into(), json!(s.data_warnings()));
        Ok(Value::Object(out))
    }
}

impl Setup {
    fn run(&self, input: &RunInput, ranges: &[ParamRange], cell: &[f64]) -> RunResult {
        let mut params = input.params.as_object().cloned().unwrap_or_default();
        for (r, v) in ranges.iter().zip(cell) {
            params.insert(r.name.clone(), number(*v));
        }
        run_project(
            &self.project,
            &RunInput {
                params: Value::Object(params),
                ..input.clone()
            },
        )
    }

    /// One setting over the first `bars.len()` bars of the input.
    fn cell(
        &self,
        input: &RunInput,
        bars: &[sim::Bar],
        ranges: &[ParamRange],
        cell: &[f64],
    ) -> Result<Metrics, ScriptError> {
        let result = self.run(input, ranges, cell);
        if let Some(e) = result.error {
            return Err(e);
        }
        let mut signals = signals_from(&result);
        signals.retain(|s| s.index < bars.len());
        let sim = sim::simulate(bars, &signals, &self.settings, None)
            .map_err(|e| ScriptError::new(e.0, None))?;
        Ok(metrics::compute(&sim, &MetricsConfig::default()))
    }

    fn head(&self) -> Map<String, Value> {
        let rows = &self.history.rows;
        let s = &self.settings;
        let mut out = Map::new();
        out.insert("script".into(), json!(self.name));
        out.insert(
            "data".into(),
            json!({
                "symbol": self.history.symbol, "timeframe": self.history.timeframe, "source": self.history.source,
                "bars": rows.len(), "from": date(rows[0].0), "to": date(rows[rows.len() - 1].0),
            }),
        );
        out.insert(
            "costs".into(),
            json!({
                "fee_pct_per_fill": s.fees.taker_pct, "slippage_pct_per_fill": s.slippage_pct,
                "funding_pct_per_8h": s.funding_pct_per_8h, "leverage": s.leverage, "shorts": s.allow_short,
            }),
        );
        out
    }

    fn data_warnings(&self) -> Vec<Value> {
        let mut out = vec![];
        if self.history.synthetic {
            out.push(json!({ "code": "demo_data", "message": "Openwick is in demo mode: these prices are invented, so the result means nothing." }));
        }
        let (got, wanted) = (self.history.rows.len(), self.wanted);
        if got < wanted {
            out.push(json!({ "code": "less_data", "message": format!("Only {got} of {wanted} bars are available from this source. For a longer test use another exchange (Kraken gives only the newest 720 bars) or a smaller timeframe.") }));
        }
        out
    }

    fn error(&self, e: &ScriptError) -> String {
        script_error(&self.project, e)
    }
}

fn parse(args: &Value) -> Result<Args, String> {
    serde_json::from_value(args.clone()).map_err(|e| format!("Invalid arguments: {e}"))
}

fn reference(example: Option<&str>) -> Result<Value, String> {
    let names = || EXAMPLES.iter().map(|e| e.0).collect::<Vec<_>>().join(", ");
    match example {
        None => Ok(Value::String(format!(
            "{LANGUAGE}\n\n## Examples\n\nCall script_reference with example set to one of: {}.\n",
            names()
        ))),
        Some("list") => Ok(Value::String(names())),
        Some(name) => EXAMPLES
            .iter()
            .find(|e| e.0 == name)
            .map(|e| Value::String(e.1.into()))
            .ok_or_else(|| format!("There is no example \"{name}\". Examples: {}.", names())),
    }
}

fn check(project: &Project) -> Result<Value, String> {
    if project.files.values().all(|s| s.trim().is_empty()) {
        return Err("The script is empty.".into());
    }
    let failed = |e: &ScriptError| {
        let text = e.line.and_then(|l| line_of(project, e, l));
        Ok(
            json!({ "ok": false, "error": e.message, "file": e.file, "line": e.line, "line_text": text }),
        )
    };
    if let Err(e) = compile_project(project) {
        return failed(&e);
    }
    let r = run_project(
        project,
        &RunInput {
            bars: test_utils::synthetic_bars(1000).into(),
            symbol: "TEST".into(),
            interval: "1h".into(),
            params: json!({}),
            kind: Kind::Strategy,
        },
    );
    if let Some(e) = &r.error {
        return failed(e);
    }
    let params: Map<String, Value> = declared_params(project).into_iter().collect();
    Ok(json!({
        "ok": true,
        "params": params,
        "signals": r.signals.len(),
        "plots": r.plots.iter().map(|p| &p.name).collect::<Vec<_>>(),
        "log": r.logs.iter().take(20).collect::<Vec<_>>(),
        "note": "Run once on 1000 bars of invented test data. Use backtest for real prices.",
    }))
}

/// Line `n` of the file an error is in.
fn line_of<'a>(project: &'a Project, e: &ScriptError, n: usize) -> Option<&'a str> {
    let file = e.file.as_deref().unwrap_or(ENTRY_FILE);
    project.files.get(file)?.lines().nth(n.wrapping_sub(1))
}

fn script_error(project: &Project, e: &ScriptError) -> String {
    match e.line {
        None => format!("Script error: {}", e.message),
        Some(l) => format!(
            "Script error in {}line {l}: {}\n{l} | {}",
            e.file
                .as_ref()
                .map(|f| format!("{f}, "))
                .unwrap_or_default(),
            e.message,
            line_of(project, e, l).unwrap_or_default()
        ),
    }
}

const ENTRY_FILE: &str = "main.star";

/// `param("name", default)` calls with a literal default, in order. The language has no list of them.
fn declared_params(project: &Project) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = vec![];
    // The entry file first: it has the settings that matter most.
    let main = project.files.get(ENTRY_FILE);
    let others = project.files.iter().filter(|(path, _)| *path != ENTRY_FILE);
    let sources = main.into_iter().chain(others.map(|(_, source)| source));
    for line in sources.flat_map(|s| s.lines()) {
        if line.trim_start().starts_with('#') {
            continue;
        }
        for (at, _) in line.match_indices("param") {
            if line[..at].ends_with(|c: char| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let Some(rest) = line[at + 5..].trim_start().strip_prefix('(') else {
                continue;
            };
            let rest = rest.trim_start();
            let Some(quote) = rest.chars().next().filter(|c| matches!(c, '"' | '\'')) else {
                continue;
            };
            let Some((name, rest)) = rest[1..].split_once(quote) else {
                continue;
            };
            if out.iter().any(|(n, _)| n == name) {
                continue;
            }
            let rest = rest.trim_start().trim_start_matches(',').trim_start();
            let default = rest.split([',', ')']).next().unwrap_or_default().trim();
            let value = match default {
                "True" => json!(true),
                "False" => json!(false),
                d => serde_json::from_str(d).unwrap_or_else(|_| json!(d.trim_matches(['"', '\'']))),
            };
            out.push((name.into(), value));
        }
    }
    out
}

/// All combinations, last range fastest (the order of `grid_sweep`).
fn grid(ranges: &[ParamRange], max: usize) -> Result<Vec<Vec<f64>>, String> {
    let n = grid_size(ranges)?;
    if n == 0 {
        return Err("Give at least one range.".into());
    }
    if n > max {
        return Err(format!("These ranges make {n} combinations, the limit is {max}. Use larger steps or fewer settings."));
    }
    let mut cells = vec![vec![]];
    for r in ranges {
        let values = r.values()?;
        cells = cells
            .iter()
            .flat_map(|c: &Vec<f64>| {
                values
                    .iter()
                    .map(|v| c.iter().copied().chain([*v]).collect())
            })
            .collect();
    }
    Ok(cells)
}

fn key(cell: &[f64]) -> Vec<u64> {
    cell.iter().map(|x| x.to_bits()).collect()
}

/// Whole numbers as integers, so `param("length", 14)` accepts them.
fn number(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 2_147_483_647.0 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

/// Runs `f(0..n)` on all processor cores but one. Items not started before the deadline stay `None`.
fn parallel<T: Send>(n: usize, deadline: Instant, f: impl Fn(usize) -> T + Sync) -> Vec<Option<T>> {
    let threads = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .saturating_sub(1)
        .clamp(1, n.max(1));
    let next = AtomicUsize::new(0);
    let late = AtomicBool::new(false);
    let mut out: Vec<Option<T>> = (0..n).map(|_| None).collect();
    let parts: Vec<Vec<(usize, T)>> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let mut mine = vec![];
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        if i >= n || late.load(Ordering::Relaxed) {
                            return mine;
                        }
                        if Instant::now() > deadline {
                            late.store(true, Ordering::Relaxed);
                            return mine;
                        }
                        mine.push((i, f(i)));
                    }
                })
            })
            .collect();
        workers.into_iter().filter_map(|w| w.join().ok()).collect()
    });
    for (i, v) in parts.into_iter().flatten() {
        out[i] = Some(v);
    }
    out
}

/// The same bars in random order: each keeps its shape and its gap to the bar before. Start and end price stay the same.
fn shuffle(bars: &[Bar], seed: u64) -> Vec<Bar> {
    let mut moves: Vec<[f64; 5]> = bars
        .windows(2)
        .map(|w| {
            let base = w[0].c;
            [
                w[1].o / base,
                w[1].h / base,
                w[1].l / base,
                w[1].c / base,
                w[1].v,
            ]
        })
        .collect();
    Rng::new(seed).shuffle(&mut moves);
    let mut out = Vec::with_capacity(bars.len());
    out.push(bars[0]);
    let mut close = bars[0].c;
    for (b, [o, h, l, c, v]) in bars[1..].iter().zip(moves) {
        out.push(Bar {
            t: b.t,
            o: close * o,
            h: close * h,
            l: close * l,
            c: close * c,
            v,
        });
        close *= c;
    }
    out
}

fn verdict(real_score: f64, real: &Metrics, mut scores: Vec<f64>) -> Map<String, Value> {
    let n = scores.len();
    let as_good = scores.iter().filter(|x| **x >= real_score).count();
    // Permutation test: the real market counts as one of the orders.
    let p = (as_good + 1) as f64 / (n + 1) as f64;
    scores.sort_by(f64::total_cmp);
    let at = |q: f64| {
        let x = scores[((n - 1) as f64 * q).round() as usize];
        x.is_finite().then(|| r2(x))
    };
    let (verdict, text) = if real.net_return_pct <= 0.0 {
        ("loses_money", "The strategy loses money on the real market after costs, so there is no result to defend.")
    } else if real.trades < 20 {
        ("too_few_trades", "Fewer than 20 trades: too few to tell skill from luck. Test on more bars or a smaller timeframe.")
    } else if p <= 0.05 {
        ("unlikely_luck", "Shuffled markets rarely do as well, so the strategy probably uses a real pattern in this data. That is no promise that the pattern lasts.")
    } else if p <= 0.2 {
        (
            "unclear",
            "Shuffled markets do as well fairly often. This is weak evidence at best.",
        )
    } else {
        ("probably_luck", "The strategy does about as well on markets without any pattern. The result is probably luck.")
    };
    let Value::Object(out) = json!({
        "verdict": verdict,
        "meaning": text,
        "shuffled_markets": n,
        "as_good_or_better": as_good,
        "as_good_or_better_pct": r2(100.0 * as_good as f64 / n as f64),
        "p_value": (p * 1000.0).round() / 1000.0,
        "score": { "real_market": real_score.is_finite().then(|| r2(real_score)), "shuffled_middle": at(0.5), "shuffled_best_5pct": at(0.95) },
    }) else {
        unreachable!()
    };
    out
}

fn brief(m: &Metrics) -> Value {
    json!({
        "net_return_pct": r2(m.net_return_pct), "buy_and_hold_pct": r2(m.buy_hold_return_pct), "before_costs_pct": r2(m.gross_return_pct),
        "max_drawdown_pct": r2(m.max_drawdown_pct), "sharpe": m.sharpe.map(r2), "sortino": m.sortino.map(r2),
        "profit_factor": m.profit_factor, "win_rate_pct": m.win_rate_pct.map(r2), "trades": m.trades,
        "avg_win_pct": r2(m.avg_win_pct), "avg_loss_pct": r2(m.avg_loss_pct), "time_in_market_pct": r2(m.exposure_pct),
        "fees_paid": r2(m.fees_paid), "slippage_paid": r2(m.slippage_paid), "funding_paid": r2(m.funding_paid),
        "days": r2(m.days),
    })
}

fn r2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// `2026-07-28` (UTC).
fn date(ms: i64) -> String {
    let (y, m) = metrics::year_month(ms);
    let mut day = 1;
    // Days since the first of the month, by walking back: at most 30 steps and no calendar code here.
    while day < 31 && metrics::year_month(ms - day * 86_400_000) == (y, m) {
        day += 1;
    }
    format!("{y:04}-{m:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::Listener;
    use std::path::Path;

    const CROSS: &str = r#"
fast = ema(close, param("fast", 12))
slow = ema(close, param("slow", 26))
up = crossover(fast, slow)
dn = crossunder(fast, slow)
for i in range(len(close)):
    if up[i]:
        signal(i, "buy")
    if dn[i]:
        signal(i, "sell")
plot("Fast", fast)
"#;

    /// A market that swings up and down in long waves: easy money for a trend strategy.
    fn waves(n: usize) -> Vec<Value> {
        let price = |i: usize| 100.0 * (1.0 + 0.3 * (i as f64 / 40.0).sin());
        (0..n)
            .map(|i| {
                let (o, c) = (price(i), price(i + 1));
                json!([
                    1_700_000_000_000i64 + i as i64 * 3_600_000,
                    o,
                    o.max(c) * 1.001,
                    o.min(c) * 0.999,
                    c,
                    10.0
                ])
            })
            .collect()
    }

    /// Without any pattern.
    fn random(n: usize) -> Vec<Value> {
        let mut rng = Rng::new(7);
        let mut p = 100.0;
        (0..n)
            .map(|i| {
                let o = p;
                p *= 1.0 + (rng.below(2001) as f64 - 1000.0) / 100_000.0;
                json!([
                    1_700_000_000_000i64 + i as i64 * 3_600_000,
                    o,
                    o.max(p) * 1.001,
                    o.min(p) * 0.999,
                    p,
                    10.0
                ])
            })
            .collect()
    }

    fn lab(name: &str, rows: Vec<Value>) -> (Lab, Listener) {
        let dir = std::env::temp_dir().join(format!("openwick-lab-{}-{name}", std::process::id()));
        let app = Listener::start(
            Path::new(&dir),
            Arc::new(move |c: Call| match c.tool.as_str() {
                HISTORY => Ok(json!({ "symbol": "binance:BTCUSDT", "timeframe": "1h", "source": "test", "synthetic": false, "rows": rows })),
                "studio_read" => Ok(json!({ "name": "Studio project", "files": {
                    "main.star": "load(\"lib/a.star\", \"cross\")\ncross(ema(close, param(\"fast\", 9)), ema(close, param(\"slow\", 21)))",
                    "lib/a.star": if c.args["id"] == "studio:bad" { "x = 1\ny = nope" } else {
                        "def cross(a, b):\n    for i in range(len(a)):\n        if crossover(a, b, i):\n            signal(i, \"buy\")\n        elif crossunder(a, b, i):\n            signal(i, \"close\")\n"
                    } } })),
                "get_script" => Ok(json!({ "name": "Mine", "source": CROSS })),
                _ => Err("unexpected".into()),
            }),
        )
        .unwrap();
        (Lab::new(dir), app)
    }

    fn ranges() -> Value {
        json!([{ "name": "fast", "from": 4, "to": 12, "step": 4 }, { "name": "slow", "from": 20, "to": 30, "step": 10 }])
    }

    #[test]
    fn check_reports_line_and_settings() {
        let ok = check(&Project::single(CROSS)).unwrap();
        assert_eq!(ok["ok"], true, "{ok}");
        assert_eq!(ok["params"], json!({ "fast": 12, "slow": 26 }));
        assert_eq!(ok["plots"], json!(["Fast"]));
        let bad = check(&Project::single("x = 1\ny = nope(x)\n")).unwrap();
        assert_eq!((&bad["ok"], &bad["line"]), (&json!(false), &json!(2)));
        assert_eq!(bad["line_text"], "y = nope(x)");
    }

    #[test]
    fn examples_all_run() {
        for (name, source) in EXAMPLES {
            assert_eq!(
                check(&Project::single(*source)).unwrap()["ok"],
                true,
                "{name}"
            );
        }
        assert!(reference(None)
            .unwrap()
            .as_str()
            .unwrap()
            .contains("ema_cross"));
        assert!(reference(Some("nope")).is_err());
    }

    #[test]
    fn backtest_counts_costs_and_tries() {
        let (lab, _app) = lab("backtest", waves(1500));
        let run = |args: Value| lab.run("backtest", &args, "t");
        let free = run(json!({ "source": CROSS, "fee_pct": 0, "slippage_pct": 0 })).unwrap();
        let paid = run(json!({ "script_id": "my:1", "out_of_sample_pct": 30, "monte_carlo": true, "trades": 2 })).unwrap();
        let net = |v: &Value| v["metrics"]["net_return_pct"].as_f64().unwrap();
        assert!(net(&free) > net(&paid) && net(&paid) > 0.0);
        assert_eq!(paid["script"], "Mine");
        assert_eq!(paid["costs"]["fee_pct_per_fill"], 0.1);
        assert_eq!(paid["trades"].as_array().unwrap().len(), 2);
        assert!(
            paid["out_of_sample"]["newest_part"]["trades"]
                .as_u64()
                .unwrap()
                > 0
        );
        assert!(paid["monte_carlo"]["runs"].as_u64().unwrap() > 0);
        assert_eq!(paid["settings_tried_on_this_market"], 2);
        assert_eq!(paid["data"]["from"], "2023-11-14");
    }

    #[test]
    fn mistakes_are_explained() {
        let (lab, _app) = lab("mistakes", waves(300));
        let err = |tool: &str, args: Value| lab.run(tool, &args, "t").unwrap_err();
        assert!(err("backtest", json!({})).contains("either source or script_id"));
        assert!(err(
            "backtest",
            json!({ "source": CROSS, "params": { "fst": 1 } })
        )
        .contains("It has: fast, slow"));
        assert!(err("backtest", json!({ "source": CROSS, "stoploss": 1 })).contains("stoploss"));
        assert!(err("backtest", json!({ "source": "a = 1\nb = c" })).contains("line 2"));
        let huge = json!([{ "name": "fast", "from": 1, "to": 5000, "step": 1 }]);
        assert!(err(
            "optimize_strategy",
            json!({ "source": CROSS, "ranges": huge })
        )
        .contains("limit is 2000"));
    }

    #[test]
    fn optimize_keeps_a_part_unseen() {
        let (lab, _app) = lab("optimize", waves(1500));
        let r = lab
            .run(
                "optimize_strategy",
                &json!({ "source": CROSS, "ranges": ranges() }),
                "t",
            )
            .unwrap();
        assert_eq!(r["settings_tried"], 6);
        assert_eq!(r["top"].as_array().unwrap().len(), 6);
        assert_eq!(r["top"][0]["params"], r["best"]);
        // The older part must not know the newer one: 70 % of the bars.
        let days = r["best_on_older_part"]["days"].as_f64().unwrap();
        assert!((days - 1500.0 * 0.7 / 24.0).abs() < 1.0, "{days}");
        assert!(
            r["best_on_unseen_part"]["metrics"]["trades"]
                .as_u64()
                .unwrap()
                > 0
        );
    }

    #[test]
    fn luck_check_tells_a_pattern_from_noise() {
        let args = json!({ "source": CROSS, "ranges": ranges(), "runs": 60, "fee_pct": 0, "slippage_pct": 0 });
        let (a, _app) = lab("luck-real", waves(6000));
        let real = a.run("luck_check", &args, "t").unwrap();
        assert_eq!(real["verdict"], "unlikely_luck", "{real}");
        assert_eq!(real["settings_searched"], 6);
        assert_eq!(
            a.run("luck_check", &args, "t").unwrap()["p_value"],
            real["p_value"],
            "same seed"
        );
        let (b, _app) = lab("luck-noise", random(6000));
        let noise = b.run("luck_check", &args, "t").unwrap();
        assert_ne!(noise["verdict"], "unlikely_luck", "{noise}");
    }

    #[test]
    fn studio_projects_with_several_files() {
        let (lab, _app) = lab("studio", waves(600));
        let args = json!({ "script_id": "studio:1", "params": { "fast": 5 }, "trades": 0 });
        let r = lab.run("backtest", &args, "t").unwrap();
        assert_eq!(r["script"], "Studio project");
        assert!(r["metrics"]["trades"].as_u64().unwrap() > 0);
        let ok = lab.run("check_script", &json!({ "script_id": "studio:1" }), "t");
        assert_eq!(ok.unwrap()["params"], json!({ "fast": 9, "slow": 21 }));
        // Errors name the file and show its line.
        let bad = json!({ "script_id": "studio:bad" });
        let r = lab.run("check_script", &bad, "t").unwrap();
        assert_eq!(
            (&r["file"], &r["line"], &r["line_text"]),
            (&json!("lib/a.star"), &json!(2), &json!("y = nope"))
        );
        let e = lab.run("backtest", &bad, "t").unwrap_err();
        assert!(e.contains("lib/a.star, line 2"), "{e}");
    }

    /// How often the check calls pure noise a pattern: about 5 % is right. Slow, so only on request:
    /// `cargo test -p openwick-mcp --release -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn false_alarms_on_noise() {
        for wild in [false, true] {
            let mut alarms = 0;
            const MARKETS: u64 = 60;
            for seed in 0..MARKETS {
                let mut rng = Rng::new(1000 + seed);
                let (mut p, mut calm) = (100.0, 1.0f64);
                let rows = (0..2000)
                    .map(|i| {
                        // Calm and wild phases that last for days, like in real markets.
                        if wild && rng.below(100) == 0 {
                            calm = [0.4, 1.0, 3.0][rng.below(3) as usize];
                        }
                        let o = p;
                        p *= 1.0 + calm * (rng.below(2001) as f64 - 1000.0) / 100_000.0;
                        json!([
                            1_700_000_000_000i64 + i * 3_600_000,
                            o,
                            o.max(p) * 1.001,
                            o.min(p) * 0.999,
                            p,
                            10.0
                        ])
                    })
                    .collect();
                let (lab, _app) = lab(&format!("noise-{wild}-{seed}"), rows);
                let r = lab
                    .run("luck_check", &json!({ "source": CROSS, "ranges": ranges(), "runs": 99, "fee_pct": 0, "slippage_pct": 0 }), "t")
                    .unwrap();
                alarms += u32::from(r["p_value"].as_f64().unwrap() <= 0.05);
            }
            println!("calm and wild phases: {wild}, false alarms: {alarms} of {MARKETS}");
            assert!(alarms <= 9);
        }
    }

    #[test]
    fn shuffling_keeps_the_trend_and_the_bars_valid() {
        let bars = test_utils::synthetic_bars(500);
        let mixed = shuffle(&bars, 1);
        assert_eq!(mixed.len(), bars.len());
        assert!((mixed[499].c / bars[499].c - 1.0).abs() < 1e-9);
        assert!(mixed
            .iter()
            .zip(&bars)
            .all(|(m, b)| m.t == b.t && m.h >= m.o.max(m.c) - 1e-9 && m.l <= m.o.min(m.c) + 1e-9));
        assert!(mixed.iter().zip(&bars).filter(|(m, b)| m.c != b.c).count() > 400);
    }

    #[test]
    fn dates() {
        assert_eq!(date(1_785_196_800_000), "2026-07-28");
        assert_eq!(date(1_767_225_600_000), "2026-01-01");
        assert_eq!(date(1_767_225_599_999), "2025-12-31");
    }
}
