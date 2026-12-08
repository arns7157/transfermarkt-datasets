"""
Doorbraak-kandidaten: jonge spelers die recent meer speeltijd krijgen of
beginnen te scoren, vergeleken met de periode ervoor dit seizoen. Exacte
pandas-portering van streamlit/utils.py's compute_breakout_candidates(),
zodat beide apps hetzelfde algoritme gebruiken.
"""
import re

import pandas as pd
from fastapi import APIRouter, Depends, Query

from app.club_info import attach_loan_info, attach_playing_club
from app.competition_filters import senior_club_sql
from app.player_filters import PlayerFilterParams
from app.seasons import season_start
from app.strength import attach_level, factor_of, strengths
from app.team_split import team_split
from app.player_status import attach_status
from app.db import allowed_competitions_sql, fill_missing_crests, get_allowed_competition_ids, get_connection, to_records

router = APIRouter(prefix="/api/potential", tags=["potential"])

TIER_LABELS_NL = {
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e",
    "Fifth Tier": "5e", "Sixth Tier": "6e", "Play-Offs": "Play-offs",
    "Reserve league": "Reserveliga", "Regional Championship": "Regionaal",
}

_RESERVE_TEAM_SUFFIX_RE = re.compile(r"(\bU1[6-9]\b|\bU2[0-3]\b|\bII$| B$)", re.IGNORECASE)
_RESERVE_TEAM_EXACT_NAMES = {
    "Real Madrid Castilla", "Juventus Next Gen", "CA Osasuna Promesas",
    "Sevilla Atlético", "Atlético Madrileño", "Betis Deportivo Balompié",
    "RC Deportivo Fabril",
}


def _is_reserve_team(club_name) -> bool:
    if not isinstance(club_name, str):
        return False
    return bool(_RESERVE_TEAM_SUFFIX_RE.search(club_name)) or club_name in _RESERVE_TEAM_EXACT_NAMES


@router.get("")
def breakout_candidates(
    max_age: int = Query(23, ge=14, le=40),
    recent_days: int = Query(30, ge=7, le=120),
    min_recent_matches: int = Query(2, ge=1, le=20),
    limit: int = Query(500, ge=1, le=5000),
    filters: PlayerFilterParams = Depends(),
):
    allowlist_sql, allowlist_params = allowed_competitions_sql(
        "p.current_club_domestic_competition_id", get_allowed_competition_ids()
    )
    # Filters vóór de top-`limit`: anders blijven er na filteren maar een paar over.
    filter_sql, filter_params = filters.sql("p")
    con = get_connection()
    try:
        appearances = con.execute(
            # 0 minuten = op de bank zonder invalbeurt: telt niet als wedstrijd.
            # senior = A-ploeg/clubvoetbal; jeugd en interlands tellen niet mee
            # voor de trends (vertekenden het beeld) maar worden wel geteld.
            f"""
            SELECT a.appearance_id, a.player_id, a.date, a.minutes_played, a.goals, a.assists,
                   {senior_club_sql()} AS senior
            FROM tm_appearances a
            LEFT JOIN tm_competitions co ON co.competition_id = a.competition_id
            WHERE coalesce(a.minutes_played, 0) > 0
            """
        ).fetchdf()
        players = con.execute(
            f"""
            SELECT p.player_id, p.name, p.last_name, p.age, p.position, p.sub_position, p.current_club_id, p.current_club_name,
                   p.current_club_crest_url, p.market_value_in_eur, p.image_url,
                   p.market_value_source, p.market_value_date,
                   p.country_of_citizenship AS country, p.country_of_citizenship_flag_url,
                   p.current_club_domestic_competition_id, p.foot, p.contract_expiration_date,
                   c.name AS competition_name, c.tier, c.logo_url AS competition_logo_url,
                   c.flag_url AS competition_flag_url, c.country AS competition_country
            FROM tm_players p
            LEFT JOIN tm_competitions c ON c.competition_id = p.current_club_domestic_competition_id
            WHERE {allowlist_sql} AND {filter_sql}
            """,
            allowlist_params + filter_params,
        ).fetchdf()
        players = fill_missing_crests(con, players)
    finally:
        con.close()

    dated = appearances.dropna(subset=["date"])
    if dated.empty:
        return []

    latest_date = dated["date"].max()
    recent_cutoff = latest_date - pd.Timedelta(days=recent_days)
    # Jeugd-/interlandwedstrijden in de recente periode: enkel getoond als "+n".
    other_recent = (
        dated[(~dated["senior"].astype(bool)) & (dated["date"] >= recent_cutoff)]
        .groupby("player_id")
        .size()
        .rename("recent_other_matches")
    )
    dated = dated[dated["senior"].astype(bool)]
    # Vergelijken met eerder dit seizoen: het seizoen van de eigen competitie
    # (Zweden vanaf januari, België vanaf juli). Spelers buiten de selectie
    # vallen hieronder toch weg.
    competition = players.set_index("player_id")["current_club_domestic_competition_id"]
    starts = competition.map({c: pd.Timestamp(season_start(c)) for c in competition.dropna().unique()})
    dated = dated[dated["player_id"].isin(starts.index)]
    if dated.empty:
        return []
    season_apps = dated[pd.to_datetime(dated["date"]) >= pd.to_datetime(dated["player_id"].map(starts))]
    recent = season_apps[season_apps["date"] >= recent_cutoff]
    earlier = season_apps[season_apps["date"] < recent_cutoff]

    def aggregate(df: pd.DataFrame) -> pd.DataFrame:
        g = df.groupby("player_id").agg(
            matches=("appearance_id", "count"),
            minutes=("minutes_played", "sum"),
            goals=("goals", "sum"),
            assists=("assists", "sum"),
        )
        g["avg_minutes"] = g["minutes"] / g["matches"]
        # Per 90 pas vanaf 90 gespeelde minuten: anders geeft 1 goal in 8
        # minuten invalbeurt een absurd hoge score die de lijst domineert.
        minutes_90 = (g["minutes"] / 90).where(g["minutes"] >= 90)
        g["ga_per90"] = (g["goals"] + g["assists"]) / minutes_90
        return g.fillna(0.0)

    recent_agg = aggregate(recent).add_prefix("recent_")
    earlier_agg = aggregate(earlier).add_prefix("earlier_")

    merged = recent_agg.join(earlier_agg, how="left")
    for col in earlier_agg.columns:
        merged[col] = merged[col].fillna(0.0)
    merged = merged[merged["recent_matches"] >= min_recent_matches]
    if merged.empty:
        return []

    merged["minutes_trend"] = merged["recent_avg_minutes"] - merged["earlier_avg_minutes"]
    merged["scoring_trend"] = merged["recent_ga_per90"] - merged["earlier_ga_per90"]
    merged["just_broke_through"] = merged["earlier_matches"] == 0
    merged["potential_score"] = (
        merged["minutes_trend"].clip(lower=0) / 90.0
        + merged["scoring_trend"].clip(lower=0) * 2.0
        + merged["just_broke_through"].astype(float) * 1.5
    )

    merged = merged.join(other_recent, how="left")
    # Sterkte van de competitie (Opta): doorbreken in 1e klasse weegt zwaarder
    # dan in 2e klasse. De trends blijven ongewogen getoond.
    comp_of = players.set_index("player_id")["current_club_domestic_competition_id"]
    merged["level_factor"] = [factor_of((strengths().get(str(comp_of.get(pid))) or {}).get("rating")) for pid in merged.index]
    merged["potential_score"] = merged["potential_score"] * merged["level_factor"]
    merged["recent_other_matches"] = merged["recent_other_matches"].fillna(0).astype(int)
    result = merged.join(players.set_index("player_id"), how="inner")
    if result.empty:  # bv. filters zonder kandidaten
        return []
    result["age"] = pd.to_numeric(result["age"], errors="coerce")
    result = result[result["age"] <= max_age]
    result = result[~result["current_club_name"].map(_is_reserve_team)]
    # Enkel de beste kandidaten: met correcte datums zijn het er >10.000.
    result = result.sort_values("potential_score", ascending=False).head(limit).reset_index()

    niveau = result["tier"].map(lambda t: TIER_LABELS_NL.get(t, t))
    suffix = niveau.fillna("").map(lambda v: f" ({v})" if v else "")
    result["competition_display"] = (result["competition_name"].fillna("") + suffix)

    result["competition_tier"] = niveau
    result["competition_id"] = result["current_club_domestic_competition_id"]
    out = result[[
        "competition_id",
        "player_id", "name", "last_name", "age", "position", "sub_position", "current_club_id", "current_club_name",
        "current_club_crest_url", "image_url", "competition_display", "competition_name", "competition_tier",
        "competition_logo_url", "competition_flag_url", "competition_country", "country", "country_of_citizenship_flag_url",
        "market_value_in_eur", "market_value_source", "market_value_date", "foot", "contract_expiration_date",
        "recent_matches", "recent_avg_minutes", "recent_goals", "recent_assists", "recent_other_matches",
        "minutes_trend", "scoring_trend", "just_broke_through", "potential_score", "level_factor",
    ]].round({"recent_avg_minutes": 1, "minutes_trend": 1, "scoring_trend": 3})
    con = get_connection()
    try:
        out = attach_loan_info(con, out.copy())
        out = attach_status(con, out)
        out = attach_playing_club(con, out)
        # Getoond in de rij: enkel het eerste elftal van de huidige club;
        # B-ploeg/jeugd verschijnt bij hover (alt_team). De selectie en trends
        # hierboven blijven op al het clubvoetbal (een doorbraak bij de
        # B-ploeg is ook potentie).
        split = team_split(con, out["player_id"].tolist(), recent_cutoff.date())
        empty = {"matches": 0, "minutes": 0, "goals": 0, "assists": 0}
        firsts = [(split.get(int(pid)) or {}).get("first") or empty for pid in out["player_id"]]
        out["first_matches"] = [f["matches"] for f in firsts]
        out["first_avg_minutes"] = [round(f["minutes"] / f["matches"], 1) if f["matches"] else 0 for f in firsts]
        out["first_goals"] = [f["goals"] for f in firsts]
        out["first_assists"] = [f["assists"] for f in firsts]
        out["first_other_matches"] = [(split.get(int(pid)) or {}).get("other_matches", 0) for pid in out["player_id"]]
        out["alt_team"] = [(split.get(int(pid)) or {}).get("alt") for pid in out["player_id"]]
    finally:
        con.close()
    out = attach_level(out, "competition_id")
    return to_records(out)
