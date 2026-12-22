import { useEffect, useState } from "react";
import { Card } from "../../components/ui/Card";
import type { RaceQueue, Report } from "../api";
import { safeHref, stamp } from "../format";
import { JOBS, REPO, workflowUrl } from "../links";
import { ExtLink, LoadState, Pill, Section, type Tone } from "../ui";
import { useLoad } from "../useLoad";

type JobRun = { file: string; label: string; conclusion: string | null; at: string | null; url: string | null };

// GitHub's public API, unauthenticated (60 requests an hour per address), so the answer is kept 10 minutes.
const CACHE_KEY = "rc-admin-jobs";
const CACHE_MS = 10 * 60 * 1000;

async function loadJobs(): Promise<JobRun[]> {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { at: number; runs: JobRun[] } | null;
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.runs;
  } catch { /* a broken cache is just a miss */ }
  let complete = true;
  const runs = await Promise.all(JOBS.map(async (j): Promise<JobRun> => {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${j.file}/runs?per_page=1&branch=main&status=completed`);
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { workflow_runs?: { conclusion: string | null; created_at: string; html_url: string }[] };
      const run = body.workflow_runs?.[0];
      return { ...j, conclusion: run?.conclusion ?? null, at: run?.created_at ?? null, url: safeHref(run?.html_url) };
    } catch {
      complete = false;
      return { ...j, conclusion: null, at: null, url: null };
    }
  }));
  // A rate-limited answer is not kept: it would hide a failed job for ten minutes.
  if (complete) try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), runs })); } catch { /* storage full or off */ }
  return runs;
}

const jobTone = (c: string | null): Tone => (c === "success" ? "ok" : c === "failure" || c === "timed_out" ? "bad" : "plain");
const jobWord = (c: string | null): string => (c === "success" ? "ok" : c === "failure" ? "failed" : c ?? "unknown");

function Row({ tone, children, href, cta }: { tone: Tone; children: React.ReactNode; href: string; cta: string }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 border-t border-line first:border-t-0 text-sm">
      <Pill tone={tone}>{tone === "ok" ? "clear" : "to do"}</Pill>
      <span className="flex-1 min-w-0">{children}</span>
      <a href={href} className="text-accent-fg hover:underline whitespace-nowrap">{cta}</a>
    </li>
  );
}

export function Today() {
  const races = useLoad<RaceQueue>("races");
  const reports = useLoad<Report[]>("reports");
  const [jobs, setJobs] = useState<JobRun[] | null>(null);

  useEffect(() => {
    let live = true;
    void loadJobs().then((runs) => { if (live) setJobs(runs); });
    return () => { live = false; };
  }, []);

  const added = races.data?.crawl.filter((c) => c.status === "inserted").length ?? 0;
  const held = races.data?.crawl.filter((c) => c.status === "review").length ?? 0;
  const contributions = races.data?.contributions.length ?? 0;
  const cards = reports.data?.filter((r) => r.card).length ?? 0;
  const raceReports = (reports.data?.length ?? 0) - cards;
  const failed = jobs?.filter((j) => jobTone(j.conclusion) === "bad") ?? [];

  return (
    <>
      <Section title="Needs you">
        <LoadState loading={(races.loading && !races.data) || (reports.loading && !reports.data)} error={races.error ?? reports.error}
          onRetry={() => { races.reload(); reports.reload(); }} />
        {races.data && reports.data && (
          <Card variant="bordered" padding="none">
            <ul>
              <Row tone={cards ? "bad" : "ok"} href="#reports" cta="Reports">
                {cards ? <><strong>{cards}</strong> shared card{cards === 1 ? "" : "s"} reported by a visitor.</> : "No shared card is reported."}
              </Row>
              <Row tone={raceReports ? "warn" : "ok"} href="#reports" cta="Reports">
                {raceReports ? <><strong>{raceReports}</strong> race report{raceReports === 1 ? "" : "s"} from runners.</> : "No race report is open."}
              </Row>
              <Row tone={contributions ? "warn" : "ok"} href="#races" cta="Race queue">
                {contributions ? <><strong>{contributions}</strong> race{contributions === 1 ? "" : "s"} added by runners to verify.</> : "No runner contribution is waiting."}
              </Row>
              <Row tone={added + held ? "warn" : "ok"} href="#races" cta="Race queue">
                {added + held
                  ? <>Crawler: <strong>{added}</strong> added to confirm, <strong>{held}</strong> held for review.</>
                  : "The crawler's queue is empty."}
              </Row>
              {failed.map((j) => (
                <Row key={j.file} tone="bad" href="#links" cta="Logs and jobs"><strong>{j.label}</strong> failed on its last run.</Row>
              ))}
            </ul>
          </Card>
        )}
      </Section>

      <Section title="Scheduled jobs">
        {!jobs && <p className="text-sm text-fg-muted" role="status">Loading…</p>}
        {jobs && (
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
            {jobs.map((j) => (
              <Card key={j.file} variant="bordered" padding="sm" className="space-y-1">
                <Pill tone={jobTone(j.conclusion)}>{jobWord(j.conclusion)}</Pill>
                <p className="text-sm font-medium"><ExtLink href={j.url ?? workflowUrl(j.file)}>{j.label}</ExtLink></p>
                <p className="text-xs text-fg-muted">{j.at ? stamp(j.at) : "No run found"}</p>
              </Card>
            ))}
          </div>
        )}
        <p className="text-xs text-fg-muted">Last completed run on main, read from GitHub's public API. Checked at most every 10 minutes.</p>
      </Section>
    </>
  );
}
