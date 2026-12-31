import type { Candle } from '@openwick/chart';
import type { RunInput, RunResult } from '@openwick/engine';
import { isTauri } from '../data/tauri';
import { isPacked } from './files';
import type { ParamValue, ScriptKind } from './types';

export type { RunInput, RunResult };

/** Most recent bars fed to a script (keeps runs fast on huge histories). */
export const MAX_BARS = 5000;

/**
 * Where scripts execute. Web: a module Web Worker around the wasm engine. Desktop: the native Rust engine
 * through a Tauri command. Tests: a mock. Nothing here loads the engine until `run` is first called.
 */
export interface ScriptRuntime {
  readonly kind: 'worker' | 'native' | 'mock';
  run(source: string, input: RunInput, signal?: AbortSignal): Promise<RunResult>;
  dispose?(): void;
}

export function abortError(): Error {
  const e = new Error('Run cancelled');
  e.name = 'AbortError';
  return e;
}

export function buildRunInput(
  candles: readonly Candle[],
  opts: { symbol: string; interval: string; kind: ScriptKind; params: Record<string, ParamValue> },
): RunInput {
  const from = Math.max(0, candles.length - MAX_BARS);
  const bars: RunInput['bars'] = [];
  for (let i = from; i < candles.length; i++) {
    const c = candles[i] as Candle;
    bars.push({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume });
  }
  return {
    bars,
    symbol: opts.symbol,
    interval: opts.interval,
    kind: opts.kind,
    params: opts.params,
  };
}

interface Pending {
  resolve(r: RunResult): void;
  reject(e: Error): void;
}

/** Web implementation: one lazily created module worker, runs queue inside it. */
export class WorkerRuntime implements ScriptRuntime {
  readonly kind = 'worker' as const;
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; result?: RunResult; error?: string }>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.result) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error ?? 'Script engine failed'));
    };
    w.onerror = (ev) => {
      // The worker (or the wasm download) failed: fail everything in flight and allow a fresh start.
      const err = new Error(ev.message || 'The script engine could not start');
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
      w.terminate();
      if (this.worker === w) this.worker = null;
    };
    this.worker = w;
    return w;
  }

  run(source: string, input: RunInput, signal?: AbortSignal): Promise<RunResult> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise<RunResult>((resolve, reject) => {
      const id = ++this.seq;
      const onAbort = () => {
        this.pending.delete(id);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (r) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(r);
        },
        reject: (e) => {
          signal?.removeEventListener('abort', onAbort);
          reject(e);
        },
      });
      try {
        this.ensure().postMessage({ id, source, input });
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.pending.forEach((p) => p.reject(abortError()));
    this.pending.clear();
  }
}

/** Desktop implementation: the Rust `run_script` command (openwick-script, native speed). */
export class NativeRuntime implements ScriptRuntime {
  readonly kind = 'native' as const;
  /** The native command takes one source: scripts of several files run in the worker, like in the Studio. */
  private several: WorkerRuntime | null = null;
  async run(source: string, input: RunInput, signal?: AbortSignal): Promise<RunResult> {
    if (signal?.aborted) throw abortError();
    if (isPacked(source)) return (this.several ??= new WorkerRuntime()).run(source, input, signal);
    const { invoke } = await import('@tauri-apps/api/core');
    const result = await invoke<RunResult>('run_script', { source, input });
    if (signal?.aborted) throw abortError();
    return result;
  }
}

/** Test double: records calls and answers with a canned (or computed) result. */
export class MockRuntime implements ScriptRuntime {
  readonly kind = 'mock' as const;
  calls: { source: string; input: RunInput }[] = [];
  constructor(
    private readonly handler: (
      source: string,
      input: RunInput,
    ) => RunResult | Promise<RunResult> = (_s, input) => emptyResult(input.bars.length),
  ) {}
  async run(source: string, input: RunInput, signal?: AbortSignal): Promise<RunResult> {
    if (signal?.aborted) throw abortError();
    this.calls.push({ source, input });
    const r = await this.handler(source, input);
    if (signal?.aborted) throw abortError();
    return r;
  }
}

export function emptyResult(bars = 0): RunResult {
  return { bars, duration_ms: 0, logs: [], signals: [], plots: [], hlines: [] };
}

let shared: ScriptRuntime | null = null;
export function getRuntime(): ScriptRuntime {
  return (shared ??= isTauri() ? new NativeRuntime() : new WorkerRuntime());
}
/** Test hook. */
export function setRuntime(r: ScriptRuntime | null) {
  shared = r;
}
