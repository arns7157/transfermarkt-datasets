import { ArrowDown, ArrowUp, ArrowUpDown, X } from "lucide-react";
import { useMemo, useRef } from "react";
import { usePageState } from "../pageMemory";
import type { SortOrder } from "../api";

export type SortValue = string | number | boolean | null | undefined;
export type SortKeys<T> = Record<string, (row: T) => SortValue>;
export interface SortSpec {
  field: string;
  order: SortOrder;
}

const isEmpty = (v: SortValue) => v == null || v === "" || (typeof v === "number" && Number.isNaN(v));

// Sorteert op één of meer kolommen (eerste = belangrijkste, de volgende
// beslissen bij gelijke waarden). Ontbrekende waarden komen altijd onderaan.
export function sortRows<T>(rows: T[], keys: SortKeys<T>, specs: SortSpec[]): T[] {
  const active = specs.filter((s) => keys[s.field]);
  if (active.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const { field, order } of active) {
      const x = keys[field](a);
      const y = keys[field](b);
      let cmp: number;
      if (isEmpty(x) || isEmpty(y)) {
        if (isEmpty(x) && isEmpty(y)) continue;
        return isEmpty(x) ? 1 : -1; // leeg altijd onderaan, ongeacht de richting
      }
      if (typeof x === "string" && typeof y === "string") cmp = x.localeCompare(y, "nl", { numeric: true });
      else cmp = Number(x) - Number(y);
      if (cmp !== 0) return order === "asc" ? cmp : -cmp;
    }
    return 0;
  });
}

// "market_value:desc,age:asc" voor de API (sortering op de server).
export const sortParam = (specs: SortSpec[]) => specs.map((s) => `${s.field}:${s.order}`).join(",");

// Sorteerstatus met meerdere kolommen tegelijk:
// - klik op een nieuwe kolom = die kolom erbij (als volgende sorteersleutel)
// - klik op een kolom die al sorteert = richting omkeren
// - kruisje in de chip bovenaan = die kolom niet meer gebruiken
// `defaults` is de volgorde zolang er niets gekozen is. De pijl toont die ook,
// en de eerste klik keert ze om (zelfde kolom) of vervangt ze (andere kolom):
// zo heeft elke eerste klik meteen effect.
export function useSortState(
  textFields: string[] = [],
  initial: SortSpec[] = [],
  defaults: SortSpec[] = [],
  memoryKey: string | null = null,
) {
  // memoryKey: sortering onthouden voor "terug" (zie pageMemory.usePageState)
  const [specs, setSpecs] = usePageState<SortSpec[]>(memoryKey, initial);
  const active = specs.length > 0 ? specs : defaults;
  const labels = useRef<Record<string, string>>({});

  function onSort(field: string) {
    setSpecs((cur) => {
      const base = cur.length > 0 ? cur : defaults.filter((s, i) => i === 0 && s.field === field);
      return base.some((s) => s.field === field)
        ? base.map((s) => (s.field === field ? { ...s, order: s.order === "desc" ? "asc" : "desc" } : s))
        : [...base, { field, order: defaultOrder(field, textFields) }];
    });
  }
  const remove = (field: string) => setSpecs((cur) => cur.filter((s) => s.field !== field));
  const clear = () => setSpecs([]);

  const header = (label: string, field: string, num = false, title?: string) => {
    labels.current[field] = label;
    return (
      <SortHeader
        key={field}
        label={label}
        field={field}
        specs={active}
        chosen={specs.length > 0}
        onSort={onSort}
        align={num ? "num" : undefined}
        title={title}
      />
    );
  };

  // Eén kolom met twee (of meer) sorteerbare waarden, bv. "Positie / Voet".
  const multiHeader = (parts: [label: string, field: string, title?: string][], num = false) => {
    parts.forEach(([label, field]) => (labels.current[field] = label));
    return (
      <th key={parts.map((p) => p[1]).join("+")} className={num ? "num" : undefined}>
        {parts.map(([label, field, title], i) => (
          <span key={field} className="sort-header-part">
            {i > 0 && <span className="sort-header-sep">/</span>}
            <SortButton
              label={label}
              field={field}
              specs={active}
              chosen={specs.length > 0}
              onSort={onSort}
              num={num}
              title={title}
            />
          </span>
        ))}
      </th>
    );
  };

  const chips = (className?: string) => (
    <SortChips
      specs={specs}
      labels={labels.current}
      onFlip={onSort}
      onRemove={remove}
      onClear={clear}
      className={className}
    />
  );

  return { specs, active, header, multiHeader, chips };
}

// Klikbaar sorteren in de browser voor tabellen die al hun rijen in één keer hebben.
// Zonder gekozen kolom: de standaardsortering (defaults), anders de oorspronkelijke volgorde.
export function useSortable<T>(
  rows: T[],
  keys: SortKeys<T>,
  {
    textFields = [],
    initial = [],
    defaults = [],
    memoryKey = null,
  }: { textFields?: string[]; initial?: SortSpec[]; defaults?: SortSpec[]; memoryKey?: string | null } = {},
) {
  const state = useSortState(textFields, initial, defaults, memoryKey);
  const sortKey = sortParam(state.active);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortRows(rows, keys, state.active), [rows, sortKey]);
  return { ...state, sorted };
}

export const POSITION_ORDER: Record<string, number> = { Goalkeeper: 1, Defender: 2, Midfield: 3, Attack: 4 };
export const positionKey = (p: string | null | undefined) => (p ? (POSITION_ORDER[p] ?? 9) : null);

// Klikbare kolomkop met pijl (en volgnummer als er op meerdere kolommen gesorteerd wordt).
export default function SortHeader({
  label,
  field,
  specs,
  chosen,
  onSort,
  align,
  title,
}: {
  label: string;
  field: string;
  specs: SortSpec[];
  chosen: boolean;
  onSort: (field: string) => void;
  align?: "num";
  title?: string;
}) {
  const spec = specs.find((s) => s.field === field);
  return (
    <th
      className={align === "num" ? "num" : undefined}
      aria-sort={spec ? (spec.order === "desc" ? "descending" : "ascending") : "none"}
    >
      <SortButton
        label={label}
        field={field}
        specs={specs}
        chosen={chosen}
        onSort={onSort}
        num={align === "num"}
        title={title}
      />
    </th>
  );
}

function SortButton({
  label,
  field,
  specs,
  chosen,
  onSort,
  num,
  title,
}: {
  label: string;
  field: string;
  specs: SortSpec[];
  chosen: boolean; // zelf gekozen sortering (anders de standaardsortering)
  onSort: (field: string) => void;
  num: boolean;
  title?: string;
}) {
  const index = specs.findIndex((s) => s.field === field);
  const spec = index >= 0 ? specs[index] : null;
  const Icon = !spec ? ArrowUpDown : spec.order === "desc" ? ArrowDown : ArrowUp;
  const hint = spec && (chosen || index === 0)
    ? "Klik om de richting om te keren"
    : chosen
      ? "Klik om ook hierop te sorteren"
      : undefined;
  return (
    <button
      type="button"
      className={`sort-header${spec ? " active" : ""}${num ? " num" : ""}`}
      onClick={() => onSort(field)}
      title={[title ?? `Sorteer op ${label.toLowerCase()}`, hint].filter(Boolean).join(" - ")}
    >
      <span>{label}</span>
      <span className="sort-header-mark">
        <Icon size={11} strokeWidth={2.5} />
        {spec && specs.length > 1 && <span className="sort-header-rank">{index + 1}</span>}
      </span>
    </button>
  );
}

// Actieve sorteringen als chips: klik = richting omkeren, kruisje = weg.
export function SortChips({
  specs,
  labels,
  onFlip,
  onRemove,
  onClear,
  className,
}: {
  specs: SortSpec[];
  labels: Record<string, string>;
  onFlip: (field: string) => void;
  onRemove: (field: string) => void;
  onClear: () => void;
  className?: string;
}) {
  if (specs.length === 0) return null;
  return (
    <div className={`active-filters sort-chips${className ? ` ${className}` : ""}`}>
      <span className="muted active-filters-title">Gesorteerd op:</span>
      {specs.map((s, i) => {
        const label = labels[s.field] ?? s.field;
        const Arrow = s.order === "desc" ? ArrowDown : ArrowUp;
        return (
          <span key={s.field} className="filter-chip sort-chip">
            {specs.length > 1 && <span className="filter-chip-kind">{i + 1}</span>}
            <button
              type="button"
              className="sort-chip-flip"
              onClick={() => onFlip(s.field)}
              title={`${label}: ${s.order === "desc" ? "groot → klein / Z → A" : "klein → groot / A → Z"} (klik om om te keren)`}
            >
              {label}
              <Arrow size={12} strokeWidth={2.5} />
            </button>
            <button type="button" aria-label={`Sortering op ${label} verwijderen`} onClick={() => onRemove(s.field)}>
              <X size={13} strokeWidth={2.5} />
            </button>
          </span>
        );
      })}
      {specs.length > 1 && (
        <button type="button" className="filter-chip-clear" onClick={onClear}>
          Sortering wissen
        </button>
      )}
    </div>
  );
}

// Standaardrichting bij de eerste klik: tekst A-Z, getallen van groot naar klein.
export function defaultOrder(field: string, textFields: string[]): SortOrder {
  return textFields.includes(field) ? "asc" : "desc";
}
