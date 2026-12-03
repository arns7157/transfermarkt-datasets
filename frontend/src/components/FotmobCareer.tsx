import type { FotmobHistory, FotmobCareerEntry } from "../api";
import { formatDate, formatValue } from "../format";
import { ClubLink } from "./EntityLinks";

// Loopbaan en transfers volgens FotMob, voor spelers zonder transfers in de
// Transfermarkt-data. Altijd met de bron erbij.

const KIND: Record<string, { label: string; className: string }> = {
  loan: { label: "Huur", className: "badge badge-loan badge-xs" },
  loan_end: { label: "Einde huur", className: "badge badge-loan-end badge-xs" },
  free: { label: "Transfervrij", className: "muted" },
  transfer: { label: "Transfer", className: "muted" },
};

const year = (day: string | null) => (day ? day.slice(0, 4) : "");

function period(e: FotmobCareerEntry): string {
  if (!e.start) return "-";
  if (e.active || !e.end) return `${formatDate(e.start)} - nu`;
  return `${formatDate(e.start)} - ${formatDate(e.end)}`;
}

function Team({ name, clubId, logo }: { name: string | null; clubId: number | null; logo?: string | null }) {
  return (
    <ClubLink clubId={clubId} className="club-label">
      {logo && <img className="crest" src={logo} alt="" loading="lazy" />}
      {name ?? "-"}
    </ClubLink>
  );
}

function CareerTable({ entries }: { entries: FotmobCareerEntry[] }) {
  return (
    <div className="table-wrap" style={{ marginBottom: 24 }}>
      <table className="data">
        <thead>
          <tr>
            <th>Periode</th>
            <th>Club</th>
            <th>Type</th>
            <th className="num">Wed.</th>
            <th className="num">Goals</th>
            <th className="num">Assists</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e, i) => {
            const kind = e.kind ? KIND[e.kind] : null;
            return (
              <tr key={`${e.team_id}-${e.start}-${i}`}>
                <td className="muted" title={period(e)}>
                  {e.active || !e.end ? `${year(e.start)} - nu` : year(e.start) === year(e.end) ? year(e.start) : `${year(e.start)} - ${year(e.end)}`}
                  <div className="cell-sub">{period(e)}</div>
                </td>
                <td>
                  <Team name={e.team} clubId={e.club_id} logo={e.logo_url} />
                </td>
                <td>{kind ? <span className={kind.className}>{kind.label}</span> : <span className="muted">-</span>}</td>
                <td className="num">{e.appearances ?? <span className="muted">-</span>}</td>
                <td className="num">{e.goals ?? <span className="muted">-</span>}</td>
                <td className="num">{e.assists ?? <span className="muted">-</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function FotmobCareer({ history }: { history: FotmobHistory }) {
  return (
    <>
      <p className="muted fotmob-career-note">
        <span className="source-badge fm">FotMob</span> Geen transfers van Transfermarkt voor deze speler: loopbaan volgens
        zijn FotMob-pagina{history.fetched_at ? ` (opgehaald ${formatDate(history.fetched_at.slice(0, 10))})` : ""}.
      </p>
      {history.career.length > 0 && (
        <>
          <h3>Clubs</h3>
          <CareerTable entries={history.career} />
        </>
      )}
      {history.national.length > 0 && (
        <>
          <h3>Nationale ploeg</h3>
          <CareerTable entries={history.national} />
        </>
      )}
      {history.transfers.length > 0 && (
        <>
          <h3>Transfers met bedrag</h3>
          <div className="table-wrap" style={{ marginBottom: 24 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Van</th>
                  <th>Naar</th>
                  <th>Type</th>
                  <th className="num">Bedrag</th>
                </tr>
              </thead>
              <tbody>
                {history.transfers.map((t, i) => (
                  <tr key={i}>
                    <td className="muted">{formatDate(t.date)}</td>
                    <td>
                      <Team name={t.from_team} clubId={t.from_club_id} />
                    </td>
                    <td>
                      <Team name={t.to_team} clubId={t.to_club_id} />
                    </td>
                    <td>
                      {t.on_loan ? <span className="badge badge-loan badge-xs">Huur</span> : <span className="muted">Transfer</span>}
                    </td>
                    <td className="num">{t.fee ? formatValue(t.fee) : t.fee_kind === "free" ? "Transfervrij" : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
