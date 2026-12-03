import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

// Compacte filterknop die een paneel opent (bv. een schuifregelaar), zodat
// de filterbalk op 1 rij past. Sluit bij klik buiten het paneel of Escape.
export default function FilterPopover({
  label,
  value,
  active,
  width = 300,
  alignRight = false,
  children,
}: {
  label: string;
  value?: string | null;
  active: boolean;
  width?: number;
  // paneel rechts uitlijnen (voor knoppen aan de rechterrand)
  alignRight?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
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

  return (
    <div className="multi-select" ref={ref}>
      <button
        type="button"
        className={`filter-pill${active ? " has-value" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="multi-select-summary">
          {label}
          {active && value && <span className="filter-pill-value">: {value}</span>}
        </span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          className={`multi-select-menu filter-popover${alignRight ? " align-right" : ""}`}
          style={{ width }}
          role="dialog"
          aria-label={label}
        >
          <div className="filter-popover-title">{label}</div>
          {children}
        </div>
      )}
    </div>
  );
}
