"""Spelers naast elkaar vergelijken (2-4): bio-samenvatting, seizoenstotalen
en marktwaarde-verloop - portering van streamlit/pages/4_Vergelijken.py."""
import pandas as pd
from fastapi import APIRouter, HTTPException, Query

from app.club_info import attach_loan_info
from app.db import fill_missing_crests, get_connection, to_record, to_records
from app.seasons import season_start

router = APIRouter(prefix="/api/compare", tags=["compare"])


@router.get("")
def compare_players(ids: str = Query(..., description="Kommagescheiden player_ids, 2 tot 4")):
    try:
        player_ids = [int(x) for x in ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(status_code=400, detail="Ongeldige ids")
    if not (2 <= len(player_ids) <= 4):
        raise HTTPException(status_code=400, detail="Kies 2 tot 4 spelers")

    con = get_connection()
    try:
        placeholders = ",".join("?" for _ in player_ids)
        players = con.execute(
            f"""
            SELECT player_id, name, age, position, current_club_id, current_club_name,
                   current_club_crest_url, country_of_citizenship, country_of_citizenship_flag_url,
                   market_value_in_eur, market_value_source, market_value_date, image_url, current_club_domestic_competition_id
            FROM tm_players WHERE player_id IN ({placeholders})
            """,
            player_ids,
        ).fetchdf()
        if players.empty:
            raise HTTPException(status_code=404, detail="Geen spelers gevonden")
        players = fill_missing_crests(con, players)
        players = attach_loan_info(con, players)

        appearances = con.execute(
            f"""
            SELECT player_id, date, minutes_played, goals, assists
            FROM tm_appearances WHERE player_id IN ({placeholders})
              AND coalesce(minutes_played, 0) > 0  -- bank zonder invalbeurt telt niet
            """,
            player_ids,
        ).fetchdf()

        valuations = con.execute(
            f"""
            SELECT player_id, date, market_value_in_eur
            FROM tm_player_valuations WHERE player_id IN ({placeholders})
            ORDER BY date
            """,
            player_ids,
        ).fetchdf()
    finally:
        con.close()

    # Elke speler telt vanaf het seizoensbegin van zijn eigen competitie.
    dated = appearances.dropna(subset=["date"])
    starts = {
        int(pid): pd.Timestamp(season_start(comp))
        for pid, comp in zip(players["player_id"], players["current_club_domestic_competition_id"])
    }
    season_apps = dated[pd.to_datetime(dated["date"]) >= pd.to_datetime(dated["player_id"].map(starts))]

    season_totals = {}
    for pid in player_ids:
        apps = season_apps[season_apps["player_id"] == pid]
        season_totals[pid] = {
            "matches": int(len(apps)),
            "goals": int(apps["goals"].sum()) if not apps.empty else 0,
            "assists": int(apps["assists"].sum()) if not apps.empty else 0,
            "minutes": int(apps["minutes_played"].sum()) if not apps.empty else 0,
        }

    # Volgorde van de output = volgorde van de gevraagde ids, niet DB-volgorde.
    players_by_id = players.set_index("player_id")
    items = []
    for pid in player_ids:
        if pid not in players_by_id.index:
            continue
        row = to_record(players_by_id.loc[[pid]].reset_index())
        row["season_totals"] = season_totals.get(pid, {"matches": 0, "goals": 0, "assists": 0, "minutes": 0})
        items.append(row)

    return {
        "players": items,
        "valuations": to_records(valuations),
    }
