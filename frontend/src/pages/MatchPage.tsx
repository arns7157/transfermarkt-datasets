import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getFotmobMatchDetail, type FotmobMatchDetail } from "../api";
import BackLink from "../components/BackLink";
import MatchDetailView from "../components/MatchDetail";
import { useScrollTopOnPush } from "../pageMemory";

// Eigen pagina per wedstrijd: /wedstrijden/:leagueKey/:matchId
export default function MatchPage() {
  const { leagueKey, matchId } = useParams();
  const [detail, setDetail] = useState<FotmobMatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useScrollTopOnPush(matchId);

  useEffect(() => {
    if (!leagueKey || !matchId) return;
    setDetail(null);
    setError(null);
    getFotmobMatchDetail(leagueKey, Number(matchId))
      .then(setDetail)
      .catch(() => setError("Geen wedstrijddetail beschikbaar voor deze wedstrijd."));
  }, [leagueKey, matchId]);

  return (
    <div className="page-wide">
      <BackLink fallback="/competities">Terug</BackLink>
      {error ? (
        <div className="empty-state">{error}</div>
      ) : !detail ? (
        <>
          <div className="skeleton" style={{ height: 150, borderRadius: 14, marginBottom: 16 }} />
          <div className="skeleton" style={{ height: 420, borderRadius: 14 }} />
        </>
      ) : (
        <MatchDetailView detail={detail} matchId={Number(matchId)} />
      )}
    </div>
  );
}
