import { ArrowDownRight, ArrowUpRight, Check } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getExpiringContracts,
  getValueChanges,
  type ContractSignal,
  type SharedPlayerFilters,
  type SignalPlayer,
  type ValueChangeSignal,
} from "../api";
import { AvailabilityIcon } from "../components/AvailabilityBadge";
import ClubLabel from "../components/ClubLabel";
import CompetitionLabel from "../components/CompetitionLabel";
import { ClubLink, NationalityLink, PlayerLink } from "../components/EntityLinks";
import FilterPopover from "../components/FilterPopover";
import { PlayerFilterChips, PlayerFilterControls } from "../components/PlayerFilterBar";
import ExportButton from "../components/ExportButton";
import { playerColumns } from "../exportColumns";
import { MatchesCell, PositionCell } from "../components/PositionBadge";
import { TeamBreakdownRow } from "../components/TeamBreakdown";
import MarketValue from "../components/MarketValue";
import Skeleton from "../components/Skeleton";
import SliderField from "../components/SliderField";
import { positionKey, useSortable, type SortKeys, type SortSpec } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { dateKey, formatDate, formatValue, sharpImage } from "../format";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";
import { LOCALE } from "../i18n";

type Tab = "contracts" | "value";
type ValueSort = "abs" | "pct";
const ROWS = 100; // rijen per keer bij aflopende contracten

// Marktwaarde-drempels voor de schuifregelaars (in euro).
const VALUE_STEPS = [0, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 20_000_000, 50_000_000];
const valueLabel = (v: number) => (v ? formatValue(v) : "€0");

const DEFAULTS = { months: 6, monthsBack: 6, minValueIdx: 0, maxAge: 40, valueSort: "abs" as ValueSort, pctMinIdx: 4 };

interface SignalsMemory {
  tab: Tab;
  months: number;
  monthsBack: number;
  minValueIdx: number;
  maxAge: number;
  valueSort: ValueSort;
  pctMinIdx: number;
  specs: SortSpec[];
  filters: SharedPlayerFilters;
  includeLoans: boolean;
}

// ---------- gedeelde cellen (zelfde look als Spelers zoeken / Potentie) ----------

const PLAYER_KEYS: SortKeys<SignalPlayer> = {
  name: (p) => p.name,
  age: (p) => (p.age != null ? Number(p.age) : null),
  position: (p) => positionKey(p.position),
  country: (p) => p.country,
  club: (p) => p.current_club_name,
};
const TEXT_SORTS = ["name", "position", "country", "club", "contract"];

function PlayerCells({ p }: { p: SignalPlayer }) {
  return (
    <>
      <td>
        {p.image_url && (
          <PlayerLink playerId={p.player_id}>
            <img className="avatar" src={p.image_url} alt="" loading="lazy" />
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
        <NationalityLink country={p.country} className="match-comp">
          {p.country_of_citizenship_flag_url && (
            <img className="crest" src={sharpImage(p.country_of_citizenship_flag_url) ?? ""} alt="" />
          )}
          {p.country}
        </NationalityLink>
      </td>
      <td>
        <ClubLabel name={p.current_club_name} crestUrl={p.current_club_crest_url} clubId={p.current_club_id} loan={p} playing={p} />
        <div className="club-competition">
          {p.playing_competition_name ? (
            <CompetitionLabel
              name={p.playing_competition_name}
              logoUrl={p.playing_competition_logo_url}
              flagUrl={p.playing_competition_flag_url}
              country={p.playing_competition_country}
              link={{ competitionId: p.playing_competition_id }}
              suffix={p.playing_competition_tier && <span className="muted potential-tier"> · {p.playing_competition_tier}</span>}
            />
          ) : (
            <CompetitionLabel
              name={p.competition_name}
              logoUrl={p.competition_logo_url}
              flagUrl={p.competition_flag_url}
              country={p.competition_country}
              link={{ competitionId: p.competition_id }}
              suffix={p.competition_tier && <span className="muted potential-tier"> · {p.competition_tier}</span>}
            />
          )}
        </div>
      </td>
    </>
  );
}

function monthsUntil(date: string | null): string | null {
  const t = dateKey(date);
  if (t == null) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((t - today) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return "vandaag";
  if (days === 1) return "morgen";
  if (days < 31) return `over ${days} dagen`;
  const m = Math.round(days / 30.4);
  return `over ${m} maand${m > 1 ? "en" : ""}`;
}

// ---------- tab 1: aflopende contracten ----------

const CONTRACT_KEYS: SortKeys<ContractSignal> = {
  ...(PLAYER_KEYS as SortKeys<ContractSignal>),
  contract: (p) => dateKey(p.contract_expiration_date),
  matches: (p) => p.season_matches,
  minutes: (p) => p.season_minutes,
  goals: (p) => p.season_goals,
  assists: (p) => p.season_assists,
  value: (p) => p.market_value_in_eur,
};

function ContractsTable({
  rows,
  initial,
  onSpecs,
}: {
  rows: ContractSignal[];
  initial: SortSpec[];
  onSpecs: (s: SortSpec[]) => void;
}) {
  const { sorted, header, chips, specs } = useSortable(rows, CONTRACT_KEYS, {
    textFields: TEXT_SORTS,
    initial,
    defaults: [{ field: "contract", order: "asc" }],
  });
  useEffect(() => onSpecs(specs), [specs, onSpecs]);
  // Duizenden rijen tegelijk tekenen maakt sorteren traag: meer tonen zodra de
  // onderkant in beeld komt. Na "terug" evenveel rijen als voorheen.
  const remembered = useRemembered<{ shown: number }>("signals:rows");
  const [shown, setShown] = useState(remembered?.shown ?? ROWS);
  useRemember("signals:rows", { shown });
  const sentinel = useRef<HTMLDivElement>(null);
  const hasMore = shown < sorted.length;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore) return;
    const obs = new IntersectionObserver((e) => e[0].isIntersecting && setShown((s) => s + ROWS), { rootMargin: "600px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, shown]);
  // Opengeklapte rijen (wedstrijden per ploeg en competitie, dit seizoen).
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggle = (id: number) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      {chips()}
      <StickyTable>
        <table className="data compact">
          <thead>
            <tr>
              <th></th>
              {header("Naam", "name")}
              {header("Lft.", "age", true, "Sorteer op leeftijd")}
              {header("Positie", "position")}
              {header("Nationaliteit", "country")}
              {header("Club / competitie", "club", false, "Sorteer op club")}
              {header("Contract", "contract", false, "Contract loopt tot (exacte datum) - sorteer op contracteinde")}
              {header("Wed.", "matches", true, "Wedstrijden eerste elftal dit seizoen")}
              {header("Min.", "minutes", true, "Speelminuten eerste elftal dit seizoen")}
              {header("G", "goals", true, "Goals eerste elftal dit seizoen")}
              {header("A", "assists", true, "Assists eerste elftal dit seizoen")}
              {header("Waarde", "value", true, "Sorteer op marktwaarde")}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((p) => (
              <Fragment key={p.player_id}>
                <tr className={expanded.has(p.player_id) ? "is-expanded" : undefined}>
                  <PlayerCells p={p} />
                  <td className="contract-cell">
                    <div style={{ fontWeight: 600 }}>{formatDate(p.contract_expiration_date)}</div>
                    <div className="cell-sub muted">{monthsUntil(p.contract_expiration_date)}</div>
                    {p.contract_type === "loan_end" && (
                      <div
                        className="cell-sub loan-end"
                        title={`Enkel de huur${p.loan_club_name ? ` bij ${p.loan_club_name}` : ""} loopt af: hij keert terug naar ${p.parent_club_name ?? "zijn moederclub"} (geen vrije speler).`}
                      >
                        <span className="badge badge-loan-end badge-xs">Einde huur</span>
                        {p.loan_club_name && (
                          <span className="muted">
                            {" "}
                            bij <ClubLink clubId={p.loan_club_id}>{p.loan_club_name}</ClubLink>
                          </span>
                        )}
                        {p.parent_club_name && (
                          <span className="muted">
                            {" "}
                            →{" "}
                            <ClubLink clubId={p.parent_club_id} crestUrl={p.parent_club_crest_url}>
                              {p.parent_club_name}
                            </ClubLink>
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="num">
                    <MatchesCell
                      matches={p.season_matches}
                      other={p.season_other_matches}
                      open={expanded.has(p.player_id)}
                      onToggle={() => toggle(p.player_id)}
                    />
                  </td>
                  <td className="num">{p.season_minutes || <span className="muted">0</span>}</td>
                  <td className="num">{p.season_goals || <span className="muted">0</span>}</td>
                  <td className="num">{p.season_assists || <span className="muted">0</span>}</td>
                  <td className="num badge-value">
                      <MarketValue player={p} stacked />
                    </td>
                </tr>
                {expanded.has(p.player_id) && <TeamBreakdownRow playerId={p.player_id} colSpan={12} />}
              </Fragment>
            ))}
          </tbody>
        </table>
      </StickyTable>
      <div ref={sentinel} className="load-more muted">
        {hasMore
          ? `${shown} van ${sorted.length.toLocaleString(LOCALE)} spelers - scroll voor meer`
          : `${sorted.length.toLocaleString(LOCALE)} spelers`}
      </div>
    </>
  );
}

// ---------- tab 2: stijgers en dalers ----------

const VALUE_KEYS: SortKeys<ValueChangeSignal> = {
  ...(PLAYER_KEYS as SortKeys<ValueChangeSignal>),
  then: (r) => r.market_value_in_eur_toen,
  now: (r) => r.market_value_in_eur_nu,
  abs: (r) => r.verandering_abs,
  pct: (r) => r.verandering_pct,
};

function signedValue(v: number) {
  return `${v > 0 ? "+" : "-"}${formatValue(Math.abs(v))}`;
}

function ValueChangeTable({
  rows,
  up,
  rankedBy,
  initial,
  onSpecs,
}: {
  rows: ValueChangeSignal[];
  up: boolean;
  rankedBy: ValueSort;
  initial: SortSpec[];
  onSpecs: (up: boolean, s: SortSpec[]) => void;
}) {
  const { sorted, header, chips, specs } = useSortable(rows, VALUE_KEYS, {
    textFields: TEXT_SORTS,
    initial,
    defaults: [{ field: rankedBy, order: up ? "desc" : "asc" }],
  });
  useEffect(() => onSpecs(up, specs), [up, specs, onSpecs]);
  return (
    <>
      {chips()}
      <div className="table-wrap">
        <table className="data compact">
          <thead>
            <tr>
              <th></th>
              {header("Naam", "name")}
              {header("Lft.", "age", true, "Sorteer op leeftijd")}
              {header("Positie", "position")}
              {header("Nationaliteit", "country")}
              {header("Club / competitie", "club", false, "Sorteer op club")}
              {header("Toen", "then", true, "Marktwaarde op het vergelijkingsmoment")}
              {header("Nu", "now", true, "Huidige marktwaarde")}
              {header("Verschil", "abs", true, "Verschil in euro")}
              {header("%", "pct", true, "Verschil in procent")}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.player_id}>
                <PlayerCells p={r} />
                <td className="num muted" title={`Waardering van ${formatDate(r.date_toen)}`}>
                  {formatValue(r.market_value_in_eur_toen)}
                </td>
                <td className="num" style={{ fontWeight: 600 }} title={`Waardering van ${formatDate(r.date_nu)}`}>
                  {formatValue(r.market_value_in_eur_nu)}
                </td>
                <td className={`num value-change ${up ? "up" : "down"}`}>
                  {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                  {signedValue(r.verandering_abs)}
                </td>
                <td className={`num value-change ${up ? "up" : "down"}`}>
                  {r.verandering_pct > 0 ? "+" : ""}
                  {r.verandering_pct.toFixed(0)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------- pagina ----------

export default function SignalsPage() {
  // Terug van een spelerspagina: zelfde tab, instellingen, sortering en hoogte.
  const memory = useRemembered<SignalsMemory>("signals");
  const [tab, setTab] = useState<Tab>(memory?.tab ?? "contracts");
  const [months, setMonths] = useState(memory?.months ?? DEFAULTS.months);
  const [monthsBack, setMonthsBack] = useState(memory?.monthsBack ?? DEFAULTS.monthsBack);
  const [minValueIdx, setMinValueIdx] = useState(memory?.minValueIdx ?? DEFAULTS.minValueIdx);
  const [maxAge, setMaxAge] = useState(memory?.maxAge ?? DEFAULTS.maxAge);
  const [valueSort, setValueSort] = useState<ValueSort>(memory?.valueSort ?? DEFAULTS.valueSort);
  const [pctMinIdx, setPctMinIdx] = useState(memory?.pctMinIdx ?? DEFAULTS.pctMinIdx);
  const [specs, setSpecs] = useState<SortSpec[]>(memory?.specs ?? []);
  // Sortering van de twee waardetabellen: blijft staan als een filter de lijst herlaadt.
  const valueSpecs = useRef<{ up: SortSpec[]; down: SortSpec[] }>({ up: [], down: [] });
  const onValueSpecs = useCallback((up: boolean, s: SortSpec[]) => {
    valueSpecs.current[up ? "up" : "down"] = s;
  }, []);
  function rankBy(next: ValueSort) {
    if (next === valueSort) return;
    valueSpecs.current = { up: [], down: [] }; // nieuwe rangschikking: eigen sortering vervalt
    setLoading(true);
    setValueSort(next);
  }
  // Positie, competitie, nationaliteit, voet, zonder Big 5 - voor beide tabbladen.
  const [filters, setFilters] = useState<SharedPlayerFilters>(memory?.filters ?? {});
  // Huurlingen: hun "contract" is het einde van de huur -> standaard verborgen.
  const [includeLoans, setIncludeLoans] = useState(memory?.includeLoans ?? false);

  const [contracts, setContracts] = useState<ContractSignal[]>([]);
  const [gainers, setGainers] = useState<ValueChangeSignal[]>([]);
  const [losers, setLosers] = useState<ValueChangeSignal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useRemember<SignalsMemory>("signals", {
    tab,
    months,
    monthsBack,
    minValueIdx,
    maxAge,
    valueSort,
    pctMinIdx,
    specs,
    filters,
    includeLoans,
  });
  useScrollMemory("signals", !loading);

  useEffect(() => {
    if (tab !== "contracts") return;
    setLoading(true);
    const handle = setTimeout(() => {
      getExpiringContracts(months, filters, includeLoans)
        .then(setContracts)
        .catch((err) => setError(String(err)))
        .finally(() => setLoading(false));
    }, 200);
    return () => clearTimeout(handle);
  }, [tab, months, filters, includeLoans]);

  // Op percentage enkel vanaf een minimale beginwaarde (anders domineren
  // spelers die van €25k naar €2m gaan).
  const pctMin = valueSort === "pct" ? VALUE_STEPS[pctMinIdx] : 0;
  useEffect(() => {
    if (tab !== "value") return;
    setLoading(true);
    const handle = setTimeout(() => {
      Promise.all([
        getValueChanges(monthsBack, "up", valueSort, pctMin, filters),
        getValueChanges(monthsBack, "down", valueSort, pctMin, filters),
      ])
        .then(([up, down]) => {
          setGainers(up);
          setLosers(down);
        })
        .catch((err) => setError(String(err)))
        .finally(() => setLoading(false));
    }, 200);
    return () => clearTimeout(handle);
  }, [tab, monthsBack, valueSort, pctMin, filters]);

  const minValue = VALUE_STEPS[minValueIdx];
  const visibleContracts = useMemo(
    () =>
      contracts.filter(
        (p) => (p.market_value_in_eur ?? 0) >= minValue && (p.age == null || Number(p.age) <= maxAge),
      ),
    [contracts, minValue, maxAge],
  );

  return (
    <div className="page-wide">
      <h1>Signalen</h1>
      <p className="subtitle">Aflopende contracten en de grootste stijgers en dalers in marktwaarde.</p>

      <div className="tab-bar">
        <button className={tab === "contracts" ? "active" : ""} onClick={() => setTab("contracts")}>
          Aflopende contracten
        </button>
        <button className={tab === "value" ? "active" : ""} onClick={() => setTab("value")}>
          Stijgers &amp; dalers
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {tab === "contracts" ? (
        <>
          <div className="filter-toolbar">
            <FilterPopover label="Loopt af binnen" value={`${months} mnd`} active width={260}>
              <SliderField label="Binnen hoeveel maanden" value={months} min={1} max={24} unit="maanden" onChange={setMonths} />
            </FilterPopover>
            <FilterPopover
              label="Min. marktwaarde"
              value={valueLabel(minValue)}
              active={minValueIdx !== DEFAULTS.minValueIdx}
              width={260}
            >
              <SliderField
                label="Minimale marktwaarde"
                value={minValueIdx}
                min={0}
                max={VALUE_STEPS.length - 1}
                format={(i) => valueLabel(VALUE_STEPS[i])}
                onChange={setMinValueIdx}
              />
            </FilterPopover>
            <FilterPopover label="Max. leeftijd" value={`${maxAge} jaar`} active={maxAge !== DEFAULTS.maxAge} width={260}>
              <SliderField label="Maximale leeftijd" value={maxAge} min={16} max={40} unit="jaar" onChange={setMaxAge} />
            </FilterPopover>
            <PlayerFilterControls filters={filters} onChange={setFilters} />
            <button
              type="button"
              className={`filter-pill toggle${includeLoans ? " has-value" : ""}`}
              aria-pressed={includeLoans}
              onClick={() => setIncludeLoans((v) => !v)}
              title="Bij gehuurde spelers is het 'contract' enkel het einde van de huur: ze keren terug naar hun moederclub. Standaard verborgen."
            >
              {includeLoans && <Check size={14} strokeWidth={3} />}
              Ook einde huur
            </button>
            <ExportButton
              filename="Aflopende contracten"
              rows={visibleContracts}
              columns={playerColumns<ContractSignal>([
                { header: "Type", value: (p) => (p.contract_type === "loan_end" ? "Einde huur" : "Einde contract") },
                { header: "Wedstrijden (seizoen)", value: (p) => p.season_matches },
                { header: "Minuten", value: (p) => p.season_minutes },
                { header: "Goals", value: (p) => p.season_goals },
                { header: "Assists", value: (p) => p.season_assists },
              ])}
            />
          </div>
          <PlayerFilterChips
            filters={filters}
            onChange={setFilters}
            extra={
              includeLoans
                ? [{ key: "loans", kind: "Toon ook", label: "Einde huur", remove: () => setIncludeLoans(false) }]
                : []
            }
            onClearAll={() => {
              setFilters({});
              setIncludeLoans(false);
            }}
          />
          {loading ? (
            <Skeleton rows={10} />
          ) : visibleContracts.length === 0 ? (
            <div className="empty-state">Geen spelers gevonden binnen deze periode.</div>
          ) : (
            <>
              <ContractsTable rows={visibleContracts} initial={specs} onSpecs={setSpecs} />
            </>
          )}
        </>
      ) : (
        <>
          <div className="filter-toolbar">
            <FilterPopover label="Vergelijk met" value={`${monthsBack} mnd geleden`} active width={260}>
              <SliderField
                label="Vergelijk met hoeveel maanden geleden"
                value={monthsBack}
                min={1}
                max={24}
                unit="maanden geleden"
                onChange={setMonthsBack}
              />
            </FilterPopover>
            <div className="segmented" role="group" aria-label="Rangschikken op">
              <button className={valueSort === "abs" ? "active" : ""} onClick={() => rankBy("abs")}>
                In euro
              </button>
              <button className={valueSort === "pct" ? "active" : ""} onClick={() => rankBy("pct")}>
                In procent
              </button>
            </div>
            {valueSort === "pct" && (
              <FilterPopover label="Min. waarde toen" value={valueLabel(VALUE_STEPS[pctMinIdx])} active width={260}>
                <SliderField
                  label="Minimale marktwaarde toen"
                  value={pctMinIdx}
                  min={0}
                  max={VALUE_STEPS.length - 1}
                  format={(i) => valueLabel(VALUE_STEPS[i])}
                  onChange={setPctMinIdx}
                />
                <p className="muted filter-popover-hint">
                  Procenten op een kleine beginwaarde zeggen weinig (€50k → €1m = +1900%).
                </p>
              </FilterPopover>
            )}
            <PlayerFilterControls filters={filters} onChange={setFilters} />
            <ExportButton
              filename="Stijgers en dalers"
              rows={[...gainers.map((r) => ({ ...r, list: "Stijger" })), ...losers.map((r) => ({ ...r, list: "Daler" }))]}
              columns={[
                { header: "Lijst", value: (r) => r.list },
                ...playerColumns<ValueChangeSignal & { list: string }>(),
                { header: "Waarde toen (€)", value: (r) => r.market_value_in_eur_toen },
                { header: "Datum toen", value: (r) => formatDate(r.date_toen) },
                { header: "Waarde nu (€)", value: (r) => r.market_value_in_eur_nu },
                { header: "Datum nu", value: (r) => formatDate(r.date_nu) },
                { header: "Verschil (€)", value: (r) => r.verandering_abs },
                { header: "Verschil %", value: (r) => r.verandering_pct },
              ]}
            />
          </div>
          <PlayerFilterChips filters={filters} onChange={setFilters} onClearAll={() => setFilters({})} />
          <p className="muted" style={{ marginBottom: 10 }}>
            Top 25 per lijst, gerangschikt op verschil {valueSort === "abs" ? "in euro" : "in procent"}.
          </p>
          {loading ? (
            <Skeleton rows={10} />
          ) : (
            <>
              {([
                ["Grootste stijgers", gainers, true],
                ["Grootste dalers", losers, false],
              ] as const).map(([title, rows, up]) => (
                <div key={title} style={{ marginBottom: 28 }}>
                  <h2 className={`value-title ${up ? "up" : "down"}`}>
                    {up ? <ArrowUpRight size={20} /> : <ArrowDownRight size={20} />}
                    {title}
                  </h2>
                  {rows.length === 0 ? (
                    <div className="empty-state">Geen data.</div>
                  ) : (
                    <ValueChangeTable
                      rows={rows as ValueChangeSignal[]}
                      up={up}
                      rankedBy={valueSort}
                      initial={valueSpecs.current[up ? "up" : "down"]}
                      onSpecs={onValueSpecs}
                    />
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
