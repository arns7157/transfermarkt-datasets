import { TrendingUp } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { getPotentialCandidates, type PotentialCandidate, type SharedPlayerFilters } from "../api";
import { PlayerFilterChips, PlayerFilterControls } from "../components/PlayerFilterBar";
import ExportButton from "../components/ExportButton";
import { playerColumns } from "../exportColumns";
import { AvailabilityIcon } from "../components/AvailabilityBadge";
import ClubLabel from "../components/ClubLabel";
import CompetitionLabel from "../components/CompetitionLabel";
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
  minutes: (c) => c.first_avg_minutes,
  goals: (c) => c.first_goals,
  assists: (c) => c.first_assists,
  value: (c) => c.market_value_in_eur,
};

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
            ? candidates.filter((c) => c.minutes_trend > 10).sort((a, b) => b.minutes_trend - a.minutes_trend)
            : candidates.filter((c) => c.scoring_trend > 0).sort((a, b) => b.scoring_trend - a.scoring_trend),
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
            { header: "Goals", value: (c) => c.first_goals },
            { header: "Assists", value: (c) => c.first_assists },
            { header: "Wedstrijden elders", value: (c) => c.first_other_matches },
            { header: "Net doorgebroken", value: (c) => (c.just_broke_through ? "ja" : "") },
            { header: "Extra min./wed. (trend)", value: (c) => Math.round(c.minutes_trend) },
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
                  {header("Contract", "contract", false, "Sorteer op contracteinde (eerst aflopend contract)")}
                  {header("Wed.", "matches", true, `Wedstrijden met speeltijd, laatste ${recentDays} dagen`)}
                  {header("Min.", "minutes", true, `Gemiddelde speelminuten per wedstrijd, laatste ${recentDays} dagen`)}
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
                          <span className="potential-tag" title="Gemiddeld meer minuten per wedstrijd dan eerder dit seizoen">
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
                      <ClubLabel
                        name={c.current_club_name}
                        crestUrl={c.current_club_crest_url}
                        clubId={c.current_club_id}
                        loan={c}
                        playing={c}
                      />
                      <div className="club-competition">
                        {c.playing_competition_name ? (
                          // Speelt elders (B-ploeg e.d.): de competitie waar hij echt speelt.
                          <CompetitionLabel
                            name={c.playing_competition_name}
                            logoUrl={c.playing_competition_logo_url}
                            flagUrl={c.playing_competition_flag_url}
                            country={c.playing_competition_country}
                            link={{ competitionId: c.playing_competition_id }}
                            suffix={
                              c.playing_competition_tier && (
                                <span className="muted potential-tier"> · {c.playing_competition_tier}</span>
                              )
                            }
                          />
                        ) : (
                          <CompetitionLabel
                            name={c.competition_name ?? c.competition_display}
                            logoUrl={c.competition_logo_url}
                            flagUrl={c.competition_flag_url}
                            country={c.competition_country}
                            link={{ competitionId: c.competition_id }}
                            suffix={
                              c.competition_tier && <span className="muted potential-tier"> · {c.competition_tier}</span>
                            }
                          />
                        )}
                      </div>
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
                      {c.first_matches ? c.first_avg_minutes.toFixed(0) : <span className="muted">-</span>}
                    </td>
                    <td className="num">{c.first_goals}</td>
                    <td className="num">{c.first_assists}</td>
                    <td className="num badge-value">
                      <MarketValue player={c} stacked />
                    </td>
                  </tr>
                  {expanded.has(c.player_id) && (
                    <TeamBreakdownRow playerId={c.player_id} days={recentDays} colSpan={12} />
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
