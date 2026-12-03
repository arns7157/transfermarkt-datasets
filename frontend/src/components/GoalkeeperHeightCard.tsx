import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// Keeper in verhouding tot een echt doel (7.32 x 2.44m), met een
// geanimeerde stickfiguur die een vaste houdingscyclus doorloopt
// (basishouding -> reiken -> duiken rechts -> duiken links) op de
// werkelijke lengte van de speler - toont meteen hoeveel van het doel hij
// kan dekken, niet enkel een statisch plaatje.
const GOAL_H_M = 2.44;
const GOAL_W_M = 7.32;
const S = 118; // px per meter
const TOP_MARGIN = 14;
const SIDE_MARGIN = 14;
const POST_W = 10;
const GOAL_PX_H = GOAL_H_M * S;
const GOAL_PX_W = GOAL_W_M * S;
const GROUND_Y = TOP_MARGIN + GOAL_PX_H;
const CANVAS_W = SIDE_MARGIN * 2 + GOAL_PX_W;
const CANVAS_H = GROUND_Y + 36;
const CX = CANVAS_W / 2;
const LEFT_POST_X = SIDE_MARGIN;
const RIGHT_POST_X = CANVAS_W - SIDE_MARGIN;

type Pose = { x: number; y: number; rot: number; arm: number; leg: number };

function poses(H: number): Record<"stand" | "up" | "dr" | "dl", Pose> {
  const st = 0.53 * H * Math.cos((8 * Math.PI) / 180);
  return {
    stand: { x: 0, y: st, rot: 0, arm: 25, leg: 8 },
    up: { x: 0, y: st + 0.05, rot: 0, arm: 178, leg: 6 },
    dr: { x: 2.0, y: 1.25, rot: 62, arm: 172, leg: 12 },
    dl: { x: -2.0, y: 0.45, rot: -88, arm: 175, leg: 10 },
  };
}

const SEQ: [keyof ReturnType<typeof poses>, number, string][] = [
  ["stand", 0, "Basishouding"],
  ["stand", 1.0, "Basishouding"],
  ["up", 1.6, "Reikhoogte"],
  ["up", 2.8, "Reikhoogte"],
  ["stand", 3.4, "Basishouding"],
  ["dr", 4.1, "Duik hoog rechts"],
  ["dr", 5.2, "Duik hoog rechts"],
  ["stand", 6.0, "Basishouding"],
  ["dl", 6.7, "Duik laag links"],
  ["dl", 7.8, "Duik laag links"],
  ["stand", 8.6, "Basishouding"],
  ["stand", 9.2, "Basishouding"],
];
const CYCLE = 9.2;
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

function currentPose(t: number, H: number): Pose & { label: string; hold: string | null } {
  const P = poses(H);
  for (let i = 0; i < SEQ.length - 1; i++) {
    const [a, ta, la] = SEQ[i];
    const [b, tb, lb] = SEQ[i + 1];
    if (t >= ta && t <= tb) {
      const k = ease((tb - ta) > 0 ? (t - ta) / (tb - ta) : 0);
      const A = P[a];
      const B = P[b];
      const o = {
        x: A.x + (B.x - A.x) * k,
        y: A.y + (B.y - A.y) * k,
        rot: A.rot + (B.rot - A.rot) * k,
        arm: A.arm + (B.arm - A.arm) * k,
        leg: A.leg + (B.leg - A.leg) * k,
      };
      return { ...o, label: k < 0.5 ? la : lb, hold: a === b ? a : null };
    }
  }
  return { ...P.stand, label: "Basishouding", hold: "stand" };
}

export default function GoalkeeperHeightCard({ heightCm }: { heightCm: number | null | undefined }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const torsoRef = useRef<SVGLineElement>(null);
  const arm1Ref = useRef<SVGLineElement>(null);
  const arm2Ref = useRef<SVGLineElement>(null);
  const leg1Ref = useRef<SVGLineElement>(null);
  const leg2Ref = useRef<SVGLineElement>(null);
  const headRef = useRef<SVGCircleElement>(null);
  const tRef = useRef(0);
  const lastRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);

  const [playing, setPlaying] = useState(
    () => typeof window === "undefined" || !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const H = (heightCm ?? 0) / 100;

  useEffect(() => {
    if (!heightCm) return;

    function setLine(ref: React.RefObject<SVGLineElement | null>, p1: [number, number], p2: [number, number]) {
      const el = ref.current;
      if (!el) return;
      el.setAttribute("x1", String(p1[0]));
      el.setAttribute("y1", String(p1[1]));
      el.setAttribute("x2", String(p2[0]));
      el.setAttribute("y2", String(p2[1]));
    }

    function draw(p: ReturnType<typeof currentPose>) {
      const L = H * S;
      const hx = CX + p.x * S;
      const hy = GROUND_Y - p.y * S;
      const r = (p.rot * Math.PI) / 180;
      const tf = (x: number, y: number): [number, number] => [
        hx + x * Math.cos(r) - y * Math.sin(r),
        hy + x * Math.sin(r) + y * Math.cos(r),
      ];
      const sh: [number, number] = [0, -0.29 * L];
      const a = (p.arm * Math.PI) / 180;
      const lg = (p.leg * Math.PI) / 180;
      const h1: [number, number] = [0.44 * L * Math.sin(a) * 0.25, -0.29 * L + 0.44 * L * Math.cos(a)];
      const h2: [number, number] = [-0.44 * L * Math.sin(a) * 0.25, -0.29 * L + 0.44 * L * Math.cos(a)];
      const ha1: [number, number] = [0.44 * L * Math.sin(a), -0.29 * L + 0.44 * L * Math.cos(a)];
      const ha2: [number, number] = [-ha1[0], ha1[1]];
      const useA = p.arm > 120 ? [h1, h2] : [ha1, ha2];
      const f1: [number, number] = [0.53 * L * Math.sin(lg), 0.53 * L * Math.cos(lg)];
      const f2: [number, number] = [-f1[0], f1[1]];

      const H0 = tf(0, 0);
      const Sp = tf(...sh);
      const A1 = tf(...useA[0]);
      const A2 = tf(...useA[1]);
      const F1 = tf(...f1);
      const F2 = tf(...f2);
      const HD = tf(0, -0.4 * L);

      setLine(torsoRef, H0, Sp);
      setLine(arm1Ref, Sp, A1);
      setLine(arm2Ref, Sp, A2);
      setLine(leg1Ref, H0, F1);
      setLine(leg2Ref, H0, F2);
      headRef.current?.setAttribute("cx", String(HD[0]));
      headRef.current?.setAttribute("cy", String(HD[1]));
      headRef.current?.setAttribute("r", String(0.065 * L));
    }

    function loop(ts: number) {
      if (lastRef.current === null) lastRef.current = ts;
      if (playingRef.current) {
        tRef.current += (ts - lastRef.current) / 1000;
        if (tRef.current > CYCLE) {
          tRef.current = 0;
        }
      }
      lastRef.current = ts;
      draw(currentPose(tRef.current, H));
      rafRef.current = requestAnimationFrame(loop);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [heightCm, H]);

  if (!heightCm) return null;

  const netLines = [];
  for (let x = LEFT_POST_X; x <= RIGHT_POST_X; x += GOAL_PX_W / 26) {
    netLines.push(<line key={`v${x}`} x1={x} y1={TOP_MARGIN} x2={x} y2={GROUND_Y} stroke="var(--border-strong)" strokeWidth={0.5} />);
  }
  for (let y = TOP_MARGIN; y <= GROUND_Y; y += GOAL_PX_H / 9) {
    netLines.push(<line key={`h${y}`} x1={LEFT_POST_X} y1={y} x2={RIGHT_POST_X} y2={y} stroke="var(--border-strong)" strokeWidth={0.5} />);
  }

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", flex: 1, width: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, flexShrink: 0 }}>
        <h3>Keeper in het doel</h3>
        <button
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pauzeer animatie" : "Speel animatie af"}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 8,
            border: "1px solid var(--border)",
            background: "var(--surface-raised)",
            color: "var(--text-muted)",
            cursor: "pointer",
          }}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
      </div>

      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 0 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
          style={{ display: "block", maxHeight: "100%" }}
        >
          {netLines}
          <rect x={LEFT_POST_X} y={TOP_MARGIN} width={POST_W} height={GOAL_PX_H} fill="var(--text)" />
          <rect x={RIGHT_POST_X - POST_W} y={TOP_MARGIN} width={POST_W} height={GOAL_PX_H} fill="var(--text)" />
          <rect x={LEFT_POST_X} y={TOP_MARGIN} width={GOAL_PX_W} height={POST_W} fill="var(--text)" />
          <line x1={0} y1={GROUND_Y} x2={CANVAS_W} y2={GROUND_Y} stroke="var(--accent)" strokeWidth={2} />

          <g stroke="var(--accent)" strokeWidth={9} strokeLinecap="round" fill="none">
            <line ref={torsoRef} />
            <line ref={arm1Ref} />
            <line ref={arm2Ref} />
            <line ref={leg1Ref} />
            <line ref={leg2Ref} />
            <circle ref={headRef} fill="var(--accent)" stroke="none" />
          </g>
        </svg>
      </div>
    </div>
  );
}
