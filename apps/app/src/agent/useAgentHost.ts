import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { AppDialog } from '../components/AppDialogs';
import type { useToasts } from '../components/Toasts';
import { agentStore } from './store';
import type { AgentHost } from './tools';

/** Lets connected AI agents work with the app through `host` (desktop app, Settings → AI agents). */
export function useAgentHost(
  host: AgentHost,
  setDialog: Dispatch<SetStateAction<AppDialog>>,
  toast: ReturnType<typeof useToasts>['push'],
): void {
  const agentHost = useRef<AgentHost>(host);
  agentHost.current = host;
  useEffect(() => {
    if (!agentStore.supported) return;
    let detach: (() => void) | undefined;
    let live = true;
    agentStore.onConnect = (client) =>
      toast({
        title: `${client} is connected`,
        body:
          agentStore.get().mode === 'control'
            ? 'It can see and change your charts, scripts and alerts.'
            : 'It can see your charts, scripts and alerts.',
        onClick: () => setDialog({ kind: 'settings', section: 'AI agents' }),
      });
    void import('./tools').then(({ TOOL_INFO, createRunner }) => {
      if (!live) return;
      // Every call sees the callbacks of the newest render.
      const newest = new Proxy({} as AgentHost, {
        get: (_, key) => agentHost.current[key as keyof AgentHost],
      });
      detach = agentStore.attach(createRunner(newest), TOOL_INFO);
    });
    return () => {
      live = false;
      detach?.();
      agentStore.onConnect = null;
    };
  }, [setDialog, toast]);
}
