import { healthConnectProvider } from "./providers/healthConnect";
import { healthKitProvider } from "./providers/healthkit";
import { fileProvider } from "./providers/file";
import { polarProvider, completePolarAuth } from "./providers/polar";
import { suuntoProvider, completeSuuntoAuth, commitSuuntoScan, suuntoBackfillPending } from "./providers/suunto";
import { corosProvider, completeCorosAuth, commitCorosScan, corosBackfillPending } from "./providers/coros";
import { garminProvider, completeGarminAuth, commitGarminScan, garminBackfillPending } from "./providers/garmin";
import { getSeenIds } from "../watch/import";
import { isDuplicateRun } from "./dedupe";
import type { CloudAuthResult } from "./cloudOauth";
import type { ImportProvider, ImportedRun } from "./types";
import type { Run } from "../types";

// Every import integration the app knows about. Adding one = implement
// ImportProvider (see types.ts) and list it here — scanning, dedupe, the
// Integrations settings panel and the file picker all pick it up from this list.
export const importProviders: ImportProvider[] = [
  healthConnectProvider, // Android
  healthKitProvider,     // iOS — never both: each isAvailable() checks its platform
  fileProvider,
  polarProvider,       // cloud: isAvailable() is false until VITE_POLAR_CLIENT_ID is set
  suuntoProvider,      // cloud: isAvailable() is false until VITE_SUUNTO_CLIENT_ID is set
  corosProvider,       // cloud: isAvailable() is false until VITE_COROS_CLIENT_ID is set
  garminProvider,      // cloud: isAvailable() is false until VITE_GARMIN_CLIENT_ID is set
];

// One OAuth-return completer per cloud provider. RunningCoach runs every entry
// at boot and on the "rc-cloud-oauth-return" deep-link event — each is a no-op
// ("idle") unless that provider's return is actually stashed, so the fan-out is
// free on normal loads.
export const cloudAuthCompleters: Record<string, () => Promise<CloudAuthResult>> = {
  polar: completePolarAuth,
  suunto: completeSuuntoAuth,
  coros: completeCorosAuth,
  garmin: completeGarminAuth,
};

// Deferred-ack seam: a provider that must acknowledge server-side only after imported
// runs are SAVED registers its commit here; RunningCoach calls it from "Import all"
// and LogView's onSaved. An unconfirmed import is never acked, so it is re-served. Never throws.
export async function commitCloudScans(): Promise<void> {
  await commitSuuntoScan().catch(() => { /* re-served next scan */ });
  await commitCorosScan().catch(() => { /* re-served next scan */ });
  await commitGarminScan().catch(() => { /* re-served next scan */ });
}

// True while a cloud provider's last scan ended with more history behind the
// page cap (the first-connect backfill). RunningCoach exempts continuation
// scans from the once-per-session auto-scan gate while this holds.
export const cloudBackfillPending = (): boolean => suuntoBackfillPending() || corosBackfillPending() || garminBackfillPending();

// The on-device health-store providers (one per platform) share the synced
// settings.watchImport enable-flag — it means "import finished runs from my
// phone's health store", a platform-neutral preference; the per-device auth
// markers stay separate. Anything newer gets its own settings.imports[id] key.
export const healthStoreProviderIds = new Set([healthConnectProvider.id, healthKitProvider.id]);
export const providerEnabledInSettings = (
  settings: { watchImport?: boolean; imports?: Record<string, boolean> },
  id: string,
): boolean =>
  healthStoreProviderIds.has(id) ? !!settings.watchImport : !!settings.imports?.[id];

export const getProvider = (id: string) => importProviders.find(p => p.id === id) || null;

// Which source a scan's candidates came from, for the import toast: the shared
// provider id, or null when a scan merged several (Health Connect and Suunto in
// the same pass) or the runs carry no stamp. Null means "say it generically" —
// naming one of two sources would be worse than naming neither.
export function scanSourceId(runs: ImportedRun[]): string | null {
  const ids = new Set((runs || []).map(r => r.providerId).filter(Boolean));
  return ids.size === 1 ? [...ids][0] as string : null;
}

type ScanAllOptions = {
  days?: number;
  now?: number;
  // Caller-supplied preference gate (e.g. settings.watchImport for the Health
  // Connect provider). Providers themselves only check device-local state.
  enabled?: (p: ImportProvider) => boolean;
  // Free-form label ("auto"/"manual") forwarded to providers for diagnostics.
  trigger?: string;
};

// Run every scan-capable, available, enabled provider; return the merged, deduped
// new runs. Sequential on purpose: each provider scans against stored runs PLUS earlier
// providers' output, so a run from two sources collapses to one. Never throws.
export async function scanAllProviders(runs: Run[], opts: ScanAllOptions = {}): Promise<ImportedRun[]> {
  const found: ImportedRun[] = [];
  const seenIds = getSeenIds();
  for (const p of importProviders) {
    if (!p.scan) continue;
    try {
      if (!(await p.isAvailable())) continue;
      if (opts.enabled && !opts.enabled(p)) continue;
      const candidates = await p.scan((runs || []).concat(found as Run[]), {
        ...(opts.days !== undefined && { days: opts.days }),
        ...(opts.now !== undefined && { now: opts.now }),
        ...(opts.trigger !== undefined && { trigger: opts.trigger }),
      });
      for (const cand of candidates || []) {
        // Recompute per candidate so a batch also dedupes against itself.
        // Stamped with the provider that produced it so the import toast can
        // name the source; transient, stripped by persistImportedRoute.
        if (!isDuplicateRun(cand, (runs || []).concat(found as Run[]), seenIds)) {
          found.push({ ...cand, providerId: p.id });
        }
      }
    } catch { /* provider failed — skip it, others still run */ }
  }
  return found;
}
