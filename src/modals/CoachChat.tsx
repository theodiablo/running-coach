import { useState, useRef, useEffect } from "react";
import { CoachText } from "../components/CoachText";
import type { CoachLinkTarget } from "../utils/coachLinks";
import { useTranslation, Trans } from "react-i18next";
import { useDismissable } from "../hooks/useDismissable";
import { useLatest } from "../hooks/useLatest";
import { Loader, MessageSquarePlus, Send, X, Flag, History, ArrowLeft, MessageSquare } from "lucide-react";
import { CoachAvatar } from "../components/CoachAvatar";
import { coachPropose, coachCritique, coachConfirm, coachPing, coachUsage, coachReview, CoachServerError } from "../coach";
import { submitCoachFeedback } from "../coachFeedback";
import { diffPlans } from "../utils/coachDiff";
import { validatePlan } from "../utils/coachValidation";
import { fmt } from "../utils/format";
import { track } from "../telemetry";
import { PRIVACY_URL, DISCLAIMER_URL, COACH_DETAIL_NOTICE_KEY } from "../constants";
import { usageLeft, coerceAllowance, allowanceLeft, allowanceResetDay, type CoachAllowance, type CoachUsage } from "../utils/coachUsage";
import { currentLocaleTag } from "../i18n";
import { buildSessionCard, plansDiffer, type CoachMessage } from "../utils/coachTranscript";
import { CoachHistorySheet } from "./CoachHistorySheet";
import { CoachUsageRing, CoachUsageRingSkeleton } from "./CoachUsageRing";
import type { CoachTrajectorySummary, CoachTranscript, TrajectoryStatus } from "../coachHistory";
import { coachSessionKey, type CoachSessionContext, type Plan } from "../types";


// Tappable starter prompts for the empty chat — teach what the coach can do and
// lower the blank-page barrier. Each just seeds `send` with the phrase.
// Stored as i18n keys (resolved with t() at render) so a runtime language
// switch isn't frozen to the boot language by a module-level t() call.
const COACH_EXAMPLE_KEYS = [
  "coach.examples.fresh",
  "coach.examples.extraDay",
  "coach.examples.moveLongRun",
  "coach.examples.confidence",
];

// Starter chips when the chat is opened about a specific session — steer at that
// session rather than the whole week.
const COACH_SESSION_EXAMPLE_KEYS = [
  "coach.sessionExamples.tooHard",
  "coach.sessionExamples.wrongDay",
  "coach.sessionExamples.easier",
];

// Full-screen coach chat (propose-and-confirm). Nothing touches the plan until
// Accept, and the accepted plan is re-validated client-side before applyPlan
// persists it via savePlan. CoachMessage / SessionCard / MemorySuggestion live in
// utils/coachTranscript (shared with the read-only transcript reconstruction).
type CoachResult = {
  rationale?: string | undefined;
  trajectoryId?: string | null | undefined;
  roundIndex?: number | undefined;
  memorySuggestions?: { id: string; text: string }[] | undefined;
  status?: string | undefined;
  trajectoryClosed?: boolean | undefined;
  changed?: boolean | undefined;
  proposedPlan?: Plan | undefined;
  usage?: CoachUsage | undefined;
  allowance?: unknown | undefined;
};

type CoachChatProps = {
  plan: Plan;
  // Some of the runner's runs came from a Garmin device, so the advice must say it draws on them.
  garminData?: boolean | undefined;
  onApplyPlan: (plan: Plan) => void;
  appendUserContext: (text: string) => boolean;
  showToast: (msg: string, type?: string) => void;
  /** Opens the beta feedback sheet from the header. Distinct from the
   *  per-message flag below a bubble: that reports a wrong ANSWER and feeds the
   *  eval dataset, this reports the coach feature itself. */
  onFeedback: () => void;
  onClose: () => void;
  // Following an in-app link the coach offered closes the chat and lands on the
  // screen, so the runner does not have to find it themselves.
  onNavigate: (target: CoachLinkTarget) => void;
  // Opening the coach about a specific plan session: the greeting names the
  // session, starter chips steer at it, and its details ride (invisibly) with the
  // user's first message so the model knows exactly which session is meant.
  sessionContext?: CoachSessionContext | null | undefined;
  /** Conversation to restore when the chat is re-opened after being closed
   *  (following one of the coach's in-app links, most often). */
  resume?: CoachChatSnapshot | null | undefined;
  /** Handed the conversation as the chat unmounts, so the hub can offer it back
   *  on the next open; null when there is nothing worth restoring. */
  onSuspend: (snapshot: CoachChatSnapshot | null) => void;
  /** Opened from Home's weekly-review card: the coach speaks first, with that week's review. */
  reviewWeek?: string | null | undefined;
  /** Text waiting in the input (never sent for the runner), e.g. from Home's coach signal. */
  initialDraft?: string | null | undefined;
  /** The review reached the screen, so its Home card is spent. */
  onReviewShown?: ((week: string) => void) | undefined;
  /** Present only when premium affordances may show (`isPremium || premiumOpen`): the exhausted
   *  allowance message then carries one link to the Premium page. Absent = no link. */
  onOpenPremium?: (() => void) | undefined;
};

// What "come back to where I was" needs: the bubbles, which conversation they
// belong to, how it was being shown, and the half-typed message. `plan` is the
// live plan as the chat was left, so a plan edited in between can re-block Apply.
export type CoachChatSnapshot = {
  msgs: CoachMessage[];
  trajectoryId: string | null;
  viewingClosed: TrajectoryStatus | null;
  applyBlocked: boolean;
  draft: string;
  flagged: string[];
  plan: Plan;
  /** Which plan session the chat was opened about, if any (`week:sessionId`). */
  sessionKey: string | null;
  /** The conversation is a weekly review (titled as one, no starter chips). */
  reviewing?: boolean | undefined;
};

export function CoachChat({ plan, garminData = false, onApplyPlan, appendUserContext, showToast, onFeedback, onClose, onNavigate, sessionContext, resume, onSuspend, reviewWeek, initialDraft, onReviewShown, onOpenPremium }: CoachChatProps) {
  const { t } = useTranslation();
  useDismissable(true, onClose);

  // Localized display strings + a canonical-English context prefix, both derived
  // from the same session so the bubble reads in the user's language while the
  // model gets the stable English `desc`.
  const s = sessionContext?.session;
  const sessionPrefix = s
    ? `[The runner is asking about this planned session — week ${sessionContext!.weekNumber}, ${s.type} on ${s.date}, ${s.km} km${s.pace ? ` @ ${fmt.pace(s.pace)}/km` : ""}: "${s.desc}"]\n\n`
    : "";
  // msg: { role: "user"|"coach", text, proposal?: {plan, diff}, trajectoryId?, roundIndex? }
  // trajectoryId/roundIndex are stamped only on real coach answers (logged to
  // agent_rounds), which is what shows the flag affordance; greeting/Done/error bubbles stay unstamped.
  // The opening greeting is extracted so "Start a new conversation" can reset to exactly this state.
  const initialMsgs = (): CoachMessage[] => {
    if (!s) return [{ role: "coach", text: t("coach.greeting") }];
    // Same builder reconstructed transcripts use, so live and history renderings
    // of the session opener can't drift.
    const { greeting, card } = buildSessionCard(s);
    return [{ role: "coach", text: greeting, sessionCard: card }];
  };

  // Decided once at mount: a later `resume` change must not cancel the fetch.
  const [opensWithReview] = useState(!!reviewWeek && !resume);
  const [msgs, setMsgs] = useState<CoachMessage[]>(() => resume?.msgs ?? (opensWithReview ? [] : initialMsgs()));
  const [input, setInput] = useState(resume?.draft ?? initialDraft ?? "");
  const [busy, setBusy] = useState(opensWithReview);
  // False again once the runner leaves the review for another conversation.
  const [reviewing, setReviewing] = useState(opensWithReview || !!resume?.reviewing);
  const [trajectoryId, setTrajectoryId] = useState<string | null>(resume?.trajectoryId ?? null);
  const [flaggingIndex, setFlaggingIndex] = useState(-1);
  const [flagText, setFlagText] = useState("");
  const [flagBusy, setFlagBusy] = useState(false);
  const [flaggedKeys, setFlaggedKeys] = useState<Set<string>>(() => new Set(resume?.flagged ?? []));
  // History browsing + usage meter.
  const [showHistory, setShowHistory] = useState(false);
  // Non-null while a CLOSED conversation is shown read-only (no composer);
  // holds its status so the header can label it. null = live/resumed chat.
  const [viewingClosed, setViewingClosed] = useState<TrajectoryStatus | null>(resume?.viewingClosed ?? null);
  const [usage, setUsage] = useState<CoachUsage | null>(null);
  // The free weekly allowance, when the server reports one (flag on, free account). Replaces the daily ring.
  const [allowance, setAllowance] = useState<CoachAllowance | null>(null);
  // True until the mount-time usage fetch settles: the footer shows a skeleton
  // in the ring's slot so the ring doesn't pop out of nowhere seconds later.
  const [usageLoading, setUsageLoading] = useState(true);
  // True after resuming an open trajectory whose baseline drifted from the live
  // plan (edited while the chat was closed): Apply would clobber those edits, so it
  // is hidden and the user is told to start a new conversation.
  const [applyBlocked, setApplyBlocked] = useState(() =>
    !!resume && (resume.applyBlocked || plansDiffer(resume.plan, plan)));
  // One-time (per device) transparency note: the coach can read detailed run
  // data (splits/HR digests) when a question calls for it. Dismissal mirrors
  // the other one-shot disclosure flags (HR_BLE_DISCLOSED_KEY et al.).
  const [showDetailNotice, setShowDetailNotice] = useState(() => {
    try { return localStorage.getItem(COACH_DETAIL_NOTICE_KEY) !== "1"; } catch { return true; }
  });
  const dismissDetailNotice = () => {
    setShowDetailNotice(false);
    try { localStorage.setItem(COACH_DETAIL_NOTICE_KEY, "1"); } catch { /* quota — non-fatal */ }
  };
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, busy]);

  // Closing must not discard the conversation (following an in-app link closes this
  // modal). Latest ref (useLatest) handed over by the unmount cleanup so EVERY exit is
  // covered. An untouched chat suspends as null so the next open greets normally.
  const suspendRef = useLatest(() => {
    const worth = msgs.length > 1 || trajectoryId !== null || viewingClosed !== null || input.trim() !== "";
    onSuspend(worth ? {
      msgs, trajectoryId, viewingClosed, applyBlocked, draft: input,
      flagged: [...flaggedKeys], plan, sessionKey: coachSessionKey(sessionContext), reviewing,
    } : null);
  });
  useEffect(() => () => suspendRef.current(), [suspendRef]);

  const left = usage ? usageLeft(usage) : null;
  const allowanceUsedUp = allowance ? allowanceLeft(allowance) === 0 : false;
  // Spent allowance only blocks starting a conversation; a follow-up in the open one is still free.
  const exhausted = allowance ? allowanceUsedUp && trajectoryId === null : left === 0;

  // Tapping a starter chip fills the composer instead of firing straight off, so
  // the user can tweak the phrasing before sending — the chips are prompts, not
  // one-tap sends.
  const fillInput = (text: string) => {
    setInput(text);
    inputRef.current?.focus();
  };

  // Warm the edge function on open so the first message skips the cold start (round 0
  // alone can time out). Fire-and-forget; coachPing never throws. Also reads today's
  // usage for the ring, best-effort (null on old function / offline: no ring).
  useEffect(() => {
    void coachPing();
    let alive = true;
    void coachUsage().then(u => { if (alive) { setUsage(u); setAllowance(u?.allowance ?? null); setUsageLoading(false); } });
    return () => { alive = false; };
  }, []);

  // Absorb a server-carried error onto UI state: refresh the ring if the error
  // carried usage, and drop a stale trajectory so the next send starts fresh
  // (a resumed conversation the server has since abandoned, or a vanished one).
  const absorbServerError = (err: unknown) => {
    if (err instanceof CoachServerError) {
      if (err.usage) { setUsage(err.usage); setUsageLoading(false); }
      if (err.allowance) setAllowance(err.allowance);
      if (err.code === "TRAJECTORY_CLOSED" || err.code === "TRAJECTORY_NOT_FOUND" || err.code === "CONVERSATION_FULL") setTrajectoryId(null);
    }
  };

  // Load a conversation picked from the history sheet. An open one resumes in
  // place (composer live); a closed one shows as a read-only transcript.
  const openFromHistory = (traj: CoachTrajectorySummary, transcript: CoachTranscript) => {
    setShowHistory(false);
    setReviewing(false);
    setFlaggingIndex(-1);
    setFlagText("");
    setMsgs(transcript.messages);
    if (traj.status === "open") {
      setTrajectoryId(traj.id);
      setViewingClosed(null);
      setApplyBlocked(transcript.applyBlocked);
      track("coach_history_resumed", {});
    } else {
      setTrajectoryId(null);
      setViewingClosed(traj.status);
      setApplyBlocked(false);
    }
  };

  // Leave a read-only transcript and return to a fresh chat.
  const startNewChat = () => {
    setMsgs(initialMsgs());
    setReviewing(false);
    setTrajectoryId(null);
    setViewingClosed(null);
    setApplyBlocked(false);
    setFlaggingIndex(-1);
    setFlagText("");
  };

  // Only the most recent proposal is ever confirmable, and only while its
  // trajectory is still open — derived at render (not a per-message flag
  // mutated at every append site), so a stale "Apply" button can't survive an
  // append path that forgets to reset it.
  let lastProposalIndex = -1;
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]!.proposal) { lastProposalIndex = i; break; }

  const coachMsg = (res: CoachResult, fallbackText: string): CoachMessage => ({
    role: "coach",
    text: res.rationale || fallbackText,
    ...(res.trajectoryId !== undefined && { trajectoryId: res.trajectoryId }),
    ...(res.roundIndex !== undefined && { roundIndex: res.roundIndex }),
    memorySuggestions: (res.memorySuggestions || []).map(s => ({ ...s, status: "pending" })),
  });

  const applyCoachResult = (res: CoachResult) => {
    track("coach_proposal", { status: res.status, round: res.roundIndex });
    if (res.usage) { setUsage(res.usage); setUsageLoading(false); }
    const a = coerceAllowance(res.allowance);
    if (a) setAllowance(a);
    if (res.status === "no_valid_adjustment") {
      setTrajectoryId(res.trajectoryClosed ? null : res.trajectoryId ?? null);
      setMsgs(m => [...m, coachMsg(res, t("coach.fallback.noValidAdjustment"))]);
    } else if (!res.changed) {
      // No plan change proposed (informational answer). The trajectory is still OPEN
      // server-side, so keep its id: a follow-up must continue it as a critique, not start
      // a fresh propose. No proposal card here, so no stale Apply can surface
      // (`changed:false` means the working plan equals the baseline).
      setTrajectoryId(res.trajectoryId ?? null);
      setMsgs(m => [...m, coachMsg(res, t("coach.fallback.noChangeNeeded"))]);
    } else {
      setTrajectoryId(res.trajectoryId ?? null);
      if (!res.proposedPlan) throw new Error(t("coach.errors.noProposedPlan"));
      const diff = diffPlans(plan, res.proposedPlan);
      setMsgs(m => [...m, { ...coachMsg(res, t("coach.fallback.proposal")), proposal: { diff } }]);
    }
  };

  // Opened for the weekly review: fetch it once and let the coach speak first.
  const showReviewRef = useLatest((week: string) => {
    let alive = true;
    coachReview(week)
      .then(res => { if (alive) { applyCoachResult(res); onReviewShown?.(week); } })
      .catch(err => {
        if (!alive) return;
        absorbServerError(err);
        setMsgs(m => [...m, { role: "coach", text: err instanceof Error ? err.message : String(err) }]);
      })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  });
  useEffect(() => (opensWithReview && reviewWeek ? showReviewRef.current(reviewWeek) : undefined), [opensWithReview, reviewWeek, showReviewRef]);

  const send = async (preset?: string | unknown) => {
    // `preset` comes from an example chip; a bare click/keydown passes an event,
    // so only treat a real string as an override and otherwise read the input.
    const text = (typeof preset === "string" ? preset : input).trim();
    if (!text || busy || exhausted) return;
    // Count genuine coach interactions — a user actually sending a message.
    // Never the message text; just whether it opens a chat or follows up on an
    // already-open trajectory (a proposal round). Consent-gated in track().
    track("coach_message_sent", { followUp: !!trajectoryId });
    setInput("");
    setMsgs(m => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      // Round 0 opened about a session: prepend the (invisible) session context
      // to what the model sees while the bubble shows only what the user typed.
      // Follow-ups send bare text — the server keeps round 0's report in context.
      const outbound = !trajectoryId && sessionPrefix ? sessionPrefix + text : text;
      const res = trajectoryId ? await coachCritique(trajectoryId, text) : await coachPropose(outbound);
      applyCoachResult(res);
    } catch (err) {
      absorbServerError(err);
      setMsgs(m => [...m, { role: "coach", text: err instanceof Error ? err.message : String(err) }]);
    } finally {
      setBusy(false);
    }
  };

  // The server's confirm re-validates and returns the authoritative plan — the
  // proposal card is display-only.
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!trajectoryId) throw new Error(t("coach.errors.noProposalReady"));
      const { plan: accepted, baseline: serverBaseline } = await coachConfirm(trajectoryId);
      if (!accepted) throw new Error(t("coach.errors.confirmNoPlan"));
      // Clear before the client check: the server already accepted the trajectory,
      // so the Apply button must not survive a client-side validation failure
      // (which would let a retry call coachConfirm on an already-accepted trajectory).
      // Use the server's stored baseline so the waiver set matches what the server used.
      setTrajectoryId(null);
      const check = validatePlan(accepted, { baseline: serverBaseline ?? plan });
      if (!check.ok) throw new Error(t("coach.errors.revalidateFailed"));
      onApplyPlan(accepted);
      track("coach_plan_applied", {});
      setMsgs(m => [...m, { role: "coach", text: t("coach.fallback.applied") }]);
      showToast(t("coach.toast.planAdjusted"));
    } catch (err) {
      absorbServerError(err);
      setMsgs(m => [...m, { role: "coach", text: err instanceof Error ? err.message : String(err) }]);
    } finally {
      setBusy(false);
    }
  };

  // Flagging is FREE and only records feedback (insert into coach_feedback); it never
  // fires a billable critique round. That keeps the usage popover's "flagging answers
  // don't count" honest and unusable to spend a round at the daily limit. Revising
  // the answer is a follow-up in the composer, which visibly counts.
  const submitFlag = async (m: CoachMessage) => {
    const correction = flagText.trim();
    if (!correction || flagBusy) return;
    setFlagBusy(true);
    try {
      if (!m.trajectoryId || m.roundIndex == null) throw new Error(t("coach.errors.noResponseToFlag"));
      await submitCoachFeedback({ trajectoryId: m.trajectoryId, roundIndex: m.roundIndex, correction });
      track("coach_feedback_submitted", { roundIndex: m.roundIndex });
      setFlaggedKeys(prev => new Set(prev).add(`${m.trajectoryId}:${m.roundIndex}`));
      showToast(t("coach.toast.feedbackSent"));
    } catch {
      showToast(t("coach.toast.feedbackFailed"));
    } finally {
      setFlagBusy(false);
      setFlaggingIndex(-1);
      setFlagText("");
    }
  };

  const saveMemorySuggestion = (msgIndex: number, suggestionId: string, text: string) => {
    const saved = appendUserContext(text);
    setMsgs(cur => cur.map((m, i) => i !== msgIndex ? m : {
      ...m,
      memorySuggestions: (m.memorySuggestions || []).map(s => s.id === suggestionId ? { ...s, status: "saved" } : s),
    }));
    showToast(saved ? t("coach.memory.saved") : t("coach.toast.memoryDuplicate"));
  };

  const dismissMemorySuggestion = (msgIndex: number, suggestionId: string) => {
    setMsgs(cur => cur.map((m, i) => i !== msgIndex ? m : {
      ...m,
      memorySuggestions: (m.memorySuggestions || []).map(s => s.id === suggestionId ? { ...s, status: "dismissed" } : s),
    }));
  };

  return (
    <div className="fixed inset-0 bg-page z-50 flex flex-col animate-slide-up">
      <div className="flex justify-between items-center px-2 border-b border-line-subtle flex-shrink-0"
        style={{height:"calc(44px + var(--safe-top))", paddingTop:"var(--safe-top)"}}>
        {viewingClosed ? (
          <div className="flex items-center gap-1 min-w-0">
            <button onClick={() => setShowHistory(true)} aria-label={t("common.back")} className="text-fg-muted hover:text-fg p-1.5"><ArrowLeft size={18}/></button>
            <span className="text-2xs font-bold uppercase tracking-wide"
              style={{ color: viewingClosed === "accepted" ? "#34d399" : "#64748b" }}>
              {t("coach.history.status." + viewingClosed)}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 pl-1.5">
            <CoachAvatar size={15} className="text-accent-fg"/>
            <span className="text-sm font-semibold">{t(reviewing ? "coach.review.title" : "coach.title")}</span>
          </div>
        )}
        <div className="flex items-center gap-0.5">
          {/* Fresh chat from any ongoing conversation: a resumed OPEN trajectory has
              no other way out. Hidden on the untouched initial state (a no-op). */}
          {(viewingClosed !== null || trajectoryId !== null || msgs.length > 1) && (
            <button onClick={startNewChat} aria-label={t("coach.history.startNew")} className="text-fg-muted hover:text-fg p-1.5"><MessageSquarePlus size={17}/></button>
          )}
          <button onClick={onFeedback} aria-label={t("feedback.aria")} className="text-fg-muted hover:text-fg p-1.5"><MessageSquare size={17}/></button>
          <button onClick={() => setShowHistory(true)} aria-label={t("coach.history.aria")} className="text-fg-muted hover:text-fg p-1.5"><History size={17}/></button>
          <button onClick={onClose} aria-label={t("common.close")} className="text-fg-muted hover:text-fg p-1.5"><X size={18}/></button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 max-w-lg w-full mx-auto">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start gap-2"}>
            {/* Avatar on the first bubble of each coach group; a spacer keeps
                follow-up bubbles aligned under it. */}
            {m.role !== "user" && (
              i === 0 || msgs[i - 1]!.role === "user"
                ? <CoachAvatar chip className="w-7 h-7 mt-0.5" size={14}/>
                : <div className="w-7 flex-shrink-0" aria-hidden/>
            )}
            <div className={"rounded-2xl px-3.5 py-2.5 text-sm max-w-[85%] " +
              (m.role === "user"
                ? "whitespace-pre-wrap bg-accent/20 border border-accent/30"
                : "bg-surface border border-line")}>
              {m.role === "user" ? m.text : <CoachText text={m.text} onNavigate={onNavigate}/>}
              {m.sessionCard && (
                <div className="mt-3 pt-3 border-t border-line">
                  <div className="flex items-center gap-2">
                    <span className={"text-xs font-bold uppercase " + m.sessionCard.typeColor}>{m.sessionCard.typeLabel}</span>
                    <span className="text-xs text-fg-faint">{m.sessionCard.date}</span>
                  </div>
                  <p className="text-sm font-semibold text-fg-soft leading-snug mt-0.5">{m.sessionCard.title}</p>
                  <p className="text-xs text-fg-muted mt-0.5">{m.sessionCard.meta}</p>
                </div>
              )}
              {m.proposal && (
                <div className="mt-3 pt-3 border-t border-line space-y-2">
                  {m.proposal.diff.map(w => (
                    <div key={w.weekNumber}>
                      <p className="text-xs font-semibold text-fg-subtle">{t("coach.week", { num: w.weekNumber })}</p>
                      {w.changes.map((c, j) => <p key={j} className="text-xs text-fg-muted">· {c}</p>)}
                    </div>
                  ))}
                  {i === lastProposalIndex && trajectoryId && (
                    applyBlocked ? (
                      <p className="mt-1 text-xs text-warn-bright/90 leading-relaxed">{t("coach.history.planChanged")}</p>
                    ) : (
                      <button onClick={accept} disabled={busy}
                        className="w-full mt-1 bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2 rounded-xl text-sm font-semibold transition-colors">
                        {t("coach.apply")}
                      </button>
                    )
                  )}
                </div>
              )}
              {(m.memorySuggestions || []).filter(s => s.status !== "dismissed").map(s => (
                <div key={s.id} className="mt-3 pt-3 border-t border-line space-y-2">
                  <p className="text-xs font-semibold text-fg-subtle">{t("coach.memory.prompt")}</p>
                  <p className="text-xs text-fg-muted whitespace-pre-wrap">{s.text}</p>
                  {s.status === "saved" ? (
                    <p className="text-xs text-ok-bright">{t("coach.memory.saved")}</p>
                  ) : (
                    <div className="flex gap-2">
                      <button onClick={() => saveMemorySuggestion(i, s.id, s.text)}
                        className="text-xs bg-accent hover:bg-accent-strong text-fg px-2.5 py-1 rounded-lg transition-colors">
                        {t("coach.memory.save")}
                      </button>
                      <button onClick={() => dismissMemorySuggestion(i, s.id)}
                        className="text-xs text-fg-muted hover:text-fg px-2.5 py-1 rounded-lg transition-colors">
                        {t("common.notNow")}
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {m.trajectoryId != null && m.roundIndex != null && (
                flaggedKeys.has(`${m.trajectoryId}:${m.roundIndex}`) ? (
                  <p className="mt-2 text-xs text-fg-faint">{t("coach.flag.thanks")}</p>
                ) : flaggingIndex === i ? (
                  <div className="mt-2 pt-2 border-t border-line space-y-1.5">
                    <textarea value={flagText} onChange={e => setFlagText(e.target.value)}
                      placeholder={t("coach.flag.placeholder")} rows={2} autoFocus
                      className="w-full bg-page/60 border border-line rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-accent-fg placeholder-fg-faint resize-none"/>
                    <div className="flex gap-2">
                      <button onClick={() => submitFlag(m)} disabled={flagBusy || busy || !flagText.trim()}
                        className="text-xs bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg px-2.5 py-1 rounded-lg transition-colors">
                        {t("coach.send")}
                      </button>
                      <button onClick={() => { setFlaggingIndex(-1); setFlagText(""); }} disabled={flagBusy}
                        className="text-xs text-fg-muted hover:text-fg px-2.5 py-1 rounded-lg transition-colors">
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => { setFlaggingIndex(i); setFlagText(""); }}
                    className="mt-2 flex items-center gap-1 text-xs text-fg-faint hover:text-fg-subtle transition-colors">
                    <Flag size={11}/> {t("coach.flag.cta")}
                  </button>
                )
              )}
            </div>
          </div>
        ))}
        {msgs.length === 1 && !busy && !exhausted && !reviewing && trajectoryId === null && viewingClosed === null && (
          <div className="flex flex-wrap gap-2 pt-1">
            {(sessionContext ? COACH_SESSION_EXAMPLE_KEYS : COACH_EXAMPLE_KEYS).map(k => (
              <button key={k} onClick={() => fillInput(t(k))}
                className="text-xs text-fg-subtle bg-surface border border-line hover:border-accent-fg/60 hover:text-fg rounded-full px-3 py-1.5 transition-colors">
                {t(k)}
              </button>
            ))}
          </div>
        )}
        {/* Not gated on the empty state: a resumed conversation (history sheet
            restores msgs.length > 1) must still surface the privacy notice
            until the user dismisses it on this device. */}
        {showDetailNotice && (
          <div className="flex items-start gap-2 text-2xs text-fg-muted bg-surface/60 border border-line/60 rounded-lg px-3 py-2">
            <span className="flex-1">{t("coach.detailNotice.text")}</span>
            <button onClick={dismissDetailNotice}
              className="text-fg-subtle hover:text-fg font-medium shrink-0">
              {t("coach.detailNotice.gotIt")}
            </button>
          </div>
        )}
        {busy && <div className="flex items-center gap-2 text-fg-muted text-xs">
          <CoachAvatar chip className="w-7 h-7" size={14}/>
          <Loader size={14} className="animate-spin"/>
          {t("coach.thinking")}
        </div>}
        <div ref={endRef}/>
      </div>

      <div className="border-t border-line-subtle p-3 flex-shrink-0" style={{paddingBottom:"calc(0.75rem + var(--safe-bottom))"}}>
        <div className="max-w-lg mx-auto flex items-end gap-2 mb-2">
          <div className="flex-1 text-2xs text-fg-faint">
            {/* Children stay in one text flow so the <1>/<3> element indices in the
                dictionary string line up with the two anchors. */}
            <Trans i18nKey="coach.footer">Your coach uses your message, plan, recent runs, and saved memory to answer. See our <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="text-fg-muted hover:text-accent-fg-soft underline underline-offset-2">privacy policy</a> and <a href={DISCLAIMER_URL} target="_blank" rel="noopener noreferrer" className="text-fg-muted hover:text-accent-fg-soft underline underline-offset-2">safety note</a>.</Trans>
            {garminData && <p className="mt-1">{t("coach.garminSource")}</p>}
          </div>
          {usageLoading ? <CoachUsageRingSkeleton/>
            : allowance ? <AllowanceLine allowance={allowance}/>
            : usage && <CoachUsageRing usage={usage}/>}
        </div>
        {viewingClosed ? (
          <div className="max-w-lg mx-auto">
            <p className="text-2xs text-fg-faint mb-2 text-center">{t("coach.history.readOnly")}</p>
            <button onClick={startNewChat}
              className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
              {t("coach.history.startNew")}
            </button>
          </div>
        ) : (
          <>
            {exhausted && allowance ? (
              <p className="max-w-lg mx-auto text-xs text-fg-muted mb-2">
                {t("coach.allowance.exhausted", { day: allowanceResetDay(allowance.resetsAt, currentLocaleTag()) })}
                {onOpenPremium && <>{" "}<button type="button" onClick={onOpenPremium}
                  className="text-accent-fg-soft underline underline-offset-2">{t("coach.allowance.premiumLink")}</button></>}
              </p>
            ) : exhausted && (
              <p className="max-w-lg mx-auto text-2xs text-warn-bright mb-2">{t("coach.usage.limitReached")}</p>
            )}
            <div className="max-w-lg mx-auto flex gap-2">
              <input id="coach-message" name="coach-message" ref={inputRef} aria-label={t("coach.input.aria")} value={input} onChange={e => setInput(e.target.value)} maxLength={4000}
                autoFocus={!!sessionContext}
                disabled={exhausted}
                onKeyDown={e => { if (e.key === "Enter") void send(); }}
                placeholder={trajectoryId ? t("coach.input.placeholderFollowUp") : t("coach.input.placeholder")}
                className="flex-1 bg-surface border border-line rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint disabled:opacity-50"/>
              <button onClick={send} disabled={busy || !input.trim() || exhausted} aria-label={t("coach.send")}
                className="bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg px-4 rounded-xl transition-colors">
                <Send size={16}/>
              </button>
            </div>
          </>
        )}
      </div>

      {showHistory && (
        <CoachHistorySheet currentPlan={plan} onClose={() => setShowHistory(false)} onOpen={openFromHistory} showToast={showToast}/>
      )}
    </div>
  );
}

// One quiet line, not a banner and never red: how many new conversations the week still holds.
function AllowanceLine({ allowance }: { allowance: CoachAllowance }) {
  const { t } = useTranslation();
  return (
    <span className="text-2xs text-fg-faint shrink-0 text-right">
      {t("coach.allowance.left", { count: allowanceLeft(allowance) })}
      {" · "}{t("coach.allowance.resets", { day: allowanceResetDay(allowance.resetsAt, currentLocaleTag()) })}
    </span>
  );
}
