"""
Endpoints op de FotMob-tabellen (gevuld door scripts/fotmob_to_duckdb.py) -
standenlijsten, spelers-/teamleaderboards en wedstrijden over alle 99
competities (binnenlandse competities, bekers, interlands/EK/WK/CL/EL/ECL).

Bevat ook /player-match/{player_id}, dat een Transfermarkt-speler aan zijn
FotMob-seizoensdata koppelt (zelfde naam-matching-aanpak als
streamlit/fotmob.py, hier een eigen, globale - niet land-geschaalde -
kopie, zie _match_team()/_match_player() hieronder).
"""
import json
import re
import unicodedata

from fastapi import APIRouter, HTTPException, Query

from app.fotmob_raw import load_league, load_match, load_player
from app.db import DB_PATH, get_connection, to_records
from app.fotmob_only import FOTMOB_ID_OFFSET

router = APIRouter(prefix="/api/fotmob", tags=["fotmob"])

_SEASON_SUFFIX = re.compile(r"-\d{4}(-\d{4})?$")


# Competities met 2 fases per seizoen: de fase staat in de mapnaam
# (MEX_Liga_MX_Apertura-2026-2027). Binnen 1 seizoen komt Clausura na Apertura.
_PHASE = re.compile(r"_(Apertura|Clausura)(?=-\d{4}(-\d{4})?$)")
_PHASE_ORDER = {"Apertura": 1, "Clausura": 2}


def _season_sort(league_key: str) -> tuple:
    """Sorteersleutel van het seizoen in een sleutel: "-2025-2026" < "-2026-2027"; "-2026" < "-2027";
    "_Apertura-2026" < "_Clausura-2026"."""
    m = re.search(r"-(\d{4})(?:-(\d{4}))?$", league_key)
    p = _PHASE.search(league_key)
    phase = _PHASE_ORDER[p.group(1)] if p else 0
    return (int(m.group(2) or m.group(1)), int(m.group(1)), phase) if m else (0, 0, 0)


def _league_base(league_key: str) -> str:
    """Competitie zonder seizoen en zonder fase: MEX_Liga_MX_Apertura-2026-2027 -> MEX_Liga_MX."""
    return _SEASON_SUFFIX.sub("", _PHASE.sub("", league_key))


_current_cache: dict = {}


def _current_leagues(con) -> set:
    """De lopende competities: per competitie (zonder fase) enkel de nieuwste
    map. Vorige seizoenen (First_Division_A-2025-2026, BRA_Serie_B-2025 van een
    intussen gepromoveerde club, ...) horen er niet bij. Gecachet per databasebestand."""
    import os

    path = con.execute(
        "SELECT path FROM duckdb_databases() WHERE database_name = current_database()"
    ).fetchone()[0]
    key = (path, os.path.getmtime(path) if path and os.path.exists(path) else None)
    if key not in _current_cache:
        newest: dict[str, str] = {}
        for (league_key,) in con.execute("SELECT DISTINCT league_key FROM matches").fetchall():
            base = _league_base(league_key)
            if base not in newest or _season_sort(league_key) > _season_sort(newest[base]):
                newest[base] = league_key
        _current_cache.clear()
        _current_cache[key] = set(newest.values())
    return _current_cache[key]


# FotMob gebruikt soms de "officiële" naam i.p.v. de gangbare (sponsor)naam.
_DISPLAY_NAMES = {
    "First_Division_A": "Jupiler Pro League",
    "First_Division_A_Qualification": "Jupiler Pro League barrages",
    "First_Division_B": "Challenger Pro League",
    "BEL_Cup": "Croky Cup",
    "INTL_Friendlies": "Vriendschappelijk",
    "INTL_World_Cup": "WK",
    "BRA_Serie_A": "Brasileirão Série A",
    "BRA_Serie_B": "Brasileirão Série B",
    "BRA_Serie_C": "Brasileirão Série C",
    "BRA_Copa_do_Brasil": "Copa do Brasil",
    "ARG_Liga_Profesional_Clausura": "ARG Liga Profesional Clausura",
    "MEX_Liga_MX_Apertura": "Liga MX Apertura",
    "ARG_Primera_B_Nacional": "ARG Primera Nacional",
    "MEX_Liga_de_Expansion": "MEX Liga de Expansión",
    "USA_MLS": "MLS",
    "USA_Open_Cup": "US Open Cup",
    "INTL_Copa_Libertadores": "INTL Copa Libertadores",
    "INTL_Copa_Sudamericana": "INTL Copa Sudamericana",
    "INTL_CONCACAF_Champions_Cup": "INTL CONCACAF Champions Cup",
    "INTL_CONCACAF_Nations_League": "INTL CONCACAF Nations League",
}


def _label(league_key: str) -> str:
    base = _SEASON_SUFFIX.sub("", league_key)
    return _DISPLAY_NAMES.get(base) or base.replace("_", " ")


# --- Transfermarkt <-> FotMob matching -------------------------------
# Zelfde voorzichtige aanpak als streamlit/fotmob.py: automatische naam-
# matching, geen gok bij twijfel. Hier bewust GLOBAAL over alle 99
# competities (geen land-scoping zoals in de Streamlit-versie) - makkelijker
# te onderhouden (geen tweede kopie van de competitie->land-tabel), en de
# "kleinste overschot aan extra woorden, enkel bij eenduidigheid"-regel
# houdt foute matches ook globaal zeldzaam.
def _normalize(name) -> str:
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z ]", "", s.lower()).strip()


def _tokens(name) -> set:
    return set(_normalize(name).split())


# Clubtype-voorvoegsels verschillen soms tussen de bronnen ("PFC Sochi" bij
# FotMob, "FC Sochi" bij Transfermarkt). Enkel als terugval en enkel bij een
# EXACT gelijke rest - als subset matcht "United FC" anders elke "X United".
_CLUB_TYPE_TOKENS = {"fc", "pfc", "fk", "pfk", "afc", "sc", "cf"}


def _core_tokens(name) -> frozenset:
    words = _tokens(name)
    return frozenset((words - _CLUB_TYPE_TOKENS) or words)


def _match_team(con, club_name: str):
    """FotMob-namen zijn meestal KORTER dan Transfermarkt's volledige
    officiële naam (bv. FotMob "Napoli" vs TM "SSC Napoli") - de FotMob-
    tokens moeten dus een subset zijn van de TM-tokens, niet omgekeerd."""
    target = _tokens(club_name)
    if not target:
        return None
    teams = con.execute("SELECT DISTINCT league_key, team_id, name FROM teams").fetchall()
    candidates = []
    for league_key, team_id, name in teams:
        fm_tokens = _tokens(name)
        if fm_tokens and fm_tokens.issubset(target):
            candidates.append((league_key, int(team_id), len(target - fm_tokens)))
    best = []
    if candidates:
        min_extra = min(c[2] for c in candidates)
        best = [c for c in candidates if c[2] == min_extra]

    # Dezelfde club staat vaak onder hetzelfde team_id in meerdere
    # league_keys (competitie + beker + Europees bekertoernooi, bv. "Napoli"
    # in Serie_A + Coppa Italia + Champions League) - dat is geen echte
    # ambiguïteit (1 club), enkel de keuze van league_key staat nog open.
    if len({c[1] for c in best}) != 1:
        core = _core_tokens(club_name)
        best = [(lk, int(tid), 0) for lk, tid, name in teams if _core_tokens(name) == core]
        if len({c[1] for c in best}) != 1:
            return None
    team_id = best[0][1]
    return _home_league(con, team_id, [c[0] for c in best]), team_id


def _home_league(con, team_id: int, league_keys: list) -> str:
    """Kies de competitie met de meeste spelersstatistiek-data voor deze club
    - vrijwel altijd de binnenlandse competitie (veel meer wedstrijden dan
    een bekertoernooi), en daar wil je sowieso de seizoensstats van tonen."""
    # Van elke competitie enkel het nieuwste seizoen (vorige seizoenen zitten
    # ook in de data, bv. First_Division_A-2025-2026 naast -2026-2027).
    # Een club die vorig seizoen in een andere reeks speelde (promotie/degradatie)
    # heeft daar vaak meer wedstrijden: die vorige reeks telt niet mee.
    current = _current_leagues(con)
    if any(k in current for k in league_keys):
        league_keys = [k for k in league_keys if k in current]
    newest: dict[str, str] = {}
    for key in league_keys:
        base = _league_base(key)
        if base not in newest or _season_sort(key) > _season_sort(newest[base]):
            newest[base] = key
    league_keys = sorted(newest.values())
    if len(league_keys) == 1:
        return league_keys[0]
    placeholders = ",".join("?" for _ in league_keys)
    row = con.execute(
        f"""
        SELECT league_key, count(*) AS n FROM player_match_stats
        WHERE team_id = ? AND league_key IN ({placeholders})
        GROUP BY league_key ORDER BY n DESC LIMIT 1
        """,
        [team_id] + league_keys,
    ).fetchone()
    return row[0] if row else league_keys[0]


# Clubnamen verschillen vaak tussen de bronnen ("1.FC Nuremberg" vs
# "1. FC Nürnberg", "FC Bayern Munich" vs "Bayern München", "Stade Rennais
# FC" vs "Rennes"). Betrouwbaarder dan de naam: de SPELERS. Een
# Transfermarkt-kern en een FotMob-team met veel dezelfde spelersnamen zijn
# dezelfde club. Interlandcompetities tellen niet mee (anders lijkt Bayern
# op "Germany"). Enkel bij een duidelijke winnaar; anders valt
# _resolve_player() terug op de naammatching hierboven.
_NATIONAL_TEAM_LEAGUES = r"^INTL_(Nations_League|World_Cup|Friendlies|EURO|CONCACAF_Nations_League|Copa_America)"
_MIN_SHARED_PLAYERS = 5
_MIN_LEAD_OVER_RUNNER_UP = 1.5

_CLUB_TEAM_SQL = rf"""
WITH club_teams AS (
    SELECT DISTINCT league_key, team_id FROM teams
    WHERE NOT regexp_matches(league_key, '{_NATIONAL_TEAM_LEAGUES}')
      AND ($all_seasons OR list_contains($current::VARCHAR[], league_key))
), tm AS (
    SELECT current_club_id AS club_id, regexp_replace(lower(strip_accents(name)), '[^a-z ]', '', 'g') AS n
    FROM tm_players WHERE current_club_id IS NOT NULL GROUP BY 1, 2
), fm AS (
    SELECT DISTINCT s.team_id, regexp_replace(lower(strip_accents(s.player_name)), '[^a-z ]', '', 'g') AS n
    FROM player_match_stats s JOIN club_teams USING (league_key, team_id)
    UNION
    SELECT DISTINCT l.team_id, regexp_replace(lower(strip_accents(l.name)), '[^a-z ]', '', 'g')
    FROM leaderboard_player_stats l JOIN club_teams USING (league_key, team_id)
), overlap AS (
    SELECT tm.club_id, fm.team_id, count(*) AS shared FROM tm JOIN fm USING (n) GROUP BY 1, 2
), ranked AS (
    SELECT *, row_number() OVER w AS rk, coalesce(lead(shared) OVER w, 0) AS runner_up
    FROM overlap WINDOW w AS (PARTITION BY club_id ORDER BY shared DESC)
)
SELECT club_id, team_id FROM ranked
WHERE rk = 1 AND shared >= {_MIN_SHARED_PLAYERS} AND shared >= {_MIN_LEAD_OVER_RUNNER_UP} * runner_up
"""

_club_team_cache: dict = {"mtime": None, "map": {}}


def _club_team_map(con) -> dict:
    """Transfermarkt club_id -> FotMob team_id; herberekend na een rebuild."""
    mtime = DB_PATH.stat().st_mtime
    if _club_team_cache["mtime"] != mtime:
        # Eerst enkel de lopende seizoenen: een speler die deze zomer overkwam,
        # telt anders ook mee voor zijn club van vorig seizoen. Vorige seizoenen
        # enkel voor clubs zonder koppeling (bv. gedegradeerd naar een reeks die
        # FotMob niet heeft).
        current = sorted(_current_leagues(con))
        mapping = {
            int(c): int(t)
            for c, t in con.execute(_CLUB_TEAM_SQL, {"all_seasons": False, "current": current}).fetchall()
        }
        for c, t in con.execute(_CLUB_TEAM_SQL, {"all_seasons": True, "current": []}).fetchall():
            mapping.setdefault(int(c), int(t))
        # Clubs die uit FotMob zelf komen (scripts/fotmob_fallback.py): id = offset + team-id.
        for (club_id,) in con.execute(
            "SELECT club_id FROM tm_clubs WHERE club_id >= ?", [FOTMOB_ID_OFFSET]
        ).fetchall():
            mapping[int(club_id)] = int(club_id) - FOTMOB_ID_OFFSET
        _club_team_cache["map"] = mapping
        _club_team_cache["mtime"] = mtime
    return _club_team_cache["map"]


def _match_team_by_players(con, club_id):
    team_id = _club_team_map(con).get(int(club_id)) if club_id is not None else None
    if team_id is None:
        return None
    league_keys = [
        r[0]
        for r in con.execute(
            f"SELECT DISTINCT league_key FROM teams WHERE team_id = ? AND NOT regexp_matches(league_key, '{_NATIONAL_TEAM_LEAGUES}')",
            [team_id],
        ).fetchall()
    ]
    return (_home_league(con, team_id, league_keys), team_id) if league_keys else None


def _has_table(con, name: str) -> bool:
    return bool(
        con.execute("SELECT count(*) FROM information_schema.tables WHERE table_name = ?", [name]).fetchone()[0]
    )


def _match_player(con, league_key: str, team_id: int, last_name: str, full_name: str):
    # Leaderboards bevatten enkel spelers die in een toplijst staan; de
    # wedstrijddata bevat iedereen die gespeeld heeft; de afwezigenlijsten
    # ook langdurig geblesseerden die dit seizoen nog niet speelden.
    sql = """
        SELECT DISTINCT fotmob_id, name FROM leaderboard_player_stats WHERE league_key = ? AND team_id = ?
        UNION
        SELECT DISTINCT player_id, player_name FROM player_match_stats WHERE league_key = ? AND team_id = ?
    """
    params = [league_key, team_id, league_key, team_id]
    if _has_table(con, "unavailable_players"):
        sql += " UNION SELECT DISTINCT player_id, player_name FROM unavailable_players WHERE league_key = ? AND team_id = ?"
        params += [league_key, team_id]
    roster = con.execute(sql, params).fetchdf().drop_duplicates(subset=["fotmob_id"])
    if roster.empty:
        return None

    def fm_last_word(n):
        norm = _normalize(n)
        return norm.split()[-1] if norm else ""

    target_last = _normalize(last_name or "").split()[-1] if last_name else ""
    if target_last:
        cands = roster[roster["name"].map(fm_last_word) == target_last]
        if len(cands) == 1:
            return int(cands.iloc[0]["fotmob_id"]), cands.iloc[0]["name"]

    target_full = _normalize(full_name or "")
    if target_full:
        cands = roster[roster["name"].map(_normalize) == target_full]
        if len(cands) == 1:
            return int(cands.iloc[0]["fotmob_id"]), cands.iloc[0]["name"]

    # Dubbele familienamen staan vaak maar half bij Transfermarkt
    # ("Kalimuendo" vs FotMob "Kalimuendo-Muinga") - _normalize() plakt het
    # koppelteken weg, dus hier eerst splitsen. Enkel bij 1 kandidaat.
    if target_last:
        cands = roster[roster["name"].map(lambda n: target_last in _normalize(str(n).replace("-", " ")).split())]
        if len(cands) == 1:
            return int(cands.iloc[0]["fotmob_id"]), cands.iloc[0]["name"]
    return None


RADAR_STATS = ["Goals", "Total shots", "Chances created", "Touches", "Aerial duels won", "Defensive actions"]
# Radar per positie (t.o.v. positiegenoten, per 90 of als %): enkel wat voor
# die positie telt - geen luchtduels of verdediging bij een spits.
POSITION_RADAR_STATS = {
    "aanvallers": [
        "Goals", "Expected goals (xG)", "Total shots", "Touches in opposition box",
        "Successful dribbles", "Chances created", "Expected assists (xA)", "Assists",
    ],
    "middenvelders": [
        "Chances created", "Expected assists (xA)", "Passes into final third", "Pass accuracy",
        "Successful dribbles", "Recoveries", "Tackles", "Goals",
    ],
    "verdedigers": [
        "Tackles", "Interceptions", "Clearances", "Recoveries",
        "Aerial duels won %", "Ground duels won %", "Pass accuracy", "Passes into final third",
    ],
}
RATE_STATS = {"FotMob rating"}
MAX_STATS = {"Top speed"}
# Afgeleide percentages: naam -> statistiek met geslaagd (value) en pogingen (total).
PCT_STATS = {
    "Pass accuracy": "Accurate passes",
    "Long ball accuracy": "Accurate long balls",
    "Cross accuracy": "Accurate crosses",
    "Dribble success": "Successful dribbles",
    "Aerial duels won %": "Aerial duels won",
    "Ground duels won %": "Ground duels won",
}


def _add_derived_totals(con, totals: dict, stats_df, fm_id: int, league_sql: str, league_params: list) -> None:
    """Percentages (geslaagd / pogingen), duels gewonnen % en schoten met het
    hoofd (uit de schotentabel) erbij, zoals FotMob ze toont."""
    for name, base in PCT_STATS.items():
        sub = stats_df[(stats_df["stat_name"] == base) & stats_df["total"].notna()]
        attempts = float(sub["total"].sum())
        if attempts > 0:
            totals[name] = {"group": totals.get(base, {}).get("group", "Top stats"),
                            "value": round(float(sub["value"].sum()) / attempts * 100, 1)}
    won = totals.get("Duels won", {}).get("value", 0)
    lost = totals.get("Duels lost", {}).get("value", 0)
    if won + lost > 0:
        totals["Duels won %"] = {"group": "Duels", "value": round(won / (won + lost) * 100, 1)}
    headers = con.execute(
        f"""SELECT count(*) FROM shots WHERE player_id = ? AND shot_type = 'Header'
            AND NOT coalesce(is_own_goal, false) {league_sql}""",
        [fm_id] + league_params,
    ).fetchone()[0]
    totals["Headed shots"] = {"group": "Top stats", "value": float(headers)}
# Interne/overbodige velden - "Shot accuracy" bleek in de praktijk altijd
# exact gelijk aan "Shots on target" (dubbel veld, geen percentage), zelfde
# bevinding als eerder al gedaan voor de Streamlit-versie.
SKIP_STATS = {"Shotmap", "Fantasy assists", "Fantasy points", "xG + xA", "Shot accuracy"}


def _resolve_player(con, player_id: int):
    """Transfermarkt-speler -> (league_key van de huidige club, FotMob-id,
    FotMob-naam), of bij mislukken een dict met de reden ("reason":
    "no_club" = club niet in de FotMob-data, "no_player" = club wel, maar
    de speler komt (nog) niet voor in de wedstrijddata van die club)."""
    row = con.execute(
        """
        SELECT p.name, p.last_name, p.current_club_id, p.current_club_name, c.name AS competition
        FROM tm_players p LEFT JOIN tm_competitions c ON c.competition_id = p.current_club_domestic_competition_id
        WHERE p.player_id = ?
        """,
        [player_id],
    ).fetchone()
    if not row or not row[3]:
        return {"reason": "no_club"}
    name, last_name, club_id, club_name, competition = row
    team_match = _match_team_by_players(con, club_id) or _match_team(con, club_name)
    if not team_match:
        return {"reason": "no_club", "club_name": club_name, "competition": competition}
    league_key, team_id = team_match
    player_match = _match_player(con, league_key, team_id, last_name, name)
    if not player_match:
        # Nog niet gespeeld voor de huidige club (bv. pas getransfereerd): de
        # algemene koppeling (app/links.py) kent hem soms wel via een vorige club.
        from app.links import fotmob_id_of

        fm_id = fotmob_id_of(con, player_id)
        if fm_id:
            fm_name = con.execute(
                "SELECT min(player_name) FROM player_match_stats WHERE player_id = ?", [fm_id]
            ).fetchone()[0]
            if fm_name:
                return (league_key, fm_id, fm_name)
    if not player_match:
        team_name = con.execute("SELECT any_value(name) FROM teams WHERE team_id = ?", [team_id]).fetchone()[0]
        return {"reason": "no_player", "club_name": team_name or club_name, "league_label": _label(league_key)}
    return (league_key, *player_match)


@router.get("/player-match/{player_id}")
def fotmob_for_player(player_id: int, league: str | None = None):
    """FotMob-koppeling + seizoensstats/percentielen voor 1
    Transfermarkt-speler, voor 1 competitie of league=all (opgeteld over
    alle competities). Zonder (geldige) league: de competitie van de huidige
    club. {"matched": false, "reason": ...} als er geen koppeling is."""
    con = get_connection()
    try:
        resolved = _resolve_player(con, player_id)
        if isinstance(resolved, dict):
            return {"matched": False, **resolved}
        home_league, fm_id, fm_name = resolved

        comps = con.execute(
            """
            SELECT league_key, count(DISTINCT match_id) AS n FROM player_match_stats
            WHERE player_id = ? GROUP BY league_key ORDER BY n DESC
            """,
            [fm_id],
        ).fetchall()
        seasons = _player_seasons(con, fm_id, home_league)
        competitions = [_competition_entry(k, seasons.get(k), matches=int(n)) for k, n in comps]
        keys = [c["key"] for c in competitions]
        if not _is_all(league) and league not in keys:
            league = home_league if home_league in keys or not keys else keys[0]
        league_key = league
        league_sql, league_params = _league_filter(league, keys, seasons)

        stats_df = con.execute(
            f"""
            SELECT stat_name, stat_group, value, total
            FROM player_match_stats WHERE player_id = ? {league_sql}
            """,
            [fm_id] + league_params,
        ).fetchdf()
        matches_played = con.execute(
            f"""
            SELECT count(DISTINCT match_id) FROM player_match_stats
            WHERE player_id = ? {league_sql}
            """,
            [fm_id] + league_params,
        ).fetchone()[0]

        totals: dict = {}
        if not stats_df.empty:
            for name in stats_df["stat_name"].unique():
                if name in SKIP_STATS:
                    continue
                sub = stats_df[stats_df["stat_name"] == name]
                if name in RATE_STATS:
                    value = sub["value"].mean()
                elif name in MAX_STATS:  # topsnelheid: de hoogste, niet opgeteld
                    value = sub["value"].max()
                else:
                    value = sub["value"].sum()
                totals[name] = {"group": sub.iloc[0]["stat_group"], "value": round(float(value), 2)}
            _add_derived_totals(con, totals, stats_df, fm_id, league_sql, league_params)

        is_keeper = "Saves" in totals
        # Percentielen vergelijken binnen 1 competitie - over "alle
        # competities" heen bestaat er geen eerlijke vergelijkingsgroep.
        percentiles, percentile_details = {}, {}
        position_label, stat_percentiles = None, {}
        radar_stats = RADAR_STATS
        if not _is_all(league_key):
            position_label, stat_percentiles = _position_percentiles(con, league_key, fm_id)
            # Statistieken die enkel op de FotMob-spelerspagina staan (hoofdcompetitie, dit seizoen).
            for name, (value, pct_total, pct_90) in _page_season_stats(fm_id, league_key).items():
                totals[name] = {"group": "Page", "value": value}
                stat_percentiles[name] = {
                    "percentile": pct_90, "value": value, "median": None, "peers": None, "basis": "per90",
                    "lower_is_better": False, "source": "fotmob",
                    "total": {"percentile": pct_total, "value": value, "median": None, "peers": None},
                }
        if _is_all(league_key):
            pass
        elif matches_played >= 3 and is_keeper:
            percentiles, percentile_details = _keeper_percentiles(con, league_key, fm_id)
        elif matches_played >= 3 and _position_radar(position_label, stat_percentiles):
            radar_stats, percentiles, percentile_details = _position_radar(position_label, stat_percentiles)
        elif matches_played >= 3:
            placeholders = ",".join("?" for _ in RADAR_STATS)
            peers = con.execute(
                f"""
                WITH per_player_matches AS (
                    SELECT player_id, count(DISTINCT match_id) AS matches
                    FROM player_match_stats WHERE league_key = ?
                    GROUP BY player_id
                )
                SELECT s.player_id, s.stat_name, sum(s.value) AS total
                FROM player_match_stats s
                JOIN per_player_matches m ON m.player_id = s.player_id
                WHERE s.league_key = ? AND s.stat_name IN ({placeholders}) AND m.matches >= 3
                GROUP BY s.player_id, s.stat_name
                """,
                [league_key, league_key] + RADAR_STATS,
            ).fetchdf()
            for stat_name in RADAR_STATS:
                values = peers[peers["stat_name"] == stat_name]["total"]
                if len(values) < 2:
                    continue
                mine = totals.get(stat_name, {}).get("value", 0)
                rank = (values <= mine).sum()
                percentiles[stat_name] = round(float(rank) / len(values) * 100)
                percentile_details[stat_name] = _percentile_detail(mine, values, lower_is_better=False, unit="total")

        return {
            "matched": True,
            "league_key": league_key,
            "league_label": _all_label(league_key) if _is_all(league_key) else _label(league_key).removeprefix("INTL "),
            "season": None if league_key == ALL_LEAGUES else (league_key.split(":", 1)[1] if _is_all(league_key) else seasons.get(league_key, _season_of(league_key))),
            "competitions": competitions,
            "fotmob_name": fm_name,
            "matches_played": int(matches_played),
            "totals": totals,
            "percentiles": percentiles,
            "percentile_details": percentile_details,
            "radar_stats": radar_stats,
            # positie-radar: vergeleken met positiegenoten (anders alle spelers)
            "radar_peers": position_label if radar_stats is not RADAR_STATS else None,
            "position_label": position_label,
            "stat_percentiles": stat_percentiles,
            "keeper_profile": _keeper_profile(con, league_key, fm_id, keys, seasons) if is_keeper else None,
            "radar_type": "keeper" if is_keeper else "outfield",
        }
    finally:
        con.close()


POSITION_LABELS_NL = {0: "keepers", 1: "verdedigers", 2: "middenvelders", 3: "aanvallers"}
# Hoe minder, hoe beter - een lage waarde geeft hier een hoog (groen) percentiel.
LOWER_IS_BETTER_STATS = {
    "Big chances missed", "Conceded penalty", "Dispossessed", "Dribbled past", "Duels lost",
    "Error led to goal", "Fouls committed", "Goals conceded", "Missed penalty", "Offsides",
    "Own goal", "Red cards", "Yellow cards", "Shots off target",
}
TOTAL_BASIS_STATS = {"Minutes played", "Started"}
MEAN_BASIS_STATS = RATE_STATS
MIN_POSITION_PEERS = 5


def _position_percentiles(con, league_key: str, fm_id: int) -> tuple:
    """Percentiel per statistiek t.o.v. de positiegenoten (zelfde gebruikelijke
    positie, min. 3 wedstrijden) in 1 competitie. Telstatistieken per 90
    minuten, gemiddelden (rating, topsnelheid) als gemiddelde, minuten en
    basisplaatsen als totaal. -> (positielabel, {stat: detail})."""
    row = con.execute(
        "SELECT position_id FROM player_positions WHERE league_key = ? AND player_id = ?", [league_key, fm_id]
    ).fetchone()
    if not row:
        return None, {}
    position = row[0]
    df = con.execute(
        """
        WITH peers AS (
            SELECT player_id FROM player_positions WHERE league_key = ? AND position_id = ?
        ), played AS (
            SELECT player_id, sum(CASE WHEN stat_name = 'Minutes played' THEN value END) AS minutes
            FROM player_match_stats
            WHERE league_key = ? AND player_id IN (SELECT player_id FROM peers)
            GROUP BY player_id HAVING count(DISTINCT match_id) >= 3
        )
        SELECT s.player_id, s.stat_name, sum(s.value) AS total, avg(s.value) AS mean, max(s.value) AS maximum,
               any_value(p.minutes) AS minutes,
               sum(CASE WHEN s.total IS NOT NULL THEN s.value END) AS made, sum(s.total) AS attempts
        FROM player_match_stats s JOIN played p USING (player_id)
        WHERE s.league_key = ?
        GROUP BY s.player_id, s.stat_name
        UNION ALL
        SELECT h.player_id, 'Headed shots', count(*)::DOUBLE, NULL, NULL, any_value(p.minutes), NULL, NULL
        FROM shots h JOIN played p USING (player_id)
        WHERE h.league_key = ? AND h.shot_type = 'Header' AND NOT coalesce(h.is_own_goal, false)
        GROUP BY h.player_id
        """,
        [league_key, position, league_key, league_key, league_key],
    ).fetchdf()
    if df.empty or fm_id not in set(df["player_id"]):
        return POSITION_LABELS_NL.get(position), {}

    minutes = df.groupby("player_id")["minutes"].first().fillna(0)
    peers = minutes.index
    out = {}
    for stat, group in df.groupby("stat_name"):
        if stat in SKIP_STATS:
            continue
        g = group.set_index("player_id")
        season_totals = None
        if stat in MEAN_BASIS_STATS:
            values, basis = g["mean"].dropna(), "mean"
        elif stat in MAX_STATS:
            values, basis = g["maximum"].dropna(), "max"
        elif stat in TOTAL_BASIS_STATS:
            values, basis = g["total"].reindex(peers).fillna(0), "total"
        else:
            # Geen rij = die statistiek kwam nooit voor = 0.
            totals = g["total"].reindex(peers).fillna(0)
            played = minutes[minutes > 0]
            values, basis = (totals[played.index] / played * 90), "per90"
            season_totals = totals[played.index]
        if fm_id not in values.index or len(values) < MIN_POSITION_PEERS:
            continue
        lower = stat in LOWER_IS_BETTER_STATS
        out[stat] = {**_rank(values, fm_id, lower), "basis": basis, "lower_is_better": lower}
        if season_totals is not None:
            # Zelfde positiegenoten, maar op het seizoenstotaal (knop "Totaal").
            out[stat]["total"] = _rank(season_totals, fm_id, lower)

    # Percentages: geslaagd / pogingen, enkel spelers met minstens 1 poging.
    def add_pct(name: str, values) -> None:
        values = values.dropna()
        if fm_id in values.index and len(values) >= MIN_POSITION_PEERS:
            out[name] = {**_rank(values, fm_id, False), "basis": "pct", "lower_is_better": False}

    for name, base in PCT_STATS.items():
        sub = df[df["stat_name"] == base].set_index("player_id")
        sub = sub[sub["attempts"] > 0]
        add_pct(name, sub["made"] / sub["attempts"] * 100)
    won = df[df["stat_name"] == "Duels won"].set_index("player_id")["total"].reindex(peers).fillna(0)
    lost = df[df["stat_name"] == "Duels lost"].set_index("player_id")["total"].reindex(peers).fillna(0)
    both = won + lost
    add_pct("Duels won %", (won / both * 100)[both > 0])
    return POSITION_LABELS_NL.get(position), out


def _position_radar(position_label, stat_percentiles: dict):
    """(stats, percentielen, details) voor de radar van een veldspeler, of None
    als er voor zijn positie te weinig statistieken zijn (min. 5)."""
    wanted = POSITION_RADAR_STATS.get(position_label or "")
    if not wanted:
        return None
    stats = [s for s in wanted if s in stat_percentiles and stat_percentiles[s].get("source") != "fotmob"]
    if len(stats) < 5:
        return None
    percentiles, details = {}, {}
    for name in stats:
        sp = stat_percentiles[name]
        pct = sp["basis"] == "pct"
        scale = 0.01 if pct else 1  # het radar-formaat verwacht een fractie voor %
        percentiles[name] = sp["percentile"]
        details[name] = {
            "value": round(sp["value"] * scale, 4),
            "rank": sp.get("rank"),
            "peers": sp["peers"],
            "median": round((sp["median"] or 0) * scale, 4),
            "best": round((sp.get("best") or 0) * scale, 4),
            "unit": "pct" if pct else "total" if sp["basis"] in ("total", "mean", "max") else "per90",
            "lower_is_better": sp["lower_is_better"],
        }
    return stats, percentiles, details


def _rank(values, fm_id: int, lower: bool) -> dict:
    """Percentiel van de speler binnen values. Mid-rank: gelijke waarden tellen
    half - anders staat een keeper met 0 assists (zoals bijna alle keepers)
    groen op 91% i.p.v. neutraal."""
    mine = values[fm_id]
    worse = (values > mine) if lower else (values < mine)
    equal = values == mine
    return {
        "percentile": round(float(worse.mean() + 0.5 * equal.mean()) * 100),
        "value": round(float(mine), 3),
        "median": round(float(values.median()), 3),
        "peers": int(len(values)),
        "rank": int(((values < mine) if lower else (values > mine)).sum()) + 1,
        "best": round(float(values.min() if lower else values.max()), 3),
    }


# --- Keeperprofiel (FotMob-stijl "Seizoensprestaties" + radar) -------------
# (sleutel, label, soort, lager_is_beter). soort: "count" = telling (totaal en
# per 90), "decimal" = kommagetal (totaal en per 90), "pct" = percentage.
KEEPER_SECTIONS = [
    ("Doelverdediging", [
        ("saves", "Reddingen", "count", False),
        ("save_pct", "Reddingspercentage", "pct", False),
        ("conceded", "Tegendoelpunten", "count", True),
        ("prevented", "Goals voorkomen", "decimal", False),
        ("clean_sheets", "Geen tegendoelpunten", "count", False),
        ("pen_saved", "Penaltyreddingen", "count", False),
        ("pen_conceded", "Penaltydoelpunten tegen", "count", True),
        ("pen_save_pct", "Penaltyreddingen %", "pct", False),
        ("errors", "Fout met doelpunt als gevolg", "count", True),
        ("sweeper", "Als laatste man gefungeerd", "count", False),
        ("high_claims", "Hoge vangbal", "count", False),
    ]),
    ("Verdeling", [
        ("acc_passes", "Succesvolle passes", "count", False),
        ("pass_pct", "Succesvolle passes %", "pct", False),
        ("long_acc", "Nauwkeurige lange ballen", "count", False),
        ("long_pct", "Nauwkeurige lange ballen %", "pct", False),
        ("chances", "Kansen gecreëerd", "count", False),
        ("xa", "Verwachte assists (xA)", "decimal", False),
    ]),
    ("Discipline", [
        ("yellow", "Gele kaarten", "count", True),
        ("red", "Rode kaarten", "count", True),
    ]),
]
KEEPER_RADAR = [
    ("long_pct", "Nauwkeurige lange ballen %"),
    ("sweeper", "Libero"),
    ("conceded", "Tegendoelpunten"),
    ("save_pct", "Reddingspercentage"),
    ("high_claims", "Hoge vangbal"),
    ("clean_sheets", "Geen tegendoelpunten"),
]
CLEAN_SHEET_MIN_MINUTES = 60
_KEEPER_STAT_NAMES = {
    "Minutes played": "minutes", "Saves": "saves", "Goals conceded": "conceded",
    "Goals prevented": "prevented", "Saved penalties": "pen_saved", "Error led to goal": "errors",
    "Acted as sweeper": "sweeper", "High claim": "high_claims", "Accurate passes": "acc_passes",
    "Accurate long balls": "long_acc", "Chances created": "chances", "Expected assists (xA)": "xa",
    "Yellow cards": "yellow", "Red cards": "red", "FotMob rating": "rating",
}


def _keeper_metrics(con, league_sql: str, league_params: list, player_ids: list):
    """Seizoenscijfers per keeper (1 rij per keeper) uit de per-wedstrijdstats."""
    import pandas as pd

    placeholders = ",".join("?" for _ in player_ids)
    names = list(_KEEPER_STAT_NAMES)
    rows = con.execute(
        f"""
        SELECT player_id, match_id, stat_name, value, total FROM player_match_stats
        WHERE player_id IN ({placeholders}) {league_sql}
          AND stat_name IN ({",".join("?" for _ in names)})
        """,
        player_ids + league_params + names,
    ).fetchdf()
    if rows.empty:
        return pd.DataFrame()
    rows["key"] = rows["stat_name"].map(_KEEPER_STAT_NAMES)
    per_match = rows.pivot_table(index=["player_id", "match_id"], columns="key", values="value", aggfunc="sum")
    attempts = rows[rows["key"].isin(["acc_passes", "long_acc"])].pivot_table(
        index="player_id", columns="key", values="total", aggfunc="sum"
    )
    for col in _KEEPER_STAT_NAMES.values():
        if col not in per_match.columns:
            per_match[col] = float("nan")
    per_match["clean_sheet"] = (
        (per_match["conceded"].fillna(0) == 0) & (per_match["minutes"].fillna(0) >= CLEAN_SHEET_MIN_MINUTES)
    ).astype(int)

    agg = per_match.drop(columns=["rating"]).fillna(0).groupby("player_id").sum()
    agg["rating"] = per_match["rating"].groupby("player_id").mean()
    agg["matches"] = per_match.groupby("player_id").size()
    agg = agg.rename(columns={"clean_sheet": "clean_sheets"})

    # Penaltydoelpunten tegen: uit de schoten (keeperId + strafschop + doelpunt).
    pen = con.execute(
        f"""
        SELECT keeper_id, count(*) FROM shots
        WHERE keeper_id IN ({placeholders}) {league_sql} AND situation = 'Penalty' AND event_type = 'Goal'
        GROUP BY keeper_id
        """,
        player_ids + league_params,
    ).fetchall()
    agg["pen_conceded"] = agg.index.map(dict(pen)).fillna(0).astype(float)

    faced = agg["saves"] + agg["conceded"]
    agg["save_pct"] = (agg["saves"] / faced.where(faced > 0)) * 100
    pens = agg["pen_saved"] + agg["pen_conceded"]
    agg["pen_save_pct"] = (agg["pen_saved"] / pens.where(pens > 0)) * 100
    for count_col, pct_col in (("acc_passes", "pass_pct"), ("long_acc", "long_pct")):
        tried = attempts[count_col] if count_col in attempts.columns else pd.Series(dtype=float)
        tried = tried.reindex(agg.index)
        agg[pct_col] = (agg[count_col] / tried.where(tried > 0)) * 100
    return agg


def _keeper_profile(con, league_key: str, fm_id: int, played: list | None = None, seasons: dict | None = None) -> dict | None:
    """Keeper-tegels, -secties (totaal + per 90 + percentiel) en -radar. Het
    percentiel vergelijkt met de andere keepers (min. 3 wedstrijden) in
    dezelfde competitie: tellingen per 90 minuten, percentages als
    percentage. Over "alle competities" enkel de cijfers, geen percentielen."""
    single = not _is_all(league_key)
    league_sql, league_params = _league_filter(league_key, played or [], seasons)
    peer_ids = [fm_id]
    if single:
        peer_ids = [
            r[0]
            for r in con.execute(
                """
                SELECT p.player_id FROM player_positions p
                JOIN player_match_stats s ON s.player_id = p.player_id AND s.league_key = p.league_key
                WHERE p.league_key = ? AND p.position_id = 0
                GROUP BY p.player_id HAVING count(DISTINCT s.match_id) >= 3
                """,
                [league_key],
            ).fetchall()
        ]
        if fm_id not in peer_ids:
            peer_ids.append(fm_id)
    agg = _keeper_metrics(con, league_sql, league_params, peer_ids)
    if agg.empty or fm_id not in agg.index:
        return None

    per90_factor = 90 / agg["minutes"].where(agg["minutes"] > 0)
    peers = agg[(agg["matches"] >= 3) & (agg["minutes"] > 0)] if single else agg.loc[[]]
    me = agg.loc[fm_id]

    def describe(key: str, kind: str, lower: bool) -> dict:
        total = me[key]
        per90 = total * per90_factor[fm_id] if kind != "pct" and pd_notna(per90_factor[fm_id]) else None
        item = {
            "key": key,
            "kind": kind,
            "lower_is_better": lower,
            "total": None if pd_isna(total) else round(float(total), 3),
            "per90": None if per90 is None or pd_isna(per90) else round(float(per90), 3),
            "percentile": None,
        }
        if len(peers) >= MIN_POSITION_PEERS and not pd_isna(total):
            values = peers[key] if kind == "pct" else peers[key] * (90 / peers["minutes"])
            values = values.dropna()
            mine = total if kind == "pct" else per90
            if fm_id in peers.index and len(values) >= MIN_POSITION_PEERS and mine is not None:
                worse = (values > mine) if lower else (values < mine)
                item["percentile"] = round(float(worse.mean() + 0.5 * (values == mine).mean()) * 100)
                item["peers"] = int(len(values))
                item["median"] = round(float(values.median()), 3)
                item["basis"] = "pct" if kind == "pct" else "per90"
        return item

    sections = [
        {"title": title, "items": [{"label": label, **describe(key, kind, lower)} for key, label, kind, lower in items]}
        for title, items in KEEPER_SECTIONS
    ]
    by_key = {i["key"]: i for s in sections for i in s["items"]}
    radar = [{**by_key[key], "label": label} for key, label in KEEPER_RADAR]
    headline = {
        "saves": by_key["saves"]["total"],
        "save_pct": by_key["save_pct"]["total"],
        "conceded": by_key["conceded"]["total"],
        "clean_sheets": by_key["clean_sheets"]["total"],
        "prevented": by_key["prevented"]["total"],
        "rating": None if pd_isna(me["rating"]) else round(float(me["rating"]), 2),
    }
    return {"sections": sections, "radar": radar, "headline": headline, "peers": int(len(peers))}


def pd_isna(v) -> bool:
    import pandas as pd

    return bool(pd.isna(v))


def pd_notna(v) -> bool:
    return not pd_isna(v)


def _percentile_detail(mine, values, *, lower_is_better: bool, unit: str) -> dict:
    """Wat er achter 1 percentiel zit: eigen waarde, plaats in de rangschikking,
    aantal vergeleken spelers en de mediaan van de competitie."""
    better = (values < mine) if lower_is_better else (values > mine)
    return {
        "value": round(float(mine), 3),
        "rank": int(better.sum()) + 1,
        "peers": int(len(values)),
        "median": round(float(values.median()), 3),
        "best": round(float(values.min() if lower_is_better else values.max()), 3),
        "unit": unit,
        "lower_is_better": lower_is_better,
    }


KEEPER_LOWER_IS_BETTER = {"Goals conceded per 90"}


def _keeper_percentiles(con, league_key: str, fm_id: int) -> tuple[dict, dict]:
    """Percentielen t.o.v. de andere keepers (spelers met de stat 'Saves',
    min. 3 wedstrijden) in dezelfde competitie - per 90 minuten, zodat een
    reservekeeper met 2 invalbeurten niet op seizoenstotalen vergeleken wordt."""
    df = con.execute(
        """
        WITH keepers AS (
            SELECT player_id FROM player_match_stats
            WHERE league_key = ? AND stat_name = 'Saves'
            GROUP BY player_id HAVING count(DISTINCT match_id) >= 3
        )
        SELECT player_id,
               sum(CASE WHEN stat_name = 'Minutes played' THEN value END) AS minutes,
               sum(CASE WHEN stat_name = 'Saves' THEN value END) AS saves,
               sum(CASE WHEN stat_name = 'Goals conceded' THEN value END) AS conceded,
               sum(CASE WHEN stat_name = 'Goals prevented' THEN value END) AS prevented,
               sum(CASE WHEN stat_name = 'High claim' THEN value END) AS claims,
               sum(CASE WHEN stat_name = 'Acted as sweeper' THEN value END) AS sweeper
        FROM player_match_stats JOIN keepers USING (player_id)
        WHERE league_key = ?
        GROUP BY player_id
        """,
        [league_key, league_key],
    ).fetchdf().fillna(0)
    df = df[df["minutes"] > 0].set_index("player_id")
    if fm_id not in df.index or len(df) < 2:
        return {}, {}

    per90 = 90 / df["minutes"]
    faced = df["saves"] + df["conceded"]
    metrics = {
        "Saves per 90": df["saves"] * per90,
        "Save percentage": (df["saves"] / faced.where(faced > 0)).fillna(0),
        "Goals prevented per 90": df["prevented"] * per90,
        "Goals conceded per 90": df["conceded"] * per90,
        "High claims per 90": df["claims"] * per90,
        "Sweeper actions per 90": df["sweeper"] * per90,
    }
    out, details = {}, {}
    for name, values in metrics.items():
        mine = values[fm_id]
        lower = name in KEEPER_LOWER_IS_BETTER
        better_or_equal = values >= mine if lower else values <= mine
        out[name] = round(float(better_or_equal.sum()) / len(values) * 100)
        details[name] = _percentile_detail(
            mine, values, lower_is_better=lower, unit="pct" if name == "Save percentage" else "per90"
        )
    return out, details


ALL_LEAGUES = "all"
ON_TARGET = "(coalesce(is_on_target, false) OR event_type = 'Goal')"


def _attach_goal_scores(con, shots) -> None:
    """Stand ná elk doelpunt (bv. 2-1) uit goal_events, gekoppeld op
    wedstrijd + speler + minuut (blessuretijd staat soms als 90+3, soms als
    93 - dus beide proberen, anders het dichtstbijzijnde doelpunt van die
    speler in die wedstrijd)."""
    shots["goal_home_score"] = None
    shots["goal_away_score"] = None
    goal_rows = shots.index[shots["event_type"] == "Goal"]
    if len(goal_rows) == 0:
        return
    match_ids = sorted({int(m) for m in shots.loc[goal_rows, "match_id"]})
    placeholders = ",".join("?" for _ in match_ids)
    events = con.execute(
        f"""
        SELECT match_id, player_id, minute, coalesce(added_time, 0), home_score, away_score
        FROM goal_events WHERE match_id IN ({placeholders})
        """,
        match_ids,
    ).fetchall()
    by_match_player: dict = {}
    for match_id, player_id, minute, added, home, away in events:
        by_match_player.setdefault((match_id, player_id), []).append((minute or 0, added or 0, home, away))
    for idx in goal_rows:
        cands = by_match_player.get((int(shots.at[idx, "match_id"]), shots.at[idx, "player_id"]), [])
        if not cands:
            continue
        minute = shots.at[idx, "minute"] or 0
        best = min(cands, key=lambda c: min(abs(c[0] - minute), abs(c[0] + c[1] - minute)))
        shots.at[idx, "goal_home_score"] = best[2]
        shots.at[idx, "goal_away_score"] = best[3]


FOTMOB_IMAGES = "https://images.fotmob.com/image_resources/logo"
FOTMOB_PLAYER_IMAGES = "https://images.fotmob.com/image_resources/playerimages"
# Europese toernooien krijgen de EU-vlag, andere internationale een wereldbol.
_EUROPEAN_LEAGUES = re.compile(r"^INTL_(Champions_League|Europa_League|Conference_League|Nations_League|EURO)")
_details_cache: dict = {}


# Enkel op de FotMob-spelerspagina, niet in de wedstrijddata.
PAGE_ONLY_STATS = ("Possession won final 3rd", "Clean sheets", "Goals conceded while on pitch", "xG against while on pitch")


def _league_details(league_key: str) -> dict:
    return load_league(league_key)


def _page_season_stats(fm_id: int, league_key: str) -> dict:
    """{statistiek: (waarde, percentiel totaal, percentiel per 90)} van de
    FotMob-spelerspagina, als die pagina's hoofdcompetitie + seizoen deze
    competitie is (data/Fotmob/players/<id>.json, scripts/fotmob_fetch_players.py)."""
    page = load_player(fm_id) or {}
    main = page.get("mainLeague") or {}
    details = _league_details(league_key)
    norm = lambda v: str(v or "").replace("/", "-").strip()  # noqa: E731
    if not main.get("leagueId") or main.get("leagueId") != details.get("id"):
        return {}
    if norm(main.get("season")) != norm(details.get("selectedSeason")):
        return {}
    out = {}
    section = (page.get("firstSeasonStats") or {}).get("statsSection") or {}
    for group in section.get("items") or []:
        for item in group.get("items") or []:
            if item.get("title") not in PAGE_ONLY_STATS:
                continue
            try:
                value = float(item.get("statValue"))
            except (TypeError, ValueError):
                continue
            out[item["title"]] = (
                round(value, 2),
                round(float(item.get("percentileRank") or 0)),
                round(float(item.get("percentileRankPer90") or 0)),
            )
    return out


def _competition_images(league_key: str) -> dict:
    """Logo van de competitie + vlag van het land (of EU-vlag/wereldbol),
    uit details.json (FotMob-competitie-id en landcode)."""
    if league_key not in _details_cache:
        details = load_league(league_key)
        league_id, country = details.get("id"), (details.get("country") or "").lower()
        if country == "int":
            flag = "eur" if _EUROPEAN_LEAGUES.match(league_key) else "int"
        else:
            flag = country or None
        _details_cache[league_key] = {
            "logo_url": f"{FOTMOB_IMAGES}/leaguelogo/{league_id}.png" if league_id else None,
            "flag_url": f"{FOTMOB_IMAGES}/teamlogo/{flag}.png" if flag else None,
        }
    return _details_cache[league_key]


def _season_of(league_key: str) -> str:
    """"First_Division_A-2025-2026" -> "2025/2026", "BRA_Serie_A-2026" -> "2026"."""
    m = _SEASON_SUFFIX.search(league_key or "")
    return m.group(0)[1:].replace("-", "/") if m else ""


def _competition_entry(league_key: str, season: str | None = None, **counts) -> dict:
    return {
        "key": league_key,
        "label": _label_with_season(league_key),
        "season": season if season is not None else _season_of(league_key),
        **counts,
        **_competition_images(league_key),
    }


def _player_seasons(con, fm_id: int, home_league: str) -> dict:
    """league_key -> seizoen waaronder de competitie valt voor DEZE speler.
    Clubcompetities houden hun eigen seizoen. Interlandcompetities (WK 2026,
    Nations League 2024/2025, vriendschappelijke interlands) hebben een eigen
    seizoensindeling: die vallen onder het clubseizoen (zoals bij de huidige
    club: 2025/2026 of 2026) waarin de meeste van zijn interlands vielen.
    Een zomertoernooi telt bij het seizoen dat dan eindigt (grens 1 augustus)."""
    rows = con.execute(
        f"""
        SELECT s.league_key, m.date FROM (SELECT DISTINCT league_key, match_id FROM player_match_stats WHERE player_id = ?) s
        LEFT JOIN matches m ON m.league_key = s.league_key AND m.match_id = s.match_id
        WHERE regexp_matches(s.league_key, '{_NATIONAL_TEAM_LEAGUES}')
        """,
        [fm_id],
    ).fetchall()
    split = "/" in _season_of(home_league or "") or not _season_of(home_league or "")
    votes: dict[str, dict[str, int]] = {}
    for league_key, day in rows:
        day = str(day or "")[:10]
        if len(day) < 10:
            continue
        year, month = int(day[:4]), int(day[5:7])
        if split:
            start = year if month >= 8 else year - 1
            season = f"{start}/{start + 1}"
        else:
            season = str(year)
        bucket = votes.setdefault(league_key, {})
        bucket[season] = bucket.get(season, 0) + 1
    # bij gelijkspel het recentste seizoen
    return {k: max(v.items(), key=lambda kv: (kv[1], kv[0]))[0] for k, v in votes.items()}


# "all" = alle competities en seizoenen; "all:2025/2026" = alle competities van 1 seizoen.
def _is_all(league: str | None) -> bool:
    return league == ALL_LEAGUES or str(league or "").startswith(ALL_LEAGUES + ":")


def _league_filter(league: str, played, seasons: dict | None = None) -> tuple:
    """(SQL, parameters) voor 1 competitie, 1 seizoen of alles. `seasons`:
    afwijkend seizoen per competitie (zie _player_seasons)."""
    if league == ALL_LEAGUES:
        return "", []
    if _is_all(league):
        season = league.split(":", 1)[1]
        seasons = seasons or {}
        keys = [k for k in played if seasons.get(k, _season_of(k)) == season] or ["-"]
        return f"AND league_key IN ({','.join('?' for _ in keys)})", keys
    return "AND league_key = ?", [league]


def _all_label(league: str) -> str:
    season = league.split(":", 1)[1] if ":" in league else ""
    return f"Alle competities {season}".strip()


def _label_with_season(league_key: str) -> str:
    m = _SEASON_SUFFIX.search(league_key)
    season = m.group(0)[1:].replace("-", "/") if m else ""
    name = _label(league_key).removeprefix("INTL ")
    return f"{name} {season}".strip()


def _player_shot_summary(con, fm_id: int, league_sql: str, league_params: list) -> dict:
    """Schoten GENOMEN: totaal, op doel, doelpunten, xG (alle schoten, ook
    naast - het op-doel% heeft het totaal nodig)."""
    total, on_target, goals, xg = con.execute(
        f"""
        SELECT count(*), sum(CASE WHEN {ON_TARGET} THEN 1 ELSE 0 END),
               sum(CASE WHEN event_type = 'Goal' THEN 1 ELSE 0 END), sum(expected_goals)
        FROM shots WHERE player_id = ? {league_sql}
        """,
        [fm_id] + league_params,
    ).fetchone()
    total = int(total or 0)
    on_target = int(on_target or 0)
    return {
        "shots": total,
        "on_target": on_target,
        "goals": int(goals or 0),
        "xg": round(float(xg or 0), 2),
        "on_target_pct": round(on_target / total * 100) if total else 0,
    }


def _keeper_shot_summary(con, fm_id: int, league_sql: str, league_params: list) -> dict:
    # De cijfers komen uit FotMob's eigen per-wedstrijd keeperstats, NIET uit
    # het tellen van schoten: keeperId ontbreekt op een deel van de schoten,
    # waardoor tellen stelselmatig te laag uitkomt t.o.v. FotMob.com.
    rows = con.execute(
        f"""
        SELECT stat_name, sum(value) FROM player_match_stats
        WHERE player_id = ? {league_sql} AND stat_name IN ('Saves', 'Goals conceded', 'xGOT faced')
        GROUP BY stat_name
        """,
        [fm_id] + league_params,
    ).fetchall()
    by_name = dict(rows)
    saves = int(round(by_name.get("Saves", 0.0)))
    goals_conceded = int(round(by_name.get("Goals conceded", 0.0)))
    denom = saves + goals_conceded
    return {
        "shots_faced": denom,
        "goals_conceded": goals_conceded,
        "saves": saves,
        "xgot": round(float(by_name.get("xGOT faced", 0.0)), 2),
        "save_pct": round(saves / denom * 100) if denom else 0,
    }


@router.get("/shotmap/{player_id}")
def fotmob_shotmap(
    player_id: int,
    role: str = Query("player", pattern="^(player|keeper)$"),
    league: str | None = None,
):
    """Schoten OP DOEL voor de schotenkaart: genomen door de speler
    (role=player) of tegen de keeper (role=keeper), voor 1 competitie of
    league=all. Zonder (geldige) league: de competitie van de huidige club."""
    con = get_connection()
    try:
        resolved = _resolve_player(con, player_id)
        if isinstance(resolved, dict):
            return {"matched": False, **resolved}
        home_league, fm_id, fm_name = resolved
        id_col = "keeper_id" if role == "keeper" else "player_id"

        comps = con.execute(
            f"""
            SELECT league_key, count(*) AS n FROM shots
            WHERE {id_col} = ? AND {ON_TARGET}
            GROUP BY league_key ORDER BY n DESC
            """,
            [fm_id],
        ).fetchall()
        seasons = _player_seasons(con, fm_id, home_league)
        competitions = [_competition_entry(k, seasons.get(k), shots=int(n)) for k, n in comps]
        keys = [c["key"] for c in competitions]
        # Een competitie waarin de speler wél gespeeld heeft maar zonder
        # schoten op doel blijft gekozen (lege kaart) - de FotMob-pagina kiest
        # 1 competitie voor álle kaarten, die moeten in sync blijven.
        played = {
            r[0] for r in con.execute("SELECT DISTINCT league_key FROM player_match_stats WHERE player_id = ?", [fm_id]).fetchall()
        }
        if not _is_all(league) and league not in keys and league not in played:
            league = home_league if home_league in keys or not keys else keys[0]

        league_sql, league_params = _league_filter(league, sorted(played | set(keys)), seasons)
        shots = con.execute(
            f"""
            SELECT s.x, s.y, s.event_type, s.expected_goals, s.minute, s.situation, s.shot_type,
                   s.is_on_target, s.on_goal_x, s.on_goal_y, s.expected_goals_on_target, s.is_own_goal,
                   s.match_id, s.player_id, s.player_name, s.team_id, s.league_key,
                   m.home_id, m.home_name, m.away_id, m.away_name, m.date AS match_date, m.score, m.round
            FROM (SELECT * FROM shots WHERE {id_col} = ? {league_sql} AND {ON_TARGET}) s
            LEFT JOIN matches m ON m.league_key = s.league_key AND m.match_id = s.match_id
            ORDER BY m.date, s.minute
            """,
            [fm_id] + league_params,
        ).fetchdf()
        shots["competition"] = shots["league_key"].map(_label_with_season)
        _attach_goal_scores(con, shots)
        summarize = _keeper_shot_summary if role == "keeper" else _player_shot_summary

        return {
            "matched": True,
            "fotmob_name": fm_name,
            "league_key": league,
            "competitions": competitions,
            "shots": to_records(shots),
            "shot_summary": summarize(con, fm_id, league_sql, league_params),
        }
    finally:
        con.close()


@router.get("/leagues")
def list_leagues():
    con = get_connection()
    try:
        rows = con.execute("SELECT DISTINCT league_key FROM teams ORDER BY league_key").fetchall()
        leagues = [{"key": r[0], "label": _label(r[0])} for r in rows]
        return sorted(leagues, key=lambda x: x["label"])
    finally:
        con.close()


@router.get("/leagues/{league_key}/standings")
def get_standings(league_key: str):
    con = get_connection()
    try:
        # Wat elke plaats oplevert (FotMob-legende): zone_key/zone_title/zone_color/zone_target.
        has_legend = con.execute(
            "SELECT count(*) FROM duckdb_tables() WHERE table_name = 'standings_legend'"
        ).fetchone()[0]
        zone = (
            """, l.tkey AS zone_key, l.title AS zone_title, l.color AS zone_color, l.target AS zone_target
            FROM standings s LEFT JOIN standings_legend l
              ON l.league_key = s.league_key AND l.group_name IS NOT DISTINCT FROM s.group_name AND l.idx = s.idx"""
            if has_legend
            else " FROM standings s"
        )
        rows = con.execute(
            f"""
            SELECT s.group_name, s.team_id, s.name, s.idx, s.played, s.wins, s.draws, s.losses,
                   s.scores_str, s.goal_con_diff, s.pts{zone}
            WHERE s.league_key = ?
            ORDER BY s.group_name NULLS FIRST, s.idx
            """,
            [league_key],
        ).fetchdf()
        return to_records(rows)
    finally:
        con.close()


@router.get("/leagues/{league_key}/player-stat-keys")
def list_player_stat_keys(league_key: str):
    con = get_connection()
    try:
        rows = con.execute(
            "SELECT DISTINCT stat_key FROM leaderboard_player_stats WHERE league_key = ? ORDER BY stat_key",
            [league_key],
        ).fetchall()
        return [r[0] for r in rows]
    finally:
        con.close()


@router.get("/leagues/{league_key}/player-stats")
def get_player_leaderboard(league_key: str, stat: str = Query(...)):
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT fotmob_id, team_id, name, value, rank
            FROM leaderboard_player_stats
            WHERE league_key = ? AND stat_key = ?
            ORDER BY rank
            LIMIT 50
            """,
            [league_key, stat],
        ).fetchdf()
        return to_records(rows)
    finally:
        con.close()


@router.get("/leagues/{league_key}/team-stat-keys")
def list_team_stat_keys(league_key: str):
    con = get_connection()
    try:
        rows = con.execute(
            "SELECT DISTINCT stat_key FROM leaderboard_team_stats WHERE league_key = ? ORDER BY stat_key",
            [league_key],
        ).fetchall()
        return [r[0] for r in rows]
    finally:
        con.close()


@router.get("/leagues/{league_key}/team-stats")
def get_team_leaderboard(league_key: str, stat: str = Query(...)):
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT team_id, name, value, rank
            FROM leaderboard_team_stats
            WHERE league_key = ? AND stat_key = ?
            ORDER BY rank
            """,
            [league_key, stat],
        ).fetchdf()
        return to_records(rows)
    finally:
        con.close()


@router.get("/leagues/{league_key}/team-stats-all")
def get_all_team_stats(league_key: str):
    """Alle teamstatistieken van een competitie in 1 keer: {stat_key: [rijen]}."""
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT stat_key, team_id, name, value, rank FROM leaderboard_team_stats
            WHERE league_key = ? ORDER BY stat_key, rank
            """,
            [league_key],
        ).fetchall()
    finally:
        con.close()
    out: dict[str, list] = {}
    for key, team_id, name, value, rank in rows:
        out.setdefault(key, []).append({"team_id": team_id, "name": name, "value": value, "rank": rank})
    return out


@router.get("/leagues/{league_key}/player-stats-all")
def get_all_player_stats(league_key: str, top: int = Query(15, ge=1, le=100)):
    """Top-`top` spelers voor elke spelersstatistiek van een competitie."""
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT stat_key, fotmob_id, team_id, name, value, rank FROM (
                SELECT *, row_number() OVER (PARTITION BY stat_key ORDER BY rank) AS rn
                FROM leaderboard_player_stats WHERE league_key = ?
            ) WHERE rn <= ? ORDER BY stat_key, rank
            """,
            [league_key, top],
        ).fetchall()
        from app.links import player_page

        pages = {fid: player_page(con, fid) for fid in {r[1] for r in rows}}
    finally:
        con.close()
    out: dict[str, list] = {}
    for key, fid, team_id, name, value, rank in rows:
        out.setdefault(key, []).append({
            "fotmob_id": fid, "player_id": pages[fid], "team_id": team_id, "name": name, "value": value, "rank": rank,
        })
    return out


@router.get("/leagues/{league_key}/matches")
def list_matches(league_key: str):
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT match_id, round, date, home_id, home_name, away_id, away_name,
                   score, finished
            FROM matches WHERE league_key = ?
            ORDER BY date DESC
            """,
            [league_key],
        ).fetchdf()
        return to_records(rows)
    finally:
        con.close()


# Opstelling: rol (FotMob usualPlayingPositionId) en de kerncijfers voor de hover.
_ROLE = {0: "Doelman", 1: "Verdediger", 2: "Middenvelder", 3: "Aanvaller"}
_LINEUP_STATS = [
    ("minutes_played", "Minuten"),
    ("saves", "Reddingen"),
    ("goals_conceded", "Tegendoelpunten"),
    ("goals_prevented", "Doelpunten voorkomen"),
    ("expected_goals", "xG"),
    ("expected_assists", "xA"),
    ("total_shots", "Schoten"),
    ("chances_created", "Kansen gecreëerd"),
    ("accurate_passes", "Geslaagde passes"),
    ("dribbles_succeeded", "Geslaagde dribbels"),
    ("touches", "Balcontacten"),
    ("duel_won", "Duels gewonnen"),
    ("defensive_actions", "Verdedigende acties"),
    ("recoveries", "Balrecuperaties"),
]


def _truncate(text, max_len: int) -> str:
    if not isinstance(text, str):
        return text
    return text if len(text) <= max_len else text[: max_len - 1].rstrip() + "…"


def _basic_match(league_key: str, match_id: int) -> dict:
    """Wedstrijd zonder detailbestand (nog niet gespeeld, of niet opgehaald):
    enkel ploegen, datum, speeldag en uitslag."""
    from app.links import link_index

    con = get_connection()
    try:
        row = con.execute(
            """
            SELECT round, date, home_id, home_name, away_id, away_name, score, finished
            FROM matches WHERE league_key = ? AND match_id = ?
            """,
            [league_key, match_id],
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Geen wedstrijddetail beschikbaar")
        teams = link_index(con)["teams"]
    finally:
        con.close()
    round_, date, home_id, home_name, away_id, away_name, score, finished = row

    def team(team_id, name, color):
        return {
            "id": team_id, "name": name, "color": color, "club_id": teams.get(team_id),
            "image_url": f"{FOTMOB_IMAGES}/teamlogo/{team_id}_small.png" if team_id else None,
        }

    empty = {"name": "-", "formation": "", "starters": [], "subs": []}
    return {
        "info": {
            "league_key": league_key,
            "competition": _label_with_season(league_key).removeprefix("INTL "),
            **{f"competition_{k}": v for k, v in _competition_images(league_key).items()},
            "date": f"{date.isoformat()}Z" if date else None,
            "round": round_, "stadium": None, "city": None, "referee": None, "attendance": None,
            "home_scorers": [], "away_scorers": [],
        },
        "home": team(home_id, home_name, "#3B82F6"),
        "away": team(away_id, away_name, "#EF4444"),
        "score_str": (score if finished else None) or "-",
        "status_reason": "" if finished else "Nog niet gespeeld",
        "top_stats": [], "momentum": [], "lineup": {"home": empty, "away": empty}, "shots": [],
    }


@router.get("/leagues/{league_key}/matches/{match_id}")
def get_match_detail(league_key: str, match_id: int):
    """Wedstrijddetail (topstatistieken, momentum, opstellingen) uit de ruwe
    FotMob-JSON in de tabel raw_match (app/fotmob_raw.py). Schoten komen uit
    de shots-tabel."""
    match = load_match(league_key, match_id)
    if match is None:
        return _basic_match(league_key, match_id)

    payload = match.get("payload") or {}
    if "general" not in payload or "header" not in payload:
        return _basic_match(league_key, match_id)  # onvolledig antwoord van FotMob
    general = payload["general"]
    header = payload["header"]
    home_team, away_team = header["teams"]
    colors = (general.get("teamColors") or {}).get("lightMode", {})

    content = payload.get("content") or {}
    periods = (content.get("stats") or {}).get("Periods") or {}
    block = periods.get("All") or {}
    # met de rubriek erbij (Top stats, Shots, Passes, ...); tussenkopjes zonder
    # cijfers (FotMob herhaalt de rubrieknaam als lege rij) vallen weg.
    top_stats = [
        {"title": s.get("title", ""), "home": vals[0], "away": vals[1], "group": group.get("title") or ""}
        for group in block.get("stats") or []
        for s in group.get("stats") or []
        if len(vals := s.get("stats") or []) == 2 and not (vals[0] is None and vals[1] is None)
    ]

    momentum_main = ((content.get("momentum") or {}).get("main") or {}).get("data", [])
    momentum = [{"minute": m.get("minute"), "value": m.get("value")} for m in momentum_main]

    lineup = content.get("lineup") or {}

    from app.links import link_index

    con = get_connection()
    try:
        index = link_index(con)
    finally:
        con.close()
    players, team_to_club = index["players"], index["teams"]

    def _page(fotmob_id):
        try:
            return players.get(int(fotmob_id))
        except (TypeError, ValueError):
            return None

    player_stats = content.get("playerStats") or {}

    def _key_stats(fotmob_id) -> list[dict]:
        """Enkele kerncijfers van de speler in deze wedstrijd (voor de hover op het veld)."""
        found: dict[str, dict] = {}
        for group in (player_stats.get(str(fotmob_id)) or {}).get("stats") or []:
            for s in (group.get("stats") or {}).values():
                k = s.get("key")
                if k and k not in found:
                    found[k] = s.get("stat") or {}
        out = []
        for key, label in _LINEUP_STATS:
            st = found.get(key)
            if not st or st.get("value") is None:
                continue
            out.append({"label": label, "value": st.get("value"), "total": st.get("total")})
        return out

    def _player(p: dict, starter: bool) -> dict:
        perf = p.get("performance") or {}
        events = [e.get("type") for e in perf.get("events") or []]
        subs_ev = perf.get("substitutionEvents") or []
        sub_in = next((e.get("time") for e in subs_ev if e.get("type") == "subIn"), None)
        sub_out = next((e.get("time") for e in subs_ev if e.get("type") == "subOut"), None)
        row = {
            "shirt_number": p.get("shirtNumber"),
            "name": p.get("name", ""),
            "player_id": _page(p.get("id")),
            "fotmob_id": p.get("id"),
            "rating": perf.get("rating"),
            "age": p.get("age"),
            "country": p.get("countryName"),
            "role": _ROLE.get(p.get("usualPlayingPositionId")),
            "market_value": p.get("marketValue"),
            "goals": events.count("goal"),
            "assists": events.count("assist"),
            "own_goals": events.count("ownGoal"),
            "yellow": events.count("yellowCard"),
            "red": events.count("redCard") + events.count("yellowRedCard"),
            "sub_in": sub_in,
            "sub_out": sub_out,
            "potm": bool(perf.get("playerOfTheMatch")),
            "stats": _key_stats(p.get("id")),
        }
        if starter:
            # plaats in de formatie (FotMob): x = van eigen doel (0) naar middenlijn (1), y = breedte
            row["x"] = (p.get("horizontalLayout") or {}).get("x")
            row["y"] = (p.get("horizontalLayout") or {}).get("y")
        return row

    def _add_photos(team: dict) -> dict:
        """Foto per speler: Transfermarkt (gekoppelde speler), anders FotMob."""
        rows = team["starters"] + team["subs"]
        ids = [r["player_id"] for r in rows if r.get("player_id")]
        photos: dict = {}
        if ids:
            c = get_connection()
            try:
                photos = dict(
                    c.execute(
                        "SELECT player_id, image_url FROM tm_players WHERE player_id IN (SELECT unnest(?))", [ids]
                    ).fetchall()
                )
            finally:
                c.close()
        for r in rows:
            tm = photos.get(r.get("player_id"))
            if tm and "default" not in str(tm):
                r["photo_url"] = tm
            elif r.get("fotmob_id"):
                r["photo_url"] = f"{FOTMOB_PLAYER_IMAGES}/{r['fotmob_id']}.png"
            else:
                r["photo_url"] = None
        return team

    def _team_lineup(side: str):
        team = lineup.get(side) or {}
        starters = [_player(p, True) for p in team.get("starters") or []]
        subs = [_player(p, False) for p in team.get("subs") or []]
        coach = (team.get("coach") or {}).get("name")
        coach_id = (team.get("coach") or {}).get("id")
        return {
            "name": team.get("name", "-"),
            "formation": team.get("formation", "?"),
            "coach": coach,
            "coach_id": int(coach_id) if coach_id else None,
            "starters": starters,
            "subs": subs,
        }

    con = get_connection()
    try:
        shots = con.execute(
            """
            SELECT x, y, player_id, player_name, team_id, event_type, expected_goals, minute, situation, shot_type,
                   expected_goals_on_target, is_on_target, is_own_goal
            FROM shots WHERE league_key = ? AND match_id = ?
            """,
            [league_key, match_id],
        ).fetchdf()
    finally:
        con.close()

    # Wedstrijdinfo (stadion, scheidsrechter, toeschouwers) en doelpuntenmakers.
    info_box = ((content.get("matchFacts") or {}).get("infoBox") or {})
    stadium = info_box.get("Stadium") or {}
    referee = info_box.get("Referee") or {}
    events = header.get("events") or {}

    def _scorers(key: str) -> list:
        out = []
        for player, goals in (events.get(key) or {}).items():
            for g in goals if isinstance(goals, list) else []:
                out.append({
                    "name": (g.get("player") or {}).get("name") or g.get("fullName") or player,
                    "player_id": _page((g.get("player") or {}).get("id") or g.get("playerId")),
                    "minute": g.get("timeStr") or g.get("time"),
                    "own_goal": bool(g.get("ownGoal")),
                    "penalty": "pen" in str(g.get("goalDescription") or "").lower(),
                })
        return sorted(out, key=lambda g: int(str(g["minute"]).split("+")[0]) if str(g["minute"]).split("+")[0].isdigit() else 999)

    # Tijdlijn: doelpunten (met assist), kaarten, wissels en rust, in volgorde.
    timeline = []
    for e in ((content.get("matchFacts") or {}).get("events") or {}).get("events") or []:
        kind = e.get("type")
        if kind not in ("Goal", "Card", "Substitution", "Half"):
            continue
        item = {
            "type": kind,
            "minute": e.get("time"),
            "added": e.get("overloadTime") or None,
            "is_home": e.get("isHome"),
        }
        if kind == "Goal":
            desc = str(e.get("goalDescription") or "") + " " + str(e.get("suffix") or "")
            item.update({
                "player": e.get("fullName") or e.get("nameStr") or (e.get("player") or {}).get("name"),
                "player_id": _page(e.get("playerId") or (e.get("player") or {}).get("id")),
                "assist": e.get("assistInput"),
                "assist_id": _page(e.get("assistPlayerId")),
                "own_goal": bool(e.get("ownGoal")),
                "penalty": "pen" in desc.lower(),
                "score": e.get("newScore"),
            })
        elif kind == "Card":
            item.update({
                "player": e.get("fullName") or e.get("nameStr") or (e.get("player") or {}).get("name"),
                "player_id": _page(e.get("playerId") or (e.get("player") or {}).get("id")),
                "card": e.get("card"),
            })
        elif kind == "Substitution":
            swap = e.get("swap") or []
            item.update({
                "player_in": (swap[0] or {}).get("name") if len(swap) > 0 else None,
                "player_in_id": _page((swap[0] or {}).get("id")) if len(swap) > 0 else None,
                "player_out": (swap[1] or {}).get("name") if len(swap) > 1 else None,
                "player_out_id": _page((swap[1] or {}).get("id")) if len(swap) > 1 else None,
                "injury": bool(e.get("injuredPlayerOut")),
            })
        else:  # Half
            item.update({"label": e.get("halfStrShort"), "score": [e.get("homeScore"), e.get("awayScore")]})
        timeline.append(item)

    match_info = {
        "league_key": league_key,
        "competition": _label_with_season(league_key).removeprefix("INTL "),
        **{f"competition_{k}": v for k, v in _competition_images(league_key).items()},
        "date": general.get("matchTimeUTCDate") or general.get("matchTimeUTC"),
        "round": general.get("matchRound") or general.get("leagueRoundName"),
        "stadium": stadium.get("name"),
        "city": stadium.get("city"),
        "referee": referee.get("text"),
        "attendance": info_box.get("Attendance"),
        "home_scorers": _scorers("homeTeamGoals"),
        "away_scorers": _scorers("awayTeamGoals"),
    }

    return {
        "info": match_info,
        "home": {
            "id": home_team["id"], "name": home_team["name"], "image_url": home_team.get("imageUrl"),
            "color": colors.get("home", "#3B82F6"), "club_id": team_to_club.get(int(home_team["id"])),
        },
        "away": {
            "id": away_team["id"], "name": away_team["name"], "image_url": away_team.get("imageUrl"),
            "color": colors.get("away", "#EF4444"), "club_id": team_to_club.get(int(away_team["id"])),
        },
        "score_str": header["status"].get("scoreStr", "-"),
        "status_reason": (header["status"].get("reason") or {}).get("long", ""),
        "top_stats": top_stats,
        "momentum": momentum,
        "lineup": {"home": _add_photos(_team_lineup("homeTeam")), "away": _add_photos(_team_lineup("awayTeam"))},
        "shots": to_records(shots),
        "timeline": timeline,
    }


# --- Uitslagen: laatste speelronde van elke lopende competitie --------------

_CUP_RE = re.compile(r"(Cup|Pokal|Copa|Coupe|Coppa|Taca|Ta.a|Beker|Pokalen|Shield|Super_?Cup|Trophy|Play.?off)", re.I)
_EURO_ORDER = ["INTL_Champions_League", "INTL_Europa_League", "INTL_Conference_League"]


def _results_kind(league_key: str) -> str:
    if league_key.startswith("INTL_"):
        return "international"
    return "cup" if _CUP_RE.search(league_key) else "league"


def _results_context(con) -> dict:
    """Opzoektabellen voor de kop van een competitie in Uitslagen."""
    from app.club_stats import club_fotmob_data
    from app.links import link_index
    from app.strength import strengths

    comp_league = club_fotmob_data(con)["comp_league"]
    comp_country = dict(con.execute("SELECT competition_id, country FROM tm_competitions").fetchall())
    league_comp: dict = {}
    for comp, lk in comp_league.items():
        league_comp.setdefault(lk, comp)
    # land per FotMob-landcode (details.json), geleerd van competities met een Transfermarkt-competitie
    ccode_country: dict = {}
    for lk, comp in league_comp.items():
        cc = (_league_details(lk).get("country") or "").upper()
        if cc and comp_country.get(comp):
            ccode_country.setdefault(cc, comp_country[comp])
    return {
        "league_comp": league_comp,
        "comp_country": comp_country,
        "ccode_country": ccode_country,
        "strength": strengths(),
        "teams": link_index(con)["teams"],
    }


def _results_meta(lk: str, ctx: dict) -> dict:
    comp = ctx["league_comp"].get(lk)
    cc = (_league_details(lk).get("country") or "").upper()
    level = (ctx["strength"].get(comp) or {}) if comp else {}
    return {
        "league_key": lk,
        "label": _label(lk).removeprefix("INTL "),
        "season": _season_of(lk),
        "kind": _results_kind(lk),
        "country": ctx["comp_country"].get(comp) if comp
        else (ctx["ccode_country"].get(cc) or ("Internationaal" if cc in ("INT", "") else cc)),
        "competition_id": comp,
        "level_rating": level.get("rating"),
        "level_rank": level.get("global_rank"),
        **_competition_images(lk),
    }


def _result_match(mid, date, score, hid, hname, aid, aname, teams: dict, finished: bool = True) -> dict:
    return {
        "match_id": int(mid),
        "date": f"{date.isoformat()}Z" if date else None,
        "score": score if finished else None,
        "finished": bool(finished),
        "home": {"id": hid, "name": hname, "club_id": teams.get(hid),
                 "logo": f"{FOTMOB_IMAGES}/teamlogo/{hid}_small.png" if hid else None},
        "away": {"id": aid, "name": aname, "club_id": teams.get(aid),
                 "logo": f"{FOTMOB_IMAGES}/teamlogo/{aid}_small.png" if aid else None},
    }


@router.get("/league-results/{league_key}")
def league_results(league_key: str, round: str | None = None):
    """Uitslagen van 1 competitie per speelronde: de lijst van rondes (in
    volgorde van datum) en de wedstrijden van de gekozen ronde (standaard
    de laatst gespeelde). Zonder rondenummers: per week."""
    con = get_connection()
    try:
        rows = con.execute(
            """
            SELECT match_id, coalesce(round, strftime(date_trunc('week', date), 'week:%Y-%m-%d')) AS rnd,
                   date, home_id, home_name, away_id, away_name, score, coalesce(finished, false)
            FROM matches WHERE league_key = ? ORDER BY date NULLS LAST, match_id
            """,
            [league_key],
        ).fetchall()
        if not rows:
            raise HTTPException(status_code=404, detail="Geen wedstrijden voor deze competitie")
        ctx = _results_context(con)
        table = con.execute(
            "SELECT coalesce(group_name, ''), team_id, idx, count(*) OVER (PARTITION BY group_name) "
            "FROM standings WHERE league_key = ? AND idx IS NOT NULL",
            [league_key],
        ).fetchall()
    finally:
        con.close()

    # Huidige plaats in het klassement per ploeg en groep (sommige competities
    # hebben meerdere tabellen: poules, play-offs, Apertura/Clausura).
    places: dict = {}
    group_size: dict = {}
    for grp, tid, idx, size in table:
        places.setdefault(tid, {})[grp] = int(idx)
        group_size[grp] = size

    def _ranks(hid, aid) -> tuple:
        h, a = places.get(hid, {}), places.get(aid, {})
        shared = sorted(set(h) & set(a), key=lambda g: (group_size[g], g))
        if shared:
            return h[shared[0]], a[shared[0]]
        pick = lambda d: d[min(d, key=lambda g: (group_size[g], g))] if d else None  # noqa: E731
        return pick(h), pick(a)

    rounds: dict = {}
    for mid, rnd, date, hid, hname, aid, aname, score, fin in rows:
        r = rounds.setdefault(rnd, {"key": rnd, "first": date, "last": date, "played": 0, "total": 0, "matches": []})
        r["total"] += 1
        r["played"] += 1 if fin else 0
        if date and (r["first"] is None or date < r["first"]):
            r["first"] = date
        if date and (r["last"] is None or date > r["last"]):
            r["last"] = date
        m = _result_match(mid, date, score, hid, hname, aid, aname, ctx["teams"], fin)
        m["home"]["rank"], m["away"]["rank"] = _ranks(hid, aid)
        r["matches"].append(m)
    ordered = sorted(rounds.values(), key=lambda r: (r["first"] is None, r["first"] or 0))
    played = [r for r in ordered if r["played"] > 0]
    selected = rounds.get(round) if round else None
    if selected is None:
        # laatst gespeelde ronde; nog niets gespeeld: de eerste
        selected = played[-1] if played else ordered[0]
    return {
        **_results_meta(league_key, ctx),
        "rounds": [
            {"key": r["key"], "first": f"{r['first'].isoformat()}Z" if r["first"] else None,
             "last": f"{r['last'].isoformat()}Z" if r["last"] else None, "played": r["played"], "total": r["total"]}
            for r in ordered
        ],
        "round": selected["key"],
        "matches": selected["matches"],
    }


@router.get("/latest-results")
def latest_results(days: int = Query(10, ge=1, le=60)):
    """Per lopende competitie de laatst gespeelde speelronde (alle afgelopen
    wedstrijden van die ronde), als de laatste wedstrijd hoogstens `days`
    dagen oud is. Sterkste competities (Opta) eerst, Europese bekers bovenaan."""
    con = get_connection()
    try:
        current = sorted(_current_leagues(con))
        con.execute("CREATE OR REPLACE TEMP TABLE _cur AS SELECT unnest(?::VARCHAR[]) AS league_key", [current])
        rows = con.execute(
            """
            WITH fin AS (
                SELECT m.* FROM matches m JOIN _cur USING (league_key) WHERE m.finished AND m.date IS NOT NULL
            ), latest AS (
                SELECT league_key, arg_max(round, date) AS last_round, max(date) AS last_date FROM fin GROUP BY 1
            )
            SELECT f.league_key, f.match_id, f.round, f.date, f.home_id, f.home_name, f.away_id, f.away_name, f.score,
                   l.last_date
            FROM fin f JOIN latest l USING (league_key)
            WHERE l.last_date >= (SELECT max(date) FROM fin) - (? * INTERVAL 1 DAY)
              AND (CASE WHEN l.last_round IS NOT NULL THEN f.round = l.last_round
                        ELSE f.date >= l.last_date - INTERVAL 4 DAY END)
            ORDER BY f.league_key, f.date, f.match_id
            """,
            [days],
        ).fetchall()
        ctx = _results_context(con)
    finally:
        con.close()

    groups: dict = {}
    for lk, mid, rnd, date, hid, hname, aid, aname, score, last_date in rows:
        g = groups.get(lk)
        if g is None:
            g = groups[lk] = {
                **_results_meta(lk, ctx),
                "round": rnd,
                "last_date": f"{last_date.isoformat()}Z" if last_date else None,
                "matches": [],
            }
        g["matches"].append(_result_match(mid, date, score, hid, hname, aid, aname, ctx["teams"]))

    def order(g):
        base = _SEASON_SUFFIX.sub("", g["league_key"])
        euro = _EURO_ORDER.index(base) if base in _EURO_ORDER else 99
        return (euro, -(g["level_rating"] or 0), {"league": 0, "cup": 1, "international": 2}[g["kind"]], g["label"])

    out = sorted(groups.values(), key=order)
    return {"leagues": out, "match_count": sum(len(g["matches"]) for g in out)}


# --- Alle cijfers van 1 speler in 1 wedstrijd ---------------------------------

_PM_GROUP_ORDER = ["Top stats", "Attack", "Passes", "Defense", "Duels", "Physical metrics", "Goalkeeping", "Discipline"]
_PM_SKIP = {"Shotmap", "Fantasy assists", "Fantasy points", "xG + xA", "Shot accuracy"}
# FotMob zet bij doelmannen bijna alles onder "Top stats": verdelen over rubrieken.
_PM_KEEPER_TOP = {"FotMob rating", "Minutes played", "Saves", "Goals conceded", "Goals prevented", "xGOT faced"}
_PM_KEEPER_GROUP = {
    "Saves inside box": "Goalkeeping",
    "Diving save": "Goalkeeping",
    "High claim": "Goalkeeping",
    "Punches": "Goalkeeping",
    "Acted as sweeper": "Goalkeeping",
    "Errors led to shot": "Goalkeeping",
    "Throws": "Passes",
    "Accurate passes": "Passes",
    "Accurate long balls": "Passes",
    "Passes into final third": "Passes",
    "Line breaking passes": "Passes",
    "Expected assists (xA)": "Passes",
    "Touches": "Passes",
    "Defensive actions": "Defense",
    "Tackles": "Defense",
    "Interceptions": "Defense",
    "Clearances": "Defense",
    "Recoveries": "Defense",
    "Blocks": "Defense",
    "Fouls committed": "Discipline",
    "Was fouled": "Discipline",
}
_PM_KEEPER_STAT_ORDER = [
    "FotMob rating", "Minutes played", "Saves", "Goals conceded", "xGOT faced", "Goals prevented",
    "Saves inside box", "Diving save", "High claim", "Punches", "Acted as sweeper", "Errors led to shot",
    "Accurate passes", "Accurate long balls", "Throws", "Passes into final third", "Line breaking passes", "Touches",
    "Defensive actions", "Recoveries", "Clearances", "Interceptions", "Tackles", "Blocks",
    "Fouls committed", "Was fouled",
]
_PM_KEEPER_ORDER = ["Top stats", "Goalkeeping", "Passes", "Defense", "Duels", "Attack", "Physical metrics", "Discipline"]


@router.get("/match-player/{league_key}/{match_id}/{player_id}")
def match_player_stats(league_key: str, match_id: int, player_id: int):
    """Alle FotMob-cijfers van 1 speler (Transfermarkt-id of FotMob-speler
    >= FOTMOB_ID_OFFSET) in 1 wedstrijd, per rubriek, met zijn schoten."""
    from app.links import fotmob_id_of

    con = get_connection()
    try:
        fm_id = player_id - FOTMOB_ID_OFFSET if player_id >= FOTMOB_ID_OFFSET else fotmob_id_of(con, player_id)
        if not fm_id:
            return {"matched": False}
        rows = con.execute(
            """
            SELECT stat_group, stat_name, max(value), max(total) FROM player_match_stats
            WHERE league_key = ? AND match_id = ? AND player_id = ?
            GROUP BY 1, 2
            """,
            [league_key, match_id, fm_id],
        ).fetchall()
        shots = con.execute(
            """
            SELECT minute, event_type, expected_goals, expected_goals_on_target, situation, shot_type, is_own_goal,
                   x, y, on_goal_x, on_goal_y, is_on_target, league_key, match_id, player_name
            FROM shots WHERE league_key = ? AND match_id = ? AND player_id = ? ORDER BY minute
            """,
            [league_key, match_id, fm_id],
        ).fetchdf()
        match = con.execute(
            "SELECT date, home_name, away_name, score FROM matches WHERE league_key = ? AND match_id = ?",
            [league_key, match_id],
        ).fetchone()
    finally:
        con.close()
    if not rows:
        return {"matched": True, "has_stats": False}
    seen, groups = set(), {}
    keeper = any(r[1] in ("Saves", "Goals conceded", "xGOT faced") for r in rows)
    order = _PM_KEEPER_ORDER if keeper else _PM_GROUP_ORDER
    if keeper:
        rows = [
            ((_PM_KEEPER_GROUP.get(name, g) if name not in _PM_KEEPER_TOP else g) if g == "Top stats" else g, name, v, t)
            for g, name, v, t in rows
        ]
    # dezelfde statistiek staat soms in 2 rubrieken: enkel de eerste tonen
    for group, name, value, total in sorted(rows, key=lambda r: (order.index(r[0]) if r[0] in order else 99)):
        if name in _PM_SKIP or name in seen:
            continue
        seen.add(name)
        groups.setdefault(group, []).append({
            "name": name,
            "value": round(float(value), 2) if value is not None else None,
            "total": round(float(total), 2) if total is not None else None,
        })
    return {
        "matched": True,
        "has_stats": True,
        "match": {"date": f"{match[0].isoformat()}Z" if match and match[0] else None,
                  "home": match[1] if match else None, "away": match[2] if match else None,
                  "score": match[3] if match else None},
        "groups": [
            {
                "group": g,
                "stats": sorted(groups[g], key=lambda st: _PM_KEEPER_STAT_ORDER.index(st["name"]) if st["name"] in _PM_KEEPER_STAT_ORDER else 99)
                if keeper else groups[g],
            }
            for g in sorted(groups, key=lambda g: order.index(g) if g in order else 99)
        ],
        "shots": to_records(shots),
    }
