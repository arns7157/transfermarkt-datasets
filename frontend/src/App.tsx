import { Fragment, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import Layout from "./Layout";
import ClubDetailPage from "./pages/ClubDetailPage";
import ClubsPage from "./pages/ClubsPage";
import ComparePage from "./pages/ComparePage";
import CompetitionDetailPage from "./pages/CompetitionDetailPage";
import CompetitionsPage from "./pages/CompetitionsPage";
import MatchPage from "./pages/MatchPage";
import PlayerDetailPage from "./pages/PlayerDetailPage";
import PlayersPage from "./pages/PlayersPage";
import PotentialPage from "./pages/PotentialPage";
import SignalsPage from "./pages/SignalsPage";

// Van de ene club (speler, competitie, ...) rechtstreeks naar de andere: de
// pagina volledig vers opbouwen, zonder resten van de vorige.
function Fresh({ children }: { children: ReactNode }) {
  return <Fragment key={Object.values(useParams()).join("/")}>{children}</Fragment>;
}

// Spelers zoeken: een link met een andere filter (?nationaliteit=...) start opnieuw.
function FreshSearch({ children }: { children: ReactNode }) {
  return <Fragment key={useLocation().search}>{children}</Fragment>;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<FreshSearch><PlayersPage /></FreshSearch>} />
        <Route path="/spelers/:playerId" element={<Fresh><PlayerDetailPage /></Fresh>} />
        <Route path="/potentie" element={<PotentialPage />} />
        <Route path="/vergelijken" element={<ComparePage />} />
        <Route path="/signalen" element={<SignalsPage />} />
        <Route path="/clubs" element={<ClubsPage />} />
        <Route path="/clubs/:clubId" element={<Fresh><ClubDetailPage /></Fresh>} />
        <Route path="/competities" element={<CompetitionsPage />} />
        <Route path="/competities/:competitionId" element={<Fresh><CompetitionDetailPage /></Fresh>} />
        <Route path="/wedstrijden/:leagueKey/:matchId" element={<Fresh><MatchPage /></Fresh>} />
        {/* De FotMob-pagina is opgegaan in Clubs en Competities. */}
        <Route path="/fotmob" element={<Navigate to="/competities" replace />} />
      </Route>
    </Routes>
  );
}
