import { Fragment, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import Layout from "./Layout";
import { AmateurHome, AmateurMatchPage, AmateurPlayerPage, AmateurReeksPage, AmateurPlayersPage, AmateurTeamPage, AmateurTeamsPage, AmateurTrainerPage, AmateurTrainersPage } from "./pages/AmateurPages";
import ClubDetailPage from "./pages/ClubDetailPage";
import ClubsPage from "./pages/ClubsPage";
import CoachesPage, { CoachDetailPage } from "./pages/CoachesPage";
import ComparePage from "./pages/ComparePage";
import CompetitionDetailPage from "./pages/CompetitionDetailPage";
import CompetitionsPage from "./pages/CompetitionsPage";
import MatchPage from "./pages/MatchPage";
import PlayerDetailPage from "./pages/PlayerDetailPage";
import PlayersPage from "./pages/PlayersPage";
import PotentialPage from "./pages/PotentialPage";
import ResultsPage, { AmateurResultsPage, LeagueResultsPage } from "./pages/ResultsPage";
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

// Startpagina = Uitslagen. Oude links naar Spelers zoeken met een filter
// ("/?nationaliteit=...") gaan door naar /spelers.
function Home() {
  const { search } = useLocation();
  return search ? <Navigate to={`/spelers${search}`} replace /> : <ResultsPage />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/spelers" element={<FreshSearch><PlayersPage /></FreshSearch>} />
        <Route path="/spelers/:playerId" element={<Fresh><PlayerDetailPage /></Fresh>} />
        <Route path="/potentie" element={<PotentialPage />} />
        <Route path="/vergelijken" element={<ComparePage />} />
        <Route path="/signalen" element={<SignalsPage />} />
        <Route path="/clubs" element={<ClubsPage />} />
        <Route path="/trainers" element={<CoachesPage />} />
        <Route path="/trainers/:coachId" element={<Fresh><CoachDetailPage /></Fresh>} />
        <Route path="/clubs/:clubId" element={<Fresh><ClubDetailPage /></Fresh>} />
        <Route path="/competities" element={<CompetitionsPage />} />
        <Route path="/competities/:competitionId" element={<Fresh><CompetitionDetailPage /></Fresh>} />
        <Route path="/wedstrijden/:leagueKey/:matchId" element={<Fresh><MatchPage /></Fresh>} />
        <Route path="/uitslagen/amateur/:reeksId" element={<Fresh><AmateurResultsPage /></Fresh>} />
        <Route path="/uitslagen/:leagueKey" element={<Fresh><LeagueResultsPage /></Fresh>} />
        <Route path="/amateur" element={<AmateurHome />} />
        <Route path="/amateur/reeksen/:reeksId" element={<Fresh><AmateurReeksPage /></Fresh>} />
        <Route path="/amateur/ploegen" element={<AmateurTeamsPage />} />
        <Route path="/amateur/spelers" element={<AmateurPlayersPage />} />
        <Route path="/amateur/ploegen/:teamId" element={<Fresh><AmateurTeamPage /></Fresh>} />
        <Route path="/amateur/wedstrijden/:matchId" element={<Fresh><AmateurMatchPage /></Fresh>} />
        <Route path="/amateur/spelers/:playerKey" element={<Fresh><AmateurPlayerPage /></Fresh>} />
        <Route path="/amateur/trainers" element={<AmateurTrainersPage />} />
        <Route path="/amateur/trainers/:trainerKey" element={<Fresh><AmateurTrainerPage /></Fresh>} />
        {/* De FotMob-pagina is opgegaan in Clubs en Competities. */}
        <Route path="/fotmob" element={<Navigate to="/competities" replace />} />
      </Route>
    </Routes>
  );
}
