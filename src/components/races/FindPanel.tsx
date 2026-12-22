import { useState } from "react";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Segmented } from "../ui/Segmented";
import { useTranslation } from "react-i18next";
import { Loader, Navigation, Search, SlidersHorizontal, X } from "lucide-react";
import { INPUT_CLS, RACE_FILTERS_KEY } from "../../constants";
import { currentLocaleTag } from "../../i18n";
import { useRaceSearch } from "../../hooks/useRaceSearch";
import { useNearMeFilter } from "../../hooks/useNearMeFilter";
import { listRaceCountries } from "../../races";
import { countryName } from "../../utils/country";
import {
  ANY_DISTANCE, DEFAULT_FILTERS, MAX_COUNTRIES, RADII, WHEN_MONTHS, activeFilterCount, isAnyDistance, kmInRange,
  matchingEditions, nearestStop, rangeLabel, readFilters, searchParams,
} from "../../utils/raceFilters";
import type { RaceFilters } from "../../utils/raceFilters";
import { DistanceRangeSlider } from "./DistanceRangeSlider";
import { RaceRow } from "./RaceRow";
import { AddRaceCard } from "../AddRaceCard";
import type { CatalogueEdition, CatalogueRace, Participation } from "../../types";
import { useToday } from "../../hooks/useToday";
import { TextButton } from "../ui/TextButton";

type Props = {
  byId: Record<string, Participation>;
  targetEditionId?: string | null | undefined;
  myDistanceKm: number;
  onOpen: (race: CatalogueRace, editionId: string | null) => void;
  openRaceForm: () => void;
};

const COUNTRY_PREVIEW = 8;
const LBL = "text-2xs font-semibold uppercase tracking-widest text-fg-faint";

function loadFilters(): RaceFilters {
  try { return readFilters(localStorage.getItem(RACE_FILTERS_KEY)); } catch { return DEFAULT_FILTERS; }
}

// Find a race: server-side search over the shared catalogue, paged with "Load more".
export function FindPanel({ byId, targetEditionId, myDistanceKm, onOpen, openRaceForm }: Props) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [filters, setFiltersState] = useState<RaceFilters>(loadFilters);
  const [panel, setPanel] = useState(false);
  const [allCountries, setAllCountries] = useState(false);
  const [countries, setCountries] = useState<{ country: string; races: number }[] | null>(null);
  const near = useNearMeFilter("find_near_me");
  const f: RaceFilters = { ...filters, near: near.nearMe, radius: near.radius };
  const search = useRaceSearch(searchParams(query, f, near.loc));
  const todayStr = useToday();

  const setFilters = (patch: Partial<RaceFilters>) => {
    const next = { ...filters, ...patch };
    setFiltersState(next);
    try { localStorage.setItem(RACE_FILTERS_KEY, JSON.stringify(next)); } catch { /* per-device convenience only */ }
  };
  const openPanel = () => {
    setPanel(p => !p);
    // An empty answer (a failed load) stays null, so the next open asks again.
    if (countries == null) void listRaceCountries().then(list => setCountries(list.length ? list : null));
  };
  const clearAll = () => {
    setQuery("");
    setAllCountries(false);
    setFilters({ ...DEFAULT_FILTERS, sort: filters.sort });
    if (near.nearMe) void near.toggleNearMe();
  };

  const myStop = myDistanceKm > 0 ? nearestStop(myDistanceKm) : null;
  const myOn = myStop != null && f.distance.min === myStop && f.distance.max === myStop;
  const count = activeFilterCount(f);
  const name = (code: string) => countryName(code, i18n.language) || code;
  const countriesLabel = f.countries.length === 1 ? name(f.countries[0]!) : t("races.filters.countriesCount", { count: f.countries.length });
  const toggleCountry = (code: string) => setFilters({
    countries: f.countries.includes(code) ? f.countries.filter(c => c !== code) : [...f.countries, code].slice(-MAX_COUNTRIES),
  });
  // The busiest countries first; a picked one always shows, even past the fold.
  const listed = countries || [];
  const picked = f.countries.filter(c => !listed.some(x => x.country === c)).map(country => ({ country, races: 0 }));
  const shownCountries = [...picked, ...(allCountries ? listed : listed.filter((c, i) => i < COUNTRY_PREVIEW || f.countries.includes(c.country)))];
  const hiddenCountries = allCountries ? 0 : listed.length - shownCountries.length + picked.length;
  const monthFmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString(currentLocaleTag(), { month: "long", year: "numeric" });

  // Month headers only make sense when the list is in date order.
  const dated = f.sort === "date" || !near.nearMe;
  const rows = search.races.map(race => {
    const editions = matchingEditions(race, f, todayStr);
    const lead = editions[0];
    return { race, editions, group: !dated || !lead ? "" : lead.date < todayStr ? "past" : lead.date.slice(0, 7) };
  });

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-faint"/>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("races.find.searchPlaceholder")}
          aria-label={t("races.find.searchPlaceholder")} className={INPUT_CLS + " pl-9"}/>
      </div>

      <div className="flex gap-1.5 overflow-x-auto -mx-4 px-4 py-1 [scrollbar-width:none]">
        <Chip action on={panel || count > 0} size="pill" className="shrink-0 whitespace-nowrap" onClick={openPanel} aria-expanded={panel}>
          <SlidersHorizontal size={13}/>{count ? t("races.filters.buttonCount", { count }) : t("races.filters.button")}
        </Chip>
        {!isAnyDistance(f.distance) && !myOn && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ distance: ANY_DISTANCE })}
            aria-label={t("races.filters.remove", { name: rangeLabel(t, f.distance) })}>
            {rangeLabel(t, f.distance)}<X size={12}/>
          </Chip>
        )}
        {myStop != null && (
          <Chip size="pill" on={myOn} className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ distance: myOn ? ANY_DISTANCE : { min: myStop, max: myStop } })}>
            {t("races.filters.myDistance", { km: myDistanceKm })}
          </Chip>
        )}
        {f.terrain && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ terrain: null })}
            aria-label={t("races.filters.remove", { name: t("races.filters." + f.terrain) })}>
            {t("races.filters." + f.terrain)}<X size={12}/>
          </Chip>
        )}
        {f.when && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ when: null })}
            aria-label={t("races.filters.remove", { name: t("races.filters.when" + f.when) })}>
            {t("races.filters.when" + f.when)}<X size={12}/>
          </Chip>
        )}
        {f.countries.length > 0 && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ countries: [] })}
            aria-label={t("races.filters.remove", { name: countriesLabel })}>
            {countriesLabel}<X size={12}/>
          </Chip>
        )}
        {f.verifiedOnly && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ verifiedOnly: false })}
            aria-label={t("races.filters.remove", { name: t("races.filters.verifiedOnly") })}>
            {t("races.filters.verifiedOnly")}<X size={12}/>
          </Chip>
        )}
        {near.nearMe && (
          <Chip action on size="pill" className="shrink-0 whitespace-nowrap" onClick={() => void near.toggleNearMe()}
            aria-label={t("races.filters.remove", { name: t("races.find.nearMe") })}>
            <Navigation size={12}/>{t("races.filters.withinKm", { km: near.radius })}<X size={12}/>
          </Chip>
        )}
      </div>

      {panel && (
        <Card variant="bordered" className="space-y-4">
          <DistanceRangeSlider value={f.distance} onChange={distance => setFilters({ distance })}/>

          <div>
            <p className={LBL + " mb-1.5"}>{t("races.filters.terrain")}</p>
            <Segmented variant="track-inset" label={t("races.filters.terrain")} value={f.terrain ?? "all"}
              onChange={v => setFilters({ terrain: v === "all" ? null : v })}
              options={(["all", "road", "trail"] as const).map(value => ({ value, label: t(value === "all" ? "races.filters.allTerrain" : "races.filters." + value) }))}/>
          </div>

          <div>
            <p className={LBL + " mb-1.5"}>{t("races.filters.when")}</p>
            <div className="flex flex-wrap gap-1.5">
              {WHEN_MONTHS.map(m => (
                <Chip key={m} size="pill" on={f.when === m} className="shrink-0 whitespace-nowrap" onClick={() => setFilters({ when: f.when === m ? null : m })}>
                  {t("races.filters.when" + m)}
                </Chip>
              ))}
            </div>
          </div>

          <div>
            <p className={LBL + " mb-1.5"}>{t("races.filters.countries")}</p>
            <div className="flex flex-wrap gap-1.5">
              {shownCountries.map(c => {
                const on = f.countries.includes(c.country);
                return (
                  <Chip key={c.country} size="pill" on={on} className="shrink-0 whitespace-nowrap" onClick={() => toggleCountry(c.country)}>
                    {name(c.country)}{c.races > 0 && <span className={on ? "text-accent-fg-soft/70" : "text-fg-faint"}>{c.races}</span>}
                  </Chip>
                );
              })}
              {countries == null && <Loader size={14} className="animate-spin text-fg-faint self-center"/>}
              {hiddenCountries > 0 && (
                <TextButton tone="accent" size="xs" strong underline={false} className="px-1" onClick={() => setAllCountries(true)}>
                  {t("races.filters.moreCountries", { count: hiddenCountries })}
                </TextButton>
              )}
            </div>
          </div>

          <div>
            <p className={LBL + " mb-1.5"}>{t("races.find.nearMe")}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip size="pill" on={near.nearMe} className="shrink-0 whitespace-nowrap" onClick={() => void near.toggleNearMe()} disabled={near.status === "locating"}>
                {near.status === "locating" ? <Loader size={12} className="animate-spin"/> : <Navigation size={12}/>}{t("races.find.nearMe")}
              </Chip>
              {near.nearMe && RADII.map(r => (
                <Chip key={r} size="pill" on={near.radius === r} className="shrink-0 whitespace-nowrap" onClick={() => near.setRadius(r)}>{r} km</Chip>
              ))}
            </div>
            {near.status === "denied" && <p className="text-xs text-danger-fg mt-1.5">{t("races.find.locationDenied")}</p>}
          </div>

          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-semibold">{t("races.filters.verifiedOnly")}</span>
              <span className="block text-xs text-fg-muted">{t("races.filters.verifiedOnlyHint")}</span>
            </span>
            <input type="checkbox" checked={f.verifiedOnly} onChange={e => setFilters({ verifiedOnly: e.target.checked })}
              className="w-5 h-5 accent-accent shrink-0"/>
          </label>
        </Card>
      )}

      <div className="flex items-center justify-between text-xs text-fg-muted px-0.5 min-h-5">
        <span aria-live="polite">
          {search.status === "ready" && !!search.total && t(count || query.trim() ? "races.find.matchCount" : "races.find.upcomingCount", { count: search.total })}
        </span>
        <span className="flex items-center gap-3">
          {near.nearMe && (
            <TextButton tone="inherit" strong underline={false} onClick={() => setFilters({ sort: filters.sort === "distance" ? "date" : "distance" })}>
              {t(f.sort === "distance" ? "races.filters.sortNearest" : "races.filters.sortSoonest")}
            </TextButton>
          )}
          {(count > 0 || query) && <TextButton tone="accent" strong underline={false} onClick={clearAll}>{t("races.filters.clearAll")}</TextButton>}
        </span>
      </div>

      {search.status === "loading" && (
        <div className="space-y-2" aria-busy="true" aria-label={t("races.find.searching")}>
          {[0, 1, 2].map(i => <div key={i} className="h-[72px] rounded-2xl bg-surface/70 animate-pulse"/>)}
        </div>
      )}
      {search.status === "error" && (
        <Card padding="lg" className="text-center text-sm text-fg-muted space-y-3">
          <p>{t(typeof navigator !== "undefined" && navigator.onLine === false ? "races.find.offline" : "races.find.searchFailed")}</p>
          <Button variant="secondary" onClick={search.retry}>{t("races.find.retry")}</Button>
        </Card>
      )}
      {search.status === "ready" && !rows.length && (
        <Card padding="lg" className="text-center text-sm text-fg-muted space-y-3">
          <p>{near.nearMe ? t("races.find.noneInRadius", { radius: near.radius }) : t("races.find.noMatch")}</p>
          {(count > 0 || query) && <Button variant="secondary" onClick={clearAll}>{t("races.filters.clearAll")}</Button>}
        </Card>
      )}
      {search.status === "ready" && rows.length > 0 && (
        <div className="space-y-2">
          {rows.map(({ race, editions, group }, i) => {
            const lead: CatalogueEdition | undefined = editions[0];
            const header = group && group !== rows[i - 1]?.group
              ? (group === "past" ? t("races.find.pastRaces") : monthFmt(group + "-01")) : null;
            return (
              <div key={race.id}>
                {header && <p className="text-2xs font-semibold uppercase tracking-widest text-fg-faint mt-3 mb-1.5 px-0.5">{header}</p>}
                <RaceRow race={race} editions={editions} onOpen={() => onOpen(race, lead?.id ?? null)}
                  highlightKm={km => !isAnyDistance(f.distance) && kmInRange(km, f.distance)}
                  onList={(race.editions || []).some(e => byId[e.id])}
                  isTarget={!!targetEditionId && (race.editions || []).some(e => e.id === targetEditionId)}/>
              </div>
            );
          })}
          {search.hasMore && (
            <Button variant="outline" size="lg" fullWidth className="mt-1" onClick={search.loadMore} disabled={search.loadingMore}>
              {search.loadingMore && <Loader size={14} className="animate-spin"/>}
              {search.total != null
                ? t("races.find.loadMoreCount", { count: Math.min(20, search.total - rows.length) })
                : t("races.find.loadMore")}
            </Button>
          )}
        </div>
      )}

      <div className="pt-3">
        <AddRaceCard onClick={() => openRaceForm()} subtitle={t("races.find.addSubtitle")}>
          <p className="text-fg-faint text-2xs px-1">{t("races.find.userSubmittedNote")}</p>
        </AddRaceCard>
      </div>
    </div>
  );
}
