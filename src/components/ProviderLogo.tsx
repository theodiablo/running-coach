import { Heart, HeartPulse } from "lucide-react";
import type { ReactNode } from "react";

// Brand tile for an integration row: the vendor's colour, plus its mark where we hold
// a freely licensed one (simple-icons, CC0) and its initial otherwise.
// Brand colours are the vendors' own, deliberately outside the design tokens.
type LogoId =
  | "bluetooth" | "healthconnect" | "healthkit"
  | "polar" | "suunto" | "coros" | "garmin" | "strava" | "zepp";

const STRAVA = "M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169";
const BLUETOOTH = "M12 0C6.76 0 3.1484 2.4895 3.1484 12S6.76 24 12 24c5.24 0 8.8516-2.4895 8.8516-12S17.24 0 12 0zm-.7773 1.6816l6.2148 6.2149L13.334 12l4.1035 4.1035-6.2148 6.2149V14.125l-3.418 3.42-1.2422-1.2442L10.8515 12l-4.289-4.3008 1.2422-1.2441 3.418 3.4199V1.6816zm1.748 4.2442v3.9687l1.9844-1.9843-1.9844-1.9844zm0 8.1816v3.9668l1.9844-1.9844-1.9844-1.9824Z";

const mark = (d: string, size: number) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true"><path d={d}/></svg>
);
const initial = (c: string, size: number) => (
  <span className="font-bold leading-none" style={{ fontSize: Math.round(size * 0.95) }}>{c}</span>
);

const LOGOS: Record<LogoId, { bg: string; fg: string; glyph: (size: number) => ReactNode }> = {
  bluetooth: { bg: "#0082FC", fg: "#FFFFFF", glyph: s => mark(BLUETOOTH, s) },
  healthconnect: { bg: "#E8F0FE", fg: "#1A73E8", glyph: s => <HeartPulse size={s} strokeWidth={2.4}/> },
  healthkit: { bg: "#FFFFFF", fg: "#FF2D55", glyph: s => <Heart size={s} fill="currentColor" strokeWidth={0}/> },
  polar: { bg: "#D3002B", fg: "#FFFFFF", glyph: s => initial("P", s) },
  suunto: { bg: "#1A1A1A", fg: "#FFFFFF", glyph: s => initial("S", s) },
  coros: { bg: "#1A1A1A", fg: "#FF4A1C", glyph: s => initial("C", s) },
  garmin: { bg: "#007CC3", fg: "#FFFFFF", glyph: s => initial("G", s) },
  strava: { bg: "#FC4C02", fg: "#FFFFFF", glyph: s => mark(STRAVA, s) },
  zepp: { bg: "#1A1A1A", fg: "#FFFFFF", glyph: s => initial("Z", s) },
};

// An id with no entry (a provider added later) gets a neutral tile with its label's initial.
export function ProviderLogo({ id, label, size = 32 }: { id: string; label: string; size?: number }) {
  const logo = LOGOS[id as LogoId];
  if (!logo) return (
    <span aria-hidden="true" style={{ width: size, height: size }}
      className="inline-flex items-center justify-center rounded-lg bg-raised text-fg-soft shrink-0">
      {initial(label.charAt(0).toUpperCase(), Math.round(size * 0.55))}
    </span>
  );
  return (
    <span aria-hidden="true"
      className="inline-flex items-center justify-center rounded-lg ring-1 ring-line/60 shrink-0 overflow-hidden"
      style={{ width: size, height: size, background: logo.bg, color: logo.fg }}>
      {logo.glyph(Math.round(size * 0.55))}
    </span>
  );
}
