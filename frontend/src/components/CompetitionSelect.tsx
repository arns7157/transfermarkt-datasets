import { Check, ChevronDown, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { sharpImage } from "../format";

export interface CompetitionOption {
  key: string;
  label: string;
  count: number;
  logo_url?: string | null;
  flag_url?: string | null;
}

// Vlag (land, EU-vlag of wereldbol) + competitielogo; "alle competities" krijgt een icoon.
function CompetitionIcons({ option }: { option: CompetitionOption }) {
  if (!option.logo_url && !option.flag_url) {
    return (
      <span className="comp-icons">
        <Layers size={16} />
      </span>
    );
  }
  return (
    <span className="comp-icons">
      {option.flag_url && <img className="comp-flag" src={sharpImage(option.flag_url) ?? option.flag_url} alt="" loading="lazy" />}
      {option.logo_url && <img className="comp-logo" src={option.logo_url} alt="" loading="lazy" />}
    </span>
  );
}

export default function CompetitionSelect({
  options,
  value,
  onChange,
  unit,
  ariaLabel = "Competitie voor alle FotMob-statistieken",
}: {
  options: CompetitionOption[];
  value: string;
  onChange: (key: string) => void;
  unit: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.key === value) ?? options[0];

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

  if (!selected) return null;
  const interactive = options.length > 1;

  return (
    <div className="comp-select" ref={ref}>
      <button
        type="button"
        className="comp-select-button"
        onClick={() => interactive && setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={!interactive}
      >
        <CompetitionIcons option={selected} />
        <span className="comp-select-label">{selected.label}</span>
        <span className="muted comp-select-count">
          {selected.count} {unit}
        </span>
        {interactive && <ChevronDown size={16} className="comp-select-chevron" />}
      </button>
      {open && (
        <ul className="comp-select-menu" role="listbox">
          {options.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                role="option"
                aria-selected={o.key === selected.key}
                className={o.key === selected.key ? "active" : ""}
                onClick={() => {
                  setOpen(false);
                  onChange(o.key);
                }}
              >
                <CompetitionIcons option={o} />
                <span className="comp-select-label">{o.label}</span>
                <span className="muted comp-select-count">
                  {o.count} {unit}
                </span>
                <Check size={15} className="comp-select-check" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
