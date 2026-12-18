import type { ReactNode } from "react";
import type { CardDraw, TFn } from "./cardChrome";
import type { ShareMoment } from "./moments";

export type MomentCard = {
  draw: CardDraw;
  prepKey: string;
  fileName: string;
  summary: string;
  chips?: ReactNode;
  toggles?: ReactNode;
};

// One entry per moment kind; null = nothing to share, and the sheet closes itself.
export function momentCard(moment: ShareMoment, t: TFn): MomentCard | null {
  void moment; void t;
  return null;
}
