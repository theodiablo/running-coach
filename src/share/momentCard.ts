import type { ReactNode } from "react";
import { allTimeStats, yearStats } from "../utils/yearStats";
import { badgeModel, badgesModel, drawBadgeCard, drawBadgesCard } from "./badgeCard";
import type { CardDraw, TFn } from "./cardChrome";
import type { ShareMoment } from "./moments";
import { drawStatsCard, statsModel, statsSummary } from "./statsCard";

export type MomentCard = {
  draw: CardDraw;
  prepKey: string;
  fileName: string;
  summary: string;
  title?: string;
  chips?: ReactNode;
  toggles?: ReactNode;
  // A moment with more than one card to pick between; the sheet holds the choice and renders the chips.
  variants?: { id: string; label: string }[];
  variant?: string;
};

export type MomentOpts = { variant?: string; lang?: string };
export type StatsVariant = "year" | "all";

const scaled = (f: (ctx: Parameters<CardDraw>[0]) => void): CardDraw => (ctx, scale) => {
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  f(ctx);
  ctx.restore();
};

// One entry per moment kind; null = nothing to share, and the sheet closes itself.
export function momentCard(moment: ShareMoment, t: TFn, opts: MomentOpts = {}): MomentCard | null {
  if (moment.kind === "badge") {
    const m = badgeModel(moment.badge, moment.unlocked, moment.total);
    return {
      draw: scaled(ctx => drawBadgeCard(ctx, m, t)),
      // The label and eyebrow are translated, so the key moves with the language.
      prepKey: ["badge", m.badge.id, m.badge.label, m.badge.desc, m.unlocked, m.total, t("shareCard.badge.eyebrow")].join("|"),
      fileName: `badge-${m.badge.id}.png`,
      title: t("shareCard.badge.title"),
      summary: t("shareCard.badge.summary", { label: m.badge.label, desc: m.badge.desc, unlocked: m.unlocked, total: m.total }),
    };
  }
  if (moment.kind === "badges") {
    if (!moment.badges.length) return null;
    const m = badgesModel(moment.badges);
    return {
      draw: scaled(ctx => drawBadgesCard(ctx, m, t)),
      prepKey: ["badges", t("shareCard.badges.caption"), ...m.badges.map(b => b.id + (b.unlocked ? "1" : "0"))].join("|"),
      fileName: "badges.png",
      title: t("shareCard.badges.title"),
      summary: t("shareCard.badges.summary", { unlocked: m.unlocked, total: m.total }),
    };
  }
  if (moment.kind === "stats") return statsMomentCard(moment, t, opts);
  return null;
}

// The year is the default unless it has no running km; then the chips go away too.
function statsMomentCard(moment: Extract<ShareMoment, { kind: "stats" }>, t: TFn, opts: MomentOpts): MomentCard | null {
  const year = Number(moment.today.slice(0, 4));
  const lang = opts.lang ?? "en";
  const forYear = statsModel(yearStats(moment.runs, year, moment.today), t, lang, t("shareCard.stats.eyebrowYear", { year }));
  const forAll = statsModel(allTimeStats(moment.runs), t, lang, t("shareCard.stats.eyebrowAll"));
  if (!forAll) return null;
  const variant: StatsVariant = forYear && opts.variant !== "all" ? "year" : "all";
  const m = variant === "year" ? forYear! : forAll;
  return {
    draw: scaled(ctx => drawStatsCard(ctx, m)),
    prepKey: ["stats", variant, lang, m.title, m.hero, m.unit, ...m.figures.map(f => f.id + f.value + f.label)].join("|"),
    fileName: variant === "year" ? `stats-${year}.png` : "stats-all-time.png",
    title: t("shareCard.stats.title"),
    summary: statsSummary(m, t),
    variants: forYear ? [
      { id: "year", label: t("shareCard.stats.thisYear") },
      { id: "all", label: t("shareCard.stats.allTime") },
    ] : undefined,
    variant,
  };
}
