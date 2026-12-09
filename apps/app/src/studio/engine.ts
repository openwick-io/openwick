/** The engine as the Studio uses it: compile and run whole projects. Worker (wasm) in the browser. */
import type { CompileResult, RunInput, RunResult } from '@openwick/engine';
import { isTauri } from '../data/tauri';
import { abortError, getRuntime } from '../scripts/runtime';
import { ENTRY } from '@openwick/studio';
import type { Files } from './project';

export interface StudioEngine {
  compile(files: Files): Promise<CompileResult>;
  run(files: Files, input: RunInput, signal?: AbortSignal): Promise<RunResult>;
  dispose?(): void;
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
}

type Reply = { id: number; result?: unknown; error?: string };

/** One lazily started module worker around the wasm engine (`studio.worker.ts`). */
export class WorkerStudioEngine implements StudioEngine {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./studio.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Reply>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.error === undefined) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    w.onerror = (ev) => {
      const err = new Error(ev.message || 'The script engine could not start');
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
      w.terminate();
      if (this.worker === w) this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private call<T>(msg: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise<T>((resolve, reject) => {
      const id = ++this.seq;
      const onAbort = () => {
        this.pending.delete(id);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(v as T);
        },
        reject: (e) => {
          signal?.removeEventListener('abort', onAbort);
          reject(e);
        },
      });
      try {
        this.ensure().postMessage({ id, ...msg });
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  compile(files: Files): Promise<CompileResult> {
    return this.call({ op: 'compile', files });
  }
  run(files: Files, input: RunInput, signal?: AbortSignal): Promise<RunResult> {
    return this.call({ op: 'run', files, input }, signal);
  }
  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.pending.forEach((p) => p.reject(abortError()));
    this.pending.clear();
  }
}

/**
 * Desktop: single-file strategies run through the app's native runtime (Rust, `run_script`); projects of several
 * files and compile checks use the wasm worker (the native command takes one source).
 */
class HybridStudioEngine extends WorkerStudioEngine {
  override run(files: Files, input: RunInput, signal?: AbortSignal): Promise<RunResult> {
    const names = Object.keys(files);
    if (names.length === 1 && names[0] === ENTRY)
      return getRuntime().run(files[ENTRY] as string, input, signal);
    return super.run(files, input, signal);
  }
}

let shared: StudioEngine | null = null;
export function getStudioEngine(): StudioEngine {
  return (shared ??= isTauri() ? new HybridStudioEngine() : new WorkerStudioEngine());
}
/** Test hook. */
export function setStudioEngine(e: StudioEngine | null) {
  shared = e;
}
