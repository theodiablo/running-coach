import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Gauge } from "lucide-react";
import { Button } from "./ui/Button";
import { PacingPlanSheet } from "../modals/PacingPlanSheet";
import { pacingTarget } from "../utils/pacingPlan";
import { predictRaceSec, roundGoal } from "../utils/raceGoal";
import type { Run } from "../types";
import { useToday } from "../hooks/useToday";

type Props = {
  distanceKm: number;
  goalSec: number | null | undefined;
  runs: Run[];
  elevation?: number | null;
  raceName?: string;
  // `row`: a full-width action on the race page; `link`: a quiet inline action on Home.
  variant?: "row" | "link";
};

// The caller owns the premium gate (docs/monetization.md); with no goal and no projection this renders nothing.
export function PacingPlanLink({ distanceKm, goalSec, runs, elevation, raceName, variant = "row" }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const today = useToday();
  const predicted = Number(goalSec) > 0 ? null : predictRaceSec(runs, distanceKm, Number(elevation) || 0, today);
  const target = pacingTarget(goalSec, predicted == null ? null : roundGoal(predicted));
  if (!target || !(distanceKm > 0)) return null;
  return (
    <>
      <Button variant={variant === "row" ? "secondary" : "ghost"} size={variant === "row" ? "md" : "sm"} fullWidth={variant === "row"}
        onClick={() => setOpen(true)}>
        <Gauge size={15}/>{t("races.pacing.action")}
      </Button>
      {open && (
        <PacingPlanSheet distanceKm={distanceKm} targetSec={target.sec} projected={target.projected}
          {...(elevation !== undefined && { elevation })} {...(raceName !== undefined && { raceName })} onClose={() => setOpen(false)}/>
      )}
    </>
  );
}
