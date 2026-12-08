import { Check, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { listClubs, type ClubSummary } from "../api";
import { Crest } from "../components/ClubLabel";
import CompetitionLabel from "../components/CompetitionLabel";
import ExportButton from "../components/ExportButton";
import FilterPopover from "../components/FilterPopover";
import { ClubLink } from "../components/EntityLinks";
import FormDots from "../components/FormDots";
import MultiSelect from "../components/MultiSelect";
import { BIG5, usePlayerFilterOptions } from "../components/PlayerFilterBar";
import Skeleton from "../components/Skeleton";
import SliderField from "../components/SliderField";
import { useSortable, type SortKeys, type SortSpec } from "../components/SortHeader";
import StickyTable from "../components/StickyTable";
import { formatValue } from "../format";
import { useRemember, useRemembered, useScrollMemory } from "../pageMemory";
import { LOCALE } from "../i18n";

const VALUE_STEPS = [0, 1e6, 5e6, 10e6, 25e6, 50e6, 100e6, 250e6, 500e6, 1e9];
const PAGE = 80;

interface ClubFilters {
  q: string;
  competitions: string[];
  countries: string[];
  excludeBig5: boolean;
  minValueIdx: number;
}
const EMPTY: ClubFilters = { q: "", competitions: [], countries: [], excludeBig5: false, minValueIdx: 0 };

interface ClubsMemory {
  filters: ClubFilters;
  specs: SortSpec[];
  shown: number;
}

const KEYS: SortKeys<ClubSummary> = {
  name: (c) => c.name,
  competition: (c) => c.competition_name,
  position: (c) => c.position,
  played: (c) => c.played,
  wins: (c) => c.wins,
  goal_diff: (c) => c.goal_diff,
  points: (c) => c.points,
  // vorm: punten uit de laatste 5 (W=3, G=1)
  form: (c) => (c.form?.length ? c.form.reduce((s, r) => s + (r === "W" ? 3 : r === "D" ? 1 : 0), 0) : null),
  value: (c) => c.market_value,
  squad: (c) => c.squad_size,
  age: (c) => c.average_age,
  foreigners: (c) => c.foreigners_percentage,
};
const TEXT = ["name", "competition", "position"];

export default function ClubsPage() {
  const [searchParams] = useSearchParams();
  const memory = useRemembered<ClubsMemory>("clubs");
  // ?competition_id=BE1 (oude links / vanuit de competitiepagina) als startfilter
  const startComp = searchParams.get("competition_id");
  const [filters, setFilters] = useState<ClubFilters>(
    memory?.filters ?? (startComp ? { ...EMPTY, competitions: startComp.split(",") } : EMPTY),
  );
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(memory?.shown ?? PAGE);
  const { competitions } = usePlayerFilterOptions();

  useEffect(() => {
    listClubs()
      .then(setClubs)
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  }, []);

  const set = (patch: Partial<ClubFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setShown(PAGE);
  };

  const countries = useMemo(() => {
    const m = new Map<string, { flag: string | null; n: number }>();
    for (const c of clubs) {
      if (!c.competition_country) continue;
      const e = m.get(c.competition_country) ?? { flag: c.competition_flag_url ?? null, n: 0 };
      e.n += 1;
      m.set(c.competition_country, e);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [clubs]);

  const minValue = VALUE_STEPS[filters.minValueIdx];
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return clubs.filter(
      (c) =>
        (!q || (c.name ?? "").toLowerCase().includes(q) || String(c.coach_name ?? "").toLowerCase().includes(q)) &&
        (!filters.competitions.length || filters.competitions.includes(c.domestic_competition_id)) &&
        (!filters.countries.length || filters.countries.includes(c.competition_country ?? "")) &&
        (!filters.excludeBig5 || !BIG5.includes(c.domestic_competition_id)) &&
        (!minValue || (c.market_value ?? 0) >= minValue),
    );
  }, [clubs, filters, minValue]);

  const { sorted, header, chips, specs } = useSortable(filtered, KEYS, {
    textFields: TEXT,
    initial: memory?.specs ?? [],
    defaults: [{ field: "value", order: "desc" }],
  });
  useRemember<ClubsMemory>("clubs", { filters, specs, shown });
  useScrollMemory("clubs", !loading);

  // Meer rijen tonen zodra de onderkant in beeld komt.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver((e) => e[0].isIntersecting && setShown((s) => s + PAGE), { rootMargin: "600px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, [loading]);

  const chipList: { key: string; kind: string; label: string; remove: () => void }[] = [];
  if (filters.q) chipList.push({ key: "q", kind: "Zoek", label: `"${filters.q}"`, remove: () => set({ q: "" }) });
  const compName = new Map(competitions.map((c) => [c.competition_id, c.name]));
  filters.competitions.forEach((id) =>
    chipList.push({
      key: `c:${id}`,
      kind: "Competitie",
      label: compName.get(id) ?? id,
      remove: () => set({ competitions: filters.competitions.filter((x) => x !== id) }),
    }),
  );
  filters.countries.forEach((c) =>
    chipList.push({ key: `l:${c}`, kind: "Land", label: c, remove: () => set({ countries: filters.countries.filter((x) => x !== c) }) }),
  );
  if (filters.excludeBig5) chipList.push({ key: "b5", kind: "Uitgesloten", label: "Big 5", remove: () => set({ excludeBig5: false }) });
  if (filters.minValueIdx)
    chipList.push({ key: "v", kind: "Min. waarde", label: formatValue(minValue), remove: () => set({ minValueIdx: 0 }) });

  if (error) return <p className="error">{error}</p>;

  return (
    <div className="page-wide">
      <h1>Clubs</h1>
      <p className="subtitle">
        Alle clubs met hun stand, vorm, resultaten en marktwaarde
        {clubs.length > 0 && ` - ${clubs.length.toLocaleString(LOCALE)} clubs`}.
      </p>

      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input
            placeholder="Zoek een club of trainer..."
            aria-label="Zoek een club"
            value={filters.q}
            onChange={(e) => set({ q: e.target.value })}
          />
          {filters.q && (
            <button type="button" aria-label="Zoekterm wissen" onClick={() => set({ q: "" })}>
              <X size={14} />
            </button>
          )}
        </label>
        <MultiSelect
          compact
          ariaLabel="Competities"
          allLabel="Competitie"
          options={competitions
            .filter((c) => !filters.excludeBig5 || !BIG5.includes(c.competition_id))
            .map((c) => ({
              value: c.competition_id,
              label: c.name,
              hint: c.country,
              icon: c.logo_url ? <img className="crest" src={c.logo_url} alt="" /> : undefined,
            }))}
          selected={filters.competitions}
          onChange={(v) => set({ competitions: v })}
        />
        <MultiSelect
          compact
          ariaLabel="Landen"
          allLabel="Land"
          options={countries.map(([name, { flag, n }]) => ({
            value: name,
            label: name,
            hint: String(n),
            icon: flag ? <img className="crest" src={flag} alt="" /> : <span className="crest" />,
          }))}
          selected={filters.countries}
          onChange={(v) => set({ countries: v })}
        />
        <FilterPopover label="Min. marktwaarde" value={formatValue(minValue)} active={filters.minValueIdx > 0} width={260}>
          <SliderField
            label="Minimale marktwaarde van de selectie"
            value={filters.minValueIdx}
            min={0}
            max={VALUE_STEPS.length - 1}
            format={(i) => (VALUE_STEPS[i] ? formatValue(VALUE_STEPS[i]) : "€0")}
            onChange={(v) => set({ minValueIdx: v })}
          />
        </FilterPopover>
        <button
          type="button"
          className={`filter-pill toggle${filters.excludeBig5 ? " has-value" : ""}`}
          aria-pressed={filters.excludeBig5}
          onClick={() => set({ excludeBig5: !filters.excludeBig5 })}
          title="Premier League, LaLiga, Serie A, Bundesliga en Ligue 1 uitsluiten"
        >
          {filters.excludeBig5 && <Check size={14} strokeWidth={3} />}
          Zonder Big 5
        </button>
        <ExportButton
          filename="Clubs"
          rows={sorted}
          columns={[
            { header: "Club", value: (c) => c.name },
            { header: "Competitie", value: (c) => c.competition_name },
            { header: "Land", value: (c) => c.competition_country },
            { header: "Niveau", value: (c) => c.competition_tier },
            { header: "Plaats", value: (c) => (c.position != null ? Math.round(c.position) : null) },
            { header: "Clubs in competitie", value: (c) => c.league_size },
            { header: "Wedstrijden", value: (c) => c.played },
            { header: "W", value: (c) => c.wins },
            { header: "G", value: (c) => c.draws },
            { header: "V", value: (c) => c.losses },
            { header: "Doelsaldo", value: (c) => c.goal_diff },
            { header: "Punten", value: (c) => c.points },
            { header: "Vorm (laatste 5)", value: (c) => (c.form ?? []).join("") },
            { header: "Marktwaarde (€)", value: (c) => c.market_value },
            { header: "Selectie", value: (c) => c.squad_size },
            { header: "Gem. leeftijd", value: (c) => (c.average_age != null ? Number(c.average_age.toFixed(1)) : null) },
            { header: "Buitenlanders %", value: (c) => c.foreigners_percentage },
            { header: "Internationals", value: (c) => c.national_team_players },
            { header: "Trainer", value: (c) => c.coach_name },
            { header: "Stadion", value: (c) => c.stadium_name },
            { header: "Capaciteit", value: (c) => c.stadium_seats },
          ]}
        />
      </div>

      {chipList.length > 0 && (
        <div className="active-filters">
          <span className="muted active-filters-title">Actieve filters:</span>
          {chipList.map((chip) => (
            <span key={chip.key} className="filter-chip">
              <span className="filter-chip-kind">{chip.kind}</span>
              {chip.label}
              <button type="button" aria-label={`Filter ${chip.label} verwijderen`} onClick={chip.remove}>
                <X size={13} strokeWidth={2.5} />
              </button>
            </span>
          ))}
          {chipList.length > 1 && (
            <button type="button" className="filter-chip-clear" onClick={() => set(EMPTY)}>
              Alles wissen
            </button>
          )}
        </div>
      )}
      {chips()}

      {loading ? (
        <Skeleton rows={12} />
      ) : sorted.length === 0 ? (
        <div className="empty-state">Geen clubs gevonden voor deze filters.</div>
      ) : (
        <>
          <StickyTable>
            <table className="data compact clubs-table">
              <thead>
                <tr>
                  <th></th>
                  {header("Club", "name")}
                  {header("Competitie", "competition")}
                  {header("#", "position", true, "Plaats in de stand")}
                  {header("Wed.", "played", true, "Gespeelde competitiewedstrijden")}
                  {header("W-G-V", "wins", true, "Winst - gelijk - verlies (sorteer op winst)")}
                  {header("Saldo", "goal_diff", true, "Doelsaldo")}
                  {header("Ptn", "points", true, "Punten")}
                  {header("Vorm", "form", false, "Laatste 5 wedstrijden (alle competities)")}
                  {header("Waarde", "value", true, "Marktwaarde van de selectie")}
                  {header("Sel.", "squad", true, "Aantal spelers in de selectie")}
                  {header("Lft.", "age", true, "Gemiddelde leeftijd")}
                  {header("Buitenl.", "foreigners", true, "Percentage buitenlandse spelers")}
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, shown).map((c) => (
                  <tr key={c.club_id}>
                    <td>
                      <ClubLink clubId={c.club_id}>
                        <Crest url={c.crest_url} />
                      </ClubLink>
                    </td>
                    <td>
                      <ClubLink clubId={c.club_id}>{c.name}</ClubLink>
                      {c.coach_name && <div className="cell-sub muted">{c.coach_name}</div>}
                    </td>
                    <td>
                      <CompetitionLabel
                        name={c.competition_name}
                        logoUrl={c.competition_logo_url}
                        flagUrl={c.competition_flag_url}
                        country={c.competition_country}
                        suffix={c.competition_tier && <span className="muted"> · {c.competition_tier}</span>}
                        link={{ competitionId: c.domestic_competition_id }}
                      />
                    </td>
                    <td className="num">
                      {c.position != null ? (
                        <span title={`${c.position}e van ${c.league_size ?? "?"} in ${c.league_label ?? "de competitie"}`}>
                          <strong>{Math.round(c.position)}</strong>
                          <span className="muted">/{c.league_size}</span>
                        </span>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className="num">{c.played ?? <span className="muted">-</span>}</td>
                    <td className="num wdl">
                      {c.played != null ? (
                        <>
                          <span className="w">{c.wins}</span>-<span>{c.draws}</span>-<span className="l">{c.losses}</span>
                        </>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className={`num ${c.goal_diff != null ? (c.goal_diff > 0 ? "pos" : c.goal_diff < 0 ? "neg" : "") : ""}`}>
                      {c.goal_diff != null ? `${c.goal_diff > 0 ? "+" : ""}${c.goal_diff}` : <span className="muted">-</span>}
                    </td>
                    <td className="num">{c.points != null ? <strong>{c.points}</strong> : <span className="muted">-</span>}</td>
                    <td>
                      <FormDots form={c.form} matches={c.form_matches} />
                    </td>
                    <td className="num badge-value">{c.market_value ? formatValue(c.market_value) : "-"}</td>
                    <td className="num">{c.squad_size ?? "-"}</td>
                    <td className="num">{c.average_age ? c.average_age.toFixed(1) : "-"}</td>
                    <td className="num">{c.foreigners_percentage != null ? `${Math.round(c.foreigners_percentage)}%` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StickyTable>
          <div ref={sentinel} className="load-more muted">
            {shown < sorted.length
              ? `${Math.min(shown, sorted.length)} van ${sorted.length.toLocaleString(LOCALE)} clubs - scroll voor meer`
              : `${sorted.length.toLocaleString(LOCALE)} clubs`}
          </div>
        </>
      )}
    </div>
  );
}
