import { useRef, useState } from "react";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Injury } from "../api";
import { formatDate } from "../format";
import { LOCALE } from "../i18n";
import { injuryNameNL } from "./AvailabilityBadge";

/* Blessures als grafiek:
   1. tijdlijn: elke blessure een balk van begin tot einde, kleur = ernst
      (1 tint, licht -> donker = korter -> langer afwezig);
   2. dagen afwezig per seizoen, ook seizoenen zonder blessure (0). */

const DAY = 86_400_000;
const SEVERITY = [
  { max: 7, label: "Tot 1 week", color: "#f2a39c" },
  { max: 28, label: "1-4 weken", color: "#e0584e" },
  { max: Infinity, label: "Langer dan 4 weken", color: "#a8231b" },
];

function severity(days: number) {
  return SEVERITY.find((s) => days <= s.max)!;
}

interface Item {
  inj: Injury;
  start: number;
  end: number;
  days: number;
  lane: number;
}

function toItems(injuries: Injury[]): Item[] {
  const now = Date.now();
  const items = injuries
    .map((inj) => {
      const start = new Date(inj.from_date).getTime();
      // Nog geblesseerd: geen einddatum -> de balk loopt tot vandaag.
      let end = inj.until_date ? new Date(inj.until_date).getTime() : NaN;
      if (Number.isNaN(end)) end = now;
      const ongoing = !inj.until_date;
      const days = ongoing
        ? Math.max(inj.days ?? 0, Math.round((now - start) / DAY) + 1)
        : inj.days ?? Math.max(1, Math.round((end - start) / DAY) + 1);
      return { inj, start, end: Math.max(end, start), days, lane: 0 };
    })
    .filter((i) => !Number.isNaN(i.start))
    .sort((a, b) => a.start - b.start);
  // Overlappende blessures op een tweede rij.
  const laneEnds: number[] = [];
  for (const it of items) {
    let lane = laneEnds.findIndex((e) => e < it.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = it.end;
    it.lane = lane;
  }
  return items;
}

function InjuryTip({ inj, days }: { inj: Injury; days: number }) {
  return (
    <>
      <div className="shot-tip-head" style={{ gap: 12 }}>
        <strong>{injuryNameNL(inj.injury)}</strong>
        <span className="muted">{inj.season}</span>
      </div>
      <dl className="shot-tip-rows">
        <div>
          <dt>Periode</dt>
          <dd>
            {formatDate(inj.from_date)} - {inj.until_date ? formatDate(inj.until_date) : "nu (nog geblesseerd)"}
          </dd>
        </div>
        <div>
          <dt>Afwezig</dt>
          <dd style={{ fontWeight: 700 }}>{days} dagen</dd>
        </div>
        <div>
          <dt>Gemiste wedstrijden</dt>
          <dd>{inj.games_missed ?? "-"}</dd>
        </div>
        {inj.club_name && (
          <div>
            <dt>Club</dt>
            <dd>{inj.club_name}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

const ROW = 34; // hoogte van 1 blessurebalk + marge
const BAR = 26;
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(2000, i, 1).toLocaleDateString(LOCALE, { month: "short" }).replace(".", ""),
);

interface Piece {
  item: Item;
  left: number; // % binnen het seizoen
  width: number;
  lane: number;
}

/** Kalender: 1 rij per seizoen (juli-juni, of januari-december), nieuwste
 * bovenaan. Een blessure over de seizoensgrens loopt door in de volgende rij. */
function Timeline({ items, split }: { items: Item[]; split: boolean }) {
  const [hover, setHover] = useState<{ item: Item; x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const startMonth = split ? 6 : 0;
  const seasonOf = (t: number) => {
    const d = new Date(t);
    return d.getMonth() >= startMonth ? d.getFullYear() : d.getFullYear() - 1;
  };
  const from = (y: number) => new Date(y, startMonth, 1).getTime();
  const first = seasonOf(Math.min(...items.map((i) => i.start)));
  const last = Math.max(seasonOf(now), seasonOf(Math.max(...items.map((i) => i.end))));
  const seasons = Array.from({ length: last - first + 1 }, (_, i) => last - i);

  const rows = seasons.map((y) => {
    const s0 = from(y);
    const s1 = from(y + 1);
    const pieces: Piece[] = [];
    const laneEnds: number[] = [];
    for (const it of items) {
      const a = Math.max(it.start, s0);
      const b = Math.min(it.end + DAY, s1);
      if (b <= a) continue;
      let lane = laneEnds.findIndex((e) => e <= a);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = b;
      pieces.push({ item: it, left: ((a - s0) / (s1 - s0)) * 100, width: ((b - a) / (s1 - s0)) * 100, lane });
    }
    const days = items.filter((i) => seasonOf(i.start) === y).reduce((sum, i) => sum + i.days, 0);
    const today = now >= s0 && now < s1 ? ((now - s0) / (s1 - s0)) * 100 : null;
    return { y, pieces, lanes: Math.max(1, laneEnds.length), days, today };
  });
  const monthLabels = Array.from({ length: 12 }, (_, i) => MONTHS[(startMonth + i) % 12]);

  return (
    <div className="injury-cal" ref={wrap} onMouseLeave={() => setHover(null)}>
      <div className="injury-cal-row injury-cal-head">
        <span />
        <div className="injury-cal-months">
          {monthLabels.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
        <span className="injury-cal-days">dagen</span>
      </div>
      {rows.map((row) => (
        <div key={row.y} className="injury-cal-row">
          <span className="injury-cal-season">{split ? seasonLabel(row.y, true) : row.y}</span>
          <div className="injury-cal-track" style={{ height: row.lanes * ROW + 6 }}>
            {monthLabels.map((m, i) => (
              <i key={m} className="injury-cal-month" style={{ left: `${(i / 12) * 100}%` }} />
            ))}
            {row.today != null && <div className="injury-today" style={{ left: `${row.today}%` }} title="Vandaag" />}
            {row.pieces.map((pc, i) => {
              const sev = severity(pc.item.days);
              return (
                <div
                  key={i}
                  className={hover?.item === pc.item ? "injury-seg active" : "injury-seg"}
                  style={{
                    left: `${pc.left}%`,
                    width: `${pc.width}%`,
                    top: 3 + pc.lane * ROW,
                    height: BAR,
                    background: sev.color,
                    color: sev === SEVERITY[0] ? "#5b1410" : "#fff",
                  }}
                  onMouseEnter={(e) => {
                    const box = wrap.current?.getBoundingClientRect();
                    const seg = e.currentTarget.getBoundingClientRect();
                    if (!box) return;
                    const x = seg.left + seg.width / 2 - box.left;
                    setHover({ item: pc.item, x: Math.min(Math.max(x, 125), box.width - 125), y: seg.bottom - box.top + 8 });
                  }}
                  aria-label={`${injuryNameNL(pc.item.inj.injury)}, ${pc.item.days} dagen`}
                >
                  {pc.width >= 7 && <span>{injuryNameNL(pc.item.inj.injury)}</span>}
                </div>
              );
            })}
          </div>
          <span className="injury-cal-days">{row.days || "-"}</span>
        </div>
      ))}
      {hover && (
        <div className="chart-tip injury-tip" style={{ left: hover.x, top: hover.y }}>
          <InjuryTip inj={hover.item.inj} days={hover.item.days} />
        </div>
      )}
    </div>
  );
}

// "21/22" of "2022" -> beginjaar
function seasonStart(season: string): number | null {
  const split = /^(\d{2})\/(\d{2})$/.exec(season);
  if (split) return 2000 + Number(split[1]);
  const year = /^(\d{4})$/.exec(season);
  return year ? Number(year[1]) : null;
}

function seasonLabel(start: number, split: boolean): string {
  return split
    ? `${String(start % 100).padStart(2, "0")}/${String((start + 1) % 100).padStart(2, "0")}`
    : String(start);
}

interface SeasonRow {
  season: string;
  days: number;
  games: number;
  injuries: Item[];
}

function SeasonTip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: SeasonRow }[];
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="chart-tip" style={{ minWidth: 220 }}>
      <div className="shot-tip-head" style={{ gap: 12 }}>
        <strong>Seizoen {row.season}</strong>
        <span className="muted">{row.days} dagen</span>
      </div>
      {row.injuries.length === 0 ? (
        <div className="muted">Geen blessures</div>
      ) : (
        <dl className="shot-tip-rows">
          {row.injuries.map((it, i) => (
            <div key={i}>
              <dt>{injuryNameNL(it.inj.injury)}</dt>
              <dd>{it.days} {it.days === 1 ? "dag" : "dagen"}</dd>
            </div>
          ))}
          <div>
            <dt>Gemiste wedstrijden</dt>
            <dd style={{ fontWeight: 700 }}>{row.games}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

function PerSeason({ items }: { items: Item[] }) {
  const split = items.some((i) => i.inj.season.includes("/"));
  const starts = items
    .map((i) => seasonStart(i.inj.season))
    .filter((s): s is number => s != null);
  if (!starts.length) return null;
  const rows: SeasonRow[] = [];
  for (let y = Math.min(...starts); y <= Math.max(...starts); y++) {
    const label = seasonLabel(y, split);
    const inSeason = items.filter((i) => seasonStart(i.inj.season) === y);
    rows.push({
      season: label,
      days: inSeason.reduce((s, i) => s + i.days, 0),
      games: inSeason.reduce((s, i) => s + (i.inj.games_missed ?? 0), 0),
      injuries: inSeason,
    });
  }
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart
        data={rows}
        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
        barCategoryGap="22%"
      >
        <XAxis
          dataKey="season"
          tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
          axisLine={{ stroke: "var(--border)" }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fill: "var(--text-faint)", fontSize: 10.5 }}
          axisLine={false}
          tickLine={false}
          width={36}
        />
        <Tooltip
          content={<SeasonTip />}
          cursor={{ fill: "var(--border)", opacity: 0.5 }}
        />
        <Bar
          dataKey="days"
          fill={SEVERITY[1].color}
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function InjuryChart({ injuries }: { injuries: Injury[] }) {
  const items = toItems(injuries);
  if (!items.length) return null;
  const totalDays = items.reduce((s, i) => s + i.days, 0);
  const totalGames = items.reduce((s, i) => s + (i.inj.games_missed ?? 0), 0);
  const longest = items.reduce((a, b) => (b.days > a.days ? b : a));
  return (
    <div className="card injury-chart">
      <div className="injury-summary">
        <div>
          <span className="muted">Blessures</span>
          <strong>{items.length}</strong>
        </div>
        <div>
          <span className="muted">Dagen afwezig</span>
          <strong>{totalDays}</strong>
        </div>
        <div>
          <span className="muted">Gemiste wedstrijden</span>
          <strong>{totalGames}</strong>
        </div>
        <div>
          <span className="muted">Langste</span>
          <strong>
            {longest.days} {longest.days === 1 ? "dag" : "dagen"}{" "}
            <span className="muted injury-longest">
              {injuryNameNL(longest.inj.injury)}
            </span>
          </strong>
        </div>
      </div>

      <h3 className="injury-chart-title">Blessurekalender</h3>
      <Timeline
        items={items}
        split={items.some((i) => i.inj.season.includes("/"))}
      />
      <div className="injury-legend">
        {SEVERITY.map((s) => (
          <span key={s.label}>
            <i style={{ background: s.color }} /> {s.label}
          </span>
        ))}
        <span className="muted">· beweeg over een blessure voor details</span>
      </div>

      <h3 className="injury-chart-title">Dagen afwezig per seizoen</h3>
      <PerSeason items={items} />
    </div>
  );
}
