import { useEffect, useRef } from "react";
import { isStoreLoaded, isStoreReconciled, subscribeStoreReconciled } from "../db";
import { clearLandingIntent, peekJoinIntent } from "../utils/landingIntent";
import { useLatest } from "../hooks/useLatest";

export type PendingGroupJoin = { token: string; editionId: string } | null;

// The one reader of the stashed group invite: only a loaded, reconciled, onboarded app reads it, and
// it only opens the race page, where the join sheet waits for the runner's tap. The stash is
// spent once the race resolved (or is positively gone), never by a failed read.
export function useGroupJoinClaim({ loading, onboarding, recorderOpen, pendingGroupJoin, setPendingGroupJoin, setTab }: {
  loading: boolean;
  onboarding: boolean;
  recorderOpen: boolean;
  pendingGroupJoin: PendingGroupJoin;
  setPendingGroupJoin: (j: PendingGroupJoin) => void;
  setTab: (tab: string) => void;
}) {
  // Once per app session: a later claim could pull the runner off a screen holding unsaved work.
  const groupJoinClaimed = useRef(false);
  const claimGroupJoin = () => {
    if (groupJoinClaimed.current || loading || onboarding || recorderOpen || pendingGroupJoin || !isStoreLoaded() || !isStoreReconciled()) return;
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
