import { useState } from "react";
import { INPUT_CLS } from "../../constants";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field } from "../../components/ui/Field";
import { Modal } from "../../components/ui/Modal";
import { Notice } from "../../components/ui/Notice";
import { call, type Contribution, type CrawlItem, type Edition, type Race, type RaceQueue } from "../api";
import { day, distances, safeHref } from "../format";
import { ExtLink, LoadState, Pill, Section } from "../ui";
import { useAction, useLoad } from "../useLoad";

type CrawlKey = { source: string; source_key: string; date: string };
// What one decision acts on: a race and/or an edition, and the crawl item behind it if any.
type Target = { title: string; race: Race | null; edition: Edition | null; item: CrawlKey | null };

const keyOf = (i: CrawlItem): CrawlKey => ({ source: i.source, source_key: i.source_key, date: i.date });
// A review item added nothing: it acts on the item alone, never on the race it was matched to.
const crawlTarget = (i: CrawlItem): Target => i.status === "review"
  ? { title: i.candidate.name ?? i.source_key, race: null, edition: null, item: keyOf(i) }
  : { title: i.race?.name ?? i.candidate.name ?? i.source_key, race: i.race, edition: i.edition, item: keyOf(i) };

const verify = (t: Target, fix: { race?: Record<string, unknown>; edition?: Record<string, unknown> }, note: string) =>
  call("race.verify", {
    slug: t.race?.slug ?? null, editionId: t.edition?.id ?? null, item: t.item,
    race: fix.race ?? {}, edition: fix.edition ?? {}, note,
    // What was on screen: the server refuses a row its owner changed since.
    seen: {
      ...(t.race && { race: {
        name: t.race.name, city: t.race.city, country: t.race.country, url: t.race.url, terrain: t.race.terrain,
        lat: t.race.lat, lng: t.race.lng, distances: t.race.distances,
      } }),
      ...(t.edition && { edition: { date: t.edition.date, distance_km: t.edition.distance_km, elevation: t.edition.elevation } }),
    },
  });

const reject = (t: Target, note: string) =>
  call("race.reject", {
    // A verified race stays; only what is still unverified is removed.
    slug: t.race && !t.race.verified ? t.race.slug : null,
    editionId: t.edition && !t.edition.verified ? t.edition.id : null,
    item: t.item, note,
  });

// A typed number, comma or point; NaN when it does not parse or was cleared.
const toNum = (s: string): number => (s.trim() === "" ? NaN : Number(s.trim().replace(",", ".")));

// Corrects what the organiser's site says differently, then verifies. Only changed fields are sent.
function FixDialog({ target, onClose, onDone }: { target: Target; onClose: () => void; onDone: () => void }) {
  const { race, edition } = target;
  const [f, setF] = useState({
    name: race?.name ?? "", city: race?.city ?? "", country: race?.country ?? "", url: race?.url ?? "",
    terrain: race?.terrain ?? "", lat: race?.lat?.toString() ?? "", lng: race?.lng?.toString() ?? "",
    date: edition?.date ?? "", distance: edition?.distance_km.toString() ?? "", elevation: edition?.elevation.toString() ?? "",
    note: "",
  });
  const { busy, error, run } = useAction();
  const [invalid, setInvalid] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));

  const submit = async () => {
    const r: Record<string, unknown> = {}, ed: Record<string, unknown> = {};
    // A number that does not parse must not be dropped quietly: the old value would be published.
    const bad = [
      race && race.lat !== null && Number.isNaN(toNum(f.lat)) && "latitude",
      race && race.lng !== null && Number.isNaN(toNum(f.lng)) && "longitude",
      race && (f.lat.trim() !== "" && Number.isNaN(toNum(f.lat))) && "latitude",
      race && (f.lng.trim() !== "" && Number.isNaN(toNum(f.lng))) && "longitude",
      edition && Number.isNaN(toNum(f.distance)) && "distance",
      edition && Number.isNaN(toNum(f.elevation)) && "climb",
      edition && !f.date && "date",
      race && !f.name.trim() && "name",
    ].filter(Boolean);
    setInvalid(bad.length ? `Check the ${[...new Set(bad)].join(", ")}.` : null);
    if (bad.length) return;
    if (race) {
      if (f.name.trim() !== race.name) r.name = f.name.trim();
      if (f.city.trim() !== (race.city ?? "")) r.city = f.city.trim();
      if (f.country.trim().toUpperCase() !== (race.country ?? "")) r.country = f.country.trim().toUpperCase();
      if (f.url.trim() !== (race.url ?? "")) r.url = f.url.trim();
      if (f.terrain !== (race.terrain ?? "")) r.terrain = f.terrain;
      const lat = toNum(f.lat), lng = toNum(f.lng);
      if (!Number.isNaN(lat) && lat !== race.lat) r.lat = lat;
      if (!Number.isNaN(lng) && lng !== race.lng) r.lng = lng;
    }
    if (edition) {
      const km = toNum(f.distance), up = Math.round(toNum(f.elevation));
      if (f.date !== edition.date) ed.date = f.date;
      if (km !== edition.distance_km) ed.distance_km = km;
      if (up !== edition.elevation) ed.elevation = up;
    }
    if (await run(() => verify(target, { race: r, edition: ed }, f.note))) onDone();
  };

  const text = (id: keyof typeof f, label: string, type = "text") => (
    <Field id={`fix-${id}`} label={label}>
      <input id={`fix-${id}`} type={type} value={f[id]} onChange={set(id)} className={INPUT_CLS} />
    </Field>
  );

  return (
    <Modal onClose={onClose} label={`Fix and verify ${target.title}`} width="lg" padding="lg" spacing="loose">
      <h3 className="font-semibold">Fix and verify</h3>
      {race && (
        <div className="grid gap-3 sm:grid-cols-2">
          {text("name", "Official name")}
          {text("city", "City")}
          {text("country", "Country code")}
          {text("url", "Organiser's page")}
          {text("lat", "Latitude")}
          {text("lng", "Longitude")}
          <Field id="fix-terrain" label="Terrain">
            <select id="fix-terrain" value={f.terrain} onChange={set("terrain")} className={INPUT_CLS}>
              <option value="">Not set</option>
              <option value="road">Road</option>
              <option value="trail">Trail</option>
            </select>
          </Field>
        </div>
      )}
      {edition && (
        <div className="grid gap-3 sm:grid-cols-3">
          {text("date", "Date", "date")}
          {text("distance", "Distance (km)")}
          {text("elevation", "Climb (m)")}
        </div>
      )}
      {edition && edition.refs > 0 && (
        <Notice tone="warn">
          {edition.refs} runner{edition.refs === 1 ? "" : "s"} saved this edition. Their copy keeps the old date and distance until they accept the change in the app.
        </Notice>
      )}
      {target.item && text("note", "What you checked (kept on the crawl item)")}
      {edition && <p className="text-xs text-fg-muted">A distance the race does not list yet is added to its distances.</p>}
      {(invalid ?? error) && <Notice tone="error" live>{invalid ?? error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={busy} onClick={() => { void submit(); }}>Save and verify</Button>
      </div>
    </Modal>
  );
}

function RejectDialog({ target, onClose, onDone }: { target: Target; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const edition = target.edition && !target.edition.verified, race = target.race && !target.race.verified;
  const removes = edition
    ? `this unverified edition${race ? ", and the race too if it has no other edition" : ""}`
    : race ? "the unverified race and all its editions" : "";
  return (
    <Modal onClose={onClose} label={`Reject ${target.title}`} spacing="loose">
      <h3 className="font-semibold">Reject “{target.title}”?</h3>
      <p className="text-sm text-fg-muted">
        {removes ? `This removes ${removes} from the catalogue.` : "Nothing is removed from the catalogue."}
        {target.item && " The crawler will not propose it again."}
      </p>
      {target.item && (
        <Field id="reject-note" label="Why (kept on the crawl item)">
          <input id="reject-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={INPUT_CLS} />
        </Field>
      )}
      {error && <Notice tone="error" live>{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="danger" disabled={busy} onClick={() => { void run(() => reject(target, note)).then((ok) => { if (ok) onDone(); }); }}>Reject</Button>
      </div>
    </Modal>
  );
}

function RaceLines({ race, edition, fallback }: { race: Race | null; edition: Edition | null; fallback?: CrawlItem["candidate"] }) {
  const name = race?.name ?? fallback?.name ?? "Unnamed";
  const place = [race?.city ?? fallback?.city, race?.country ?? fallback?.country].filter(Boolean).join(", ");
  const km = edition ? `${edition.distance_km} km` : distances(race?.distances ?? fallback?.distances);
  const site = safeHref(race?.url ?? fallback?.organiserUrl);
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="font-medium break-words">{name}</p>
      <p className="text-xs text-fg-muted break-words">
        {[place, km, race?.terrain, edition && edition.elevation > 0 && `${edition.elevation} m climb`].filter(Boolean).join(" · ")}
      </p>
      {site && <p className="text-xs break-all"><ExtLink href={site}>Organiser's page</ExtLink> <span className="text-fg-muted">({new URL(site).hostname})</span></p>}
    </div>
  );
}

type Dialog = { kind: "fix" | "reject"; target: Target } | null;

function CrawlRow({ item, onOpen, onChanged }: { item: CrawlItem; onOpen: (d: Dialog) => void; onChanged: () => void }) {
  const { busy, error, run } = useAction();
  const target = crawlTarget(item);
  const source = safeHref(item.url);
  const inserted = item.status === "inserted";
  return (
    <li className="px-3 py-3 border-t border-line first:border-t-0 space-y-2">
      <div className="flex flex-wrap items-start gap-3">
        <Pill tone={inserted ? "accent" : "warn"}>{inserted ? "added" : "review"}</Pill>
        <div className="flex-1 min-w-0">
          {inserted
            ? <RaceLines race={item.race} edition={item.edition} fallback={item.candidate} />
            : <RaceLines race={null} edition={null} fallback={item.candidate} />}
          {!inserted && item.race && <p className="text-xs text-fg-muted break-words">Matched in the catalogue: {item.race.name}</p>}
        </div>
        <div className="text-sm text-right">
          <p className="tabular-nums">{day(item.edition?.date ?? item.date)}</p>
          <p className="text-xs text-fg-muted break-all">{source ? <ExtLink href={source}>{item.source}</ExtLink> : item.source}{source && ` (${new URL(source).hostname})`}</p>
        </div>
      </div>
      {item.note && <p className="text-xs text-warn-fg break-words">{item.note}</p>}
      {(item.edition?.refs ?? 0) > 0 && <p className="text-xs text-fg-muted">Saved by {item.edition?.refs} runner(s): it can be fixed, not removed.</p>}
      <div className="flex flex-wrap gap-2">
        {inserted
          ? <>
              <Button size="sm" disabled={busy} onClick={() => { void run(() => verify(target, {}, "")).then((ok) => { if (ok) onChanged(); }); }}>Verify</Button>
              <Button size="sm" variant="outline" onClick={() => onOpen({ kind: "fix", target })}>Fix and verify</Button>
            </>
          : <Button size="sm" variant="outline" disabled={busy}
              onClick={() => { void run(() => verify(target, {}, "handled by hand")).then((ok) => { if (ok) onChanged(); }); }}>
              Mark as handled
            </Button>}
        <Button size="sm" variant="quiet-danger" onClick={() => onOpen({ kind: "reject", target })}>Reject</Button>
      </div>
      {error && <Notice tone="error" live>{error}</Notice>}
    </li>
  );
}

function ContributionRow({ c, onOpen, onChanged }: { c: Contribution; onOpen: (d: Dialog) => void; onChanged: () => void }) {
  const { busy, error, run } = useAction();
  const targets: Target[] = c.editions.length
    ? c.editions.map((e) => ({ title: c.race.name, race: c.race, edition: e, item: null }))
    : [{ title: c.race.name, race: c.race, edition: null, item: null }];
  const verifyAll = async () => { for (const t of targets) await verify(t, {}, ""); };
  return (
    <li className="px-3 py-3 border-t border-line first:border-t-0 space-y-2">
      <div className="flex flex-wrap items-start gap-3">
        <Pill tone={c.race.verified ? "plain" : "accent"}>{c.race.verified ? "new edition" : "new race"}</Pill>
        <div className="flex-1 min-w-0"><RaceLines race={c.race} edition={null} /></div>
      </div>
      <ul className="text-sm space-y-1">
        {targets.filter((t) => t.edition).map((t) => (
          <li key={t.edition!.id} className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums">{day(t.edition!.date)} · {t.edition!.distance_km} km</span>
            {t.edition!.refs > 0 && <span className="text-xs text-fg-muted">saved by {t.edition!.refs}</span>}
            <Button size="sm" variant="ghost" onClick={() => onOpen({ kind: "fix", target: t })}>Fix and verify</Button>
            <Button size="sm" variant="quiet-danger" onClick={() => onOpen({ kind: "reject", target: t })}>Reject</Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => { void run(verifyAll).then(onChanged); }}>Verify all</Button>
        {!c.editions.length && <>
          <Button size="sm" variant="outline" onClick={() => onOpen({ kind: "fix", target: targets[0]! })}>Fix and verify</Button>
          <Button size="sm" variant="quiet-danger" onClick={() => onOpen({ kind: "reject", target: targets[0]! })}>Reject</Button>
        </>}
      </div>
      {error && <Notice tone="error" live>{error}</Notice>}
    </li>
  );
}

export function Races() {
  const { data, error, loading, reload } = useLoad<RaceQueue>("races");
  const [dialog, setDialog] = useState<Dialog>(null);
  const done = () => { setDialog(null); reload(); };
  return (
    <>
      <Section title="Runner contributions">
        <LoadState loading={loading && !data} error={error} onRetry={reload} />
        {data && (
          <Card variant="bordered" padding="none">
            <ul>
              {data.contributions.map((c) => <ContributionRow key={c.race.slug} c={c} onOpen={setDialog} onChanged={reload} />)}
              {data.contributions.length === 0 && <li className="px-3 py-4 text-sm text-fg-muted">Nothing to verify.</li>}
            </ul>
          </Card>
        )}
        <p className="text-xs text-fg-muted">
          Check each against the organiser's own site first. Verifying thanks the contributor in the app; the thank-you email is still sent by hand.
        </p>
      </Section>
      <Section title="Crawler queue">
        {data && (
          <Card variant="bordered" padding="none">
            <ul>
              {data.crawl.map((i) => <CrawlRow key={`${i.source}|${i.source_key}|${i.date}`} item={i} onOpen={setDialog} onChanged={reload} />)}
              {data.crawl.length === 0 && <li className="px-3 py-4 text-sm text-fg-muted">The queue is empty.</li>}
            </ul>
          </Card>
        )}
        {data && (
          <p className="text-xs text-fg-muted">
            “Added” is already in the catalogue, unverified. “Review” was not added: add it by hand if it holds up, then mark it as handled.
            {data.waiting > 0 && ` ${data.waiting} more are waiting for a second source.`}
          </p>
        )}
      </Section>
      {dialog?.kind === "fix" && <FixDialog target={dialog.target} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "reject" && <RejectDialog target={dialog.target} onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}
