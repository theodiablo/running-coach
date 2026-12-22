import { useMemo, useState } from "react";
import { useTranslation, Trans } from "react-i18next";
import type { TFunction } from "i18next";
import { Share2, Sparkles, TrendingUp } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, CartesianGrid, ReferenceLine } from "recharts";
import { VERT_COST } from "../constants";
import { fmt, weekKey, weekStart, ymd } from "../utils/format";
import { effectiveMaxHR } from "../utils/hr";
import { riegel, bestEffortAnchor, hrModelAnchor, hrModelUsable, hrModelBlocker, hrModelGap } from "../utils/predictions";
import { raceTargets, goalGap } from "../utils/raceTargets";
import { findEdition } from "../utils/races";
import { PredictionsInfo } from "../components/PredictionsInfo";
import { PeriodCompareCard } from "../components/PeriodCompareCard";
import { PbProgressionCard } from "../components/PbProgressionCard";
import { YearInReviewCard } from "../components/YearInReviewCard";
import { HRZonesCard } from "../components/HRZonesCard";
import { StretchStatsCard } from "../components/StretchStatsCard";
import type { StretchLogEntry } from "../utils/stretchSuggest";
import { isCrossTraining } from "../types";
import { canShareImage } from "../share/shareImage";
import type { MomentEntry, ShareMoment } from "../share/moments";
import { allTimeStats } from "../utils/yearStats";
import { planPhase } from "../utils/planPhase";
import { yearInReviewWindow, yearReview } from "../utils/yearReview";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Disclosure } from "../components/ui/Disclosure";
import { Notice } from "../components/ui/Notice";
import { RowButton } from "../components/ui/RowButton";
import { Segmented } from "../components/ui/Segmented";
import { Tag } from "../components/ui/Tag";
import type { Plan, RacesState, Run, SettingsState } from "../types";
import { dayStart, useToday } from "../hooks/useToday";

type StatsViewProps = {
  runs: Run[];
  settings: SettingsState;
  races?: RacesState | null | undefined;
  plan?: Plan | null | undefined;
  goTab?: ((tab: string) => void) | undefined;
  isPremium?: boolean | undefined;
  stretchLog?: StretchLogEntry[] | undefined;
  openShareMoment?: ((moment: ShareMoment, entry: MomentEntry) => void) | undefined;
  openYearStory?: ((year: number) => void) | undefined;
};
type StatCard = { l: string; v: string; s: string; c: string };
const PERIODS = ["4w", "12w", "all"] as const;
type Period = typeof PERIODS[number];
type Windowed = StatsViewProps & { period: Period };

// Whole Mon-Sun weeks, this one included, so the oldest weekly bar is never a partial week.
function periodRuns<T extends { date: string }>(items: T[], period: Period, today: string): T[] {
  if (period === "all") return items;
  const cut = weekStart(dayStart(today));
  cut.setDate(cut.getDate() - 7 * ((period === "4w" ? 4 : 12) - 1));
  const from = ymd(cut);
  return items.filter(r => r.date >= from);
}

// Totals and the weekly bars lead; everything that takes explaining sits behind its own heading.
export function StatsView(props: StatsViewProps) {
  const { t } = useTranslation();
  const { runs, settings } = props;
  // One window for the whole screen: two selectors let the totals and the predictions disagree.
  const [period, setPeriod] = useState<Period>("12w");
  return (
    <div className="max-w-lg mx-auto pb-4 space-y-4">
      <div className="px-4 pt-6 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{t("progress.stats.title")}</h2>
          {props.openShareMoment && canShareImage() && allTimeStats(runs).km > 0 && (
            <Button variant="secondary" size="lg" iconOnly aria-label={t("shareCard.stats.openLabel")}
              onClick={() => props.openShareMoment?.({ kind: "stats", runs, today: ymd(new Date()) }, "stats")}>
              <Share2 size={16} aria-hidden />
            </Button>
          )}
        </div>
        {runs.length > 0 && (
          <Segmented variant="track" label={t("progress.stats.periodLabel")} value={period} onChange={setPeriod}
            options={PERIODS.map(value => ({ value, label: t("progress.stats.period." + value) }))}/>
        )}
      </div>
      <YearStoryRow {...props}/>
      <Overview runs={runs} settings={settings} stretchLog={props.stretchLog} plan={props.plan} races={props.races} period={period}/>
      {props.isPremium && runs.length > 0 && (
        <>
          <div className="px-4"><PeriodCompareCard runs={runs}/></div>
          <div className="px-4"><PbProgressionCard runs={runs}/></div>
          <div className="px-4"><YearInReviewCard runs={runs}/></div>
        </>
      )}
      <RacePredictions {...props} period={period}/>
      {runs.length > 0 && effectiveMaxHR(settings) - (settings.restHR || 60) > 0 && <Disclosure className="px-4" title={t("progress.zones.title")}><HRZonesCard runs={runs} settings={settings}/></Disclosure>}
    </div>
  );
}

// Dec 1 to Jan 31 only: the story of the year just ended (or ending), for anyone with enough runs in it.
function YearStoryRow({ runs, races, stretchLog, openYearStory }: StatsViewProps) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const year = yearInReviewWindow(today);
  const ready = useMemo(() => year != null && !!yearReview({ runs, participations: races?.participations || [], stretch: stretchLog ?? null, year, today }),
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- badge labels resolve through t(), so the language is an input
  [runs, races, stretchLog, year, today, i18n.language]);
  if (year == null || !ready || !openYearStory) return null;
  return (
    <div className="px-4">
      <Card padding="none" className="overflow-hidden">
        <RowButton icon={<Sparkles size={16} className="text-accent-fg-soft" aria-hidden />} title={t("shareCard.year.entry.row", { year })}
          description={t("shareCard.year.entry.rowHint")} onClick={() => openYearStory(year)}/>
      </Card>
    </div>
  );
}

function Overview({runs, settings, stretchLog = [], plan, races, period}: Windowed) {
  const { t } = useTranslation();
  // The user's goal pace, drawn on the pace trend so the reference line tracks
  // their actual target rather than a hardcoded 6:00. Dropped once the race is
  // behind them: a finished goal is not a line to chase.
  const today = useToday();
  const phase = plan ? planPhase({ plan, settings, participations: races?.participations, runs }, today) : null;
  const racePassed = phase?.phase === "debrief" || phase?.phase === "choosing" || phase?.phase === "recovery";
  const goalPace = !racePassed && settings && settings.goalSec && settings.distanceKm
    ? Number(settings.goalSec) / Number(settings.distanceKm) : 0;

  const fRuns = periodRuns(runs, period, today);

  // Everything here except total TIME is a running measure. Cross-training has no
  // comparable distance or pace, and its HR would read as a running-fitness change that
  // never happened. Time is the honest common denominator, so it alone counts every
  // session. See docs/indoor-sessions.md.
  const runOnly = fRuns.filter(r => !isCrossTraining(r));

  const wkBars = (() => {
    const m: Record<string, number> = {};
    runOnly.forEach(r => {
      const k = weekKey(r.date);
      m[k] = (m[k] || 0) + (r.km || 0);
    });
    return Object.entries(m)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(e => ({d: fmt.sht(e[0]), km: Math.round(e[1] * 10) / 10}));
  })();

  // Weekly elevation gain, bucketed the same way as weekly distance so the two
  // charts share a timeline. Weeks with runs but no elevation contribute 0.
  const wkElevBars = (() => {
    const m: Record<string, number> = {};
    runOnly.forEach(r => {
      const k = weekKey(r.date);
      m[k] = (m[k] || 0) + (r.elevation || 0);
    });
    return Object.entries(m)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(e => ({d: fmt.sht(e[0]), elev: Math.round(e[1])}));
  })();

  const pLine = runOnly.slice()
    .filter(r => r.km && r.durationSec)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(r => ({d: fmt.sht(r.date), p: Math.round((r.durationSec || 0) / r.km)}));

  const totKm   = runOnly.reduce((s, r) => s + (r.km || 0), 0);
  const pRuns   = runOnly.filter(r => r.km && r.durationSec);
  const avgPace = pRuns.length ? pRuns.reduce((s, r) => s + (r.durationSec || 0) / r.km, 0) / pRuns.length : 0;
  const bestPace = pRuns.filter(r => r.km >= 3).reduce<number | null>((b, r) => {
    const p = (r.durationSec || 0) / r.km;
    return (!b || p < b) ? p : b;
  }, null);
  const hrRuns = runOnly.filter(r => r.hr);
  const avgHR  = hrRuns.length ? hrRuns.reduce((s, r) => s + (r.hr || 0), 0) / hrRuns.length : 0;
  const totElev = runOnly.reduce((s, r) => s + (r.elevation || 0), 0);
  // The one measure that counts every session: an hour on the bike is an hour
  // of training, whatever the legs were doing.
  const totTime = fRuns.reduce((s, r) => s + (r.durationSec || 0), 0);

  const stats = [
    {l:t("progress.stats.cards.totalDistance"), v:totKm.toFixed(1) + " km",    s:t("progress.stats.cards.runsCount", {n: runOnly.length}), c:"text-accent-fg"},
    {l:t("progress.stats.cards.totalTime"),     v:(totTime/3600).toFixed(1) + " h", s:t("progress.stats.cards.movingTime"),     c:"text-type-other"},
    {l:t("progress.stats.cards.averagePace"),   v:fmt.pace(avgPace),             s:t("progress.stats.cards.minPerKm"),               c:"text-info-bright"},
    totElev > 0 && {l:t("progress.stats.cards.totalElevation"), v:Math.round(totElev).toLocaleString() + " m", s:t("progress.stats.cards.climbed"), c:"text-ok-bright"},
    bestPace && {l:t("progress.stats.cards.bestPace"),     v:fmt.pace(bestPace), s:t("progress.stats.cards.bestPaceSub"),            c:"text-warn-bright"},
    avgHR > 0 && {l:t("progress.stats.cards.avgHeartRate"), v:Math.round(avgHR) + "", s:t("progress.stats.cards.bpm"),           c:"text-danger-fg"},
  ].filter((s): s is StatCard => Boolean(s));

  const tt = {background:"#1e293b", border:"none", borderRadius:8, color:"#fff", fontSize:12};

  const stretchCard = stretchLog.length > 0
    ? <StretchStatsCard log={stretchLog} days={period === "all" ? null : period === "4w" ? 28 : 84}/> : null;

  if (!runs.length) return (
    <div className="p-4 space-y-4">
      <div className="flex flex-col items-center justify-center pt-16 text-center gap-3">
        <TrendingUp size={48} className="text-fg-dim"/>
        <p className="text-fg-muted">{t("progress.stats.empty")}</p>
      </div>
      {stretchCard}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="px-4 space-y-4">
      <p className="text-fg-muted text-xs">{t("progress.stats.totalsCaption")}</p>
      <div className="grid grid-cols-2 gap-3">
        {stats.map(s => (
          <Card key={s.l}>
            <p className="text-fg-muted text-xs">{s.l}</p>
            <p className={"text-2xl font-bold mt-1 " + s.c}>{s.v}</p>
            <p className="text-fg-muted text-xs">{s.s}</p>
          </Card>
        ))}
      </div>
      {wkBars.length > 1 && (
        <Card>
          <p className="text-fg-muted text-sm font-medium mb-3">{t("progress.stats.weeklyDistance")}</p>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={wkBars} margin={{top:0,right:4,left:-18,bottom:0}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#0f172a"/>
              <XAxis dataKey="d" tick={{fill:"#475569",fontSize:10}}/>
              <YAxis tick={{fill:"#475569",fontSize:10}}/>
              <Tooltip contentStyle={tt} formatter={v => [t("progress.stats.tooltip.km", {v: String(v)}), t("progress.stats.tooltip.distance")]}/>
              <Bar dataKey="km" fill="#f97316" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      )}
      {stretchCard}
      </div>
      {((totElev > 0 && wkElevBars.length > 1) || pLine.length > 2) && (
      <Disclosure className="px-4" title={t("progress.stats.trends")}>
      <div className="space-y-4">
      {totElev > 0 && wkElevBars.length > 1 && (
        <Card>
          <p className="text-fg-muted text-sm font-medium mb-3">{t("progress.stats.weeklyElevation")}</p>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={wkElevBars} margin={{top:0,right:4,left:-18,bottom:0}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#0f172a"/>
              <XAxis dataKey="d" tick={{fill:"#475569",fontSize:10}}/>
              <YAxis tick={{fill:"#475569",fontSize:10}}/>
              <Tooltip contentStyle={tt} formatter={v => [t("progress.stats.tooltip.m", {v: String(v)}), t("progress.stats.tooltip.elevation")]}/>
              <Bar dataKey="elev" fill="#10b981" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      )}
      {pLine.length > 2 && (
        <Card>
          <div className="flex justify-between items-baseline mb-3">
            <p className="text-fg-muted text-sm font-medium">{t("progress.stats.paceTrend")}</p>
            <p className="text-fg-muted text-xs">{t("progress.stats.downFaster")}</p>
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <LineChart data={pLine} margin={{top:4,right:4,left:-18,bottom:0}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#0f172a"/>
              <XAxis dataKey="d" tick={{fill:"#475569",fontSize:10}}/>
              <YAxis tick={{fill:"#475569",fontSize:10}} domain={["dataMin - 30","dataMax + 30"]}
                tickFormatter={v => fmt.pace(Number(v))}/>
              <Tooltip contentStyle={tt} formatter={v => [t("progress.stats.tooltip.perKm", {v: fmt.pace(Number(v))}), t("progress.stats.tooltip.pace")]}/>
              {goalPace > 0 && (
                <ReferenceLine y={Math.round(goalPace)} stroke="#f97316" strokeDasharray="5 3"
                  label={{value: t("progress.stats.goalLabel", {pace: fmt.pace(goalPace)}), fill:"#f97316", fontSize:10, position:"right"}}/>
              )}
              <Line type="monotone" dataKey="p" stroke="#38bdf8" strokeWidth={2.5}
                dot={{r:3.5, fill:"#38bdf8", strokeWidth:0}}/>
            </LineChart>
          </ResponsiveContainer>
        </Card>
      )}
      </div>
      </Disclosure>
      )}
    </div>
  );
}

// One locked-state line per gate the HR model can fail, so a runner who has been
// logging for months is told which kind of data is missing.
const HR_LOCKED_COPY: Record<NonNullable<ReturnType<typeof hrModelBlocker>>, string> = {
  noData:  "progress.predictions.hrLockedNoData",
  few:     "progress.predictions.hrLockedFew",
  spread:  "progress.predictions.hrLockedSpread",
  flat:    "progress.predictions.hrLockedFlat",
  scatter: "progress.predictions.hrLockedScatter",
};

// The two estimates side by side — shared by a race card and a ladder row, so
// the HR column appears or disappears in one place rather than two.
function EstimatePair({bt, ht, km}: {bt: number; ht: number | null; km: number}) {
  const { t } = useTranslation();
  return (
    <div className={"grid gap-3 " + (ht ? "grid-cols-2" : "grid-cols-1")}>
      <div>
        <p className="text-fg-muted text-xs">{t("progress.predictions.bestEffortEstimate")}</p>
        <p className="text-2xl font-bold mt-0.5 text-accent-fg">{fmt.dur(bt)}</p>
        <p className="text-fg-muted text-xs">{t("progress.predictions.pacePerKm", {pace: fmt.pace(bt / km)})}</p>
      </div>
      {ht && (
        <div>
          <p className="text-fg-muted text-xs">{t("progress.predictions.hrEstimate")}</p>
          <p className="text-2xl font-bold mt-0.5 text-info-bright">{fmt.dur(ht)}</p>
          <p className="text-fg-muted text-xs">{t("progress.predictions.pacePerKm", {pace: fmt.pace(ht / km)})}</p>
        </div>
      )}
    </div>
  );
}

// "1:01 over" / "3:20 to spare" — the direction stated, never a bare signed number.
const gapLabel = (diffSec: number, t: TFunction) =>
  Math.abs(diffSec) < 30
    ? t("progress.predictions.gapLevel")
    : t("progress.predictions." + (diffSec > 0 ? "gapOver" : "gapUnder"), {d: fmt.dur(Math.abs(diffSec))});

// Project finish times from logged runs.
function RacePredictions({runs, settings, races, goTab, period}: Windowed) {
  const { t } = useTranslation();
  const today = useToday();
  const [showHow, setShowHow] = useState(false);

  // Same period filter the Overview uses, so both halves of Stats agree.
  const fRuns = periodRuns(runs, period, today);

  // Effective max HR: explicit setting → Tanaka from age → highest HR observed.
  const effMax = effectiveMaxHR(settings)
    || fRuns.reduce((m, r) => Math.max(m, r.hrMax || r.hr || 0), 0);
  const restHR = settings.restHR || 60;

  // Predictions are about running fitness: a cross-training session's distance
  // and its HR at a different economy must not anchor either model.
  const pRuns = fRuns.filter(r => !isCrossTraining(r));
  const best = bestEffortAnchor(pRuns);
  const hr   = hrModelAnchor(pRuns, effMax, restHR, best);
  const hrOk = hrModelUsable(hr);

  // The runner's own upcoming races come first; the ladder below is the general
  // picture, always flat, and collapsed while there are real races to look at.
  const targets = raceTargets(races?.participations, settings, today,
    id => (findEdition(id)?.edition?.elevation ?? null) as number | null);
  const LADDER = [5, 10, 20];

  // Grade-adjusted target distance: each metre of climb costs VERT_COST flat
  // metres, the same adjustment applied to the runs feeding both models.
  const project = (km: number, gain: number) => {
    const dEq = km + VERT_COST * gain / 1000;
    return {
      bt: best ? riegel(best.durationSec, best.km, dEq) : 0,
      ht: hrOk && best ? riegel(hr.durationSec, hr.km, dEq) : null,
    };
  };

  const countdown = (d: number) => d <= 0
    ? t("progress.predictions.raceToday")
    : d === 1 ? t("progress.predictions.raceTomorrow") : t("progress.predictions.inDays", {n: d});

  if (!runs.length) return null;

  const ladder = (
    <div className="space-y-3">
      {LADDER.map(d => {
        const {bt, ht} = project(d, 0);
        return (
          <Card key={d}>
            <p className="font-semibold mb-3">{t("progress.predictions.distanceKm", {d})}</p>
            <EstimatePair bt={bt} ht={ht} km={d}/>
          </Card>
        );
      })}
    </div>
  );

  return (
    <div className="px-4 space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-bold">{t("progress.predictions.title")}</h3>
          <PredictionsInfo/>
        </div>
        <p className="text-fg-muted text-xs mt-0.5">{t("progress.predictions.subtitle")}</p>
      </div>

      {!best ? (
        <Card className="text-center">
          <p className="text-fg-muted text-sm">{t("progress.predictions.needRun")}</p>
        </Card>
      ) : (
        <>
          {targets.length > 0 && (
            <div className="space-y-3">
              <p className="text-fg-muted text-xs font-semibold uppercase tracking-wide">{t("progress.predictions.racesHeading")}</p>
              {targets.map(target => {
                const {bt, ht} = project(target.distanceKm, target.elevation);
                const gap = goalGap(settings, target, bt);
                const hrGap = ht != null ? goalGap(settings, target, ht) : null;
                return (
                  <Card key={target.key} variant={target.isGoal ? "highlight" : "default"} className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold">{target.label || t("progress.predictions.yourRace")}</p>
                          {target.isGoal && <Tag tone="solid">{t("progress.predictions.goalRace")}</Tag>}
                        </div>
                        <p className="text-fg-muted text-xs mt-1">
                          {fmt.sht(target.date)} · {t("progress.predictions.distanceKm", {d: target.distanceKm})}
                          {target.elevationKnown && target.elevation > 0 && " · +" + Math.round(target.elevation) + " m"}
                        </p>
                      </div>
                      <Tag size="md" tone={target.daysAway <= 14 ? "warn" : "neutral"} className="shrink-0">{countdown(target.daysAway)}</Tag>
                    </div>

                    <EstimatePair bt={bt} ht={ht} km={target.distanceKm}/>

                    {gap && (
                      <Notice tone="warn">
                        <div className="flex items-baseline justify-between gap-3">
                          <span>{t("progress.predictions.goalLabel")}</span>
                          <span className="text-base font-bold">{fmt.dur(gap.goalSec)}</span>
                        </div>
                        <p className="mt-1">
                          {t("progress.predictions.goalBest", {gap: gapLabel(gap.diffSec, t)})}
                          {hrGap && " " + t("progress.predictions.goalHr", {gap: gapLabel(hrGap.diffSec, t)})}
                        </p>
                      </Notice>
                    )}

                    {!target.elevationKnown && (
                      <Notice tone="warn">
                        <div className="flex items-center gap-3">
                          <p className="flex-1">{t("progress.predictions.climbUnknown")}</p>
                          {target.isGoal && goTab && (
                            <Button variant="outline" size="sm" className="shrink-0" onClick={() => goTab("plan")}>{t("progress.predictions.addClimb")}</Button>
                          )}
                        </div>
                      </Notice>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          {targets.length > 0 ? <Disclosure title={t("progress.predictions.otherDistances")}>{ladder}</Disclosure> : ladder}

          <button type="button" onClick={() => setShowHow(v => !v)} aria-expanded={showHow}
            className="text-xs font-semibold text-fg-muted hover:text-fg-soft underline underline-offset-2">
            {t("progress.predictions.howWorked")}
          </button>
          {showHow && <Card className="space-y-2">
            <p className="text-fg-muted text-xs">
              <Trans i18nKey="progress.predictions.bestEffortExplainer"
                values={{run: (best.raw.elevation || 0) > 0
                  ? t("progress.predictions.runSummaryClimb", {km: best.raw.km, dur: fmt.dur(best.durationSec), climb: Math.round(best.raw.elevation || 0)})
                  : t("progress.predictions.runSummary", {km: best.raw.km, dur: fmt.dur(best.durationSec)})}}
                components={[<span className="text-accent-fg font-semibold"/>]}/>
            </p>
            {hrOk ? (
              <p className="text-fg-muted text-xs">
                <Trans i18nKey={"progress.predictions." + (hr.capped ? "hrExplainerCapped" : "hrExplainer")}
                  values={{n: hr.n, thr: hr.atHR, full: hr.thrHR}}
                  components={[<span className="text-info-bright font-semibold"/>]}/>
              </p>
            ) : (
              <p className="text-fg-faint text-xs">
                {t(HR_LOCKED_COPY[hrModelBlocker(hr) ?? "noData"], hrModelGap(hr))}
              </p>
            )}
            <p className="text-fg-muted text-xs">{t("progress.predictions.gradeNote")}</p>
          </Card>}
        </>
      )}
    </div>
  );
}
