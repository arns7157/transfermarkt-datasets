import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  listCompetitions,
  listFeet,
  listNationalities,
  type Competition,
  type NamedCount,
  type SharedPlayerFilters,
} from "../api";
import { FOOT_NL, sharpImage } from "../format";
import MultiSelect from "./MultiSelect";

// Zelfde filters als Spelers zoeken (positie, competitie, nationaliteit, voet,
// zonder Big 5), voor Potentie en Signalen.

export const POSITIONS = ["Goalkeeper", "Defender", "Midfield", "Attack"];
export const POSITION_NL: Record<string, string> = {
  Goalkeeper: "Keeper",
  Defender: "Verdediger",
  Midfield: "Middenvelder",
  Attack: "Aanvaller",
};
// Premier League, LaLiga, Serie A, Bundesliga, Ligue 1.
export const BIG5 = ["GB1", "ES1", "IT1", "L1", "FR1"];

// De keuzelijsten 1 keer laden en delen tussen de pagina's.
let optionsPromise: Promise<[Competition[], NamedCount[], string[]]> | null = null;
function loadOptions() {
  if (!optionsPromise) {
    optionsPromise = Promise.all([listCompetitions(), listNationalities(), listFeet()]);
    optionsPromise.catch(() => (optionsPromise = null));
  }
  return optionsPromise;
}

export function usePlayerFilterOptions() {
  const [options, setOptions] = useState<{ competitions: Competition[]; nationalities: NamedCount[]; feet: string[] }>({
    competitions: [],
    nationalities: [],
    feet: [],
  });
  useEffect(() => {
    loadOptions()
      .then(([competitions, nationalities, feet]) => setOptions({ competitions, nationalities, feet }))
      .catch(() => {});
  }, []);
  return options;
}

type Key = keyof SharedPlayerFilters;

// Lege lijsten weglaten, zodat "actieve filters" en het geheugen kloppen.
export function setFilter(filters: SharedPlayerFilters, key: Key, values: string[]): SharedPlayerFilters {
  const next = { ...filters };
  if (values.length) next[key] = values;
  else delete next[key];
  return next;
}

export function toggleBig5(filters: SharedPlayerFilters): SharedPlayerFilters {
  if (filters.excludeCompetitionIds?.length) return setFilter(filters, "excludeCompetitionIds", []);
  const next = setFilter(filters, "excludeCompetitionIds", BIG5);
  // Een Big 5-competitie tegelijk kiezen en uitsluiten heeft geen zin.
  return setFilter(next, "competitionIds", (filters.competitionIds ?? []).filter((id) => !BIG5.includes(id)));
}

export function PlayerFilterControls({
  filters,
  onChange,
}: {
  filters: SharedPlayerFilters;
  onChange: (f: SharedPlayerFilters) => void;
}) {
  const { competitions, nationalities, feet } = usePlayerFilterOptions();
  const excludeBig5 = (filters.excludeCompetitionIds?.length ?? 0) > 0;
  return (
    <>
      <MultiSelect
        compact
        ariaLabel="Posities"
        allLabel="Positie"
        options={POSITIONS.map((p) => ({ value: p, label: POSITION_NL[p] ?? p }))}
        selected={filters.positions ?? []}
        onChange={(v) => onChange(setFilter(filters, "positions", v))}
      />
      <MultiSelect
        compact
        ariaLabel="Competities"
        allLabel="Competitie"
        options={competitions
          .filter((c) => !excludeBig5 || !BIG5.includes(c.competition_id))
          .map((c) => ({
            value: c.competition_id,
            label: c.name,
            hint: c.country,
            icon: c.logo_url ? <img className="crest" src={c.logo_url} alt="" /> : undefined,
          }))}
        selected={filters.competitionIds ?? []}
        onChange={(v) => onChange(setFilter(filters, "competitionIds", v))}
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
        onChange={(v) => onChange(setFilter(filters, "nationalities", v))}
      />
      <MultiSelect
        compact
        ariaLabel="Voorkeursvoet"
        allLabel="Voet"
        options={feet.map((f) => ({ value: f, label: FOOT_NL[f] ?? f }))}
        selected={filters.feet ?? []}
        onChange={(v) => onChange(setFilter(filters, "feet", v))}
      />
      <button
        type="button"
        className={`filter-pill toggle${excludeBig5 ? " has-value" : ""}`}
        aria-pressed={excludeBig5}
        onClick={() => onChange(toggleBig5(filters))}
        title="Premier League, LaLiga, Serie A, Bundesliga en Ligue 1 uitsluiten"
      >
        {excludeBig5 && <Check size={14} strokeWidth={3} />}
        Zonder Big 5
      </button>
    </>
  );
}

export interface ExtraChip {
  key: string;
  kind: string;
  label: string;
  remove: () => void;
}

// Actieve filters als chips met een kruisje (+ eventuele pagina-eigen chips).
export function PlayerFilterChips({
  filters,
  onChange,
  extra = [],
  onClearAll,
}: {
  filters: SharedPlayerFilters;
  onChange: (f: SharedPlayerFilters) => void;
  extra?: ExtraChip[];
  onClearAll: () => void;
}) {
  const { competitions } = usePlayerFilterOptions();
  const compName = new Map(competitions.map((c) => [c.competition_id, c.name]));
  const chips: ExtraChip[] = [...extra];
  const listChips = (key: Exclude<Key, "excludeCompetitionIds">, kind: string, labelOf: (v: string) => string) =>
    (filters[key] ?? []).forEach((v) =>
      chips.push({
        key: `${key}:${v}`,
        kind,
        label: labelOf(v),
        remove: () => onChange(setFilter(filters, key, (filters[key] ?? []).filter((x) => x !== v))),
      }),
    );
  listChips("positions", "Positie", (v) => POSITION_NL[v] ?? v);
  listChips("competitionIds", "Competitie", (v) => compName.get(v) ?? v);
  listChips("nationalities", "Nationaliteit", (v) => v);
  listChips("feet", "Voet", (v) => FOOT_NL[v] ?? v);
  if (filters.excludeCompetitionIds?.length)
    chips.push({ key: "big5", kind: "Uitgesloten", label: "Big 5", remove: () => onChange(toggleBig5(filters)) });
  if (chips.length === 0) return null;
  return (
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
        <button type="button" className="filter-chip-clear" onClick={onClearAll}>
          Alles wissen
        </button>
      )}
    </div>
  );
}

export const hasPlayerFilters = (f: SharedPlayerFilters) => Object.keys(f).length > 0;
