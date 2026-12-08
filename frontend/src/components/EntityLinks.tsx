import { useEffect, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getLinks, type LinkIndex } from "../api";

// Alle links naar clubs, competities, spelers en wedstrijden lopen via dit
// bestand. Bestaat er geen pagina, dan blijft het gewone tekst: zo komt een
// link nooit op een foutpagina uit (zie backend/app/links.py).

interface Targets {
  clubs: Set<number>;
  competitions: Set<string>;
  index: LinkIndex;
}

let targets: Targets | null = null;
let loading = false;
const listeners = new Set<() => void>();

function loadTargets() {
  if (targets || loading) return;
  loading = true;
  getLinks()
    .then((index) => {
      targets = { index, clubs: new Set(index.clubs), competitions: new Set(index.competitions) };
      listeners.forEach((notify) => notify());
    })
    .catch(() => {})
    .finally(() => (loading = false));
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

type Id = number | null | undefined;
type Text = string | null | undefined;

// Transfermarkt-logo's bevatten de club-id (.../wappen/tiny/157.png).
function clubIdFromCrest(url: Text): number | null {
  const m = /\/wappen\/[^/]+\/(\d+)(?:_\d+)?\.png/.exec(url ?? "");
  return m ? Number(m[1]) : null;
}

export interface ClubTarget {
  clubId?: Id;
  /** Terugval als de club-id ontbreekt: de id uit het Transfermarkt-logo. */
  crestUrl?: Text;
  /** FotMob-ploeg: de bijbehorende club, anders een FotMob-pagina van de ploeg. */
  teamId?: Id;
}

export interface CompetitionTarget {
  competitionId?: Text;
  leagueKey?: Text;
  /** Bij een FotMob-competitie met meerdere reeksen: de reeks van deze ploeg. */
  teamId?: Id;
}

export function useLinkPaths() {
  const t = useSyncExternalStore(subscribe, () => targets);
  useEffect(loadTargets, []);
  return {
    club({ clubId, crestUrl, teamId }: ClubTarget): string | null {
      if (!t) return null;
      for (const id of [clubId, clubIdFromCrest(crestUrl)]) {
        if (id == null) continue;
        if (t.clubs.has(Number(id))) return `/clubs/${id}`;
        const alias = t.index.aliases[String(id)];
        if (alias) return `/clubs/${alias}`;
      }
      if (!teamId || t.index.placeholders.includes(Number(teamId))) return null;
      return `/clubs/${t.index.teams[String(teamId)] ?? t.index.fotmob_offset + Number(teamId)}`;
    },
    competition({ competitionId, leagueKey, teamId }: CompetitionTarget): string | null {
      if (!t) return null;
      let id: string | undefined;
      if (competitionId) id = t.competitions.has(competitionId) ? competitionId : t.index.cups[competitionId];
      if (!id && leagueKey) id = t.index.split[leagueKey]?.[String(teamId)] ?? t.index.leagues[leagueKey];
      return id ? `/competities/${encodeURIComponent(id)}` : null;
    },
  };
}

export const matchPath = (leagueKey: string, matchId: number) =>
  `/wedstrijden/${encodeURIComponent(leagueKey)}/${matchId}`;

interface Common {
  children: ReactNode;
  className?: string;
  title?: string;
}

function MaybeLink({ to, children, className, title }: Common & { to: string | null }) {
  if (!to) return className || title ? <span className={className} title={title}>{children}</span> : <>{children}</>;
  return (
    <Link to={to} className={`entity-link${className ? ` ${className}` : ""}`} title={title}>
      {children}
    </Link>
  );
}

export function ClubLink({ clubId, crestUrl, teamId, ...rest }: Common & ClubTarget) {
  return <MaybeLink to={useLinkPaths().club({ clubId, crestUrl, teamId })} {...rest} />;
}

export function CompetitionLink({ competitionId, leagueKey, teamId, ...rest }: Common & CompetitionTarget) {
  return <MaybeLink to={useLinkPaths().competition({ competitionId, leagueKey, teamId })} {...rest} />;
}

export function PlayerLink({ playerId, ...rest }: Common & { playerId: Id }) {
  return <MaybeLink to={playerId != null ? `/spelers/${playerId}` : null} {...rest} />;
}

/** Nationaliteit: alle spelers met die nationaliteit. */
export function NationalityLink({ country, children, ...rest }: Omit<Common, "children"> & { country: Text; children?: ReactNode }) {
  if (!country) return null;
  return (
    <MaybeLink
      to={`/spelers?nationaliteit=${encodeURIComponent(country)}`}
      title={`Alle spelers met nationaliteit ${country}`}
      {...rest}
    >
      {children ?? country}
    </MaybeLink>
  );
}

/** Wedstrijd: onze eigen pagina, anders het verslag op Transfermarkt (nieuw tabblad). */
export function MatchLink({
  leagueKey,
  matchId,
  externalUrl,
  title,
  ...rest
}: Common & { leagueKey?: Text; matchId?: Id; externalUrl?: Text }) {
  if (leagueKey && matchId != null) {
    return <MaybeLink to={matchPath(leagueKey, matchId)} title={title ?? "Bekijk de wedstrijd"} {...rest} />;
  }
  if (externalUrl && /^https:\/\//.test(externalUrl)) {
    return (
      <a
        href={externalUrl}
        target="_blank"
        rel="noreferrer"
        className={`entity-link${rest.className ? ` ${rest.className}` : ""}`}
        title="Wedstrijdverslag op Transfermarkt (nieuw tabblad)"
      >
        {rest.children}
      </a>
    );
  }
  return <MaybeLink to={null} title={title} {...rest} />;
}

/** Hele rij klikbaar; een klik op een link of knop in de rij gaat gewoon voor. */
export function useRowLink() {
  const navigate = useNavigate();
  return (to: string) => ({
    onClick: (e: MouseEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("a, button")) return;
      if (window.getSelection()?.toString()) return; // tekst selecteren is geen klik
      if (e.ctrlKey || e.metaKey) window.open(to, "_blank");
      else navigate(to);
    },
  });
}
