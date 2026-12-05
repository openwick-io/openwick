/// <reference lib="webworker" />
// Runs the wasm engine for the Studio off the main thread: compile and run whole projects.
import { loadEngine, type Engine, type ProjectFiles, type RunInput } from '@openwick/engine';
import wasmUrl from '@openwick/engine/wasm/openwick_engine_bg.wasm?url';

let engine: Promise<Engine> | null = null;

type Msg =
  | { id: number; op: 'compile'; files: ProjectFiles }
  | { id: number; op: 'run'; files: ProjectFiles; input: RunInput };

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    engine ??= loadEngine(wasmUrl);
    const eng = await engine;
    const result =
      m.op === 'compile' ? eng.compileProject(m.files) : eng.runProject(m.files, m.input);
    self.postMessage({ id: m.id, result });
  } catch (err) {
    engine = null;
    self.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
};
