from fastapi import APIRouter, HTTPException, Query

from app.fotmob_only import FOTMOB_ID_OFFSET, is_fotmob_only
from app.links import link_index
from app.club_info import CURRENT_LOANS_SQL, attach_loan_info, attach_playing_club, parent_club_id
from app.club_stats import club_fotmob_data, club_sport, team_sport, team_stats
from app.team_split import first_team_season_sql
from app.player_status import attach_status
from app.routers.fotmob import _competition_images, _label
from app.db import (
    allowed_competitions_sql,
    fill_missing_crests,
    get_allowed_competition_ids,
    get_connection,
    order_by_sql,
    to_record,
    to_records,
)

router = APIRouter(prefix="/api/clubs", tags=["clubs"])

# total_market_value is een opgemaakte string ("€77.03M"), geen getal -
# sorteren op de ruwe tekst geeft een foute volgorde (bv. "€9.00M" >
# "€77.03M" lexicografisch). Haal het numerieke bedrag er zelf uit.
_MARKET_VALUE_SORT_KEY = """
    CASE
        -- "€1.04B": de duurste clubs (> €1 miljard) stonden anders als 0 onderaan.
        WHEN total_market_value ILIKE '%b' OR total_market_value ILIKE '%bn' THEN
            TRY_CAST(regexp_replace(total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1000000000
        WHEN total_market_value ILIKE '%m' THEN
            TRY_CAST(regexp_replace(total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1000000
        WHEN total_market_value ILIKE '%k' THEN
            TRY_CAST(regexp_replace(total_market_value, '[^0-9.]', '', 'g') AS DOUBLE) * 1000
        -- geen waarde: NULL, zodat ze altijd onderaan staan (NULLS LAST)
        ELSE NULL
    END
"""


# Transfermarkt geeft deze als tekst: "57.1 %" en "29.062 Seats" (punt = duizendtal).
_PERCENT = "TRY_CAST(regexp_replace({col}, '[^0-9.]', '', 'g') AS DOUBLE)"
_SEATS = "TRY_CAST(NULLIF(regexp_replace({col}, '[^0-9]', '', 'g'), '') AS INTEGER)"


_SORT_COLUMNS = {
    "name": "name",
    "market_value": _MARKET_VALUE_SORT_KEY,
    "squad_size": "squad_size",
    "competition": "domestic_competition_id",
    "average_age": "NULLIF(TRY_CAST(average_age AS DOUBLE), 0)",
}


@router.get("")
def list_clubs(
    competition_id: str | None = None,
    sort: str = Query("market_value", max_length=200, description='Eén of meer velden, bv. "competition:asc,market_value:desc"'),
    order: str = Query("desc", pattern="^(asc|desc)$"),
    limit: int = Query(5000, le=5000),
):
    """Alle clubs (de pagina filtert en sorteert zelf) met competitie,
    marktwaarde, selectie-info en - via FotMob - plaats in de stand, W/G/V,
    doelsaldo, punten en vorm (laatste 5 uitslagen)."""
    con = get_connection()
    try:
        allowlist_sql, params = allowed_competitions_sql("cl.domestic_competition_id", get_allowed_competition_ids())
        # ~50 lege clubrijen zonder naam (oude restdata) horen niet in de lijst.
        where = [allowlist_sql, "cl.name IS NOT NULL AND cl.name <> ''"]
        if competition_id:
            where.append("cl.domestic_competition_id IN (SELECT unnest(string_split(?, ',')))")
            params = params + [competition_id]
        where_sql = f"WHERE {' AND '.join(where)}"
        # De pagina sorteert zelf (alle clubs komen mee); hier enkel een vaste
        # standaardvolgorde. `sort`/`order` blijven geldig voor oude links.
        order_by_sql(sort, order, _SORT_COLUMNS)  # valideert de parameter
        rows = con.execute(
            f"""
            SELECT cl.club_id, cl.name, cl.domestic_competition_id, cl.squad_size,
                   NULLIF(TRY_CAST(cl.average_age AS DOUBLE), 0) AS average_age,
                   cl.total_market_value, {_MARKET_VALUE_SORT_KEY.replace('total_market_value', 'cl.total_market_value')} AS market_value,
                   cl.crest_url, cl.stadium_name, {_SEATS.format(col="cl.stadium_seats")} AS stadium_seats, cl.coach_name,
                   {_PERCENT.format(col="cl.foreigners_percentage")} AS foreigners_percentage,
                   TRY_CAST(cl.national_team_players AS INTEGER) AS national_team_players,
                   c.name AS competition_name, c.country AS competition_country, c.tier AS competition_tier,
                   c.logo_url AS competition_logo_url, c.flag_url AS competition_flag_url
            FROM tm_clubs cl
            LEFT JOIN tm_competitions c ON c.competition_id = cl.domestic_competition_id
            {where_sql}
            ORDER BY market_value DESC NULLS LAST, cl.name
            LIMIT ?
            """,
            params + [limit],
        ).fetchdf()
        sport = [club_sport(con, cid) or {} for cid in rows["club_id"]]
        for key in ("position", "played", "wins", "draws", "losses", "goals_for", "goals_against", "goal_diff",
                    "points", "league_size", "league_label", "form", "form_matches"):
            rows[key] = [s.get(key) for s in sport]
        rows["competition_tier"] = rows["competition_tier"].map(_TIER_NL)
        return to_records(rows)
    finally:
        con.close()


_TIER_NL = lambda t: {  # noqa: E731
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e", "Fifth Tier": "5e",
}.get(t, t) if isinstance(t, str) else None


@router.get("/{club_id}")
def get_club(club_id: int):
    con = get_connection()
    try:
        # Oude, naamloze clubrij of een FotMob-ploeg die wel een club heeft: de echte club tonen.
        index = link_index(con)
        if club_id not in index["clubs"]:
            club_id = index["aliases"].get(club_id) or index["teams"].get(club_id - FOTMOB_ID_OFFSET) or club_id
        row = con.execute("SELECT * FROM tm_clubs WHERE club_id = ?", [club_id]).fetchdf()
        if row.empty:
            page = _fotmob_team_page(con, club_id - FOTMOB_ID_OFFSET) if club_id > FOTMOB_ID_OFFSET else None
            if page is None:
                raise HTTPException(status_code=404, detail="Club niet gevonden")
            return page

        # Zelfde info als Spelers zoeken: nationaliteit, contract en de cijfers
        # van het eerste elftal dit seizoen (+ wedstrijden elders).
        squad = con.execute(
            f"""
            WITH {first_team_season_sql()}
            SELECT p.player_id, p.name, p.last_name, p.position, p.sub_position, p.foot, p.market_value_in_eur,
                   p.market_value_source, p.market_value_date,
                   p.age, p.image_url, p.current_club_id, p.current_club_name, p.current_club_crest_url,
                   p.country_of_citizenship, p.country_of_citizenship_flag_url, p.contract_expiration_date,
                   p.height_in_cm,
                   coalesce(s.season_matches, 0) AS season_matches,
                   coalesce(s.season_minutes, 0) AS season_minutes,
                   coalesce(s.season_goals, 0) AS season_goals,
                   coalesce(s.season_assists, 0) AS season_assists,
                   coalesce(s.season_other_matches, 0) AS season_other_matches
            FROM tm_players p LEFT JOIN season_stats s ON s.player_id = p.player_id
            WHERE list_contains(?::BIGINT[], p.current_club_id)
            ORDER BY p.market_value_in_eur DESC NULLS LAST
            """,
            # ook spelers van naamloze Transfermarkt-clubrijen die naar deze club verwijzen
            [[club_id] + [c for c, target in index["aliases"].items() if target == club_id]],
        ).fetchdf()
        squad = attach_loan_info(con, squad)
        squad = attach_status(con, squad)
        squad = attach_playing_club(con, squad)

        club = to_record(row)
        parsed = con.execute(
            f"""
            SELECT {_PERCENT.format(col="foreigners_percentage")}, {_SEATS.format(col="stadium_seats")},
                   TRY_CAST(national_team_players AS INTEGER), NULLIF(TRY_CAST(average_age AS DOUBLE), 0)
            FROM tm_clubs WHERE club_id = ?
            """,
            [club_id],
        ).fetchone()
        club.update({
            "foreigners_percentage": parsed[0], "stadium_seats": parsed[1],
            "national_team_players": parsed[2], "average_age": parsed[3],
        })
        comp = con.execute(
            "SELECT name, country, tier, logo_url, flag_url FROM tm_competitions WHERE competition_id = ?",
            [club.get("domestic_competition_id")],
        ).fetchone()
        if comp:
            club.update({
                "competition_name": comp[0], "competition_country": comp[1], "competition_tier": _TIER_NL(comp[2]),
                "competition_logo_url": comp[3], "competition_flag_url": comp[4],
            })
        return {
            "fotmob_only": is_fotmob_only(club_id),
            "club": club,
            "squad": to_records(squad),
            "loaned_out": _loaned_out(con, club_id),
            "sport": _sport_detail(con, club_sport(con, club_id)),
        }
    finally:
        con.close()


def _fotmob_team_page(con, team: int) -> dict | None:
    """Ploeg die enkel in FotMob-wedstrijden voorkomt (nationale ploeg,
    amateurclub in de beker): uitslagen, programma en stand, geen selectie."""
    name = con.execute(
        """
        SELECT coalesce(
            (SELECT arg_max(home_name, date) FROM matches WHERE home_id = ?),
            (SELECT arg_max(away_name, date) FROM matches WHERE away_id = ?),
            (SELECT any_value(name) FROM teams WHERE team_id = ?)
        )
        """,
        [team, team, team],
    ).fetchone()[0]
    if not name:
        return None
    sport = team_sport(con, team)
    if not sport.get("league_key"):
        # Geen binnenlandse competitie: de stand van het recentste toernooi (bv. Nations League).
        row = con.execute(
            """
            SELECT s.league_key, s.group_name, s.idx, s.played, s.wins, s.draws, s.losses, s.scores_str,
                   s.goal_con_diff, s.pts,
                   (SELECT count(*) FROM standings g WHERE g.league_key = s.league_key
                      AND g.group_name IS NOT DISTINCT FROM s.group_name),
                   (SELECT max(m.date) FROM matches m
                    WHERE m.league_key = s.league_key AND m.finished
                      AND (m.home_id = s.team_id OR m.away_id = s.team_id)) AS last_match
            FROM standings s WHERE s.team_id = ?
            ORDER BY last_match DESC NULLS LAST LIMIT 1
            """,
            [team],
        ).fetchone()
        if row:
            goals = [g.strip() for g in (row[7] or "").split("-")]
            gf, ga = (int(g) for g in goals) if len(goals) == 2 and all(g.isdigit() for g in goals) else (None, None)
            sport.update({
                "league_key": row[0], "league_label": _label(row[0]).removeprefix("INTL "), "group": row[1],
                "position": row[2], "played": row[3], "wins": row[4], "draws": row[5], "losses": row[6],
                "goals_for": gf, "goals_against": ga, "goal_diff": row[8], "points": row[9], "league_size": row[10],
            })
    detail = _sport_detail(con, sport)
    if sport.get("group"):
        detail["table"] = [r for r in detail["table"] if r["group"] == sport["group"]]
    return {
        "fotmob_only": False,
        "fotmob_team": True,
        "club": {
            "club_id": FOTMOB_ID_OFFSET + team, "name": name,
            "crest_url": f"https://images.fotmob.com/image_resources/logo/teamlogo/{team}.png",
        },
        "squad": [],
        "loaned_out": [],
        "sport": detail,
    }


def _sport_detail(con, sport: dict | None) -> dict | None:
    """Stand, vorm, wedstrijden (gespeeld + komende), de volledige stand van
    de competitie en teamstatistieken - uit FotMob."""
    if not sport:
        return None
    team = sport["fm_team_id"]
    data = club_fotmob_data(con)
    team_to_club = link_index(con)["teams"]

    def match_rows(sql_filter: str, order: str, limit: int):
        out = []
        for lk, mid, date, hid, hname, aid, aname, score, finished in con.execute(
            f"""
            SELECT league_key, match_id, date, home_id, home_name, away_id, away_name, score, finished
            FROM matches WHERE (home_id = ? OR away_id = ?) AND {sql_filter}
            ORDER BY date {order} LIMIT {limit}
            """,
            [team, team],
        ).fetchall():
            home = hid == team
            gf = ga = None
            if score and " - " in score:
                a, b = score.split(" - ", 1)
                if a.strip().isdigit() and b.strip().isdigit():
                    gf, ga = (int(a), int(b)) if home else (int(b), int(a))
            opp_id = aid if home else hid
            out.append({
                "league_key": lk, "match_id": mid, "date": str(date)[:16] if date else None,
                "competition": _label(lk).removeprefix("INTL "),
                **{f"competition_{k}": v for k, v in _competition_images(lk).items()},
                "home": home, "opponent_id": opp_id, "opponent_name": aname if home else hname,
                "opponent_club_id": team_to_club.get(int(opp_id)) if opp_id is not None else None,
                "goals_for": gf, "goals_against": ga,
                "result": None if gf is None else ("W" if gf > ga else "D" if gf == ga else "L"),
                "finished": bool(finished),
            })
        return out

    recent = match_rows("finished", "DESC", 10)
    upcoming = match_rows("NOT finished AND date >= now()", "ASC", 5)

    table = []
    if sport.get("league_key"):
        for group, tid, name, idx, played, w, d, l, scores, diff, pts in con.execute(
            """
            SELECT group_name, team_id, name, idx, played, wins, draws, losses, scores_str, goal_con_diff, pts
            FROM standings WHERE league_key = ? ORDER BY group_name NULLS FIRST, idx
            """,
            [sport["league_key"]],
        ).fetchall():
            table.append({
                "group": group, "fm_team_id": tid, "name": name, "position": idx, "played": played,
                "wins": w, "draws": d, "losses": l, "scores": scores, "goal_diff": diff, "points": pts,
                "club_id": team_to_club.get(int(tid)), "is_current": int(tid) == team,
                "form": data["form"].get(int(tid), []),
                "form_matches": data["form_matches"].get(int(tid), []),
            })
    stats = team_stats(con, sport["league_key"], team) if sport.get("league_key") else []
    return {**sport, "recent": recent, "upcoming": upcoming, "table": table, "team_stats": stats}


def _loaned_out(con, club_id: int) -> list:
    """Spelers die deze club momenteel uitleent: hun meest recente transfer
    is een huurdeal VANUIT deze club. De club wordt herkend via de club_id
    (kolom, of uit het logo-URL - oudere transfers hebben enkel dat)."""
    candidates = con.execute(CURRENT_LOANS_SQL.format(player_filter="")).fetchall()
    loan_until = {}
    for player_id, from_id, from_name, from_crest, until, _since in candidates:
        if parent_club_id(con, from_id, from_name, from_crest) == club_id:
            loan_until[int(player_id)] = str(until) if until else None
    if not loan_until:
        return []
    ids = list(loan_until)
    placeholders = ",".join("?" for _ in ids)
    players = con.execute(
        f"""
        SELECT player_id, name, position, sub_position, foot, market_value_in_eur, age, image_url,
               market_value_source, market_value_date,
               current_club_id, current_club_name, current_club_crest_url,
               country_of_citizenship, country_of_citizenship_flag_url, contract_expiration_date
        FROM tm_players WHERE player_id IN ({placeholders}) AND current_club_id IS DISTINCT FROM ?
        ORDER BY market_value_in_eur DESC NULLS LAST
        """,
        ids + [club_id],
    ).fetchdf()
    players = fill_missing_crests(con, players)
    players["loan_until"] = players["player_id"].map(loan_until)
    return to_records(players)
