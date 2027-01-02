import { Suspense, lazy, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { usePublish } from '../market/usePublish';
import type { Candle, Chart, Drawing } from '@openwick/chart';
import type { IndicatorId } from '@openwick/indicators';
import { alertStore } from '../alerts/store';
import type { useAlerts } from '../alerts/useAlerts';
import { writeJson } from '../lib/storage';
import { savePlatformUrl, type createAuthSession } from '../market';
import { LIBRARY_URL_KEY } from '../scripts/library-url';
import type { MyScript } from '../scripts/types';
import type { useAuth } from '../state/useAuth';
import type { SyncUi } from '../state/useSync';
import type { useMarketplace } from '../state/useMarketplace';
import type { StudyConfig, Workspace } from '../state/workspace';
import { addProjectToStore } from '../studio/store';
import { AlertDialog } from './AlertDialog';
import { AuthDialog } from './AuthDialog';
import {
  ScriptSettingsDialog,
  SettingsDialog,
  StudySettingsDialog,
  TextDialog,
  type SettingsSection,
} from './Dialogs';
import type { AddScriptSpec } from './Library';
import type { CloudStatus } from '../cloud/status';
import { AccountSettings } from './SyncSection';
import type { useToasts } from './Toasts';

const LibraryDialog = lazy(() => import('./Library').then((m) => ({ default: m.LibraryDialog })));

/** The dialog that is open. */
export type AppDialog =
  | null
  | { kind: 'indicators' }
  | { kind: 'study'; id: string }
  | { kind: 'script'; id: string }
  | { kind: 'settings'; section?: SettingsSection }
  | { kind: 'auth' }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'alert'; alertId?: string; price?: number; drawingId?: string };

interface Props {
  dialog: AppDialog;
  setDialog: Dispatch<SetStateAction<AppDialog>>;
  ws: Workspace;
  update: (patch: Partial<Workspace>) => void;
  toast: ReturnType<typeof useToasts>['push'];
  chart: Chart | null;
  candlesRef: RefObject<Candle[]>;
  drawings: Drawing[];
  alerts: ReturnType<typeof useAlerts>;
  pushHistory: () => void;
  setStudies: (studies: StudyConfig[]) => void;
  onAddStudy: (id: IndicatorId) => void;
  onAddScript: (spec: AddScriptSpec) => void;
  onScriptUpdated: (spec: AddScriptSpec) => void;
  onOpenInEditor: (m: MyScript) => void;
  onPublish: ReturnType<typeof usePublish>;
  /** A listing became a Studio project. Left out where there is no Studio. */
  onProjectAdded?: () => void;
  market: ReturnType<typeof useMarketplace>;
  browseUrl: string;
  loginUrl: string | null;
  siteUrl: string;
  library: { url: string; setting: string; locked: boolean; onSetting: (url: string) => void };
  mock: boolean;
  embedded: boolean;
  phone: boolean;
  auth: ReturnType<typeof createAuthSession> | null;
  authState: ReturnType<typeof useAuth>;
  sync: SyncUi;
  syncState: CloudStatus | null;
  platformUrl: string;
  onPlatformUrl: (url: string) => void;
  onDisconnect: () => void;
}

/** Everything that opens over the app, one at a time. */
export function AppDialogs({
  dialog,
  setDialog,
  ws,
  update,
  toast,
  chart,
  candlesRef,
  drawings,
  alerts,
  pushHistory,
  setStudies,
  onAddStudy,
  onAddScript,
  onScriptUpdated,
  onOpenInEditor,
  onPublish,
  onProjectAdded,
  market,
  browseUrl,
  loginUrl,
  siteUrl,
  library,
  mock,
  embedded,
  phone,
  auth,
  authState,
  sync,
  syncState,
  platformUrl,
  onPlatformUrl,
  onDisconnect,
}: Props) {
  const scriptDialog =
    dialog?.kind === 'script' ? ws.scripts.find((s) => s.id === dialog.id) : undefined;
  const studyDialog =
    dialog?.kind === 'study' ? ws.studies.find((s) => s.id === dialog.id) : undefined;
  return (
    <>
      {dialog?.kind === 'indicators' && (
        <Suspense fallback={null}>
          <LibraryDialog
            libraryUrl={library.url}
            feed={market.feed}
            market={market.state}
            marketEnabled={ws.marketOverlays}
            browseUrl={browseUrl}
            loginUrl={loginUrl}
            siteUrl={siteUrl}
            onConnect={() => setDialog({ kind: 'auth' })}
            onOpenInStudio={
              onProjectAdded &&
              ((l) => {
                if (!addProjectToStore(l.title, l.files)) {
                  toast({
                    title: 'Could not open in Studio',
                    body: 'You have reached the project limit. Delete a project and try again.',
                  });
                  return;
                }
                setDialog(null);
                onProjectAdded();
              })
            }
            onPublish={onPublish}
            onAddBuiltin={onAddStudy}
            onAddScript={onAddScript}
            onToggleMarket={(id, on) =>
              update({ marketOverlays: { ...ws.marketOverlays, [id]: on } })
            }
            onOpenInEditor={onOpenInEditor}
            onScriptUpdated={onScriptUpdated}
            onClose={() => setDialog(null)}
          />
        </Suspense>
      )}
      {scriptDialog && (
        <ScriptSettingsDialog
          study={scriptDialog}
          onClose={() => setDialog(null)}
          onSave={(s) => {
            pushHistory();
            update({ scripts: ws.scripts.map((x) => (x.id === s.id ? s : x)) });
            setDialog(null);
          }}
        />
      )}
      {studyDialog && (
        <StudySettingsDialog
          study={studyDialog}
          onClose={() => setDialog(null)}
          onSave={(s) => {
            setStudies(ws.studies.map((x) => (x.id === s.id ? s : x)));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'alert' && (
        <AlertDialog
          alert={alerts.state.alerts.find((a) => a.id === dialog.alertId)}
          symbol={ws.symbol}
          timeframe={ws.timeframe}
          lastPrice={candlesRef.current[candlesRef.current.length - 1]?.close ?? null}
          price={dialog.price}
          drawingId={dialog.drawingId}
          drawings={drawings}
          onClose={() => setDialog(null)}
          onSave={(a, isNew) => {
            if (isNew) alertStore.add(a);
            else alertStore.update(a.id, a);
            setDialog(null);
            update({ sidebarTab: 'alerts' });
            alerts.clearUnseen();
          }}
        />
      )}
      {dialog?.kind === 'text' && (
        <TextDialog
          initial={dialog.text}
          onClose={() => {
            if (!dialog.text) chart?.removeDrawing(dialog.id);
            setDialog(null);
          }}
          onSave={(text) => {
            if (text.trim()) chart?.updateDrawing(dialog.id, { text: text.trim() });
            else chart?.removeDrawing(dialog.id);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'settings' && (
        <SettingsDialog
          theme={ws.theme}
          showVolume={ws.showVolume}
          embedded={embedded}
          mock={mock}
          account={
            <AccountSettings
              user={authState.status === 'signed-in' ? authState.user : null}
              picture={market.state.status === 'ready' ? market.state.picture : undefined}
              status={syncState}
              offline={authState.offline}
              sync={sync}
              siteUrl={siteUrl}
              platformUrl={platformUrl}
              onSignIn={() => setDialog({ kind: 'auth' })}
              onSignOut={onDisconnect}
              onRemove={() => auth?.signOut() ?? Promise.resolve()}
              onDone={() => setDialog(null)}
            />
          }
          platformUrl={platformUrl}
          onPlatformUrl={(u) => {
            const n = savePlatformUrl(u);
            if (n && n !== platformUrl) {
              auth?.dispose(); // in-memory session only; stored credentials belong to the old URL
              onPlatformUrl(n);
            }
            return n !== null;
          }}
          key={dialog.section}
          section={dialog.section}
          page={phone}
          libraryUrl={library.setting}
          libraryUrlLocked={library.locked}
          onLibraryUrl={(u) => {
            library.onSetting(u);
            writeJson(LIBRARY_URL_KEY, u);
          }}
          onTheme={(theme) => update({ theme })}
          onVolume={(showVolume) => update({ showVolume })}
          onDisconnect={onDisconnect}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'auth' && auth && (
        <AuthDialog
          session={auth}
          state={authState}
          platformUrl={platformUrl}
          embedded={embedded}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
