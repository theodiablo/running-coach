import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../config";
import { supabase } from "./client";

// `forbidden`: not an admin. `code_required` / `code_stale`: enter a code. `rejected`: a rule refused the change.
export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, detail?: string) {
    super(detail || code);
    this.code = code;
  }
}

export async function call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new ApiError("signed_out");
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}`, apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ action, ...params }),
    });
  } catch {
    throw new ApiError("network", "Could not reach the server.");
  }
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string; detail?: string } | null;
  if (!res.ok || !body) throw new ApiError(body?.error ?? `http_${res.status}`, body?.detail);
  return body.data as T;
}

export type Counts = Record<string, number>;
export type Cost = { usd: number; unpriced: string[] };

export type RangeMetrics = {
  from: string; to: string;
  signups: { n: number; by_provider: Counts; onboarded: number; planned: number; ran: number };
  active: number | null;
  runs: { n: number; runners: number; gps: number; cross_training: number; km: number };
  coach: { conversations: number; users: number; accepted: number; cost: Cost };
  feedback: { beta: number; coach_flags: number };
  qr: { n: number; by_platform: Counts; by_src: Counts };
  live: { runs: number; runners: number; public: number; watched: number; page_loads: number; cheered: number; cheers: number };
  share_card: { opened: number; shared: number; saved: number; moments_opened: number; moments_shared: number };
  share_page: { created: number };
  race_groups: { created: number; joins: number; new_runner_joins: number };
  signup_source: Counts;
  signup_link: Counts;
  series: { d: string; signups: number; runs: number }[];
};

export type NowMetrics = {
  generated_at: string;
  users: { total: number; onboarded: number; premium: number };
  runs: { total: number };
  plans: { total: number; upcoming_race: number; by_style: Counts };
  coach: { conversations_total: number; cost?: Record<string, Cost> };
  feedback: { beta_total: number; coach_flags_total: number };
  integrations: Counts;
  live?: { runners_with_link: number; runs_total: number };
  race_groups?: { active: number };
  share_page?: { live: number; removed: number };
};

export type Metrics = { current: RangeMetrics; previous: RangeMetrics | null; now: NowMetrics };

export type Race = {
  slug: string; name: string; city: string | null; country: string | null; lat: number | null; lng: number | null;
  distances: unknown; url: string | null; terrain: string | null; verified: boolean; contributed: boolean;
};
export type Edition = {
  id: string; date: string; distance_km: number; elevation: number; verified: boolean; contributed: boolean; refs: number;
};
export type CrawlItem = {
  source: string; source_key: string; date: string; verdict: string; status: "inserted" | "review"; note: string | null; url: string;
  candidate: { name: string | null; city: string | null; country: string | null; distances: unknown; organiserUrl: string | null };
  race: Race | null; edition: Edition | null;
};
export type Contribution = { race: Race; editions: Edition[] };
export type RaceQueue = { crawl: CrawlItem[]; contributions: Contribution[]; waiting: number };

export type Report = {
  id: string; created_at: string; reason: string; note: string | null; race_slug: string | null; edition_id: string | null;
  race_name: string | null; card: { token: string; style: string; live: boolean; has_image: boolean } | null;
};

export type AuditRow = { at: string; action: string; target: string | null; session: string | null };
