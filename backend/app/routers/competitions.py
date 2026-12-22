import re

from fastapi import APIRouter, HTTPException

from app.club_stats import club_fotmob_data, club_sport, competition_league
from app.db import CONTINENT_SQL, allowed_competitions_sql, get_allowed_competition_ids, get_connection, to_records
from app.links import link_index
from app.routers.fotmob import _competition_images, _label

router = APIRouter(prefix="/api/competitions", tags=["competitions"])

# Clubwaarde als getal ("€1.04B", "€520.45M", "€250.0K").
_CLUB_VALUE = """
    CASE
        WHEN cl.total_market_value ILIKE '%b' OR cl.total_market_value ILIKE '%bn' THEN
            TRY_CAST(regexp_replace(cl.total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1e9
        WHEN cl.total_market_value ILIKE '%m' THEN
            TRY_CAST(regexp_replace(cl.total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1e6
        WHEN cl.total_market_value ILIKE '%k' THEN
            TRY_CAST(regexp_replace(cl.total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1e3
    END
"""

_CLUBS_SQL = f"""
    SELECT cl.club_id, cl.name, cl.crest_url, cl.squad_size,
           NULLIF(TRY_CAST(cl.average_age AS DOUBLE), 0) AS average_age,
           cl.total_market_value, {_CLUB_VALUE} AS market_value,
           TRY_CAST(regexp_replace(cl.foreigners_percentage, '[^0-9.]', '', 'g') AS DOUBLE) AS foreigners_percentage,
           cl.stadium_name, cl.coach_name
    FROM tm_clubs cl
"""

_TIER_NL = {
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e", "Fifth Tier": "5e",
}


@router.get("")
def list_competitions():
    """Enkel competities uit de effectief (opnieuw) gescrapete batches -
    zelfde allowlist als streamlit/utils.py's _allowed_competition_ids().
    De volledige tm_competitions-tabel bevat ~1700 referentie-competities
    wereldwijd; de meeste daarvan hebben enkel oude restdata van vóór dit
    project (clubs zonder naam/crest/...), vandaar de expliciete allowlist
    i.p.v. enkel "heeft minstens 1 club-rij" (die oude restdata telt daar
    ook voor mee).

    Per competitie ook: totale en gemiddelde clubwaarde, gemiddelde leeftijd,
    duurste club en of er een FotMob-stand is."""
    allowlist_sql, params = allowed_competitions_sql("c.competition_id", get_allowed_competition_ids())
    con = get_connection()
    try:
        rows = con.execute(
            f"""
            SELECT c.competition_id, c.name, c.country, c.tier, c.flag_url, c.logo_url,
                   any_value({CONTINENT_SQL}) AS continent,
                   count(cl.club_id) AS club_count,
                   sum({_CLUB_VALUE}) AS total_value,
                   avg({_CLUB_VALUE}) AS avg_club_value,
                   avg(NULLIF(TRY_CAST(cl.average_age AS DOUBLE), 0)) AS avg_age,
                   arg_max(cl.name, {_CLUB_VALUE}) AS top_club_name,
                   arg_max(cl.club_id, {_CLUB_VALUE}) AS top_club_id,
                   arg_max(cl.crest_url, {_CLUB_VALUE}) AS top_club_crest_url
            FROM tm_competitions c
            JOIN tm_clubs cl ON cl.domestic_competition_id = c.competition_id AND cl.name IS NOT NULL AND cl.name <> ''
            WHERE {allowlist_sql}
            GROUP BY c.competition_id, c.name, c.country, c.tier, c.flag_url, c.logo_url
            ORDER BY c.country, c.tier
            """,
            params,
        ).fetchdf()
        rows["tier_label"] = rows["tier"].map(lambda t: _TIER_NL.get(t, t) if isinstance(t, str) else None)
        rows["fotmob_league"] = [competition_league(con, cid) for cid in rows["competition_id"]]

        # Leider (1e in de FotMob-stand) en het scherpere FotMob-logo.
        data = club_fotmob_data(con)
        club_comp = dict(con.execute("SELECT club_id, domestic_competition_id FROM tm_clubs").fetchall())
        # Meerdere clubs op 1 FotMob-ploeg (bv. een oude Transfermarkt-rij op
        # naam): de club uit de competitie die bij die FotMob-competitie hoort.
        team_clubs: dict[int, list[int]] = {}
        for c, t in data["club_team"].items():
            team_clubs.setdefault(t, []).append(c)

        def club_for(team_id, league_key=None):
            clubs = team_clubs.get(team_id) or []
            own = [c for c in clubs if league_key and data["comp_league"].get(club_comp.get(c)) == league_key]
            return (own or clubs or [None])[0]

        team_to_club = {t: club_for(t) for t in team_clubs}
        leaders = {}
        for team_id, s in data["standing"].items():
            # Ook gegroepeerde standen (Apertura/Clausura, conferences); bij
            # meerdere groepsleiders telt die met de meeste punten. Per
            # competitie, want 1 FotMob-competitie kan meerdere
            # Transfermarkt-reeksen bevatten (Regionalliga's, Segunda Federación).
            if s.get("position") != 1:
                continue
            comp = club_comp.get(club_for(team_id, s["league_key"]))
            # Per (competitie, FotMob-competitie) en - als terugval voor
            # fase-competities (kampioenen-/degradatiegroep) - per FotMob-competitie.
            for key in ((comp, s["league_key"]), s["league_key"]):
                best = leaders.get(key)
                if best is None or (s.get("points") or 0) > (best[1].get("points") or 0):
                    leaders[key] = (team_id, s)
        for col in ("leader_name", "leader_team_id", "leader_club_id", "leader_points", "leader_played", "fm_logo_url"):
            rows[col] = None
        for i, lk in enumerate(rows["fotmob_league"]):
            if not isinstance(lk, str) or not lk:  # geen koppeling: None/NaN
                continue
            idx = rows.index[i]
            rows.at[idx, "fm_logo_url"] = _competition_images(lk).get("logo_url")
            # Eigen leider, anders (fase-competities als Slowakije's kampioenen-/
            # degradatiegroep) de leider van de hele FotMob-competitie.
            leader = leaders.get((rows.at[idx, "competition_id"], lk)) or leaders.get(lk)
            if leader:
                team_id, s = leader
                rows.at[idx, "leader_name"] = s.get("fm_name")
                rows.at[idx, "leader_team_id"] = team_id
                rows.at[idx, "leader_club_id"] = club_for(team_id, lk)
                rows.at[idx, "leader_points"] = s.get("points")
                rows.at[idx, "leader_played"] = s.get("played")
        return to_records(rows)
    finally:
        con.close()


def _fotmob_competition(con, league_key: str) -> dict:
    """Pagina voor een beker, Europees toernooi, ... dat enkel bij FotMob
    bestaat: stand, toplijsten, wedstrijden en de deelnemende clubs."""
    index = link_index(con)
    if league_key not in index["leagues"]:
        raise HTTPException(status_code=404, detail="Competitie niet gevonden")
    teams = {
        int(t)
        for (t,) in con.execute(
            """
            SELECT home_id FROM matches WHERE league_key = ? AND home_id IS NOT NULL
            UNION SELECT away_id FROM matches WHERE league_key = ? AND away_id IS NOT NULL
            """,
            [league_key, league_key],
        ).fetchall()
    }
    team_clubs = {t: index["teams"][t] for t in teams if t in index["teams"]}
    club_team = {c: t for t, c in team_clubs.items()}
    clubs = con.execute(
        f"{_CLUBS_SQL} WHERE cl.club_id IN (SELECT unnest(?::BIGINT[])) ORDER BY market_value DESC NULLS LAST",
        [list(club_team)],
    ).fetchdf()
    data = club_fotmob_data(con)
    standing = {
        int(t): (idx, pts)
        for t, idx, pts in con.execute(
            "SELECT team_id, idx, pts FROM standings WHERE league_key = ?", [league_key]
        ).fetchall()
    }
    own_teams = [club_team[int(c)] for c in clubs["club_id"]]
    clubs["fm_team_id"] = own_teams
    clubs["position"] = [standing.get(t, (None, None))[0] for t in own_teams]
    clubs["points"] = [standing.get(t, (None, None))[1] for t in own_teams]
    clubs["form"] = [data["form"].get(t, []) for t in own_teams]
    clubs["form_matches"] = [data["form_matches"].get(t, []) for t in own_teams]
    images = _competition_images(league_key)
    if league_key.startswith("INTL_"):
        kind = "Internationaal"
    elif re.search(r"Cup|Cop[ap]a?|Coupe|Pokal", league_key):
        kind = "Beker"
    else:
        kind = "Competitie"
    info = {
        "competition_id": league_key,
        "name": _label(league_key).removeprefix("INTL "),
        "country": None,
        "tier": kind,
        "tier_label": None,
        "flag_url": images["flag_url"],
        "logo_url": images["logo_url"],
        "club_count": len(teams),
        "player_count": None,
        "total_value": float(clubs["market_value"].sum()) or None,
        "avg_club_value": float(clubs["market_value"].mean()) if clubs["market_value"].notna().any() else None,
        "avg_age": float(clubs["average_age"].mean()) if clubs["average_age"].notna().any() else None,
    }
    return {
        "competition": info,
        "clubs": to_records(clubs),
        "fotmob": {
            "only_listed_teams": False, "league_key": league_key, "label": info["name"], **images,
            "team_clubs": {str(t): c for t, c in team_clubs.items()},
        },
    }


@router.get("/{competition_id}")
def get_competition(competition_id: str):
    """Competitiepagina: info, alle clubs (waarde, leeftijd, stand), en de
    FotMob-competitie waaruit de pagina stand, toplijsten en wedstrijden haalt."""
    con = get_connection()
    try:
        comp = con.execute(
            "SELECT competition_id, name, country, tier, flag_url, logo_url FROM tm_competitions WHERE competition_id = ?",
            [competition_id],
        ).fetchdf()
        if comp.empty:
            return _fotmob_competition(con, competition_id)
        info = to_records(comp)[0]
        info["tier_label"] = _TIER_NL.get(info["tier"], info["tier"])

        clubs = con.execute(
            f"""
            {_CLUBS_SQL} WHERE cl.domestic_competition_id = ? AND cl.name IS NOT NULL AND cl.name <> ''
            ORDER BY market_value DESC NULLS LAST
            """,
            [competition_id],
        ).fetchdf()
        sport = [club_sport(con, cid) or {} for cid in clubs["club_id"]]
        for key in ("position", "played", "wins", "draws", "losses", "goal_diff", "points", "form", "form_matches", "fm_team_id"):
            clubs[key] = [s.get(key) for s in sport]

        league_key = competition_league(con, competition_id)
        fotmob = None
        if league_key:
            league_teams = {
                int(t)
                for (t,) in con.execute(
                    "SELECT DISTINCT team_id FROM teams WHERE league_key = ?", [league_key]
                ).fetchall()
            }
            club_comp = dict(con.execute("SELECT club_id, domestic_competition_id FROM tm_clubs").fetchall())
            team_to_club = {}
            for c, t in club_fotmob_data(con)["club_team"].items():
                # Bij meerdere clubs op 1 ploeg: die uit deze competitie.
                if t in league_teams and (t not in team_to_club or club_comp.get(c) == competition_id):
                    team_to_club[t] = c
            # 1 FotMob-competitie met meerdere Transfermarkt-reeksen (Regionalliga's,
            # Segunda Federación): dan enkel de ploegen van deze reeks tonen.
            comps_in_league = {club_comp.get(c) for c in team_to_club.values()} - {None}
            split = len(comps_in_league) > 1
            if split:
                team_to_club = {t: c for t, c in team_to_club.items() if club_comp.get(c) == competition_id}
            fotmob = {
                "only_listed_teams": split,
                "league_key": league_key,
                "label": _label(league_key),
                **_competition_images(league_key),
                # FotMob-team -> Transfermarkt-club (voor links en logo's in de stand)
                "team_clubs": {str(t): c for t, c in team_to_club.items()},
            }
        total = clubs["market_value"].sum(skipna=True)
        info.update({
            "club_count": len(clubs),
            "total_value": float(total) if total else None,
            "avg_club_value": float(clubs["market_value"].mean()) if clubs["market_value"].notna().any() else None,
            "avg_age": float(clubs["average_age"].mean()) if clubs["average_age"].notna().any() else None,
            "player_count": con.execute(
                "SELECT count(*) FROM tm_players WHERE current_club_domestic_competition_id = ?", [competition_id]
            ).fetchone()[0],
        })
        return {"competition": info, "clubs": to_records(clubs), "fotmob": fotmob}
    finally:
        con.close()
