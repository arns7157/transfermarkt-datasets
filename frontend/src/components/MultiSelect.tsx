import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface MultiOption {
  value: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
}

// Dropdown met vinkjes: meerdere waarden tegelijk kiezen, met zoekveld bij lange lijsten.
export default function MultiSelect({
  options,
  selected,
  onChange,
  allLabel,
  ariaLabel,
  compact = false,
}: {
  options: MultiOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  allLabel: string;
  ariaLabel: string;
  // compact: pilknop "Positie: Aanvaller" voor een filterwerkbalk
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const chosen = new Set(selected);
  const toggle = (value: string) =>
    onChange(chosen.has(value) ? selected.filter((v) => v !== value) : [...selected, value]);

  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter((o) => o.label.toLowerCase().includes(needle) || o.hint?.toLowerCase().includes(needle))
    : options;

  const chosenText =
    selected.length === 1
      ? (options.find((o) => o.value === selected[0])?.label ?? selected[0])
      : `${selected.length} gekozen`;

  return (
    <div className="multi-select" ref={ref}>
      <button
        type="button"
        className={compact ? `filter-pill${selected.length ? " has-value" : ""}` : `input multi-select-button${selected.length ? " has-value" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className="multi-select-summary">
          {compact ? (
            <>
              {allLabel}
              {selected.length > 0 && <span className="filter-pill-value">: {chosenText}</span>}
            </>
          ) : selected.length === 0 ? (
            allLabel
          ) : (
            chosenText
          )}
        </span>
        <ChevronDown size={compact ? 14 : 15} />
      </button>
      {open && (
        <div className="multi-select-menu">
          {options.length > 8 && (
            <div className="multi-select-search">
              <Search size={14} />
              <input autoFocus placeholder="Zoeken..." value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          )}
          {selected.length > 0 && (
            <button type="button" className="multi-select-clear" onClick={() => onChange([])}>
              Selectie wissen ({selected.length})
            </button>
          )}
          <ul role="listbox" aria-multiselectable="true">
            {visible.map((o) => (
              <li key={o.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={chosen.has(o.value)}
                  className={chosen.has(o.value) ? "active" : ""}
                  onClick={() => toggle(o.value)}
                >
                  <span className="multi-select-box">{chosen.has(o.value) && <Check size={12} strokeWidth={3} />}</span>
                  {o.icon}
                  <span className="multi-select-label">{o.label}</span>
                  {o.hint && <span className="muted multi-select-hint">{o.hint}</span>}
                </button>
              </li>
            ))}
            {visible.length === 0 && <li className="muted multi-select-empty">Niets gevonden</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
