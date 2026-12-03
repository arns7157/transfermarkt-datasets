"""
Wanneer begon "dit seizoen"? Dat verschilt per competitie: Zweden, Noorwegen,
de MLS en Brazilië spelen per kalenderjaar, België en Japan (sinds 2026) van
de zomer tot de lente, Australië start pas in oktober.

Dit bestand is de enige plek die dat bepaalt:

1. Gekoppeld aan FotMob: het seizoen in de naam van de FotMob-competitie
   ("-2026" = kalenderjaar, "-2026-2027" = over twee jaren).
2. Anders (geen FotMob-data): het land (CALENDAR_YEAR_COUNTRIES) en de laatst
   gespeelde competitiewedstrijd daar.

Een competitie schuift pas door als er een competitiewedstrijd van het nieuwe
seizoen gespeeld is. Zo staan Zweedse spelers in januari niet op 0 wedstrijden
terwijl hun competitie pas in april begint.

Het seizoen begint op 1 januari of 1 juli, zodat ook de bekers en Europese
voorrondes vóór de eerste speeldag meetellen. Wordt er in de zomer nog voor de
vorige competitie gespeeld (bv. Marokko tot in juli), dan start het erna.

Alles wordt 1 keer per database-versie berekend (gecachet op mtime).
"""
import re
import threading
from collections import Counter
from datetime import date, timedelta

from app.db import DB_PATH, get_connection

# Enkel voor competities zonder FotMob-koppeling.
CALENDAR_YEAR_COUNTRIES = (
    "Brazil", "Argentina", "Colombia", "Chile", "Uruguay", "Paraguay", "Ecuador", "Peru",
    "Bolivia", "Venezuela", "Panama", "USA", "Canada", "South Korea", "China",
    "Norway", "Sweden", "Finland", "Iceland", "Faroe Islands", "Ireland", "Lithuania",
    "Latvia", "Estonia", "Belarus", "Georgia", "Kazakhstan", "Kyrgyzstan",
)

_SEASON_RE = re.compile(r"-(\d{4})(-\d{4})?$")

_lock = threading.Lock()
_cache: dict = {"mtime": None}


def season_boundary(calendar: bool, last_match: date) -> date:
    """1 januari of 1 juli van het seizoen waarin `last_match` gespeeld is."""
    if calendar:
        return date(last_match.year, 1, 1)
    return date(last_match.year - (last_match.month < 7), 7, 1)


def fotmob_boundary(league_key: str, started: bool) -> date | None:
    """Begin van het seizoen in de FotMob-sleutel, of het vorige als er nog niet gespeeld is."""
    m = _SEASON_RE.search(league_key)
    if not m:
        return None
    year = int(m.group(1)) - (not started)
    return date(year, 7, 1) if m.group(2) else date(year, 1, 1)


def _build(con) -> dict:
    from app.club_stats import club_fotmob_data

    comp_league = club_fotmob_data(con)["comp_league"]
    first_played = dict(con.execute(
        "SELECT league_key, min(date)::DATE FROM matches WHERE finished AND date <= current_date + 1 GROUP BY 1"
    ).fetchall())
    latest = con.execute("SELECT max(date)::DATE FROM tm_appearances").fetchone()[0] or date.today()
    last_by_country = dict(con.execute(
        """
        SELECT c.country, max(a.date)::DATE
        FROM tm_appearances a JOIN tm_competitions c USING (competition_id)
        WHERE c.tier LIKE '% Tier' AND c.country IS NOT NULL GROUP BY 1
        """
    ).fetchall())
    # Competitiewedstrijden in de zomer (juni-september), voor seizoenen die uitlopen.
    summer: dict[str, list[date]] = {}
    for comp, day in con.execute(
        "SELECT DISTINCT competition_id, date::DATE FROM tm_appearances WHERE month(date) BETWEEN 6 AND 9"
    ).fetchall():
        summer.setdefault(comp, []).append(day)

    starts: dict[str, date] = {}
    for comp, country in con.execute(
        """
        SELECT DISTINCT p.current_club_domestic_competition_id, c.country
        FROM tm_players p
        LEFT JOIN tm_competitions c ON c.competition_id = p.current_club_domestic_competition_id
        WHERE p.current_club_domestic_competition_id IS NOT NULL
        """
    ).fetchall():
        league = comp_league.get(comp)
        first = first_played.get(league) if league else None
        start = fotmob_boundary(league, first is not None) if league else None
        if start is None:
            start = season_boundary(country in CALENDAR_YEAR_COUNTRIES, last_by_country.get(country) or latest)
        elif first is not None:
            start = min(start, first)
            if start.month == 7:
                # minstens 2 weken voor de eerste speeldag = nog het vorige seizoen
                old = [d for d in summer.get(comp, []) if start <= d < first - timedelta(days=14)]
                if old:
                    start = max(old) + timedelta(days=1)
        starts[comp] = start
    default = Counter(starts.values()).most_common(1)[0][0] if starts else season_boundary(False, latest)
    return {"starts": starts, "default": default}


def _data() -> dict:
    mtime = DB_PATH.stat().st_mtime
    if _cache.get("mtime") != mtime:
        with _lock:
            if _cache.get("mtime") != mtime:
                con = get_connection()
                try:
                    _cache.update(_build(con))
                finally:
                    con.close()
                _cache["mtime"] = mtime
    return _cache


def season_start(competition_id: str | None) -> date:
    """Begin van het lopende seizoen voor een club uit deze competitie."""
    data = _data()
    return data["starts"].get(competition_id, data["default"])


def season_start_sql(competition_expr: str) -> str:
    """Zelfde als season_start, als SQL-uitdrukking."""
    data = _data()
    groups: dict[date, list[str]] = {}
    for comp, start in data["starts"].items():
        if start != data["default"]:
            groups.setdefault(start, []).append("'" + comp.replace("'", "''") + "'")
    default = f"DATE '{data['default']}'"
    if not groups:
        return default
    cases = " ".join(
        f"WHEN {competition_expr} IN ({', '.join(sorted(ids))}) THEN DATE '{start}'"
        for start, ids in sorted(groups.items())
    )
    return f"CASE {cases} ELSE {default} END"


def player_season_start(con, player_id: int) -> date | None:
    """Begin van het lopende seizoen voor een speler (None als hij niet bestaat)."""
    row = con.execute(
        "SELECT current_club_domestic_competition_id FROM tm_players WHERE player_id = ?", [int(player_id)]
    ).fetchone()
    return season_start(row[0]) if row else None
