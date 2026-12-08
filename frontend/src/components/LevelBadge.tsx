import { LOCALE } from "../i18n";

// Sterkte van de competitie van een speler volgens de Opta Power Rankings
// (gemiddeld Opta-cijfer van alle clubs, 0-100). Zie backend/app/strength.py.

export interface LevelInfo {
  level_rating?: number | null;
  level_rank?: number | null;
  level_factor?: number | null;
  level_league?: string | null;
}

export function levelTitle(l: LevelInfo): string {
  if (l.level_rating == null) return "Geen Opta-cijfer voor deze competitie";
  const factor = l.level_factor != null ? l.level_factor.toLocaleString(LOCALE, { maximumFractionDigits: 2 }) : "-";
  return (
    `Niveau ${l.level_rating.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}/100 volgens de Opta Power Rankings` +
    (l.level_league ? ` (${l.level_league})` : "") +
    (l.level_rank ? `, #${l.level_rank} wereldwijd` : "") +
    `. Weegfactor ${factor}: een prestatie hier telt zoveel keer t.o.v. een competitie van niveau 85.`
  );
}

/** Klein label met het niveau; donkerder goud = sterkere competitie. */
export default function LevelBadge({ level, showRank = false }: { level: LevelInfo; showRank?: boolean }) {
  const r = level.level_rating;
  if (r == null) return <span className="muted">-</span>;
  const tierClass = r >= 85 ? "lvl-top" : r >= 78 ? "lvl-high" : r >= 70 ? "lvl-mid" : "lvl-low";
  return (
    <span className={`level-badge ${tierClass}`} title={levelTitle(level)}>
      {Math.round(r)}
      {showRank && level.level_rank != null && <small>#{level.level_rank}</small>}
    </span>
  );
}

/** Goals + assists gewogen naar de sterkte van de competitie. */
export function weightedGA(goals?: number | null, assists?: number | null, factor?: number | null): number {
  return ((goals ?? 0) + (assists ?? 0)) * (factor ?? 0.36);
}
