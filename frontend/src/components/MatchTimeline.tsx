import type { MatchTimelineEvent } from "../api";
import { PlayerLink } from "./EntityLinks";
import { AssistIcon, SoccerBall } from "./MatchIcons";

/* Tijdlijn van een wedstrijd: thuisploeg links, uitploeg rechts, de minuut in
   het midden. Doelpunten (met assist en nieuwe stand), kaarten, wissels en rust. */

function minute(e: MatchTimelineEvent): string {
  return e.added ? `${e.minute}+${e.added}'` : `${e.minute}'`;
}

export function GoalIcon({ own = false }: { own?: boolean }) {
  return <SoccerBall size={17} own={own} />;
}

export function CardIcon({ card }: { card?: string | null }) {
  const red = card === "Red";
  const second = card === "YellowRed";
  return (
    <span className="tl-card-icon" aria-label={red ? "Rode kaart" : second ? "Tweede gele kaart" : "Gele kaart"}>
      {second && <i className="yellow" />}
      <i className={red || second ? "red" : "yellow"} />
    </span>
  );
}

export function SubIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 2 L5 11 M2.5 8.5 L5 11 L7.5 8.5" stroke="#dc2626" strokeWidth={1.6} fill="none" strokeLinecap="round" />
      <path d="M11 14 L11 5 M8.5 7.5 L11 5 L13.5 7.5" stroke="#16a34a" strokeWidth={1.6} fill="none" strokeLinecap="round" />
    </svg>
  );
}

function Body({ e }: { e: MatchTimelineEvent }) {
  if (e.type === "Goal") {
    return (
      <>
        <span className="tl-icon">
          <GoalIcon own={!!e.own_goal} />
        </span>
        <span className="tl-text">
          <strong>
            <PlayerLink playerId={e.player_id}>{e.player}</PlayerLink>
          </strong>
          {e.own_goal && <span className="muted"> (eigen doelpunt)</span>}
          {e.penalty && <span className="muted"> (strafschop)</span>}
          {e.assist && (
            <small className="tl-assist">
              <AssistIcon size={14} /> <PlayerLink playerId={e.assist_id}>{e.assist}</PlayerLink>
            </small>
          )}
        </span>
        {e.score && <span className="tl-score">{e.score.join(" - ")}</span>}
      </>
    );
  }
  if (e.type === "Card") {
    return (
      <>
        <span className="tl-icon">
          <CardIcon card={e.card} />
        </span>
        <span className="tl-text">
          <PlayerLink playerId={e.player_id}>{e.player}</PlayerLink>
        </span>
      </>
    );
  }
  return (
    <>
      <span className="tl-icon">
        <SubIcon />
      </span>
      <span className="tl-text">
        <span className="tl-in">
          <PlayerLink playerId={e.player_in_id}>{e.player_in}</PlayerLink>
        </span>
        <small className="tl-out">
          <PlayerLink playerId={e.player_out_id}>{e.player_out}</PlayerLink>
          {e.injury && " (geblesseerd)"}
        </small>
      </span>
    </>
  );
}

export default function MatchTimeline({ events }: { events: MatchTimelineEvent[] }) {
  if (!events.length) return <div className="muted">Geen wedstrijdverloop beschikbaar.</div>;
  return (
    // Nieuwste bovenaan: einde van de match eerst, aftrap onderaan.
    <ol className="match-timeline">
      {[...events].reverse().map((e, i) =>
        e.type === "Half" ? (
          <li key={i} className="tl-half">
            <span>
              {e.label === "HT" ? "Rust" : e.label === "FT" ? "Einde" : e.label}
              {e.score && e.score[0] != null ? ` · ${e.score[0]} - ${e.score[1]}` : ""}
            </span>
          </li>
        ) : (
          <li key={i} className={`tl-row ${e.is_home ? "home" : "away"} tl-${e.type.toLowerCase()}`}>
            <div className="tl-side home">{e.is_home && <Body e={e} />}</div>
            <span className="tl-minute">{minute(e)}</span>
            <div className="tl-side away">{!e.is_home && <Body e={e} />}</div>
          </li>
        ),
      )}
    </ol>
  );
}
