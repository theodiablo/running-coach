// Joins class names, dropping falsy entries. No merging: callers pass layout classes only.
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
