import { useMemo, useRef, useState, type MouseEvent } from "react";
import type { MatchTimelineEvent } from "../api";

/* Momentumgrafiek met de gebeurtenissen erbij: balken boven de middellijn =
   druk van de thuisploeg, eronder = uitploeg. Gebeurtenissen van de thuisploeg
   staan boven de grafiek, die van de uitploeg eronder; doelpunten krijgen een
   lijntje tot in de grafiek. Hover toont de minuut of de gebeurtenis. */

type Kind = "goal" | "card" | "sub";

interface Marker {
  key: string;
  kind: Kind;
  left: number; // %
  home: boolean;
  stack: number;
  ev: MatchTimelineEvent;
}

const KIND_LABEL: Record<Kind, string> = { goal: "Doelpunten", card: "Kaarten", sub: "Wissels" };

function minuteLabel(ev: MatchTimelineEvent): string {
  if (ev.minute == null) return "";
  return ev.added ? `${ev.minute}+${ev.added}'` : `${ev.minute}'`;
}

function cardClass(card?: string | null): string {
  const c = (card ?? "").toLowerCase();
  if (c.includes("yellowred") || c.includes("second")) return "mm-card yr";
  if (c.includes("red")) return "mm-card red";
  return "mm-card yellow";
}

function cardText(card?: string | null): string {
  const c = (card ?? "").toLowerCase();
  if (c.includes("yellowred") || c.includes("second")) return "Tweede gele kaart";
  if (c.includes("red")) return "Rode kaart";
  return "Gele kaart";
}

/** Kleine voetbal (emoji's tonen op Windows slecht). */
export function BallIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden>
      <circle cx={10} cy={10} r={9.2} fill="#fff" stroke="#111827" strokeWidth={1.3} />
      <path d="M10 6.2 13.6 8.8 12.2 13 7.8 13 6.4 8.8Z" fill="#111827" />
      <path
        d="M10 6.2V1.2M13.6 8.8 18.4 7.2M12.2 13 15.2 17.2M7.8 13 4.8 17.2M6.4 8.8 1.6 7.2"
        stroke="#111827"
        strokeWidth={1.2}
      />
    </svg>
  );
}

function Icon({ m, color }: { m: Marker; color: string }) {
  if (m.kind === "goal")
    return (
      <span className={m.ev.own_goal ? "mm-goal own" : "mm-goal"} style={{ borderColor: color }}>
        <BallIcon />
      </span>
    );
  if (m.kind === "card") return <span className={cardClass(m.ev.card)} />;
  return (
    <span className="mm-sub" style={{ borderColor: color }}>
      ⇄
    </span>
  );
}

function EventText({ ev }: { ev: MatchTimelineEvent }) {
  if (ev.type === "Goal")
    return (
      <>
        <strong>
          {ev.own_goal ? "Eigen doelpunt" : ev.penalty ? "Doelpunt (penalty)" : "Doelpunt"}
          {ev.score && ev.score[0] != null ? ` · ${ev.score[0]}-${ev.score[1]}` : ""}
        </strong>
        <span>{ev.player}</span>
        {ev.assist && <span className="muted">{`Assist: ${ev.assist}`}</span>}
      </>
    );
  if (ev.type === "Card")
    return (
      <>
        <strong>{cardText(ev.card)}</strong>
        <span>{ev.player}</span>
      </>
    );
  return (
    <>
      <strong>Wissel</strong>
      <span className="mm-in">▲ {ev.player_in}</span>
      <span className="mm-out">▼ {ev.player_out}</span>
    </>
  );
}

export default function MomentumChart({
  momentum,
  events,
  homeName,
  awayName,
  homeColor,
  awayColor,
}: {
  momentum: { minute: number; value: number }[];
  events: MatchTimelineEvent[];
  homeName: string;
  awayName: string;
  homeColor: string;
  awayColor: string;
}) {
  const [show, setShow] = useState<Record<Kind, boolean>>({ goal: true, card: true, sub: true });
  const [hoverBar, setHoverBar] = useState<number | null>(null);
  const [hoverEv, setHoverEv] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  const n = momentum.length;
  const max = Math.max(1, ...momentum.map((m) => Math.abs(m.value)));
  const xOf = (i: number) => ((i + 0.5) / n) * 100;

  /** Index van de balk bij een minuut (+ blessuretijd valt op de tussenpunten zoals 45.5). */
  const indexOf = (minute: number, added: number | null) => {
    if (added) {
      let last = -1;
      momentum.forEach((m, i) => {
        if (m.minute > minute && m.minute < minute + 1) last = i;
      });
      if (last >= 0) return last;
    }
    let best = 0;
    momentum.forEach((m, i) => {
      if (Math.abs(m.minute - minute) < Math.abs(momentum[best].minute - minute)) best = i;
    });
    return best;
  };

  const markers = useMemo(() => {
    const out: Marker[] = [];
    events.forEach((ev, i) => {
      if (ev.minute == null) return;
      const kind: Kind | null = ev.type === "Goal" ? "goal" : ev.type === "Card" ? "card" : ev.type === "Substitution" ? "sub" : null;
      if (!kind || !show[kind]) return;
      out.push({ key: `${i}`, kind, left: Math.min(98.8, xOf(indexOf(ev.minute, ev.added))), home: ev.is_home === true, stack: 0, ev });
    });
    // gebeurtenissen dicht bij elkaar stapelen (per kant)
    for (const home of [true, false]) {
      const side = out.filter((m) => m.home === home).sort((a, b) => a.left - b.left);
      side.forEach((m, i) => {
        let s = 0;
        for (let j = 0; j < i; j++) if (m.left - side[j].left < 2.2 && side[j].stack >= s) s = side[j].stack + 1;
        m.stack = s;
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, momentum, show]);

  const htIndex = momentum.findIndex((m) => m.minute >= 46);
  const htLeft = htIndex > 0 ? (htIndex / n) * 100 : null;
  const ticks = [0, 15, 30, 45, 60, 75, 90]
    .map((t) => ({ t, i: momentum.findIndex((m) => m.minute === t) }))
    .filter((x) => x.i >= 0);
  const kinds = (Object.keys(KIND_LABEL) as Kind[]).filter((k) =>
    events.some((e) => (k === "goal" ? e.type === "Goal" : k === "card" ? e.type === "Card" : e.type === "Substitution")),
  );
  const maxStack = (home: boolean) => Math.max(0, ...markers.filter((m) => m.home === home).map((m) => m.stack));
  const laneH = (home: boolean) => 30 + maxStack(home) * 22;
  const hovered = markers.find((m) => m.key === hoverEv) ?? null;
  const bar = hoverBar != null ? momentum[hoverBar] : null;

  const onMove = (e: MouseEvent) => {
    const r = plotRef.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.floor(((e.clientX - r.left) / r.width) * n);
    setHoverBar(i >= 0 && i < n ? i : null);
  };

  const lane = (home: boolean) => (
    <div className={home ? "mm-lane home" : "mm-lane away"} style={{ height: laneH(home) }}>
      {markers
        .filter((m) => m.home === home)
        .map((m) => (
          <div
            key={m.key}
            className={hoverEv === m.key ? "mm-marker active" : "mm-marker"}
            style={{ left: `${m.left}%`, [home ? "bottom" : "top"]: 4 + m.stack * 22 }}
            onMouseEnter={() => setHoverEv(m.key)}
            onMouseLeave={() => setHoverEv(null)}
          >
            <Icon m={m} color={home ? homeColor : awayColor} />
          </div>
        ))}
    </div>
  );

  return (
    <div className="mm">
      <div className="mm-top">
        <div className="mm-legend">
          <span>
            <i style={{ background: homeColor }} />
            {`${homeName} (boven)`}
          </span>
          <span>
            <i style={{ background: awayColor }} />
            {`${awayName} (onder)`}
          </span>
        </div>
        {kinds.length > 0 && (
        <div className="mm-filters">
          {kinds.map((k) => (
            <label key={k} className={show[k] ? "on" : undefined}>
              <input type="checkbox" checked={show[k]} onChange={() => setShow((s) => ({ ...s, [k]: !s[k] }))} />
              {KIND_LABEL[k]}
            </label>
          ))}
        </div>
        )}
      </div>
      <div className="mm-wrap">
        {lane(true)}
        <div className="mm-plot" ref={plotRef} onMouseMove={onMove} onMouseLeave={() => setHoverBar(null)}>
          <svg viewBox={`0 0 ${n} 200`} preserveAspectRatio="none" className="mm-svg" aria-hidden>
            {momentum.map((m, i) => {
              const h = (Math.abs(m.value) / max) * 96;
              return (
                <rect
                  key={i}
                  x={i + 0.12}
                  width={0.76}
                  y={m.value >= 0 ? 100 - h : 100}
                  height={h}
                  fill={m.value >= 0 ? homeColor : awayColor}
                  opacity={hoverBar == null || hoverBar === i ? 1 : 0.55}
                />
              );
            })}
            <line x1={0} x2={n} y1={100} y2={100} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
          {htLeft != null && (
            <div className="mm-ht" style={{ left: `${htLeft}%` }}>
              <span>Rust</span>
            </div>
          )}
          {markers
            .filter((m) => m.kind === "goal")
            .map((m) => (
              <div
                key={`l${m.key}`}
                className={m.home ? "mm-goal-line home" : "mm-goal-line away"}
                style={{ left: `${m.left}%`, background: m.home ? homeColor : awayColor }}
              />
            ))}
          {bar && hoverBar != null && !hovered && (
            <div className="mm-tip bar" style={{ left: `${xOf(hoverBar)}%` }}>
              <strong>{`Minuut ${Math.floor(bar.minute)}${bar.minute % 1 ? "+" : ""}`}</strong>
              <span>
                {bar.value === 0 ? "Evenwicht" : `${bar.value > 0 ? homeName : awayName} drukt (${Math.abs(bar.value)})`}
              </span>
            </div>
          )}
        </div>
        {lane(false)}
        <div className="mm-axis">
          {ticks.map(({ t, i }) => (
            <span key={t} style={{ left: `${xOf(i)}%` }}>
              {t}'
            </span>
          ))}
        </div>
        {hovered && (
          <div
            className={hovered.home ? "mm-tip ev home" : "mm-tip ev away"}
            style={{
              left: `${Math.min(Math.max(hovered.left, 9), 91)}%`,
              ...(hovered.home ? { top: laneH(true) - hovered.stack * 22 } : { bottom: 22 + laneH(false) - hovered.stack * 22 }),
            }}
          >
            <span className="mm-tip-min">{minuteLabel(hovered.ev)}</span>
            <EventText ev={hovered.ev} />
          </div>
        )}
      </div>
    </div>
  );
}
