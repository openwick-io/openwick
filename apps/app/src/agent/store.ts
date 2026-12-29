import { useSyncExternalStore } from 'react';
import { isDesktopApp } from '../alerts/background';
import { readJson, writeJson } from '../lib/storage';

/**
 * AI agents (desktop app only): programs such as Claude Code use the app through `openwick mcp`. The Rust side is
 * `src-tauri/src/agent.rs` and `crates/mcp`; it passes every call to this store, which runs it on the open workspace.
 * Off until the user switches it on. The setting lives here and is sent to the Rust side on every start.
 */
export const AGENT_KEY = 'openwick.agent.v1';
const CALL_EVENT = 'openwick://agent-call';
/** A change that the Rust side did not let through in "look only". */
const REFUSED_EVENT = 'openwick://agent-refused';
const MAX_LOG = 100;
const MAX_CREATED = 200;

/** `read`: agents can look. `control`: they can also change the chart, scripts and alerts. */
export type AgentMode = 'off' | 'read' | 'control';

export interface AgentCall {
  id: number;
  tool: string;
  args: unknown;
  client: string;
}

export interface AgentLogEntry {
  id: number;
  time: number;
  client: string;
  /** Tool title in plain words. */
  title: string;
  /** The tool changes something. */
  change: boolean;
  /** Undefined while it runs, null when it worked. */
  error: string | null | undefined;
}

export interface AgentState {
  mode: AgentMode;
  /** The program agents start. */
  command: string | null;
  error: string | null;
  /** Newest first. Kept in memory only. */
  log: AgentLogEntry[];
}

/** What the store needs from the desktop shell. */
export interface AgentShell {
  setMode(mode: AgentMode): Promise<void>;
  command(): Promise<string>;
  onCall(cb: (call: AgentCall) => void): Promise<unknown>;
  onRefused(cb: (call: { tool: string; client: string }) => void): Promise<unknown>;
  reply(id: number, result: unknown, error: string | null): Promise<void>;
}

/** Runs one tool. Set by the app while the workspace is open. */
export type AgentRunner = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

export interface ToolInfo {
  title: string;
  readOnly: boolean;
}

const tauriShell: AgentShell = {
  async setMode(mode) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('agent_set', { mode });
  },
  async command() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('agent_command');
  },
  async onCall(cb) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<AgentCall>(CALL_EVENT, (e) => cb(e.payload));
  },
  async onRefused(cb) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<{ tool: string; client: string }>(REFUSED_EVENT, (e) => cb(e.payload));
  },
  async reply(id, result, error) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('agent_reply', { id, result: result ?? null, error });
  },
};

const isMode = (v: unknown): v is AgentMode => v === 'off' || v === 'read' || v === 'control';

export class AgentStore {
  private state: AgentState = { mode: 'off', command: null, error: null, log: [] };
  private readonly subs = new Set<() => void>();
  private runner: AgentRunner | null = null;
  private tools: Record<string, ToolInfo> = {};
  private created: string[] = [];
  private listening: Promise<unknown> | null = null;
  /** Only the newest switch request may change the state. */
  private request = 0;
  /** Changes run one after the other: each one starts from the result of the one before. */
  private queue: Promise<unknown> = Promise.resolve();
  private entries = 0;
  private readonly known = new Set<string>();
  /** A program called for the first time since the start of the app. */
  onConnect: ((client: string) => void) | null = null;

  constructor(private readonly shell: AgentShell | null) {
    if (!shell) return;
    const saved = readJson<{ mode?: unknown; created?: unknown }>(AGENT_KEY);
    if (Array.isArray(saved?.created))
      this.created = saved.created.filter((x): x is string => typeof x === 'string');
    void shell.command().then(
      (command) => this.patch({ command }),
      () => undefined,
    );
    if (isMode(saved?.mode) && saved.mode !== 'off') void this.setMode(saved.mode);
  }

  get supported(): boolean {
    return this.shell !== null;
  }

  get = (): AgentState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  };

  attach(runner: AgentRunner, tools: Record<string, ToolInfo>): () => void {
    this.runner = runner;
    this.tools = tools;
    return () => {
      if (this.runner === runner) this.runner = null;
    };
  }

  async setMode(mode: AgentMode): Promise<void> {
    if (!this.shell) return;
    const id = ++this.request;
    this.patch({ mode, error: null });
    try {
      // Before the port opens, so no call is lost.
      if (mode !== 'off')
        await (this.listening ??= Promise.all([
          this.shell.onCall((c) => void this.call(c)),
          this.shell.onRefused((c) => void this.log(c, 'not allowed')),
        ]));
      if (id !== this.request) return;
      await this.shell.setMode(mode);
      if (id === this.request) this.save();
    } catch (e) {
      if (id !== this.request) return;
      this.patch({ mode: 'off', error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Scripts an agent made: only those may be overwritten by an agent. */
  isCreated(scriptId: string): boolean {
    return this.created.includes(scriptId);
  }

  markCreated(scriptId: string): void {
    if (this.isCreated(scriptId)) return;
    this.created = [...this.created, scriptId].slice(-MAX_CREATED);
    this.save();
  }

  private async call(c: AgentCall): Promise<void> {
    const entry = this.log(c, undefined);
    const readOnly = !entry.change;
    let result: unknown = null;
    let error: string | null = null;
    try {
      const run = async () => {
        // The switch may have changed while the call was waiting.
        if (this.state.mode === 'off' || (!readOnly && this.state.mode !== 'control'))
          throw new Error('The user has switched this off.');
        if (!this.runner) throw new Error('Openwick is still starting. Try again in a moment.');
        const args = typeof c.args === 'object' && c.args !== null ? c.args : {};
        return this.runner(c.tool, args as Record<string, unknown>);
      };
      if (readOnly) result = await run();
      else {
        const turn = this.queue.then(run);
        this.queue = turn.catch(() => undefined);
        result = await turn;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    this.patch({ log: this.state.log.map((l) => (l.id === entry.id ? { ...l, error } : l)) });
    await this.shell
      ?.reply(c.id, result, error)
      .catch((e: unknown) => console.error('agent reply failed', e));
  }

  private log(c: { tool: string; client: string }, error: string | undefined): AgentLogEntry {
    const info = this.tools[c.tool];
    const client = String(c.client || 'An AI agent').slice(0, 60);
    const entry: AgentLogEntry = {
      id: ++this.entries,
      time: Date.now(),
      client,
      title:
        info?.title ?? (c.tool === '_history' ? 'Load prices for a test' : c.tool.slice(0, 40)),
      change: !(info?.readOnly ?? c.tool.startsWith('_')),
      error,
    };
    this.patch({ log: [entry, ...this.state.log].slice(0, MAX_LOG) });
    if (!this.known.has(client)) {
      this.known.add(client);
      this.onConnect?.(client);
    }
    return entry;
  }

  private save(): void {
    writeJson(AGENT_KEY, { mode: this.state.mode, created: this.created });
  }

  private patch(p: Partial<AgentState>): void {
    this.state = { ...this.state, ...p };
    for (const cb of this.subs) cb();
  }
}

export const agentStore = new AgentStore(isDesktopApp() ? tauriShell : null);

export function useAgent(): AgentState {
  return useSyncExternalStore(agentStore.subscribe, agentStore.get);
}
