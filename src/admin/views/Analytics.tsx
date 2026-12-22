import { useState } from "react";
import { INPUT_CLS } from "../../constants";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Field } from "../../components/ui/Field";
import { cx } from "../../components/ui/cx";
import type { Counts, Metrics, NowMetrics, RangeMetrics } from "../api";
import { day, num, usd } from "../format";
import { PRESETS, bucketSeries, delta, isValidRange, presetRange, previousRange, rangeDays, utcDay, type Bucket, type Period } from "../periods";
import { LoadState, Section } from "../ui";
import { useLoad } from "../useLoad";

function Delta({ now, before }: { now: number | null; before: number | null | undefined }) {
  const d = now === null ? null : delta(now, before);
  if (!d || before === null || before === undefined) return null;
  const sign = d.pct === null ? "new" : `${d.pct > 0 ? "+" : ""}${d.pct}%`;
  return (
    <span className="text-xs text-fg-muted">
      was {num(before)}{" "}
      <span className={cx("font-semibold", d.dir === "up" && "text-ok-fg", d.dir === "down" && "text-danger-fg")}>{d.dir === "flat" ? "same" : sign}</span>
    </span>
  );
}

function Tile({ label, value, now, before, hint }: { label: string; value: string; now: number | null; before: number | null | undefined; hint?: string }) {
  return (
    <Card variant="bordered" padding="sm" className="space-y-0.5">
      <p className="text-xs text-fg-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-xs text-fg-faint">{hint}</p> : <Delta now={now} before={before} />}
    </Card>
  );
}

type RowDef = { label: string; now: number; before?: number | undefined };

function Table({ title, rows, note }: { title: string; rows: RowDef[]; note?: string }) {
  return (
    <Card variant="bordered" className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <dl className="text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3 py-1 border-t border-line first:border-t-0">
            <dt className="text-fg-subtle">{r.label}</dt>
            <dd className="flex items-baseline gap-2 tabular-nums">
              <Delta now={r.now} before={r.before} />
              <span className="font-semibold">{num(r.now)}</span>
            </dd>
          </div>
        ))}
        {rows.length === 0 && <p className="text-fg-muted">Nothing in this period.</p>}
      </dl>
      {note && <p className="text-xs text-fg-muted">{note}</p>}
    </Card>
  );
}

const countRows = (now: Counts, before: Counts | undefined): RowDef[] =>
  Object.entries(now).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, n]) => ({ label, now: n, before: before ? before[label] ?? 0 : undefined }));

function Bars({ title, buckets, pick }: { title: string; buckets: Bucket[]; pick: (b: Bucket) => number }) {
  const max = Math.max(1, ...buckets.map(pick));
  const total = buckets.reduce((s, b) => s + pick(b), 0);
  const W = 600, H = 120, gap = buckets.length > 80 ? 0.5 : 2, w = W / Math.max(1, buckets.length);
  const first = buckets[0], last = buckets[buckets.length - 1];
  return (
    <Card variant="bordered" className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-xs text-fg-muted tabular-nums">{num(total)} in total, peak {num(max === 1 && total === 0 ? 0 : max)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${num(total)} in total`} className="w-full h-28" preserveAspectRatio="none">
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-line-strong" strokeWidth="1" />
        {buckets.map((b, i) => {
          const h = (pick(b) / max) * (H - 6);
          return (
            <rect key={b.label} x={i * w + gap / 2} y={H - h} width={Math.max(0.5, w - gap)} height={h} className="fill-accent">
              <title>{`${b.label}: ${num(pick(b))}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="flex justify-between text-2xs text-fg-faint tabular-nums">
        <span>{first?.label ?? ""}</span>
        <span>{last?.label ?? ""}</span>
      </div>
    </Card>
  );
}

function RightNow({ now }: { now: NowMetrics }) {
  return (
    <Section title="Right now">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <Tile label="Accounts" value={num(now.users.total)} now={null} before={null} hint={`${num(now.users.onboarded)} onboarded`} />
        <Tile label="Premium" value={num(now.users.premium)} now={null} before={null} hint="active entitlements" />
        <Tile label="Current plans" value={num(now.plans.total)} now={null} before={null} hint={`${num(now.plans.upcoming_race)} with a race ahead`} />
        <Tile label="Runs in logs" value={num(now.runs.total)} now={null} before={null} hint="all time" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Table title="Plans by style" rows={countRows(now.plans.by_style, undefined)} />
        <Table title="Connected integrations" rows={countRows(now.integrations, undefined)} />
        <Table title="Sharing" rows={[
          { label: "Runners with a live link", now: now.live?.runners_with_link ?? 0 },
          { label: "Shared cards online", now: now.share_page?.live ?? 0 },
          { label: "Race groups of 2 or more, race ahead", now: now.race_groups?.active ?? 0 },
        ]} />
        <Table title="Feedback, all time" rows={[
          { label: "Beta feedback", now: now.feedback.beta_total },
          { label: "Coach answers flagged", now: now.feedback.coach_flags_total },
        ]} />
      </div>
    </Section>
  );
}

function PeriodBody({ cur, prev }: { cur: RangeMetrics; prev: RangeMetrics | null }) {
  const buckets = bucketSeries(cur.series);
  const unit = cur.series.length <= 62 ? "day" : cur.series.length <= 370 ? "week" : "month";
  return (
    <>
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
        <Tile label="New runners" value={num(cur.signups.n)} now={cur.signups.n} before={prev?.signups.n} />
        <Tile label="Active runners" value={num(cur.active)} now={cur.active} before={prev?.active}
          {...(cur.active === null && { hint: "only for a period ending today" })} />
        <Tile label="Runs logged" value={num(cur.runs.n)} now={cur.runs.n} before={prev?.runs.n} />
        <Tile label="Distance (km)" value={num(cur.runs.km)} now={cur.runs.km} before={prev?.runs.km} />
        <Tile label="Coach conversations" value={num(cur.coach.conversations)} now={cur.coach.conversations} before={prev?.coach.conversations} />
        <Tile label="Coach spend" value={usd(cur.coach.cost.usd)} now={null} before={null}
          hint={prev ? `was ${usd(prev.coach.cost.usd)}` : cur.coach.cost.unpriced.length ? "some models unpriced" : "list price, no caching"} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Bars title={`Runs per ${unit}`} buckets={buckets} pick={(b) => b.runs} />
        <Bars title={`New runners per ${unit}`} buckets={buckets} pick={(b) => b.signups} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Table title="New runners, followed through" note="Where this period's signups stand today." rows={[
          { label: "Signed up", now: cur.signups.n, before: prev?.signups.n },
          { label: "Onboarded", now: cur.signups.onboarded, before: prev?.signups.onboarded },
          { label: "Built a plan", now: cur.signups.planned, before: prev?.signups.planned },
          { label: "Logged a run", now: cur.signups.ran, before: prev?.signups.ran },
        ]} />
        <Table title="Sign-in method" rows={countRows(cur.signups.by_provider, prev?.signups.by_provider)} />
        <Table title="Runs" note="By the run's own date, so an import of old runs lands in the past." rows={[
          { label: "Runners who logged one", now: cur.runs.runners, before: prev?.runs.runners },
          { label: "GPS-recorded", now: cur.runs.gps, before: prev?.runs.gps },
          { label: "Cross-training", now: cur.runs.cross_training, before: prev?.runs.cross_training },
        ]} />
        <Table title="Coach" rows={[
          { label: "Runners who used it", now: cur.coach.users, before: prev?.coach.users },
          { label: "Proposals accepted", now: cur.coach.accepted, before: prev?.coach.accepted },
        ]} {...(cur.coach.cost.unpriced.length > 0 && { note: `Not in spend: ${cur.coach.cost.unpriced.join(", ")}` })} />
        <Table title="Live sharing" note="Watched means at least one page load saw the run live; loads are not people." rows={[
          { label: "Runs shared live", now: cur.live.runs, before: prev?.live.runs },
          { label: "Runners", now: cur.live.runners, before: prev?.live.runners },
          { label: "Watched", now: cur.live.watched, before: prev?.live.watched },
          { label: "Page loads", now: cur.live.page_loads, before: prev?.live.page_loads },
          { label: "Runs cheered", now: cur.live.cheered, before: prev?.live.cheered },
          { label: "Cheers", now: cur.live.cheers, before: prev?.live.cheers },
        ]} />
        <Table title="Share cards" rows={[
          { label: "Run card opened", now: cur.share_card.opened, before: prev?.share_card.opened },
          { label: "Run card shared", now: cur.share_card.shared, before: prev?.share_card.shared },
          { label: "Run card saved", now: cur.share_card.saved, before: prev?.share_card.saved },
          { label: "Badge, stats, year opened", now: cur.share_card.moments_opened, before: prev?.share_card.moments_opened },
          { label: "Badge, stats, year handed off", now: cur.share_card.moments_shared, before: prev?.share_card.moments_shared },
          { label: "Card pages created", now: cur.share_page.created, before: prev?.share_page.created },
        ]} />
        <Table title="Store link scans" rows={[
          { label: "Scans", now: cur.qr.n, before: prev?.qr.n },
          ...countRows(cur.qr.by_src, prev?.qr.by_src),
        ]} />
        <Table title="Running it together" rows={[
          { label: "Groups started", now: cur.race_groups.created, before: prev?.race_groups.created },
          { label: "Joined by link", now: cur.race_groups.joins, before: prev?.race_groups.joins },
          { label: "of which new runners", now: cur.race_groups.new_runner_joins, before: prev?.race_groups.new_runner_joins },
        ]} />
        <Table title="How new runners found the app" note="Self-reported and kept per calendar month: every month the period touches is counted whole."
          rows={countRows(cur.signup_source, prev?.signup_source)} />
        <Table title="Which link brought them" note="Android and web only, per calendar month." rows={countRows(cur.signup_link, prev?.signup_link)} />
        <Table title="Feedback" rows={[
          { label: "Beta feedback", now: cur.feedback.beta, before: prev?.feedback.beta },
          { label: "Coach answers flagged", now: cur.feedback.coach_flags, before: prev?.feedback.coach_flags },
        ]} />
      </div>
    </>
  );
}

export function Analytics() {
  const [today] = useState(() => utcDay(new Date()));
  const [period, setPeriod] = useState<Period>(() => ({ id: "last7", range: presetRange("last7", today) }));
  const [compare, setCompare] = useState(true);
  const [custom, setCustom] = useState(period.range);
  const prev = previousRange(period);
  const comparable = isValidRange(prev);

  const { data, error, loading, reload } = useLoad<Metrics>("metrics", {
    from: period.range.from, to: period.range.to,
    ...(compare && comparable && { prevFrom: prev.from, prevTo: prev.to }),
  });

  const customOk = isValidRange(custom);
  const pick = (p: Period) => { setPeriod(p); setCustom(p.range); };

  return (
    <>
      <Section title="Stats" aside={<Chip on={compare} onClick={() => setCompare((c) => !c)}>Compare with the period before</Chip>}>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <Chip key={p.id} on={period.id === p.id} size="pill" onClick={() => pick({ id: p.id, range: presetRange(p.id, today) })}>{p.label}</Chip>
          ))}
        </div>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (customOk) setPeriod({ id: "custom", range: custom }); }}>
          <Field id="stats-from" label="From">
            <input id="stats-from" type="date" max={custom.to} value={custom.from} className={INPUT_CLS}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
          </Field>
          <Field id="stats-to" label="To">
            <input id="stats-to" type="date" min={custom.from} value={custom.to} className={INPUT_CLS}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          </Field>
          <Button type="submit" variant="outline" disabled={!customOk}>Show these dates</Button>
        </form>
        <p className="text-sm text-fg-muted">
          {day(period.range.from)} to {day(period.range.to)} ({rangeDays(period.range)} days, UTC)
          {compare && comparable && <>, against {day(prev.from)} to {day(prev.to)}</>}
          {!customOk && <span className="text-danger-fg"> · Pick a start before the end, at most 800 days apart.</span>}
        </p>
        <LoadState loading={loading} error={error} onRetry={reload} />
        {data && <PeriodBody cur={data.current} prev={compare ? data.previous : null} />}
      </Section>
      {data && <RightNow now={data.now} />}
    </>
  );
}
