import { useEffect, useRef, useState, type RefObject } from "react";
import { isStoreLoaded, isStoreReconciled, subscribeStoreReconciled } from "../db";
import { createFieldReconciler, leavePendingFields, noteListedEditions } from "../raceField";
import { fetchGroupNews, markGroupSeen } from "../raceGroup";
import type { GroupHomeNews } from "../raceGroup";
import { useCardSweep } from "../share/useCardSweep";
import type { Participation, RacesState } from "../types";

// Race field and race group bookkeeping (docs/race-field.md, docs/race-group.md): the delete
// owed by a race that left the list, and Home's "someone joined your group" card.
export function useRaceFieldNews({ uid, loading, racesRef, participations }: {
  uid: string | null;
  loading: boolean;
  racesRef: RefObject<RacesState>;
  participations: Participation[] | undefined;
}) {
  // A race that leaves the list on this device owes its membership a delete, retried until
  // it lands. Never before the store is loaded and reconciled.
  const listedIds = () => (racesRef.current.participations || []).map(p => p.editionId).filter((id): id is string => !!id);
  const fieldReconciler = useRef<ReturnType<typeof createFieldReconciler> | null>(null);
  useEffect(() => {
    if (!uid) return;
    const rec = createFieldReconciler(async () => {
      if (!isStoreLoaded() || !isStoreReconciled()) return true;
      return leavePendingFields(uid, listedIds);
    });
    fieldReconciler.current = rec;
    const onVisible = () => { if (document.visibilityState === "visible") rec.run(); };
    window.addEventListener("online", rec.run);
    document.addEventListener("visibilitychange", onVisible);
    const unsub = subscribeStoreReconciled(rec.run);
    return () => {
      rec.stop(); unsub();
      window.removeEventListener("online", rec.run);
      document.removeEventListener("visibilitychange", onVisible);
      fieldReconciler.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- listedIds only reads racesRef
  }, [uid]);
  useCardSweep(uid, loading);
  // Read once the store is reconciled and on each foreground, never polled; a failed read is null and spends nothing.
  const [groupNews, setGroupNews] = useState<GroupHomeNews | null>(null);
  const loadGroupNewsRef = useRef<() => void>(() => {});
  const newsGen = useRef(0);
  // News seen, or voided by leaving a group or clearing the name; a read already in flight is dropped.
  const clearGroupNews = (editionId?: string) => {
    newsGen.current++;
    setGroupNews(prev => !editionId || prev?.editionId === editionId ? null : prev);
  };
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    loadGroupNewsRef.current = () => {
      if (!isStoreLoaded() || !isStoreReconciled()) return;
      const gen = newsGen.current;
      void fetchGroupNews(uid).then(next => {
        if (alive && gen === newsGen.current) setGroupNews(prev => prev?.key === next?.key ? prev : next);
      });
    };
    const run = () => loadGroupNewsRef.current();
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    const unsub = subscribeStoreReconciled(run);
    run();
    return () => { alive = false; unsub(); document.removeEventListener("visibilitychange", onVisible); };
  }, [uid]);
  const spendGroupNews = (editionId: string) => {
    if (!uid) return;
    void markGroupSeen(uid, [editionId]).then(ok => { if (ok) setGroupNews(prev => prev?.editionId === editionId ? null : prev); });
  };
  const listedEditions = (participations || []).map(p => p.editionId).filter(Boolean).sort().join(",");
  const prevListed = useRef<string[] | null>(null);
  useEffect(() => {
    if (loading || !uid) return;
    const now = listedEditions ? listedEditions.split(",") : [];
    const prev = prevListed.current;
    prevListed.current = now;
    noteListedEditions(uid, prev ? prev.filter(id => !now.includes(id)) : [], now);
    fieldReconciler.current?.run();
  }, [listedEditions, loading, uid]);
  return { groupNews, clearGroupNews, spendGroupNews };
}
