import type { FotmobMatchShot } from "../api";

const LINE = "var(--chart-line-soft)";

// FotMob's schotcoördinaten zijn in METER: x 0-105 in de aanvalsrichting
// (doel op x=105, strafschopstip op x=94), y 0-68 over de breedte. Beide
// ploegen op één volledig veld: de eerste ploeg (thuis) valt naar rechts aan,
// de tweede (uit) naar links - hun coördinaten worden daarvoor gespiegeld.
const L = 105;
const W = 68;
const MID_Y = W / 2;

function Pitch() {
  const end = (left: boolean) => {
    const x0 = left ? 0 : L;
    const dir = left ? 1 : -1;
    const arcHalf = Math.sqrt(9.15 ** 2 - 5.5 ** 2);
    const boxX = x0 + dir * 16.5;
    return (
      <g>
        <rect x={left ? 0 : L - 16.5} y={MID_Y - 20.16} width={16.5} height={40.32} fill="none" stroke={LINE} strokeWidth={0.35} />
        <rect x={left ? 0 : L - 5.5} y={MID_Y - 9.16} width={5.5} height={18.32} fill="none" stroke={LINE} strokeWidth={0.35} />
        <circle cx={x0 + dir * 11} cy={MID_Y} r={0.35} fill={LINE} />
        <path
          d={`M ${boxX} ${MID_Y - arcHalf} A 9.15 9.15 0 0 ${left ? 1 : 0} ${boxX} ${MID_Y + arcHalf}`}
          fill="none"
          stroke={LINE}
          strokeWidth={0.35}
        />
        <rect x={left ? -1.6 : L} y={MID_Y - 3.66} width={1.6} height={7.32} fill="var(--chart-line)" rx={0.3} />
      </g>
    );
  };
  return (
    <g>
      <rect x={0} y={0} width={L} height={W} rx={0.6} fill="var(--surface-sunken)" stroke={LINE} strokeWidth={0.4} />
      <line x1={L / 2} y1={0} x2={L / 2} y2={W} stroke={LINE} strokeWidth={0.35} />
      <circle cx={L / 2} cy={MID_Y} r={9.15} fill="none" stroke={LINE} strokeWidth={0.35} />
      <circle cx={L / 2} cy={MID_Y} r={0.35} fill={LINE} />
      {end(true)}
      {end(false)}
    </g>
  );
}

function summary(shots: FotmobMatchShot[]) {
  return {
    shots: shots.length,
    onTarget: shots.filter((s) => s.event_type === "Goal" || s.event_type === "AttemptSaved").length,
    goals: shots.filter((s) => s.event_type === "Goal").length,
    xg: shots.reduce((t, s) => t + (s.expected_goals ?? 0), 0),
  };
}

const EVENT_NL: Record<string, string> = { Goal: "Goal", AttemptSaved: "Gered", Miss: "Naast", Post: "Paal" };

export default function TeamShotMap({
  groups,
}: {
  groups: { shots: FotmobMatchShot[]; color: string; label: string }[];
}) {
  const hasShots = groups.some((g) => g.shots.length > 0);
  if (!hasShots) {
    return <div className="empty-state">Geen shotmap beschikbaar voor deze wedstrijd.</div>;
  }

  return (
    <div className="team-shotmap">
      <div className="team-shotmap-legend">
        {groups.map((g, gi) => (
          <span key={g.label} className={gi === 0 ? "home" : "away"}>
            <span className="dot" style={{ background: g.color }} />
            {g.label} {gi === 0 ? "→" : "←"}
          </span>
        ))}
      </div>
      <svg viewBox={`-3 -2 ${L + 6} ${W + 4}`} width="100%" style={{ display: "block" }}>
        <Pitch />
        {groups.map((g, gi) =>
          // doelpunten laatst tekenen zodat ze bovenop liggen
          [...g.shots]
            .sort((a, b) => Number(a.event_type === "Goal") - Number(b.event_type === "Goal"))
            .map((s, i) => {
              if (s.x == null || s.y == null) return null;
              // thuis (gi 0) valt naar rechts aan, uit naar links: spiegelen
              const cx = gi === 0 ? s.x : L - s.x;
              const cy = gi === 0 ? W - s.y : s.y;
              const isGoal = s.event_type === "Goal";
              const r = 0.9 + Math.sqrt(Math.max(s.expected_goals ?? 0, 0)) * 3.2;
              return (
                <circle
                  key={`${g.label}-${i}`}
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill={g.color}
                  fillOpacity={isGoal ? 1 : 0.45}
                  stroke={isGoal ? "#fff" : g.color}
                  strokeWidth={isGoal ? 0.5 : 0.2}
                >
                  <title>
                    {`${s.player_name} · ${s.minute}' · ${EVENT_NL[s.event_type] ?? s.event_type} · xG ${(s.expected_goals ?? 0).toFixed(2)}`}
                  </title>
                </circle>
              );
            }),
        )}
      </svg>
      <div className="team-shotmap-summary">
        {groups.map((g, gi) => {
          const s = summary(g.shots);
          return (
            <div key={g.label} className={gi === 0 ? "home" : "away"}>
              <strong style={{ color: g.color }}>{g.label}</strong>
              <span>
                {s.shots} schoten · {s.onTarget} op doel · {s.goals} goals · xG {s.xg.toFixed(2)}
              </span>
            </div>
          );
        })}
      </div>
      <p className="muted" style={{ textAlign: "center", margin: "4px 0 0", fontSize: "0.76rem" }}>
        Grootte = xG van het schot · volle bol met witte rand = goal
      </p>
    </div>
  );
}
