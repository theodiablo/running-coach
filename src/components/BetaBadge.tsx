export function BetaBadge({ label = "Beta" }) {
  return (
    <span className="inline-flex items-center rounded-full border border-warn-bright/40 bg-warn-bright/10 px-2 py-0.5 text-2xs font-bold uppercase tracking-wide text-warn-fg">
      {label}
    </span>
  );
}
