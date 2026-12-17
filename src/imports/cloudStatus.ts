import { importProviders } from "./registry";
import { currentUserId } from "../db";
import type { ImportProvider } from "./types";

// Last-known "is this cloud provider connected" per account, so the Integrations page
// renders at once instead of waiting on one edge-function round trip per provider.
// The server answer still lands and wins; this only seeds the first paint.
const STORAGE_KEY = "rc_cloud_status";

type Stored = { userId: string; status: Record<string, boolean> };

let memo: Stored | null = null;
const inflight = new Map<string, Promise<boolean>>();

function load(): Stored | null {
  const uid = currentUserId();
  if (!uid) return null;
  if (memo?.userId === uid) return memo;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") as Stored | null;
    memo = parsed?.userId === uid && parsed.status && typeof parsed.status === "object"
      ? parsed : { userId: uid, status: {} };
  } catch {
    memo = { userId: uid, status: {} };
  }
  return memo;
}

export function cachedCloudStatus(id: string): boolean | null {
  const s = load();
  return s && typeof s.status[id] === "boolean" ? s.status[id] : null;
}

export function setCloudStatus(id: string, connected: boolean): void {
  const s = load();
  if (!s) return;
  memo = { userId: s.userId, status: { ...s.status, [id]: connected } };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(memo)); } catch { /* cache only */ }
}

// One request per provider at a time: the hub's prefetch and the row's own check share it.
export function refreshCloudStatus(provider: ImportProvider): Promise<boolean> {
  const pending = inflight.get(provider.id);
  if (pending) return pending;
  const p = Promise.resolve(provider.isConnected ? provider.isConnected() : false)
    .then(ok => { setCloudStatus(provider.id, !!ok); return !!ok; })
    .finally(() => inflight.delete(provider.id));
  inflight.set(provider.id, p);
  return p;
}

// Fired when Settings opens, so the checks are under way before Integrations is tapped.
export function prefetchCloudStatus(): void {
  for (const p of importProviders) {
    if (p.kind !== "cloud" || !p.connect) continue;
    Promise.resolve(p.isAvailable())
      .then(ok => ok ? refreshCloudStatus(p) : undefined)
      .catch(() => {});
  }
}

// Account data: dropped on an explicit sign-out with the offline mirror.
export function clearCloudStatus(): void {
  memo = null;
  inflight.clear();
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
