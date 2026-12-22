import { TrendingUp } from "lucide-react";
import LevelBadge from "../components/LevelBadge";
import PlayerClubCell from "../components/PlayerClubCell";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { getPotentialCandidates, type PotentialCandidate, type SharedPlayerFilters } from "../api";
import { PlayerFilterChips, PlayerFilterControls } from "../components/PlayerFilterBar";
import ExportButton from "../components/ExportButton";
import { playerColumns } from "../exportColumns";
import { AvailabilityIcon } from "../components/AvailabilityBadge";
import { NationalityLink, PlayerLink } from "../components/EntityLinks";
import FilterPopover from "../components/FilterPopover";
import { MatchesCell, PositionCell } from "../components/PositionBadge";
import { TeamBreakdownRow } from "../components/TeamBreakdown";
import MarketValue from "../components/MarketValue";
import Skeleton from "../components/Skeleton";
import { positionKey, useSortable, type SortKeys, type SortSpec } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { dateKey, formatContract, formatDate, sharpImage } from "../format";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";

type Tab = "all" | "broke" | "minutes" | "scoring";

const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "Alles" },
  { key: "broke", label: "Net doorgebroken" },
  { key: "minutes", label: "Meer speeltijd" },
  { key: "scoring", label: "Begint te scoren" },
];

const DEFAULTS = { maxAge: 23, recentDays: 30, minRecentMatches: 2 };

const TEXT_SORTS = ["name", "position", "foot", "country", "club", "contract"];

// Sorteersleutel per kolom; ontbrekende waarden komen altijd onderaan.
const SORT_KEYS: SortKeys<PotentialCandidate> = {
  name: (c) => c.name,
  age: (c) => (c.age != null ? Number(c.age) : null),
  position: (c) => positionKey(c.position),
  foot: (c) => c.foot,
  country: (c) => c.country,
  club: (c) => c.current_club_name,
  // verstreken contracten = verouderde data -> onderaan, zoals bij Spelers zoeken
  contract: (c) => {
    const t = dateKey(c.contract_expiration_date);
    return t != null && t >= Date.now() - 86_400_000 ? t : null;
  },
  // zoals de rij ze toont: eerste elftal van de huidige club
  matches: (c) => c.first_matches,
  minutes: (c) => c.recent_minutes_per_team_match ?? c.first_avg_minutes,
  selection: (c) => (c.recent_team_matches ? c.recent_matches / c.recent_team_matches : null),
  goals: (c) => c.first_goals,
  assists: (c) => c.first_assists,
  value: (c) => c.market_value_in_eur,
  level: (c) => c.level_rating ?? null,
};

// Gespeeld / ploegwedstrijden, met bank en niet in de selectie in de tooltip.
function SelectionCell({ c }: { c: PotentialCandidate }) {
  const team = c.recent_team_matches;
  if (!team) return <span className="muted">-</span>;
  const bench = c.recent_bench ?? 0;
  const out = c.recent_not_selected ?? 0;
  const share = c.recent_matches / team;
  const parts = [`${c.recent_matches} gespeeld`];
  if (bench) parts.push(`${bench} op de bank`);
  if (out) parts.push(`${out} niet in selectie / afwezig`);
  return (
    <span
      title={`${parts.join(" · ")} (van ${team} wedstrijden van zijn ploeg)`}
      style={{ color: share >= 0.75 ? "var(--text)" : share >= 0.5 ? "var(--text-muted)" : "var(--danger, #c0392b)" }}
    >
      {c.recent_matches}/{team}
    </span>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <>
      <div className="potential-slider-value">
        {value} {unit}
      </div>
      <input
        className="range-single"
        type="range"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="range-slider-scale muted">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </>
  );
}

interface PotentialMemory {
  maxAge: number;
  recentDays: number;
  minRecentMatches: number;
  tab: Tab;
  specs: SortSpec[];
  candidates: PotentialCandidate[];
  filters: SharedPlayerFilters;
  /** Instellingen waar de spelers bij horen; null = nog niets geladen. */
  loadedQuery: string | null;
}

export default function PotentialPage() {
  // Terug van een spelerspagina: dezelfde instellingen, tab, sortering en hoogte.
  const memory = useRemembered<PotentialMemory>("potential");
  const [maxAge, setMaxAge] = useState(memory?.maxAge ?? DEFAULTS.maxAge);
  const [recentDays, setRecentDays] = useState(memory?.recentDays ?? DEFAULTS.recentDays);
  const [minRecentMatches, setMinRecentMatches] = useState(memory?.minRecentMatches ?? DEFAULTS.minRecentMatches);
  const [tab, setTab] = useState<Tab>(memory?.tab ?? "all");
  const [error, setError] = useState<string | null>(null);
  // Positie, competitie, nationaliteit, voet, zonder Big 5 (zoals Spelers zoeken).
  const [filters, setFilters] = useState<SharedPlayerFilters>(memory?.filters ?? {});
  // Spelers uit het geheugen enkel gebruiken als ze bij deze instellingen horen
  // (niet als de pagina verlaten of herladen werd tijdens het laden).
  const queryKey = JSON.stringify([maxAge, recentDays, minRecentMatches, filters]);
  const [restored] = useState(() => (memory?.loadedQuery === queryKey ? memory : null));
  const [candidates, setCandidates] = useState<PotentialCandidate[]>(restored?.candidates ?? []);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(restored?.loadedQuery ?? null);
  const [loading, setLoading] = useState(!restored);
  const restoredQuery = useRef(restored?.loadedQuery ?? null);

  useEffect(() => {
    if (restoredQuery.current === queryKey) return;
    restoredQuery.current = null;
    let current = true; // een traag antwoord op oude instellingen telt niet meer
    setLoading(true);
    const handle = setTimeout(() => {
      getPotentialCandidates(maxAge, recentDays, minRecentMatches, filters)
        .then((rows) => {
          if (!current) return;
          setCandidates(rows);
          setLoadedQuery(queryKey);
          setError(null);
        })
        .catch((err) => current && setError(String(err)))
        .finally(() => current && setLoading(false));
    }, 200);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [maxAge, recentDays, minRecentMatches, filters, queryKey]);

  const byTab = useMemo(
    () =>
      tab === "all"
        ? candidates
        : tab === "broke"
          ? candidates.filter((c) => c.just_broke_through)
          : tab === "minutes"
            ? candidates
                .filter((c) => c.minutes_trend > 10)
                .sort((a, b) => b.minutes_trend * (b.level_factor ?? 1) - a.minutes_trend * (a.level_factor ?? 1))
            : candidates
                .filter((c) => c.scoring_trend > 0)
                .sort((a, b) => b.scoring_trend * (b.level_factor ?? 1) - a.scoring_trend * (a.level_factor ?? 1)),
    [candidates, tab],
  );

  // Zonder gekozen kolom: de volgorde van het tabblad (beste potentie eerst).
  const {
    sorted: filtered,
    header,
    multiHeader,
    chips,
    specs,
  } = useSortable(byTab, SORT_KEYS, { textFields: TEXT_SORTS, initial: memory?.specs ?? [] });
  useRemember<PotentialMemory>("potential", {
    maxAge,
    recentDays,
    minRecentMatches,
    tab,
    specs,
    candidates,
    filters,
    loadedQuery,
  });
  useScrollMemory("potential", !loading);
  // Opengeklapte rijen (wedstrijden per ploeg en competitie).
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggleExpanded = (id: number) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="page-wide">
      <h1>Potentie</h1>
      <p className="subtitle">
        Jonge spelers die net doorbreken: meer speelminuten krijgen, of beginnen te scoren, vergeleken met eerder dit
        seizoen.
      </p>

      <div className="filter-toolbar">
        <FilterPopover label="Max. leeftijd" value={`${maxAge} jaar`} active={maxAge !== DEFAULTS.maxAge} width={260}>
          <Slider label="Maximale leeftijd" value={maxAge} min={16} max={28} unit="jaar" onChange={setMaxAge} />
        </FilterPopover>
        <FilterPopover
          label="Recente periode"
          value={`${recentDays} dagen`}
          active={recentDays !== DEFAULTS.recentDays}
          width={260}
        >
          <Slider label="Laatste dagen die als recent tellen" value={recentDays} min={14} max={60} unit="dagen" onChange={setRecentDays} />
          <p className="muted filter-popover-hint">Wedstrijden in deze periode tellen als "recent".</p>
        </FilterPopover>
        <FilterPopover
          label="Min. recente wedstrijden"
          value={String(minRecentMatches)}
          active={minRecentMatches !== DEFAULTS.minRecentMatches}
          width={260}
        >
          <Slider
            label="Minimum aantal recente wedstrijden"
            value={minRecentMatches}
            min={1}
            max={6}
            unit="wedstrijden"
            onChange={setMinRecentMatches}
          />
        </FilterPopover>
        <PlayerFilterControls filters={filters} onChange={setFilters} />
        <ExportButton
          filename={`Potentie - ${TABS.find((t) => t.key === tab)?.label ?? ""}`}
          rows={filtered}
          columns={playerColumns<PotentialCandidate>([
            { header: `Wedstrijden (laatste ${recentDays} d.)`, value: (c) => c.first_matches },
            { header: "Min./wedstrijd", value: (c) => c.first_avg_minutes },
            { header: "Ploegwedstrijden", value: (c) => c.recent_team_matches ?? "" },
            { header: "Gespeeld", value: (c) => c.recent_matches },
            { header: "Op de bank", value: (c) => c.recent_bench ?? "" },
            { header: "Niet in selectie / afwezig", value: (c) => c.recent_not_selected ?? "" },
            { header: "Min./ploegwedstrijd", value: (c) => c.recent_minutes_per_team_match ?? "" },
            { header: "Goals", value: (c) => c.first_goals },
            { header: "Assists", value: (c) => c.first_assists },
            { header: "Wedstrijden elders", value: (c) => c.first_other_matches },
            { header: "Net doorgebroken", value: (c) => (c.just_broke_through ? "ja" : "") },
            { header: "Extra min./ploegwedstrijd (trend)", value: (c) => Math.round(c.minutes_trend) },
            { header: "Niveau competitie (Opta)", value: (c) => c.level_rating ?? "" },
          ])}
        />
      </div>

      <PlayerFilterChips filters={filters} onChange={setFilters} onClearAll={() => setFilters({})} />

      <div className="tab-bar">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {chips()}

      {error && <p className="error">{error}</p>}
      {loading ? (
        <Skeleton rows={10} />
      ) : filtered.length === 0 ? (
        <div className="empty-state">Geen spelers gevonden die aan deze criteria voldoen.</div>
      ) : (
        <>
          <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 8px" }}>
            <strong>Wed., Gem. min., G en A gelden enkel voor de laatste {recentDays} dagen</strong> (zonder jeugd en
            nationale ploeg, die staan als "+n") - zo vallen spelers op die nu doorbreken. De spelerspagina toont het volledige seizoen.
            De volgorde houdt rekening met het <strong>niveau van de competitie</strong> (Opta Power Rankings): doorbreken in
            1e klasse weegt zwaarder dan in 2e klasse.
          </p>
          <StickyTable>
            <table className="data compact potential-table">
              <thead>
                <tr>
                  <th></th>
                  {header("Naam", "name")}
                  {header("Lft.", "age", true, "Sorteer op leeftijd")}
                  {multiHeader([
                    ["Positie", "position"],
                    ["Voet", "foot", "Sorteer op voorkeursvoet"],
                  ])}
                  {header("Nationaliteit", "country")}
                  {header("Club / competitie", "club", false, "Sorteer op club")}
                  {header("Niveau", "level", true, "Sterkte van de competitie volgens de Opta Power Rankings (0-100); telt mee in de volgorde")}
                  {header("Contract", "contract", false, "Sorteer op contracteinde (eerst aflopend contract)")}
                  {header("Wed.", "matches", true, `Wedstrijden met speeltijd, laatste ${recentDays} dagen`)}
                  {header("Gesp.", "selection", true, `Gespeelde wedstrijden van het totaal aantal wedstrijden van zijn ploeg, laatste ${recentDays} dagen (bank en niet in de selectie tellen mee)`)}
                  {header("Gem. min.", "minutes", true, `Gemiddelde speelminuten per wedstrijd van zijn ploeg, laatste ${recentDays} dagen: op de bank of niet geselecteerd telt als 0`)}
                  {header("G", "goals", true, `Goals, laatste ${recentDays} dagen`)}
                  {header("A", "assists", true, `Assists, laatste ${recentDays} dagen`)}
                  {header("Waarde", "value", true)}
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <Fragment key={c.player_id}>
                  <tr className={expanded.has(c.player_id) ? "is-expanded" : undefined}>
                    <td>
                      {c.image_url && (
                        <PlayerLink playerId={c.player_id}>
                          <img className="avatar" src={c.image_url} alt="" loading="lazy" />
                        </PlayerLink>
                      )}
                    </td>
                    <td>
                      <PlayerLink playerId={c.player_id}>{c.name}</PlayerLink>
                      <AvailabilityIcon availability={c.availability} />
                      <div className="potential-tags">
                        {c.just_broke_through && <span className="potential-tag">Net doorgebroken</span>}
                        {c.minutes_trend > 10 && (
                          <span className="potential-tag" title="Gemiddeld meer minuten per wedstrijd van zijn ploeg dan eerder dit seizoen (bank en niet geselecteerd = 0)">
                            <TrendingUp size={11} /> +{Math.round(c.minutes_trend)} min/wed.
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="num">{c.age}</td>
                    <td>
                      <PositionCell position={c.position} subPosition={c.sub_position} foot={c.foot} />
                    </td>
                    <td>
                      <NationalityLink country={c.country} className="match-comp">
                        {c.country_of_citizenship_flag_url && (
                          <img className="crest" src={sharpImage(c.country_of_citizenship_flag_url) ?? ""} alt="" />
                        )}
                        {c.country}
                      </NationalityLink>
                    </td>
                    <td>
                      <PlayerClubCell
                        name={c.current_club_name}
                        crestUrl={c.current_club_crest_url}
                        clubId={c.current_club_id}
                        loan={c}
                        playing={c}
                        competition={{
                          id: c.competition_id,
                          name: c.competition_name ?? c.competition_display,
                          flagUrl: c.competition_flag_url,
                          country: c.competition_country,
                          tier: c.competition_tier,
                          levelRating: c.level_rating,
                          levelRank: c.level_rank,
                        }}
                      />
                    </td>
                    <td className="num">
                      <LevelBadge level={c} />
                    </td>
                    <td className="muted" title={formatDate(c.contract_expiration_date)}>
                      {formatContract(c.contract_expiration_date)}
                    </td>
                    <td className="num">
                      <MatchesCell
                        matches={c.first_matches}
                        other={c.first_other_matches}
                        open={expanded.has(c.player_id)}
                        onToggle={() => toggleExpanded(c.player_id)}
                      />
                    </td>
                    <td className="num">
                      <SelectionCell c={c} />
                    </td>
                    <td className="num">
                      {c.recent_minutes_per_team_match != null ? (
                        c.recent_minutes_per_team_match.toFixed(0)
                      ) : c.first_matches ? (
                        c.first_avg_minutes.toFixed(0)
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className="num">{c.first_goals}</td>
                    <td className="num">{c.first_assists}</td>
                    <td className="num badge-value">
                      <MarketValue player={c} stacked />
                    </td>
                  </tr>
                  {expanded.has(c.player_id) && (
                    <TeamBreakdownRow playerId={c.player_id} days={recentDays} colSpan={14} />
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </StickyTable>
        </>
      )}
    </div>
  );
}
