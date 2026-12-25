// Strokes a lucide icon on a canvas from lucide's own node data (24x24 grid), so a card's glyph is
// the one the app shows. Imported per icon module, never the barrel. docs/share-card.md.
import * as award from "lucide-react/icons/award";
import * as calendarCheck from "lucide-react/icons/calendar-check";
import * as calendarHeart from "lucide-react/icons/calendar-heart";
import * as flag from "lucide-react/icons/flag";
import * as footprints from "lucide-react/icons/footprints";
import * as gauge from "lucide-react/icons/gauge";
import * as mapPin from "lucide-react/icons/map-pin";
import * as medal from "lucide-react/icons/medal";
import * as mountain from "lucide-react/icons/mountain";
import * as personStanding from "lucide-react/icons/person-arms-spread";
import * as sparkles from "lucide-react/icons/sparkles";
import * as star from "lucide-react/icons/star";
import * as trophy from "lucide-react/icons/trophy";
import type { Ctx } from "./cardChrome";
import type { Badge } from "../utils/badges";

type Node = [string, Record<string, string | number>];
// PersonStanding is lucide's alias of person-arms-spread, which owns the node data.
type IconModule = { __iconData: { node: Node[] } };

const ICONS: Record<Badge["Icon"] | "Award", IconModule> = {
  Footprints: footprints as unknown as IconModule,
  Medal: medal as unknown as IconModule,
  Trophy: trophy as unknown as IconModule,
  Gauge: gauge as unknown as IconModule,
  CalendarCheck: calendarCheck as unknown as IconModule,
  CalendarHeart: calendarHeart as unknown as IconModule,
  Star: star as unknown as IconModule,
  Flag: flag as unknown as IconModule,
  MapPin: mapPin as unknown as IconModule,
  Mountain: mountain as unknown as IconModule,
  PersonStanding: personStanding as unknown as IconModule,
  Sparkles: sparkles as unknown as IconModule,
  Award: award as unknown as IconModule,
};

export const LUCIDE_NAMES = Object.keys(ICONS) as (keyof typeof ICONS)[];

const n = (v: string | number | undefined, d = 0) => (v === undefined ? d : Number(v));

function drawNode(ctx: Ctx, [tag, a]: Node) {
  if (tag === "path") { ctx.stroke(new Path2D(String(a.d))); return; }
  ctx.beginPath();
  if (tag === "circle") ctx.arc(n(a.cx), n(a.cy), n(a.r), 0, Math.PI * 2);
  else if (tag === "ellipse") ctx.ellipse(n(a.cx), n(a.cy), n(a.rx), n(a.ry), 0, 0, Math.PI * 2);
  else if (tag === "line") { ctx.moveTo(n(a.x1), n(a.y1)); ctx.lineTo(n(a.x2), n(a.y2)); }
  else if (tag === "polyline" || tag === "polygon") {
    const nums = String(a.points).trim().split(/[\s,]+/).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, nums[i]!, nums[i + 1]!);
    if (tag === "polygon") ctx.closePath();
  } else if (tag === "rect") {
    const x = n(a.x), y = n(a.y), w = n(a.width), h = n(a.height), r = Math.min(n(a.rx, n(a.ry)), w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  ctx.stroke();
}

// `size` is the icon's side in canvas units; the stroke scales with it like lucide's own.
export function drawLucide(ctx: Ctx, name: string, x: number, y: number, size: number, color: string, strokeWidth = 2) {
  const icon = ICONS[name as keyof typeof ICONS] ?? ICONS.Award;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const node of icon.__iconData.node) drawNode(ctx, node);
  ctx.restore();
}
