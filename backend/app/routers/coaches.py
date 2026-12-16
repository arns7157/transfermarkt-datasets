"""Trainers (T1) uit de FotMob-opstellingen: overzicht en detailpagina.

De tabel coach_matches (scripts/fotmob_coaches.py) heeft per wedstrijd per
ploeg de trainer; de uitslag komt uit matches. Enkel afgelopen wedstrijden
tellen mee. Punten: winst 3, gelijk 1 (ook bij strafschoppen na gelijkspel).
"""
from fastapi import APIRouter, HTTPException, Query

from app.db import get_connection, to_records
from app.routers.fotmob import FOTMOB_IMAGES, FOTMOB_PLAYER_IMAGES, _label, _season_of

router = APIRouter(prefix="/api/coaches", tags=["coaches"])

# 1 rij per trainer per wedstrijd, vanuit het standpunt van zijn ploeg.
_BASE = r"""
    WITH cm AS (
        SELECT c.*, m.date, m.round,
               CASE WHEN c.is_home THEN m.home_id ELSE m.away_id END AS team_id,
               CASE WHEN c.is_home THEN m.home_name ELSE m.away_name END AS team_name,
               CASE WHEN c.is_home THEN m.away_id ELSE m.home_id END AS opp_id,
               CASE WHEN c.is_home THEN m.away_name ELSE m.home_name END AS opp_name,
               TRY_CAST(regexp_extract(m.score, '^\s*(\d+)\s*-\s*(\d+)', 1) AS INTEGER) AS hs,
               TRY_CAST(regexp_extract(m.score, '^\s*(\d+)\s*-\s*(\d+)', 2) AS INTEGER) AS as_
        FROM coach_matches c JOIN matches m USING (league_key, match_id)
        WHERE m.finished
    ), r AS (
        SELECT *, CASE WHEN is_home THEN hs ELSE as_ END AS gf, CASE WHEN is_home THEN as_ ELSE hs END AS ga
        FROM cm WHERE hs IS NOT NULL AND as_ IS NOT NULL
    ), g AS (
        SELECT *, CASE WHEN gf > ga THEN 'W' WHEN gf = ga THEN 'D' ELSE 'L' END AS res,
               CASE WHEN gf > ga THEN 3 WHEN gf = ga THEN 1 ELSE 0 END AS pts
        FROM r
    )
"""

_AGG = """
    count(*)::INTEGER AS matches,
    count(*) FILTER (WHERE res = 'W')::INTEGER AS won,
    count(*) FILTER (WHERE res = 'D')::INTEGER AS drawn,
    count(*) FILTER (WHERE res = 'L')::INTEGER AS lost,
    round(avg(pts), 2) AS ppg,
    round(100.0 * count(*) FILTER (WHERE res = 'W') / count(*), 1) AS win_pct,
    sum(gf)::INTEGER AS goals_for, sum(ga)::INTEGER AS goals_against,
    round(avg(gf), 2) AS gf_pm, round(avg(ga), 2) AS ga_pm,
    count(*) FILTER (WHERE ga = 0)::INTEGER AS clean_sheets,
    sum(yellow)::INTEGER AS yellow, sum(red)::INTEGER AS red,
    min(date) AS first_date, max(date) AS last_date
"""

_SORTS = {
    "ppg": "ppg DESC, matches DESC",
    "matches": "matches DESC, ppg DESC",
    "win_pct": "win_pct DESC, matches DESC",
    "gf_pm": "gf_pm DESC, matches DESC",
    "ga_pm": "ga_pm ASC, matches DESC",
    "name": "coach_name",
    "recent": "last_date DESC, matches DESC",
}


def _photo(coach_id) -> str:
    return f"{FOTMOB_PLAYER_IMAGES}/{int(coach_id)}.png"


def _logo(team_id) -> str | None:
    return f"{FOTMOB_IMAGES}/teamlogo/{int(team_id)}_small.png" if team_id else None


def _iso(v):
    return f"{v.isoformat()}Z" if v is not None and hasattr(v, "isoformat") else v


def _has_table(con) -> bool:
    return con.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = 'coach_matches'"
    ).fetchone()[0] > 0


def _club_ids(con) -> dict:
    from app.links import link_index

    return link_index(con)["teams"]


@router.get("")
def list_coaches(
    q: str | None = None,
    sort: str = "ppg",
    min_matches: int = Query(5, ge=1, le=500),
    active: bool = False,
    limit: int = Query(10000, ge=1, le=10000),
    offset: int = Query(0, ge=0),
):
    """Alle trainers met hun cijfers. `active` = laatste wedstrijd in de
    60 dagen voor de recentste wedstrijd in de database."""
    con = get_connection()
    try:
        if not _has_table(con):
            return {"total": 0, "coaches": []}
        where, params = ["matches >= ?"], [min_matches]
        if q:
            where.append("strip_accents(lower(coach_name)) LIKE '%' || strip_accents(lower(?)) || '%'")
            params.append(q.strip())
        if active:
            where.append("last_date >= (SELECT max(date) FROM matches WHERE finished) - INTERVAL 60 DAY")
        df = con.execute(
            f"""
            {_BASE}
            , a AS (
                SELECT coach_id, arg_max(coach_name, date) AS coach_name, arg_max(age, date) AS age,
                       arg_max(country, date) AS country, arg_max(country_code, date) AS country_code,
                       arg_max(team_id, date) AS team_id, arg_max(team_name, date) AS team_name,
                       arg_max(league_key, date) AS league_key,
                       count(DISTINCT team_id)::INTEGER AS teams,
                       {_AGG}
                FROM g GROUP BY coach_id
            )
            SELECT *, count(*) OVER () AS total FROM a
            WHERE {' AND '.join(where)}
            ORDER BY {_SORTS.get(sort, _SORTS['ppg'])}
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).df()
        clubs = _club_ids(con)
    finally:
        con.close()
    total = int(df["total"].iloc[0]) if len(df) else 0
    rows = to_records(df.drop(columns=["total"]))
    for r in rows:
        r["photo_url"] = _photo(r["coach_id"])
        r["team_logo"] = _logo(r["team_id"])
        r["club_id"] = clubs.get(r["team_id"])
        r["league"] = _label(r["league_key"]) if r["league_key"] else None
        r["first_date"], r["last_date"] = _iso(r["first_date"]), _iso(r["last_date"])
    return {"total": total, "coaches": rows}


@router.get("/{coach_id}")
def coach_detail(coach_id: int):
    con = get_connection()
    try:
        if not _has_table(con):
            raise HTTPException(status_code=404, detail="Trainer niet gevonden")
        log = con.execute(
            f"""
            {_BASE}
            SELECT league_key, match_id, date, round, is_home, team_id, team_name, opp_id, opp_name,
                   gf, ga, res, pts, yellow, red, coach_name, first_name, last_name, age, country, country_code
            FROM g WHERE coach_id = ? ORDER BY date DESC, match_id DESC
            """,
            [coach_id],
        ).df()
        if log.empty:
            raise HTTPException(status_code=404, detail="Trainer niet gevonden")
        total = con.execute(f"{_BASE} SELECT {_AGG} FROM g WHERE coach_id = ?", [coach_id]).df()
        split = con.execute(
            f"{_BASE} SELECT is_home, {_AGG} FROM g WHERE coach_id = ? GROUP BY is_home", [coach_id]
        ).df()
        stints = con.execute(
            f"""
            {_BASE}
            SELECT team_id, arg_max(team_name, date) AS team_name, league_key, {_AGG}
            FROM g WHERE coach_id = ?
            GROUP BY team_id, league_key
            ORDER BY last_date DESC
            """,
            [coach_id],
        ).df()
        clubs = _club_ids(con)
    finally:
        con.close()

    head = to_records(log.head(1))[0]
    tot = to_records(total)[0]
    tot["first_date"], tot["last_date"] = _iso(tot["first_date"]), _iso(tot["last_date"])
    by_side = {}
    for r in to_records(split):
        side = "home" if r.pop("is_home") else "away"
        r["first_date"], r["last_date"] = _iso(r["first_date"]), _iso(r["last_date"])
        by_side[side] = r
    stint_rows = []
    for r in to_records(stints):
        r["first_date"], r["last_date"] = _iso(r["first_date"]), _iso(r["last_date"])
        r["team_logo"] = _logo(r["team_id"])
        r["club_id"] = clubs.get(r["team_id"])
        r["league"] = _label(r["league_key"])
        r["season"] = _season_of(r["league_key"])
        stint_rows.append(r)
    matches = []
    for r in to_records(log):
        matches.append({
            "league_key": r["league_key"],
            "league": _label(r["league_key"]),
            "season": _season_of(r["league_key"]),
            "match_id": int(r["match_id"]),
            "date": _iso(r["date"]),
            "round": r["round"],
            "is_home": bool(r["is_home"]),
            "team": {"id": r["team_id"], "name": r["team_name"], "logo": _logo(r["team_id"]),
                     "club_id": clubs.get(r["team_id"])},
            "opponent": {"id": r["opp_id"], "name": r["opp_name"], "logo": _logo(r["opp_id"]),
                         "club_id": clubs.get(r["opp_id"])},
            "goals_for": r["gf"], "goals_against": r["ga"], "result": r["res"], "points": r["pts"],
            "yellow": r["yellow"], "red": r["red"],
        })
    # vorm en punten per seizoen (alle competities samen)
    per_season: dict = {}
    for m in matches:
        s = per_season.setdefault(m["season"] or "?", {"season": m["season"], "matches": 0, "points": 0})
        s["matches"] += 1
        s["points"] += m["points"]
    seasons = sorted(per_season.values(), key=lambda s: s["season"] or "")
    for s in seasons:
        s["ppg"] = round(s["points"] / s["matches"], 2) if s["matches"] else None
    current = matches[0]["team"]
    return {
        "coach": {
            "coach_id": coach_id,
            "name": head["coach_name"],
            "first_name": head["first_name"],
            "last_name": head["last_name"],
            "age": None if head["age"] is None else int(head["age"]),
            "country": head["country"],
            "country_code": head["country_code"],
            "photo_url": _photo(coach_id),
            "current_team": current,
            "current_league": matches[0]["league"],
        },
        "totals": tot,
        "home": by_side.get("home"),
        "away": by_side.get("away"),
        "stints": stint_rows,
        "seasons": seasons,
        "form": [m["result"] for m in matches[:5]],
        "matches": matches,
    }
