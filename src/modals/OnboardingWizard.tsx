import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, ChevronLeft, ShieldAlert, AlertTriangle, Search, Check, Target, Sparkles, MapPin, Trophy, Navigation, Loader, Bluetooth, Radio } from "lucide-react";
import { INPUT_CLS, DISCLAIMER_VERSION, DISCLAIMER_URL, LIVE_SHARE_KEY } from "../constants";
import { LANGS, setLocale, currentLang, isLangId, type LangId } from "../i18n";
import { AvailabilityEditor } from "../components/AvailabilityEditor";
import { WhyField } from "../components/WhyField";
import { whyNow } from "../utils/why";
import { GoalConfigurator } from "../components/GoalConfigurator";
import { StylePicker } from "../components/StylePicker";
import { runWalkConfig, type RunWalkConfig } from "../utils/runwalk";
import { Chip } from "../components/RaceFilterChips";
import { useNearMeFilter, fmtKm } from "../hooks/useNearMeFilter";
import {
  trainingLevels, isStyleId, isTrainingLevel, recommendStyle, suggestPlanSessions,
  type StyleId, type TrainingLevel,
} from "../utils/planStyles";
import {
  sessionsFromSimple, suggestSimpleAvailability, clampDays, isBand,
  type AvailabilityMode, type DurationBand,
} from "../utils/availability";
import { RaceFormModal } from "./RaceFormModal";
import { AddRaceCard } from "../components/AddRaceCard";
import { Confetti } from "../components/Confetti";
import { HorizonNote } from "../components/HorizonNote";
import { CoachAvatar } from "../components/CoachAvatar";
import { onboardingBuildsPlan, onboardingSteps, type OnboardingStep } from "../utils/onboarding";
import { ReadinessChecklist } from "../components/ReadinessChecklist";
import { ShareLinkPanel } from "../components/ShareLinkPanel";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { useShareLink } from "../hooks/useShareLink";
import { isAndroid, isNative } from "../native";
import { SIGNUP_SOURCES, countSignupSource, type SignupSource } from "../utils/signupSource";
import { RadioRow } from "../components/ui/RowButton";
import { Button } from "../components/ui/Button";
import { useBlePairing, type BleDevice } from "../hooks/useBlePairing";
import { BleScanList } from "../components/BleScanList";
import { RunsWithPicker } from "../components/RunsWithPicker";
import { OnboardingReminderRow } from "../components/OnboardingReminderRow";
import { isRunsWith, isWatchBrand } from "../utils/runsWith";
import { editionLabel, findEdition } from "../utils/races";
import { listKnownRaces } from "../races";
import { peekJoinIntent } from "../utils/landingIntent";
import { countSignupLink, landingLinkType } from "../utils/linkSource";
import { useRaceSearch } from "../hooks/useRaceSearch";
import { ANY_DISTANCE, DEFAULT_FILTERS, RADII, matchingEditions, searchParams } from "../utils/raceFilters";
import type { DistanceRange, RaceFilters } from "../utils/raceFilters";
import { DistanceRangeSlider } from "../components/races/DistanceRangeSlider";
import { deriveAge, tanakaMaxHR } from "../utils/hr";
import { buildPlan } from "../utils/plan";
import type { PlanSessionInput } from "../utils/plan";
import { addDays, ymd, fmt } from "../utils/format";
import { OPEN_BLOCK_WEEKS } from "../utils/openBlocks";
import type { CatalogueEdition, CatalogueRace, GoalKind, HealthAck, HrMethod, Intent, JoinedEdition, OpenTarget, RunsWith, SettingsState, WatchBrand } from "../types";
import { useToday } from "../hooks/useToday";

type OnboardingProgress = Partial<SettingsState>;
type OnboardingCompletePayload = {
  name: string;
  // Null on the live branch, which builds no plan.
  plan: {
    raceDate: string;
    goalSec: string | number;
    distanceKm: string | number;
    raceElevation: number;
    planSessions: PlanSessionInput[];
    targetEditionId: string | null;
    planStyle: StyleId;
    runWalkRunSec: number;
    runWalkWalkSec: number;
    trainingLevel: TrainingLevel | null;
    availabilityMode: AvailabilityMode;
    availDays: number;
    availTime: DurationBand;
    // "block" for the fitness branch: no race, no date, blocks of four weeks.
    goalKind: GoalKind;
    openTarget?: OpenTarget | undefined;
  } | null;
  hr: Pick<SettingsState, "birthYear" | "maxHR" | "restHR"> | null;
  // Set only when a strap was paired here — pairing IS choosing it as the HR
  // source, the same rule the Connections card follows.
  hrMethod: HrMethod | null;
  // "What do you run with?", recorded only: nothing is connected from onboarding.
  runsWith: RunsWith | null;
  watchBrand: WatchBrand | null;
  healthAck: NonNullable<HealthAck>;
  // The live branch's race (a catalogue edition, saved as a participation, never
  // a plan target) and whether the share link already went out.
  live: { editionId: string | null; linkSent: boolean } | null;
};
type OnboardingWizardProps = {
  settings: SettingsState;
  onSaveProgress: (partial: OnboardingProgress, step: number) => void;
  onComplete: (payload: OnboardingCompletePayload) => void;
  addRace: (race: { name?: string; city?: string | null; country?: string | null; lat?: number | null; lng?: number | null; distances?: number[]; url?: string | null }) => Promise<CatalogueRace>;
  addEdition: (edition: { raceSlug: string; date: string; distanceKm: number; elevation: number }) => Promise<CatalogueEdition>;
  refreshCatalogue: () => void | Promise<void>;
  showToast: (msg: string, type?: string) => void;
};

// Guided first-run onboarding; the branch sequence is the pure `onboardingSteps(intent)`. The health & safety step is the
// mandatory gate and the only way in (header "Skip" jumps TO it, never around it); `summary` is an in-memory celebration
// after it. All input is local draft state, committed only via onComplete.
export function OnboardingWizard({settings, onSaveProgress, onComplete, addRace, addEdition, refreshCatalogue, showToast}: OnboardingWizardProps) {
  const { t } = useTranslation();
  // Language: synced preference falling back to the live UI language; a tap
  // switches immediately and persists rc_lang (per-device) so a resumed
  // onboarding and the pre-login screens match. Included in the next progress
  // save so the choice survives a mid-flow refresh.
  const uiLang: LangId = isLangId(settings.language) ? settings.language : currentLang();
  const pickLang = (id: LangId) => { void setLocale(id); onSaveProgress({ language: id }, Math.min(stepIdx, seq.indexOf("health"))); };
  const today = useToday();
  const tomorrow = addDays(today, 1);

  // A group invite carried through sign-up is only peeked here; RunningCoach spends it after onboarding.
  const [invitedEdition] = useState(() => peekJoinIntent()?.editionId ?? null);
  const [intent, setIntent] = useState<Intent>(settings.intent || null); // null | "race" | "fitness"
  const seq = onboardingSteps(intent, { android: isAndroid });

  const [stepIdx, setStepIdx] = useState(() =>
    Math.min(Math.max(0, settings.onboardStep || 0), seq.length - 1));
  const cur = seq[stepIdx] || "welcome";

  // Shared draft — both branches funnel into the same race-shaped fields so the
  // summary and completion read them uniformly (the fitness branch synthesizes a
  // target date + distance + goal when leaving the training step).
  const [name,          setName] = useState(settings.name || "");
  // Never saved with the account: counted once, anonymously, when onboarding completes.
  const [source, setSource] = useState<SignupSource | null>(null);
  // False for a runner who resumed past the question: they were never asked, so they aren't counted.
  const [sourceAsked, setSourceAsked] = useState(cur === "source");
  const counted = useRef(false);
  // Web only, read at mount: the stash is spent as onboarding begins. Android reads Play's referrer at completion.
  const [webLink] = useState(() => (isNative ? null : landingLinkType()));
  const linkCounted = useRef(false);
  const [raceDate,      setRaceDate] = useState(settings.raceDate || "");
  const [distanceKm,    setDist] = useState<string | number>(settings.distanceKm || "");
  const [raceElevation, setElev] = useState<string | number>(settings.raceElevation || 0);
  const [goalSec,       setGoal] = useState<string | number>(settings.goalSec || "");
  const [why,           setWhy]  = useState(settings.raceDate ? whyNow(settings) : "");
  // Its own draft: a reason typed for a race is not carried into training without one.
  const [fitWhy,        setFitWhy] = useState(settings.raceDate ? "" : whyNow(settings));
  // Availability: Simple (day count + duration band, coach places days) is the beginner default; Custom is the exact
  // editor. Both feed the weekly-load meter and resolve to planSessions on save. Drafts start null and track a
  // distance/level-aware suggestion until touched.
  const DEFAULT_SESS = JSON.stringify([{dayOffset:2,minutes:30},{dayOffset:6,minutes:60}]);
  const hasCustomSess = !!settings.planSessions?.length && JSON.stringify(settings.planSessions) !== DEFAULT_SESS;
  // No availabilityMode saved but customized sessions present = progress written
  // by a pre-availability-modes build; resuming in Simple would silently replace
  // those configured days with sessionsFromSimple output on Continue.
  const [availMode, setAvailMode] = useState<AvailabilityMode>(
    settings.availabilityMode === "custom" || (!settings.availabilityMode && hasCustomSess) ? "custom" : "simple");
  const [availDaysDraft, setAvailDays] = useState<number | null>(typeof settings.availDays === "number" ? settings.availDays : null);
  const [availBandDraft, setAvailBand] = useState<DurationBand | null>(isBand(settings.availTime) ? settings.availTime : null);
  const [sessDraft, setSess] = useState<PlanSessionInput[] | null>(hasCustomSess ? settings.planSessions ?? null : null);
  // Methodology style: null = untouched, so the pre-selection tracks the live
  // recommendation while the user edits days/distance; a tap pins the choice.
  const [planStyle,     setPlanStyle] = useState<StyleId | null>(isStyleId(settings.planStyle) ? settings.planStyle : null);
  // Run/Walk ratio ceiling (the style's own control, so it rides the same step).
  const [ratio, setRatio] = useState<RunWalkConfig>(() => runWalkConfig(settings));
  // Self-reported current running volume — the one-question fitness signal
  // that stands in for run history (there is none on a first run).
  const [level, setLevel] = useState<TrainingLevel | null>(
    isTrainingLevel(settings.trainingLevel) ? settings.trainingLevel : null);
  const [targetEditionId, setTargetEditionId] = useState<string | null | undefined>(settings.targetEditionId);
  const [pickedLabel,   setPickedLabel] = useState(() => {
    const e = findEdition(settings.targetEditionId);
    return e ? editionLabel({ name: String(e.name) }, e.edition) : "";
  });

  // Race-picker UI state — same filters as the Races tab's Find panel (text
  // search + event distance band always apply; Near me layers on a one-off
  // geolocation sort/radius), so the two pickers never drift.
  const [query,   setQuery]   = useState("");
  const [manual,  setManual]  = useState(false);
  const [showAddRace, setShowAddRace] = useState(false);
  const [distance, setDistance] = useState<DistanceRange>(ANY_DISTANCE);
  const { nearMe, radius, setRadius, loc, status: locStatus, toggleNearMe } = useNearMeFilter("onboarding_find_near_me");
  const pickerFilters: RaceFilters = { ...DEFAULT_FILTERS, distance, near: nearMe, radius, sort: nearMe ? "distance" : "date" };
  const search = useRaceSearch({ ...searchParams(query, pickerFilters, loc), from: today }, cur === "race" || cur === "liveRace");

  // No-race ("get fit") branch picks. `selKey` tracks the chosen tile (so "5K"
  // and "Just run more" both map to 5 km but stay visually distinct).
  const [fitDist, setFitDist] = useState(5);
  const [selKey,  setSelKey]  = useState("5");

  // Heart rate (optional). Birth year, not age, so it never goes stale.
  const thisYear = Number(today.slice(0, 4));
  const [birthYear, setBirthYear] = useState(String(settings.birthYear || ""));
  const [maxHR,  setMaxHR]  = useState(String(settings.maxHR || ""));
  const [restHR, setRestHR] = useState(String(settings.restHR || 60));
  const [maxHRHint, setMaxHRHint] = useState("");
  // The heart-rate step asks what they run with; a strap on a shell also pairs right here
  // (disclosure-gated, as in Settings). Every other answer is only recorded.
  const [runsWith, setRunsWith] = useState<RunsWith | null>(isRunsWith(settings.runsWith) ? settings.runsWith : null);
  const [watchBrand, setWatchBrand] = useState<WatchBrand | null>(isWatchBrand(settings.watchBrand) ? settings.watchBrand : null);
  const answerRunsWith = (a: RunsWith, b?: WatchBrand) => {
    setRunsWith(a); setWatchBrand(b ?? null);
    onSaveProgress({ runsWith: a, watchBrand: b }, Math.min(stepIdx, seq.indexOf("health")));
  };
  const [sensor, setSensor] = useState<BleDevice | null>(null);
  const [sensorOpen, setSensorOpen] = useState(false);
  const sensorPairing = useBlePairing({
    showToast,
    onPaired: d => { setSensor(d); setSensorOpen(false); },
  });

  // Final step: health & safety screening + disclaimer. The screening answer is GDPR health data: local state only, never
  // persisted; only the acknowledgment (timestamp + disclaimer version) is, via onComplete.
  // Live branch: the per-device share switch (armed by default) and whether the link went out, for Home's race-day card.
  const live = intent === "live";
  const [shareOn, setShareOn] = useState(true);
  const [linkSent, setLinkSent] = useState(false);
  const nextAfter = (key: OnboardingStep) => seq[seq.indexOf(key) + 1]!;

  const [screenApplies, setScreenApplies] = useState<boolean | null>(null); // null | false | true
  const [ackChecked, setAckChecked] = useState(false);
  const [medConfirm, setMedConfirm] = useState(false);
  const flagged  = screenApplies === true;
  const answered = screenApplies !== null;
  const canPassHealth = answered && ackChecked && (!flagged || medConfirm);

  // A skipped setup builds nothing, so the gate is its last step, as on the live branch.
  const buildsPlan = onboardingBuildsPlan({ distanceKm, raceDate, goalKind: intent === "fitness" ? "block" : "race" }, live, today);
  const effectiveDist = intent === "fitness" ? fitDist : distanceKm;
  // Simple-mode day/band, tracking a suggestion until the user pins one.
  const availSuggestion = suggestSimpleAvailability(effectiveDist || 10, level);
  const availDays = availDaysDraft ?? availSuggestion.days;
  const availBand = availBandDraft ?? availSuggestion.band;
  // Custom-mode sessions, tracking the day/duration suggestion until edited.
  const customSessions = sessDraft ?? suggestPlanSessions(effectiveDist || 10, level);
  const planSessions = availMode === "custom" ? customSessions : sessionsFromSimple(availDays, availBand);
  const availMeta = availMode === "custom"
    ? { availabilityMode: "custom" as const, availDays: customSessions.length, availTime: availBand }
    : { availabilityMode: "simple" as const, availDays, availTime: availBand };

  // Age from the HR draft when entered, else settings (resumed onboarding);
  // usually null on a first run since the HR step comes after the style picker.
  const recommendedStyle = recommendStyle({
    intent, planSessions,
    distanceKm: effectiveDist,
    recentRuns: [],
    level,
    age: deriveAge(parseInt(birthYear, 10) || 0),
  });
  const effectiveStyle = planStyle ?? recommendedStyle;
  // The style arrives pre-picked, shown as its own card; the other four open on request.
  const [styleOpen, setStyleOpen] = useState(false);
  const [levelMissingAsked, setLevelMissing] = useState(false);
  const levelMissing = levelMissingAsked && !level;
  const ratioMeta = { runWalkRunSec: ratio.runSec, runWalkWalkSec: ratio.walkSec };

  const trimmedName = name.trim();
  const byN = parseInt(birthYear, 10) || 0;
  const ageN = deriveAge(byN);
  const tanakaMax = ageN != null ? tanakaMaxHR(ageN) : null;

  // Navigate to a step by key. Persisted `onboardStep` is capped at the health
  // gate so `summary` is never persisted — a refresh on it resumes at the gate
  // and the acknowledgment is always captured fresh. `intent` is persisted too
  // so a mid-flow refresh rebuilds the right branch.
  const go = (key: OnboardingStep, partial: OnboardingProgress = {}, nextIntent: Intent = intent) => {
    const ns = onboardingSteps(nextIntent, { android: isAndroid });
    const idx = ns.indexOf(key);
    if (idx < 0) return;
    if (nextIntent !== intent) setIntent(nextIntent);
    if (nextIntent === "fitness" || nextIntent === "live") dropAutoPick();
    if (key === "source") setSourceAsked(true);
    setStepIdx(idx);
    onSaveProgress({...partial, intent: nextIntent}, Math.min(idx, ns.indexOf("health")));
  };
  const back = () => { if (stepIdx > 0) go(seq[stepIdx - 1]!); };
  const skip = () => { dropAutoPick(); go("health"); };
  const answerSource = (s: SignupSource | null) => { setSource(s); go("intent"); };

  const estimateHR = () => {
    if (!tanakaMax) { setMaxHRHint(t("onboarding.hr.enterBirthYear")); return; }
    setMaxHR(String(tanakaMax));
    setRestHR("60");
    setMaxHRHint(t("onboarding.hr.estimated", { max: tanakaMax }));
  };

  // Pick a catalogue edition → autofill the race fields + set it as the training
  // target (mirrors RunningCoach's promoteEdition, but onboarding builds the plan
  // straight away so we set targetEditionId here).
  const [raceTouched, setRaceTouched] = useState(false);
  const [autoPicked, setAutoPicked] = useState(false);
  const pick = (e: JoinedEdition, auto = false) => {
    if (!auto) setRaceTouched(true);
    setAutoPicked(auto);
    setRaceDate(e.edition.date);
    setDist(e.edition.distanceKm);
    setElev(e.edition.elevation || 0);
    setTargetEditionId(e.edition.id);
    setPickedLabel(editionLabel({ name: String(e.name) }, e.edition));
  };
  const clearPick = () => {
    setRaceTouched(true); setAutoPicked(false);
    setPickedLabel(""); setTargetEditionId(undefined);
    setRaceDate(""); setDist(""); setElev(0);
  };
  // Manual edits decouple from the catalogue (no targetEditionId → no auto-detect
  // against a now-irrelevant edition).
  // The invited race (held apart from the race fields) fills them only on the race step of the
  // race branch, while the runner has chosen nothing; any other path never carries it.
  const [invited, setInvited] = useState<JoinedEdition | null>(null);
  const dropAutoPick = () => {
    if (!autoPicked) return;
    setAutoPicked(false); setPickedLabel(""); setTargetEditionId(undefined);
    setRaceDate(""); setDist(""); setElev(0);
  };
  if (invited && cur === "race" && !raceTouched && !autoPicked && !targetEditionId && !raceDate && !distanceKm) pick(invited, true);
  useEffect(() => {
    if (!invitedEdition || settings.targetEditionId) return;
    let alive = true;
    void (async () => {
      const found = await listKnownRaces({ editionIds: [invitedEdition] }).catch(() => []);
      const race = found.find(r => r.editions.some(e => e.id === invitedEdition && e.verified === true));
      const edition = race?.editions.find(e => e.id === invitedEdition);
      if (!alive || !race || !edition || edition.date <= ymd(new Date())) return;
      setInvited({ ...race, raceId: race.id, edition } as JoinedEdition);
    })();
    return () => { alive = false; };
  }, [invitedEdition, settings.targetEditionId]);
  const onManualEdit = () => { if (targetEditionId) { setTargetEditionId(undefined); setPickedLabel(""); } };

  // A race contributed to the catalogue from here becomes the training target:
  // feed it back into the same pick() path. The catalogue is already refreshed by
  // the modal, so findEdition resolves; if it lags, keep the typed values as-is.
  const onRaceCreated = (editionId: string, existing?: boolean) => {
    const j = findEdition(editionId);
    if (j) pick(j);
    setManual(false);
    setShowAddRace(false);
    showToast(t(existing ? "onboarding.race.pickedToast" : "onboarding.race.addedToast"));
  };

  // Leaving the no-race step: a "block" plan has no race and no date, only the
  // distance the blocks build towards. The pace comes from the mid-pack
  // suggestion until runs say otherwise, so a beginner is never asked for a finish time.
  const fitTarget = selKey === "more" ? "healthy" as const : "further" as const;
  const finishTraining = () => {
    setRaceDate(""); setDist(fitDist); setGoal(""); setElev(0); setTargetEditionId(undefined); setPickedLabel("");
    go("week", {raceDate: "", distanceKm: fitDist, goalSec: "", raceElevation: 0, targetEditionId: null, goalKind: "block", openTarget: fitTarget, trainingLevel: level, why: fitWhy.trim(), whyFor: ""});
  };

  // Complete from the summary. HR is included only if the user entered any.
  const complete = () => {
    const healthAck = {v: DISCLAIMER_VERSION, at: new Date().toISOString()};
    if (sourceAsked && !counted.current) { counted.current = true; countSignupSource(source); }
    if (!linkCounted.current) { linkCounted.current = true; countSignupLink(webLink); }
    if (live) {
      try { localStorage.setItem(LIVE_SHARE_KEY, shareOn ? "1" : "0"); } catch { /* quota — non-fatal */ }
      onComplete({name: trimmedName, plan: null, hr: null, hrMethod: null, runsWith: null, watchBrand: null, healthAck,
        live: {editionId: targetEditionId || null, linkSent}});
      return;
    }
    const mhrN = parseInt(maxHR, 10) || 0;
    const hasHR = ageN != null || mhrN > 0;
    const hr = hasHR ? {birthYear: byN, maxHR: mhrN || tanakaMax || 0, restHR: parseInt(restHR, 10) || 60} : null;
    const block = intent === "fitness";
    const plan = {raceDate, goalSec, distanceKm, raceElevation: Number(raceElevation) || 0, planSessions, targetEditionId: targetEditionId || null, planStyle: effectiveStyle, ...ratioMeta, trainingLevel: level, ...availMeta,
      goalKind: block ? "block" as const : "race" as const, ...(block ? {openTarget: fitTarget} : {})};
    onComplete({name: trimmedName, plan, hr, hrMethod: sensor ? "bluetooth" : null, runsWith, watchBrand: runsWith === "watch" ? watchBrand : null, healthAck, live: null});
  };

  // One row per edition that answers the filters (soonest first), as the Races tab's Find does.
  const editionResults = search.races.flatMap(race =>
    matchingEditions(race, pickerFilters, today).filter(e => e.date >= today)
      .map(edition => ({ e: { ...race, raceId: race.id, edition } as JoinedEdition, distKm: race.distKm ?? null })));

  // Plain-language, highest-risk PAR-Q items (placeholder wording — have a
  // qualified professional review before launch).
  const healthItems = [
    t("onboarding.health.item1"),
    t("onboarding.health.item2"),
    t("onboarding.health.item3"),
    t("onboarding.health.item4"),
  ];

  const distOptions = [
    {km: 5,       label: t("onboarding.training.d5.label"),    sub: t("onboarding.training.d5.sub")},
    {km: 10,      label: t("onboarding.training.d10.label"),   sub: t("onboarding.training.d10.sub")},
    {km: 21.0975, label: t("onboarding.training.dHalf.label"), sub: t("onboarding.training.dHalf.sub")},
    {km: 5,       label: t("onboarding.training.dMore.label"), sub: t("onboarding.training.dMore.sub"), key: "more"},
  ];

  return (
    <div className="fixed inset-0 bg-page z-50 flex flex-col animate-view-fade">
      <header className="flex items-center justify-between px-4 border-b border-line-subtle shrink-0"
        style={{height:"calc(44px + var(--safe-top))", paddingTop:"var(--safe-top)"}}>
        <div className="flex items-center gap-2">
          {stepIdx > 0 && (
            <button onClick={back}
              className="flex items-center gap-0.5 text-xs text-fg-muted hover:text-fg transition-colors -ml-1 pr-1">
              <ChevronLeft size={16}/>{t("onboarding.back")}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {seq.map((_, i) => (
            <span key={i}
              className={"h-1.5 rounded-full transition-all " + (i === stepIdx ? "w-5 bg-accent-fg" : "w-1.5 bg-raised")}/>
          ))}
        </div>
        {cur === "health" || cur === "summary" ? (
          <span className="w-8"/>
        ) : (
          // "Skip" the optional setup — but funnel to the mandatory health step
          // rather than out of onboarding, so the gate can't be bypassed.
          <button onClick={skip}
            className="text-xs text-fg-muted hover:text-fg transition-colors">
            {t("onboarding.skip")}
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-sm mx-auto p-5" style={{paddingBottom:"calc(1.25rem + var(--safe-bottom))"}}>
          <p className="text-xs text-fg-faint mb-4">{t("onboarding.stepOf", {step: stepIdx + 1, total: seq.length})}</p>

          {cur === "welcome" && (
            <div className="text-center space-y-5">
              <div className="w-12 h-12 rounded-full bg-accent/15 flex items-center justify-center mx-auto">
                <Activity size={22} className="text-accent-fg"/>
              </div>
              <div>
                <p className="font-bold text-lg">{t("onboarding.welcome.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.welcome.subtitle")}</p>
              </div>
              <ul className="text-left space-y-2.5 bg-surface rounded-2xl p-4">
                {[
                  {Icon: Target, text: t("onboarding.welcome.featurePlan")},
                  {Icon: MapPin, text: t("onboarding.welcome.featureGps")},
                  {Icon: Radio, text: t("onboarding.welcome.featureLive"), live: true},
                  {Icon: Trophy, text: t("onboarding.welcome.featureBadges")},
                ].map(({Icon, text, live: isLive}, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm text-fg-subtle">
                    <Icon size={16} className={(isLive ? "text-ok-bright" : "text-accent-fg") + " shrink-0 mt-0.5"}/>{text}
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("settings.language.label")}>
                {LANGS.map(l => (
                  <button key={l.id} type="button" onClick={() => pickLang(l.id)}
                    role="radio" aria-checked={uiLang === l.id}
                    className={"py-2 rounded-xl text-sm font-semibold transition-colors " +
                      (uiLang === l.id ? "bg-accent text-fg" : "bg-surface border border-line hover:bg-raised text-fg-soft")}>
                    {l.label}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <input autoFocus type="text" value={name} maxLength={40}
                  onChange={e => setName(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") go("source", {name: trimmedName}); }}
                  placeholder={t("onboarding.welcome.namePlaceholder")}
                  className="w-full bg-surface border border-line rounded-xl p-3 text-sm text-fg text-center focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
                <button onClick={() => go("source", {name: trimmedName})}
                  className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                  {t("onboarding.getStarted")}
                </button>
              </div>
            </div>
          )}

          {cur === "source" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.source.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.source.subtitle")}</p>
              </div>
              <div className="space-y-2" role="radiogroup" aria-label={t("onboarding.source.title")}>
                {SIGNUP_SOURCES.map(s => (
                  <RadioRow key={s} title={t("onboarding.source.options." + s)} checked={source === s} onClick={() => answerSource(s)}/>
                ))}
              </div>
              <Button variant="ghost" fullWidth onClick={() => answerSource(null)}>{t("onboarding.source.skip")}</Button>
            </div>
          )}

          {cur === "intent" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{trimmedName ? t("onboarding.intent.titleNamed", {name: trimmedName}) : t("onboarding.intent.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.intent.subtitle")}</p>
              </div>
              <div className="space-y-3">
                <button onClick={() => go("race", {}, "race")}
                  className="w-full text-left bg-surface rounded-2xl p-4 border border-line hover:border-accent-fg/60 transition-colors flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-accent/15 flex items-center justify-center shrink-0">
                    <Trophy size={20} className="text-accent-fg"/>
                  </div>
                  <div>
                    <p className="font-semibold">{t("onboarding.intent.race.title")}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{t("onboarding.intent.race.sub")}</p>
                  </div>
                </button>
                <button onClick={() => go("training", {}, "fitness")}
                  className="w-full text-left bg-surface rounded-2xl p-4 border border-line hover:border-accent-fg/60 transition-colors flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-accent/15 flex items-center justify-center shrink-0">
                    <Sparkles size={20} className="text-accent-fg"/>
                  </div>
                  <div>
                    <p className="font-semibold">{t("onboarding.intent.fitness.title")}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{t("onboarding.intent.fitness.sub")}</p>
                  </div>
                </button>
                <button onClick={() => go("liveRace", {}, "live")}
                  className="w-full text-left bg-ok/5 rounded-2xl p-4 border border-ok/40 hover:border-ok-bright/70 transition-colors flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-ok/15 flex items-center justify-center shrink-0">
                    <Radio size={20} className="text-ok-fg"/>
                  </div>
                  <div>
                    <p className="font-semibold">{t("onboarding.intent.live.title")}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{t("onboarding.intent.live.sub")}</p>
                  </div>
                </button>
              </div>
            </div>
          )}

          {(cur === "race" || cur === "liveRace") && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t(live ? "onboarding.liveRace.title" : "onboarding.race.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t(live ? "onboarding.liveRace.subtitle" : "onboarding.race.subtitle")}</p>
              </div>

              {pickedLabel ? (
                <div className="bg-surface rounded-2xl p-4 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-ok/15 flex items-center justify-center shrink-0">
                    <Check size={18} className="text-ok-bright"/>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold truncate">{pickedLabel}</p>
                    <p className="text-xs text-fg-muted">{fmt.date(raceDate) + " · " + distanceKm + " km" + (raceElevation ? " · +" + raceElevation + "m" : "")}</p>
                  </div>
                  <button onClick={clearPick} className="text-xs text-fg-muted hover:text-fg shrink-0">{t("onboarding.race.change")}</button>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="relative">
                      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-faint"/>
                      <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t("onboarding.race.searchPlaceholder")}
                        className={INPUT_CLS + " pl-9"}/>
                    </div>
                    <DistanceRangeSlider value={distance} onChange={setDistance}/>
                    <div className="flex gap-1.5 flex-wrap items-center">
                      <button onClick={toggleNearMe} disabled={locStatus === "locating"}
                        className={"inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors border disabled:opacity-60 " +
                          (nearMe ? "bg-accent text-fg border-accent" : "bg-surface text-fg-subtle border-line hover:border-line-hover")}>
                        {locStatus === "locating" ? <Loader size={13} className="animate-spin"/> : <Navigation size={13}/>}
                        {t("races.find.nearMe")}
                      </button>
                      {nearMe && <span className="text-2xs text-fg-faint mx-1">{t("races.find.within")}</span>}
                      {nearMe && RADII.map(r => <Chip key={r} active={radius === r} onClick={() => setRadius(r)}>{r} km</Chip>)}
                    </div>
                    {locStatus === "denied" && (
                      <p className="text-xs text-danger-fg">{t("races.find.locationDenied")}</p>
                    )}
                  </div>
                  {search.status === "loading" && (
                    <p className="text-xs text-fg-faint flex items-center gap-1.5"><Loader size={12} className="animate-spin"/>{t("races.find.searching")}</p>
                  )}
                  {search.status === "error" && (
                    <p className="text-xs text-fg-muted">{t("races.find.searchFailed")}{" "}
                      <button onClick={search.retry} className="text-accent-fg font-semibold">{t("races.find.retry")}</button></p>
                  )}
                  {search.status === "ready" && editionResults.length === 0 && (
                    <p className="text-xs text-fg-faint">{nearMe ? t("races.find.noneInRadius", { radius }) : t("races.find.noMatch")}</p>
                  )}
                  {search.status === "ready" && editionResults.length > 0 && (
                    <div className="space-y-2 max-h-72 overflow-y-auto">
                      {editionResults.map(({ e, distKm }) => (
                        <button key={e.edition.id} onClick={() => pick(e)}
                          className="w-full text-left bg-surface rounded-xl border border-line px-4 py-3 hover:border-accent-fg/50 transition-colors">
                          <p className="font-semibold truncate">{String(e.name)}</p>
                          <p className="text-xs text-fg-muted">{[e.city, e.country].filter(Boolean).join(", ") + " · " + fmt.date(e.edition.date) + " · " + e.edition.distanceKm + " km"}
                            {distKm != null && " · " + t("races.card.away", { dist: fmtKm(distKm * 1000) })}</p>
                        </button>
                      ))}
                      {search.hasMore && (
                        <button onClick={search.loadMore} disabled={search.loadingMore}
                          className="w-full py-2.5 rounded-xl border border-dashed border-line-strong text-sm font-semibold text-fg-subtle disabled:opacity-60">
                          {search.loadingMore ? t("races.find.searching") : t("races.find.loadMore")}
                        </button>
                      )}
                    </div>
                  )}

                  {/* A participation is keyed by its catalogue edition, so the live
                      branch has no "just for myself" entry: adding the race is the way. */}
                  <AddRaceCard onClick={() => setShowAddRace(true)} subtitle={t(live ? "onboarding.liveRace.addSubtitle" : "onboarding.race.addSubtitle")}>
                    {live ? null : !manual ? (
                      <button onClick={() => setManual(true)} className="text-xs text-fg-muted hover:text-fg-soft transition-colors">
                        {t("onboarding.race.manualLink")}
                      </button>
                    ) : (
                      <div className="space-y-4 pt-1">
                        <div>
                          <label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.race.dateLabel")}</label>
                          <input type="date" value={raceDate} min={tomorrow} onChange={e => { setRaceDate(e.target.value); onManualEdit(); }}
                            className="w-full bg-surface border border-line rounded-xl p-3 text-fg text-sm focus:outline-none focus:border-accent-fg"/>
                        </div>
                        <div>
                          <label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.race.distanceLabel")}</label>
                          <input type="number" min="1" max="200" step="0.1" value={distanceKm} placeholder={t("onboarding.race.distancePlaceholder")}
                            onChange={e => { const n = parseFloat(e.target.value); setDist(isNaN(n) ? "" : n); onManualEdit(); }}
                            className="w-full bg-surface border border-line rounded-xl p-3 text-fg text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
                        </div>
                        <div>
                          <label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.race.elevationLabel")}</label>
                          <input type="number" min="0" max="10000" step="10" value={raceElevation} placeholder="0"
                            onChange={e => { const v = e.target.value; setElev(v === "" ? "" : Math.max(0, parseInt(v, 10) || 0)); onManualEdit(); }}
                            className="w-full bg-surface border border-line rounded-xl p-3 text-fg text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
                          <p className="text-fg-faint text-xs mt-1">{t("onboarding.race.elevationHint")}</p>
                        </div>
                      </div>
                    )}
                  </AddRaceCard>
                </>
              )}

              {live ? (
                <div className="space-y-3">
                  {pickedLabel && <p className="text-xs text-fg-muted">{t("onboarding.liveRace.savedNote")}</p>}
                  <button onClick={() => go(nextAfter("liveRace"), {targetEditionId: targetEditionId || null})} disabled={!targetEditionId}
                    className="w-full bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                    {t("onboarding.continue")}
                  </button>
                  <button onClick={() => { clearPick(); go(nextAfter("liveRace"), {targetEditionId: null}); }}
                    className="w-full text-xs text-fg-muted hover:text-fg-soft transition-colors">
                    {t("onboarding.liveRace.noRace")}
                  </button>
                </div>
              ) : (
                <>
                  {raceDate && raceDate <= today && <p role="alert" className="text-warn-fg text-xs">{t("onboarding.race.dateInPast")}</p>}
                  <button onClick={() => go("raceGoal", {raceDate, distanceKm, raceElevation: Number(raceElevation) || 0, targetEditionId: targetEditionId ?? null})} disabled={!raceDate || raceDate <= today || !distanceKm}
                    className="w-full bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                    {t("onboarding.continue")}
                  </button>
                </>
              )}
            </div>
          )}

          {cur === "liveReady" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.liveReady.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.liveReady.subtitle")}</p>
              </div>
              <ReadinessChecklist/>
              <button onClick={() => go(nextAfter("liveReady"))}
                className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "liveLink" && (
            <LiveLinkStep shareOn={shareOn} onShareOn={setShareOn} onSent={() => setLinkSent(true)}
              showToast={showToast} onContinue={() => go(nextAfter("liveLink"))}/>
          )}

          {cur === "raceGoal" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.raceGoal.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.raceGoal.subtitle")}</p>
              </div>
              <LevelTiles value={level} onChange={setLevel} missing={levelMissing}/>
              <GoalConfigurator distanceKm={distanceKm} goalSec={goalSec} onChange={setGoal}/>
              <WhyField value={why} onChange={setWhy} race/>
              <button onClick={() => (level ? go("week", {goalSec, trainingLevel: level, why: why.trim(), whyFor: raceDate}) : setLevelMissing(true))}
                className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "training" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.training.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.training.subtitle")}</p>
              </div>
              <LevelTiles value={level} onChange={setLevel} missing={levelMissing}/>
              <div>
                <label className="text-xs text-fg-muted block mb-2">{t("onboarding.training.buildLabel")}</label>
                <div className="grid grid-cols-2 gap-2">
                  {distOptions.map(o => {
                    const id = o.key || String(o.km);
                    const selected = (selKey === id);
                    return (
                      <button key={id} onClick={() => { setSelKey(id); setFitDist(o.km); }}
                        className={"text-left rounded-xl border p-3 transition-colors " + (selected
                          ? "bg-accent/15 border-accent/60"
                          : "bg-surface border-line hover:border-line-strong")}>
                        <p className="font-semibold text-sm">{o.label}</p>
                        <p className="text-xs text-fg-muted">{o.sub}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
              <WhyField value={fitWhy} onChange={setFitWhy} race={false}/>
              <button onClick={() => (level ? finishTraining() : setLevelMissing(true))}
                className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "week" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.week.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.week.subtitle")}</p>
              </div>
              <AvailabilityStep mode={availMode} setMode={setAvailMode} days={availDays} band={availBand}
                sessions={customSessions} distanceKm={effectiveDist} trainingLevel={level}
                onDaysChange={n => setAvailDays(clampDays(n))} onBandChange={setAvailBand} onSessionsChange={setSess}/>
              <div>
                <label className="text-xs text-fg-muted block mb-2">{t("onboarding.styleLabel")}</label>
                <StylePicker value={effectiveStyle} onChange={setPlanStyle} recommended={recommendedStyle}
                  runWalk={ratio} onRunWalkChange={setRatio} onlyPicked={!styleOpen}/>
                {!styleOpen && (
                  <button type="button" onClick={() => setStyleOpen(true)}
                    className="mt-2 text-sm font-semibold text-accent-fg-soft hover:text-accent-fg underline underline-offset-2">
                    {t("onboarding.week.changeStyle")}
                  </button>
                )}
              </div>
              <button onClick={() => go("hr", {planSessions, planStyle: effectiveStyle, ...ratioMeta, trainingLevel: level, ...availMeta})}
                className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "hr" && (
            <div className="space-y-5">
              <div>
                <p className="font-bold text-lg">{t("onboarding.hr.title")}</p>
                <p className="text-sm text-fg-muted mt-1">{t("onboarding.hr.subtitle")}</p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div><label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.hr.birthYear")}</label>
                  <input type="number" min={thisYear - 90} max={thisYear - 10} placeholder="1990" value={birthYear} onChange={e => setBirthYear(e.target.value)} className={INPUT_CLS}/></div>
                <div><label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.hr.maxHR")}</label>
                  <input type="number" min="100" max="230" placeholder={t("onboarding.hr.autoPlaceholder")} value={maxHR} onChange={e => setMaxHR(e.target.value)} className={INPUT_CLS}/></div>
                <div><label className="text-xs text-fg-muted block mb-1.5">{t("onboarding.hr.restHR")}</label>
                  <input type="number" min="30" max="120" placeholder="60" value={restHR} onChange={e => setRestHR(e.target.value)} className={INPUT_CLS}/></div>
              </div>

              <div className="bg-surface rounded-2xl p-3 space-y-3">
                <p className="text-sm font-semibold text-fg-soft">{t("runsWith.title")}</p>
                <RunsWithPicker answer={runsWith ?? undefined} brand={watchBrand ?? undefined} from="onboarding" onAnswer={answerRunsWith}/>
                {runsWith === "strap" && isNative && (
                  sensor ? (
                    <p className="text-xs text-ok-fg flex items-center gap-1.5">
                      <Check size={13} className="shrink-0"/>{t("onboarding.hr.sensorPaired", { name: sensor.name })}
                    </p>
                  ) : sensorOpen ? (
                    <BleScanList pairing={sensorPairing}/>
                  ) : (
                    <button type="button" onClick={() => { setSensorOpen(true); sensorPairing.startScan(); }}
                      className="w-full py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 transition-colors">
                      <Bluetooth size={15}/>{t("onboarding.hr.sensorCta")}
                    </button>
                  )
                )}
                {runsWith === "strap" && !isNative && <p className="text-xs text-fg-muted">{t("runsWith.paths.appBle")}</p>}
                {(runsWith === "phone" || runsWith === "none") && <p className="text-xs text-fg-muted">{t("runsWith.paths.nothing")}</p>}
                {runsWith === "watch" && watchBrand && <p className="text-xs text-fg-muted">{t("runsWith.afterPlan")}</p>}
              </div>

              <div>
                {!(parseInt(maxHR, 10) || 0) && (
                  <button type="button" onClick={estimateHR}
                    className="text-xs text-info-fg hover:text-info-fg-pale underline underline-offset-2 transition-colors">
                    {t("onboarding.hr.dontKnow")}
                  </button>
                )}
                {maxHRHint && <p className="text-xs text-fg-faint mt-1.5">{maxHRHint}</p>}
              </div>

              <button onClick={() => go("health")}
                className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "health" && (
            <div className="space-y-5">
              <div className="text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-accent/15 flex items-center justify-center mx-auto">
                  <ShieldAlert size={22} className="text-accent-fg"/>
                </div>
                <div>
                  <p className="font-bold text-lg">{t("onboarding.health.title")}</p>
                  <p className="text-sm text-fg-muted mt-1">{t("onboarding.health.subtitle")}</p>
                </div>
              </div>

              <div className="bg-surface rounded-2xl p-4 space-y-3">
                <p className="text-sm text-fg-soft">{t("onboarding.health.question")}</p>
                <ul className="space-y-1.5">
                  {healthItems.map((item, i) => (
                    <li key={i} className="flex gap-2 text-xs text-fg-muted">
                      <span className="text-accent-fg shrink-0">•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  {[{v:false, l:t("onboarding.health.no")}, {v:true, l:t("onboarding.health.yes")}].map(opt => (
                    <button key={opt.l} onClick={() => setScreenApplies(opt.v)}
                      className={"py-2.5 rounded-xl border text-sm font-semibold transition-colors " + (
                        screenApplies === opt.v
                          ? (opt.v ? "bg-danger/15 border-danger/50 text-danger-fg-soft" : "bg-ok/15 border-ok/50 text-ok-fg")
                          : "bg-raised border-line-strong text-fg-muted hover:text-fg-soft")}>
                      {opt.l}
                    </button>
                  ))}
                </div>
              </div>

              {flagged && (
                <div className="rounded-2xl border border-danger/40 bg-danger/10 p-4 space-y-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={18} className="text-danger-fg shrink-0 mt-0.5"/>
                    <div>
                      <p className="text-sm font-semibold text-danger-fg-pale">{t("onboarding.health.doctorTitle")}</p>
                      <p className="text-xs text-danger-fg-pale/80 mt-1">{t("onboarding.health.doctorBody")}</p>
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={medConfirm} onChange={e => setMedConfirm(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-accent shrink-0"/>
                    <span className="text-xs text-danger-fg-pale">{t("onboarding.health.doctorConfirm")}</span>
                  </label>
                </div>
              )}

              {/* Medical / liability disclaimer — PLACEHOLDER copy, pending review
                  by a qualified lawyer before launch. Do not treat as final. */}
              <div className="bg-surface rounded-2xl p-4 space-y-3">
                <p className="text-sm font-semibold text-fg-soft">{t("onboarding.health.disclaimerTitle")}</p>
                <p className="text-xs text-fg-muted leading-relaxed">{t("onboarding.health.disclaimerBody")}</p>
                <a href={DISCLAIMER_URL} target="_blank" rel="noopener noreferrer"
                  className="inline-block text-xs text-accent-fg hover:text-accent-fg-soft">
                  {t("onboarding.health.readFull")}
                </a>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input type="checkbox" checked={ackChecked} onChange={e => setAckChecked(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded accent-accent shrink-0"/>
                  <span className="text-xs text-fg-soft">{t("onboarding.health.ack")}</span>
                </label>
              </div>

              <button onClick={() => (buildsPlan ? go("summary") : complete())} disabled={!canPassHealth}
                className="w-full bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                {t("onboarding.continue")}
              </button>
            </div>
          )}

          {cur === "summary" && (() => {
            // A fitness runner's plan is blocks of a set length, not a count of weeks to a race.
            const block = intent === "fitness";
            const preview = block ? null : buildPlan(raceDate, goalSec, planSessions, distanceKm, raceElevation, {style: effectiveStyle, level, runWalk: ratioMeta, recovery: true, startNow: true});
            // Through the race week: the recovery after it isn't training to count.
            const weeks = block ? OPEN_BLOCK_WEEKS : preview?.weeks?.filter(w => w.phase !== "RECOVERY" && !w.leadIn).length || 0;
            const label = pickedLabel || (intent === "fitness" ? t("onboarding.summary.fallbackFitness") : t("onboarding.summary.fallbackRace"));
            return (
              <div className="space-y-5 text-center">
                <Confetti/>
                <div className="w-12 h-12 rounded-full bg-ok/15 flex items-center justify-center mx-auto animate-pop">
                  <Check size={24} className="text-ok-bright"/>
                </div>
                <div>
                  <p className="font-bold text-lg">{trimmedName ? t("onboarding.summary.titleNamed", {name: trimmedName}) : t("onboarding.summary.title")}</p>
                  <p className="text-sm text-fg-muted mt-1">{t("onboarding.summary.subtitle")}</p>
                </div>
                <div className="bg-surface rounded-2xl p-4 space-y-3 text-left">
                  <div className="flex items-center gap-3">
                    <Target size={18} className="text-accent-fg shrink-0"/>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{label}</p>
                      <p className="text-xs text-fg-muted">{block ? t("onboarding.summary.metaBlock", {km: distanceKm}) : t("onboarding.summary.meta", {km: distanceKm, date: fmt.date(raceDate)})}</p>
                    </div>
                  </div>
                  <div className="border-t border-line/50 pt-3 grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xl font-bold text-accent-fg-soft">{weeks}</p>
                      <p className="text-xs text-fg-muted">{t(block ? "onboarding.summary.blockWeeks" : "onboarding.summary.weekPlan")}</p>
                    </div>
                    <div>
                      <p className="text-xl font-bold text-accent-fg-soft">{planSessions.length}</p>
                      <p className="text-xs text-fg-muted">{t("onboarding.summary.sessionsPerWeek")}</p>
                    </div>
                  </div>
                </div>
                {preview?.horizon && (
                  <HorizonNote horizon={preview.horizon}
                    onAddDays={layout => { setAvailMode("custom"); setSess(layout); }}
                    onGoal={sec => setGoal(sec)}/>
                )}
                {/* The one place onboarding signposts the coach. Teaching by
                    example (phrases a runner would actually type) rather than by
                    feature list, and the propose-and-confirm guarantee, which is
                    otherwise only discoverable by opening the chat. */}
                <div className="bg-surface rounded-2xl p-4 space-y-3 text-left">
                  <div className="flex items-center gap-2.5">
                    <CoachAvatar chip size={15} className="w-7 h-7"/>
                    <p className="text-sm font-semibold">{t("onboarding.summary.coach.title")}</p>
                  </div>
                  <div className="space-y-1.5">
                    {(["ex1", "ex2", "ex3"] as const).map(k => (
                      <p key={k} className="text-xs text-fg-subtle bg-page border border-line rounded-lg px-2.5 py-1.5">
                        {t("onboarding.summary.coach." + k)}
                      </p>
                    ))}
                  </div>
                  <p className="text-xs text-info-fg">{t("onboarding.summary.coach.guarantee")}</p>
                </div>
                <OnboardingReminderRow settings={settings}
                  saveSettings={next => onSaveProgress({ sessionReminders: next.sessionReminders }, Math.min(stepIdx, seq.indexOf("health")))}/>
                <button onClick={complete}
                  className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
                  {t("onboarding.getStarted")}
                </button>
              </div>
            );
          })()}
        </div>
      </div>

      {showAddRace && <RaceFormModal
        addRace={addRace} addEdition={addEdition}
        onContributed={refreshCatalogue} showToast={showToast}
        prefill={{date: raceDate, distanceKm, elevation: Number(raceElevation) || 0}}
        onCreated={onRaceCreated}
        onClose={() => setShowAddRace(false)}/>}
    </div>
  );
}

// The live branch's link step. Its own component so the link is only fetched
// once someone reaches it. Creating needs no confirm: this screen is the
// explanation the recorder's confirm otherwise carries.
function LiveLinkStep({ shareOn, onShareOn, onSent, showToast, onContinue }: {
  shareOn: boolean; onShareOn: (on: boolean) => void; onSent: () => void;
  showToast: (msg: string, type?: string) => void; onContinue: () => void;
}) {
  const { t } = useTranslation();
  const link = useShareLink(showToast, "onboarding");
  return (
    <div className="space-y-5">
      <div>
        <p className="font-bold text-lg">{t("onboarding.liveLink.title")}</p>
        <p className="text-sm text-fg-muted mt-1">{t("onboarding.liveLink.subtitle")}</p>
      </div>
      <ShareLinkPanel link={link} active={shareOn} confirmCreate={false} onSent={onSent}/>
      <div className="rounded-2xl border border-dashed border-line bg-backdrop/40 p-3 space-y-1">
        <p className="text-2xs uppercase tracking-widest text-fg-faint">{t("onboarding.liveLink.previewLabel")}</p>
        <p className="text-sm font-semibold text-fg-soft">{t("onboarding.liveLink.previewTitle")}</p>
        <p className="text-xs text-fg-muted">{t("onboarding.liveLink.previewBody")}</p>
      </div>
      <div className="bg-surface rounded-2xl p-3 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">{t("onboarding.liveLink.toggleTitle")}</p>
          <p className="text-xs text-fg-muted">{t("onboarding.liveLink.toggleSub")}</p>
        </div>
        <ToggleSwitch on={shareOn} onToggle={() => onShareOn(!shareOn)} label={t("onboarding.liveLink.toggleTitle")}/>
      </div>
      <p className="text-xs text-fg-faint">{t("liveShare.toggle.hint")}</p>
      <button onClick={onContinue}
        className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
        {t("onboarding.continue")}
      </button>
    </div>
  );
}

// The one-question fitness signal ("How much do you run right now?"), shared
// by both intent branches. Optional — the flow never blocks on it; unanswered
// just means the style recommendation stays history-free conservative.
function LevelTiles({ value, onChange, missing = false }: { value: TrainingLevel | null; onChange: (l: TrainingLevel) => void; missing?: boolean }) {
  const { t } = useTranslation();
  return (
    <div>
      <label className="text-xs text-fg-muted block mb-2">{t("onboarding.level.label")}</label>
      {missing && <p role="alert" className="text-xs text-danger-fg-soft mb-2">{t("onboarding.level.missing")}</p>}
      <div className="grid grid-cols-2 gap-2">
        {trainingLevels().map(l => (
          <button key={l.id} onClick={() => onChange(l.id)}
            className={"text-left rounded-xl border p-3 transition-colors " + (value === l.id
              ? "bg-accent/15 border-accent/60"
              : "bg-surface border-line hover:border-line-strong")}>
            <p className="font-semibold text-sm">{l.label}</p>
            <p className="text-xs text-fg-muted">{l.sub}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

// Availability picker for onboarding: a Simple/Custom toggle above the shared
// AvailabilityEditor (day count + duration band, or exact days, with a weekly-load
// meter). Mirrors the Plan page's edit screen so the two never drift.
type AvailabilityStepProps = {
  mode: AvailabilityMode; setMode: (m: AvailabilityMode) => void;
  days: number; band: DurationBand; sessions: PlanSessionInput[]; distanceKm: number | string;
  trainingLevel?: unknown | undefined;
  onDaysChange: (n: number) => void; onBandChange: (b: DurationBand) => void; onSessionsChange: (s: PlanSessionInput[]) => void;
};

function AvailabilityStep({ mode, setMode, days, band, sessions, distanceKm, trainingLevel, onDaysChange, onBandChange, onSessionsChange }: AvailabilityStepProps) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="flex items-center justify-between mb-2 gap-2">
        <label className="text-xs text-fg-muted">{t("onboarding.daysLabel")}</label>
        <div className="flex bg-surface rounded-lg p-0.5 gap-0.5 flex-shrink-0">
          {(["simple", "custom"] as AvailabilityMode[]).map(m => (
            <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m}
              className={"px-3 py-1 rounded-md text-xs font-semibold transition-colors " +
                (mode === m ? "bg-accent text-on-accent" : "text-fg-muted hover:text-fg-soft")}>
              {t("plan.avail.mode." + m)}
            </button>
          ))}
        </div>
      </div>
      <AvailabilityEditor mode={mode} days={days} band={band} sessions={sessions} distanceKm={distanceKm}
        trainingLevel={trainingLevel}
        onDaysChange={onDaysChange} onBandChange={onBandChange} onSessionsChange={onSessionsChange}/>
    </div>
  );
}
