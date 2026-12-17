// Race group invite tokens: the one shape the SQL check, the edge function and the client agree on
// (docs/race-group.md). 32 lowercase hex = a UUID without dashes, minted by the database.
export const GROUP_TOKEN_RE = /^[0-9a-f]{32}$/;

export function isGroupToken(value) {
  return typeof value === "string" && GROUP_TOKEN_RE.test(value);
}
