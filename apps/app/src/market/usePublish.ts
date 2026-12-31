import { useCallback, useRef } from 'react';
import type { Toast } from '../components/Toasts';
import { openLink } from '../lib/externalLinks';
import type { MarketplaceClient } from './client';
import { MarketError } from './errors';
import type { DraftInput } from './types';

/**
 * Publish: saves the script as a private draft on openwick.io and opens its page there. Publishing itself needs a
 * click on the website, so nobody can publish with a stolen app token.
 */
export function usePublish(p: {
  client: MarketplaceClient | null;
  signIn(): void;
  toast(t: Omit<Toast, 'id'>): unknown;
}): (draft: DraftInput) => Promise<void> {
  const { client, signIn, toast } = p;
  const busy = useRef(false);
  return useCallback(
    async (draft) => {
      if (!client) return signIn();
      if (busy.current) return;
      busy.current = true;
      try {
        const url = await client.saveDraft(draft);
        openLink(url);
        toast({
          title: 'Draft saved',
          body: 'Publish it on openwick.io. Click to open the page.',
          testId: 'toast-draft',
          onClick: () => openLink(url),
        });
      } catch (e) {
        if (e instanceof MarketError && e.status === 401) signIn();
        else
          toast({
            tone: 'error',
            title: 'Could not save the draft',
            body: e instanceof Error ? e.message : undefined,
          });
      } finally {
        busy.current = false;
      }
    },
    [client, signIn, toast],
  );
}
