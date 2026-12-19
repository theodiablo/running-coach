import type { RunPrefill } from "./runPrefill";

// A recorded run handed to the review screen but not saved yet. Per device and per user: the recorder
// has already cleared its own recovery buffer, so this is the only copy until "Save run".
const KEY = "rc:run-draft";

type Stored = { userId: string; draft: RunPrefill };

export function saveRunDraft(userId: string | undefined, draft: RunPrefill) {
  if (!userId) return;
  // The trace is on the route row (or its offline queue) already; the preview line is not worth the quota.
  const rest = { ...draft };
  delete rest.previewTrack;
  try { localStorage.setItem(KEY, JSON.stringify({ userId, draft: rest } satisfies Stored)); } catch { /* quota */ }
}

export function loadRunDraft(userId: string | undefined): RunPrefill | null {
  if (!userId) return null;
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) || "null") as Stored | null;
    return stored && stored.userId === userId && stored.draft && typeof stored.draft === "object" ? stored.draft : null;
  } catch { return null; }
}

export function clearRunDraft() {
  try { localStorage.removeItem(KEY); } catch { /* unavailable */ }
}
