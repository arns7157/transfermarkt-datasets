import { Activity, Clock, Hand, Percent, Share2, ShieldAlert, ShieldCheck, Star, Target, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import type { ComponentType } from "react";
import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import {
  ALL_LEAGUES,
  getFotmobPlayerMatch,
  getFotmobShotmap,
  type FotmobPlayerMatch,
  type FotmobShotmap,
  type KeeperProfile,
  type KeeperStatItem,
  type PercentileDetail,
  type StatPercentile,
} from "../api";
import { GROUP_ORDER, HEADLINE_STAT_NAMES, MATCH_STAT_GROUP_LABELS_NL, statLabel } from "../statLabels";
import CompetitionSelect from "./CompetitionSelect";
import { CompetitionLink } from "./EntityLinks";
import ShotMap from "./ShotMap";

const RADAR_LABELS: Record<string, string> = {
  Goals: "Doelpunten",
  "Total shots": "Schotpogingen",
  "Chances created": "Kansen gecreëerd",
  Touches: "Balcontacten",
  "Aerial duels won": "Luchtduels",
  "Defensive actions": "Verdediging",
};

const KEEPER_RADAR_LABELS: Record<string, string> = {
  "Saves per 90": "Reddingen /90",
  "Save percentage": "Reddings%",
  "Goals prevented per 90": "Goals voorkomen /90",
  "Goals conceded per 90": "Weinig tegengoals",
  "High claims per 90": "Hoge ballen /90",
  "Sweeper actions per 90": "Uitkomen /90",
};

const HEADLINE_STATS: [string, string, ComponentType<{ size?: number }>][] = [
  ["Goals", "Doelpunten", Target],
  ["Assists", "Assists", Share2],
  ["FotMob rating", "Rapportcijfer", Star],
  ["Expected goals (xG)", "xG", TrendingUp],
  ["Expected assists (xA)", "xA", Activity],
  ["Minutes played", "Minuten", Clock],
];

type RadarPoint = { stat: string; value: number; detail?: PercentileDetail; keeperItem?: KeeperStatItem };

function formatStatValue(v: number, unit: PercentileDetail["unit"]): string {
  if (unit === "pct") return `${(v * 100).toLocaleString("nl-BE", { maximumFractionDigits: 1 })}%`;
  const digits = unit === "per90" ? 2 : Number.isInteger(v) ? 0 : 1;
  const text = v.toLocaleString("nl-BE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return unit === "per90" ? `${text} per 90 min.` : text;
}

function RadarTooltip({
  active,
  payload,
  peerGroup,
  leagueLabel,
}: {
  active?: boolean;
  payload?: { payload: RadarPoint }[];
  peerGroup: string;
  leagueLabel: string;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const d = point.detail;
  return (
    <div className="chart-tip">
      <div className="shot-tip-head">
        <strong>{point.stat}</strong>
        <span className="shot-tip-result">{point.value}e percentiel</span>
      </div>
      {d ? (
        <>
          <dl className="shot-tip-rows">
            <div>
              <dt>Eigen waarde</dt>
              <dd>{formatStatValue(d.value, d.unit)}</dd>
            </div>
            <div>
              <dt>Plaats</dt>
              <dd>
                {d.rank} van {d.peers} {peerGroup}
              </dd>
            </div>
            <div>
              <dt>Mediaan competitie</dt>
              <dd>{formatStatValue(d.median, d.unit)}</dd>
            </div>
            <div>
              <dt>Beste in competitie</dt>
              <dd>{formatStatValue(d.best, d.unit)}</dd>
            </div>
          </dl>
          <div className="muted shot-tip-meta" style={{ marginTop: 8, marginBottom: 0 }}>
            Beter dan of gelijk aan {point.value}% van de {d.peers} {peerGroup} met minstens 3 wedstrijden in{" "}
            {leagueLabel}
            {d.unit === "total" ? " (seizoenstotaal)" : d.unit === "per90" ? " (per 90 gespeelde minuten)" : ""}
            {d.lower_is_better ? ". Lager is hier beter." : "."}
          </div>
        </>
      ) : (
        <div className="muted">Geen onderliggende gegevens beschikbaar.</div>
      )}
    </div>
  );
}

function ShotmapCard({
  shotmap,
  isKeeper,
  leagueLabel,
}: {
  shotmap: FotmobShotmap | "error" | null;
  isKeeper: boolean;
  leagueLabel: string;
}) {
  if (!shotmap) return <div className="skeleton card-fill" style={{ minHeight: 320 }} />;
  if (shotmap === "error") {
    return <div className="empty-state card-fill">Schotenkaart kon niet geladen worden (backend-fout).</div>;
  }
  if (!shotmap.matched || (shotmap.shots ?? []).length === 0) {
    const who = isKeeper ? "tegen deze keeper" : "voor deze speler";
    return (
      <>
        <h3 style={{ marginBottom: 2 }}>Schotenkaart seizoen</h3>
        <div className="empty-state card-fill">
          Geen schoten op doel {who} in {leagueLabel === "Alle competities" ? "de FotMob-data" : leagueLabel}.
        </div>
      </>
    );
  }

  const summary = shotmap.shot_summary ?? {};

  return isKeeper ? (
    <ShotMap
      variant="keeper"
      shots={shotmap.shots ?? []}
      subtitle={`Reddingspercentage: ${summary.save_pct ?? 0}%`}
      stats={[
        ["Schoten verdedigd", summary.saves ?? 0],
        ["Tegendoelpunten", summary.goals_conceded ?? 0],
        ["xGOT tegen", (summary.xgot ?? 0).toLocaleString("nl-BE")],
      ]}
    />
  ) : (
    <ShotMap
      shots={shotmap.shots ?? []}
      subtitle={`Op doel: ${summary.on_target_pct ?? 0}% van ${summary.shots ?? 0} schoten`}
      stats={[
        ["Schoten op doel", summary.on_target ?? 0],
        ["Doelpunten", summary.goals ?? 0],
        ["xG", (summary.xg ?? 0).toLocaleString("nl-BE")],
      ]}
    />
  );
}

// "2025/2026" en "2026" vergelijkbaar maken: het laatste jaartal telt eerst.
function seasonSortKey(season: string): string {
  const years = season.split("/");
  return `${years[years.length - 1]}-${years[0]}`;
}

export default function FotmobSection({ playerId, position }: { playerId: number; position?: string | null }) {
  // Gekozen competitie hoort bij 1 speler: bij een andere speler opnieuw
  // starten bij de competitie van zijn huidige club.
  const [choice, setChoice] = useState<{ playerId: number; league: string } | null>(null);
  const league = choice?.playerId === playerId ? choice.league : undefined;
  const requestKey = `${playerId}|${league ?? ""}`;

  const [dataState, setData] = useState<{ key: string; value: FotmobPlayerMatch } | null>(null);
  const [shotmap, setShotmap] = useState<{ key: string; value: FotmobShotmap | "error" } | null>(null);
  const isKeeper = position === "Goalkeeper";
  const role = isKeeper ? "keeper" : "player";

  useEffect(() => {
    let cancelled = false;
    getFotmobPlayerMatch(playerId, league)
      .then((res) => !cancelled && setData({ key: requestKey, value: res }))
      .catch(() => !cancelled && setData({ key: requestKey, value: { matched: false } }));
    getFotmobShotmap(playerId, role, league)
      .then((res) => !cancelled && setShotmap({ key: requestKey, value: res }))
      .catch(() => !cancelled && setShotmap({ key: requestKey, value: "error" }));
    return () => {
      cancelled = true;
    };
  }, [playerId, role, league, requestKey]);

  // Data van een vorige speler nooit tonen; data van een vorige competitie
  // van dezelfde speler wel (gedimd) tot de nieuwe binnen is.
  const samePlayer = (key?: string) => key?.split("|")[0] === String(playerId);
  const data = samePlayer(dataState?.key) ? dataState!.value : null;
  const currentShotmap = samePlayer(shotmap?.key) ? shotmap!.value : null;
  const loading = dataState?.key !== requestKey || shotmap?.key !== requestKey;

  if (!data) {
    return (
      <>
        <h2>FotMob-statistieken</h2>
        <div className="skeleton" style={{ height: 160 }} />
      </>
    );
  }

  if (!data.matched) {
    return (
      <>
        <h2>FotMob-statistieken</h2>
        <div className="empty-state">
          {data.reason === "no_player" ? (
            <>
              Nog geen FotMob-wedstrijddata voor deze speler bij {data.club_name} ({data.league_label}). Meestal betekent dat:
              nog geen speelminuten dit seizoen (bv. reservespeler, jeugdspeler, geblesseerd of pas aangesloten).
            </>
          ) : data.club_name ? (
            <>
              {data.club_name}
              {data.competition ? ` (${data.competition})` : ""} zit niet in de FotMob-data: die competitie wordt (nog)
              niet opgehaald.
            </>
          ) : (
            <>Geen FotMob-data: speler heeft geen huidige club.</>
          )}
        </div>
      </>
    );
  }

  const totals = data.totals ?? {};
  const kp = data.keeper_profile ?? null;
  const keeperRadar = data.radar_type === "keeper";
  const radarData: RadarPoint[] = kp
    ? kp.radar.map((item) => ({ stat: item.label, value: item.percentile ?? 0, keeperItem: item }))
    : Object.entries(keeperRadar ? KEEPER_RADAR_LABELS : RADAR_LABELS).map(([key, label]) => ({
        stat: label,
        value: data.percentiles?.[key] ?? 0,
        detail: data.percentile_details?.[key],
      }));
  const hasRadar = kp
    ? kp.radar.filter((i) => i.percentile != null).length >= 3
    : Object.keys(data.percentiles ?? {}).length >= 3;
  const peerGroup = keeperRadar ? "keepers" : "spelers";
  const headlineTiles: [string, string, ComponentType<{ size?: number }>][] = kp
    ? [
        ["Reddingen", formatTile(kp.headline.saves), Hand],
        ["Reddingspercentage", kp.headline.save_pct == null ? "-" : `${formatNumber(kp.headline.save_pct, 1)}%`, Percent],
        ["Tegendoelpunten", formatTile(kp.headline.conceded), ShieldAlert],
        ["Geen tegendoelpunten", formatTile(kp.headline.clean_sheets), ShieldCheck],
        ["Goals voorkomen", formatTile(kp.headline.prevented), TrendingUp],
        ["Rapportcijfer", formatTile(kp.headline.rating), Star],
      ]
    : HEADLINE_STATS.map(([key, label, Icon]) => [label, formatTile(totals[key]?.value), Icon]);

  const byGroup = new Map<string, [string, number][]>();
  for (const [name, entry] of Object.entries(totals)) {
    if (HEADLINE_STAT_NAMES.has(name)) continue;
    const list = byGroup.get(entry.group) ?? [];
    list.push([name, entry.value]);
    byGroup.set(entry.group, list);
  }
  // Seizoen kiezen, daarna de competitie binnen dat seizoen (nieuwste seizoen eerst).
  const allCompetitions = data.competitions ?? [];
  const seasons = [...new Set(allCompetitions.map((c) => c.season ?? ""))].sort((a, b) =>
    seasonSortKey(b).localeCompare(seasonSortKey(a)),
  );
  const season = data.season ?? seasons[0] ?? "";
  const competitions = allCompetitions.filter((c) => (c.season ?? "") === season);
  const totalMatches = competitions.reduce((sum, c) => sum + c.matches, 0);
  const seasonOptions = seasons.map((s) => ({
    key: s,
    label: s ? `Seizoen ${s}` : "Seizoen",
    count: allCompetitions.filter((c) => (c.season ?? "") === s).reduce((sum, c) => sum + c.matches, 0),
  }));
  const pickSeason = (s: string) => {
    // de competitie met de meeste wedstrijden in dat seizoen (lijst staat al zo gesorteerd)
    const first = allCompetitions.find((c) => (c.season ?? "") === s);
    if (first) setChoice({ playerId, league: first.key });
  };

  return (
    <div style={{ opacity: loading ? 0.55 : 1, transition: "opacity .15s" }}>
      <div className="fotmob-head">
        <div>
          <h2 style={{ marginBottom: 2 }}>FotMob-statistieken</h2>
          <p className="muted" style={{ margin: 0 }}>
            <CompetitionLink leagueKey={data.league_key}>{data.league_label}</CompetitionLink> &middot;{" "}
            {data.matches_played} wedstrijden met data
          </p>
        </div>
        <div className="fotmob-selects">
          {seasons.length > 1 && (
            <CompetitionSelect
              options={seasonOptions}
              value={season}
              onChange={pickSeason}
              unit="wedstr."
              ariaLabel="Seizoen voor alle FotMob-statistieken"
            />
          )}
          {competitions.length > 0 && (
            <CompetitionSelect
              options={[
                ...competitions.map((c) => ({ ...c, count: c.matches })),
                ...(competitions.length > 1
                  ? [{ key: `${ALL_LEAGUES}:${season}`, label: `Alle competities ${season}`.trim(), count: totalMatches }]
                  : []),
              ]}
              value={data.league_key ?? ""}
              onChange={(league) => setChoice({ playerId, league })}
              unit="wedstr."
            />
          )}
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {headlineTiles.map(([label, value, Icon]) => (
          <div key={label} className="stat-tile">
            <div className="stat-label">
              <Icon size={13} />
              {label}
            </div>
            <div className="stat-value">{value}</div>
          </div>
        ))}
      </div>

      <div className="fotmob-duo">
        <div className="card card-col">
          <h3 style={{ marginBottom: 2 }}>{kp ? "Eigenschappen van speler" : "Percentiel t.o.v. competitie"}</h3>
          <p className="muted" style={{ margin: "0 0 6px", fontSize: "0.78rem" }}>
            {kp
              ? `Statistieken vergeleken met andere keepers in ${data.league_label}`
              : `Seizoenstotalen · ${peerGroup} met minstens 3 wedstrijden in ${data.league_label}`}{" "}
            &middot; beweeg over een as voor details
          </p>
          {!hasRadar ? (
            <div className="empty-state card-fill">
              {data.league_key === ALL_LEAGUES
                ? "Percentielen vergelijken binnen 1 competitie - kies bovenaan een competitie."
                : data.matches_played != null && data.matches_played < 3
                  ? "Te weinig wedstrijden (minder dan 3) in deze competitie voor een vergelijking."
                  : "FotMob heeft voor deze competitie enkel basisstatistieken (minuten, goals, kaarten) - te weinig voor een percentielvergelijking."}
            </div>
          ) : (
            <div className="card-fill radar-fill">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData} outerRadius="62%" margin={{ top: 24, bottom: 24, left: 40, right: 40 }}>
                  <PolarGrid stroke="var(--border)" />
                  <PolarAngleAxis dataKey="stat" tick={<RadarAxisTick data={radarData} />} />
                  <Radar
                    dataKey="value"
                    stroke="var(--accent)"
                    fill="var(--accent)"
                    fillOpacity={0.35}
                    dot={{ r: 3, fill: "var(--accent)", fillOpacity: 1 }}
                    activeDot={{ r: 5, fill: "var(--accent)", stroke: "#fff", strokeWidth: 1.5 }}
                    isAnimationActive={false}
                  />
                  <Tooltip
                    content={
                      kp ? (
                        <KeeperRadarTooltip leagueLabel={data.league_label ?? ""} />
                      ) : (
                        <RadarTooltip peerGroup={peerGroup} leagueLabel={data.league_label ?? ""} />
                      )
                    }
                    cursor={{ stroke: "var(--border-strong)" }}
                    isAnimationActive={false}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card card-col">
          <ShotmapCard shotmap={currentShotmap} isKeeper={isKeeper} leagueLabel={data.league_label ?? ""} />
        </div>
      </div>

      {kp ? (
        <KeeperStatBars profile={kp} leagueLabel={data.league_label ?? ""} allLeagues={data.league_key === ALL_LEAGUES} />
      ) : (
        <SeasonStatBars
          byGroup={byGroup}
          percentiles={data.stat_percentiles ?? {}}
          positionLabel={data.position_label ?? null}
          leagueLabel={data.league_label ?? ""}
          allLeagues={data.league_key === ALL_LEAGUES}
        />
      )}
    </div>
  );
}

function formatTile(v: number | null | undefined): string {
  return v == null ? "-" : formatNumber(v);
}

// Aslabel met het percentiel erboven ("66%" / "Nauwkeurige lange ballen %"),
// zoals op FotMob. Lange labels breken over 2 regels.
function RadarAxisTick(props: {
  x?: number;
  y?: number;
  cy?: number;
  textAnchor?: "start" | "middle" | "end" | "inherit";
  payload?: { value: string };
  data: RadarPoint[];
}) {
  const { x = 0, y = 0, cy = y, textAnchor = "middle", payload, data } = props;
  const label = payload?.value ?? "";
  const point = data.find((d) => d.stat === label);
  const pct = point?.keeperItem ? point.keeperItem.percentile : point?.value;
  const words = label.split(" ");
  const lines: string[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && (last + " " + w).length <= 16) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  const lineHeight = 13;
  const blockHeight = (lines.length + 1) * lineHeight;
  // Boven het midden: tekstblok boven het punt; eronder: eronder; op
  // ooghoogte (links/rechts): verticaal gecentreerd.
  const offsetY = Math.abs(y - cy) < 12 ? -blockHeight / 2 + 8 : y < cy ? -blockHeight + 8 : 6;
  return (
    <text x={x} y={y + offsetY} textAnchor={textAnchor} fontSize={11}>
      <tspan x={x} dy={0} fill="var(--text)" fontWeight={700} fontSize={12}>
        {pct == null ? "-" : `${pct}%`}
      </tspan>
      {lines.map((line, i) => (
        <tspan key={i} x={x} dy={lineHeight} fill="var(--text-muted)">
          {line}
        </tspan>
      ))}
    </text>
  );
}

function formatKeeperValue(v: number | null, kind: KeeperStatItem["kind"], per90: boolean): string {
  if (v == null) return "-";
  if (kind === "pct") return `${v.toLocaleString("nl-BE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  if (per90 || kind === "decimal") return v.toLocaleString("nl-BE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return formatNumber(v);
}

function KeeperRadarTooltip({ active, payload, leagueLabel }: { active?: boolean; payload?: { payload: RadarPoint }[]; leagueLabel: string }) {
  const item = payload?.[0]?.payload?.keeperItem;
  if (!active || !item) return null;
  return (
    <div className="chart-tip">
      <div className="shot-tip-head">
        <strong>{item.label}</strong>
        <span className="shot-tip-result">{item.percentile == null ? "-" : `${item.percentile}e percentiel`}</span>
      </div>
      <dl className="shot-tip-rows">
        <div>
          <dt>Seizoen (totaal)</dt>
          <dd>{formatKeeperValue(item.total, item.kind, false)}</dd>
        </div>
        {item.kind !== "pct" && (
          <div>
            <dt>Per 90 minuten</dt>
            <dd>{formatKeeperValue(item.per90, item.kind, true)}</dd>
          </div>
        )}
        {item.median != null && (
          <div>
            <dt>Mediaan keepers</dt>
            <dd>{formatKeeperValue(item.median, item.kind, item.kind !== "pct")}</dd>
          </div>
        )}
      </dl>
      {item.peers != null && (
        <div className="muted shot-tip-meta" style={{ marginTop: 8, marginBottom: 0 }}>
          T.o.v. {item.peers} keepers met minstens 3 wedstrijden in {leagueLabel}
          {item.kind === "pct" ? "" : ", per 90 minuten"}
          {item.lower_is_better ? ". Lager is hier beter." : "."}
        </div>
      )}
    </div>
  );
}

function TotalPer90Toggle({ per90, onChange }: { per90: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="seg-toggle" role="group" aria-label="Totaal of per 90 minuten">
      <button className={per90 ? "" : "active"} onClick={() => onChange(false)}>
        Totaal
      </button>
      <button className={per90 ? "active" : ""} onClick={() => onChange(true)}>
        Per 90
      </button>
    </div>
  );
}

function KeeperStatBars({ profile, leagueLabel, allLeagues }: { profile: KeeperProfile; leagueLabel: string; allLeagues: boolean }) {
  const [per90, setPer90] = useState(false);
  return (
    <>
      <div className="stat-bars-header">
        <h3 style={{ margin: 0 }}>Seizoensprestaties</h3>
        <TotalPer90Toggle per90={per90} onChange={setPer90} />
      </div>
      <p className="muted stat-bars-intro">
        {allLeagues
          ? "Opgeteld over alle competities - kies bovenaan 1 competitie om de keeper te vergelijken met de andere keepers."
          : `De balk toont de plaats t.o.v. de ${profile.peers} keepers met minstens 3 wedstrijden in ${leagueLabel}: groen = bij de besten, rood = bij de slechtsten. Beweeg over een statistiek voor details.`}
      </p>
      <div className="card keeper-bars">
        {profile.sections.map((section) => (
          <div key={section.title} className="keeper-bars-section">
            <div className="keeper-bars-title">
              <span>{section.title}</span>
              {section === profile.sections[0] && <span className="muted">Plaats</span>}
            </div>
            {section.items.map((item) => {
              const value = per90 && item.kind !== "pct" ? item.per90 : item.total;
              return (
                <div key={item.key} className="stat-bar-row keeper-bar-row">
                  <span className="keeper-bar-label">{item.label}</span>
                  <span className="keeper-bar-value">{formatKeeperValue(value, item.kind, per90 && item.kind !== "pct")}</span>
                  <div className="stat-bar-track">
                    {item.percentile != null && (
                      <div
                        className="stat-bar-fill"
                        style={{ width: `${Math.max(2, item.percentile)}%`, background: percentileColor(item.percentile) }}
                      />
                    )}
                  </div>
                  {item.percentile != null && (
                    <div className="chart-tip stat-bar-tip">
                      <div className="shot-tip-head">
                        <strong>{item.label}</strong>
                        <span style={{ color: percentileColor(item.percentile), fontWeight: 700 }}>
                          {item.percentile}e percentiel
                        </span>
                      </div>
                      <dl className="shot-tip-rows">
                        <div>
                          <dt>Seizoen (totaal)</dt>
                          <dd>{formatKeeperValue(item.total, item.kind, false)}</dd>
                        </div>
                        {item.kind !== "pct" && (
                          <div>
                            <dt>Per 90 minuten</dt>
                            <dd>{formatKeeperValue(item.per90, item.kind, true)}</dd>
                          </div>
                        )}
                        {item.median != null && (
                          <div>
                            <dt>Mediaan keepers{item.kind === "pct" ? "" : " (per 90)"}</dt>
                            <dd>{formatKeeperValue(item.median, item.kind, item.kind !== "pct")}</dd>
                          </div>
                        )}
                      </dl>
                      <div className="muted shot-tip-meta" style={{ marginTop: 8, marginBottom: 0 }}>
                        T.o.v. {item.peers} keepers in {leagueLabel}
                        {item.lower_is_better ? ". Lager is hier beter: weinig = groen." : "."}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}

// 0 = rood (bij de slechtsten), 50 = geel, 100 = groen (bij de besten).
function percentileColor(p: number): string {
  return `hsl(${Math.round(Math.max(0, Math.min(100, p)) * 1.2)}, 68%, 48%)`;
}

const BASIS_NL: Record<StatPercentile["basis"], string> = {
  per90: "per 90 minuten",
  mean: "gemiddeld per wedstrijd",
  total: "seizoenstotaal",
};

function formatNumber(v: number, digits = 2): string {
  return v.toLocaleString("nl-BE", { maximumFractionDigits: Number.isInteger(v) ? 0 : digits });
}

function SeasonStatBars({
  byGroup,
  percentiles,
  positionLabel,
  leagueLabel,
  allLeagues,
}: {
  byGroup: Map<string, [string, number][]>;
  percentiles: Record<string, StatPercentile>;
  positionLabel: string | null;
  leagueLabel: string;
  allLeagues: boolean;
}) {
  const hasPercentiles = Object.keys(percentiles).length > 0;
  return (
    <>
      <h3 style={{ marginTop: 28, marginBottom: 4 }}>Alle seizoensstatistieken</h3>
      <p className="muted stat-bars-intro">
        {hasPercentiles ? (
          <>
            Het staafdiagram laat zien hoe de speler zich verhoudt tot de andere{" "}
            <strong>{positionLabel ?? "spelers op die positie"}</strong> in <strong>{leagueLabel}</strong>, per
            statistiek. <span style={{ color: percentileColor(95) }}>Groen</span> = bij de besten op die positie,{" "}
            <span style={{ color: percentileColor(5) }}>rood</span> = bij de slechtsten. De lengte is het percentiel.
            Enkel positiegenoten met minstens 3 wedstrijden in deze competitie tellen mee. Beweeg over een statistiek
            voor details.
          </>
        ) : allLeagues ? (
          "Opgeteld over alle competities - kies bovenaan 1 competitie om de speler te vergelijken met zijn positiegenoten."
        ) : (
          "Te weinig gegevens om de speler met zijn positiegenoten in deze competitie te vergelijken (minder dan 3 wedstrijden)."
        )}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
        {GROUP_ORDER.filter((g) => byGroup.has(g)).map((group) => {
          const entries = [...byGroup.get(group)!].sort(
            (a, b) => (percentiles[b[0]]?.percentile ?? -1) - (percentiles[a[0]]?.percentile ?? -1) || b[1] - a[1],
          );
          return (
            <div key={group} className="card">
              <h3 style={{ marginBottom: 10, fontSize: "0.85rem", color: "var(--text-muted)" }}>
                {MATCH_STAT_GROUP_LABELS_NL[group] ?? group}
              </h3>
              {entries.map(([name, value]) => {
                const p = percentiles[name];
                return (
                  <div key={name} className="stat-bar-row">
                    <div className="stat-bar-head">
                      <span className="muted">{statLabel(name)}</span>
                      <span>
                        <span style={{ fontWeight: 600 }}>{formatNumber(value)}</span>
                        {p && (
                          <span className="stat-bar-pct" style={{ color: percentileColor(p.percentile) }}>
                            {p.percentile}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="stat-bar-track">
                      {p ? (
                        <div
                          className="stat-bar-fill"
                          style={{ width: `${Math.max(2, p.percentile)}%`, background: percentileColor(p.percentile) }}
                        />
                      ) : (
                        <div className="stat-bar-fill stat-bar-none" />
                      )}
                    </div>
                    {p && (
                      <div className="chart-tip stat-bar-tip">
                        <div className="shot-tip-head">
                          <strong>{statLabel(name)}</strong>
                          <span style={{ color: percentileColor(p.percentile), fontWeight: 700 }}>
                            {p.percentile}e percentiel
                          </span>
                        </div>
                        <dl className="shot-tip-rows">
                          <div>
                            <dt>Seizoen (totaal)</dt>
                            <dd>{formatNumber(value)}</dd>
                          </div>
                          <div>
                            <dt>Vergeleken {BASIS_NL[p.basis]}</dt>
                            <dd>{formatNumber(p.value)}</dd>
                          </div>
                          <div>
                            <dt>Mediaan {positionLabel ?? "positiegenoten"}</dt>
                            <dd>{formatNumber(p.median)}</dd>
                          </div>
                        </dl>
                        <div className="muted shot-tip-meta" style={{ marginTop: 8, marginBottom: 0 }}>
                          T.o.v. {p.peers} {positionLabel ?? "positiegenoten"} met minstens 3 wedstrijden in{" "}
                          {leagueLabel}
                          {p.lower_is_better ? ". Lager is hier beter: weinig = groen." : "."}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}
