import { Cake, FileClock, Globe2, Ruler, TrendingUp } from "lucide-react";
import LevelBadge, { levelTitle } from "../components/LevelBadge";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { getPlayer, listCompetitions, type Competition, type Injury, type PlayerDetail, type Transfer } from "../api";
import BackLink from "../components/BackLink";
import BioCard from "../components/BioCard";
import ClubLabel from "../components/ClubLabel";
import { ClubLink, CompetitionLink, NationalityLink } from "../components/EntityLinks";
import FmMark from "../components/FmMark";
import FootPair from "../components/FootPair";
import FormCurve from "../components/FormCurve";
import FotmobOnlyNote from "../components/FotmobOnlyNote";
import FotmobSection from "../components/FotmobSection";
import GoalkeeperHeightCard from "../components/GoalkeeperHeightCard";
import MarketValueChart from "../components/MarketValueChart";
import FotmobCareer from "../components/FotmobCareer";
import FotmobExtras from "../components/FotmobExtras";
import AvailabilityBanner, { injuryNameNL } from "../components/AvailabilityBadge";
import InjuryChart from "../components/InjuryChart";
import PositionBadge from "../components/PositionBadge";
import MarketValue from "../components/MarketValue";
import PositionPitch from "../components/PositionPitch";
import { useSortable, type SortKeys } from "../components/SortHeader";
import { dateKey, footNL, formatDate, formatValue, moneyKey, sharpImage, transferFeeText } from "../format";
import { useScrollMemory, useScrollTopOnPush, usePageState } from "../pageMemory";

type Tab = "overview" | "form" | "fotmob" | "history";

const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overzicht" },
  { key: "form", label: "Vormcurve" },
  { key: "fotmob", label: "Statistieken" },
  { key: "history", label: "Transfers & Blessures" },
];

const TODAY = new Date().toISOString().slice(0, 10);

function TransferTypeBadge({ type, planned }: { type: Transfer["transfer_type"]; planned: boolean }) {
  if (type === "loan") return <span className="badge badge-loan badge-xs">Huur</span>;
  if (type === "loan_end") {
    return <span className="badge badge-loan-end badge-xs">{planned ? "Einde huur (gepland)" : "Einde huur"}</span>;
  }
  return <span className="muted">Transfer</span>;
}

// "loan transfer" / "End of loan" zeggen niets extra naast de type-badge.
function feeLabel(fee: string | null): string {
  if (!fee || /^(loan transfer|end of loan|-|\?)$/i.test(fee.trim())) return "-";
  return transferFeeText(fee);
}

// Geen echte club in de transferhistoriek.
const NON_CLUBS = /^(without club|retired|career break|unknown|vereinslos|ohne verein|pause|-)$/i;
// Jeugd- en beloftenploegen: het land telt mee, maar ze staan niet in de clublijst.
const YOUTH_TEAM = /(\bu\s?\d{2}\b|youth|\byth\.?|\byou$|\bjgd\.?|jugend|juvenil|academy|\bjeugd|\bii$|\bb$|castilla|reserves?\b|primavera|next gen|\bsub-?\d{2})/i;

interface CareerClub {
  name: string;
  id?: number | null;
  crest?: string | null;
}

// Kolomsleutels om de transfer- en blessuretabel te sorteren.
const NO_TRANSFERS: Transfer[] = [];
const NO_INJURIES: Injury[] = [];
const TRANSFER_TEXT = ["from", "to", "type"];
const TRANSFER_KEYS: SortKeys<Transfer> = {
  date: (t) => dateKey(t.transfer_date),
  from: (t) => t.from_club_name,
  to: (t) => t.to_club_name,
  type: (t) => ({ transfer: 1, loan: 2, loan_end: 3 })[t.transfer_type] ?? 9,
  fee: (t) => (feeLabel(t.transfer_fee) === "-" ? null : moneyKey(t.transfer_fee)),
};
const INJURY_TEXT = ["club", "injury"];
const INJURY_KEYS: SortKeys<Injury> = {
  season: (i) => i.season,
  club: (i) => i.club_name,
  injury: (i) => i.injury,
  from: (i) => dateKey(i.from_date),
  until: (i) => dateKey(i.until_date),
  days: (i) => i.days,
  games: (i) => i.games_missed,
};

export default function PlayerDetailPage() {
  const { playerId } = useParams();
  const [data, setData] = useState<PlayerDetail | null>(null);
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  // Tabblad in de URL: "Terug" vanaf een wedstrijd of club komt weer op dit tabblad uit.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = TABS.find((t) => t.key === searchParams.get("tab"))?.key ?? "overview";
  const setTab = (t: Tab) => setSearchParams(t === "overview" ? {} : { tab: t }, { replace: true });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCompetitions().then(setCompetitions).catch(() => {});
  }, []);

  useEffect(() => {
    if (!playerId) return;
    setData(null);
    getPlayer(Number(playerId))
      .then(setData)
      .catch((err) => setError(String(err)));
  }, [playerId]);

  const countriesPlayed = useMemo(() => {
    const competitionById = new Map(competitions.map((c) => [c.competition_id, c]));
    // land -> vlag + clubs, in volgorde van de carrière (oudste eerst).
    const countries = new Map<string, { flag: string | null; clubs: CareerClub[] }>();
    const add = (
      country: string | null | undefined,
      flag: string | null | undefined,
      club?: string | null,
      id?: number | null,
      crest?: string | null,
    ) => {
      if (!country) return;
      const entry = countries.get(country) ?? { flag: flag ?? null, clubs: [] };
      if (!entry.flag && flag) entry.flag = flag;
      if (club && !NON_CLUBS.test(club) && !YOUTH_TEAM.test(club)) {
        // Zelfde club onder een kortere/langere naam ("Atlético" / "Atlético de Madrid"): de langste houden.
        const key = club.toLowerCase();
        const same = entry.clubs.findIndex(
          ({ name }) => name.toLowerCase().startsWith(key) || key.startsWith(name.toLowerCase()),
        );
        if (same < 0) entry.clubs.push({ name: club, id, crest });
        else if (club.length > entry.clubs[same].name.length) entry.clubs[same] = { name: club, id, crest };
      }
      countries.set(country, entry);
    };
    // De transferhistorie dekt de hele clubcarrière (de wedstrijddata gaat
    // maar tot 2024 terug): elk land waar hij naartoe of vandaan kwam telt.
    const transfersOldestFirst = [...(data?.transfers ?? [])].sort((a, b) =>
      a.transfer_date.localeCompare(b.transfer_date),
    );
    for (const t of transfersOldestFirst) {
      add(t.from_club_country, t.from_club_country_flag_url, t.from_club_name, t.from_club_id, t.from_club_crest_url);
      add(t.to_club_country, t.to_club_country_flag_url, t.to_club_name, t.to_club_id, t.to_club_crest_url);
    }
    for (const a of data?.appearances ?? []) {
      const comp = competitionById.get(a.competition_id);
      add(comp?.country, comp?.flag_url);
    }
    const currentComp = competitionById.get(data?.player.current_club_domestic_competition_id ?? "");
    // Huidige club enkel noemen als de transfers in dat land nog geen club gaven
    // (anders dubbel onder een andere naam: "Man City" / "Manchester City").
    const hasClubs = (countries.get(currentComp?.country ?? "")?.clubs.length ?? 0) > 0;
    add(
      currentComp?.country,
      currentComp?.flag_url,
      hasClubs ? null : data?.player.current_club_name,
      data?.player.current_club_id,
      data?.player.current_club_crest_url,
    );
    return countries;
  }, [data, competitions]);

  useScrollTopOnPush(playerId);
  useScrollMemory(`player:${playerId}`, !!data);
  const transferSort = useSortable(data?.transfers ?? NO_TRANSFERS, TRANSFER_KEYS, {
    textFields: TRANSFER_TEXT,
    defaults: [{ field: "date", order: "desc" }],
  });
  const injurySort = useSortable(data?.injuries ?? NO_INJURIES, INJURY_KEYS, {
    textFields: INJURY_TEXT,
    defaults: [{ field: "from", order: "desc" }],
  });

  const [injuryView, setInjuryView] = usePageState<"chart" | "table">("injury-view", "table");

  if (error) return <p className="error">{error}</p>;
  if (!data)
    return (
      <div className="page-wide">
        <div className="skeleton" style={{ height: 140, borderRadius: 14, marginBottom: 20 }} />
        <div className="skeleton" style={{ height: 300, borderRadius: 14 }} />
      </div>
    );

  const { player } = data;
  // Geen waardeverloop van Transfermarkt: dat van de FotMob-pagina (met de bron erbij).
  const fotmobValues = data.valuations.length < 2 && (data.fotmob_history?.values.length ?? 0) >= 2;
  const valuations = fotmobValues
    ? data.fotmob_history!.values.map((v) => ({
        date: v.date,
        market_value_in_eur: v.value,
        club_name: v.team,
        club_crest_url: v.logo_url,
      }))
    : data.valuations;
  const transfers = transferSort.sorted;
  const injuries = injurySort.sorted;
  const competition = competitions.find((c) => c.competition_id === player.current_club_domestic_competition_id);

  return (
    <div className="page-wide">
      <BackLink fallback="/spelers">Terug</BackLink>

      <div className="profile-hero">
        {player.image_url && <img className="avatar-lg" src={String(player.image_url)} alt="" />}
        <div style={{ minWidth: 0 }}>
          <h1>{player.name}</h1>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <PositionBadge position={player.position} />
            {data.positions?.main_label && <span className="muted">{data.positions.main_label}</span>}
            <span className="badge-value" style={{ fontSize: "1rem" }}>
              <MarketValue player={player} />
            </span>
            {player.on_loan && <span className="badge badge-loan">Uitgeleend</span>}
          </div>
          <div className="profile-meta-row">
            {player.current_club_name && (
              <ClubLink
                className="meta-chip"
                clubId={player.current_club_id}
                crestUrl={player.current_club_crest_url}
              >
                {player.current_club_crest_url && (
                  <img className="crest" src={sharpImage(player.current_club_crest_url) ?? ""} alt="" />
                )}
                {player.current_club_name}
                {player.on_loan ? " (huur)" : ""}
              </ClubLink>
            )}
            {player.on_loan && player.parent_club_name && (
              <ClubLink
                className="meta-chip"
                clubId={player.parent_club_id}
                crestUrl={player.parent_club_crest_url}
              >
                {player.parent_club_crest_url && (
                  <img className="crest" src={sharpImage(player.parent_club_crest_url) ?? ""} alt="" />
                )}
                Moederclub: {player.parent_club_name}
                {player.loan_until && <span className="muted">&nbsp;&middot; huur tot {formatDate(player.loan_until)}</span>}
              </ClubLink>
            )}
            {competition && (
              <CompetitionLink className="meta-chip" competitionId={competition.competition_id}>
                {competition.logo_url && <img className="crest" src={competition.logo_url} alt="" />}
                {competition.name}
              </CompetitionLink>
            )}
            {data.level && (
              <span className="meta-chip level-chip" title={levelTitle(data.level)}>
                Niveau <LevelBadge level={data.level} showRank />
              </span>
            )}
            {player.country_of_citizenship_flag_url && (
              <NationalityLink className="meta-chip" country={player.country_of_citizenship}>
                <img className="crest" src={sharpImage(player.country_of_citizenship_flag_url) ?? ""} alt="" />
                {player.country_of_citizenship}
              </NationalityLink>
            )}
            {player.playing_club_name && (
              <span className="meta-chip" title="De laatste maanden de meeste speelminuten bij deze club">
                <span className="badge badge-playing badge-xs">Speelt bij</span>
                <ClubLink
                  clubId={player.playing_club_id}
                  crestUrl={player.playing_club_crest_url}
                  className="match-comp"
                >
                  {player.playing_club_crest_url && (
                    <img className="crest" src={sharpImage(player.playing_club_crest_url) ?? ""} alt="" />
                  )}
                  {player.playing_club_name}
                </ClubLink>
                {player.playing_competition_name && (
                  <span className="muted">
                    &nbsp;&middot;{" "}
                    <CompetitionLink competitionId={player.playing_competition_id}>
                      {player.playing_competition_name}
                    </CompetitionLink>
                    {player.playing_competition_tier ? ` (${player.playing_competition_tier})` : ""}
                  </span>
                )}
              </span>
            )}
          </div>
          <AvailabilityBanner availability={data.availability} />
          {data.fotmob_only && <FotmobOnlyNote kind="player" />}
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        <div className="stat-tile">
          <div className="stat-label">
            <Cake size={13} />
            Leeftijd
            <FmMark player={player} field="date_of_birth" />
          </div>
          <div className="stat-value">{String(player.age ?? "-")}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            Voet
            <FmMark player={player} field="foot" />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
            <FootPair foot={player.foot} />
            <div className="stat-value">{footNL(player.foot)}</div>
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <Ruler size={13} />
            Lengte
            <FmMark player={player} field="height_in_cm" />
          </div>
          <div className="stat-value">{player.height_in_cm ? `${player.height_in_cm} cm` : "-"}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <FileClock size={13} />
            Contract tot
            <FmMark player={player} field="contract_expiration_date" />
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {formatDate(player.contract_expiration_date ?? null)}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">
            <TrendingUp size={13} />
            Hoogste waarde
          </div>
          <div className="stat-value" style={{ fontSize: "1.05rem" }}>
            {formatValue((player as Record<string, unknown>).highest_market_value_in_eur as number | null)}
          </div>
        </div>
      </div>

      <div className="tab-bar">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="tab-panel" key={tab}>
        {tab === "overview" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "flex", gap: 20, alignItems: "stretch", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 280, display: "flex", flexDirection: "column" }}>
                <BioCard player={player} debut={data.debut} debutFotmob={data.debut_fotmob} fotmobOnly={data.fotmob_only} />
              </div>
              {data.positions && <PositionPitch positions={data.positions} />}
              {player.position === "Goalkeeper" && (
                <div style={{ flex: 1, minWidth: 280, display: "flex" }}>
                  <GoalkeeperHeightCard heightCm={player.height_in_cm as number | null} />
                </div>
              )}
            </div>
            {data.fotmob_history && <FotmobExtras history={data.fotmob_history} />}
            <div className="card">
              <h3 style={{ marginBottom: 2, display: "flex", alignItems: "center", gap: 8 }}>
                <Globe2 size={17} />
                Landen gespeeld
              </h3>
              <p className="muted" style={{ fontSize: "0.76rem", marginTop: 0, marginBottom: 14 }}>
                Op basis van de transferhistorie, wedstrijdoptredens en de huidige club
              </p>
              <div style={{ display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, flex: 1, minWidth: 180 }}>
                  {[...countriesPlayed.entries()].map(([country, { flag, clubs }]) => (
                    <span key={country} className="country-chip" title={clubs.length ? clubs.map((c) => c.name).join(", ") : undefined}>
                      {flag && <img className="crest" src={sharpImage(flag) ?? ""} alt="" style={{ margin: 0 }} />}
                      <span className="country-chip-name">{country}</span>
                      {clubs.length > 0 && (
                        <span className="muted country-chip-clubs">
                          {clubs.slice(0, 3).map((c, i) => (
                            <span key={c.name}>
                              {i > 0 && ", "}
                              <ClubLink clubId={c.id} crestUrl={c.crest}>
                                {c.name}
                              </ClubLink>
                            </span>
                          ))}
                          {clubs.length > 3 && ` +${clubs.length - 3}`}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <MarketValueChart valuations={valuations} transfers={data.transfers} source={fotmobValues ? "fotmob" : undefined} />
          </div>
        )}

        {tab === "form" && <FormCurve log={data.match_log} position={player.position} playerId={Number(playerId)} />}

        {tab === "fotmob" && <FotmobSection playerId={Number(playerId)} position={player.position} />}

        {tab === "history" && (
          <>
            <h2 style={{ marginTop: 0 }}>Transfers</h2>
            {transferSort.chips()}
            {transfers.length === 0 ? (
              data.fotmob_history && data.fotmob_history.career.length > 0 ? (
                <FotmobCareer history={data.fotmob_history} />
              ) : (
                <div className="empty-state">
                  Geen transfers in onze data (mogelijk nog niet opgehaald van Transfermarkt).
                </div>
              )
            ) : (
              <div className="table-wrap" style={{ marginBottom: 24 }}>
                <table className="data">
                  <thead>
                    <tr>
                      {transferSort.header("Datum", "date")}
                      {transferSort.header("Van", "from")}
                      {transferSort.header("Naar", "to")}
                      {transferSort.header("Type", "type")}
                      {transferSort.header("Bedrag", "fee", true)}
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((t, i) => {
                      const planned = t.transfer_date > TODAY;
                      return (
                        <tr key={i} style={planned ? { opacity: 0.65 } : undefined}>
                          <td className="muted">{formatDate(t.transfer_date)}</td>
                          <td>
                            <ClubLabel name={t.from_club_name} crestUrl={t.from_club_crest_url} clubId={t.from_club_id} />
                          </td>
                          <td>
                            <ClubLabel name={t.to_club_name} crestUrl={t.to_club_crest_url} clubId={t.to_club_id} />
                          </td>
                          <td>
                            <TransferTypeBadge type={t.transfer_type} planned={planned} />
                          </td>
                          <td className="num">{feeLabel(t.transfer_fee)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {injuries.length > 0 && (
              <>
                <div className="section-head-toggle">
                  <h2>Blessures</h2>
                  <div className="seg-toggle" role="group" aria-label="Blessures als grafiek of tabel">
                    <button className={injuryView === "chart" ? "active" : ""} onClick={() => setInjuryView("chart")}>
                      Grafiek
                    </button>
                    <button className={injuryView === "table" ? "active" : ""} onClick={() => setInjuryView("table")}>
                      Tabel
                    </button>
                  </div>
                </div>
                {injuryView === "chart" && <InjuryChart injuries={injuries} />}
                {injuryView === "table" && injurySort.chips()}
                {injuryView === "table" && (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        {injurySort.header("Seizoen", "season")}
                        {injurySort.header("Club", "club")}
                        {injurySort.header("Blessure", "injury")}
                        {injurySort.header("Van", "from")}
                        {injurySort.header("Tot", "until")}
                        {injurySort.header("Dagen", "days", true)}
                        {injurySort.header("Gemiste wedstr.", "games", true)}
                      </tr>
                    </thead>
                    <tbody>
                      {injuries.map((inj, i) => (
                        <tr key={i}>
                          <td className="muted">{inj.season}</td>
                          <td>
                            <ClubLabel
                              name={inj.club_name}
                              crestUrl={inj.club_crest_url}
                              loan={{
                                on_loan: !!inj.on_loan,
                                parent_club_name: inj.parent_club_name,
                                parent_club_crest_url: inj.parent_club_crest_url,
                              }}
                            />
                          </td>
                          <td>{injuryNameNL(inj.injury)}</td>
                          <td>{formatDate(inj.from_date)}</td>
                          <td>{inj.until_date ? formatDate(inj.until_date) : <span className="muted">nog geblesseerd</span>}</td>
                          <td className="num">{inj.days}</td>
                          <td className="num">{inj.games_missed ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
