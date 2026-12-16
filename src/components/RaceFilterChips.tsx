import type { ReactNode } from "react";

// Filter chip for the onboarding race picker's Near me radius (RADII, src/utils/raceFilters.ts).
type ChipProps = { active: boolean; onClick: () => void; children: ReactNode };

export function Chip({ active, onClick, children }: ChipProps) {
  return (
    <button onClick={onClick}
      className={"px-3 py-1 rounded-full text-xs font-semibold transition-colors border " +
        (active ? "bg-accent text-fg border-accent" : "bg-surface text-fg-subtle border-line hover:border-line-hover")}>
      {children}
    </button>
  );
}
