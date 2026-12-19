// The style/size chip class shared by the builder's adapters.
export const cardChip = (on: boolean) => "min-h-11 rounded-xl text-sm font-semibold border transition-colors "
  + (on ? "border-accent bg-accent/10 text-accent-fg-soft" : "border-line text-fg-subtle");
