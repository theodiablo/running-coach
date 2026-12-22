import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { Notice } from "../components/ui/Notice";
import { PanelSheet } from "../components/ui/PanelSheet";
import { Segmented } from "../components/ui/Segmented";
import { MapPin, Check, Plus, AlertTriangle, Loader } from "lucide-react";
import { INPUT_CLS, INPUT_ERR_CLS, LABEL_CLS } from "../constants";
import { track } from "../telemetry";
import { LocationPicker } from "../components/LocationPicker";
import { deleteRace, duplicateRefusal, findRaceDuplicates, listKnownRaces } from "../races";
import type { RaceDuplicate, RaceTerrain } from "../races";
import { useRaceDuplicates } from "../hooks/useRaceDuplicates";
import { rememberRaces } from "../utils/races";
import { climbLooksHigh, raceDateBounds, raceDateInBounds, raceUrl, tidyName } from "../utils/raceForm";
import { fmt, ymd } from "../utils/format";
import { notifyContribution } from "../notify";
import { countryCode, countryName } from "../utils/country";
import { guessCountry } from "../utils/guessCountry";
import { reverseGeocode } from "../utils/geocode";
import { CountryPicker } from "../components/CountryPicker";
import type { CatalogueRace, CatalogueEdition } from "../types";

type LatLng = { lat: number; lng: number };
type RaceForm = {
  name: string;
  city: string;
  cityFromMap: boolean;   // filled by the last pin, so the next pin may replace it
  country: string;
  url: string;
  date: string;
  distanceKm: string | number;
  elevation: string | number;
};
type RaceFormPrefill = { date?: string; distanceKm?: string | number; elevation?: string | number };
type RaceFormModalProps = {
  addRace: (race: { name?: string; city?: string | null; country?: string | null; lat?: number | null; lng?: number | null; distances?: number[]; url?: string | null; terrain?: RaceTerrain | null; distinctFrom?: string[] }) => Promise<CatalogueRace>;
  addEdition: (edition: { raceSlug: string; date: string; distanceKm: number; elevation: number }) => Promise<CatalogueEdition>;
  onContributed?: (() => void | Promise<void>) | undefined;
  showToast: (msg: string, type?: string) => void;
  onClose: () => void;
  prefill?: RaceFormPrefill | undefined;
  onCreated?: ((editionId: string, existing?: boolean) => void) | undefined;
  onUseExisting?: ((race: CatalogueRace, editionId: string | null) => void) | undefined;
};
type FieldErrors = { url?: string | undefined; date?: string | undefined; city?: string | undefined };
// `refused`: the database turned the save down; `distinctFrom`: races the runner already said it isn't;
// `adding`: a date for an existing race, where "a different race" would mean a race nobody asked for.
type Dupe = { match: RaceDuplicate; refused: boolean; distinctFrom: string[]; adding: boolean };

// "Add a race": contributes to the SHARED catalogue (instant, global); new entries are always unverified
// and tagged so. Duplicates are caught live and again on submit (docs/races.md, "Duplicates").
// `onCreated(editionId, existing)` hands the edition back instead of toast-and-close;
// `onUseExisting` opens an already-listed race the runner picked instead of adding theirs.
export function RaceFormModal({ addRace, addEdition, onContributed, showToast, onClose, prefill, onCreated, onUseExisting }: RaceFormModalProps) {
  const { t, i18n } = useTranslation();
  const [selected, setSelected] = useState<CatalogueRace | null>(null); // an existing race to add a date to
  const [f, setF] = useState<RaceForm>(() => ({ name: "", city: "", cityFromMap: false, country: guessCountry() ?? "", url: "",
    date: prefill?.date || "", distanceKm: prefill?.distanceKm ?? "", elevation: prefill?.elevation ?? "" }));
  const [loc, setLoc] = useState<LatLng | null>(null);   // { lat, lng } picked on the map
  const [terrain, setTerrain] = useState<RaceTerrain>("road");
  const [showPicker, setShowPicker] = useState(false);
  const [locating, setLocating] = useState(false);
  const reverseSeq = useRef(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<FieldErrors>({});
  const [pinCountry, setPinCountry] = useState<string | null>(null);
  const [dupe, setDupe] = useState<Dupe | null>(null);
  const [today] = useState(() => ymd(new Date()));
  const set = (k: Exclude<keyof RaceForm, "cityFromMap">, v: string | number) => setF(prev => ({ ...prev, [k]: v }));

  // Live duplicate lookup on everything typed so far (skipped once a race is selected).
  const q = tidyName(f.name);
  const distNum = parseFloat(String(f.distanceKm));
  const dupQuery = { name: q, country: countryCode(f.country), lat: loc?.lat ?? null, lng: loc?.lng ?? null,
    date: f.date || null, distanceKm: distNum > 0 ? distNum : null };
  const liveOn = !selected && !dupe && (q.length >= 2 || !!(loc && dupQuery.date && dupQuery.distanceKm));
  const matches = useRaceDuplicates(dupQuery, liveOn).map(d => d.race);
  const urlPreview = f.url.trim() ? raceUrl(f.url) : null;
  const pinCountryOff = !!pinCountry && !!countryCode(f.country) && pinCountry !== countryCode(f.country);
  const climbHigh = climbLooksHigh(distNum, parseInt(String(f.elevation), 10) || 0, selected?.terrain || terrain);
  const dateBounds = raceDateBounds(today);

  // A pin fills the country, and the city unless the runner typed their own.
  const confirmLocation = (p: LatLng) => {
    setLoc(p);
    setPinCountry(null);
    setShowPicker(false);
    const seq = ++reverseSeq.current;
    setLocating(true);
    void reverseGeocode(p).then(place => {
      if (seq !== reverseSeq.current) return;
      setLocating(false);
      if (!place) return;
      setPinCountry(countryCode(place.country));
      setF(prev => {
        const fillCity = !!place.city && (!prev.city.trim() || prev.cityFromMap);
        return { ...prev, country: place.country ?? prev.country, ...(fillCity ? { city: place.city ?? "", cityFromMap: true } : {}) };
      });
    });
  };

  // `target`: an existing race to add the date to; null creates a new race. `distinctFrom`: the
  // listed races the runner said this isn't; the lookup then asks only about the rest.
  const submit = async (target: CatalogueRace | null = selected, distinctFrom: string[] = []) => {
    if (locating) return;   // the pin's country is still on its way
    setErr("");
    const dist = parseFloat(String(f.distanceKm));
    if (!f.date || !dist) { setErr(t("races.form.errors.dateDistance")); return; }
    const name = tidyName(f.name);
    if (!target && name.length < 3) { setErr(t("races.form.errors.name")); return; }
    const country = countryCode(f.country);
    if (!target && !country) { setErr(t("races.form.errors.country")); return; }
    const city = tidyName(f.city);
    const errs: FieldErrors = {};
    if (!raceDateInBounds(f.date, today)) errs.date = t("races.form.errors.dateRange");
    if (!target && city.length === 1) errs.city = t("races.form.errors.city");
    if (!target && f.url.trim() && !raceUrl(f.url)) errs.url = t("races.form.errors.url");
    setFieldErr(errs);
    if (Object.keys(errs).length) return;
    const elevation = f.elevation ? parseInt(String(f.elevation), 10) : 0;
    const lookup = { name, country, lat: loc?.lat ?? null, lng: loc?.lng ?? null, date: f.date, distanceKm: dist };
    setBusy(true);
    if (!target) {
      try {
        const strong = (await findRaceDuplicates(lookup))
          .find(d => d.strong && !distinctFrom.includes(d.race.slug || d.race.id));
        if (strong) { setDupe({ match: strong, refused: false, distinctFrom, adding: false }); setBusy(false); return; }
      } catch (e) {
        console.error("race duplicate check failed", e);   // never blocks: the database rule still stands
      }
    }
    // Track a race we create here so we can roll it back if the follow-up
    // addEdition fails — otherwise a childless race lingers in the catalogue.
    let createdRaceSlug: string | null = null;
    try {
      let raceSlug: string, created: CatalogueEdition;
      if (target) {
        raceSlug = target.slug || target.id;
        // That race day is already there: hand it back rather than fail on the unique edition.
        const same = target.editions.find(e => e.date === f.date && Math.abs(e.distanceKm - dist) <= 0.5);
        if (same) {
          setDupe({ match: { race: target, strong: true, editionId: same.id }, refused: false, distinctFrom, adding: true });
          setBusy(false);
          return;
        }
        created = await addEdition({ raceSlug, date: f.date, distanceKm: dist, elevation });
        track("race_contributed", { kind: "edition" });
        notifyContribution({ type: "edition", editionId: created.id });
      } else {
        const race = await addRace({
          name, city: city || null, country,
          lat: loc?.lat ?? null, lng: loc?.lng ?? null, distances: [dist], url: raceUrl(f.url), terrain, distinctFrom,
        });
        raceSlug = race.slug || race.id;
        createdRaceSlug = raceSlug;
        created = await addEdition({ raceSlug, date: f.date, distanceKm: dist, elevation });
        track("race_contributed", { kind: "race" });
        notifyContribution({ type: "race", raceSlug, editionId: created.id });
      }
      await onContributed?.();
      // Hand the new edition back when the caller wants it (onboarding promotes it
      // to the training target + shows its own confirmation); otherwise toast.
      if (onCreated) onCreated(created.id);
      else showToast(t("races.form.addedToast"));
      onClose();
    } catch (e) {
      console.error("add race failed", e);
      // Roll back a just-created race whose edition didn't land, so we don't
      // leave an orphan in the shared catalogue. Best-effort — already failing.
      if (createdRaceSlug) deleteRace(createdRaceSlug).catch(() => {});
      const refusal = duplicateRefusal(e);
      // Fetched by the refused edition, not the ranked lookup, which can leave it out.
      const race = refusal?.editionId
        ? (await listKnownRaces({ editionIds: [refusal.editionId] }).catch(() => []))
          .find(r => (r.slug || r.id) === refusal.raceSlug)
        : null;
      if (refusal && race) {
        setDupe({ match: { race, strong: true, editionId: refusal.editionId }, refused: true, distinctFrom, adding: !!target });
      }
      else setErr(t("races.form.errors.save"));
      setBusy(false);
    }
  };

  const pickExisting = (d: RaceDuplicate) => {
    rememberRaces([d.race]);
    if (onCreated && d.editionId) onCreated(d.editionId, true);
    else if (onUseExisting) onUseExisting(d.race, d.editionId);
    else showToast(t("races.form.dupe.usedToast"));
    onClose();
  };

  const addDateTo = (race: CatalogueRace) => {
    setSelected(race);
    setDupe(null);
    void submit(race);
  };

  return (
    <>
    <PanelSheet title={t("races.form.title")} onClose={onClose}>
      {dupe ? <DuplicatePrompt dupe={dupe} busy={busy} onUse={() => pickExisting(dupe.match)}
        onAddDate={() => addDateTo(dupe.match.race)}
        onDifferent={() => { setDupe(null); void submit(null, [...dupe.distinctFrom, dupe.match.race.slug || dupe.match.race.id]); }}
        onBack={() => setDupe(null)}/> : <>
      {selected ? (
        <div className="flex items-center justify-between gap-2 bg-raised/50 rounded-xl p-3">
          <div className="min-w-0">
            <p className="text-xs text-fg-muted">{t("races.form.addingDateTo")}</p>
            <p className="font-semibold truncate">{selected.name}</p>
          </div>
          <button onClick={() => setSelected(null)} className="text-xs text-accent-fg hover:text-accent-fg-soft shrink-0">{t("races.form.change")}</button>
        </div>
      ) : (
        <>
          <Field id="race-name" label={t("races.form.name")}>
            <input id="race-name" value={f.name} onChange={e => set("name", e.target.value)} placeholder={t("races.form.namePlaceholder")} maxLength={120} className={INPUT_CLS}/>
          </Field>
          {matches.length > 0 && (
            <div className="rounded-xl border border-line bg-page/40 p-2 space-y-1">
              <p className="text-2xs text-fg-muted px-1">{t("races.form.alreadyListed")}</p>
              {matches.map(r => (
                <button key={r.slug} onClick={() => setSelected(r)}
                  className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-raised/60 text-sm flex items-center gap-2">
                  <Check size={13} className="text-ok-bright shrink-0"/>
                  <span className="truncate">{r.name}<span className="text-fg-faint"> · {[r.city, r.country].filter(Boolean).join(", ")}</span></span>
                </button>
              ))}
            </div>
          )}
          <div role="group" aria-labelledby="race-location-label">
            <span id="race-location-label" className={LABEL_CLS}>{t("races.form.location")}</span>
            {!loc && <p className="text-2xs text-fg-faint -mt-1 mb-1.5">{t("races.form.locationHint")}</p>}
            {loc ? (
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5 text-sm text-ok-bright"><MapPin size={14}/>{t("races.form.locationSet")}</span>
                {locating && <Loader size={13} className="animate-spin text-fg-muted" aria-label={t("races.form.locating")}/>}
                <button onClick={() => setShowPicker(true)} className="text-xs text-accent-fg hover:text-accent-fg-soft font-semibold">{t("races.form.change")}</button>
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setShowPicker(true)}><MapPin size={14}/>{t("races.form.setLocation")}</Button>
            )}
          </div>
          <Field id="race-country" label={t("races.form.country")}>
            <CountryPicker id="race-country" value={f.country} onChange={code => set("country", code)} locale={i18n.language}
              placeholder={t("races.form.countryPlaceholder")} noMatch={t("races.form.countryNoMatch")}/>
            {pinCountryOff && pinCountry && (
              <p className="flex items-center gap-2 text-2xs text-warn-fg mt-1.5">
                <span>{t("races.form.pinCountry", { country: countryName(pinCountry, i18n.language) || pinCountry })}</span>
                <button onClick={() => set("country", pinCountry)} className="text-accent-fg hover:text-accent-fg-soft font-semibold">
                  {t("races.form.usePinCountry", { country: countryName(pinCountry, i18n.language) || pinCountry })}
                </button>
              </p>
            )}</Field>
          <Field id="race-city" label={t("races.form.city")} error={fieldErr.city}>
            <input id="race-city" value={f.city} onChange={e => { const city = e.target.value; setF(prev => ({ ...prev, city, cityFromMap: false })); }} placeholder={t("races.form.cityPlaceholder")} maxLength={80} className={fieldErr.city ? INPUT_ERR_CLS : INPUT_CLS}
              aria-invalid={!!fieldErr.city} aria-describedby={fieldErr.city ? "race-city-err" : undefined}/></Field>
          <div>
            <span className={LABEL_CLS}>{t("races.filters.terrain")}</span>
            <Segmented label={t("races.filters.terrain")} value={terrain} onChange={setTerrain}
              options={(["road", "trail"] as const).map(v => ({ value: v, label: t("races.filters." + v) }))}/>
          </div>
          <Field id="race-url" label={t("races.form.officialSite")} error={fieldErr.url}
            hint={urlPreview && <span className="block truncate">{t("races.form.urlPreview", { url: urlPreview.replace(/^https?:\/\//, "").replace(/\/$/, "") })}</span>}>
            <input id="race-url" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={f.url} onChange={e => { set("url", e.target.value); setFieldErr(prev => ({ ...prev, url: undefined })); }}
              placeholder={t("races.form.officialSitePlaceholder")} maxLength={300} className={fieldErr.url ? INPUT_ERR_CLS : INPUT_CLS}
              aria-invalid={!!fieldErr.url} aria-describedby={fieldErr.url ? "race-url-err" : urlPreview ? "race-url-hint" : undefined}/></Field>
        </>
      )}

      <Field id="race-date" label={t("races.form.date")} error={fieldErr.date}>
        <input id="race-date" type="date" min={dateBounds.min} max={dateBounds.max} value={f.date}
          onChange={e => { set("date", e.target.value); setFieldErr(prev => ({ ...prev, date: undefined })); }} className={fieldErr.date ? INPUT_ERR_CLS : INPUT_CLS}
          aria-invalid={!!fieldErr.date} aria-describedby={fieldErr.date ? "race-date-err" : undefined}/></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="race-distance" label={t("races.form.distanceKm")}>
          <input id="race-distance" type="number" step="0.1" min="0" value={f.distanceKm} onChange={e => set("distanceKm", e.target.value)} placeholder={t("races.form.distanceKmPlaceholder")} className={INPUT_CLS}/></Field>
        <Field id="race-elevation" label={t("races.form.elevation")}>
          <input id="race-elevation" type="number" min="0" value={f.elevation} onChange={e => set("elevation", e.target.value)} placeholder={t("races.form.elevationPlaceholder")} className={INPUT_CLS}/></Field>
      </div>
      {climbHigh && <p className="text-2xs text-warn-fg -mt-2">{t("races.form.climbHigh")}</p>}

      <Notice tone="warn" icon={<AlertTriangle size={14}/>}>{t("races.form.disclaimer")}</Notice>

      {err && <p className="text-sm text-danger-fg">{err}</p>}

      <div className="flex flex-wrap gap-2">
        <Button size="xl" className="grow-[99] whitespace-nowrap" onClick={() => void submit()} disabled={busy || locating}>
          {busy ? <Loader size={16} className="animate-spin"/> : <Plus size={16}/>}{t("races.form.submit")}
        </Button>
        <Button variant="ghost" className="grow" onClick={onClose}>{t("common.cancel")}</Button>
      </div>
      </>}
    </PanelSheet>

    {showPicker && (
      <LocationPicker
        initial={loc}
        geocodeQuery={[f.city.trim(), countryName(f.country, i18n.language) || ""].filter(Boolean).join(", ")}
        onConfirm={confirmLocation}
        onCancel={() => setShowPicker(false)}
      />
    )}
    </>
  );
}

// "Is this your race?": a strong match found before (or refused at) saving. Each "different race"
// answer adds that race to `distinctFrom`, so a second match can be answered too.
function DuplicatePrompt({ dupe, busy, onUse, onAddDate, onDifferent, onBack }: {
  dupe: Dupe; busy: boolean; onUse: () => void; onAddDate: () => void; onDifferent: () => void; onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { race, editionId } = dupe.match;
  const edition = race.editions.find(e => e.id === editionId);
  const place = [race.city, race.country && (countryName(race.country, i18n.language) || race.country)].filter(Boolean).join(", ");
  return (
    <div className="space-y-3">
      <p className="font-semibold">{t("races.form.dupe.title")}</p>
      <p className="text-sm text-fg-muted">{t(dupe.refused ? "races.form.dupe.blockingBody" : "races.form.dupe.body")}</p>
      <div className="bg-raised/50 rounded-xl p-3">
        <p className="font-semibold">{race.name}</p>
        {place && <p className="text-xs text-fg-muted">{place}</p>}
        {edition && <p className="text-xs text-fg-subtle mt-1">{fmt.date(edition.date)} · {fmt.km(edition.distanceKm)} km</p>}
        {!race.verified && <p className="text-2xs text-warn-bright mt-1">{t("races.unverifiedTag")}</p>}
      </div>
      <div className="space-y-2">
        {editionId
          ? <Button size="lg" fullWidth onClick={onUse} disabled={busy}>{t("races.form.dupe.use")}</Button>
          : <Button size="lg" fullWidth onClick={onAddDate} disabled={busy}>
              {busy && <Loader size={16} className="animate-spin"/>}{t("races.form.dupe.addDate")}
            </Button>}
        {!dupe.adding && <Button variant="secondary" size="lg" fullWidth onClick={onDifferent} disabled={busy}>{t("races.form.dupe.different")}</Button>}
        <Button variant="ghost" fullWidth onClick={onBack} disabled={busy}>{t("races.form.dupe.back")}</Button>
      </div>
    </div>
  );
}
