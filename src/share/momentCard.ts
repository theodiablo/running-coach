import type { ReactNode } from "react";
import { badgeModel, badgesModel, drawBadgeCard, drawBadgesCard } from "./badgeCard";
import type { CardDraw, TFn } from "./cardChrome";
import type { ShareMoment } from "./moments";

export type MomentCard = {
  draw: CardDraw;
  prepKey: string;
  fileName: string;
  summary: string;
  title?: string;
  chips?: ReactNode;
  toggles?: ReactNode;
};

const scaled = (f: (ctx: Parameters<CardDraw>[0]) => void): CardDraw => (ctx, scale) => {
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  f(ctx);
  ctx.restore();
};

// One entry per moment kind; null = nothing to share, and the sheet closes itself.
export function momentCard(moment: ShareMoment, t: TFn): MomentCard | null {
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
  return null;
}
