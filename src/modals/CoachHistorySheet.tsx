import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader, MessageSquareText } from "lucide-react";
import { Button } from "../components/ui/Button";
import { RowButton } from "../components/ui/RowButton";
import { Sheet } from "../components/ui/Sheet";
import { Tag, type TagTone } from "../components/ui/Tag";
import { listCoachTrajectories, fetchCoachTranscript, type CoachTrajectorySummary, type CoachTranscript, type TrajectoryStatus } from "../coachHistory";
import { fmt } from "../utils/format";
import { track } from "../telemetry";
import type { Plan } from "../types";

// `open` is the only actionable one (resume), so its tag takes the accent; the rest are read-only transcripts.
const STATUS_TONE: Record<TrajectoryStatus, TagTone> = {
  open: "accent",
  accepted: "ok",
  abandoned: "neutral",
  no_valid_adjustment: "neutral",
};

type Props = {
  currentPlan: Plan;
  onClose: () => void;
  onOpen: (traj: CoachTrajectorySummary, transcript: CoachTranscript) => void;
  showToast: (msg: string, type?: string) => void;
};

// Bottom sheet listing the user's recent coach conversations (last 30 days).
// Tapping an open one resumes it; tapping a closed one loads a read-only
// transcript. All data comes from the audit rows via src/coachHistory.ts (a
// free read — no model call).
export function CoachHistorySheet({ currentPlan, onClose, onOpen, showToast }: Props) {
  const { t } = useTranslation();

  const [state, setState] = useState<"loading" | "error" | "ready">("loading");
  const [rows, setRows] = useState<CoachTrajectorySummary[]>([]);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // The state resolves in async callbacks (not synchronously in the effect), so
  // the initial mount just kicks the fetch — state already starts at "loading".
  const fetchRows = () => {
    listCoachTrajectories()
      .then(list => { setRows(list); setState("ready"); })
      .catch(() => setState("error"));
  };
  const retry = () => { setState("loading"); fetchRows(); };
  useEffect(() => { track("coach_history_opened", {}); fetchRows(); }, []);

  const openRow = async (traj: CoachTrajectorySummary) => {
    if (openingId) return;
    setOpeningId(traj.id);
    try {
      const transcript = await fetchCoachTranscript(traj.id, {
        isOpen: traj.status === "open",
        currentPlan,
      });
      onOpen(traj, transcript);
    } catch {
      showToast(t("coach.toast.historyLoadFailed"));
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <Sheet onClose={onClose} label={t("coach.history.title")} title={t("coach.history.title")} subtitle={t("coach.history.window")} width="lg" maxHeight="85vh">
      {state === "loading" && (
        <div className="flex items-center justify-center gap-2 py-10 text-fg-muted text-sm">
          <Loader size={16} className="animate-spin" />{t("coach.history.loading")}
        </div>
      )}
      {state === "error" && (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-fg-muted">{t("coach.history.loadFailed")}</p>
          <Button variant="outline" size="sm" onClick={retry}>{t("coach.history.retry")}</Button>
        </div>
      )}
      {state === "ready" && rows.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-12 text-center px-6">
          <MessageSquareText size={22} className="text-fg-dim" />
          <p className="text-sm text-fg-muted">{t("coach.history.empty")}</p>
        </div>
      )}
      {state === "ready" && rows.map(row => (
        <RowButton key={row.id} variant="boxed" onClick={() => openRow(row)} disabled={!!openingId}
          title={<span className="block truncate">{row.review ? t("coach.review.title") : row.preview || t("coach.title")}</span>}
          description={fmt.sht(row.createdAt.slice(0, 10))}
          trailing={openingId === row.id
            ? <Loader size={14} className="animate-spin text-fg-muted shrink-0" />
            : <Tag tone={STATUS_TONE[row.status]} className="shrink-0">{t("coach.history.status." + row.status)}</Tag>} />
      ))}
    </Sheet>
  );
}
