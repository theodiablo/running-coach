import { useEffect, useRef } from "react";
import { isStoreLoaded, isStoreReconciled, subscribeStoreReconciled } from "../db";
import { clearLandingIntent, consumePlanIntent, peekJoinIntent, peekPlanIntent } from "../utils/landingIntent";
import { useLatest } from "../hooks/useLatest";

export type PendingGroupJoin = { token: string; editionId: string } | null;

// The one reader of the stashed landing intent: only a loaded, reconciled, onboarded app reads it.
// An invite opens the race page and is spent once the race resolved, never by a failed read.
// The watch page's plan intent (docs/watch-cta.md) is spent on the spot, or by onboarding beginning.
export function useGroupJoinClaim({ loading, onboarding, recorderOpen, pendingGroupJoin, setPendingGroupJoin, setTab, landPlanIntent }: {
  loading: boolean;
  onboarding: boolean;
  recorderOpen: boolean;
  pendingGroupJoin: PendingGroupJoin;
  setPendingGroupJoin: (j: PendingGroupJoin) => void;
  setTab: (tab: string) => void;
  landPlanIntent: () => void;
}) {
  // Once per app session: a later claim could pull the runner off a screen holding unsaved work.
  const groupJoinClaimed = useRef(false);
  const claimGroupJoin = () => {
    if (!loading && onboarding) consumePlanIntent();
    if (groupJoinClaimed.current || loading || onboarding || recorderOpen || pendingGroupJoin || !isStoreLoaded() || !isStoreReconciled()) return;
    if (peekPlanIntent()) {
      groupJoinClaimed.current = true;
      consumePlanIntent();
      landPlanIntent();
      return;
    }
    const j = peekJoinIntent();
    if (!j) return;
    groupJoinClaimed.current = true;
    setPendingGroupJoin({ token: j.token, editionId: j.editionId });
    setTab("races");
  };
  const claimRef = useLatest(claimGroupJoin);
  useEffect(() => { claimRef.current(); }, [loading, onboarding, recorderOpen, claimRef]);
  useEffect(() => subscribeStoreReconciled(() => claimRef.current()), [claimRef]);
  const endGroupJoin = () => { clearLandingIntent(); setPendingGroupJoin(null); };
  return { endGroupJoin };
}
