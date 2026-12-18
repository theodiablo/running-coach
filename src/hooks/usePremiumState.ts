import { useCallback, useEffect, useRef, useState } from "react";
import { fetchGlobalFeatures, readPremiumState, type PremiumState } from "../premium";

export const FEATURE_REREAD_MIN_MS = 3 * 60_000;

type Held = PremiumState & { uid: string };

// Entitlement + feature flags for one signed-in user, read for UI only (the gate is server-side). Keyed on the user id,
// never the session object, so a token refresh neither re-runs nor drops a read; a result is dropped only if the user
// changed. A failed re-read keeps the last known value. Re-read on foreground, at most once per FEATURE_REREAD_MIN_MS.
export function usePremiumState(uid: string | undefined) {
  const [held, setHeld] = useState<Held | null>(null);
  const [globalFeatures, setGlobalFeatures] = useState<string[]>([]);
  const uidRef = useRef(uid);
  const heldRef = useRef<Held | null>(null);
  const lastReadAt = useRef(0);

  const reread = useCallback(async (forUid: string, fresh: boolean): Promise<PremiumState | null> => {
    lastReadAt.current = Date.now();
    const [state, global] = await Promise.all([readPremiumState(forUid), fetchGlobalFeatures({ fresh })]);
    if (uidRef.current !== forUid) return null;
    setGlobalFeatures(global);
    if (state) {
      heldRef.current = { uid: forUid, ...state };
      setHeld(heldRef.current);
    }
    return state;
  }, []);

  useEffect(() => {
    uidRef.current = uid;
    if (!uid) return;
    void reread(uid, false);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastReadAt.current >= FEATURE_REREAD_MIN_MS) void reread(uid, true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [uid, reread]);

  // On demand (a premium teaser opens). Resolves the fresh premium_until, or the last known one if the read failed.
  const refresh = useCallback(async (): Promise<string | null> => {
    if (!uid) return null;
    const state = await reread(uid, true);
    if (state) return state.until;
    return heldRef.current?.uid === uid ? heldRef.current.until : null;
  }, [uid, reread]);

  const mine = held && held.uid === uid ? held : null;
  return { premiumUntil: mine?.until ?? null, userFeatures: mine?.features ?? [], globalFeatures, refresh };
}
