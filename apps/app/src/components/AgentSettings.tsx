import { useState } from 'react';
import { agentStore, useAgent, type AgentMode } from '../agent/store';

const DOWNLOAD_URL = 'https://openwick.io/download';
const GUIDE_URL = 'https://github.com/openwick-io/openwick/blob/main/docs/MCP.md';

const MODES: { id: AgentMode; label: string; text: string }[] = [
  { id: 'off', label: 'Off', text: 'AI agents cannot reach Openwick.' },
  {
    id: 'read',
    label: 'Look only',
    text: 'Agents can see your charts, scripts, alerts and price data, and run backtests. They cannot change anything.',
  },
  {
    id: 'control',
    label: 'Look and change',
    text: 'Agents can also change charts, draw, add indicators, save scripts and set alerts. Ctrl+Z takes back drawings, indicators and scripts on the chart, until you switch to another market or chart.',
  },
];

type Client = 'Claude Code' | 'Codex' | 'Claude Desktop, Cursor and others';
const CLIENTS: Client[] = ['Claude Code', 'Codex', 'Claude Desktop, Cursor and others'];

/** What to paste into the agent's program. `command` is the full path of the running app. */
export function setupText(client: Client, command: string): string {
  // Quoted, since paths on Windows and macOS often have spaces.
  const quoted = /[^\w./-]/.test(command) ? `"${command}"` : command;
  if (client === 'Claude Code') return `claude mcp add --scope user openwick -- ${quoted} mcp`;
  if (client === 'Codex') return `codex mcp add openwick -- ${quoted} mcp`;
  return JSON.stringify({ mcpServers: { openwick: { command, args: ['mcp'] } } }, null, 2);
}

export function AgentSettings() {
  const agent = useAgent();
  const [client, setClient] = useState<Client>('Claude Code');
  const [copied, setCopied] = useState(false);
  if (!agentStore.supported)
    return (
      <div className="agent" data-testid="agent-unsupported">
        <p className="muted">
          Let AI agents such as Claude Code, Codex or Cursor work with your charts: read the market,
          draw, write and backtest strategies, and set alerts. It is free and runs on your computer,
          so it needs the{' '}
          <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
            desktop app
          </a>
          .
        </p>
      </div>
    );
  const text = agent.command ? setupText(client, agent.command) : '';
  const copy = () =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  return (
    <div className="agent" data-testid="agent-settings">
      <p className="muted">
        Let AI agents such as Claude Code, Codex or Cursor work with your charts. They connect to
        this app on your computer. There is no trading: agents can never place an order here.
      </p>
      <div className="seg" role="radiogroup" aria-label="What AI agents can do">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={agent.mode === m.id}
            className={agent.mode === m.id ? 'active' : ''}
            onClick={() => void agentStore.setMode(m.id)}
            data-testid={`agent-mode-${m.id}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="muted" data-testid="agent-mode-text">
        {MODES.find((m) => m.id === agent.mode)?.text}
      </p>
      {agent.error && (
        <p className="error-text" role="alert">
          AI agents could not be switched on: {agent.error}.
        </p>
      )}
      {agent.mode !== 'off' && (
        <>
          <h4>Connect your agent</h4>
          <div className="seg" role="radiogroup" aria-label="Your agent">
            {CLIENTS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={client === c}
                className={client === c ? 'active' : ''}
                onClick={() => setClient(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <p className="fine">
            {client === CLIENTS[2]
              ? 'Add this to the MCP settings file of your program, then restart it.'
              : 'Run this once in a terminal, then start a new session.'}{' '}
            <a href={GUIDE_URL} target="_blank" rel="noreferrer">
              Guide
            </a>
          </p>
          <pre className="agent-setup" data-testid="agent-setup">
            {text}
          </pre>
          <button type="button" className="btn small" onClick={copy} disabled={!text}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <p className="fine">
            Openwick sends nothing to us. What your agent reads here goes to the AI service you use
            with it.
          </p>
          <h4>Activity since the app started</h4>
          {agent.log.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <ul className="agent-log" data-testid="agent-log">
              {agent.log.map((l) => (
                <li key={l.id}>
                  <time>{new Date(l.time).toLocaleTimeString()}</time>
                  <span>
                    {l.change && <b>Change: </b>}
                    {l.title}
                    {l.error && <span className="error-text"> ({l.error})</span>}
                  </span>
                  <span className="muted">{l.client}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
