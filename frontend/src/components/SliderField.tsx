// Enkele schuifregelaar voor in een FilterPopover (Potentie, Signalen).
export default function SliderField({
  label,
  value,
  min,
  max,
  unit,
  step = 1,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  step?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const show = (v: number) => (format ? format(v) : `${v}${unit ? ` ${unit}` : ""}`);
  return (
    <>
      <div className="potential-slider-value">{show(value)}</div>
      <input
        className="range-single"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="range-slider-scale muted">
        <span>{show(min)}</span>
        <span>{show(max)}</span>
      </div>
    </>
  );
}
