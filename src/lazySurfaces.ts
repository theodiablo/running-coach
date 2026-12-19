import { lazy, type ComponentType } from "react";
import { isNative } from "./native";

// Heavy views and modals load on first use; `preloadSurfaces` warms them once the app is idle.
type Surface<P> = {
  readonly C: ComponentType<P>;
  // React caches a rejected lazy import, so a failed load swaps in a fresh one for the next open.
  reset: () => void;
  load: () => Promise<unknown>;
};

export function surface<P, M>(load: () => Promise<M>, pick: (m: M) => ComponentType<P>): Surface<P> {
  const make = () => lazy(() => load().then(m => ({ default: pick(m) })));
  let C = make();
  return { get C() { return C; }, reset() { C = make(); }, load };
}

export const ProgressS = surface(() => import("./views/ProgressView"), m => m.ProgressView);
export const RacesS = surface(() => import("./views/RacesView"), m => m.RacesView);
export const RunDetailS = surface(() => import("./modals/RunDetailModal"), m => m.RunDetailModal);
export const EditRunS = surface(() => import("./modals/EditRunModal"), m => m.EditRunModal);
export const LiveWatchS = surface(() => import("./modals/LiveWatchModal"), m => m.LiveWatchModal);
export const SettingsS = surface(() => import("./modals/SettingsModal"), m => m.SettingsModal);
export const BackupS = surface(() => import("./modals/BackupModal"), m => m.BackupModal);
export const RestoreS = surface(() => import("./modals/RestoreModal"), m => m.RestoreModal);
export const DeleteAccountS = surface(() => import("./modals/DeleteAccountModal"), m => m.DeleteAccountModal);
export const RaceFormS = surface(() => import("./modals/RaceFormModal"), m => m.RaceFormModal);
export const TrackerS = surface(() => import("./modals/LiveRunTracker"), m => m.LiveRunTracker);
export const IndoorS = surface(() => import("./modals/IndoorTracker"), m => m.IndoorTracker);
export const WhatsNextS = surface(() => import("./modals/WhatsNextSheet"), m => m.WhatsNextSheet);
// Not warmed on web: react-markdown and the stretch figures load on first open.
export const CoachS = surface(() => import("./modals/CoachChat"), m => m.CoachChat);
export const StretchS = surface(() => import("./modals/StretchSheet"), m => m.StretchSheet);

// Most likely first. Skipped on a metered/slow web connection: those load on first open.
const WARM_ORDER = [ProgressS, SettingsS, RunDetailS, EditRunS, TrackerS, RacesS, IndoorS, RaceFormS, WhatsNextS, LiveWatchS, BackupS, RestoreS, DeleteAccountS];

export function preloadSurfaces(): () => void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!isNative && (conn?.saveData || /^(slow-)?2g$/.test(conn?.effectiveType ?? ""))) return () => {};
  let i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    const s = WARM_ORDER[i++];
    if (!s) return;
    s.load().catch(() => {});
    timer = setTimeout(step, 150);
  };
  timer = setTimeout(step, 1500);
  return () => clearTimeout(timer);
}
