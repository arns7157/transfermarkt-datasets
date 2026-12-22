import { Check, Download, Search, X } from "lucide-react";
import LevelBadge, { weightedGA } from "../components/LevelBadge";
import PlayerClubCell from "../components/PlayerClubCell";
import { playerColumns } from "../exportColumns";
import { downloadXlsx } from "../xlsx";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  listCompetitions,
  listFeet,
  listNationalities,
  searchPlayers,
  type Competition,
  type NamedCount,
  type PlayerFilters,
  type PlayerSummary,
} from "../api";
import { AvailabilityIcon } from "../components/AvailabilityBadge";
import { NationalityLink, PlayerLink } from "../components/EntityLinks";
import FilterPopover from "../components/FilterPopover";
import MultiSelect from "../components/MultiSelect";
import RangeFilter from "../components/RangeFilter";
import StickyTable from "../components/StickyTable";
import { MatchesCell, PositionCell } from "../components/PositionBadge";
import { TeamBreakdownRow } from "../components/TeamBreakdown";
import MarketValue from "../components/MarketValue";
import Skeleton from "../components/Skeleton";
import { sortParam, useSortState, type SortSpec } from "../components/SortHeader";
import { FOOT_NL, formatContract, formatDate, sharpImage } from "../format";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";
import { LOCALE } from "../i18n";

const POSITIONS = ["Goalkeeper", "Defender", "Midfield", "Attack"];
const POSITION_NL: Record<string, string> = {
  Goalkeeper: "Keeper",
  Defender: "Verdediger",
  Midfield: "Middenvelder",
  Attack: "Aanvaller",
};
// Premier League, LaLiga, Serie A, Bundesliga, Ligue 1.
const BIG5 = ["GB1", "ES1", "IT1", "L1", "FR1"];
const AGE_STEPS = Array.from({ length: 31 }, (_, i) => 15 + i); // 15-45 jaar
// Marktwaarde in M€: fijn bij lage bedragen, grof bij de top.
const VALUE_STEPS = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 7.5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200];

type RangeKey = "minAge" | "maxAge" | "minValue" | "maxValue";
function withRange(f: PlayerFilters, loKey: RangeKey, hiKey: RangeKey, lo?: number, hi?: number): PlayerFilters {
  const next = { ...f };
  if (lo == null) delete next[loKey];
  else next[loKey] = lo;
  if (hi == null) delete next[hiKey];
  else next[hiKey] = hi;
  return next;
}

const EMPTY_FILTERS: PlayerFilters = {};
const PAGE_SIZE = 60;

interface PlayersMemory {
  filters: PlayerFilters;
  specs: SortSpec[];
  players: PlayerSummary[];
  total: number;
  /** Zoekopdracht (filters + sortering) waar de rijen bij horen; null = nog niets geladen. */
  loadedQuery: string | null;
}

const TEXT_SORTS = ["name", "nationality", "club", "position", "foot", "contract"];
const DEFAULT_SORT: SortSpec[] = [{ field: "market_value", order: "desc" }];
// Werelddelen van de competities (Transfermarkt-code; Amerika gesplitst in Zuid en Noord/Midden).
const CONTINENTS: { value: string; label: string }[] = [
  { value: "EUR", label: "Europa" },
  { value: "SAM", label: "Zuid-Amerika" },
  { value: "NAM", label: "Noord- en Midden-Amerika" },
  { value: "AFR", label: "Afrika" },
  { value: "ASI", label: "Azië" },
  { value: "OCE", label: "Oceanië" },
];
const CONTINENT_NL = Object.fromEntries(CONTINENTS.map((c) => [c.value, c.label]));

const queryKeyOf = (filters: PlayerFilters, sort: string) => JSON.stringify([filters, sort]);
const EXPORT_MAX = 5000;

function filtersFromUrl(params: URLSearchParams): PlayerFilters {
  const nationality = params.get("nationaliteit");
  const competition = params.get("competitie");
  return {
    ...(nationality ? { nationalities: [nationality] } : {}),
    ...(competition ? { competitionIds: [competition] } : {}),
  };
}

export default function PlayersPage() {
  // Terug van een spelerspagina: dezelfde filters, sortering, rijen en hoogte.
  // Link met een filter (?nationaliteit=Belgium, ?competitie=BE1): elk met een eigen geheugen.
  const [searchParams] = useSearchParams();
  const memoryKey = `players${searchParams.toString()}`;
  const memory = useRemembered<PlayersMemory>(memoryKey);
  const [filters, setFilters] = useState<PlayerFilters>(() => memory?.filters ?? filtersFromUrl(searchParams));
  const sorting = useSortState(TEXT_SORTS, memory?.specs ?? [], DEFAULT_SORT);
  const sort = sortParam(sorting.active);
  const queryKey = queryKeyOf(filters, sort);
  // Rijen uit het geheugen enkel gebruiken als ze bij deze filters en sortering
  // horen (niet als de pagina verlaten of herladen werd tijdens het laden).
  const [restored] = useState(() => (memory?.loadedQuery === queryKey ? memory : null));
  const [players, setPlayers] = useState<PlayerSummary[]>(restored?.players ?? []);
  const [total, setTotal] = useState(restored?.total ?? 0);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(restored?.loadedQuery ?? null);
  const [loading, setLoading] = useState(!restored);
  // Zolang filters en sortering die uit het geheugen zijn, niet opnieuw ophalen.
  const restoredQuery = useRef(restored?.loadedQuery ?? null);
  useRemember<PlayersMemory>(memoryKey, { filters, specs: sorting.specs, players, total, loadedQuery });
  // Opengeklapte rijen (wedstrijden per ploeg en competitie).
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggleExpanded = (id: number) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  useScrollMemory(memoryKey, !loading);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [nationalities, setNationalities] = useState<NamedCount[]>([]);
  const [feet, setFeet] = useState<string[]>([]);
  const [competitions, setCompetitions] = useState<Competition[]>([]);

  useEffect(() => {
    listNationalities().then(setNationalities).catch(() => {});
    listFeet().then(setFeet).catch(() => {});
    listCompetitions().then(setCompetitions).catch(() => {});
  }, []);

  // Lege waarden (ook lege lijsten) worden uit de filters gehaald, zodat
  // "actieve filters" en de reset-knop kloppen.
  function set<K extends keyof PlayerFilters>(key: K, value: PlayerFilters[K]) {
    setFilters((f) => {
      const next = { ...f };
      const empty = value == null || value === "" || (Array.isArray(value) && value.length === 0);
      if (empty) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  const excludeBig5 = (filters.excludeCompetitionIds?.length ?? 0) > 0;

  function toggleBig5() {
    setFilters((f) => {
      const next = { ...f };
      if (excludeBig5) {
        delete next.excludeCompetitionIds;
      } else {
        next.excludeCompetitionIds = BIG5;
        // Een Big 5-competitie tegelijk kiezen en uitsluiten heeft geen zin.
        const kept = (f.competitionIds ?? []).filter((id) => !BIG5.includes(id));
        if (kept.length) next.competitionIds = kept;
        else delete next.competitionIds;
      }
      return next;
    });
  }

  // Elke nieuwe zoekopdracht (filters/sortering) krijgt een eigen id: een
  // trage "meer laden" van de vorige zoekopdracht mag de nieuwe lijst nooit
  // aanvullen.
  const queryId = useRef(0);

  useEffect(() => {
    const id = ++queryId.current;
    // De rijen uit het geheugen staan er al: niet opnieuw ophalen.
    if (restoredQuery.current === queryKeyOf(filters, sort)) return;
    restoredQuery.current = null;
    setLoading(true);
    const handle = setTimeout(() => {
      searchPlayers(filters, sort, "desc", PAGE_SIZE)
        .then((res) => {
          if (id !== queryId.current) return;
          setPlayers(res.items);
          setTotal(res.total);
          setLoadedQuery(queryKeyOf(filters, sort));
          setError(null);
        })
        .catch((err) => id === queryId.current && setError(String(err)))
        .finally(() => id === queryId.current && setLoading(false));
    }, 250);
    return () => clearTimeout(handle);
  }, [filters, sort]);

  const hasMore = players.length < total;

  const loadMore = useCallback(() => {
    // Enkel aanvullen als de rijen bij de huidige filters en sortering horen.
    if (loading || loadingMore || !hasMore || loadedQuery !== queryKey) return;
    const id = queryId.current;
    setLoadingMore(true);
    searchPlayers(filters, sort, "desc", PAGE_SIZE, players.length)
      .then((res) => {
        if (id !== queryId.current) return;
        setPlayers((prev) => {
          const seen = new Set(prev.map((p) => p.player_id));
          return [...prev, ...res.items.filter((p) => !seen.has(p.player_id))];
        });
        setTotal(res.total);
      })
      .catch((err) => id === queryId.current && setError(String(err)))
      .finally(() => setLoadingMore(false));
  }, [loading, loadingMore, hasMore, filters, sort, players.length, loadedQuery, queryKey]);

  // Onderaan de tabel staat een onzichtbare marker: zodra die (bijna) in
  // beeld komt, de volgende pagina laden.
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
      rootMargin: "600px 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore]);

  const h = sorting.header;
  const competitionByCode = new Map(competitions.map((c) => [c.competition_id, c]));

  // Excel: alle spelers met de huidige filters en sortering (in blokken van 200).
  const [exporting, setExporting] = useState(false);
  async function exportAll() {
    setExporting(true);
    try {
      const rows: PlayerSummary[] = [];
      while (rows.length < Math.min(total, EXPORT_MAX)) {
        const page = await searchPlayers(filters, sort, "desc", 200, rows.length);
        if (page.items.length === 0) break;
        rows.push(...page.items);
      }
      downloadXlsx(
        "Spelers zoeken",
        rows.slice(0, EXPORT_MAX).map((p) => ({
          ...p,
          competition_name: competitionByCode.get(p.current_club_domestic_competition_id ?? "")?.name ?? null,
        })),
        playerColumns<PlayerSummary & { competition_name: string | null }>([
          { header: "Wedstrijden (seizoen)", value: (p) => p.season_matches ?? 0 },
          { header: "Minuten", value: (p) => p.season_minutes ?? 0 },
          { header: "Goals", value: (p) => p.season_goals ?? 0 },
          { header: "Assists", value: (p) => p.season_assists ?? 0 },
          { header: "Niveau competitie (Opta)", value: (p) => p.level_rating ?? "" },
          {
            header: "G+A gewogen",
            value: (p) => Math.round(weightedGA(p.season_goals, p.season_assists, p.level_factor) * 10) / 10,
          },
          { header: "Wedstrijden elders", value: (p) => p.season_other_matches ?? 0 },
        ]),
        "Spelers",
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setExporting(false);
    }
  }

  // Eén chip per actieve waarde, elk met een eigen kruisje.
  const chips: { key: string; kind: string; label: string; remove: () => void }[] = [];
  if (filters.q) chips.push({ key: "q", kind: "Naam", label: `"${filters.q}"`, remove: () => set("q", undefined) });
  const listChips = (
    key: "positions" | "continents" | "competitionIds" | "nationalities" | "feet",
    kind: string,
    labelOf: (v: string) => string,
  ) =>
    (filters[key] ?? []).forEach((v) =>
      chips.push({
        key: `${key}:${v}`,
        kind,
        label: labelOf(v),
        remove: () => set(key, (filters[key] ?? []).filter((x) => x !== v)),
      }),
    );
  listChips("positions", "Positie", (v) => POSITION_NL[v] ?? v);
  listChips("continents", "Werelddeel", (v) => CONTINENT_NL[v] ?? v);
  listChips("competitionIds", "Competitie", (v) => competitionByCode.get(v)?.name ?? v);
  listChips("nationalities", "Nationaliteit", (v) => v);
  listChips("feet", "Voet", (v) => FOOT_NL[v] ?? v);
  if (excludeBig5) chips.push({ key: "big5", kind: "Uitgesloten", label: "Big 5", remove: toggleBig5 });
  const range = (min: number | undefined, max: number | undefined, unit: string) =>
    min != null && max != null ? `${min}-${max}${unit}` : min != null ? `≥ ${min}${unit}` : `≤ ${max}${unit}`;
  if (filters.minAge != null || filters.maxAge != null)
    chips.push({
      key: "age",
      kind: "Leeftijd",
      label: range(filters.minAge, filters.maxAge, " jaar"),
      remove: () => setFilters(({ minAge: _a, maxAge: _b, ...rest }) => rest),
    });
  if (filters.minValue != null || filters.maxValue != null)
    chips.push({
      key: "value",
      kind: "Marktwaarde",
      label: range(filters.minValue, filters.maxValue, " M€"),
      remove: () => setFilters(({ minValue: _a, maxValue: _b, ...rest }) => rest),
    });

  return (
    <div className="page-wide">
      <h1>Spelers zoeken</h1>
      <p className="subtitle">
        Doorzoek alle spelers uit Transfermarkt en FotMob
        {total > 0 && `: ${total.toLocaleString(LOCALE)} spelers over alle gevolgde competities`}.
      </p>

      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input
            placeholder="Zoek een speler op naam..."
            aria-label="Zoek op naam"
            value={filters.q ?? ""}
            onChange={(e) => set("q", e.target.value)}
          />
          {filters.q && (
            <button type="button" aria-label="Naam wissen" onClick={() => set("q", undefined)}>
              <X size={14} />
            </button>
          )}
        </label>
        <MultiSelect
          compact
          ariaLabel="Posities"
          allLabel="Positie"
          options={POSITIONS.map((p) => ({ value: p, label: POSITION_NL[p] ?? p }))}
          selected={filters.positions ?? []}
          onChange={(v) => set("positions", v)}
        />
        <MultiSelect
          compact
          ariaLabel="Werelddelen"
          allLabel="Werelddeel"
          options={CONTINENTS}
          selected={filters.continents ?? []}
          onChange={(v) =>
            setFilters((f) => {
              const next = { ...f };
              if (v.length) next.continents = v;
              else delete next.continents;
              // gekozen competities buiten de werelddelen vallen weg
              const kept = (f.competitionIds ?? []).filter(
                (id) => !v.length || v.includes(competitionByCode.get(id)?.continent ?? ""),
              );
              if (kept.length) next.competitionIds = kept;
              else delete next.competitionIds;
              return next;
            })
          }
        />
        <MultiSelect
            compact
            ariaLabel="Competities"
            allLabel="Competitie"
            options={competitions
              .filter((c) => !excludeBig5 || !BIG5.includes(c.competition_id))
              .filter((c) => !filters.continents?.length || filters.continents.includes(c.continent ?? ""))
              .map((c) => ({
                value: c.competition_id,
                label: c.name,
                hint: c.country,
                icon: c.logo_url ? <img className="crest" src={c.logo_url} alt="" /> : undefined,
              }))}
            selected={filters.competitionIds ?? []}
            onChange={(v) => set("competitionIds", v)}
          />
          <MultiSelect
            compact
            ariaLabel="Nationaliteiten"
            allLabel="Nationaliteit"
            options={nationalities.map((n) => ({
              value: n.name,
              label: n.name,
              hint: String(n.count),
              icon: n.flag_url ? (
                <img className="crest" src={sharpImage(n.flag_url) ?? n.flag_url} alt="" loading="lazy" />
              ) : (
                <span className="crest" />
              ),
            }))}
            selected={filters.nationalities ?? []}
            onChange={(v) => set("nationalities", v)}
          />
          <MultiSelect
            compact
            ariaLabel="Voorkeursvoet"
            allLabel="Voet"
            options={feet.map((f) => ({ value: f, label: FOOT_NL[f] ?? f }))}
            selected={filters.feet ?? []}
            onChange={(v) => set("feet", v)}
          />
          <FilterPopover
            label="Leeftijd"
            active={filters.minAge != null || filters.maxAge != null}
            value={range(filters.minAge, filters.maxAge, "")}
          >
            <RangeFilter
              ariaLabel="Leeftijd"
              steps={AGE_STEPS}
              min={filters.minAge}
              max={filters.maxAge}
              onChange={(lo, hi) => setFilters((f) => withRange(f, "minAge", "maxAge", lo, hi))}
            />
          </FilterPopover>
          <FilterPopover
            label="Marktwaarde"
            active={filters.minValue != null || filters.maxValue != null}
            value={range(filters.minValue, filters.maxValue, " M€")}
            width={340}
            alignRight
          >
            <RangeFilter
              ariaLabel="Marktwaarde in miljoen euro"
              steps={VALUE_STEPS}
              min={filters.minValue}
              max={filters.maxValue}
              format={(v) => `€${v < 1 ? `${v * 1000}k` : `${v}M`}`}
              onChange={(lo, hi) => setFilters((f) => withRange(f, "minValue", "maxValue", lo, hi))}
            />
            <p className="muted filter-popover-hint">In miljoen euro, bv. 0.5 = €500k</p>
          </FilterPopover>
          <button
            type="button"
            className={`filter-pill toggle${excludeBig5 ? " has-value" : ""}`}
            aria-pressed={excludeBig5}
            onClick={toggleBig5}
            title="Premier League, LaLiga, Serie A, Bundesliga en Ligue 1 uitsluiten"
          >
            {excludeBig5 && <Check size={14} strokeWidth={3} />}
            Zonder Big 5
          </button>
          <button
            type="button"
            className="filter-pill export-button"
            disabled={exporting || total === 0}
            onClick={exportAll}
            title={`Download alle ${Math.min(total, EXPORT_MAX).toLocaleString(LOCALE)} spelers met deze filters als Excel (.xlsx)`}
          >
            <Download size={14} />
            {exporting ? "Bezig..." : "Excel"}
          </button>
      </div>

      {chips.length > 0 && (
        <div className="active-filters">
          <span className="muted active-filters-title">Actieve filters:</span>
          {chips.map((chip) => (
            <span key={chip.key} className="filter-chip">
              <span className="filter-chip-kind">{chip.kind}</span>
              {chip.label}
              <button type="button" aria-label={`Filter ${chip.label} verwijderen`} onClick={chip.remove}>
                <X size={13} strokeWidth={2.5} />
              </button>
            </span>
          ))}
          {chips.length > 1 && (
            <button type="button" className="filter-chip-clear" onClick={() => setFilters(EMPTY_FILTERS)}>
              Alles wissen
            </button>
          )}
        </div>
      )}

      {sorting.chips()}

      {error && <p className="error">{error}</p>}
      {loading && players.length === 0 ? (
        <Skeleton rows={12} />
      ) : players.length === 0 ? (
        <div className="empty-state">Geen spelers gevonden voor deze filters.</div>
      ) : (
        <>
          <StickyTable>
            <table className={`data compact${loading ? " is-reloading" : ""}`} aria-busy={loading}>
              <thead>
                <tr>
                  <th></th>
                  {h("Naam", "name")}
                  {h("Lft.", "age", true, "Sorteer op leeftijd")}
                  {sorting.multiHeader([
                    ["Positie", "position"],
                    ["Voet", "foot", "Sorteer op voorkeursvoet"],
                  ])}
                  {h("Nationaliteit", "nationality")}
                  {h("Club / competitie", "club", false, "Sorteer op club")}
                  {h("Niveau", "level", true, "Sterkte van de competitie volgens de Opta Power Rankings (0-100)")}
                  {h("Contract", "contract", false, "Sorteer op contracteinde (eerst aflopend contract)")}
                  {h("Wed.", "matches", true, "Wedstrijden met speeltijd dit seizoen")}
                  {h("Min.", "minutes", true, "Speelminuten dit seizoen")}
                  {h("G", "goals", true, "Goals dit seizoen")}
                  {h("A", "assists", true, "Assists dit seizoen")}
                  {h("G+A gew.", "weighted_ga", true, "Goals + assists, gewogen naar het niveau van de competitie: 10 goals in 2e klasse tellen minder dan 10 in 1e klasse")}
                  {h("Waarde", "market_value", true, "Sorteer op marktwaarde")}
                </tr>
              </thead>
              <tbody>
                {players.map((p) => (
                  <Fragment key={p.player_id}>
                  <tr className={expanded.has(p.player_id) ? "is-expanded" : undefined}>
                    <td>
                      {p.image_url && (
                        <PlayerLink playerId={p.player_id}>
                          <img className="avatar" src={p.image_url} alt={p.name} loading="lazy" />
                        </PlayerLink>
                      )}
                    </td>
                    <td>
                      <PlayerLink playerId={p.player_id}>{p.name}</PlayerLink>
                      <AvailabilityIcon availability={p.availability} />
                    </td>
                    <td className="num">{p.age}</td>
                    <td>
                      <PositionCell position={p.position} subPosition={p.sub_position} foot={p.foot} />
                    </td>
                    <td>
                      <NationalityLink country={p.country_of_citizenship} className="match-comp">
                        {p.country_of_citizenship_flag_url && (
                          <img className="crest" src={sharpImage(p.country_of_citizenship_flag_url) ?? ""} alt="" />
                        )}
                        {p.country_of_citizenship}
                      </NationalityLink>
                    </td>
                    <td>
                      {(() => {
                        const comp = competitionByCode.get(p.current_club_domestic_competition_id ?? "");
                        return (
                          <PlayerClubCell
                            name={p.current_club_name}
                            crestUrl={p.current_club_crest_url}
                            clubId={p.current_club_id}
                            loan={p}
                            playing={p}
                            competition={
                              comp && {
                                id: comp.competition_id,
                                name: comp.name,
                                flagUrl: comp.flag_url,
                                country: comp.country,
                                tier: comp.tier_label ?? comp.tier,
                                levelRating: p.level_rating,
                                levelRank: p.level_rank,
                              }
                            }
                          />
                        );
                      })()}
                    </td>
                    <td className="num">
                      <LevelBadge level={p} />
                    </td>
                    <td className="muted" title={formatDate(p.contract_expiration_date)}>
                      {formatContract(p.contract_expiration_date)}
                    </td>
                    <td className="num">
                      <MatchesCell
                        matches={p.season_matches}
                        other={p.season_other_matches}
                        open={expanded.has(p.player_id)}
                        onToggle={() => toggleExpanded(p.player_id)}
                      />
                    </td>
                    <td className="num">{p.season_minutes || <span className="muted">0</span>}</td>
                    <td className="num">{p.season_goals || <span className="muted">0</span>}</td>
                    <td className="num">{p.season_assists || <span className="muted">0</span>}</td>
                    <td className="num" title={p.level_factor != null ? `(${p.season_goals ?? 0} + ${p.season_assists ?? 0}) x ${p.level_factor.toLocaleString(LOCALE)}` : undefined}>
                      {(() => {
                        const w = weightedGA(p.season_goals, p.season_assists, p.level_factor);
                        return w ? w.toLocaleString(LOCALE, { maximumFractionDigits: 1 }) : <span className="muted">0</span>;
                      })()}
                    </td>
                    <td className="num badge-value">
                      <MarketValue player={p} stacked />
                    </td>
                  </tr>
                  {expanded.has(p.player_id) && <TeamBreakdownRow playerId={p.player_id} colSpan={14} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </StickyTable>
          <div ref={sentinelRef} className="load-more">
            {loadingMore ? (
              <span className="muted">Meer spelers laden...</span>
            ) : hasMore ? (
              <button className="filter-reset" onClick={loadMore}>
                Meer spelers laden
              </button>
            ) : (
              players.length > PAGE_SIZE && <span className="muted">Alle {total.toLocaleString(LOCALE)} spelers geladen</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
