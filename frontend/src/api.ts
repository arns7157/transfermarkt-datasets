const API_BASE = "http://localhost:8000";

export interface LoanInfo {
  on_loan?: boolean;
  parent_club_name?: string | null;
  parent_club_crest_url?: string | null;
  parent_club_id?: number | null;
  loan_until?: string | null;
  loan_since?: string | null;
}

// Huidige beschikbaarheid: blessure (Transfermarkt) en/of afwezig in de
// laatste opstelling van zijn ploeg (FotMob).
export interface Availability {
  status: "injured" | "suspended";
  injury: string | null;
  since: string | null;
  until: string | null;
  expected_return: string | null;
  fotmob_updated: string | null;
  sources: ("transfermarkt" | "fotmob")[];
}

export interface MarketValueInfo {
  market_value_in_eur: number | null;
  /** Leeg = het Transfermarkt-profiel; anders waar de waarde vandaan komt. */
  market_value_source?: "fotmob" | "transfermarkt_history" | null;
  /** Datum van die waarde (JJJJ-MM-DD). */
  market_value_date?: string | null;
}

export interface PlayerSummary extends LoanInfo, PlayingClub {
  availability?: Availability | null;
  player_id: number;
  name: string;
  position: string | null;
  sub_position?: string | null;
  current_club_id: number | null;
  current_club_name: string | null;
  current_club_crest_url: string | null;
  current_club_domestic_competition_id?: string | null;
  market_value_in_eur: number | null;
  market_value_source?: MarketValueInfo["market_value_source"];
  market_value_date?: string | null;
  date_of_birth: string | null;
  age: string | null;
  foot?: string | null;
  height_in_cm?: number | null;
  contract_expiration_date?: string | null;
  country_of_citizenship: string | null;
  country_of_citizenship_flag_url: string | null;
  image_url: string | null;
  // enkel in de zoeklijst: statistieken van dit seizoen
  season_matches?: number;
  season_minutes?: number;
  season_goals?: number;
  season_assists?: number;
  // jeugd-/interlandwedstrijden dit seizoen (niet in de cijfers hierboven)
  season_other_matches?: number;
  alt_team?: AltTeam | null;
  // sterkte van de competitie (Opta), zie components/LevelBadge.tsx
  level_rating?: number | null;
  level_rank?: number | null;
  level_factor?: number | null;
}

// Enkel ingevuld als de speler de laatste maanden vooral bij een andere club
// speelde dan zijn huidige club (bv. ingeschreven bij Salzburg, speelt bij FC Liefering).
export interface PlayingClub {
  playing_club_id?: number | null;
  playing_club_name?: string | null;
  playing_club_crest_url?: string | null;
  playing_competition_id?: string | null;
  playing_competition_name?: string | null;
  playing_competition_tier?: string | null;
  playing_competition_logo_url?: string | null;
  playing_competition_flag_url?: string | null;
  playing_competition_country?: string | null;
}

// Cijfers bij de B-ploeg/satellietclub/jeugdploeg (getoond bij hover over de rij).
export interface AltTeam {
  club_id: number;
  name: string;
  crest_url: string | null;
  kind: "senior" | "youth";
  competition_name: string | null;
  competition_tier: string | null;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  matches: number;
  minutes: number;
  goals: number;
  assists: number;
}

// Uitklaprij in de lijsten: wedstrijden per ploeg en competitie.
export interface TeamRow {
  club_id: number | null;
  club_name: string;
  club_crest_url: string | null;
  kind: "first" | "senior" | "youth" | "national";
  competition_id?: string | null;
  competition_name: string | null;
  competition_tier: string | null;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  matches: number;
  minutes: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
}

const teamsCache = new Map<string, Promise<{ since: string; teams: TeamRow[] }>>();

export function getPlayerTeams(playerId: number, days?: number): Promise<{ since: string; teams: TeamRow[] }> {
  const key = `${playerId}:${days ?? "season"}`;
  if (!teamsCache.has(key)) {
    const q = days ? `?days=${days}` : "";
    const p = getJson<{ since: string; teams: TeamRow[] }>(`/api/players/${playerId}/teams${q}`);
    p.catch(() => teamsCache.delete(key));
    teamsCache.set(key, p);
  }
  return teamsCache.get(key)!;
}

export interface PitchRole {
  code: string;
  label: string;
  x: number;
  y: number;
  starts: number;
  season_starts: number;
  main: boolean;
}

export interface PlayerFormation {
  formation: string;
  starts: number;
  // ontbreken bij een oudere backend
  season_starts?: number;
  /** De 11 plekken in de formatie, met hoe vaak de speler er stond. */
  dots?: { x: number; y: number; starts: number; season_starts: number }[];
}

export interface PlayerPositions {
  main: string | null;
  main_label: string | null;
  fotmob_linked: boolean;
  total_starts: number;
  season_starts: number;
  formations: PlayerFormation[];
  roles: PitchRole[];
}

export interface PlayerSearchResult {
  total: number;
  items: PlayerSummary[];
}

export interface Transfer {
  transfer_date: string;
  transfer_season: string;
  from_club_name: string;
  to_club_name: string;
  from_club_crest_url: string | null;
  to_club_crest_url: string | null;
  from_club_id: number | null;
  to_club_id: number | null;
  transfer_type: "transfer" | "loan" | "loan_end";
  from_club_country: string | null;
  from_club_country_flag_url: string | null;
  to_club_country: string | null;
  to_club_country_flag_url: string | null;
  transfer_fee: string | null;
  market_value_at_transfer: string | null;
}

export interface Injury {
  season: string;
  injury: string;
  from_date: string;
  until_date: string;
  days: number | null;
  games_missed: number | null;
  club_name?: string | null;
  club_crest_url?: string | null;
  on_loan?: boolean | null;
  parent_club_name?: string | null;
  parent_club_crest_url?: string | null;
}

export interface Appearance {
  appearance_id: number;
  date: string;
  competition_id: string;
  goals: number;
  assists: number;
  minutes_played: number;
  yellow_cards: number;
  red_cards: number;
}

// Eén wedstrijd uit de samengevoegde lijst: FotMob waar mogelijk,
// Transfermarkt voor wat FotMob niet heeft (bekers, andere competities).
export interface MatchLogEntry {
  key: string;
  source: "fotmob" | "transfermarkt";
  date: string;
  competition_key: string;
  competition_id?: string | null;
  league_key?: string | null;
  match_id?: number | null;
  match_url?: string | null;
  team_id?: number | null;
  opponent_team_id?: number | null;
  opponent_club_id?: number | null;
  competition_name: string;
  competition_logo: string | null;
  competition_flag: string | null;
  home: boolean | null;
  opponent_name: string | null;
  opponent_logo: string | null;
  /** ploeg waarvoor de speler in deze wedstrijd speelde */
  team_name?: string | null;
  team_logo?: string | null;
  team_club_id?: number | null;
  goals_for: number | null;
  goals_against: number | null;
  result: "W" | "D" | "L" | null;
  minutes: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  started: boolean | null;
  rating: number | null;
  xg: number | null;
  xa: number | null;
  /** gespeeld (basis/invaller) of waarom niet: bank, niet in de selectie, geblesseerd, ... */
  status?: MatchStatus;
  /** verwachte terugkeer bij een blessure (FotMob) */
  expected_return?: string | null;
}

export type MatchStatus =
  | "basis"
  | "invaller"
  | "gespeeld"
  | "bank"
  | "niet_in_selectie"
  | "geblesseerd"
  | "geschorst"
  | "interland"
  | "onbekend";

export interface MatchLog {
  /** wedstrijden van zijn ploeg (lopend seizoen) waarin hij niet speelde */
  missed_count?: number;
  fotmob_linked: boolean;
  fotmob_count: number;
  transfermarkt_count: number;
  /** Begin van het lopende seizoen in zijn competitie (JJJJ-MM-DD); ontbreekt bij een oudere backend. */
  season_start?: string | null;
  matches: MatchLogEntry[];
}

export interface Valuation {
  date: string;
  market_value_in_eur: number;
  club_name: string | null;
  club_crest_url: string | null;
}

export interface FotmobCareerEntry {
  team: string | null;
  team_id: number | null;
  club_id: number | null;
  logo_url: string | null;
  start: string | null;
  end: string | null;
  active: boolean;
  kind: "loan" | "loan_end" | "free" | "transfer" | null;
  appearances: number | null;
  goals: number | null;
  assists: number | null;
}

/** Loopbaan volgens de FotMob-spelerspagina (enkel als Transfermarkt geen transfers heeft). */
export interface FotmobHistory {
  fetched_at: string | null;
  career: FotmobCareerEntry[];
  national: FotmobCareerEntry[];
  transfers: {
    date: string | null;
    from_team: string | null;
    from_club_id: number | null;
    to_team: string | null;
    to_club_id: number | null;
    on_loan: boolean;
    fee: number | null;
    fee_kind: string | null;
  }[];
  values: { date: string; value: number; team: string | null; logo_url: string | null; source: string | null }[];
  contract_end: string | null;
  trophies?: {
    team: string | null;
    club_id: number | null;
    logo_url: string | null;
    competition: string | null;
    won: string[];
    runner_up: string[];
  }[];
  /** Percentielen (0-1) tegenover spelers op dezelfde positie. */
  traits?: { group: string; items: { key: string; title: string; value: number }[] } | null;
}

export interface PlayerDetail {
  fotmob_history?: FotmobHistory | null;
  /** Profiel enkel uit FotMob: geen contract, transfers, waardeverloop, voet of lengte. */
  fotmob_only?: boolean;
  player: Record<string, unknown> & PlayerSummary;
  /** Sterkte van zijn competitie (Opta Power Rankings). */
  level?: { level_rating: number; level_rank: number; level_league: string; level_factor: number } | null;
  transfers: Transfer[];
  valuations: Valuation[];
  injuries: Injury[];
  appearances: Appearance[];
  match_log: MatchLog;
  availability: Availability | null;
  positions?: PlayerPositions;
  debut?: DebutInfo | null;
  debut_fotmob?: FotmobDebut | null;
}

export interface DebutInfo {
  competition_id?: string | null;
  club_crest_url: string | null;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  competition_country: string | null;
}

/** Debuut hoogste klasse volgens de FotMob-loopbaan (als Transfermarkt het niet geeft). */
export interface FotmobDebut extends DebutInfo {
  competition: string;
  season: string | null;
  club: string | null;
  source: "fotmob";
}

export type FormResult = "W" | "D" | "L";

/** Wedstrijd achter een vormbolletje (zelfde volgorde als form). */
export interface FormMatch {
  league_key: string;
  match_id: number;
  title: string | null;
}

/** Waar links naartoe gaan (backend/app/links.py). */
export interface LinkIndex {
  fotmob_offset: number;
  clubs: number[];
  competitions: string[];
  aliases: Record<string, number>;
  teams: Record<string, number>;
  leagues: Record<string, string>;
  split: Record<string, Record<string, string>>;
  cups: Record<string, string>;
  /** Nog onbekende ploegen in een loting ("Winner SF 1"): geen link. */
  placeholders: number[];
}

export function getLinks(): Promise<LinkIndex> {
  return getJson("/api/links");
}

// Sportieve stand van een club (FotMob): plaats, W/G/V, punten, vorm.
export interface ClubStanding {
  position?: number | null;
  played?: number | null;
  wins?: number | null;
  draws?: number | null;
  losses?: number | null;
  goals_for?: number | null;
  goals_against?: number | null;
  goal_diff?: number | null;
  points?: number | null;
  league_size?: number | null;
  league_label?: string | null;
  form?: FormResult[] | null;
  form_matches?: FormMatch[] | null;
}

export interface ClubSummary extends ClubStanding {
  club_id: number;
  name: string;
  domestic_competition_id: string;
  squad_size: number | null;
  average_age: number | null;
  total_market_value: string | null;
  market_value?: number | null;
  crest_url: string | null;
  stadium_name: string | null;
  stadium_seats?: number | null;
  coach_name?: string | null;
  foreigners_percentage?: number | null;
  national_team_players?: number | null;
  competition_name?: string | null;
  competition_country?: string | null;
  competition_tier?: string | null;
  competition_logo_url?: string | null;
  competition_flag_url?: string | null;
}

export interface ClubMatch {
  league_key: string;
  match_id: number;
  date: string | null;
  competition: string;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  home: boolean;
  opponent_id: number | null;
  opponent_name: string;
  opponent_club_id: number | null;
  goals_for: number | null;
  goals_against: number | null;
  result: FormResult | null;
  finished: boolean;
}

export interface ClubTableRow {
  group: string | null;
  fm_team_id: number;
  name: string;
  position: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  scores: string;
  goal_diff: number;
  points: number;
  club_id: number | null;
  is_current: boolean;
  form: FormResult[];
  form_matches?: FormMatch[];
}

export interface TeamStat {
  key: string;
  label: string;
  value: number;
  rank: number;
  total: number;
  higher_better: boolean;
}

export interface ClubSport extends ClubStanding {
  league_key?: string;
  league_logo_url?: string | null;
  league_flag_url?: string | null;
  fm_team_id: number;
  recent: ClubMatch[];
  upcoming: ClubMatch[];
  table: ClubTableRow[];
  team_stats: TeamStat[];
}

export interface ClubDetail {
  /** Club enkel uit FotMob (competitie zonder Transfermarkt-data). */
  fotmob_only?: boolean;
  /** Ploeg zonder clubprofiel (bv. nationale ploeg): enkel uitslagen, programma en stand. */
  fotmob_team?: boolean;
  club: ClubSummary & Record<string, unknown>;
  squad: PlayerSummary[];
  loaned_out: PlayerSummary[];
  sport: ClubSport | null;
}

export interface Competition {
  competition_id: string;
  name: string;
  country: string;
  /** EUR, SAM (Zuid-Amerika), NAM (Noord- en Midden-Amerika), AFR, ASI, OCE */
  continent?: string | null;
  tier: string;
  tier_label?: string | null;
  flag_url: string | null;
  logo_url: string | null;
  club_count: number;
  total_value?: number | null;
  avg_club_value?: number | null;
  avg_age?: number | null;
  top_club_name?: string | null;
  top_club_id?: number | null;
  top_club_crest_url?: string | null;
  fotmob_league?: string | null;
  fm_logo_url?: string | null;
  leader_name?: string | null;
  leader_team_id?: number | null;
  leader_club_id?: number | null;
  leader_points?: number | null;
  leader_played?: number | null;
}

export interface CompetitionClub extends ClubStanding {
  club_id: number;
  name: string;
  crest_url: string | null;
  squad_size: number | null;
  average_age: number | null;
  total_market_value: string | null;
  market_value: number | null;
  foreigners_percentage: number | null;
  stadium_name: string | null;
  coach_name: string | null;
  fm_team_id: number | null;
}

export interface CompetitionDetail {
  competition: Omit<Competition, "country"> & { country: string | null; player_count: number | null };
  clubs: CompetitionClub[];
  fotmob: {
    league_key: string;
    label: string;
    logo_url: string | null;
    flag_url: string | null;
    team_clubs: Record<string, number>;
    /** FotMob-competitie bevat meerdere reeksen: enkel de ploegen uit team_clubs tonen. */
    only_listed_teams?: boolean;
  } | null;
}

export function getAllTeamStats(leagueKey: string): Promise<Record<string, FotmobLeaderboardRow[]>> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/team-stats-all`);
}

export function getAllPlayerStats(leagueKey: string, top = 15): Promise<Record<string, FotmobLeaderboardRow[]>> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/player-stats-all?top=${top}`);
}

export function getCompetition(competitionId: string): Promise<CompetitionDetail> {
  return getJson(`/api/competitions/${encodeURIComponent(competitionId)}`);
}

export interface FotmobLeague {
  key: string;
  label: string;
}

export interface FotmobStanding {
  group_name: string | null;
  team_id: number;
  name: string;
  idx: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  scores_str: string;
  goal_con_diff: number;
  pts: number;
  /** wat deze plaats oplevert (FotMob-legende), bv. "championsleague", "relegation" */
  zone_key?: string | null;
  zone_title?: string | null;
  zone_color?: string | null;
  /** competitie bij promotie/degradatie */
  zone_target?: string | null;
}

export interface FotmobLeaderboardRow {
  fotmob_id?: number;
  player_id?: number | null;
  team_id: number;
  name: string;
  value: number;
  rank: number;
}

export interface FotmobShot {
  x: number;
  y: number;
  event_type: string;
  expected_goals: number;
  minute: number;
  situation: string | null;
  shot_type: string | null;
  is_on_target?: boolean | null;
  on_goal_x?: number | null;
  on_goal_y?: number | null;
  expected_goals_on_target?: number | null;
  is_own_goal?: boolean | null;
  league_key?: string | null;
  match_id?: number | null;
  player_name?: string | null;
  team_id?: number | null;
  home_id?: number | null;
  away_id?: number | null;
  home_name?: string | null;
  away_name?: string | null;
  goal_home_score?: number | null;
  goal_away_score?: number | null;
  match_date?: string | null;
  score?: string | null;
  round?: string | null;
  competition?: string | null;
}

export interface KeeperStatItem {
  key: string;
  label: string;
  kind: "count" | "decimal" | "pct";
  lower_is_better: boolean;
  total: number | null;
  per90: number | null;
  percentile: number | null;
  peers?: number;
  median?: number;
  basis?: "pct" | "per90";
}

export interface KeeperProfile {
  sections: { title: string; items: KeeperStatItem[] }[];
  radar: KeeperStatItem[];
  headline: {
    saves: number | null;
    save_pct: number | null;
    conceded: number | null;
    clean_sheets: number | null;
    prevented: number | null;
    rating: number | null;
  };
  peers: number;
}

export interface StatPercentile {
  percentile: number;
  value: number;
  median: number | null;
  peers: number | null;
  basis: "per90" | "mean" | "total" | "max" | "pct";
  lower_is_better: boolean;
  /** "fotmob": cijfer en percentiel rechtstreeks van de FotMob-spelerspagina. */
  source?: "fotmob";
  /** Bij basis per90: hetzelfde, maar op het seizoenstotaal (knop "Totaal"). */
  total?: { percentile: number; value: number; median: number | null; peers: number | null };
}

export interface PercentileDetail {
  value: number;
  rank: number;
  peers: number;
  median: number;
  best: number;
  unit: "total" | "per90" | "pct";
  lower_is_better: boolean;
}

export interface ShotSummary {
  shots?: number;
  on_target?: number;
  goals?: number;
  xg?: number;
  on_target_pct?: number;
  shots_faced?: number;
  goals_conceded?: number;
  saves?: number;
  xgot?: number;
  save_pct?: number;
}

export interface FotmobStatEntry {
  group: string;
  value: number;
}

export interface FotmobPlayerMatch {
  matched: boolean;
  reason?: "no_club" | "no_player";
  club_name?: string | null;
  competition?: string | null;
  league_key?: string;
  league_label?: string;
  fotmob_name?: string;
  matches_played?: number;
  totals?: Record<string, FotmobStatEntry>;
  percentiles?: Record<string, number>;
  percentile_details?: Record<string, PercentileDetail>;
  competitions?: {
    key: string;
    label: string;
    /** Seizoen van die competitie, bv. "2025/2026" of "2026". */
    season?: string;
    matches: number;
    logo_url?: string | null;
    flag_url?: string | null;
  }[];
  /** Gekozen seizoen (leeg bij "alle competities" over alle seizoenen). */
  season?: string | null;
  position_label?: string | null;
  /** Statistieken op de radar (per positie gekozen). */
  radar_stats?: string[];
  /** Positiegroep waarmee de radar vergelijkt ("aanvallers", ...); null = alle spelers. */
  radar_peers?: string | null;
  stat_percentiles?: Record<string, StatPercentile>;
  keeper_profile?: KeeperProfile | null;
  radar_type?: "keeper" | "outfield";
}

export interface ShotmapCompetition {
  key: string;
  label: string;
  shots: number;
}

export interface FotmobShotmap {
  matched: boolean;
  fotmob_name?: string;
  league_key?: string;
  competitions?: ShotmapCompetition[];
  shots?: FotmobShot[];
  shot_summary?: ShotSummary;
}

export const ALL_LEAGUES = "all";

export function getFotmobShotmap(
  playerId: number,
  role: "player" | "keeper",
  league?: string,
): Promise<FotmobShotmap> {
  const params = new URLSearchParams({ role });
  if (league) params.set("league", league);
  return getJson(`/api/fotmob/shotmap/${playerId}?${params.toString()}`);
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    throw new Error(`API-fout (${res.status}) bij ${path}`);
  }
  return res.json() as Promise<T>;
}

export type SortOrder = "asc" | "desc";

export interface PlayerFilters {
  q?: string;
  positions?: string[];
  nationalities?: string[];
  feet?: string[];
  competitionIds?: string[];
  excludeCompetitionIds?: string[];
  /** werelddeel van de competitie waar de speler speelt (EUR, SAM, NAM, AFR, ASI, OCE) */
  continents?: string[];
  minAge?: number;
  maxAge?: number;
  minValue?: number;
  maxValue?: number;
}

// Filters die Potentie en Signalen delen met Spelers zoeken.
export type SharedPlayerFilters = Pick<
  PlayerFilters,
  "positions" | "competitionIds" | "excludeCompetitionIds" | "nationalities" | "feet"
>;

export function appendPlayerFilterParams(params: URLSearchParams, filters: SharedPlayerFilters | undefined) {
  if (!filters) return params;
  const list = (key: string, values?: string[]) => values?.length && params.set(key, values.join(","));
  list("position", filters.positions);
  list("nationality", filters.nationalities);
  list("foot", filters.feet);
  list("competition_id", filters.competitionIds);
  list("exclude_competition_id", filters.excludeCompetitionIds);
  return params;
}

export function searchPlayers(
  filters: PlayerFilters,
  sort: string = "market_value",
  order: SortOrder = "desc",
  limit = 50,
  offset = 0,
): Promise<PlayerSearchResult> {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  const list = (key: string, values?: string[]) => values?.length && params.set(key, values.join(","));
  list("position", filters.positions);
  list("nationality", filters.nationalities);
  list("foot", filters.feet);
  list("competition_id", filters.competitionIds);
  list("exclude_competition_id", filters.excludeCompetitionIds);
  list("continent", filters.continents);
  if (filters.minAge != null) params.set("min_age", String(filters.minAge));
  if (filters.maxAge != null) params.set("max_age", String(filters.maxAge));
  if (filters.minValue != null) params.set("min_value", String(filters.minValue * 1_000_000));
  if (filters.maxValue != null) params.set("max_value", String(filters.maxValue * 1_000_000));
  params.set("sort", sort);
  params.set("order", order);
  params.set("limit", String(limit));
  if (offset) params.set("offset", String(offset));
  return getJson(`/api/players?${params.toString()}`);
}

export interface NamedCount {
  name: string;
  count: number;
  flag_url?: string | null;
}

export function listNationalities(): Promise<NamedCount[]> {
  return getJson("/api/players/meta/nationalities");
}

export function listFeet(): Promise<string[]> {
  return getJson("/api/players/meta/feet");
}

export function getPlayer(playerId: number): Promise<PlayerDetail> {
  return getJson(`/api/players/${playerId}`);
}

// Alle clubs in 1 keer (de pagina filtert en sorteert zelf).
let clubsPromise: Promise<ClubSummary[]> | null = null;
export function listClubs(): Promise<ClubSummary[]> {
  if (!clubsPromise) {
    clubsPromise = getJson<ClubSummary[]>("/api/clubs");
    clubsPromise.catch(() => (clubsPromise = null));
  }
  return clubsPromise;
}

export function getClub(clubId: number): Promise<ClubDetail> {
  return getJson(`/api/clubs/${clubId}`);
}

export function listCompetitions(): Promise<Competition[]> {
  return getJson("/api/competitions");
}

export function listFotmobLeagues(): Promise<FotmobLeague[]> {
  return getJson("/api/fotmob/leagues");
}

export function getFotmobStandings(leagueKey: string): Promise<FotmobStanding[]> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/standings`);
}

export function getFotmobPlayerStatKeys(leagueKey: string): Promise<string[]> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/player-stat-keys`);
}

export function getFotmobPlayerMatch(playerId: number, league?: string): Promise<FotmobPlayerMatch> {
  const query = league ? `?league=${encodeURIComponent(league)}` : "";
  return getJson(`/api/fotmob/player-match/${playerId}${query}`);
}

export function getFotmobPlayerStats(
  leagueKey: string,
  stat: string,
): Promise<FotmobLeaderboardRow[]> {
  return getJson(
    `/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/player-stats?stat=${encodeURIComponent(stat)}`,
  );
}

export function getFotmobTeamStatKeys(leagueKey: string): Promise<string[]> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/team-stat-keys`);
}

export function getFotmobTeamStats(leagueKey: string, stat: string): Promise<FotmobLeaderboardRow[]> {
  return getJson(
    `/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/team-stats?stat=${encodeURIComponent(stat)}`,
  );
}

export interface FotmobMatch {
  match_id: number;
  round: string | null;
  date: string | null;
  home_id: number;
  home_name: string;
  away_id: number;
  away_name: string;
  score: string | null;
  finished: boolean;
}

export function getFotmobMatches(leagueKey: string): Promise<FotmobMatch[]> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/matches`);
}

export interface FotmobMatchTeam {
  id: number;
  name: string;
  image_url: string | null;
  color: string;
}

export interface FotmobMatchTopStat {
  title: string;
  home: number | string;
  away: number | string;
  /** Rubriek van FotMob ("Top stats", "Shots", "Passes", ...). */
  group?: string;
}

export interface FotmobLineupStat {
  label: string;
  value: number | string;
  total?: number | null;
}

export interface FotmobLineupPlayer {
  shirt_number: number | string | null;
  name: string;
  player_id: number | null;
  fotmob_id?: number | null;
  photo_url?: string | null;
  rating: number | null;
  age?: number | null;
  country?: string | null;
  role?: string | null;
  market_value?: number | null;
  goals?: number;
  assists?: number;
  own_goals?: number;
  yellow?: number;
  red?: number;
  sub_in?: number | null;
  sub_out?: number | null;
  potm?: boolean;
  stats?: FotmobLineupStat[];
  /** Plaats in de formatie (0-1): x = eigen doel -> middenlijn, y = breedte. */
  x?: number | null;
  y?: number | null;
}

export interface FotmobLineupTeam {
  name: string;
  formation: string;
  coach?: string | null;
  coach_id?: number | null;
  starters: FotmobLineupPlayer[];
  subs: FotmobLineupPlayer[];
}

export interface FotmobMatchShot extends FotmobShot {
  player_id: number | null;
  player_name: string;
  team_id: number;
}

export interface MatchTimelineEvent {
  type: "Goal" | "Card" | "Substitution" | "Half";
  minute: number | null;
  added: number | null;
  is_home: boolean | null;
  player?: string | null;
  player_id?: number | null;
  assist?: string | null;
  assist_id?: number | null;
  own_goal?: boolean;
  penalty?: boolean;
  score?: [number | null, number | null] | null;
  card?: string | null;
  player_in?: string | null;
  player_in_id?: number | null;
  player_out?: string | null;
  player_out_id?: number | null;
  injury?: boolean;
  label?: string | null;
}

export interface MatchScorer {
  name: string;
  player_id: number | null;
  minute: string | number | null;
  own_goal: boolean;
  penalty: boolean;
}

export interface FotmobMatchDetail {
  info?: {
    league_key: string;
    competition: string;
    competition_logo_url: string | null;
    competition_flag_url: string | null;
    date: string | null;
    round: string | null;
    stadium: string | null;
    city: string | null;
    referee: string | null;
    attendance: number | null;
    home_scorers: MatchScorer[];
    away_scorers: MatchScorer[];
  };
  home: FotmobMatchTeam & { club_id?: number | null };
  away: FotmobMatchTeam & { club_id?: number | null };
  score_str: string;
  status_reason: string;
  top_stats: FotmobMatchTopStat[];
  timeline?: MatchTimelineEvent[];
  momentum: { minute: number; value: number }[];
  lineup: { home: FotmobLineupTeam; away: FotmobLineupTeam };
  shots: FotmobMatchShot[];
}

export function getFotmobMatchDetail(leagueKey: string, matchId: number): Promise<FotmobMatchDetail> {
  return getJson(`/api/fotmob/leagues/${encodeURIComponent(leagueKey)}/matches/${matchId}`);
}

export interface PotentialCandidate extends LoanInfo, PlayingClub {
  current_club_id: number | null;
  player_id: number;
  competition_id?: string | null;
  name: string;
  age: string | null;
  position: string | null;
  sub_position?: string | null;
  current_club_name: string | null;
  current_club_crest_url: string | null;
  competition_display: string | null;
  competition_name: string | null;
  competition_tier: string | null;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  competition_country?: string | null;
  country: string | null;
  country_of_citizenship_flag_url: string | null;
  image_url: string | null;
  availability?: Availability | null;
  market_value_in_eur: number | null;
  market_value_source?: MarketValueInfo["market_value_source"];
  market_value_date?: string | null;
  foot?: string | null;
  contract_expiration_date?: string | null;
  recent_matches: number;
  recent_avg_minutes: number;
  recent_goals: number;
  recent_assists: number;
  recent_other_matches?: number;
  /** Wedstrijden van zijn ploeg(en) in de recente periode (gespeeld, bank of niet in de selectie). */
  recent_team_matches?: number;
  recent_bench?: number;
  recent_not_selected?: number;
  /** Minuten per ploegwedstrijd: bank en niet geselecteerd tellen als 0. */
  recent_minutes_per_team_match?: number;
  earlier_matches?: number;
  earlier_team_matches?: number;
  earlier_minutes_per_team_match?: number;
  // eerste elftal van de huidige club (wat de rij toont)
  first_matches: number;
  first_avg_minutes: number;
  first_goals: number;
  first_assists: number;
  first_other_matches: number;
  alt_team?: AltTeam | null;
  minutes_trend: number;
  scoring_trend: number;
  just_broke_through: boolean;
  /** Potentiescore, al gewogen naar het niveau van de competitie. */
  potential_score?: number;
  level_rating?: number | null;
  level_rank?: number | null;
  level_factor?: number | null;
}

export function getPotentialCandidates(
  maxAge = 23,
  recentDays = 30,
  minRecentMatches = 2,
  filters?: SharedPlayerFilters,
): Promise<PotentialCandidate[]> {
  const params = new URLSearchParams({
    max_age: String(maxAge),
    recent_days: String(recentDays),
    min_recent_matches: String(minRecentMatches),
  });
  appendPlayerFilterParams(params, filters);
  return getJson(`/api/potential?${params.toString()}`);
}

export interface CompareSeasonTotals {
  matches: number;
  goals: number;
  assists: number;
  minutes: number;
}

export interface ComparePlayer extends PlayerSummary {
  season_totals: CompareSeasonTotals;
}

export interface CompareResult {
  players: ComparePlayer[];
  valuations: { player_id: number; date: string; market_value_in_eur: number }[];
}

export function comparePlayers(ids: number[]): Promise<CompareResult> {
  return getJson(`/api/compare?ids=${ids.join(",")}`);
}

// Gemeenschappelijke spelersinfo van de signalenlijsten (zoals de andere lijsten).
export interface SignalPlayer extends LoanInfo, PlayingClub {
  current_club_id: number | null;
  player_id: number;
  name: string;
  competition_id?: string | null;
  age: string | null;
  position: string | null;
  sub_position?: string | null;
  foot?: string | null;
  image_url?: string | null;
  current_club_name: string | null;
  current_club_crest_url: string | null;
  country: string | null;
  country_of_citizenship_flag_url: string | null;
  contract_expiration_date: string | null;
  market_value_in_eur: number | null;
  market_value_source?: MarketValueInfo["market_value_source"];
  market_value_date?: string | null;
  competition_name: string | null;
  competition_tier: string | null;
  competition_logo_url: string | null;
  competition_flag_url: string | null;
  competition_country: string | null;
  competition_display: string | null;
  availability?: Availability | null;
}

export interface ContractSignal extends SignalPlayer {
  // zelfde cijfers als Spelers zoeken: eerste elftal, dit seizoen
  season_matches: number;
  season_minutes: number;
  season_goals: number;
  season_assists: number;
  season_other_matches: number;
  // "loan_end": enkel de huur loopt af (speler keert terug naar zijn moederclub)
  contract_type: "contract" | "loan_end";
  // club waar hij op huur speelt als Transfermarkt de moederclub als huidige club toont
  loan_club_name?: string | null;
  loan_club_id?: number | null;
}

export function getExpiringContracts(
  months = 6,
  filters?: SharedPlayerFilters,
  includeLoans = false,
): Promise<ContractSignal[]> {
  const params = appendPlayerFilterParams(
    new URLSearchParams({ months: String(months), include_loans: String(includeLoans) }),
    filters,
  );
  return getJson(`/api/signals/contracts?${params.toString()}`);
}

export interface ValueChangeSignal extends SignalPlayer {
  market_value_in_eur_toen: number;
  market_value_in_eur_nu: number;
  verandering_abs: number;
  verandering_pct: number;
  date_toen: string;
  date_nu: string;
}

export function getValueChanges(
  monthsBack = 6,
  direction: "up" | "down" = "up",
  sort: "abs" | "pct" = "abs",
  minValue = 0,
  filters?: SharedPlayerFilters,
  limit = 25,
): Promise<ValueChangeSignal[]> {
  const params = new URLSearchParams({
    months_back: String(monthsBack),
    direction,
    sort,
    min_value: String(minValue),
    limit: String(limit),
  });
  appendPlayerFilterParams(params, filters);
  return getJson(`/api/signals/value-changes?${params.toString()}`);
}

// --- Uitslagen: laatste speelronde per competitie (startpagina) ---
export interface ResultTeam {
  id: number | null;
  name: string;
  club_id: number | null;
  logo: string | null;
  /** huidige plaats in het klassement (enkel op de competitie-uitslagen) */
  rank?: number | null;
}

export interface ResultMatch {
  match_id: number;
  date: string | null;
  score: string | null;
  finished?: boolean;
  home: ResultTeam;
  away: ResultTeam;
}

export interface ResultLeague {
  league_key: string;
  label: string;
  season: string;
  kind: "league" | "cup" | "international";
  country: string | null;
  competition_id: string | null;
  level_rating: number | null;
  level_rank: number | null;
  logo_url: string | null;
  flag_url: string | null;
  round: string | null;
  last_date: string | null;
  matches: ResultMatch[];
}

export interface ResultRound {
  key: string;
  first: string | null;
  last: string | null;
  played: number;
  total: number;
}

export interface LeagueResults extends Omit<ResultLeague, "last_date"> {
  rounds: ResultRound[];
  round: string;
}

export function getLeagueResults(leagueKey: string, round?: string | null): Promise<LeagueResults> {
  const q = round ? `?round=${encodeURIComponent(round)}` : "";
  return getJson(`/api/fotmob/league-results/${encodeURIComponent(leagueKey)}${q}`);
}

export function getLatestResults(days = 10): Promise<{ leagues: ResultLeague[]; match_count: number }> {
  return getJson(`/api/fotmob/latest-results?days=${days}`);
}

// --- Alle cijfers van 1 speler in 1 wedstrijd ---
export interface MatchPlayerStat {
  name: string;
  value: number | null;
  total: number | null;
}

export interface MatchPlayerStats {
  matched: boolean;
  has_stats?: boolean;
  match?: { date: string | null; home: string | null; away: string | null; score: string | null };
  groups: { group: string; stats: MatchPlayerStat[] }[];
  shots: FotmobShot[];
}

export async function getMatchPlayerStats(leagueKey: string, matchId: number, playerId: number): Promise<MatchPlayerStats> {
  const d = await getJson<Partial<MatchPlayerStats>>(
    `/api/fotmob/match-player/${encodeURIComponent(leagueKey)}/${matchId}/${playerId}`,
  );
  return { matched: !!d.matched, has_stats: d.has_stats, match: d.match, groups: d.groups ?? [], shots: d.shots ?? [] };
}

// --- Belgisch amateurvoetbal (RBFA-export) ---
export interface RbfaReeks {
  reeks_id: string;
  reeks: string;
  niveau: string;
  rang: number | null;
  regio: string;
  ploegen?: number;
  gespeeld?: number;
  wedstrijden?: number;
  laatste?: string | null;
  leider?: string | null;
  leider_logo?: string | null;
  ploegen_lijst?: { team_id: number; naam: string; logo_url: string | null }[];
  heeft_wedstrijden?: boolean;
}

export interface RbfaTeamCard {
  team_id: number;
  naam: string;
  logo_url: string | null;
  club_id: number | null;
  stamnummer: string | null;
  gemeente: string | null;
  terrein: string | null;
  terrein_gemeente: string | null;
  jeugdlabel: string | null;
  aantal_ploegen: number | null;
  website: string | null;
}

export interface RbfaMatch {
  reeks_id: string;
  reeks?: string;
  niveau?: string;
  match_id: number;
  aftrap: string | null;
  status: string;
  thuis_team_id: number;
  thuisploeg: string;
  uit_team_id: number;
  uitploeg: string;
  goals_thuis: number | null;
  goals_uit: number | null;
  thuis_logo?: string | null;
  uit_logo?: string | null;
}

export interface RbfaStanding {
  positie: number;
  team_id: number;
  naam: string;
  logo_url: string | null;
  punten: number;
  gespeeld: number;
  gewonnen: number;
  gelijk: number;
  verloren: number;
  voor: number;
  tegen: number;
  saldo: number;
  vorm: ("W" | "D" | "L")[];
}

export interface RbfaPlayerSeason {
  reeks_id: string;
  team_id: number;
  speler: string;
  speler_key: string;
  ploeg?: string;
  logo_url?: string | null;
  op_wedstrijdblad: number | null;
  gespeeld: number | null;
  basis: number | null;
  ingevallen: number | null;
  minuten: number | null;
  doelpunten: number | null;
  penalties: number | null;
  eigen_goals: number | null;
  geel: number | null;
  rood: number | null;
  keeper: number | null;
  kapitein: number | null;
  /** Uit de Transfermarkt-koppeling (scripts/rbfa_tm_link.py); null als niet gekoppeld. */
  geboortedatum?: string | null;
  leeftijd?: number | null;
  tm_url?: string | null;
  /** false = enkel op naam gekoppeld (minder zeker) */
  tm_zeker?: boolean | null;
}

export interface RbfaClub {
  club_id: number;
  club: string | null;
  stamnummer: string | null;
  reeks_eerste_ploeg: string | null;
  niveau: string | null;
  regio: string | null;
  niveaus_club: string | null;
  disciplines: string | null;
  jeugdlabel: string | null;
  jeugdlabel_sterren: number | null;
  straat: string | null;
  postcode: string | null;
  gemeente: string | null;
  terrein: string | null;
  terrein_adres: string | null;
  terrein_postcode: string | null;
  terrein_gemeente: string | null;
  website: string | null;
  taal: string | null;
  kleuren_thuis: string | null;
  kleuren_uit: string | null;
  aantal_ploegen: number | null;
  jeugdploegen: number | null;
  vrouwenploegen: number | null;
  g_voetbal_ploegen: number | null;
  logo_url: string | null;
}

export interface RbfaEvent {
  minuut: number | null;
  team_id: number;
  type: "goal" | "penalty" | "owngoal" | "yellow" | "yellowred" | "red" | "in" | "out";
  speler: string;
  /** null = geen spelerspagina (bv. kaart voor een trainer) */
  speler_key: string | null;
  /** staflid met een trainerspagina (kaart voor een trainer) */
  trainer_key?: string | null;
}

export interface RbfaLineupPlayer {
  team_id: number;
  thuis: boolean;
  rugnummer: number | null;
  speler: string;
  speler_key: string;
  basis: boolean;
  keeper: boolean;
  kapitein: boolean;
  in_minuut: number | null;
  uit_minuut: number | null;
  minuten: number | null;
  goals: number | null;
  penalties: number | null;
  eigen_goals: number | null;
  geel: number | null;
  rood: number | null;
}

export interface RbfaMatchDetail {
  wedstrijd: RbfaMatch & {
    regio: string;
    scheidsrechter: string | null;
    assistent_1: string | null;
    assistent_2: string | null;
    terrein: string | null;
    gemeente: string | null;
    kunstgras: boolean;
    opstelling_beschikbaar: boolean;
  };
  events: RbfaEvent[];
  opstellingen: RbfaLineupPlayer[];
  /** enkel bij een geplande wedstrijd: wie is (verwacht) geschorst */
  geschorst: RbfaSuspension[];
  /** enkel bij een geplande wedstrijd */
  voorbeschouwing?: RbfaPreview | null;
  /** T1 per ploeg (gespeeld: van het wedstrijdblad, gepland: huidige T1) */
  trainers?: RbfaMatchTrainer[];
}

export interface RbfaMatchTrainer {
  team_id: number;
  naam: string;
  trainer_key: string;
  wedstrijden: number;
  ppw: number | null;
}

export interface RbfaStaffMember {
  naam: string;
  trainer_key: string;
  hoofdfunctie: string;
  alle_functies: string | null;
  heeft_pagina: boolean;
}

export interface RbfaTrainerTotals {
  wedstrijden: number;
  gewonnen: number;
  gelijk: number;
  verloren: number;
  ppw: number | null;
  winst_pct: number | null;
  voor: number;
  tegen: number;
  voor_pw: number | null;
  tegen_pw: number | null;
  clean_sheets: number;
  eerste: string | null;
  laatste: string | null;
}

export type RbfaTrainerStatus = "actief" | "andere_functie" | "andere_ploeg" | "gestopt";

/** Huidige rol volgens de export (T1 op het laatste wedstrijdblad of een andere functie in de staf). */
export interface RbfaTrainerNow {
  status: RbfaTrainerStatus;
  nu_team_id: number | null;
  nu_functie: string | null;
  nu_ploeg: string | null;
  nu_logo: string | null;
}

export interface RbfaTrainerRow extends RbfaTrainerTotals, RbfaTrainerNow {
  trainer_key: string;
  naam: string;
  team_id: number;
  ploeg: string | null;
  logo_url: string | null;
  reeks_id: string | null;
  reeks: string | null;
  niveau: string | null;
  rang: number | null;
  regio: string | null;
  provincie: string | null;
  ploegen: number;
}

export interface RbfaTrainerStint extends RbfaTrainerTotals {
  team_id: number;
  ploeg: string | null;
  logo_url: string | null;
  reeks_id: string | null;
  reeks: string | null;
  niveau: string | null;
  positie: number | null;
  aantal: number | null;
  geel: number | null;
  rood: number | null;
  huidig: boolean | null;
  ppw_anderen: number | null;
  wed_anderen: number;
}

export interface RbfaTrainerMatch {
  match_id: number;
  aftrap: string | null;
  team_id: number;
  ploeg: string | null;
  logo_url: string | null;
  thuis: boolean;
  voor: number;
  tegen: number;
  tegen_id: number | null;
  tegenstander: string;
  tegen_logo: string | null;
  uitslag: "W" | "D" | "L";
}

export interface RbfaTrainerDetail {
  trainer: { naam: string; trainer_key: string; laatste_team_id?: number } & Partial<RbfaTrainerNow>;
  totaal: RbfaTrainerTotals | null;
  thuis: RbfaTrainerTotals | null;
  uit: RbfaTrainerTotals | null;
  ploegen: RbfaTrainerStint[];
  functies: {
    team_id: number;
    hoofdfunctie: string;
    alle_functies: string | null;
    ploeg: string | null;
    logo_url: string | null;
    reeks_id: string | null;
    reeks: string | null;
    niveau: string | null;
  }[];
  vorm: ("W" | "D" | "L")[];
  wedstrijden: RbfaTrainerMatch[];
}

export function getRbfaTrainers(): Promise<{ trainers: RbfaTrainerRow[] }> {
  return getJson("/api/rbfa/trainers");
}

export type RbfaReeksTrainer = Omit<RbfaTrainerRow, "reeks_id" | "reeks" | "niveau" | "rang" | "regio" | "provincie"> & {
  positie: number | null;
};

export function getRbfaReeksTrainers(reeksId: string): Promise<{ trainers: RbfaReeksTrainer[] }> {
  return getJson(`/api/rbfa/trainers/reeks/${encodeURIComponent(reeksId)}`);
}

export function getRbfaTrainer(key: string): Promise<RbfaTrainerDetail> {
  return getJson(`/api/rbfa/trainers/${encodeURIComponent(key)}`);
}

export interface RbfaRecord {
  gespeeld: number;
  gewonnen: number;
  gelijk: number;
  verloren: number;
  voor: number;
  tegen: number;
  punten: number;
}

export interface RbfaPreviewTeam {
  team_id: number;
  thuis: boolean;
  stand: (Omit<RbfaRecord, "punten"> & { positie: number; punten: number; saldo: number; ploegen: number }) | null;
  vorm: {
    match_id: number;
    aftrap: string | null;
    thuis: boolean;
    tegen_id: number | null;
    tegen: string;
    tegen_logo: string | null;
    voor: number;
    tegen_goals: number;
    uitslag: "W" | "D" | "L";
  }[];
  thuis_uit: RbfaRecord;
  laatste5: RbfaRecord;
  topschutters: { speler_key: string; speler: string; doelpunten: number; gespeeld: number }[];
  geel: number;
  rood: number;
}

export interface RbfaPreview {
  ploegen: RbfaPreviewTeam[];
  onderling: RbfaMatch[];
  op_de_rand: RbfaCardRisk[];
  scheidsrechter: {
    naam: string;
    wedstrijden: number;
    geel_per_match: number;
    rood_per_match: number;
    thuiszeges_pct: number;
    goals_per_match: number;
  } | null;
}

export function getRbfaReeksen(): Promise<{ reeksen: RbfaReeks[]; geladen_op: string | null; laatste_wedstrijd: string | null }> {
  return getJson("/api/rbfa/reeksen");
}

export function getRbfaLatest(): Promise<{ reeksen: (RbfaReeks & { matches: RbfaMatch[] })[] }> {
  return getJson("/api/rbfa/laatste-uitslagen");
}

/** Verwachte schorsing voor de volgende wedstrijd van de ploeg (backend/app/rbfa_schorsingen.py). */
export interface RbfaSuspension {
  reeks_id: string;
  team_id: number;
  ploeg: string;
  logo_url: string | null;
  speler_key: string | null;
  speler: string;
  reden: "geel" | "tweede geel" | "rood";
  gele_kaarten: number;
  kaart_match_id: number;
  kaart_aftrap: string | null;
  volgende_match_id: number | null;
  volgende_aftrap: string | null;
  tegen_id: number | null;
  tegen: string | null;
  thuis: boolean | null;
}

export interface RbfaCardRisk {
  reeks_id: string;
  team_id: number;
  ploeg: string;
  logo_url: string | null;
  speler_key: string | null;
  speler: string;
  gele_kaarten: number;
  volgende_match_id: number | null;
  volgende_aftrap: string | null;
  tegen: string | null;
}

export interface RbfaSuspensions {
  drempel: number;
  geschorst: RbfaSuspension[];
  op_de_rand: RbfaCardRisk[];
}

export function getRbfaReeks(id: string): Promise<{
  reeks: RbfaReeks;
  ploegen: RbfaTeamCard[];
  klassement: RbfaStanding[];
  wedstrijden: RbfaMatch[];
  spelers: RbfaPlayerSeason[];
  schorsingen: RbfaSuspensions;
}> {
  return getJson(`/api/rbfa/reeksen/${encodeURIComponent(id)}`);
}

export function getRbfaTeam(id: number | string): Promise<{
  ploeg: RbfaReeks & Partial<RbfaStanding> & { team_id: number; naam: string; logo_url: string | null; club_id: number | null };
  club: RbfaClub | null;
  andere_ploegen: { team_id: number; naam: string; logo_url: string | null; reeks_id: string; reeks: string; niveau: string }[];
  wedstrijden: RbfaMatch[];
  spelers: RbfaPlayerSeason[];
  schorsingen: RbfaSuspensions;
  staf?: RbfaStaffMember[];
  t1_historiek?: (Pick<RbfaTrainerTotals, "wedstrijden" | "gewonnen" | "gelijk" | "verloren" | "ppw" | "eerste" | "laatste"> & {
    naam: string;
    trainer_key: string;
  })[];
}> {
  return getJson(`/api/rbfa/ploegen/${id}`);
}

export function getRbfaMatch(id: number | string): Promise<RbfaMatchDetail> {
  return getJson(`/api/rbfa/wedstrijden/${id}`);
}

export type RbfaPlayerMatch = RbfaMatch & Omit<RbfaLineupPlayer, "team_id" | "speler" | "speler_key">;

/** Eén seizoen bij één club, uit de Transfermarkt-kernen (nationale amateurreeksen, vanaf 2012). */
export interface RbfaCareerRow {
  seizoen: number;
  club: string;
  tm_club_id: number;
  competitie: string | null;
  /** huidige RBFA-benaming, bv. "2e Afdeling VV B"; null = club speelde toen buiten de nationale amateurreeksen */
  reeks: string | null;
  rang: number | null;
  rugnummer: number | null;
  vorige_club: string | null;
  /** RBFA-ploeg van die club op de site (huidig seizoen), als gekoppeld */
  rbfa_team_id: number | null;
  logo_url: string | null;
  /** "rbfa" = lopend seizoen uit de wedstrijdbladen, anders uit Transfermarkt */
  bron?: "rbfa" | "transfermarkt";
  reeks_id?: string;
  regio?: string;
}

export function getRbfaPlayer(key: string): Promise<{
  speler: RbfaPlayerSeason & {
    ploeg: string; reeks: string; niveau: string; regio: string;
    tm_id?: number | null; tm_naam?: string | null; nationaliteit?: string | null; tm_positie?: string | null;
    lengte_cm?: number | null; voet?: string | null; tm_methode?: string | null;
  };
  wedstrijden: RbfaPlayerMatch[];
  /** gespeelde wedstrijden van zijn ploeg zonder hem op het wedstrijdblad */
  niet_in_selectie?: Pick<RbfaMatch, "match_id" | "aftrap" | "thuis_team_id" | "thuisploeg" | "uit_team_id" | "uitploeg" | "goals_thuis" | "goals_uit">[];
  historiek: RbfaCareerRow[];
  /** club(s) waar Transfermarkt de speler dit seizoen nog bij zet, terwijl hij volgens de RBFA elders speelt */
  tm_afwijkend?: string | null;
}> {
  return getJson(`/api/rbfa/spelers/${encodeURIComponent(key)}`);
}

export function searchRbfa(q: string): Promise<{
  spelers: { speler_key: string; speler: string; ploeg: string; logo_url: string | null; team_id: number; reeks: string; gespeeld: number; doelpunten: number }[];
  ploegen: { team_id: number; naam: string; logo_url: string | null; reeks: string }[];
}> {
  return getJson(`/api/rbfa/zoek?q=${encodeURIComponent(q)}`);
}

export interface RbfaTeamRow {
  team_id: number;
  naam: string;
  logo_url: string | null;
  club_id: number | null;
  reeks_id: string;
  reeks: string;
  niveau: string;
  rang: number | null;
  regio: string;
  heeft_wedstrijden: boolean;
  positie: number | null;
  punten: number | null;
  gespeeld: number | null;
  ploegen_in_reeks: number;
  stamnummer: string | null;
  gemeente: string | null;
  postcode: string | null;
  terrein: string | null;
  terrein_gemeente: string | null;
  terrein_postcode: string | null;
  jeugdlabel: string | null;
  jeugdlabel_sterren: number | null;
  aantal_ploegen: number | null;
  jeugdploegen: number | null;
  vrouwenploegen: number | null;
  g_voetbal_ploegen: number | null;
  taal: string | null;
  website: string | null;
  provincie: string | null;
}

export function getRbfaTeams(): Promise<{ ploegen: RbfaTeamRow[] }> {
  return getJson("/api/rbfa/ploegen");
}

export interface RbfaPlayerRow {
  speler_key: string;
  speler: string;
  team_id: number;
  ploeg: string;
  logo_url: string | null;
  reeks_id: string;
  reeks: string;
  niveau: string;
  rang: number | null;
  regio: string;
  provincie: string | null;
  positie: number | null;
  gespeeld: number;
  basis: number;
  ingevallen: number;
  minuten: number;
  doelpunten: number;
  penalties: number;
  geel: number;
  rood: number;
  keeper: number;
  kapitein: number;
  goals_per90: number | null;
  min_per_goal: number | null;
  speeltijd_pct: number | null;
  geboortedatum: string | null;
  leeftijd: number | null;
  tm_url: string | null;
  tm_zeker: boolean | null;
}

export interface RbfaPlayerFilters {
  q?: string;
  niveau?: string;
  regio?: string;
  provincie?: string;
  reeks_id?: string;
  rol?: string;
  min_minuten?: number;
  min_leeftijd?: number;
  max_leeftijd?: number;
}

export function searchRbfaPlayers(
  filters: RbfaPlayerFilters,
  sort: string,
  limit = 60,
  offset = 0,
): Promise<{ total: number; spelers: RbfaPlayerRow[] }> {
  const params = new URLSearchParams({ sort, limit: String(limit), offset: String(offset) });
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "" && v !== 0) params.set(k, String(v));
  return getJson(`/api/rbfa/spelerslijst?${params.toString()}`);
}

// --- Trainers (T1) uit de FotMob-opstellingen ---------------------------------

export interface CoachTotals {
  matches: number;
  won: number;
  drawn: number;
  lost: number;
  ppg: number | null;
  win_pct: number | null;
  goals_for: number;
  goals_against: number;
  gf_pm: number | null;
  ga_pm: number | null;
  clean_sheets: number;
  yellow: number;
  red: number;
  first_date: string | null;
  last_date: string | null;
}

export interface CoachSummary extends CoachTotals {
  coach_id: number;
  coach_name: string;
  age: number | null;
  country: string | null;
  country_code: string | null;
  team_id: number | null;
  team_name: string | null;
  team_logo: string | null;
  league_key: string | null;
  league: string | null;
  teams: number;
  photo_url: string;
}

export interface CoachTeamRef {
  id: number | null;
  name: string | null;
  logo: string | null;
}

export interface CoachStint extends CoachTotals {
  team_id: number;
  team_name: string;
  team_logo: string | null;
  league_key: string;
  league: string;
  season: string;
}

export interface CoachMatch {
  league_key: string;
  league: string;
  season: string;
  match_id: number;
  date: string | null;
  round: string | null;
  is_home: boolean;
  team: CoachTeamRef;
  opponent: CoachTeamRef;
  goals_for: number;
  goals_against: number;
  result: FormResult;
  points: number;
  yellow: number;
  red: number;
}

export interface CoachDetail {
  coach: {
    coach_id: number;
    name: string;
    first_name: string | null;
    last_name: string | null;
    age: number | null;
    country: string | null;
    country_code: string | null;
    photo_url: string;
    current_team: CoachTeamRef;
    current_league: string;
  };
  totals: CoachTotals;
  home: CoachTotals | null;
  away: CoachTotals | null;
  stints: CoachStint[];
  seasons: { season: string; matches: number; points: number; ppg: number | null }[];
  form: FormResult[];
  matches: CoachMatch[];
}

export function listCoaches(minMatches = 5): Promise<{ total: number; coaches: CoachSummary[] }> {
  return getJson(`/api/coaches?min_matches=${minMatches}&sort=matches`);
}

export function getCoach(coachId: number | string): Promise<CoachDetail> {
  return getJson(`/api/coaches/${coachId}`);
}
