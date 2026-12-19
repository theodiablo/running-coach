import { supabase } from "./supabase";
import { listKnownRaces } from "./races";
import { editionLabel } from "./utils/races";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedRaceGroup from "../supabase/functions/_shared/raceGroup.mjs";

// Running it together: a private group per race (docs/race-group.md). The only module that
// touches race_group_members or the race_group* functions. Column grants hide group_id and
// invited_by, so every select here names its columns (`*` or a bare .select() is 42501).

const shared = sharedRaceGroup as { GROUP_TOKEN_RE: RegExp; isGroupToken: (v: unknown) => boolean };
export const { GROUP_TOKEN_RE, isGroupToken } = shared;

export const GROUP_CAP = 12;

// No ids by design. `me` marks the caller's row, `viaMe` someone who joined through the
// caller's link, `isNew` someone who joined since the caller last looked.
export type GroupMember = { name: string; goalSec: number | null; me: boolean; viaMe: boolean; isNew: boolean };
export type RaceGroupState =
  | { in: false }
  | { in: true; canInvite: boolean; link: string | null; goalShown: boolean; members: GroupMember[] };

export type LinkResult =
  | { status: "ok"; token: string }
  | { status: "closed" | "name_required" | "limit" | "error" };
export type JoinStatus = "ok" | "already" | "gone" | "full" | "name_required" | "other_group" | "limit" | "error";
export type JoinResult = { status: JoinStatus; editionId?: string };
export type MyGroup = { editionId: string; seenAt: string };
export type GroupNews = { name: string; goalSec: number | null; viaMe: boolean; count: number };

const parseMember = (raw: unknown): GroupMember[] => {
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || !r.name) return [];
  return [{
    name: r.name, goalSec: typeof r.goalSec === "number" ? r.goalSec : null,
    me: r.me === true, viaMe: r.viaMe === true, isNew: r.new === true,
  }];
};

function parseGroup(raw: unknown): RaceGroupState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.in !== true) return { in: false };
  return {
    in: true,
    canInvite: r.canInvite === true,
    link: isGroupToken(r.link) ? (r.link as string) : null,
    goalShown: r.goalShown === true,
    members: Array.isArray(r.members) ? r.members.flatMap(parseMember) : [],
  };
}

// null = the read failed: the card hides, never offers a second group.
export async function fetchRaceGroup(editionId: string): Promise<RaceGroupState | null> {
  try {
    const { data, error } = await supabase.rpc("race_group", { p_edition_id: editionId });
    if (error) return null;
    return parseGroup(data);
  } catch {
    return null;
  }
}

const GOAL_MIN = 600;
const GOAL_MAX = 86400;
const goalArg = (goalSec: number | null) => {
  const g = goalSec ? Math.round(goalSec) : null;
  return g != null && g >= GOAL_MIN && g <= GOAL_MAX ? g : null;
};

const LINK_STATUSES = new Set(["closed", "name_required", "limit"]);

async function linkOnce(editionId: string, goalSec: number | null, reset: boolean): Promise<LinkResult | "raced"> {
  const { data, error } = await supabase.rpc("race_group_link",
    { p_edition_id: editionId, p_goal_sec: goalArg(goalSec), p_reset: reset });
  // Two first calls racing: the loser's primary-key violation rolls it back.
  if (error) return error.code === "23505" ? "raced" : { status: "error" };
  const r = (data ?? {}) as Record<string, unknown>;
  if (r.status === "ok" && isGroupToken(r.token)) return { status: "ok", token: r.token as string };
  return LINK_STATUSES.has(String(r.status)) ? { status: r.status as "closed" | "name_required" | "limit" } : { status: "error" };
}

// The caller's invite link, creating their group on first use; `reset` mints a new one.
// goalSec applies only to a new row: afterwards the goal goes through setGroupGoal.
export async function getGroupLink(editionId: string, goalSec: number | null, reset = false): Promise<LinkResult> {
  try {
    let res = await linkOnce(editionId, goalSec, reset);
    if (res === "raced") res = await linkOnce(editionId, goalSec, reset);
    return res === "raced" ? { status: "error" } : res;
  } catch {
    return { status: "error" };
  }
}

const JOIN_STATUSES = new Set(["ok", "already", "gone", "full", "name_required", "other_group", "limit"]);

export async function joinGroup(token: string, goalSec: number | null, switchGroup = false): Promise<JoinResult> {
  try {
    const { data, error } = await supabase.rpc("race_group_join",
      { p_token: token, p_goal_sec: goalArg(goalSec), p_switch: switchGroup });
    if (error) return { status: "error" };
    const r = (data ?? {}) as Record<string, unknown>;
    const status = JOIN_STATUSES.has(String(r.status)) ? (r.status as JoinStatus) : "error";
    return typeof r.editionId === "string" ? { status, editionId: r.editionId } : { status };
  } catch {
    return { status: "error" };
  }
}

// A plain own-row delete: leaving never depends on the race list or the race page.
export async function leaveGroup(uid: string, editionId: string): Promise<boolean> {
  return leaveGroups(uid, [editionId]);
}

export async function leaveGroups(uid: string, editionIds: readonly string[]): Promise<boolean> {
  if (!editionIds.length) return true;
  try {
    const { error } = await supabase.from("race_group_members").delete()
      .eq("user_id", uid).in("edition_id", [...editionIds]);
    return !error;
  } catch {
    return false;
  }
}

// Shows (a goal) or hides (null) the runner's goal in their group.
export async function setGroupGoal(uid: string, editionId: string, goalSec: number | null): Promise<boolean> {
  try {
    const { error } = await supabase.from("race_group_members")
      .update({ goal_sec: goalArg(goalSec) }).eq("user_id", uid).eq("edition_id", editionId);
    return !error;
  } catch {
    return false;
  }
}

// Keeps a shown goal in step with the race's goal; a hidden one (null) stays hidden.
let goalWrites: Promise<unknown> = Promise.resolve();

export function syncGroupGoal(uid: string, editionId: string, goalSec: number | null): Promise<void> {
  // Queued so an undo's write always lands after the edit it undoes.
  const run = goalWrites.then(() => writeGroupGoal(uid, editionId, goalSec));
  goalWrites = run;
  return run;
}

async function writeGroupGoal(uid: string, editionId: string, goalSec: number | null): Promise<void> {
  try {
    const { error } = await supabase.from("race_group_members")
      .update({ goal_sec: goalArg(goalSec) })
      .eq("user_id", uid).eq("edition_id", editionId).not("goal_sec", "is", null);
    if (error) console.error("group goal sync failed", error.message);
  } catch (e) {
    console.error("group goal sync failed", e instanceof Error ? e.message : "unknown");
  }
}

// The server stamps now(), whatever is sent: this only asks for the touch.
export async function markGroupSeen(uid: string, editionIds: readonly string[]): Promise<boolean> {
  if (!editionIds.length) return true;
  try {
    const { error } = await supabase.from("race_group_members")
      .update({ seen_at: new Date().toISOString() }).eq("user_id", uid).in("edition_id", [...editionIds]);
    return !error;
  } catch {
    return false;
  }
}

// null = the read failed.
export async function fetchMyGroups(uid: string): Promise<MyGroup[] | null> {
  try {
    const { data, error } = await supabase.from("race_group_members")
      .select("edition_id, seen_at").eq("user_id", uid);
    if (error || !data) return null;
    return data.flatMap(r => typeof r.edition_id === "string" ? [{ editionId: r.edition_id, seenAt: String(r.seen_at ?? "") }] : []);
  } catch {
    return null;
  }
}

// What Home says about a group: the first member who joined since the caller last looked (the
// server sends no dates, so no "newest"), through their link or not, and how many are new.
export function groupNewsFor(group: RaceGroupState | null): GroupNews | null {
  if (!group || !group.in) return null;
  const fresh = group.members.filter(m => m.isNew && !m.me);
  const first = fresh[0];
  return first ? { name: first.name, goalSec: first.goalSec, viaMe: first.viaMe, count: fresh.length } : null;
}

// Home's card (docs/race-group.md): news from the 3 soonest upcoming groups, the first with a new
// member. null = nothing to say or any read failed; it never throws and never spends.
export type GroupHomeNews = {
  key: string;
  editionId: string;
  race: { name: string; date: string };
  label: string;
  canInvite: boolean;
  goalShown: boolean;
  news: GroupNews;
};

// The server closes groups by its own UTC date (current_date), so "upcoming" is read the same way.
// oxlint-disable-next-line seams/no-iso-date-slice -- UTC on purpose: the server's current_date
export const utcToday = (now = new Date()) => now.toISOString().slice(0, 10);

export async function fetchGroupNews(uid: string, today = utcToday()): Promise<GroupHomeNews | null> {
  const mine = await fetchMyGroups(uid);
  if (!mine?.length) return null;
  const ids = mine.map(g => g.editionId);
  const races = await listKnownRaces({ editionIds: ids }).catch(() => []);
  const upcoming = races.flatMap(race => race.editions
    .filter(e => ids.includes(e.id) && e.verified === true && !!e.date && e.date >= today)
    .map(edition => ({ race, edition })))
    .sort((a, b) => a.edition.date.localeCompare(b.edition.date))
    .slice(0, 3);
  const groups = await Promise.all(upcoming.map(u => fetchRaceGroup(u.edition.id)));
  for (let i = 0; i < upcoming.length; i++) {
    const group = groups[i];
    const news = groupNewsFor(group ?? null);
    if (!news || !group || !group.in) continue;
    const { race, edition } = upcoming[i]!;
    return {
      key: `${edition.id}:${news.name}:${news.count}`, editionId: edition.id,
      race: { name: race.name, date: edition.date }, label: editionLabel(race, edition),
      canInvite: group.canInvite, goalShown: group.goalShown, news,
    };
  }
  return null;
}
