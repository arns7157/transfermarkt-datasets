// Bereikfilter met twee schuifknoppen én invoervelden. "steps" bepaalt de
// posities van de schuif (kan niet-lineair zijn, bv. marktwaarde); in de
// invoervelden kan je elke waarde typen. Een knop helemaal aan de rand
// betekent "geen grens" (undefined).

function nearestIndex(steps: number[], value: number) {
  let best = 0;
  steps.forEach((s, i) => {
    if (Math.abs(s - value) < Math.abs(steps[best] - value)) best = i;
  });
  return best;
}

export default function RangeFilter({
  steps,
  min,
  max,
  onChange,
  format = String,
  ariaLabel,
}: {
  steps: number[];
  min?: number;
  max?: number;
  onChange: (min: number | undefined, max: number | undefined) => void;
  format?: (v: number) => string;
  ariaLabel: string;
}) {
  const last = steps.length - 1;
  const lo = min == null ? 0 : nearestIndex(steps, min);
  const hi = max == null ? last : nearestIndex(steps, max);
  const pct = (i: number) => (i / last) * 100;

  const parse = (raw: string) => (raw === "" || Number.isNaN(Number(raw)) ? undefined : Number(raw));

  return (
    <div className="range-filter">
      <div className="range-group">
        <input
          className="input"
          type="number"
          inputMode="decimal"
          placeholder={format(steps[0])}
          aria-label={`${ariaLabel} minimum`}
          value={min ?? ""}
          onChange={(e) => onChange(parse(e.target.value), max)}
        />
        <span className="muted">–</span>
        <input
          className="input"
          type="number"
          inputMode="decimal"
          placeholder={`${format(steps[last])}+`}
          aria-label={`${ariaLabel} maximum`}
          value={max ?? ""}
          onChange={(e) => onChange(min, parse(e.target.value))}
        />
      </div>
      <div className="range-slider">
        <div className="range-slider-track" />
        <div className="range-slider-fill" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input
          type="range"
          min={0}
          max={last}
          value={lo}
          aria-label={`${ariaLabel} minimum (schuif)`}
          aria-valuetext={min == null ? "geen minimum" : format(steps[lo])}
          onChange={(e) => {
            const i = Math.min(Number(e.target.value), hi);
            onChange(i === 0 ? undefined : steps[i], max);
          }}
        />
        <input
          type="range"
          min={0}
          max={last}
          value={hi}
          aria-label={`${ariaLabel} maximum (schuif)`}
          aria-valuetext={max == null ? "geen maximum" : format(steps[hi])}
          onChange={(e) => {
            const i = Math.max(Number(e.target.value), lo);
            onChange(min, i === last ? undefined : steps[i]);
          }}
        />
      </div>
      <div className="range-slider-scale muted">
        <span>{min == null ? format(steps[0]) : format(min)}</span>
        <span>{max == null ? `${format(steps[last])}+` : format(max)}</span>
      </div>
    </div>
  );
}
