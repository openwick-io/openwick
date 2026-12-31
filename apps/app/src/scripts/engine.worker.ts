/// <reference lib="webworker" />
// Runs the wasm engine off the main thread. The wasm is only fetched when this worker is first started,
// i.e. when a script is first added to a chart.
import { loadEngine, type Engine, type RunInput } from '@openwick/engine';
import { isPacked, unpackFiles } from './files';
import wasmUrl from '@openwick/engine/wasm/openwick_engine_bg.wasm?url';

let engine: Promise<Engine> | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; source: string; input: RunInput }>) => {
  const { id, source, input } = e.data;
  try {
    engine ??= loadEngine(wasmUrl);
    const eng = await engine;
    const result = isPacked(source)
      ? eng.runProject(unpackFiles(source), input)
      : eng.run(source, input);
    self.postMessage({ id, result });
  } catch (err) {
    engine = null;
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
