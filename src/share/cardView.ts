// What a card draws for one run: shared by the builder and the finish screen's preview.
import { useMemo } from "react";
import { dayName } from "../i18n";
import { isIos } from "../native";
import { fmt } from "../utils/format";
import { planPhase } from "../utils/planPhase";
import { catalogueRaceLabel } from "../utils/races";
import { isCrossTraining } from "../types";
import { cardStyles, cheersLine, isRaceRun, numberModel, routeModel, weekModel } from "./cardModel";
import type { CardInput, CardStyle } from "./cardModel";
import { routeShape } from "./routeShape";
import type { RouteShape } from "./routeShape";
import { ROUTE_BOX, ROUTE_STROKE } from "./drawCard";
import type { CardView, TFn } from "./drawCard";
import type { TrackPointOrGap } from "../utils/geo";
import type { Participation, Plan, PlanSession, Run, SettingsState } from "../types";
import { useToday } from "../hooks/useToday";

export type CardSource = {
  run: Run;
  runs: Run[];
  plan: Plan | null | undefined;
  settings: SettingsState;
  participations: Participation[] | null | undefined;
  // The run's trace on its moving clock; null when it has none (manual, indoor, HR-only).
  points: TrackPointOrGap[] | null | undefined;
  // Finish screen only: the plan session the recorder was opened from.
  session?: PlanSession | null | undefined;
};

export type CardToggles = { showRoute: boolean; showPace: boolean; showHr: boolean; showCheers: boolean };
// Heart rate is health data: off until the runner turns it on.
export const DEFAULT_TOGGLES: CardToggles = { showRoute: true, showPace: true, showHr: false, showCheers: true };

export function useCardInput({ run, runs, plan, settings, participations, points, session }: CardSource) {
  const today = useToday();
  const indoor = isCrossTraining(run) || !(Number(run.km) > 0);

  const raceLabel = useMemo(() => {
    const info = plan ? planPhase({ plan, settings, participations, runs }, today) : null;
    return info?.race && info.catalogue ? catalogueRaceLabel(info.race.editionId, participations, "") || null : null;
  }, [plan, settings, participations, runs, today]);

  const race = isRaceRun({ run, plan, participations, session });
  const [trimmed, whole] = useMemo(() => [true, false].map(mask =>
    routeShape(indoor ? null : points, { box: ROUTE_BOX, mask, strokePx: ROUTE_STROKE })), [points, indoor]);
  // Ends trimmed unless the runner says otherwise; a race starts whole. docs/share-card.md.
  const shape = (race ? whole : trimmed) ?? null;

  const input: CardInput = { run, runs, plan, settings, participations, today, session, hasRoute: !!shape, raceLabel };
  return { input, shape, trimmed: trimmed ?? null, whole: whole ?? null, indoor, ...cardStyles(input) };
}

export function cardView(input: CardInput, style: CardStyle, shape: RouteShape | null, indoor: boolean,
  { showRoute, showPace, showHr, showCheers }: CardToggles, t: TFn): CardView {
  const { run } = input;
  const date = fmt.sht(run.date);
  const source = run.device || null;
  const cheers = showCheers ? cheersLine(run) : null;
  if (style === "route") {
    return { style, t, source, cheers, date, showRoute, shape, model: routeModel(input, showPace, showHr),
      // App Review 2.3.10: the iOS app names no other mobile platform.
      footer: { key: isIos ? "shareCard.footer" : "shareCard.footerStores" } };
  }
  const week = style === "week" ? weekModel(input, showPace, showHr) : null;
  if (week) {
    const [figure, ...rest] = week.stats;
    return { style: "week", t, source, cheers, model: week, dayLabels: Array.from({ length: 7 }, (_, i) => dayName(i)),
      runFigure: indoor ? fmt.dur(run.durationSec) : figure!.value + (figure!.unit ? " " + figure!.unit : ""),
      runLine: (indoor ? week.stats.slice(1) : rest).map(s => s.value + (s.unit ? " " + s.unit : "")).join(" · ") };
  }
  return { style: "number", t, source, cheers, date, model: numberModel(input, showPace, showHr) };
}
