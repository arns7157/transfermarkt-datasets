import { CalendarDays, Download, Goal, MapPin, Search, Shield, Timer, Trophy, Users } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePageState } from "../pageMemory";
import { Link, useParams } from "react-router-dom";
import {
  getRbfaMatch,
  getRbfaPlayer,
  getRbfaReeks,
  getRbfaReeksen,
  getRbfaTeam,
  getRbfaTeams,
  searchRbfa,
  searchRbfaPlayers,
  type RbfaEvent,
  type RbfaLineupPlayer,
  type RbfaMatch,
  type RbfaMatchDetail,
  type RbfaPlayerSeason,
  type RbfaCareerRow,
  type RbfaReeks,
  type RbfaStanding,
  type RbfaTeamCard,
  type RbfaTeamRow,
  type RbfaPlayerFilters,
  type RbfaPlayerRow,
  type RbfaCardRisk,
  type RbfaSuspension,
  type RbfaSuspensions,
  type RbfaPreviewTeam,
  type RbfaRecord,
  type RbfaMatchTrainer,
  type RbfaStaffMember,
  type RbfaTrainerRow,
  type RbfaTrainerNow,
  type RbfaTrainerStatus,
  type RbfaTrainerMatch,
  type RbfaTrainerStint,
  getRbfaTrainers,
  getRbfaReeksTrainers,
  type RbfaReeksTrainer,
  type RbfaPlayerMatch,
  getRbfaTrainer,
} from "../api";
import { downloadXlsx } from "../xlsx";
import BackLink from "../components/BackLink";
import { SoccerBall } from "../components/MatchIcons";
import FormDots from "../components/FormDots";
import { CardIcon, GoalIcon, SubIcon } from "../components/MatchTimeline";
import { sortParam, useSortState, useSortable, type SortKeys } from "../components/SortHeader";
import { LOCALE } from "../i18n";

/* Belgisch amateurvoetbal uit de RBFA-export (scripts/rbfa_to_duckdb.py):
   overzicht van de reeksen, klassement, wedstrijden, ploegen, wedstrijdverslag
   (tijdlijn + opstellingen) en spelers. Spelers hebben geen RBFA-id: hun
   pagina hangt aan ploeg + naam. */

export const amateurPaths = {
  home: "/amateur",
  teams: "/amateur/ploegen",
  players: "/amateur/spelers",
  reeks: (id: string) => `/amateur/reeksen/${encodeURIComponent(id)}`,
  team: (id: number) => `/amateur/ploegen/${id}`,
  match: (id: number) => `/amateur/wedstrijden/${id}`,
  player: (key: string) => `/amateur/spelers/${encodeURIComponent(key)}`,
  trainers: "/amateur/trainers",
  trainer: (key: string) => `/amateur/trainers/${encodeURIComponent(key)}`,
};

const DAY = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const TIME = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });
const MONTH = new Intl.DateTimeFormat(LOCALE, { month: "short" });

export const REGIO_NL: Record<string, string> = { ACFF: "ACFF (Wallonië-Brussel)" };

const PROV_NL: Record<string, string> = {
  Antw: "Antwerpen",
  Limb: "Limburg",
  Ovl: "Oost-Vlaanderen",
  Wvl: "West-Vlaanderen",
  "Vl Brab": "Vlaams-Brabant",
};

/** "2 Provinciaal Antw A" -> "2e Provinciale Antwerpen A", "2de Afdeling Voetb Vl A" -> "2e Afdeling VV A". */
export function reeksLabel(r: { reeks: string; regio?: string | null }): string {
  const name = r.reeks.trim();
  const prov = /^(\d)\s*(?:Provinciaal|Prov\.|PROV\.)\s*(?:([A-H])\s+)?(.+?)(?:\s+([A-H]))?$/i.exec(name);
  if (prov) {
    const [, n, letterBefore, region, letterAfter] = prov;
    const letter = letterBefore ?? letterAfter;
    return `${n}e Provinciale ${PROV_NL[region] ?? region}${letter ? ` ${letter.toUpperCase()}` : ""}`;
  }
  return name
    .replace(/^(\d)(?:de|e)? Afdeling Voetb Vl/, "$1e Afdeling VV")
    .replace(/ Voetb Vl/, " VV");
}

export const REGIONS_ORDER = ["Voetbal Vlaanderen", "ACFF", "Waals-Brabant/Brussel", "Henegouwen", "Luik", "Luxemburg", "Namen"];

export function Crest({ src, size = 22 }: { src?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  return src && !failed ? (
    <img
      className="amateur-crest"
      src={src}
      alt=""
      loading="lazy"
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="amateur-crest" style={{ width: size, height: size }} />
  );
}

function TeamLink({ id, name, logo, size }: { id: number; name: string; logo?: string | null; size?: number }) {
  return (
    <Link to={amateurPaths.team(id)} className="amateur-team-link">
      <Crest src={logo} size={size} />
      <span>{name}</span>
    </Link>
  );
}

/* ---------- Schorsingen ---------- */

const REDEN: Record<RbfaSuspension["reden"], string> = {
  geel: "gele kaarten",
  "tweede geel": "tweede gele kaart",
  rood: "rode kaart",
};

function ReasonIcon({ s }: { s: RbfaSuspension }) {
  if (s.reden === "rood") return <CardIcon card="Red" />;
  if (s.reden === "tweede geel") return <CardIcon card="YellowRed" />;
  return (
    <span className="susp-yellows" title={`${s.gele_kaarten} gele kaarten`}>
      <CardIcon card="Yellow" />
      <b>{s.gele_kaarten}</b>
    </span>
  );
}

function nextLabel(s: { volgende_aftrap: string | null; tegen: string | null }): string {
  if (!s.volgende_aftrap) return "geen volgende wedstrijd gepland";
  return `${DAY.format(new Date(s.volgende_aftrap))}${s.tegen ? ` tegen ${s.tegen}` : ""}`;
}

/** Spelers op 1 gele kaart van een schorsing, gegroepeerd per ploeg. */
function riskGroups(rand: RbfaCardRisk[]) {
  const byTeam = new Map<number, RbfaCardRisk[]>();
  for (const r of rand) byTeam.set(r.team_id, [...(byTeam.get(r.team_id) ?? []), r]);
  return [...byTeam.values()]
    .map((rows) => ({
      ...rows[0],
      rows: [...rows].sort((x, y) => y.gele_kaarten - x.gele_kaarten || x.speler.localeCompare(y.speler)),
    }))
    .sort((x, y) => x.ploeg.localeCompare(y.ploeg));
}

/** Wie is (verwacht) geschorst voor de volgende wedstrijd, en wie staat op 1 gele kaart. */
function SuspensionsPanel({ data, showTeam = true }: { data: RbfaSuspensions; showTeam?: boolean }) {
  const { geschorst, op_de_rand: rand, drempel } = data;
  return (
    <div className="susp-wrap">
      <div className="card">
        <h3 className="card-title">{`Geschorst voor de volgende wedstrijd (${geschorst.length})`}</h3>
        {geschorst.length === 0 ? (
          <div className="muted">Niemand: geen schorsingen na de laatste speeldag.</div>
        ) : (
          <table className="data compact susp-table">
            <thead>
              <tr>
                <th>Speler</th>
                {showTeam && <th>Ploeg</th>}
                <th>Reden</th>
                <th>Volgende wedstrijd</th>
              </tr>
            </thead>
            <tbody>
              {geschorst.map((s) => (
                <tr key={`${s.team_id}-${s.speler_key ?? s.speler}`}>
                  <td>
                    {s.speler_key ? (
                      <Link to={amateurPaths.player(s.speler_key)}>
                        <strong>{s.speler}</strong>
                      </Link>
                    ) : (
                      <strong>{s.speler}</strong>
                    )}
                  </td>
                  {showTeam && (
                    <td>
                      <TeamLink id={s.team_id} name={s.ploeg} logo={s.logo_url} size={18} />
                    </td>
                  )}
                  <td>
                    <span className="susp-reason">
                      <ReasonIcon s={s} />
                      <span>
                        {s.reden === "geel" ? `${s.gele_kaarten}e gele kaart` : REDEN[s.reden]}
                        {s.kaart_aftrap && (
                          <span className="muted">
                            {" · "}
                            <Link to={amateurPaths.match(s.kaart_match_id)}>{DAY.format(new Date(s.kaart_aftrap))}</Link>
                          </span>
                        )}
                      </span>
                    </span>
                  </td>
                  <td>
                    {s.volgende_match_id ? (
                      <Link to={amateurPaths.match(s.volgende_match_id)}>{nextLabel(s)}</Link>
                    ) : (
                      <span className="muted">{nextLabel(s)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="card">
        <h3 className="card-title">{`Op 1 gele kaart van een schorsing (${rand.length})`}</h3>
        {rand.length === 0 ? (
          <div className="muted">Niemand.</div>
        ) : (
          <div className="susp-groups">
            {riskGroups(rand).map((g) => (
              <div key={g.team_id} className="susp-group">
                {showTeam && (
                  <div className="susp-group-head">
                    <TeamLink id={g.team_id} name={g.ploeg} logo={g.logo_url} size={20} />
                    <span className="susp-group-count">{g.rows.length}</span>
                  </div>
                )}
                <div className="susp-group-next muted">
                  {g.volgende_match_id ? (
                    <Link to={amateurPaths.match(g.volgende_match_id)}>{`Volgende: ${nextLabel(g)}`}</Link>
                  ) : (
                    nextLabel(g)
                  )}
                </div>
                <ul className="susp-group-list">
                  {g.rows.map((r) => (
                    <li key={r.speler_key ?? r.speler}>
                      {r.speler_key ? <Link to={amateurPaths.player(r.speler_key)}>{r.speler}</Link> : <span>{r.speler}</span>}
                      <span className="susp-yellows" title={`${r.gele_kaarten} gele kaarten`}>
                        <CardIcon card="Yellow" />
                        <b>{r.gele_kaarten}</b>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="muted susp-note">
        {`Verwacht op basis van de kaarten op de wedstrijdbladen, volgens het bondsreglement (B11.180-184): elke ${drempel}e gele kaart, een tweede gele kaart in dezelfde wedstrijd of een rode kaart in de laatste wedstrijd geeft een schorsing voor de volgende wedstrijd. Gele kaarten in een wedstrijd met een uitsluiting tellen niet mee, gele kaarten bij eerste elftallen van dezelfde club worden samengeteld, en ook trainers en afgevaardigden kunnen geschorst worden. Bij een rode kaart beslist het comité over de duur; bekerkaarten zitten niet in deze telling en de officiële beslissing van de bond kan afwijken.`}
      </p>
    </div>
  );
}

function Loading() {
  return (
    <div className="page-wide">
      <div className="skeleton" style={{ height: 140, borderRadius: 14, marginBottom: 20 }} />
      <div className="skeleton" style={{ height: 360, borderRadius: 14 }} />
    </div>
  );
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

const played = (m: RbfaMatch) => m.goals_thuis != null && m.goals_uit != null;

function statusLabel(m: RbfaMatch): string | null {
  if (m.status === "gespeeld" || m.status === "gepland") return null;
  return m.status.charAt(0).toUpperCase() + m.status.slice(1);
}

/** Uitslag vanuit het standpunt van 1 ploeg. */
function resultFor(m: RbfaMatch, teamId: number): "W" | "D" | "L" | null {
  if (!played(m)) return null;
  const own = m.thuis_team_id === teamId ? m.goals_thuis! : m.goals_uit!;
  const opp = m.thuis_team_id === teamId ? m.goals_uit! : m.goals_thuis!;
  return own > opp ? "W" : own < opp ? "L" : "D";
}

/* ---------- Wedstrijdlijst (zelfde opmaak als de Uitslagen-pagina) ---------- */

function MatchRow({ m }: { m: RbfaMatch }) {
  const d = m.aftrap ? new Date(m.aftrap) : null;
  const done = played(m);
  const hw = done && m.goals_thuis! > m.goals_uit!;
  const aw = done && m.goals_uit! > m.goals_thuis!;
  const status = statusLabel(m);
  return (
    <li>
      <Link className="result-row" to={amateurPaths.match(m.match_id)} title="Bekijk de wedstrijd">
        <span className="result-date muted">
          {d ? (
            <>
              {DAY.format(d)}
              <small>{TIME.format(d)}</small>
            </>
          ) : (
            "-"
          )}
        </span>
        <span className={hw ? "result-side won" : "result-side"}>
          <span className="result-team right">
            <span className="result-team-name">{m.thuisploeg}</span>
            <Crest src={m.thuis_logo} />
          </span>
        </span>
        <span className={done ? "result-score" : "result-score upcoming"} title={status ?? undefined}>
          {done ? `${m.goals_thuis}-${m.goals_uit}` : status ? status.slice(0, 4) + "." : d ? TIME.format(d) : "-"}
        </span>
        <span className={aw ? "result-side won" : "result-side"}>
          <span className="result-team left">
            <Crest src={m.uit_logo} />
            <span className="result-team-name">{m.uitploeg}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function MatchList({ matches }: { matches: RbfaMatch[] }) {
  return (
    <ul className="result-list">
      {matches.map((m) => (
        <MatchRow key={m.match_id} m={m} />
      ))}
    </ul>
  );
}

/** Wedstrijden per weekend (de export heeft geen speeldagnummer). */
function groupByWeekend(matches: RbfaMatch[]): { label: string; matches: RbfaMatch[] }[] {
  const groups = new Map<string, RbfaMatch[]>();
  for (const m of matches) {
    let key = "Datum onbekend";
    if (m.aftrap) {
      const d = new Date(m.aftrap);
      // Maandag van die week als sleutel: vrijdag-zondag horen samen.
      const monday = new Date(d);
      monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      key = monday.toISOString().slice(0, 10);
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return [...groups.entries()].map(([key, ms]) => {
    if (key === "Datum onbekend") return { label: key, matches: ms };
    const first = new Date(ms[0].aftrap!);
    const last = new Date(ms[ms.length - 1].aftrap!);
    const fmt = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long" });
    const label = fmt.format(first) === fmt.format(last) ? fmt.format(first) : `${fmt.format(first)} - ${fmt.format(last)}`;
    return { label: `Weekend van ${label}`, matches: ms };
  });
}

/* ---------- Overzicht ---------- */

function AmateurSearch() {
  const [q, setQ] = usePageState("amateur-search", "");
  const [res, setRes] = useState<Awaited<ReturnType<typeof searchRbfa>> | null>(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) {
      setRes(null);
      return;
    }
    const h = setTimeout(() => searchRbfa(t).then(setRes).catch(() => setRes(null)), 200);
    return () => clearTimeout(h);
  }, [q]);
  return (
    <div className="amateur-search">
      <label className="filter-search">
        <Search size={16} />
        <input type="search" placeholder="Zoek een speler of ploeg..." value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {res && (
        <div className="card amateur-search-results">
          {res.ploegen.length === 0 && res.spelers.length === 0 && <div className="muted">Niets gevonden.</div>}
          {res.ploegen.map((p) => (
            <Link key={`t${p.team_id}`} to={amateurPaths.team(p.team_id)} className="amateur-search-row">
              <Crest src={p.logo_url} />
              <strong>{p.naam}</strong>
              <span className="muted">{reeksLabel(p)}</span>
            </Link>
          ))}
          {res.spelers.map((s) => (
            <Link key={s.speler_key} to={amateurPaths.player(s.speler_key)} className="amateur-search-row">
              <Crest src={s.logo_url} />
              <strong>{s.speler}</strong>
              <span className="muted">
                {s.ploeg} · {s.gespeeld} wedstr. · {s.doelpunten} goals
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function ReeksCard({ r }: { r: RbfaReeks }) {
  return (
    <div className="card card-hover amateur-reeks-card">
      <Link to={amateurPaths.reeks(r.reeks_id)} className="amateur-reeks-main">
      <div className="amateur-reeks-head">
        <strong>{reeksLabel(r)}</strong>
        <span className="amateur-level">{r.niveau}</span>
      </div>
      <div className="muted" style={{ fontSize: "0.82rem" }}>
        {REGIO_NL[r.regio] ?? r.regio} · {r.ploegen} ploegen
        {r.heeft_wedstrijden ? ` · ${r.gespeeld}/${r.wedstrijden} wedstrijden gespeeld` : " · nog geen wedstrijdgegevens"}
      </div>
      {r.leider && (
        <div className="amateur-reeks-leader">
          <Trophy size={14} />
          <Crest src={r.leider_logo} size={20} />
          <span>{r.leider}</span>
        </div>
      )}
      </Link>
      {(r.ploegen_lijst ?? []).length > 0 && (
        <div className="amateur-crest-strip">
          {r.ploegen_lijst!.map((t) => (
            <Link key={t.team_id} to={amateurPaths.team(t.team_id)} title={t.naam}>
              <Crest src={t.logo_url} size={24} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function AmateurHome() {
  const { data, error } = useLoad(getRbfaReeksen, []);
  const [regio, setRegio] = usePageState("amateur-home-regio", "");
  const regios = useMemo(
    () =>
      [...new Set((data?.reeksen ?? []).map((r) => r.regio))].sort(
        (a, b) => (REGIONS_ORDER.indexOf(a) + 1 || 99) - (REGIONS_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b),
      ),
    [data],
  );
  const byLevel = useMemo(() => {
    const m = new Map<string, RbfaReeks[]>();
    for (const r of data?.reeksen ?? []) {
      if (regio && r.regio !== regio) continue;
      if (!m.has(r.niveau)) m.set(r.niveau, []);
      m.get(r.niveau)!.push(r);
    }
    return [...m.entries()];
  }, [data, regio]);

  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const last = data.laatste_wedstrijd ? new Date(data.laatste_wedstrijd) : null;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="reeksen" />
      </div>
      <p className="subtitle">
        {data.reeksen.length} nationale en provinciale reeksen uit de RBFA-gegevens: ploegen en clubs, en waar beschikbaar
        klassement, uitslagen, opstellingen en spelerscijfers
        {last && ` · bijgewerkt tot ${DAY_LONG.format(last)}`}.
      </p>
      <div className="filter-toolbar amateur-home-toolbar">
        <AmateurSearch />
        <select className="result-country" value={regio} onChange={(e) => setRegio(e.target.value)} aria-label="Regio">
          <option value="">Alle regio's</option>
          {regios.map((r) => (
            <option key={r} value={r}>
              {REGIO_NL[r] ?? r}
            </option>
          ))}
        </select>
      </div>

      <p className="amateur-results-hint">
        Uitslagen per speelweek van elke reeks staan bij{" "}
        <Link to="/">Uitslagen</Link> (onderaan: Belgisch amateurvoetbal), of via de knop op elke reekspagina.
      </p>

      {byLevel.map(([niveau, reeksen]) => (
        <section key={niveau} style={{ marginBottom: 24 }}>
          <h2 className="amateur-level-title">{niveau}</h2>
          <div className="amateur-reeks-grid">
            {reeksen.map((r) => (
              <ReeksCard key={r.reeks_id} r={r} />
            ))}
          </div>
        </section>
      ))}

    </div>
  );
}

/* ---------- Reeks ---------- */

function StandingsTable({ rows, highlight }: { rows: RbfaStanding[]; highlight?: number }) {
  return (
    <div className="table-wrap">
      <table className="data compact amateur-standings">
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Ploeg</th>
            <th className="num" title="Gespeeld">GS</th>
            <th className="num" title="Gewonnen">W</th>
            <th className="num" title="Gelijk">G</th>
            <th className="num" title="Verloren">V</th>
            <th className="num" title="Doelpunten voor - tegen">Doelp.</th>
            <th className="num" title="Doelsaldo">+/-</th>
            <th className="num">Ptn</th>
            <th>Vorm</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.team_id} className={r.team_id === highlight ? "amateur-highlight" : undefined}>
              <td className="num">{r.positie}</td>
              <td>
                <TeamLink id={r.team_id} name={r.naam} logo={r.logo_url} />
              </td>
              <td className="num">{r.gespeeld}</td>
              <td className="num">{r.gewonnen}</td>
              <td className="num">{r.gelijk}</td>
              <td className="num">{r.verloren}</td>
              <td className="num">
                {r.voor}-{r.tegen}
              </td>
              <td className="num">{r.saldo > 0 ? `+${r.saldo}` : r.saldo}</td>
              <td className="num">
                <strong>{r.punten}</strong>
              </td>
              <td>
                <FormDots form={[...r.vorm].reverse()} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DOB = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long", year: "numeric" });

function fmtDob(iso: string | null | undefined): string {
  return iso ? DOB.format(new Date(`${iso}T12:00:00`)) : "";
}

/** Leeftijd uit de Transfermarkt-koppeling; een ~ betekent enkel op naam gekoppeld. */
function AgeCell({ p }: { p: { leeftijd?: number | null; geboortedatum?: string | null; tm_zeker?: boolean | null } }) {
  if (p.leeftijd == null) return <span className="muted">-</span>;
  const title = `Geboren ${fmtDob(p.geboortedatum)} (Transfermarkt${p.tm_zeker ? "" : ", enkel op naam gekoppeld - niet zeker"})`;
  return (
    <span title={title} className={p.tm_zeker ? undefined : "muted"}>
      {p.tm_zeker ? "" : "~"}
      {p.leeftijd}
    </span>
  );
}

const PLAYER_KEYS: SortKeys<RbfaPlayerSeason> = {
  speler: (p) => p.speler,
  leeftijd: (p) => p.leeftijd ?? null,
  ploeg: (p) => p.ploeg ?? "",
  gespeeld: (p) => p.gespeeld,
  basis: (p) => p.basis,
  minuten: (p) => p.minuten,
  doelpunten: (p) => p.doelpunten,
  per90: (p) => (p.minuten && p.minuten >= 270 ? ((p.doelpunten ?? 0) * 90) / p.minuten : null),
  geel: (p) => p.geel,
  rood: (p) => p.rood,
};

function PlayersTable({ rows, showTeam, defaultSort = "doelpunten" }: { rows: RbfaPlayerSeason[]; showTeam?: boolean; defaultSort?: string }) {
  const [q, setQ] = usePageState("players-table-q", "");
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((p) => `${p.speler} ${p.ploeg ?? ""}`.toLowerCase().includes(t)) : rows;
  }, [rows, q]);
  const sort = useSortable(filtered, PLAYER_KEYS, {
    textFields: ["speler", "ploeg"],
    defaults: [{ field: defaultSort, order: "desc" }],
    memoryKey: "players-table-sort",
  });
  return (
    <>
      <div className="filter-toolbar">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek een speler..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {sort.chips()}
      </div>
      <div className="table-wrap">
        <table className="data compact">
          <thead>
            <tr>
              {sort.header("Speler", "speler")}
              {sort.header("Lft.", "leeftijd", true, "Leeftijd (geboortedatum via Transfermarkt)")}
              {showTeam && sort.header("Ploeg", "ploeg")}
              {sort.header("Wedstr.", "gespeeld", true, "Gespeeld (basis + ingevallen)")}
              {sort.header("Basis", "basis", true)}
              {sort.header("Minuten", "minuten", true)}
              {sort.header("Goals", "doelpunten", true)}
              {sort.header("Goals/90", "per90", true, "Doelpunten per 90 minuten (vanaf 270 minuten)")}
              {sort.header("Geel", "geel", true)}
              {sort.header("Rood", "rood", true)}
            </tr>
          </thead>
          <tbody>
            {sort.sorted.map((p) => {
              const per90 = PLAYER_KEYS.per90(p) as number | null;
              return (
                <tr key={p.speler_key}>
                  <td>
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    {(p.keeper ?? 0) > 0 && <span className="amateur-tag" title={`${p.keeper}x als doelman`}>DM</span>}
                    {(p.kapitein ?? 0) > 0 && <span className="amateur-tag" title={`${p.kapitein}x kapitein`}>C</span>}
                  </td>
                  <td className="num">
                    <AgeCell p={p} />
                  </td>
                  {showTeam && (
                    <td>
                      <TeamLink id={p.team_id} name={p.ploeg ?? ""} logo={p.logo_url} size={18} />
                    </td>
                  )}
                  <td className="num">{p.gespeeld ?? 0}</td>
                  <td className="num">{p.basis ?? 0}</td>
                  <td className="num">{(p.minuten ?? 0).toLocaleString(LOCALE)}</td>
                  <td className="num">
                    <strong>{p.doelpunten ?? 0}</strong>
                    {(p.penalties ?? 0) > 0 && <span className="muted"> ({p.penalties} pen.)</span>}
                  </td>
                  <td className="num">{per90 != null ? per90.toFixed(2).replace(".", ",") : "-"}</td>
                  <td className="num">{p.geel || ""}</td>
                  <td className="num">{p.rood || ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FixturesView({ matches }: { matches: RbfaMatch[] }) {
  const done = matches.filter((m) => m.status !== "gepland");
  const todo = matches.filter((m) => m.status === "gepland");
  const [mode, setMode] = usePageState<"results" | "fixtures">("fixtures-mode", "results");
  const shown = mode === "results" ? [...done].reverse() : todo;
  const groups = groupByWeekend(mode === "results" ? [...done].sort((a, b) => (b.aftrap ?? "").localeCompare(a.aftrap ?? "")) : shown);
  return (
    <>
      <div className="seg-toggle" role="group" style={{ marginBottom: 14 }}>
        <button className={mode === "results" ? "active" : ""} onClick={() => setMode("results")}>
          Uitslagen ({done.length})
        </button>
        <button className={mode === "fixtures" ? "active" : ""} onClick={() => setMode("fixtures")}>
          Kalender ({todo.length})
        </button>
      </div>
      {groups.length === 0 && <div className="empty-state">Geen wedstrijden.</div>}
      <div className="amateur-weekends">
        {groups.map((g) => (
          <section key={g.label} className="card result-card">
            <div className="result-card-sub muted" style={{ marginTop: 0 }}>
              {g.label}
            </div>
            <MatchList matches={mode === "results" ? [...g.matches].reverse() : g.matches} />
          </section>
        ))}
      </div>
    </>
  );
}

export function AmateurReeksPage() {
  const { reeksId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaReeks(reeksId), [reeksId]);
  const [tab, setTab] = usePageState<"table" | "matches" | "players" | "teams" | "susp" | "trainers" | null>("reeks-tab", null);
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const { reeks } = data;
  const hasData = data.klassement.length > 0 || data.wedstrijden.length > 0;
  const activeTab = tab ?? (hasData ? "table" : "teams");
  const topscorer = data.spelers[0];
  const goals = data.wedstrijden.filter(played).reduce((s, m) => s + m.goals_thuis! + m.goals_uit!, 0);
  const nPlayed = data.wedstrijden.filter(played).length;
  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.home}>Amateurvoetbal</BackLink>
      <h1>{reeksLabel(reeks)}</h1>
      <div className="club-hero-meta amateur-chips" style={{ marginBottom: 18 }}>
        <span className="meta-chip">{reeks.niveau}</span>
        <span className="meta-chip">{REGIO_NL[reeks.regio] ?? reeks.regio}</span>
        <span className="meta-chip">{data.ploegen.length} ploegen</span>
        {hasData && (
          <Link className="meta-chip amateur-chip-accent" to={`/uitslagen/amateur/${encodeURIComponent(reeks.reeks_id)}`}>
            Uitslagen per speelweek →
          </Link>
        )}
      </div>
      {!hasData && (
        <p className="muted" style={{ marginTop: -6 }}>
          Van deze reeks zijn er nog geen wedstrijdgegevens: hieronder de ploegen en hun clubs.
        </p>
      )}
      {hasData && (
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<Trophy size={13} />} label="Leider">
          {data.klassement[0] ? (
            <TeamLink id={data.klassement[0].team_id} name={data.klassement[0].naam} logo={data.klassement[0].logo_url} />
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Topschutter">
          {topscorer ? (
            <>
              <Link to={amateurPaths.player(topscorer.speler_key)}>{topscorer.speler}</Link>
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                {topscorer.doelpunten} goals ·{" "}
                <TeamLink id={topscorer.team_id} name={topscorer.ploeg ?? ""} logo={topscorer.logo_url} size={16} />
              </div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<CalendarDays size={13} />} label="Gespeeld">
          {nPlayed} / {data.wedstrijden.length}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Goals per wedstrijd">
          {nPlayed ? (goals / nPlayed).toFixed(2).replace(".", ",") : "-"}
        </Tile>
      </div>
      )}
      <div className="tab-bar">
        {hasData && (
          <>
            <button className={activeTab === "table" ? "active" : ""} onClick={() => setTab("table")}>
              Klassement
            </button>
            <button className={activeTab === "matches" ? "active" : ""} onClick={() => setTab("matches")}>
              Wedstrijden
            </button>
            <button className={activeTab === "players" ? "active" : ""} onClick={() => setTab("players")}>
              Spelers ({data.spelers.length})
            </button>
            <button className={activeTab === "susp" ? "active" : ""} onClick={() => setTab("susp")}>
              Schorsingen ({data.schorsingen.geschorst.length})
            </button>
            <button className={activeTab === "trainers" ? "active" : ""} onClick={() => setTab("trainers")}>
              Trainers
            </button>
          </>
        )}
        <button className={activeTab === "teams" ? "active" : ""} onClick={() => setTab("teams")}>
          Ploegen ({data.ploegen.length})
        </button>
      </div>
      <div className="tab-panel">
        {activeTab === "teams" && <TeamGrid teams={data.ploegen} />}
        {activeTab === "table" && (
          <div className="card">
            <StandingsTable rows={data.klassement} />
          </div>
        )}
        {activeTab === "matches" && <FixturesView matches={data.wedstrijden} />}
        {activeTab === "players" && (
          <div className="card">
            <PlayersTable rows={data.spelers} showTeam />
          </div>
        )}
        {activeTab === "susp" && <SuspensionsPanel data={data.schorsingen} />}
        {activeTab === "trainers" && <ReeksTrainersPanel reeksId={reeks.reeks_id} />}
      </div>
    </div>
  );
}

function TeamGrid({ teams }: { teams: RbfaTeamCard[] }) {
  return (
    <div className="amateur-team-grid">
      {teams.map((t) => (
        <Link key={t.team_id} to={amateurPaths.team(t.team_id)} className="card card-hover amateur-team-card">
          <Crest src={t.logo_url} size={44} />
          <div style={{ minWidth: 0 }}>
            <strong>{t.naam}</strong>
            <div className="muted">
              {[t.terrein_gemeente ?? t.gemeente, t.stamnummer && `stamnr. ${t.stamnummer}`].filter(Boolean).join(" · ")}
            </div>
            {t.jeugdlabel && <div className="amateur-team-card-label">Jeugdlabel: {t.jeugdlabel}</div>}
          </div>
        </Link>
      ))}
    </div>
  );
}

function Tile({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">
        {icon} {label}
      </div>
      <div className="stat-value amateur-tile-value">{children}</div>
    </div>
  );
}

/* ---------- Ploeg ---------- */

const NIVEAU_NL: Record<string, string> = {
  elite: "elite",
  national: "nationaal",
  interprovincial: "interprovinciaal",
  provincial: "provinciaal",
  regional: "regionaal",
};
const DISCIPLINE_NL: Record<string, string> = {
  football: "voetbal",
  futsal: "futsal",
  gfootball: "G-voetbal",
  beachsoccer: "beachsoccer",
  walkingfootball: "walking football",
};

function niveausNL(s: string): string {
  return s
    .split(",")
    .map((x) => NIVEAU_NL[x.trim()] ?? x.trim())
    .join(", ");
}

function disciplinesNL(s: string): string {
  return s
    .split(",")
    .map((x) => DISCIPLINE_NL[x.trim()] ?? x.trim())
    .join(", ");
}

function kitText(s: string | null): string | null {
  if (!s) return null;
  return s.replace(/shirt: /i, "shirt ").replace(/short: /i, "broek ").replace(/socks: /i, "kousen ");
}

function TeamMatches({ matches, teamId }: { matches: RbfaMatch[]; teamId: number }) {
  const sorted = [...matches].sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""));
  return (
    <div className="table-wrap">
      <table className="data compact">
        <thead>
          <tr>
            <th>Datum</th>
            <th></th>
            <th>Tegenstander</th>
            <th className="num">Uitslag</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((m) => {
            const home = m.thuis_team_id === teamId;
            const res = resultFor(m, teamId);
            const d = m.aftrap ? new Date(m.aftrap) : null;
            const status = statusLabel(m);
            return (
              <tr key={m.match_id}>
                <td className="muted">{d ? `${DAY.format(d)} ${TIME.format(d)}` : "-"}</td>
                <td className="muted">{home ? "Thuis" : "Uit"}</td>
                <td>
                  <TeamLink
                    id={home ? m.uit_team_id : m.thuis_team_id}
                    name={home ? m.uitploeg : m.thuisploeg}
                    logo={home ? m.uit_logo : m.thuis_logo}
                    size={18}
                  />
                </td>
                <td className="num">
                  <Link
                    to={amateurPaths.match(m.match_id)}
                    className={res ? `result-pill result-pill-${res}` : "muted"}
                    title="Wedstrijdverslag"
                  >
                    {res ? `${m.goals_thuis} - ${m.goals_uit}` : status ?? "bekijk"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AmateurTeamPage() {
  const { teamId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaTeam(teamId), [teamId]);
  const reeks = useLoad(() => (data ? getRbfaReeks(data.ploeg.reeks_id) : Promise.resolve(null)), [data?.ploeg.reeks_id]);
  const [tab, setTab] = usePageState<"matches" | "squad" | "table" | "susp" | "staff">("team-tab", "matches");
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const { ploeg, club } = data;
  const hasData = data.wedstrijden.length > 0 || data.spelers.length > 0;
  const tid = Number(teamId);
  const form = data.wedstrijden
    .filter(played)
    .sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""))
    .slice(-5)
    .map((m) => resultFor(m, tid)!)
    .filter(Boolean);
  const scorers = [...data.spelers].sort((a, b) => (b.doelpunten ?? 0) - (a.doelpunten ?? 0));
  const address = club && [club.terrein, [club.terrein_postcode, club.terrein_gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ");

  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.reeks(ploeg.reeks_id)}>Terug</BackLink>
      <div className="profile-hero">
        {ploeg.logo_url && <img className="crest-lg amateur-crest-lg" src={ploeg.logo_url} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{ploeg.naam}</h1>
          <div className="club-hero-meta amateur-chips">
            <Link className="meta-chip" to={amateurPaths.reeks(ploeg.reeks_id)}>
              {reeksLabel(ploeg)} · {ploeg.niveau}
            </Link>
            {club?.stamnummer && <span className="meta-chip">Stamnummer {club.stamnummer}</span>}
            {address && (
              <span className="meta-chip">
                <MapPin size={12} /> {address}
              </span>
            )}
            {club?.jeugdlabel && <span className="meta-chip">Jeugdlabel: {club.jeugdlabel}</span>}
            {club?.website && (
              <a className="meta-chip" href={club.website} target="_blank" rel="noreferrer">
                Website
              </a>
            )}
          </div>
        </div>
      </div>

      {hasData && (
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<Trophy size={13} />} label="Stand">
          {ploeg.positie != null ? (
            <>
              {ploeg.positie}
              <span className="muted" style={{ fontSize: "0.9rem" }}> / {(ploeg as { ploegen?: number }).ploegen}</span>
              <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
                {ploeg.punten} ptn · {ploeg.gewonnen}-{ploeg.gelijk}-{ploeg.verloren} · {ploeg.voor}-{ploeg.tegen}
              </div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<CalendarDays size={13} />} label="Vorm">
          <FormDots form={form} size="md" />
        </Tile>
        <Tile icon={<Goal size={13} />} label="Topschutter">
          {scorers[0] && (scorers[0].doelpunten ?? 0) > 0 ? (
            <>
              <Link to={amateurPaths.player(scorers[0].speler_key)}>{scorers[0].speler}</Link>
              <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>{scorers[0].doelpunten} goals</div>
            </>
          ) : (
            "-"
          )}
        </Tile>
        <Tile icon={<Users size={13} />} label="Gebruikte spelers">
          {data.spelers.filter((p) => (p.gespeeld ?? 0) > 0).length}
        </Tile>
      </div>
      )}

      {club && (
        <div className="card amateur-club-card">
          <h3 className="card-title">
            <Shield size={15} /> Club
          </h3>
          <dl className="amateur-club-facts">
            {club.kleuren_thuis && (
              <div>
                <dt>Thuistenue</dt>
                <dd>{kitText(club.kleuren_thuis)}</dd>
              </div>
            )}
            {club.kleuren_uit && (
              <div>
                <dt>Uittenue</dt>
                <dd>{kitText(club.kleuren_uit)}</dd>
              </div>
            )}
            {club.aantal_ploegen != null && (
              <div>
                <dt>Ploegen</dt>
                <dd>
                  {club.aantal_ploegen} in totaal
                  {club.jeugdploegen ? ` · ${club.jeugdploegen} jeugd` : ""}
                  {club.vrouwenploegen ? ` · ${club.vrouwenploegen} vrouwen` : ""}
                  {club.g_voetbal_ploegen ? ` · ${club.g_voetbal_ploegen} G-voetbal` : ""}
                </dd>
              </div>
            )}
            {(club.straat || club.gemeente) && (
              <div>
                <dt>Adres</dt>
                <dd>{[club.straat, [club.postcode, club.gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</dd>
              </div>
            )}
            {club.taal && (
              <div>
                <dt>Taal</dt>
                <dd>{club.taal}</dd>
              </div>
            )}
            {club.reeks_eerste_ploeg && (
              <div>
                <dt>Eerste ploeg speelt in</dt>
                <dd>
                  {reeksLabel({ reeks: club.reeks_eerste_ploeg })}
                  {club.niveau ? ` (${club.niveau})` : ""}
                </dd>
              </div>
            )}
            {club.niveaus_club && (
              <div>
                <dt>Niveaus in de club</dt>
                <dd>{niveausNL(club.niveaus_club)}</dd>
              </div>
            )}
            {club.disciplines && (
              <div>
                <dt>Disciplines</dt>
                <dd>{disciplinesNL(club.disciplines)}</dd>
              </div>
            )}
            {club.terrein_adres && (
              <div>
                <dt>Terrein</dt>
                <dd>
                  {[club.terrein, club.terrein_adres, [club.terrein_postcode, club.terrein_gemeente].filter(Boolean).join(" ")]
                    .filter(Boolean)
                    .join(", ")}
                </dd>
              </div>
            )}
            {club.stamnummer && (
              <div>
                <dt>Stamnummer</dt>
                <dd>{club.stamnummer}</dd>
              </div>
            )}
          </dl>
          {data.andere_ploegen.length > 0 && (
            <div className="amateur-other-teams">
              <dt>Andere ploegen van de club</dt>
              <div>
                {data.andere_ploegen.map((t) => (
                  <Link key={t.team_id} to={amateurPaths.team(t.team_id)} className="meta-chip">
                    <Crest src={t.logo_url} size={16} />
                    {t.naam} · {reeksLabel(t)}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!hasData ? (
        <div className="empty-state">
          Van {reeksLabel(ploeg)} zijn er nog geen wedstrijdgegevens. Bekijk de{" "}
          <Link to={amateurPaths.reeks(ploeg.reeks_id)}>andere ploegen in deze reeks</Link>.
        </div>
      ) : (
      <>
      <div className="tab-bar">
        <button className={tab === "matches" ? "active" : ""} onClick={() => setTab("matches")}>
          Wedstrijden
        </button>
        <button className={tab === "squad" ? "active" : ""} onClick={() => setTab("squad")}>
          Selectie ({data.spelers.length})
        </button>
        <button className={tab === "table" ? "active" : ""} onClick={() => setTab("table")}>
          Klassement
        </button>
        <button className={tab === "susp" ? "active" : ""} onClick={() => setTab("susp")}>
          Schorsingen ({data.schorsingen.geschorst.length})
        </button>
        {(data.staf ?? []).length > 0 && (
          <button className={tab === "staff" ? "active" : ""} onClick={() => setTab("staff")}>
            Staf ({data.staf!.length})
          </button>
        )}
      </div>
      <div className="tab-panel">
        {tab === "staff" && <StaffPanel staf={data.staf ?? []} hist={data.t1_historiek ?? []} />}
        {tab === "matches" && (
          <div className="card">
            <TeamMatches matches={data.wedstrijden} teamId={tid} />
          </div>
        )}
        {tab === "squad" && (
          <div className="card">
            <PlayersTable rows={data.spelers} defaultSort="minuten" />
          </div>
        )}
        {tab === "table" && (
          <div className="card">
            {reeks.data ? <StandingsTable rows={reeks.data.klassement} highlight={tid} /> : <div className="muted">Laden...</div>}
          </div>
        )}
        {tab === "susp" && <SuspensionsPanel data={data.schorsingen} showTeam={false} />}
      </div>
      </>
      )}
    </div>
  );
}

/* ---------- Wedstrijd ---------- */

type TlItem =
  | { kind: "goal"; minute: number | null; home: boolean; e: RbfaEvent; score: [number, number] }
  | { kind: "card"; minute: number | null; home: boolean; e: RbfaEvent }
  | { kind: "sub"; minute: number | null; home: boolean; inn: RbfaEvent | null; out: RbfaEvent | null };

function buildTimeline(d: RbfaMatchDetail): TlItem[] {
  const homeId = d.wedstrijd.thuis_team_id;
  const items: TlItem[] = [];
  let h = 0;
  let a = 0;
  // Wissels: "in" en "out" van dezelfde ploeg in dezelfde minuut koppelen.
  const outs = new Map<string, RbfaEvent[]>();
  for (const e of d.events) {
    if (e.type === "out") {
      const k = `${e.team_id}-${e.minuut}`;
      if (!outs.has(k)) outs.set(k, []);
      outs.get(k)!.push(e);
    }
  }
  for (const e of d.events) {
    const home = e.team_id === homeId;
    if (e.type === "goal" || e.type === "penalty" || e.type === "owngoal") {
      // Eigen doelpunt telt voor de tegenstander en staat aan diens kant.
      const forHome = e.type === "owngoal" ? !home : home;
      if (forHome) h++;
      else a++;
      items.push({ kind: "goal", minute: e.minuut, home: forHome, e, score: [h, a] });
    } else if (e.type === "yellow" || e.type === "red" || e.type === "yellowred") {
      items.push({ kind: "card", minute: e.minuut, home, e });
    } else if (e.type === "in") {
      const out = outs.get(`${e.team_id}-${e.minuut}`)?.shift() ?? null;
      items.push({ kind: "sub", minute: e.minuut, home, inn: e, out });
    }
  }
  for (const rest of outs.values()) {
    for (const o of rest) items.push({ kind: "sub", minute: o.minuut, home: o.team_id === homeId, inn: null, out: o });
  }
  return items.sort((x, y) => (x.minute ?? 0) - (y.minute ?? 0));
}

const CARD_TYPE: Record<string, string> = { yellow: "Yellow", red: "Red", yellowred: "YellowRed" };

function PlayerName({ e }: { e: RbfaEvent | null }) {
  if (!e) return <span className="muted">?</span>;
  // geen spelerspagina (bv. kaart voor een trainer): enkel de naam
  if (!e.speler_key)
    return e.trainer_key ? <Link to={amateurPaths.trainer(e.trainer_key)}>{e.speler}</Link> : <span>{e.speler}</span>;
  return <Link to={amateurPaths.player(e.speler_key)}>{e.speler}</Link>;
}

function TlBody({ it }: { it: TlItem }) {
  if (it.kind === "goal") {
    return (
      <>
        <span className="tl-icon">
          <GoalIcon own={it.e.type === "owngoal"} />
        </span>
        <span className="tl-text">
          <strong>
            <PlayerName e={it.e} />
          </strong>
          {it.e.type === "owngoal" && <span className="muted"> (eigen doelpunt)</span>}
          {it.e.type === "penalty" && <span className="muted"> (strafschop)</span>}
        </span>
        <span className="tl-score">{it.score.join(" - ")}</span>
      </>
    );
  }
  if (it.kind === "card") {
    return (
      <>
        <span className="tl-icon">
          <CardIcon card={CARD_TYPE[it.e.type]} />
        </span>
        <span className="tl-text">
          <PlayerName e={it.e} />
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
          <PlayerName e={it.inn} />
        </span>
        <small className="tl-out">
          <PlayerName e={it.out} />
        </small>
      </span>
    </>
  );
}

function Timeline({ d }: { d: RbfaMatchDetail }) {
  const items = buildTimeline(d);
  if (!items.length) return <div className="muted">Geen wedstrijdverloop beschikbaar.</div>;
  // Nieuwste bovenaan: einde van de match eerst, aftrap onderaan.
  const rev = [...items].reverse();
  const hasSecond = rev.some((i) => (i.minute ?? 0) > 45);
  const firstHalfStart = rev.findIndex((i) => (i.minute ?? 0) <= 45);
  const breakAt = hasSecond ? (firstHalfStart < 0 ? rev.length : firstHalfStart) : -1;
  const rust = (
    <li className="tl-half">
      <span>Rust</span>
    </li>
  );
  return (
    <ol className="match-timeline">
      <li className="tl-half">
        <span>
          Einde · {d.wedstrijd.goals_thuis} - {d.wedstrijd.goals_uit}
        </span>
      </li>
      {rev.map((it, i) => (
        <Fragment key={i}>
          {i === breakAt && breakAt > 0 && rust}
          <li className={`tl-row ${it.home ? "home" : "away"} tl-${it.kind === "sub" ? "substitution" : it.kind}`}>
            <div className="tl-side home">{it.home && <TlBody it={it} />}</div>
            <span className="tl-minute">{it.minute != null ? `${it.minute}'` : "-"}</span>
            <div className="tl-side away">{!it.home && <TlBody it={it} />}</div>
          </li>
        </Fragment>
      ))}
      {breakAt === rev.length && rust}
    </ol>
  );
}

function LineupIcons({ p }: { p: RbfaLineupPlayer }) {
  const goals = (p.goals ?? 0) + (p.penalties ?? 0);
  return (
    <span className="amateur-lineup-icons">
      {Array.from({ length: goals }, (_, i) => (
        <GoalIcon key={`g${i}`} />
      ))}
      {Array.from({ length: p.eigen_goals ?? 0 }, (_, i) => (
        <span key={`o${i}`} title="Eigen doelpunt">
          <GoalIcon own />
        </span>
      ))}
      {(p.rood ?? 0) > 0 ? (
        <CardIcon card={(p.geel ?? 0) > 0 ? "YellowRed" : "Red"} />
      ) : (p.geel ?? 0) > 0 ? (
        <CardIcon card="Yellow" />
      ) : null}
      {p.uit_minuut != null && (
        <span className="amateur-sub out" title={`Gewisseld in minuut ${p.uit_minuut}`}>
          ↓{p.uit_minuut}'
        </span>
      )}
      {p.in_minuut != null && (
        <span className="amateur-sub in" title={`Ingevallen in minuut ${p.in_minuut}`}>
          ↑{p.in_minuut}'
        </span>
      )}
    </span>
  );
}

function LineupTable({ players }: { players: RbfaLineupPlayer[] }) {
  return (
    <table className="data compact lineup-table">
      <tbody>
        {players.map((p) => (
          <tr key={p.speler_key}>
            <td className="num muted" style={{ width: 30 }}>
              {p.rugnummer}
            </td>
            <td>
              <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
              {p.keeper && <span className="amateur-tag" title="Doelman">DM</span>}
              {p.kapitein && <span className="amateur-tag" title="Kapitein">C</span>}
            </td>
            <td className="num">
              <LineupIcons p={p} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------- Voorbeschouwing (geplande wedstrijd) ---------- */

type Side = { id: number; name: string; logo?: string | null; home: boolean };

const ppg = (r: RbfaRecord) => (r.gespeeld ? (r.punten / r.gespeeld).toFixed(2) : "-");
const wgv = (r: { gewonnen: number; gelijk: number; verloren: number }) => `${r.gewonnen}W ${r.gelijk}G ${r.verloren}V`;

function PreviewForm({ t }: { t: RbfaPreviewTeam }) {
  if (t.vorm.length === 0) return <span className="muted">-</span>;
  return (
    <span className="form-dots md">
      {[...t.vorm].reverse().map((m) => (
        <Link
          key={m.match_id}
          to={amateurPaths.match(m.match_id)}
          className={`form-dot form-${m.uitslag}`}
          title={`${m.thuis ? "thuis" : "uit"} tegen ${m.tegen}: ${m.voor}-${m.tegen_goals}`}
        >
          {m.uitslag === "W" ? "W" : m.uitslag === "D" ? "G" : "V"}
        </Link>
      ))}
    </span>
  );
}

/** Rij in de vergelijking: waarde thuisploeg | label | waarde uitploeg; de betere kant wordt gemarkeerd. */
function CompareRow({ label, home, away, better }: { label: string; home: ReactNode; away: ReactNode; better?: -1 | 0 | 1 }) {
  return (
    <div className="preview-row">
      <div className={`preview-val home${better === -1 ? " best" : ""}`}>{home}</div>
      <div className="preview-label muted">{label}</div>
      <div className={`preview-val away${better === 1 ? " best" : ""}`}>{away}</div>
    </div>
  );
}

const cmp = (a: number, b: number, higherIsBetter = true): -1 | 0 | 1 =>
  a === b ? 0 : (a > b) === higherIsBetter ? -1 : 1;

function MatchPreview({ d, sides }: { d: RbfaMatchDetail; sides: Side[] }) {
  const v = d.voorbeschouwing!;
  const [h, a] = [v.ploegen.find((p) => p.thuis), v.ploegen.find((p) => !p.thuis)];
  const geschorst = d.geschorst ?? [];
  return (
    <div className="card match-preview">
      <h3 className="card-title">Voorbeschouwing</h3>
      {h && a && (
        <div className="preview-compare">
          <div className="preview-row preview-head">
            <div className="preview-val home">
              <Crest src={sides[0].logo} size={22} /> <strong>{sides[0].name}</strong>
            </div>
            <div />
            <div className="preview-val away">
              <Crest src={sides[1].logo} size={22} /> <strong>{sides[1].name}</strong>
            </div>
          </div>
          {h.stand && a.stand && (
            <>
              <CompareRow
                label="Klassement"
                home={`${h.stand.positie}e · ${h.stand.punten} ptn`}
                away={`${a.stand.positie}e · ${a.stand.punten} ptn`}
                better={cmp(h.stand.positie, a.stand.positie, false)}
              />
              <CompareRow label="Winst / gelijk / verlies" home={wgv(h.stand)} away={wgv(a.stand)} />
              <CompareRow
                label="Doelpunten"
                home={`${h.stand.voor}-${h.stand.tegen} (${h.stand.saldo > 0 ? "+" : ""}${h.stand.saldo})`}
                away={`${a.stand.voor}-${a.stand.tegen} (${a.stand.saldo > 0 ? "+" : ""}${a.stand.saldo})`}
                better={cmp(h.stand.saldo, a.stand.saldo)}
              />
            </>
          )}
          {(() => {
            const th = d.trainers?.find((t) => t.team_id === h.team_id);
            const ta = d.trainers?.find((t) => t.team_id === a.team_id);
            if (!th && !ta) return null;
            const cell = (t?: RbfaMatchTrainer) =>
              t ? (
                <span>
                  <Link to={amateurPaths.trainer(t.trainer_key)}>{t.naam}</Link>
                  {t.ppw != null && <span className="muted">{` · ${t.ppw.toFixed(2)} ptn/wed.`}</span>}
                </span>
              ) : (
                <span className="muted">-</span>
              );
            return (
              <CompareRow
                label="Trainer (T1)"
                home={cell(th)}
                away={cell(ta)}
                better={th?.ppw != null && ta?.ppw != null ? cmp(th.ppw, ta.ppw) : 0}
              />
            );
          })()}
          <CompareRow label="Vorm (laatste 5)" home={<PreviewForm t={h} />} away={<PreviewForm t={a} />} />
          <CompareRow
            label="Punten per wedstrijd, laatste 5"
            home={ppg(h.laatste5)}
            away={ppg(a.laatste5)}
            better={cmp(h.laatste5.punten, a.laatste5.punten)}
          />
          <CompareRow
            label="Thuis / uit dit seizoen"
            home={`${wgv(h.thuis_uit)} · ${ppg(h.thuis_uit)} ptn/wed. (thuis)`}
            away={`${wgv(a.thuis_uit)} · ${ppg(a.thuis_uit)} ptn/wed. (uit)`}
            better={h.thuis_uit.gespeeld && a.thuis_uit.gespeeld ? cmp(h.thuis_uit.punten / h.thuis_uit.gespeeld, a.thuis_uit.punten / a.thuis_uit.gespeeld) : 0}
          />
          <CompareRow
            label="Kaarten"
            home={
              <span className="preview-cards">
                <CardIcon card="Yellow" /> {h.geel} <CardIcon card="Red" /> {h.rood}
              </span>
            }
            away={
              <span className="preview-cards">
                <CardIcon card="Yellow" /> {a.geel} <CardIcon card="Red" /> {a.rood}
              </span>
            }
          />
        </div>
      )}

      <div className="preview-cols">
        {sides.map((side) => {
          const t = v.ploegen.find((p) => p.team_id === side.id);
          const susp = geschorst.filter((g) => g.team_id === side.id);
          const risk = v.op_de_rand.filter((r) => r.team_id === side.id);
          return (
            <div key={String(side.home)} className="preview-side">
              <div className="susp-match-team">
                <Crest src={side.logo} size={18} /> {side.name}
              </div>
              <div className="preview-sub">Geschorst</div>
              {susp.length === 0 ? (
                <div className="muted">Niemand</div>
              ) : (
                susp.map((g) => (
                  <div key={g.speler_key ?? g.speler} className="susp-risk-row">
                    <ReasonIcon s={g} />
                    {g.speler_key ? <Link to={amateurPaths.player(g.speler_key)}>{g.speler}</Link> : <span>{g.speler}</span>}
                    <span className="muted">{g.reden === "geel" ? `${g.gele_kaarten}e gele kaart` : REDEN[g.reden]}</span>
                  </div>
                ))
              )}
              <div className="preview-sub">Op 1 gele kaart van een schorsing</div>
              {risk.length === 0 ? (
                <div className="muted">Niemand</div>
              ) : (
                risk.map((r) => (
                  <div key={r.speler_key ?? r.speler} className="susp-risk-row">
                    <span className="susp-yellows">
                      <CardIcon card="Yellow" />
                      <b>{r.gele_kaarten}</b>
                    </span>
                    {r.speler_key ? <Link to={amateurPaths.player(r.speler_key)}>{r.speler}</Link> : <span>{r.speler}</span>}
                  </div>
                ))
              )}
              <div className="preview-sub">Topschutters</div>
              {!t || t.topschutters.length === 0 ? (
                <div className="muted">Nog geen doelpunten</div>
              ) : (
                t.topschutters.map((p) => (
                  <div key={p.speler_key} className="susp-risk-row">
                    <SoccerBall size={14} />
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    <span className="muted">{`${p.doelpunten} goals in ${p.gespeeld} wedstrijden`}</span>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>

      <div className="preview-sub">{`Onderlinge duels (${v.onderling.length})`}</div>
      {v.onderling.length === 0 ? (
        <div className="muted">Nog geen onderlinge duels in de beschikbare data.</div>
      ) : (
        <MatchList matches={v.onderling} />
      )}

      {v.scheidsrechter && (
        <>
          <div className="preview-sub">{`Scheidsrechter: ${v.scheidsrechter.naam}`}</div>
          <div className="muted">
            {`${v.scheidsrechter.wedstrijden} wedstrijden geleid · ${v.scheidsrechter.geel_per_match} gele en ${v.scheidsrechter.rood_per_match} rode kaarten per wedstrijd · ${v.scheidsrechter.goals_per_match} doelpunten per wedstrijd · ${v.scheidsrechter.thuiszeges_pct}% thuiszeges`}
          </div>
        </>
      )}
      {geschorst.length + v.op_de_rand.length > 0 && (
        <p className="muted susp-note">
          Schorsingen zijn een verwachting op basis van de kaarten op de wedstrijdbladen; de officiële beslissing van de bond kan afwijken.
        </p>
      )}
    </div>
  );
}

export function AmateurMatchPage() {
  const { matchId = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaMatch(matchId), [matchId]);
  const [tab, setTab] = usePageState<"timeline" | "lineups">("match-tab", "timeline");
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const w = data.wedstrijd;
  const d = w.aftrap ? new Date(w.aftrap) : null;
  const done = played(w);
  const scorers = (home: boolean) =>
    buildTimeline(data)
      .filter((i): i is Extract<TlItem, { kind: "goal" }> => i.kind === "goal" && i.home === home)
      .map((i) => `${i.e.speler} ${i.minute}'${i.e.type === "penalty" ? " (pen.)" : i.e.type === "owngoal" ? " (e.d.)" : ""}`);
  const sides = [
    { id: w.thuis_team_id, name: w.thuisploeg, logo: w.thuis_logo, home: true },
    { id: w.uit_team_id, name: w.uitploeg, logo: w.uit_logo, home: false },
  ];
  const hasLineups = data.opstellingen.length > 0;
  const hasEvents = data.events.length > 0;
  const activeTab = tab === "timeline" && !hasEvents && hasLineups ? "lineups" : tab;

  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.reeks(w.reeks_id)}>Terug</BackLink>
      <div className="match-detail">
        <div className="card match-scoreboard-card">
          <div className="match-meta-top">
            <Link to={amateurPaths.reeks(w.reeks_id)} className="match-meta-competition">
              <strong>{reeksLabel({ reeks: w.reeks ?? "" })}</strong>
            </Link>
            {d && (
              <span className="muted">
                · {DAY_LONG.format(d)} {TIME.format(d)}
              </span>
            )}
          </div>
          <div className="match-scoreboard">
            {sides.map((s, i) => (
              <Fragment key={s.id}>
                {i === 1 && (
                  <div className="score">
                    <div>{done ? `${w.goals_thuis} - ${w.goals_uit}` : "-"}</div>
                    <span className="muted">{statusLabel(w) ?? (done ? "Einde" : "Nog te spelen")}</span>
                  </div>
                )}
                <div className={`team ${s.home ? "home" : "away"}`}>
                  <div className="team-line">
                    {!s.home && <Crest src={s.logo} size={44} />}
                    <span>
                      <Link to={amateurPaths.team(s.id)}>{s.name}</Link>
                    </span>
                    {s.home && <Crest src={s.logo} size={44} />}
                  </div>
                  {(() => {
                    const t1 = data.trainers?.find((t) => t.team_id === s.id);
                    return t1 ? (
                      <div className={`match-t1 ${s.home ? "right" : "left"}`}>
                        <span className="muted">T1</span> <Link to={amateurPaths.trainer(t1.trainer_key)}>{t1.naam}</Link>
                      </div>
                    ) : null;
                  })()}
                  <div className={`match-scorers ${s.home ? "right" : "left"} muted`}>
                    {scorers(s.home).map((t, j) => (
                      <div key={j}>{t}</div>
                    ))}
                  </div>
                </div>
              </Fragment>
            ))}
          </div>
          <div className="match-meta-bottom muted">
            {w.terrein && (
              <span>
                <MapPin size={12} /> {w.terrein}
                {w.gemeente ? `, ${w.gemeente}` : ""}
                {w.kunstgras ? " · kunstgras" : ""}
              </span>
            )}
            {w.scheidsrechter && (
              <span>
                Scheidsrechter: {w.scheidsrechter}
                {(w.assistent_1 || w.assistent_2) && ` (assistenten: ${[w.assistent_1, w.assistent_2].filter(Boolean).join(", ")})`}
              </span>
            )}
          </div>
        </div>

        {data.voorbeschouwing && <MatchPreview d={data} sides={sides} />}

        {!hasEvents && !hasLineups ? (
          !data.voorbeschouwing && <div className="empty-state">Nog geen wedstrijdverslag beschikbaar.</div>
        ) : (
          <>
            <div className="tab-bar match-tabs">
              {hasEvents && (
                <button className={activeTab === "timeline" ? "active" : ""} onClick={() => setTab("timeline")}>
                  Tijdlijn
                </button>
              )}
              {hasLineups && (
                <button className={activeTab === "lineups" ? "active" : ""} onClick={() => setTab("lineups")}>
                  Opstellingen
                </button>
              )}
            </div>
            {activeTab === "timeline" && (
              <div className="card">
                <Timeline d={data} />
              </div>
            )}
            {activeTab === "lineups" && (
              <div className="card">
                <div className="match-lineups">
                  {sides.map((s) => {
                    const ps = data.opstellingen.filter((p) => p.team_id === s.id);
                    const starters = ps.filter((p) => p.basis);
                    const bench = ps.filter((p) => !p.basis);
                    return (
                      <div key={s.id}>
                        <div className="lineup-head">
                          <Crest src={s.logo} />
                          <strong>{s.name}</strong>
                        </div>
                        <LineupTable players={starters} />
                        {bench.length > 0 && (
                          <>
                            <div className="amateur-bench-title muted">Bank</div>
                            <LineupTable players={bench} />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- Speler ---------- */

const seasonLabel = (y: number) => `${y}/${String(y + 1).slice(2)}`;

/** Loopbaan uit de Transfermarkt-kernen: elk seizoen bij een club uit de nationale amateurreeksen (vanaf 2012). */
function CareerCard({ rows, tmUrl, tmStale }: { rows: RbfaCareerRow[]; tmUrl?: string | null; tmStale?: string | null }) {
  const first = rows[rows.length - 1];
  const known = new Set(rows.map((r) => r.club));
  const origin = first?.vorige_club && !known.has(first.vorige_club) ? first.vorige_club : null;
  const clubs = new Set(rows.map((r) => r.club)).size;
  return (
    <div className="card" style={{ marginBottom: 22 }}>
      <h3 className="card-title">
        Loopbaan{" "}
        <span className="muted" style={{ fontWeight: 400, fontSize: "0.85rem" }}>
          · {clubs} club{clubs === 1 ? "" : "s"} in {new Set(rows.map((r) => r.seizoen)).size} seizoenen
        </span>
      </h3>
      <div className="table-wrap">
        <table className="data compact">
          <thead>
            <tr>
              <th>Seizoen</th>
              <th>Club</th>
              <th>Reeks</th>
              <th className="num">Nr.</th>
              <th>Bron</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const newSeason = i === 0 || rows[i - 1].seizoen !== r.seizoen;
              return (
                <tr key={`${r.seizoen}-${r.tm_club_id ?? r.rbfa_team_id}`} className={newSeason ? undefined : "amateur-career-same"}>
                  <td className="muted">{newSeason ? seasonLabel(r.seizoen) : ""}</td>
                  <td>
                    {r.rbfa_team_id ? (
                      <TeamLink id={r.rbfa_team_id} name={r.club} logo={r.logo_url} size={18} />
                    ) : (
                      <span className="amateur-team-link">
                        <Crest src={r.logo_url} size={18} />
                        {r.club}
                      </span>
                    )}
                  </td>
                  <td>
                    {r.bron === "rbfa" && r.reeks_id ? (
                      <Link to={amateurPaths.reeks(r.reeks_id)} className="amateur-level">
                        {reeksLabel({ reeks: r.reeks ?? "", regio: r.regio })}
                      </Link>
                    ) : r.reeks ? (
                      <span className="amateur-level">{r.reeks}</span>
                    ) : (
                      <span className="muted" title="De club speelde dat seizoen niet in de nationale amateurreeksen: provinciaal of prof">
                        provinciaal of prof
                      </span>
                    )}
                  </td>
                  <td className="num">{r.rugnummer ?? ""}</td>
                  <td className="muted" title={r.bron === "rbfa" ? "Uit de RBFA-wedstrijdbladen van dit seizoen" : "Uit de kern op Transfermarkt"}>
                    {r.bron === "rbfa" ? "RBFA" : "TM"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: "0.8rem", margin: "10px 2px 0" }}>
        {tmStale && (
          <>
            Transfermarkt vermeldt dit seizoen nog <strong>{tmStale}</strong>, maar volgens de RBFA-wedstrijdbladen speelt deze speler nu
            hier.{" "}
          </>
        )}
        {origin && <>Daarvoor: {origin}. </>}
        Vorige seizoenen: kernen op Transfermarkt bij clubs uit de nationale amateurreeksen sinds 2012 (reeksnamen in de
        huidige benaming); Transfermarkt zet een speler soms nog in de kern van een seizoen waarin hij al vertrokken was.
        {tmUrl && (
          <>
            {" "}Volledige loopbaan op{" "}
            <a href={tmUrl} target="_blank" rel="noreferrer">
              Transfermarkt ↗
            </a>
          </>
        )}
      </p>
    </div>
  );
}

export function AmateurPlayerPage() {
  const { playerKey = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaPlayer(playerKey), [playerKey]);
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const s = data.speler;
  const goals = s.doelpunten ?? 0;
  const minutes = s.minuten ?? 0;
  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.team(s.team_id)}>Terug</BackLink>
      <div className="profile-hero">
        {s.logo_url && <img className="crest-lg amateur-crest-lg" src={s.logo_url} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{s.speler}</h1>
          <div className="club-hero-meta amateur-chips">
            <Link className="meta-chip" to={amateurPaths.team(s.team_id)}>
              <Crest src={s.logo_url} size={16} />
              {s.ploeg}
            </Link>
            <Link className="meta-chip" to={amateurPaths.reeks(s.reeks_id)}>
              {reeksLabel(s)} · {s.niveau}
            </Link>
            {(s.keeper ?? 0) > 0 && <span className="meta-chip">Doelman ({s.keeper}x)</span>}
            {(s.kapitein ?? 0) > 0 && <span className="meta-chip">Kapitein ({s.kapitein}x)</span>}
          </div>
          {s.geboortedatum && (
            <div className="club-hero-meta amateur-chips" style={{ marginTop: 6 }}>
              <span className="meta-chip" title={s.tm_zeker ? undefined : "Enkel op naam gekoppeld aan Transfermarkt - niet zeker"}>
                {s.leeftijd} jaar · {fmtDob(s.geboortedatum)}
                {!s.tm_zeker && " (?)"}
              </span>
              {s.nationaliteit && <span className="meta-chip">{s.nationaliteit.replace(/; /g, " / ")}</span>}
              {s.tm_positie && <span className="meta-chip">{s.tm_positie}</span>}
              {s.lengte_cm && <span className="meta-chip">{(s.lengte_cm / 100).toFixed(2).replace(".", ",")} m</span>}
              {s.voet && <span className="meta-chip">{s.voet}voetig</span>}
              {s.tm_url && (
                <a className="meta-chip" href={s.tm_url} target="_blank" rel="noreferrer">
                  Transfermarkt ↗
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <Tile icon={<CalendarDays size={13} />} label="Wedstrijden">
          {s.gespeeld ?? 0}
          <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
            {s.basis ?? 0} basis · {s.ingevallen ?? 0} ingevallen · {s.op_wedstrijdblad ?? 0} op het blad
          </div>
        </Tile>
        <Tile icon={<Timer size={13} />} label="Minuten">
          {minutes.toLocaleString(LOCALE)}
        </Tile>
        <Tile icon={<Goal size={13} />} label="Doelpunten">
          {goals}
          <div className="muted" style={{ fontSize: "0.8rem", fontWeight: 400 }}>
            {goals > 0 && minutes > 0 ? `1 per ${Math.round(minutes / goals)} min.` : ""}
            {(s.penalties ?? 0) > 0 ? ` · ${s.penalties} strafschop${s.penalties === 1 ? "" : "pen"}` : ""}
          </div>
        </Tile>
        <Tile icon={<Shield size={13} />} label="Kaarten">
          <span className="amateur-cards">
            <CardIcon card="Yellow" /> {s.geel ?? 0}
            <CardIcon card="Red" /> {s.rood ?? 0}
          </span>
        </Tile>
      </div>
      {data.wedstrijden.length > 0 && (
        <SeasonChart matches={data.wedstrijden} missed={data.niet_in_selectie ?? []} teamId={s.team_id} />
      )}
      {data.historiek.length > 0 && <CareerCard rows={data.historiek} tmUrl={s.tm_url} tmStale={data.tm_afwijkend} />}
      <div className="card">
        <h3 className="card-title">Wedstrijden</h3>
        <div className="table-wrap">
          <table className="data compact">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Wedstrijd</th>
                <th className="num">Uitslag</th>
                <th className="num">Min.</th>
                <th>In / uit</th>
                <th className="num">Goals</th>
                <th>Kaarten</th>
              </tr>
            </thead>
            <tbody>
              {data.wedstrijden.map((m) => {
                const res = resultFor(m, s.team_id);
                const d = m.aftrap ? new Date(m.aftrap) : null;
                const g = (m.goals ?? 0) + (m.penalties ?? 0);
                return (
                  <tr key={m.match_id}>
                    <td className="muted">{d ? DAY.format(d) : "-"}</td>
                    <td>
                      <span className="amateur-fixture">
                        <Link to={amateurPaths.team(m.thuis_team_id)} className={m.thuis ? "amateur-team-link amateur-own" : "amateur-team-link"}>
                          <Crest src={m.thuis_logo} size={18} />
                          <span>{m.thuisploeg}</span>
                        </Link>
                        <span className="muted">-</span>
                        <Link to={amateurPaths.team(m.uit_team_id)} className={!m.thuis ? "amateur-team-link amateur-own" : "amateur-team-link"}>
                          <Crest src={m.uit_logo} size={18} />
                          <span>{m.uitploeg}</span>
                        </Link>
                      </span>
                    </td>
                    <td className="num">
                      <Link to={amateurPaths.match(m.match_id)} className={res ? `result-pill result-pill-${res}` : "muted"}>
                        {res ? `${m.goals_thuis} - ${m.goals_uit}` : "bekijk"}
                      </Link>
                    </td>
                    <td className="num">{m.minuten ?? 0}'</td>
                    <td className="muted">
                      {m.basis ? "Basis" : m.in_minuut != null ? `In ${m.in_minuut}'` : "Bank"}
                      {m.uit_minuut != null ? ` · uit ${m.uit_minuut}'` : ""}
                    </td>
                    <td className="num">
                      {g > 0 ? <strong>{g}</strong> : ""}
                      {(m.eigen_goals ?? 0) > 0 && <span className="muted"> (e.d.)</span>}
                    </td>
                    <td>
                      {(m.rood ?? 0) > 0 ? (
                        <CardIcon card={(m.geel ?? 0) > 0 ? "YellowRed" : "Red"} />
                      ) : (m.geel ?? 0) > 0 ? (
                        <CardIcon card="Yellow" />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ---------- Alle ploegen (sorteerbare lijst) ---------- */

/** Overzicht <-> lijst van alle ploegen. */
function AmateurViewToggle({ active }: { active: "reeksen" | "ploegen" | "spelers" | "trainers" }) {
  return (
    <div className="seg-toggle amateur-view-toggle" role="group" aria-label="Weergave">
      <Link className={active === "reeksen" ? "active" : ""} to={amateurPaths.home}>
        Reeksen
      </Link>
      <Link className={active === "ploegen" ? "active" : ""} to={amateurPaths.teams}>
        Alle ploegen
      </Link>
      <Link className={active === "spelers" ? "active" : ""} to={amateurPaths.players}>
        Alle spelers
      </Link>
      <Link className={active === "trainers" ? "active" : ""} to={amateurPaths.trainers}>
        Trainers
      </Link>
    </div>
  );
}

// Jeugdlabels van hoog naar laag (Voetbal Vlaanderen: Elite 1-2, 4-1 sterren;
// ACFF: goud, zilver, brons, basic quality ...).
const YOUTH_LABEL_RANK: Record<string, number> = {
  "Elite 1": 12,
  "Elite 2": 11,
  Goud: 9,
  "4 sterren": 9,
  Zilver: 8,
  "3 sterren": 8,
  Brons: 7,
  "2 sterren": 7,
  "1 ster": 6,
  "Basic Quality label Gew": 5,
  "Basic Quality label Prov": 4,
  Groeiclub: 3,
  "Getuigschrift van deelname": 2,
};

const youthRank = (label: string | null) => (label ? (YOUTH_LABEL_RANK[label] ?? 1) : null);

const PROVINCE_ORDER = [
  "Antwerpen",
  "Limburg",
  "Oost-Vlaanderen",
  "Vlaams-Brabant",
  "West-Vlaanderen",
  "Brussel",
  "Waals-Brabant",
  "Henegouwen",
  "Luik",
  "Luxemburg",
  "Namen",
];

const TEAM_KEYS: SortKeys<RbfaTeamRow> = {
  naam: (t) => t.naam,
  provincie: (t) => t.provincie,
  gemeente: (t) => t.terrein_gemeente ?? t.gemeente,
  niveau: (t) => t.rang,
  reeks: (t) => reeksLabel(t),
  stand: (t) => t.positie,
  punten: (t) => t.punten,
  jeugd: (t) => youthRank(t.jeugdlabel),
  ploegen: (t) => t.aantal_ploegen,
  jeugdploegen: (t) => t.jeugdploegen,
  vrouwen: (t) => t.vrouwenploegen,
  stamnummer: (t) => t.stamnummer,
};

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; count?: number }[];
}) {
  return (
    <select className="result-country" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
          {o.count != null ? ` (${o.count})` : ""}
        </option>
      ))}
    </select>
  );
}

export function AmateurTeamsPage() {
  const { data, error } = useLoad(getRbfaTeams, []);
  const [q, setQ] = usePageState("teams-q", "");
  const [provincie, setProvincie] = usePageState("teams-provincie", "");
  const [niveau, setNiveau] = usePageState("teams-niveau", "");
  const [regio, setRegio] = usePageState("teams-regio", "");
  const [jeugd, setJeugd] = usePageState("teams-jeugd", "");
  const [onlyFirst, setOnlyFirst] = usePageState("teams-first", false);

  const all = data?.ploegen ?? [];
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter(
      (p) =>
        (!t || `${p.naam} ${p.gemeente ?? ""} ${p.terrein_gemeente ?? ""} ${p.stamnummer ?? ""}`.toLowerCase().includes(t)) &&
        (!provincie || p.provincie === provincie) &&
        (!niveau || p.niveau === niveau) &&
        (!regio || p.regio === regio) &&
        (!jeugd || (jeugd === "__none" ? !p.jeugdlabel : jeugd === "__any" ? !!p.jeugdlabel : p.jeugdlabel === jeugd)) &&
        // Eerste ploeg = de hoogst spelende ploeg van de club in deze lijst.
        (!onlyFirst || !all.some((o) => o.club_id === p.club_id && o.team_id !== p.team_id && (o.rang ?? 9) < (p.rang ?? 9))),
    );
  }, [all, q, provincie, niveau, regio, jeugd, onlyFirst]);

  const sort = useSortable(filtered, TEAM_KEYS, {
    textFields: ["naam", "provincie", "gemeente", "reeks", "stamnummer"],
    defaults: [
      { field: "niveau", order: "asc" },
      { field: "naam", order: "asc" },
    ],
    memoryKey: "teams-sort",
  });

  const count = (key: (p: RbfaTeamRow) => string | null) => {
    const m = new Map<string, number>();
    for (const p of all) {
      const k = key(p);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const provinces = count((p) => p.provincie);
  const levels = new Map([...count((p) => p.niveau)].sort((a, b) => {
    const ra = all.find((p) => p.niveau === a[0])?.rang ?? 9;
    const rb = all.find((p) => p.niveau === b[0])?.rang ?? 9;
    return ra - rb;
  }));
  const regions = count((p) => p.regio);
  const labels = [...count((p) => p.jeugdlabel)].sort((a, b) => (youthRank(b[0]) ?? 0) - (youthRank(a[0]) ?? 0));

  function exportXlsx() {
    downloadXlsx("amateur-ploegen.xlsx", sort.sorted, [
      { header: "Ploeg", value: (t) => t.naam },
      { header: "Stamnummer", value: (t) => t.stamnummer },
      { header: "Provincie", value: (t) => t.provincie },
      { header: "Gemeente", value: (t) => t.terrein_gemeente ?? t.gemeente },
      { header: "Niveau", value: (t) => t.niveau },
      { header: "Reeks", value: (t) => reeksLabel(t) },
      { header: "Regio", value: (t) => t.regio },
      { header: "Stand", value: (t) => t.positie },
      { header: "Punten", value: (t) => t.punten },
      { header: "Jeugdlabel", value: (t) => t.jeugdlabel },
      { header: "Ploegen in club", value: (t) => t.aantal_ploegen },
      { header: "Jeugdploegen", value: (t) => t.jeugdploegen },
      { header: "Vrouwenploegen", value: (t) => t.vrouwenploegen },
      { header: "Terrein", value: (t) => t.terrein },
      { header: "Website", value: (t) => t.website },
    ]);
  }

  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const anyFilter = q || provincie || niveau || regio || jeugd || onlyFirst;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="ploegen" />
      </div>
      <p className="subtitle">
        Alle {all.length} ploegen: filter op provincie, niveau, regio of jeugdlabel en sorteer op elke kolom (klik een
        tweede kolom om erbij te sorteren).
      </p>

      <div className="filter-toolbar amateur-team-filters">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek ploeg, gemeente, stamnr..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <FilterSelect
          label="Alle provincies"
          value={provincie}
          onChange={setProvincie}
          options={PROVINCE_ORDER.filter((p) => provinces.has(p)).map((p) => ({ value: p, label: p, count: provinces.get(p) }))}
        />
        <FilterSelect
          label="Alle niveaus"
          value={niveau}
          onChange={setNiveau}
          options={[...levels].map(([v, n]) => ({ value: v, label: v, count: n }))}
        />
        <FilterSelect
          label="Alle regio's"
          value={regio}
          onChange={setRegio}
          options={[...regions]
            .sort((a, b) => (REGIONS_ORDER.indexOf(a[0]) + 1 || 99) - (REGIONS_ORDER.indexOf(b[0]) + 1 || 99))
            .map(([v, n]) => ({ value: v, label: REGIO_NL[v] ?? v, count: n }))}
        />
        <FilterSelect
          label="Elk jeugdlabel"
          value={jeugd}
          onChange={setJeugd}
          options={[
            { value: "__any", label: "Met jeugdlabel", count: all.filter((p) => p.jeugdlabel).length },
            { value: "__none", label: "Zonder jeugdlabel", count: all.filter((p) => !p.jeugdlabel).length },
            ...labels.map(([v, n]) => ({ value: v, label: v, count: n })),
          ]}
        />
        <label className="amateur-check">
          <input type="checkbox" checked={onlyFirst} onChange={(e) => setOnlyFirst(e.target.checked)} />
          Enkel eerste ploegen
        </label>
        {anyFilter && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              setQ("");
              setProvincie("");
              setNiveau("");
              setRegio("");
              setJeugd("");
              setOnlyFirst(false);
            }}
          >
            Wis filters
          </button>
        )}
        <button type="button" className="filter-pill export-button" onClick={exportXlsx} title="Deze lijst (met filters en sortering) als Excel (.xlsx)">
          <Download size={14} />
          Excel
        </button>
      </div>
      <div className="amateur-list-meta">
        <span className="muted">
          {sort.sorted.length} {sort.sorted.length === 1 ? "ploeg" : "ploegen"}
        </span>
        {sort.chips()}
      </div>

      <div className="card">
        <div className="table-wrap">
          <table className="data compact amateur-teams-table">
            <thead>
              <tr>
                {sort.header("Ploeg", "naam")}
                {sort.header("Provincie", "provincie")}
                {sort.header("Gemeente", "gemeente")}
                {sort.header("Niveau", "niveau", false, "Sorteert van hoogste (1e Afdeling) naar laagste klasse")}
                {sort.header("Reeks", "reeks")}
                {sort.header("Stand", "stand", true, "Plaats in het klassement (enkel reeksen met wedstrijdgegevens)")}
                {sort.header("Jeugdlabel", "jeugd", false, "Sorteert van hoogste label (Elite 1) naar laagste")}
                {sort.header("Ploegen", "ploegen", true, "Aantal ploegen in de club")}
                {sort.header("Jeugd", "jeugdploegen", true, "Aantal jeugdploegen")}
                {sort.header("Vrouwen", "vrouwen", true, "Aantal vrouwenploegen")}
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((t) => (
                <tr key={t.team_id}>
                  <td>
                    <TeamLink id={t.team_id} name={t.naam} logo={t.logo_url} />
                  </td>
                  <td>{t.provincie ?? "-"}</td>
                  <td className="muted">{t.terrein_gemeente ?? t.gemeente ?? "-"}</td>
                  <td>
                    <span className="amateur-level">{t.niveau}</span>
                  </td>
                  <td>
                    <Link to={amateurPaths.reeks(t.reeks_id)}>{reeksLabel(t)}</Link>
                  </td>
                  <td className="num">
                    {t.positie != null ? (
                      <span title={`${t.punten} punten na ${t.gespeeld} wedstrijden`}>
                        {t.positie}
                        <span className="muted">/{t.ploegen_in_reeks}</span>
                      </span>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                  <td>{t.jeugdlabel ? <YouthLabel label={t.jeugdlabel} /> : <span className="muted">-</span>}</td>
                  <td className="num">{t.aantal_ploegen ?? "-"}</td>
                  <td className="num">{t.jeugdploegen ?? "-"}</td>
                  <td className="num">{t.vrouwenploegen || "-"}</td>
                </tr>
              ))}
              {sort.sorted.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Geen ploegen voor deze filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function YouthLabel({ label }: { label: string }) {
  const stars = /^(\d) ster/.exec(label);
  if (stars) {
    const n = Number(stars[1]);
    return (
      <span className="amateur-stars" title={`Jeugdlabel: ${label}`}>
        {"★".repeat(n)}
        <span className="off">{"★".repeat(Math.max(0, 4 - n))}</span>
      </span>
    );
  }
  return <span className={/^Elite/.test(label) ? "amateur-youth elite" : "amateur-youth"}>{label}</span>;
}

/* ---------- Alle spelers (zoals Spelers zoeken bij de profs) ---------- */

const PLAYER_PAGE = 60;
const PLAYER_TEXT_SORTS = ["speler", "ploeg", "provincie"];

function fmt1(v: number | null | undefined, digits = 2): string {
  return v == null ? "-" : v.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function AmateurPlayersPage() {
  const teamsMeta = useLoad(getRbfaTeams, []);
  const reeksenMeta = useLoad(getRbfaReeksen, []);
  const [q, setQ] = usePageState("players-q", "");
  const [debouncedQ, setDebouncedQ] = usePageState("players-dq", "");
  const [provincie, setProvincie] = usePageState("players-provincie", "");
  const [niveau, setNiveau] = usePageState("players-niveau", "");
  const [regio, setRegio] = usePageState("players-regio", "");
  const [reeks, setReeks] = usePageState("players-reeks", "");
  const [rol, setRol] = usePageState("players-rol", "");
  const [minMin, setMinMin] = usePageState("players-minmin", 0);
  const [age, setAge] = usePageState("players-age", "");
  const sorting = useSortState(PLAYER_TEXT_SORTS, [], [{ field: "doelpunten", order: "desc" }], "players-sort");
  const sort = sortParam(sorting.active);

  // geladen rijen ("Meer spelers laden" inbegrepen) blijven bewaard voor "terug"
  const [rows, setRows] = usePageState<RbfaPlayerRow[]>("players-rows", []);
  const [total, setTotal] = usePageState("players-total", 0);
  const [loadedKey, setLoadedKey] = usePageState("players-loaded", "");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const h = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(h);
  }, [q]);

  const filters: RbfaPlayerFilters = useMemo(
    () => {
      const [kind, n] = age.split(":");
      return {
        q: debouncedQ, provincie, niveau, regio, reeks_id: reeks, rol, min_minuten: minMin,
        min_leeftijd: kind === "min" ? Number(n) : 0,
        max_leeftijd: kind === "max" ? Number(n) : 0,
      };
    },
    [debouncedQ, provincie, niveau, regio, reeks, rol, minMin, age],
  );
  const queryKey = JSON.stringify([filters, sort]);

  useEffect(() => {
    // Rijen horen al bij deze filters (na "terug" of een refresh): meteen tonen, zodat de
    // scrollhoogte klopt, en stil vernieuwen met evenveel rijen (de data kan intussen
    // veranderd zijn, bv. nieuwe geboortedata).
    if (loadedKey === queryKey && rows.length > 0) {
      setLoading(false);
      let alive = true;
      searchRbfaPlayers(filters, sort, Math.min(rows.length, 5000))
        .then((r) => {
          if (!alive) return;
          setRows(r.spelers);
          setTotal(r.total);
        })
        .catch(() => {
          /* bewaarde rijen blijven staan */
        });
      return () => {
        alive = false;
      };
    }
    let alive = true;
    setLoading(true);
    setError(null);
    searchRbfaPlayers(filters, sort, PLAYER_PAGE)
      .then((r) => {
        if (!alive) return;
        setRows(r.spelers);
        setTotal(r.total);
        setLoadedKey(queryKey);
      })
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey]);

  function loadMore() {
    setLoadingMore(true);
    searchRbfaPlayers(filters, sort, PLAYER_PAGE, rows.length)
      .then((r) => setRows((cur) => [...cur, ...r.spelers]))
      .catch((e) => setError(String(e)))
      .finally(() => setLoadingMore(false));
  }

  async function exportAll() {
    setExporting(true);
    try {
      const all = await searchRbfaPlayers(filters, sort, 5000);
      downloadXlsx("amateur-spelers.xlsx", all.spelers, [
        { header: "Speler", value: (p) => p.speler },
        { header: "Geboortedatum", value: (p) => p.geboortedatum },
        { header: "Leeftijd", value: (p) => p.leeftijd },
        { header: "Geboortedatum zeker", value: (p) => (p.leeftijd == null ? null : p.tm_zeker ? "ja" : "enkel op naam") },
        { header: "Ploeg", value: (p) => p.ploeg },
        { header: "Reeks", value: (p) => reeksLabel(p) },
        { header: "Niveau", value: (p) => p.niveau },
        { header: "Provincie", value: (p) => p.provincie },
        { header: "Stand ploeg", value: (p) => p.positie },
        { header: "Wedstrijden", value: (p) => p.gespeeld },
        { header: "Basis", value: (p) => p.basis },
        { header: "Ingevallen", value: (p) => p.ingevallen },
        { header: "Minuten", value: (p) => p.minuten },
        { header: "Speeltijd %", value: (p) => (p.speeltijd_pct != null ? Math.round(p.speeltijd_pct) : null) },
        { header: "Goals", value: (p) => p.doelpunten },
        { header: "Waarvan strafschop", value: (p) => p.penalties },
        { header: "Goals per 90", value: (p) => (p.goals_per90 != null ? Number(p.goals_per90.toFixed(2)) : null) },
        { header: "Minuten per goal", value: (p) => (p.min_per_goal != null ? Math.round(p.min_per_goal) : null) },
        { header: "Geel", value: (p) => p.geel },
        { header: "Rood", value: (p) => p.rood },
        { header: "Doelman (wedstr.)", value: (p) => p.keeper },
        { header: "Kapitein (wedstr.)", value: (p) => p.kapitein },
      ]);
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }

  const teams = teamsMeta.data?.ploegen ?? [];
  const provinces = PROVINCE_ORDER.filter((p) => teams.some((t) => t.provincie === p));
  const levels = [...new Map(teams.map((t) => [t.niveau, t.rang ?? 9])).entries()].sort((a, b) => a[1] - b[1]).map(([n]) => n);
  const regions = [...new Set(teams.map((t) => t.regio))].sort(
    (a, b) => (REGIONS_ORDER.indexOf(a) + 1 || 99) - (REGIONS_ORDER.indexOf(b) + 1 || 99),
  );
  const reeksOptions = (reeksenMeta.data?.reeksen ?? [])
    .filter((r) => (!niveau || r.niveau === niveau) && (!regio || r.regio === regio))
    .sort((a, b) => (a.rang ?? 9) - (b.rang ?? 9) || reeksLabel(a).localeCompare(reeksLabel(b)));
  const anyFilter = q || provincie || niveau || regio || reeks || rol || minMin || age;

  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="spelers" />
      </div>
      <p className="subtitle">
        Alle spelers uit de amateurreeksen met hun seizoenscijfers. Filter op provincie, niveau, reeks, rol of leeftijd en
        sorteer op elke kolom; speeltijd = deel van de mogelijke minuten van zijn ploeg. Leeftijden komen van Transfermarkt
        (~ = enkel op naam gekoppeld).
      </p>

      <div className="filter-toolbar amateur-team-filters">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek speler of ploeg..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <FilterSelect label="Alle provincies" value={provincie} onChange={setProvincie} options={provinces.map((p) => ({ value: p, label: p }))} />
        <FilterSelect
          label="Alle niveaus"
          value={niveau}
          onChange={(v) => {
            setNiveau(v);
            setReeks("");
          }}
          options={levels.map((l) => ({ value: l, label: l }))}
        />
        <FilterSelect
          label="Alle regio's"
          value={regio}
          onChange={(v) => {
            setRegio(v);
            setReeks("");
          }}
          options={regions.map((r) => ({ value: r, label: REGIO_NL[r] ?? r }))}
        />
        <FilterSelect
          label="Alle reeksen"
          value={reeks}
          onChange={setReeks}
          options={reeksOptions.map((r) => ({ value: r.reeks_id, label: reeksLabel(r) }))}
        />
        <FilterSelect
          label="Alle rollen"
          value={rol}
          onChange={setRol}
          options={[
            { value: "veld", label: "Veldspelers" },
            { value: "keeper", label: "Doelmannen" },
            { value: "kapitein", label: "Kapiteins" },
          ]}
        />
        <FilterSelect
          label="Elk aantal minuten"
          value={minMin ? String(minMin) : ""}
          onChange={(v) => setMinMin(Number(v) || 0)}
          options={[270, 450, 675, 900].map((m) => ({ value: String(m), label: `Min. ${m} minuten` }))}
        />
        <FilterSelect
          label="Alle leeftijden"
          value={age}
          onChange={setAge}
          options={[
            { value: "max:19", label: "U19 (max. 19)" },
            { value: "max:21", label: "U21 (max. 21)" },
            { value: "max:23", label: "U23 (max. 23)" },
            { value: "min:24", label: "24+" },
            { value: "min:30", label: "30+" },
          ]}
        />
        {anyFilter && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              setQ("");
              setProvincie("");
              setNiveau("");
              setRegio("");
              setReeks("");
              setRol("");
              setMinMin(0);
              setAge("");
            }}
          >
            Wis filters
          </button>
        )}
        <button
          type="button"
          className="filter-pill export-button"
          disabled={exporting || total === 0}
          onClick={exportAll}
          title={`Download ${Math.min(total, 5000).toLocaleString(LOCALE)} spelers met deze filters als Excel (.xlsx)`}
        >
          <Download size={14} />
          {exporting ? "Bezig..." : "Excel"}
        </button>
      </div>
      <div className="amateur-list-meta">
        <span className="muted">{loading ? "Laden..." : `${total.toLocaleString(LOCALE)} spelers`}</span>
        {sorting.chips()}
      </div>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <div className="table-wrap">
          <table className="data compact amateur-teams-table">
            <thead>
              <tr>
                {sorting.header("Speler", "speler")}
                {sorting.header("Lft.", "leeftijd", true, "Leeftijd (geboortedatum via Transfermarkt)")}
                {sorting.header("Ploeg", "ploeg")}
                {sorting.header("Niveau", "niveau", false, "Van hoogste (1e Afdeling) naar laagste klasse")}
                {sorting.header("Provincie", "provincie")}
                {sorting.header("Wedstr.", "gespeeld", true, "Gespeeld (basis + ingevallen)")}
                {sorting.header("Basis", "basis", true)}
                {sorting.header("Min.", "minuten", true)}
                {sorting.header("Speeltijd", "speeltijd", true, "Deel van alle minuten die zijn ploeg speelde")}
                {sorting.header("Goals", "doelpunten", true)}
                {sorting.header("Goals/90", "per90", true, "Doelpunten per 90 minuten (vanaf 270 minuten)")}
                {sorting.header("Min/goal", "minpergoal", true, "Minuten per doelpunt")}
                {sorting.header("Geel", "geel", true)}
                {sorting.header("Rood", "rood", true)}
              </tr>
            </thead>
            <tbody className={loading ? "loading-rows" : undefined}>
              {rows.map((p) => (
                <tr key={p.speler_key}>
                  <td>
                    <Link to={amateurPaths.player(p.speler_key)}>{p.speler}</Link>
                    {p.keeper > 0 && p.keeper * 2 >= p.gespeeld && <span className="amateur-tag" title={`${p.keeper}x als doelman`}>DM</span>}
                    {p.kapitein > 0 && <span className="amateur-tag" title={`${p.kapitein}x kapitein`}>C</span>}
                  </td>
                  <td className="num">
                    <AgeCell p={p} />
                  </td>
                  <td>
                    <TeamLink id={p.team_id} name={p.ploeg} logo={p.logo_url} size={18} />
                    {p.positie != null && <span className="muted amateur-pos"> ({p.positie}e)</span>}
                  </td>
                  <td>
                    <Link to={amateurPaths.reeks(p.reeks_id)} className="amateur-level" title={reeksLabel(p)}>
                      {p.niveau}
                    </Link>
                  </td>
                  <td className="muted">{p.provincie ?? "-"}</td>
                  <td className="num">{p.gespeeld}</td>
                  <td className="num">{p.basis}</td>
                  <td className="num">{p.minuten.toLocaleString(LOCALE)}</td>
                  <td className="num">
                    {p.speeltijd_pct != null ? (
                      <span className="amateur-share" title={`${Math.round(p.speeltijd_pct)}% van de mogelijke minuten`}>
                        <i style={{ width: `${p.speeltijd_pct}%` }} />
                        <span>{Math.round(p.speeltijd_pct)}%</span>
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td className="num">
                    <strong>{p.doelpunten}</strong>
                    {p.penalties > 0 && <span className="muted"> ({p.penalties} pen.)</span>}
                  </td>
                  <td className="num">{fmt1(p.goals_per90)}</td>
                  <td className="num">{p.min_per_goal != null ? Math.round(p.min_per_goal) : "-"}</td>
                  <td className="num">{p.geel || ""}</td>
                  <td className="num">{p.rood || ""}</td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    Geen spelers voor deze filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="amateur-load-more">
          {rows.length < total ? (
            <button type="button" className="filter-pill" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Laden..." : `Meer spelers laden (${rows.length.toLocaleString(LOCALE)} van ${total.toLocaleString(LOCALE)})`}
            </button>
          ) : (
            rows.length > PLAYER_PAGE && <span className="muted">Alle {total.toLocaleString(LOCALE)} spelers geladen</span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Trainers (T1) ---------- */

const ROLE_ORDER = ["T1", "T2", "T3", "Keeperstrainer", "TVJO"];

function PpwBadge({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="muted">-</span>;
  const cls = v >= 2 ? "ppg-high" : v >= 1.5 ? "ppg-good" : v >= 1 ? "ppg-mid" : "ppg-low";
  return <span className={`ppg-badge ${cls}`}>{v.toFixed(2)}</span>;
}

function WdlText({ t }: { t: { gewonnen: number; gelijk: number; verloren: number } }) {
  return (
    <span className="wdl">
      <span className="w">{t.gewonnen}</span>-<span>{t.gelijk}</span>-<span className="l">{t.verloren}</span>
    </span>
  );
}

const STATUS_LABEL: Record<RbfaTrainerStatus, string> = {
  actief: "Actief",
  andere_functie: "Andere functie",
  andere_ploeg: "Bij andere ploeg",
  gestopt: "Niet meer actief",
};

/** Korte functienaam voor de lijst: "Officiële Team Afgevaardigde" -> "AFG", "Keeperstrainer" -> "KT". */
function shortRole(f: string | null | undefined): string {
  if (!f) return "";
  if (/^T\d/.test(f)) return f.split(" ")[0];
  const known: Record<string, string> = { Keeperstrainer: "KT", TVJO: "TVJO", "Officiële Team Afgevaardigde": "AFG" };
  if (known[f]) return known[f];
  return f
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join("")
    .slice(0, 3);
}

/** Compacte status voor de lijst: "Actief", "Gestopt" of het logo van de (nieuwe) ploeg met de
    functie (ook bij dezelfde ploeg); details bij hover. */
function TrainerStatusCompact({ t }: { t: RbfaTrainerNow & { ploeg: string | null } }) {
  if (t.status === "actief" || t.status === "gestopt" || !t.nu_team_id)
    return (
      <span
        className={`trainer-status st-${t.status}`}
        title={
          t.status === "actief"
            ? `T1 van ${t.nu_ploeg ?? t.ploeg ?? ""}`
            : "Niet meer actief: geen T1 meer op het wedstrijdblad en geen andere functie"
        }
      >
        {t.status === "actief" ? "Actief" : "Gestopt"}
      </span>
    );
  return (
    <Link
      to={amateurPaths.team(t.nu_team_id)}
      className={`trainer-status-logo st-${t.status}`}
      title={`${t.nu_functie} bij ${t.nu_ploeg}`}
    >
      <Crest src={t.nu_logo} size={22} />
      <small>{shortRole(t.nu_functie)}</small>
    </Link>
  );
}

/** Huidige status van een trainer: actief bij zijn ploeg, andere functie, bij een andere ploeg (met logo) of gestopt. */
function TrainerStatus({ t, long = false }: { t: Partial<RbfaTrainerNow>; long?: boolean }) {
  if (!t.status) return null;
  const badge = <span className={`trainer-status st-${t.status}`}>{STATUS_LABEL[t.status]}</span>;
  if (t.status === "gestopt" || !t.nu_team_id) return badge;
  if (t.status === "actief" && !long) return badge;
  return (
    <span className="trainer-status-wrap">
      {badge}
      <Link to={amateurPaths.team(t.nu_team_id)} className="trainer-now-team" title={t.nu_ploeg ?? undefined}>
        <Crest src={t.nu_logo} size={18} />
        <span>{t.status === "actief" ? `T1 van ${t.nu_ploeg}` : `${t.nu_functie} bij ${t.nu_ploeg}`}</span>
      </Link>
    </span>
  );
}

const shortDate = (iso: string | null | undefined) => (iso ? DAY.format(new Date(iso)) : "-");

/** Staf van een ploeg + de T1's van dit seizoen. */
function StaffPanel({
  staf,
  hist,
}: {
  staf: RbfaStaffMember[];
  hist: { naam: string; trainer_key: string; wedstrijden: number; gewonnen: number; gelijk: number; verloren: number; ppw: number | null; eerste: string | null; laatste: string | null }[];
}) {
  const sorted = [...staf].sort(
    (a, b) =>
      (ROLE_ORDER.indexOf(a.hoofdfunctie) + 1 || 99) - (ROLE_ORDER.indexOf(b.hoofdfunctie) + 1 || 99) ||
      a.hoofdfunctie.localeCompare(b.hoofdfunctie) ||
      a.naam.localeCompare(b.naam),
  );
  return (
    <div className="susp-wrap">
      {hist.length > 0 && (
        <div className="card">
          <h3 className="card-title">T1 dit seizoen</h3>
          <table className="data compact">
            <thead>
              <tr>
                <th>Trainer</th>
                <th className="num">Wed.</th>
                <th>W-G-V</th>
                <th className="num">Ptn/wed.</th>
                <th>Periode</th>
              </tr>
            </thead>
            <tbody>
              {hist.map((h) => (
                <tr key={h.trainer_key}>
                  <td>
                    <Link to={amateurPaths.trainer(h.trainer_key)}>
                      <strong>{h.naam}</strong>
                    </Link>
                  </td>
                  <td className="num">{h.wedstrijden}</td>
                  <td>
                    <WdlText t={h} />
                  </td>
                  <td className="num">
                    <PpwBadge v={h.ppw} />
                  </td>
                  <td className="muted">{`${shortDate(h.eerste)} - ${shortDate(h.laatste)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card">
        <h3 className="card-title">Staf</h3>
        <table className="data compact">
          <thead>
            <tr>
              <th>Naam</th>
              <th>Functie</th>
              <th>Alle functies</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((m) => (
              <tr key={`${m.trainer_key}-${m.hoofdfunctie}`}>
                <td>{m.heeft_pagina ? <Link to={amateurPaths.trainer(m.trainer_key)}>{m.naam}</Link> : m.naam}</td>
                <td>
                  <span className="amateur-level">{m.hoofdfunctie}</span>
                </td>
                <td className="muted">{m.alle_functies && m.alle_functies !== m.hoofdfunctie ? m.alle_functies : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted susp-note">Staf volgens de RBFA-clubgegevens; de T1 per wedstrijd komt van de wedstrijdbladen.</p>
      </div>
    </div>
  );
}

/** "3e Provinciale" -> "3e Prov.", "1e Afdeling" -> "1e Afd." */
const shortLevel = (n: string) => n.replace("Provinciale", "Prov.").replace("Afdeling", "Afd.");

const STATUS_ORDER: RbfaTrainerStatus[] = ["actief", "andere_ploeg", "andere_functie", "gestopt"];

const TRAINER_KEYS: SortKeys<RbfaTrainerRow> = {
  naam: (t) => t.naam,
  status: (t) => STATUS_ORDER.indexOf(t.status),
  provincie: (t) => t.provincie,
  ploeg: (t) => t.ploeg,
  niveau: (t) => t.rang,
  wedstrijden: (t) => t.wedstrijden,
  ppw: (t) => t.ppw,
  winst: (t) => t.winst_pct,
  voor: (t) => t.voor_pw,
  tegen: (t) => t.tegen_pw,
  clean: (t) => (t.wedstrijden ? t.clean_sheets / t.wedstrijden : null),
};

export function AmateurTrainersPage() {
  const { data, error } = useLoad(getRbfaTrainers, []);
  const [q, setQ] = usePageState("trainers-q", "");
  const [niveau, setNiveau] = usePageState("trainers-niveau", "");
  const [minWed, setMinWed] = usePageState("trainers-min", "5");
  const [status, setStatus] = usePageState("trainers-status", "");
  const [provincie, setProvincie] = usePageState("trainers-provincie", "");
  const [regio, setRegio] = usePageState("trainers-regio", "");
  const [reeks, setReeks] = usePageState("trainers-reeks", "");
  const [meerdere, setMeerdere] = usePageState("trainers-meerdere", false);
  const all = useMemo(() => data?.trainers ?? [], [data]);
  const matches = (r: RbfaTrainerRow, skip?: string) => {
    const t = q.trim().toLowerCase();
    return (
      r.wedstrijden >= Number(minWed) &&
      (skip === "status" || !status || r.status === status) &&
      (skip === "provincie" || !provincie || r.provincie === provincie) &&
      (skip === "regio" || !regio || r.regio === regio) &&
      (skip === "niveau" || !niveau || r.niveau === niveau) &&
      (skip === "reeks" || !reeks || r.reeks_id === reeks) &&
      (!meerdere || r.ploegen > 1) &&
      (!t || `${r.naam} ${r.ploeg ?? ""} ${r.nu_ploeg ?? ""}`.toLowerCase().includes(t))
    );
  };
  const filtered = useMemo(() => all.filter((r) => matches(r)), [all, q, niveau, minWed, status, provincie, regio, reeks, meerdere]);
  // aantallen per filterwaarde, rekening houdend met de andere filters
  const counts = (field: "status" | "provincie" | "regio" | "niveau" | "reeks", key: (r: RbfaTrainerRow) => string | null) => {
    const m = new Map<string, number>();
    for (const r of all) {
      const k = key(r);
      if (k && matches(r, field)) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const anyFilter = q || niveau || status || provincie || regio || reeks || meerdere || minWed !== "5";
  function exportXlsx() {
    downloadXlsx("amateur-trainers.xlsx", sort.sorted, [
      { header: "Trainer", value: (t) => t.naam },
      { header: "Status", value: (t) => STATUS_LABEL[t.status] },
      { header: "Nu bij", value: (t) => (t.nu_ploeg ? `${t.nu_functie} ${t.nu_ploeg}` : null) },
      { header: "Ploeg", value: (t) => t.ploeg },
      { header: "Provincie", value: (t) => t.provincie },
      { header: "Niveau", value: (t) => t.niveau },
      { header: "Reeks", value: (t) => (t.reeks ? reeksLabel({ reeks: t.reeks }) : null) },
      { header: "Wedstrijden", value: (t) => t.wedstrijden },
      { header: "Gewonnen", value: (t) => t.gewonnen },
      { header: "Gelijk", value: (t) => t.gelijk },
      { header: "Verloren", value: (t) => t.verloren },
      { header: "Punten per wedstrijd", value: (t) => t.ppw },
      { header: "Winst %", value: (t) => t.winst_pct },
      { header: "Goals voor per wedstrijd", value: (t) => t.voor_pw },
      { header: "Goals tegen per wedstrijd", value: (t) => t.tegen_pw },
      { header: "Clean sheets", value: (t) => t.clean_sheets },
    ]);
  }
  const sort = useSortable(filtered, TRAINER_KEYS, {
    textFields: ["naam", "ploeg"],
    defaults: [{ field: "ppw", order: "desc" }],
    memoryKey: "trainers-sort",
  });
  const rankOf = (niv: string) => all.find((r) => r.niveau === niv)?.rang ?? 9;
  const levels = [...counts("niveau", (r) => r.niveau)].sort((a, b) => rankOf(a[0]) - rankOf(b[0]));
  const statuses = counts("status", (r) => r.status);
  const provinces = counts("provincie", (r) => r.provincie);
  const regions = counts("regio", (r) => r.regio);
  const reeksNames = new Map(all.filter((r) => r.reeks_id).map((r) => [r.reeks_id!, r]));
  const series = [...counts("reeks", (r) => r.reeks_id)].sort(
    (a, b) =>
      (reeksNames.get(a[0])?.rang ?? 9) - (reeksNames.get(b[0])?.rang ?? 9) ||
      reeksLabel({ reeks: reeksNames.get(a[0])?.reeks ?? "" }).localeCompare(reeksLabel({ reeks: reeksNames.get(b[0])?.reeks ?? "" })),
  );

  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  return (
    <div className="page-wide">
      <div className="amateur-title-row">
        <h1>Amateurvoetbal België</h1>
        <AmateurViewToggle active="trainers" />
      </div>
      <p className="subtitle">
        Alle T1's van dit seizoen met hun punten per wedstrijd, volgens de wedstrijdbladen. Bij een trainerswissel telt
        elke wedstrijd voor de trainer die op het wedstrijdblad stond.
      </p>
      <div className="filter-toolbar amateur-team-filters">
        <label className="filter-search">
          <Search size={16} />
          <input type="search" placeholder="Zoek trainer of ploeg..." value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <FilterSelect
          label="Elke status"
          value={status}
          onChange={setStatus}
          options={STATUS_ORDER.filter((v) => statuses.has(v)).map((v) => ({ value: v, label: STATUS_LABEL[v], count: statuses.get(v) }))}
        />
        <FilterSelect
          label="Alle provincies"
          value={provincie}
          onChange={setProvincie}
          options={[...provinces].sort((a, b) => a[0].localeCompare(b[0])).map(([v, n]) => ({ value: v, label: v, count: n }))}
        />
        <FilterSelect
          label="Alle regio's"
          value={regio}
          onChange={setRegio}
          options={[...regions]
            .sort((a, b) => (REGIONS_ORDER.indexOf(a[0]) + 1 || 99) - (REGIONS_ORDER.indexOf(b[0]) + 1 || 99))
            .map(([v, n]) => ({ value: v, label: REGIO_NL[v] ?? v, count: n }))}
        />
        <FilterSelect
          label="Alle niveaus"
          value={niveau}
          onChange={(v) => {
            setNiveau(v);
            setReeks("");
          }}
          options={levels.map(([v, n]) => ({ value: v, label: v, count: n }))}
        />
        <FilterSelect
          label="Alle reeksen"
          value={reeks}
          onChange={setReeks}
          options={series.map(([v, n]) => ({ value: v, label: reeksLabel({ reeks: reeksNames.get(v)?.reeks ?? v }), count: n }))}
        />
        <select className="result-country" value={minWed} onChange={(e) => setMinWed(e.target.value)} aria-label="Minimum wedstrijden">
          {["1", "3", "5", "10"].map((n) => (
            <option key={n} value={n}>{`Min. ${n} wedstrijden`}</option>
          ))}
        </select>
        <label className="amateur-check">
          <input type="checkbox" checked={meerdere} onChange={(e) => setMeerdere(e.target.checked)} />
          T1 bij meerdere ploegen
        </label>
        {anyFilter && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              setQ("");
              setNiveau("");
              setStatus("");
              setProvincie("");
              setRegio("");
              setReeks("");
              setMeerdere(false);
              setMinWed("5");
            }}
          >
            Wis filters
          </button>
        )}
        <button type="button" className="filter-pill export-button" onClick={exportXlsx} title="Deze lijst (met filters en sortering) als Excel (.xlsx)">
          <Download size={14} />
          Excel
        </button>
      </div>
      <div className="amateur-list-meta">
        <span className="muted">{`${sort.sorted.length} trainers`}</span>
        {sort.chips()}
      </div>
      <div className="card">
        <div className="table-wrap">
          <table className="data compact trainers-table">
            <thead>
              <tr>
                {sort.header("Trainer", "naam")}
                {sort.header("Status", "status", false, "Actief = T1 op het laatste wedstrijdblad van zijn ploeg; een logo = nu bij die ploeg (hover voor de functie)")}
                {sort.header("Ploeg", "ploeg")}
                {sort.header("Niveau", "niveau", false, "Sorteert van hoogste (1e Afdeling) naar laagste klasse")}
                {sort.header("Wed.", "wedstrijden", true)}
                <th>W-G-V</th>
                {sort.header("Ptn/wed.", "ppw", true, "Punten per wedstrijd (3 voor winst, 1 voor gelijk)")}
                {sort.header("Winst %", "winst", true)}
                {sort.header("Voor", "voor", true, "Doelpunten voor per wedstrijd")}
                {sort.header("Tegen", "tegen", true, "Doelpunten tegen per wedstrijd")}
                {sort.header("CS", "clean", true, "Clean sheets: percentage wedstrijden zonder tegengoal")}
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((t) => (
                <tr key={`${t.trainer_key}-${t.team_id}`}>
                  <td>
                    <Link to={amateurPaths.trainer(t.trainer_key)}>
                      <strong>{t.naam}</strong>
                    </Link>
                    {t.ploegen > 1 && <small className="muted trainer-multi">{`${t.ploegen} ploegen`}</small>}
                  </td>
                  <td className="trainer-status-cell">
                    <TrainerStatusCompact t={t} />
                  </td>
                  <td className="trainer-team-cell">
                    {t.ploeg ? (
                      <span title={[t.ploeg, t.provincie].filter(Boolean).join(" · ")}>
                        <TeamLink id={t.team_id} name={t.ploeg} logo={t.logo_url} size={18} />
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td>{t.niveau ? <span className="amateur-level" title={t.reeks ? reeksLabel({ reeks: t.reeks }) : undefined}>{shortLevel(t.niveau)}</span> : "-"}</td>
                  <td className="num">{t.wedstrijden}</td>
                  <td>
                    <WdlText t={t} />
                  </td>
                  <td className="num">
                    <PpwBadge v={t.ppw} />
                  </td>
                  <td className="num">{t.winst_pct != null ? `${t.winst_pct}%` : "-"}</td>
                  <td className="num">{t.voor_pw?.toFixed(2) ?? "-"}</td>
                  <td className="num">{t.tegen_pw?.toFixed(2) ?? "-"}</td>
                  <td className="num">{t.wedstrijden ? `${Math.round((100 * t.clean_sheets) / t.wedstrijden)}%` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const RESULT_SHORT = { W: "W", D: "G", L: "V" } as const;

/** Verhouding winst/gelijk/verlies als dun gestapeld balkje. */
function WdlBar({ t }: { t: { gewonnen: number; gelijk: number; verloren: number } }) {
  const n = t.gewonnen + t.gelijk + t.verloren;
  if (!n) return null;
  return (
    <div className="wdl-bar" aria-hidden="true">
      {t.gewonnen > 0 && <span className="w" style={{ flexGrow: t.gewonnen }} />}
      {t.gelijk > 0 && <span className="d" style={{ flexGrow: t.gelijk }} />}
      {t.verloren > 0 && <span className="l" style={{ flexGrow: t.verloren }} />}
    </div>
  );
}

/** Eén wedstrijd van de trainer als uitslagregel: thuisploeg links, uitploeg rechts, zijn ploeg vet. */
function TrainerMatchRow({ m }: { m: RbfaTrainerMatch }) {
  const d = m.aftrap ? new Date(m.aftrap) : null;
  const own = (
    <span className="tm-own">
      <Crest src={m.logo_url} size={20} />
      <span className="result-team-name">{m.ploeg}</span>
    </span>
  );
  const opp = (
    <span className="tm-opp">
      <Crest src={m.tegen_logo} size={20} />
      <span className="result-team-name">{m.tegenstander}</span>
    </span>
  );
  const [gh, ga] = m.thuis ? [m.voor, m.tegen] : [m.tegen, m.voor];
  return (
    <li>
      <Link className="tm-row" to={amateurPaths.match(m.match_id)} title="Bekijk de wedstrijd">
        <span className="result-date muted">{d ? DAY.format(d) : "-"}</span>
        <span className={`form-dot form-${m.uitslag}`}>{RESULT_SHORT[m.uitslag]}</span>
        <span className="tm-side right">{m.thuis ? own : opp}</span>
        <span className="result-score">{`${gh}-${ga}`}</span>
        <span className="tm-side">{m.thuis ? opp : own}</span>
      </Link>
    </li>
  );
}

function TrainerStintCard({ p, single }: { p: RbfaTrainerStint; single: boolean }) {
  return (
    <div className="card tstint">
      <div className="tstint-head">
        <Crest src={p.logo_url} size={40} />
        <div style={{ minWidth: 0 }}>
          <Link to={amateurPaths.team(p.team_id)} className="tstint-team">
            {p.ploeg}
          </Link>
          <div className="muted tstint-sub">
            {p.reeks_id && p.reeks ? <Link to={amateurPaths.reeks(p.reeks_id)}>{reeksLabel({ reeks: p.reeks })}</Link> : null}
            {p.positie ? ` · ${p.positie}e van ${p.aantal}` : ""}
          </div>
        </div>
        <span className={`trainer-status ${p.huidig ? "st-actief" : "st-gestopt"}`}>{p.huidig ? "Huidige T1" : "Vertrokken"}</span>
      </div>
      <div className="tstint-stats">
        <div>
          <div className="tstint-label">Ptn/wed.</div>
          <PpwBadge v={p.ppw} />
        </div>
        <div>
          <div className="tstint-label">Wedstrijden</div>
          <strong>{p.wedstrijden}</strong>
        </div>
        <div>
          <div className="tstint-label">W-G-V</div>
          <WdlText t={p} />
        </div>
        <div>
          <div className="tstint-label">Doelpunten</div>
          <strong>{`${p.voor}-${p.tegen}`}</strong>
        </div>
      </div>
      <WdlBar t={p} />
      <div className="tstint-foot muted">
        <span>{`${shortDate(p.eerste)} - ${shortDate(p.laatste)}`}</span>
        {p.wed_anderen > 0 && (
          <span title="Dezelfde ploeg dit seizoen onder een andere T1">
            {"Ploeg onder andere T1: "}
            <PpwBadge v={p.ppw_anderen} />
            {` in ${p.wed_anderen} wed.`}
          </span>
        )}
        {!single && (p.geel ?? 0) + (p.rood ?? 0) > 0 && (
          <span className="preview-cards">
            <CardIcon card="Yellow" /> {p.geel ?? 0} <CardIcon card="Red" /> {p.rood ?? 0}
          </span>
        )}
      </div>
    </div>
  );
}

export function AmateurTrainerPage() {
  const { trainerKey = "" } = useParams();
  const { data, error } = useLoad(() => getRbfaTrainer(trainerKey), [trainerKey]);
  const [shown, setShown] = useState(15);
  if (error) return <div className="page-wide"><p className="error">{error}</p></div>;
  if (!data) return <Loading />;
  const t = data.totaal;
  const tr = data.trainer;
  const last =
    data.ploegen.find((p) => p.team_id === tr.laatste_team_id) ?? data.ploegen.find((p) => p.huidig) ?? data.ploegen[0];
  const heroLogo = tr.status && tr.status !== "gestopt" && tr.nu_logo ? tr.nu_logo : last?.logo_url;
  const kaarten = data.ploegen.reduce((a, p) => [a[0] + (p.geel ?? 0), a[1] + (p.rood ?? 0)], [0, 0]);
  const chrono = [...data.wedstrijden].reverse();
  return (
    <div className="page-wide">
      <BackLink fallback={amateurPaths.trainers}>Terug</BackLink>
      <div className="profile-hero">
        {heroLogo && <img className="crest-lg amateur-crest-lg" src={heroLogo} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{tr.naam}</h1>
          <div className="club-hero-meta amateur-chips">
            <TrainerStatus t={tr} long />
          </div>
          {last && (
            <div className="club-hero-meta amateur-chips" style={{ marginTop: 6 }}>
              {/* bij een actieve T1 staat de ploeg al in de status erboven */}
              {tr.status !== "actief" && (
                <>
                  <span className="muted">Laatst T1 van</span>
                  <Link className="meta-chip" to={amateurPaths.team(last.team_id)}>
                    <Crest src={last.logo_url} size={16} />
                    {last.ploeg}
                  </Link>
                </>
              )}
              {last.reeks_id && last.reeks && (
                <Link className="meta-chip" to={amateurPaths.reeks(last.reeks_id)}>
                  {reeksLabel({ reeks: last.reeks })}
                  {last.niveau ? ` · ${last.niveau}` : ""}
                </Link>
              )}
              {data.ploegen.length > 1 && <span className="meta-chip">{`T1 van ${data.ploegen.length} ploegen dit seizoen`}</span>}
            </div>
          )}
        </div>
      </div>

      {t && (
        <div className="stat-grid" style={{ marginBottom: 22 }}>
          <Tile icon={<Trophy size={13} />} label="Punten per wedstrijd">
            <PpwBadge v={t.ppw} />
            <div className="muted tile-sub">{`${t.wedstrijden} wedstrijden · ${t.winst_pct ?? 0}% gewonnen`}</div>
          </Tile>
          <Tile icon={<CalendarDays size={13} />} label="Winst / gelijk / verlies">
            <WdlText t={t} />
            <WdlBar t={t} />
          </Tile>
          <Tile icon={<Goal size={13} />} label="Doelpunten">
            {`${t.voor}-${t.tegen}`}
            <div className="muted tile-sub">{`${t.voor_pw?.toFixed(2)} voor en ${t.tegen_pw?.toFixed(2)} tegen per wedstrijd · ${t.clean_sheets} clean sheets`}</div>
          </Tile>
          <Tile icon={<Shield size={13} />} label="Thuis / uit">
            <span className="tsplit">
              <span>
                <small className="muted">Thuis</small> <PpwBadge v={data.thuis?.ppw} />
              </span>
              <span>
                <small className="muted">Uit</small> <PpwBadge v={data.uit?.ppw} />
              </span>
            </span>
            <div className="muted tile-sub">
              {`${data.thuis?.wedstrijden ?? 0} thuis · ${data.uit?.wedstrijden ?? 0} uit · kaarten T1: `}
              <span className="preview-cards">
                <CardIcon card="Yellow" /> {kaarten[0]} <CardIcon card="Red" /> {kaarten[1]}
              </span>
            </div>
          </Tile>
        </div>
      )}

      {chrono.length > 0 && (
        <div className="card">
          <h3 className="card-title">Resultaten dit seizoen</h3>
          <div className="tresults">
            {chrono.map((m) => (
              <Link
                key={m.match_id}
                to={amateurPaths.match(m.match_id)}
                className={`form-dot form-${m.uitslag}`}
                title={`${m.aftrap ? DAY.format(new Date(m.aftrap)) : ""} · ${m.ploeg} ${m.thuis ? "vs" : "@"} ${m.tegenstander}: ${m.voor}-${m.tegen}`}
              >
                {RESULT_SHORT[m.uitslag]}
              </Link>
            ))}
          </div>
          <div className="muted tresults-note">Oudste links, meest recente rechts; bij hover de wedstrijd.</div>
        </div>
      )}

      {data.ploegen.length > 0 && (
        <>
          <h3 className="tstint-title">{data.ploegen.length > 1 ? "Per ploeg" : "Ploeg"}</h3>
          <div className="tstint-grid">
            {data.ploegen.map((p) => (
              <TrainerStintCard key={p.team_id} p={p} single={data.ploegen.length === 1} />
            ))}
          </div>
        </>
      )}

      {data.wedstrijden.length > 0 && (
        <div className="card">
          <h3 className="card-title">{`Wedstrijden als T1 (${data.wedstrijden.length})`}</h3>
          <ul className="tm-list">
            {data.wedstrijden.slice(0, shown).map((m) => (
              <TrainerMatchRow key={m.match_id} m={m} />
            ))}
          </ul>
          {shown < data.wedstrijden.length && (
            <button type="button" className="filter-pill" onClick={() => setShown((n) => n + 40)}>
              Meer wedstrijden
            </button>
          )}
        </div>
      )}

      {data.functies.length > 0 && (
        <div className="card">
          <h3 className="card-title">Op de staflijst van de club</h3>
          <div className="trainer-roles">
            {data.functies.map((f) => (
              <div key={`${f.team_id}-${f.hoofdfunctie}`} className="susp-risk-row">
                <span className="amateur-level">{f.hoofdfunctie}</span>
                <TeamLink id={f.team_id} name={f.ploeg ?? "-"} logo={f.logo_url} size={16} />
                {f.alle_functies && f.alle_functies !== f.hoofdfunctie && <span className="muted">{f.alle_functies}</span>}
              </div>
            ))}
          </div>
          <p className="muted susp-note">
            De staflijst van de club wordt niet altijd bijgewerkt; wie T1 is, komt van de wedstrijdbladen.
          </p>
        </div>
      )}
      <p className="muted susp-note" style={{ marginTop: 12 }}>
        De T1 per wedstrijd is afgeleid uit de wedstrijdbladen (wie wanneer T1 was en hoeveel wedstrijden); bij een
        interim midden in het seizoen kan een enkele wedstrijd bij de verkeerde T1 staan.
      </p>
    </div>
  );
}

const REEKS_TRAINER_KEYS: SortKeys<RbfaReeksTrainer> = {
  naam: (t) => t.naam,
  status: (t) => STATUS_ORDER.indexOf(t.status),
  ploeg: (t) => t.ploeg,
  stand: (t) => t.positie,
  wedstrijden: (t) => t.wedstrijden,
  ppw: (t) => t.ppw,
  voor: (t) => t.voor_pw,
  tegen: (t) => t.tegen_pw,
  eerste: (t) => t.eerste,
};

/** Tab Trainers op een reekspagina: T1's van de ploegen in de reeks. */
function ReeksTrainersPanel({ reeksId }: { reeksId: string }) {
  const { data, error } = useLoad(() => getRbfaReeksTrainers(reeksId), [reeksId]);
  const rows = useMemo(() => data?.trainers ?? [], [data]);
  const sort = useSortable(rows, REEKS_TRAINER_KEYS, {
    textFields: ["naam", "ploeg"],
    defaults: [
      { field: "stand", order: "asc" },
      { field: "wedstrijden", order: "desc" },
    ],
    memoryKey: "reeks-trainers-sort",
  });
  if (error) return <p className="error">{error}</p>;
  if (!data) return <div className="muted">Laden...</div>;
  return (
    <div className="card">
      <div className="reeks-trainers-head">
        {sort.chips()}
      </div>
      <div className="table-wrap">
        <table className="data compact trainers-table">
          <thead>
            <tr>
              {sort.header("Trainer", "naam")}
              {sort.header("Status", "status", false, "Actief = T1 op het laatste wedstrijdblad van zijn ploeg; een logo = nu bij die ploeg (hover voor de functie)")}
              {sort.header("Ploeg", "ploeg")}
              {sort.header("Stand", "stand", true)}
              {sort.header("Wed.", "wedstrijden", true)}
              <th>W-G-V</th>
              {sort.header("Ptn/wed.", "ppw", true, "Punten per wedstrijd (3 voor winst, 1 voor gelijk)")}
              {sort.header("Voor", "voor", true, "Doelpunten voor per wedstrijd")}
              {sort.header("Tegen", "tegen", true, "Doelpunten tegen per wedstrijd")}
              {sort.header("Periode", "eerste")}
            </tr>
          </thead>
          <tbody>
            {sort.sorted.map((t) => (
              <tr key={`${t.trainer_key}-${t.team_id}`}>
                <td>
                  <Link to={amateurPaths.trainer(t.trainer_key)}>
                    <strong>{t.naam}</strong>
                  </Link>
                </td>
                <td className="trainer-status-cell">
                  <TrainerStatusCompact t={t} />
                </td>
                <td className="trainer-team-cell">
                  {t.ploeg ? <TeamLink id={t.team_id} name={t.ploeg} logo={t.logo_url} size={18} /> : "-"}
                </td>
                <td className="num">{t.positie ?? "-"}</td>
                <td className="num">{t.wedstrijden ?? "-"}</td>
                <td>
                  <WdlText t={t} />
                </td>
                <td className="num">
                  <PpwBadge v={t.ppw} />
                </td>
                <td className="num">{t.voor_pw?.toFixed(2) ?? "-"}</td>
                <td className="num">{t.tegen_pw?.toFixed(2) ?? "-"}</td>
                <td className="muted">{`${shortDate(t.eerste)} - ${shortDate(t.laatste)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- Seizoensverloop van een speler ---------- */

type SeasonItem = {
  match_id: number;
  aftrap: string | null;
  tegen: string;
  thuis: boolean;
  voor: number | null;
  tegen_goals: number | null;
  /** null = niet op het wedstrijdblad */
  minuten: number | null;
  basis: boolean;
  in_minuut: number | null;
  uit_minuut: number | null;
  goals: number;
  eigen_goals: number;
  geel: number;
  rood: number;
};

/** Speeltijd per wedstrijd (staafjes, 0-90'), met doelpunten en kaarten erboven. Eén kolom per
    gespeelde wedstrijd van zijn ploeg, ook als hij niet op het wedstrijdblad stond. */
function SeasonChart({
  matches,
  missed,
  teamId,
}: {
  matches: RbfaPlayerMatch[];
  missed: NonNullable<Awaited<ReturnType<typeof getRbfaPlayer>>["niet_in_selectie"]>;
  teamId: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const items: SeasonItem[] = useMemo(() => {
    const played = matches
      .filter((m) => m.status === "gespeeld")
      .map((m) => {
        const home = m.thuis_team_id === teamId;
        return {
          match_id: m.match_id,
          aftrap: m.aftrap,
          tegen: home ? m.uitploeg : m.thuisploeg,
          thuis: home,
          voor: home ? m.goals_thuis : m.goals_uit,
          tegen_goals: home ? m.goals_uit : m.goals_thuis,
          minuten: m.minuten ?? 0,
          basis: !!m.basis,
          in_minuut: m.in_minuut ?? null,
          uit_minuut: m.uit_minuut ?? null,
          goals: (m.goals ?? 0) + (m.penalties ?? 0),
          eigen_goals: m.eigen_goals ?? 0,
          geel: m.geel ?? 0,
          rood: m.rood ?? 0,
        };
      });
    const absent = missed.map((m) => {
      const home = m.thuis_team_id === teamId;
      return {
        match_id: m.match_id,
        aftrap: m.aftrap,
        tegen: home ? m.uitploeg : m.thuisploeg,
        thuis: home,
        voor: home ? m.goals_thuis : m.goals_uit,
        tegen_goals: home ? m.goals_uit : m.goals_thuis,
        minuten: null,
        basis: false,
        in_minuut: null,
        uit_minuut: null,
        goals: 0,
        eigen_goals: 0,
        geel: 0,
        rood: 0,
      };
    });
    return [...played, ...absent].sort((a, b) => (a.aftrap ?? "").localeCompare(b.aftrap ?? ""));
  }, [matches, missed, teamId]);
  if (items.length === 0) return null;
  const max = Math.max(90, ...items.map((i) => i.minuten ?? 0));
  const months = items.map((i, idx) => {
    const d = i.aftrap ? new Date(i.aftrap) : null;
    const prev = idx > 0 && items[idx - 1].aftrap ? new Date(items[idx - 1].aftrap!) : null;
    return d && (!prev || prev.getMonth() !== d.getMonth()) ? MONTH.format(d) : null;
  });
  const h = hover != null ? items[hover] : null;
  const desc = (i: SeasonItem) =>
    i.minuten == null
      ? "Niet in de selectie"
      : i.minuten === 0
        ? "Op de bank, niet ingevallen"
        : i.basis
          ? i.uit_minuut != null
            ? `Basis, gewisseld in minuut ${i.uit_minuut}`
            : "Volledige wedstrijd (basis)"
          : `Ingevallen in minuut ${i.in_minuut ?? "?"}`;
  return (
    <div className="card season-chart-card">
      <h3 className="card-title">Seizoensverloop</h3>
      <div className="psc" onMouseLeave={() => setHover(null)}>
        <div className="psc-axis" aria-hidden="true">
          <span style={{ bottom: "100%" }}>{`${max}'`}</span>
          <span style={{ bottom: `${(45 / max) * 100}%` }}>45'</span>
          <span style={{ bottom: 0 }}>0'</span>
        </div>
        <div className="psc-area">
          <div className="psc-icons-row">
            {items.map((i, idx) => (
              <div key={i.match_id} className={`psc-icons${hover === idx ? " hover" : ""}`}>
                {i.rood > 0 && <span className="psc-card r" />}
                {i.geel > 0 && Array.from({ length: Math.min(i.geel, 2) }, (_, k) => <span key={k} className="psc-card y" />)}
                {i.eigen_goals > 0 && <SoccerBall size={11} own />}
                {i.goals > 3 ? (
                  <span className="psc-goal-n">
                    <SoccerBall size={11} />
                    {i.goals}
                  </span>
                ) : (
                  Array.from({ length: i.goals }, (_, k) => <SoccerBall key={k} size={11} />)
                )}
              </div>
            ))}
          </div>
          <div className="psc-plot">
            <div className="psc-grid" style={{ bottom: `${(45 / max) * 100}%` }} />
            <div className="psc-grid" style={{ bottom: `${(90 / max) * 100}%` }} />
            {items.map((i, idx) => (
              <Link
                key={i.match_id}
                to={amateurPaths.match(i.match_id)}
                className={`psc-col${hover === idx ? " hover" : ""}`}
                onMouseEnter={() => setHover(idx)}
                onFocus={() => setHover(idx)}
                aria-label={`${i.aftrap ? DAY.format(new Date(i.aftrap)) : ""} ${i.tegen}: ${desc(i)}`}
              >
                {i.minuten == null ? (
                  <span className="psc-absent" />
                ) : i.minuten === 0 ? (
                  <span className="psc-bench" />
                ) : (
                  <span className={`psc-bar${i.basis ? "" : " sub"}`} style={{ height: `${(i.minuten / max) * 100}%` }} />
                )}
              </Link>
            ))}
          </div>
          <div className="psc-x" aria-hidden="true">
            {items.map((i, idx) => (
              <span key={i.match_id}>{months[idx] ?? ""}</span>
            ))}
          </div>
          {h && hover != null && (
            <div
              className="psc-tip"
              style={{ left: `${((hover + 0.5) / items.length) * 100}%` }}
              data-side={hover > items.length / 2 ? "left" : "right"}
            >
              <div className="psc-tip-head">
                <span className="muted">{h.aftrap ? DAY.format(new Date(h.aftrap)) : ""}</span>
                {h.voor != null && h.tegen_goals != null && (
                  <span
                    className={`form-dot form-${h.voor > h.tegen_goals ? "W" : h.voor < h.tegen_goals ? "L" : "D"}`}
                  >
                    {h.voor > h.tegen_goals ? "W" : h.voor < h.tegen_goals ? "V" : "G"}
                  </span>
                )}
              </div>
              <strong>{`${h.thuis ? "vs" : "@"} ${h.tegen} ${h.voor ?? ""}-${h.tegen_goals ?? ""}`}</strong>
              <div>
                {h.minuten != null && h.minuten > 0 ? <b>{`${h.minuten}' `}</b> : null}
                <span className="muted">{desc(h)}</span>
              </div>
              {(h.goals > 0 || h.eigen_goals > 0 || h.geel > 0 || h.rood > 0) && (
                <div className="psc-tip-ev">
                  {h.goals > 0 && <span>{`${h.goals} ${h.goals === 1 ? "doelpunt" : "doelpunten"}`}</span>}
                  {h.eigen_goals > 0 && <span>{`${h.eigen_goals} eigen doelpunt`}</span>}
                  {h.geel > 0 && <span>{h.geel > 1 ? "2 gele kaarten" : "gele kaart"}</span>}
                  {h.rood > 0 && <span>rode kaart</span>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="psc-key muted">
        <span>
          <i className="psc-key-bar" /> basis
        </span>
        <span>
          <i className="psc-key-bar sub" /> ingevallen
        </span>
        <span>
          <i className="psc-key-bench" /> op de bank
        </span>
        <span>
          <i className="psc-key-absent" /> niet in de selectie
        </span>
        <span>
          <SoccerBall size={11} /> doelpunt
        </span>
        <span>
          <i className="psc-card y" /> <i className="psc-card r" /> kaart
        </span>
      </div>
    </div>
  );
}
