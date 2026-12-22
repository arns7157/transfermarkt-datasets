"""
Wedstrijdlijst van 1 speler: FotMob waar mogelijk, Transfermarkt als aanvulling.

FotMob heeft per competitie meer en recentere wedstrijden, plus rapportcijfer,
xG en xA - maar enkel voor de ~66 gescrapete competities en (nog) geen
bekers. Transfermarkt is breder (bekers, jeugd, lagere reeksen) maar loopt
vaak 1-2 speeldagen achter en heeft enkel minuten/goals/assists/kaarten.

Regel: elke FotMob-wedstrijd van de gekoppelde speler komt erin; een
Transfermarkt-optreden enkel als er binnen 1 dag geen FotMob-wedstrijd is
(zelfde wedstrijd, datums kunnen door tijdzones 1 dag verschillen).

Voor het lopende seizoen komen ook de wedstrijden van zijn club(s) erbij
waarin hij niet speelde, met de reden (status): op de bank, niet in de
selectie, geblesseerd, geschorst of interlandverplichting (match_squads +
unavailable_players). Zo toont de vormcurve ook wanneer hij buiten viel.
"""
from datetime import date, timedelta

from app.club_info import crest_for
from app.links import find_match, fotmob_id_of
from app.routers.fotmob import _SEASON_SUFFIX, _competition_images, _label, _resolve_player

_FOTMOB_SQL = """
WITH stats AS (
    SELECT league_key, match_id, any_value(team_id) AS team_id,
           max(value) FILTER (WHERE stat_name = 'Minutes played') AS minutes,
           max(value) FILTER (WHERE stat_name = 'Goals') AS goals,
           max(value) FILTER (WHERE stat_name = 'Assists') AS assists,
           max(value) FILTER (WHERE stat_name = 'Yellow cards') AS yellow,
           max(value) FILTER (WHERE stat_name = 'Red cards') AS red,
           max(value) FILTER (WHERE stat_name = 'FotMob rating') AS rating,
           max(value) FILTER (WHERE stat_name = 'Expected goals (xG)') AS xg,
           max(value) FILTER (WHERE stat_name = 'Expected assists (xA)') AS xa,
           max(value) FILTER (WHERE stat_name = 'Started') AS started
    FROM player_match_stats WHERE player_id = ?
    GROUP BY league_key, match_id
)
SELECT s.*, m.date, m.home_id, m.home_name, m.away_id, m.away_name, m.score
FROM stats s JOIN matches m USING (league_key, match_id)
WHERE coalesce(s.minutes, 0) > 0 OR s.rating IS NOT NULL
ORDER BY m.date
"""

_TM_SQL = """
SELECT a.appearance_id, a.game_id, a.date, a.competition_id, a.player_club_id,
       a.goals, a.assists, a.minutes_played, a.yellow_cards, a.red_cards,
       c.name AS competition_name, c.logo_url AS competition_logo, c.flag_url AS competition_flag,
       g.home_club_id, g.away_club_id, g.home_club_name, g.away_club_name,
       g.home_club_goals, g.away_club_goals, g.url AS game_url,
       hc.crest_url AS home_crest, ac.crest_url AS away_crest
FROM tm_appearances a
LEFT JOIN tm_competitions c ON c.competition_id = a.competition_id
LEFT JOIN tm_games g ON g.game_id = a.game_id
LEFT JOIN tm_clubs hc ON hc.club_id = g.home_club_id
LEFT JOIN tm_clubs ac ON ac.club_id = g.away_club_id
WHERE a.player_id = ? AND a.date IS NOT NULL
  -- aangevuld uit FotMob (scripts/fotmob_fill.py): die wedstrijden komen al uit FotMob zelf
  AND NOT starts_with(a.appearance_id, 'FA')
  -- 0 minuten = op de bank zonder invalbeurt (of niet in de selectie): geen optreden
  AND (coalesce(a.minutes_played, 0) > 0 OR coalesce(a.goals, 0) + coalesce(a.assists, 0)
       + coalesce(a.yellow_cards, 0) + coalesce(a.red_cards, 0) > 0)
ORDER BY a.date
"""

FOTMOB_TEAM_LOGO = "https://images.fotmob.com/image_resources/logo/teamlogo/{}_small.png"

# Transfermarkt-competitiecodes die niet in tm_competitions staan
# (internationale toernooien e.d.) - anders toont de lijst enkel "CL", "WMQ6".
TM_COMPETITION_NAMES = {
    "FS": "Vriendschappelijk",
    "CL": "Champions League",
    "CLQ": "Champions League-kwalificatie",
    "EL": "Europa League",
    "ELQ": "Europa League-kwalificatie",
    "UCOL": "Conference League",
    "ECLQ": "Conference League-kwalificatie",
    "19YL": "UEFA Youth League",
    "UNLA": "Nations League A",
    "UNLB": "Nations League B",
    "UNLC": "Nations League C",
    "UNLD": "Nations League D",
    "UNPO": "Nations League play-offs",
    "FIWC": "WK",
    "KLUB": "WK voor clubs",
    "CLI": "Copa Libertadores",
    "CS": "Copa Sudamericana",
    "CCL": "CONCACAF Champions Cup",
    "USMX": "Leagues Cup",
    "CNLA": "CONCACAF Nations League",
    "TSP": "Tsjechische beker",
    "L1PO": "Bundesliga-play-offs",
    "L2PO": "2. Bundesliga-play-offs",
    "21EU": "EK U21",
    "19EU": "EK U19",
    "U21Q": "EK U21-kwalificatie",
    "U19Q": "EK U19-kwalificatie",
    "U17Q": "EK U17-kwalificatie",
    "ACLE": "AFC Champions League Elite",
    "ACL2": "AFC Champions League Two",
    "TS1": "Chance Liga",
    "TS2": "Chance Národní Liga",
}


def _tm_competition_name(code, name):
    if isinstance(name, str) and name:
        return name
    if not isinstance(code, str):
        return None
    if code in TM_COMPETITION_NAMES:
        return TM_COMPETITION_NAMES[code]
    if code.startswith("WMQ"):
        return "WK-kwalificatie"
    if code.startswith("EMQ"):
        return "EK-kwalificatie"
    # aangevuld uit FotMob zonder Transfermarkt-code (scripts/fotmob_fill.py)
    return _label(code) if _SEASON_SUFFIX.search(code) else code


def _num(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else f  # NaN -> None


def _int(v, default=0):
    f = _num(v)
    return int(f) if f is not None else default


def _result(own, other):
    if own is None or other is None:
        return None
    return "W" if own > other else "L" if own < other else "D"


def _parse_score(score):
    try:
        home, away = (int(x.strip()) for x in str(score).split("-"))
        return home, away
    except (ValueError, AttributeError):
        return None, None


def _fotmob_rows(con, fm_id):
    rows = con.execute(_FOTMOB_SQL, [fm_id]).fetchdf()
    out = []
    for r in rows.to_dict("records"):
        is_home = r["team_id"] == r["home_id"]
        home_goals, away_goals = _parse_score(r["score"])
        own, other = (home_goals, away_goals) if is_home else (away_goals, home_goals)
        opp_id = r["away_id"] if is_home else r["home_id"]
        images = _competition_images(r["league_key"])
        d = r["date"].date() if hasattr(r["date"], "date") else r["date"]
        out.append({
            "key": f"fm-{r['match_id']}",
            "source": "fotmob",
            "date": str(d),
            "competition_key": _label(r["league_key"]).removeprefix("INTL "),
            "competition_name": _label(r["league_key"]).removeprefix("INTL "),
            "competition_logo": images.get("logo_url"),
            "competition_flag": images.get("flag_url"),
            "league_key": r["league_key"],
            "match_id": int(r["match_id"]),
            "team_id": _int(r["team_id"], None),
            "opponent_team_id": _int(opp_id, None),
            "home": bool(is_home),
            "opponent_name": r["away_name"] if is_home else r["home_name"],
            "opponent_logo": FOTMOB_TEAM_LOGO.format(int(opp_id)) if _num(opp_id) else None,
            "team_name": r["home_name"] if is_home else r["away_name"],
            "team_logo": FOTMOB_TEAM_LOGO.format(int(r["team_id"])) if _num(r["team_id"]) else None,
            "goals_for": own,
            "goals_against": other,
            "result": _result(own, other),
            "minutes": _int(r["minutes"]),
            "goals": _int(r["goals"]),
            "assists": _int(r["assists"]),
            "yellow_cards": _int(r["yellow"]),
            "red_cards": _int(r["red"]),
            "started": None if _num(r["started"]) is None else bool(_num(r["started"])),
            "rating": _num(r["rating"]),
            "xg": _num(r["xg"]),
            "xa": _num(r["xa"]),
        })
    return out


def _tm_rows(con, player_id):
    rows = con.execute(_TM_SQL, [player_id]).fetchdf()
    out = []
    for r in rows.to_dict("records"):
        club = _num(r["player_club_id"])
        home_id, away_id = _num(r["home_club_id"]), _num(r["away_club_id"])
        is_home = None
        if club is not None and home_id is not None:
            is_home = club == home_id if club in (home_id, away_id) else None
        hg, ag = _num(r["home_club_goals"]), _num(r["away_club_goals"])
        own = other = None
        opponent_name = opponent_logo = opponent_id = None
        team_name = team_logo = None
        if is_home is not None:
            team_name = r["home_club_name"] if is_home else r["away_club_name"]
            own_crest = r["home_crest"] if is_home else r["away_crest"]
            team_name = team_name if isinstance(team_name, str) else None
            team_logo = crest_for(con, team_name, own_crest if isinstance(own_crest, str) else None) if team_name else None
            own, other = (hg, ag) if is_home else (ag, hg)
            opponent_name = r["away_club_name"] if is_home else r["home_club_name"]
            opponent_id = away_id if is_home else home_id
            crest = r["away_crest"] if is_home else r["home_crest"]
            opponent_logo = crest_for(con, opponent_name, crest if isinstance(crest, str) else None)
        # Dezelfde wedstrijd kan bij FotMob staan zonder spelersstatistieken.
        day = date.fromisoformat(str(r["date"])[:10])
        league_key, match_id = find_match(con, home_id, away_id, day) or (None, None)
        out.append({
            "league_key": league_key,
            "match_id": match_id,
            "match_url": r["game_url"] if isinstance(r["game_url"], str) else None,
            "competition_id": r["competition_id"],
            "opponent_club_id": _int(opponent_id, None),
            "key": f"tm-{r['appearance_id']}",
            "source": "transfermarkt",
            "date": str(r["date"])[:10],
            "competition_key": r["competition_id"],
            "competition_name": _tm_competition_name(r["competition_id"], r["competition_name"]),
            "competition_logo": r["competition_logo"] if isinstance(r["competition_logo"], str) else None,
            "competition_flag": r["competition_flag"] if isinstance(r["competition_flag"], str) else None,
            "home": is_home,
            "opponent_name": opponent_name if isinstance(opponent_name, str) else None,
            "opponent_logo": opponent_logo,
            "team_club_id": _int(club, None),
            "team_name": team_name,
            "team_logo": team_logo,
            "goals_for": None if own is None else int(own),
            "goals_against": None if other is None else int(other),
            "result": _result(own, other),
            "minutes": _int(r["minutes_played"]),
            "goals": _int(r["goals"]),
            "assists": _int(r["assists"]),
            "yellow_cards": _int(r["yellow_cards"]),
            "red_cards": _int(r["red_cards"]),
            "started": None,
            "rating": None,
            "xg": None,
            "xa": None,
        })
    return out


# Ploegwedstrijden waarin de speler niet speelde (lopend seizoen).
_TEAM_SQL = """
WITH tm AS (
    SELECT league_key, match_id, date, home_id, home_name, away_id, away_name, score
    FROM matches
    WHERE finished AND (home_id = $team OR away_id = $team) AND CAST(date AS DATE) BETWEEN $start AND $end
), sq AS (
    SELECT q.league_key, q.match_id, count(*) AS n,
           any_value(q.role) FILTER (WHERE q.player_id = $player) AS role
    FROM match_squads q JOIN tm USING (league_key, match_id)
    WHERE q.team_id = $team GROUP BY 1, 2
), ab AS (
    SELECT u.league_key, u.match_id, any_value(u.type) AS type, any_value(u.expected_return) AS expected_return
    FROM unavailable_players u JOIN tm USING (league_key, match_id)
    WHERE u.team_id = $team AND u.player_id = $player GROUP BY 1, 2
)
SELECT tm.*, sq.n AS squad_size, sq.role, ab.type AS absence, ab.expected_return
FROM tm LEFT JOIN sq USING (league_key, match_id) LEFT JOIN ab USING (league_key, match_id)
QUALIFY row_number() OVER (PARTITION BY tm.match_id ORDER BY coalesce(sq.n, 0) DESC, tm.league_key) = 1
ORDER BY tm.date
"""

_ABSENCE_STATUS = {"injury": "geblesseerd", "suspension": "geschorst", "internationalDuty": "interland"}
NOT_PLAYED = ("bank", "niet_in_selectie", "geblesseerd", "geschorst", "interland", "onbekend")


def _team_entry(r: dict, team_id: int) -> dict:
    """Wedstrijd van zijn ploeg (zonder spelerscijfers), in dezelfde vorm als een FotMob-rij."""
    is_home = r["home_id"] == team_id
    home_goals, away_goals = _parse_score(r["score"])
    own, other = (home_goals, away_goals) if is_home else (away_goals, home_goals)
    opp_id = r["away_id"] if is_home else r["home_id"]
    images = _competition_images(r["league_key"])
    d = r["date"].date() if hasattr(r["date"], "date") else r["date"]
    return {
        "key": f"fm-{r['match_id']}",
        "source": "fotmob",
        "date": str(d),
        "competition_key": _label(r["league_key"]).removeprefix("INTL "),
        "competition_name": _label(r["league_key"]).removeprefix("INTL "),
        "competition_logo": images.get("logo_url"),
        "competition_flag": images.get("flag_url"),
        "league_key": r["league_key"],
        "match_id": int(r["match_id"]),
        "team_id": int(team_id),
        "opponent_team_id": _int(opp_id, None),
        "home": bool(is_home),
        "opponent_name": r["away_name"] if is_home else r["home_name"],
        "opponent_logo": FOTMOB_TEAM_LOGO.format(int(opp_id)) if _num(opp_id) else None,
        "team_name": r["home_name"] if is_home else r["away_name"],
        "team_logo": FOTMOB_TEAM_LOGO.format(int(team_id)),
        "goals_for": own,
        "goals_against": other,
        "result": _result(own, other),
        "minutes": 0, "goals": 0, "assists": 0, "yellow_cards": 0, "red_cards": 0,
        "started": None, "rating": None, "xg": None, "xa": None,
    }


def _missed_matches(con, player_id: int, fotmob_id, fm_rows: list, played_days: set, since) -> list:
    """Wedstrijden van zijn club(s) dit seizoen waarin hij niet speelde, met de reden."""
    if fotmob_id is None or since is None:
        return []
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if not {"match_squads", "unavailable_players"} <= tables:
        return []
    start = since if isinstance(since, date) else date.fromisoformat(str(since)[:10])
    today = date.today()
    # Periodes per club (geen landenploeg: enkel ploegen uit een gewone competitie).
    stints: list[list] = []
    for m in sorted(fm_rows, key=lambda m: m["date"]):
        day = date.fromisoformat(m["date"])
        if day < start or not m.get("team_id") or str(m.get("league_key") or "").startswith("INTL_"):
            continue
        if stints and stints[-1][0] == m["team_id"]:
            stints[-1][2] = day
        else:
            stints.append([m["team_id"], day, day])
    if not stints:
        # Nog niet gespeeld dit seizoen (bv. lang geblesseerd): de FotMob-ploeg van zijn huidige club.
        from app.club_stats import club_fotmob_data

        club = con.execute("SELECT current_club_id FROM tm_players WHERE player_id = ?", [player_id]).fetchone()
        team = club_fotmob_data(con)["club_team"].get(int(club[0])) if club and club[0] is not None else None
        if team is None:
            return []
        stints = [[int(team), start, today]]
    played_ids = {m["match_id"] for m in fm_rows}
    out = []
    for i, (team, _first, _last) in enumerate(stints):
        a = start if i == 0 else stints[i - 1][2] + timedelta(days=1)
        b = stints[i + 1][1] - timedelta(days=1) if i + 1 < len(stints) else today
        if a > b:
            continue
        rows = con.execute(_TEAM_SQL, {"team": int(team), "player": int(fotmob_id), "start": a, "end": b}).fetchdf()
        for r in rows.to_dict("records"):
            day = r["date"].date() if hasattr(r["date"], "date") else r["date"]
            if int(r["match_id"]) in played_ids or day in played_days:
                continue
            if r["role"] == "basis":
                continue  # in de basis maar zonder cijfers: geen betrouwbare info
            if r["role"] == "bank":
                status = "bank"
            elif isinstance(r["absence"], str) and r["absence"] in _ABSENCE_STATUS:
                status = _ABSENCE_STATUS[r["absence"]]
            elif _num(r["squad_size"]):
                status = "niet_in_selectie"
            else:
                status = "onbekend"  # geen opstelling van deze wedstrijd
            entry = _team_entry(r, int(team))
            entry["status"] = status
            ret = r.get("expected_return")
            if status == "geblesseerd" and isinstance(ret, str) and ret:
                entry["expected_return"] = ret
            out.append(entry)
    return out


def build_match_log(con, player_id: int, since=None) -> dict:
    resolved = _resolve_player(con, player_id)
    fotmob_id = resolved[1] if isinstance(resolved, tuple) else fotmob_id_of(con, player_id)
    fm_rows = _fotmob_rows(con, fotmob_id) if fotmob_id is not None else []
    # Basis of invaller: uit de opstelling als de spelerscijfers het niet zeggen.
    roles = {}
    if fm_rows and "match_squads" in {r[0] for r in con.execute("SHOW TABLES").fetchall()}:
        roles = {
            int(mid): role
            for mid, role in con.execute(
                "SELECT match_id, any_value(role) FROM match_squads WHERE player_id = ? GROUP BY 1", [int(fotmob_id)]
            ).fetchall()
        }
    for m in fm_rows:
        if m["started"] is None and m["match_id"] in roles:
            m["started"] = roles[m["match_id"]] == "basis"
        m["status"] = "basis" if m["started"] is True else "invaller" if m["started"] is False else "gespeeld"

    fm_dates = {date.fromisoformat(m["date"]) for m in fm_rows}

    def covered(d: str) -> bool:
        day = date.fromisoformat(d)
        return any(day + timedelta(days=k) in fm_dates for k in (-1, 0, 1))

    tm_rows = [m for m in _tm_rows(con, player_id) if not covered(m["date"])]
    for m in tm_rows:
        m["status"] = "gespeeld"
    # Gespeelde dagen (FotMob en Transfermarkt, +-1 dag voor tijdzones).
    played_days = {
        date.fromisoformat(m["date"]) + timedelta(days=k) for m in fm_rows + tm_rows for k in (-1, 0, 1)
    }
    missed = _missed_matches(con, player_id, fotmob_id, fm_rows, played_days, since)
    matches = sorted(fm_rows + tm_rows + missed, key=lambda m: m["date"])
    return {
        "fotmob_id": fotmob_id,
        "fotmob_linked": fotmob_id is not None,
        "fotmob_count": len(fm_rows),
        "transfermarkt_count": len(tm_rows),
        "missed_count": len(missed),
        "matches": matches,
    }
