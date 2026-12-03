"""Aflopende contracten en de grootste marktwaarde-stijgers/dalers."""
from datetime import datetime, timedelta

import pandas as pd
from fastapi import APIRouter, Depends, Query

from app.club_info import attach_loan_info, attach_playing_club, parent_club_id, recover_club_name
from app.db import allowed_competitions_sql, fill_missing_crests, get_allowed_competition_ids, get_connection, to_records
from app.player_filters import PlayerFilterParams
from app.player_status import attach_status
from app.team_split import first_team_season_sql

router = APIRouter(prefix="/api/signals", tags=["signals"])

TIER_LABELS_NL = {
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e",
    "Fifth Tier": "5e", "Sixth Tier": "6e", "Play-Offs": "Play-offs",
    "Reserve league": "Reserveliga", "Regional Championship": "Regionaal",
}

# Zelfde info als de andere lijsten (foto, vlag, logo's, detailpositie, ...).
_PLAYER_COLS = """
    p.player_id, p.name, p.last_name, p.age, p.position, p.sub_position, p.foot, p.image_url,
    p.current_club_id, p.current_club_name, p.current_club_crest_url,
    p.country_of_citizenship AS country, p.country_of_citizenship_flag_url,
    p.contract_expiration_date, p.market_value_in_eur, p.market_value_source, p.market_value_date,
    p.current_club_domestic_competition_id AS competition_id, c.name AS competition_name, c.tier, c.logo_url AS competition_logo_url,
    c.flag_url AS competition_flag_url, c.country AS competition_country
"""

# Contracteinde staat als tekst: DD/MM/YYYY, soms ISO.
_CONTRACT_DATE = (
    "coalesce(TRY_STRPTIME(trim(p.contract_expiration_date), '%d/%m/%Y'),"
    " TRY_STRPTIME(trim(p.contract_expiration_date), '%Y-%m-%d'))"
)


def _with_competition(df: pd.DataFrame) -> pd.DataFrame:
    df["competition_tier"] = df["tier"].map(lambda t: TIER_LABELS_NL.get(t, t) if isinstance(t, str) else None)
    suffix = df["competition_tier"].fillna("").map(lambda v: f" ({v})" if v else "")
    df["competition_display"] = df["competition_name"].fillna("") + suffix
    return df.drop(columns=["tier"])


def _enrich(con, df: pd.DataFrame) -> pd.DataFrame:
    df = fill_missing_crests(con, df)
    df = attach_loan_info(con, df)
    df = attach_status(con, df)
    df = attach_playing_club(con, df)
    return _with_competition(df)


@router.get("/contracts")
def expiring_contracts(
    months: int = Query(6, ge=1, le=24),
    include_loans: bool = Query(False, description="Ook spelers bij wie enkel de huur afloopt"),
    filters: PlayerFilterParams = Depends(),
):
    """Contracten die tussen vandaag en binnen `months` maanden aflopen.
    Al verstreken contracten zijn verouderde data (speler intussen verlengd of
    vertrokken) en horen hier niet bij.

    Bij een gehuurde speler is Transfermarkts "contract tot" de einddatum van
    de huur (bij 241 van de 249 huurlingen exact de huurdatum): hij keert dan
    terug naar zijn moederclub en is dus niet vrij. Die staan standaard niet
    in de lijst; met include_loans wel, als contract_type = "loan_end"."""
    today = pd.Timestamp(datetime.now().date())
    cutoff = pd.Timestamp(datetime.now() + timedelta(days=months * 30))
    allowlist_sql, allowlist_params = allowed_competitions_sql(
        "p.current_club_domestic_competition_id", get_allowed_competition_ids()
    )
    filter_sql, filter_params = filters.sql("p")
    con = get_connection()
    try:
        rows = con.execute(
            f"""
            WITH {first_team_season_sql()}
            SELECT {_PLAYER_COLS},
                   -- zelfde cijfers als Spelers zoeken: eerste elftal, dit seizoen
                   coalesce(s.season_matches, 0) AS season_matches,
                   coalesce(s.season_minutes, 0) AS season_minutes,
                   coalesce(s.season_goals, 0) AS season_goals,
                   coalesce(s.season_assists, 0) AS season_assists,
                   coalesce(s.season_other_matches, 0) AS season_other_matches
            FROM tm_players p
            LEFT JOIN tm_competitions c ON c.competition_id = p.current_club_domestic_competition_id
            LEFT JOIN season_stats s ON s.player_id = p.player_id
            WHERE {_CONTRACT_DATE} >= ? AND {_CONTRACT_DATE} <= ?
              AND {allowlist_sql} AND {filter_sql}
            ORDER BY {_CONTRACT_DATE}, p.market_value_in_eur DESC NULLS LAST
            """,
            [today, cutoff] + allowlist_params + filter_params,
        ).fetchdf()
        if rows.empty:
            return []
        rows = _enrich(con, rows)
    finally:
        con.close()
    # Einde huur = (a) speler staat als uitgeleend, of (b) er staat een
    # geplande terugkeer ("End of loan") rond de contractdatum. (b) vangt de
    # gevallen waarin Transfermarkt de moederclub als huidige club toont
    # terwijl hij nog elders op huur speelt (bv. Ibrahima Seck: club Raków,
    # op huur bij Suduva tot 30/11/2026 = zijn "contract tot").
    con = get_connection()
    try:
        planned = {
            pid: (
                to_name, from_name,
                parent_club_id(con, None, to_name, to_crest), parent_club_id(con, None, from_name, from_crest),
            )
            for pid, to_name, from_name, to_crest, from_crest in con.execute(
                f"""
                SELECT t.player_id, arg_min(t.to_club_name, t.transfer_date), arg_min(t.from_club_name, t.transfer_date),
                       arg_min(t.to_club_crest_url, t.transfer_date), arg_min(t.from_club_crest_url, t.transfer_date)
                FROM tm_transfers t JOIN tm_players p ON p.player_id = t.player_id
                WHERE t.player_id IN (SELECT unnest(?::BIGINT[]))
                  AND t.transfer_date > current_date AND t.transfer_fee ILIKE '%end of loan%'
                  AND abs(date_diff('day', t.transfer_date, {_CONTRACT_DATE}::DATE)) <= 7
                GROUP BY t.player_id
                """,
                [rows["player_id"].astype(int).tolist()],
            ).fetchall()
        }
    finally:
        con.close()
    rows["contract_type"] = [
        "loan_end" if bool(loan) or pid in planned else "contract"
        for loan, pid in zip(rows["on_loan"], rows["player_id"])
    ]
    # Moederclub en huurclub voor het label "Einde huur -> ..." als die er nog niet staan.
    rows["loan_club_name"] = None
    rows["loan_club_id"] = None
    for i, pid in enumerate(rows["player_id"]):
        if pid in planned:
            to_name, from_name, to_id, from_id = planned[pid]
            idx = rows.index[i]
            if not rows.at[idx, "parent_club_name"]:
                rows.at[idx, "parent_club_name"] = recover_club_name(to_name)
                rows.at[idx, "parent_club_id"] = to_id
            rows.at[idx, "loan_club_name"] = recover_club_name(from_name)
            rows.at[idx, "loan_club_id"] = from_id
    if not include_loans:
        rows = rows[rows["contract_type"] == "contract"]
    return to_records(rows)


@router.get("/value-changes")
def value_changes(
    months_back: int = Query(6, ge=1, le=24),
    direction: str = Query("up", pattern="^(up|down)$"),
    sort: str = Query("abs", pattern="^(abs|pct)$"),
    min_value: float = Query(0, ge=0, description="Minimale marktwaarde toen (euro)"),
    limit: int = Query(25, le=100),
    filters: PlayerFilterParams = Depends(),
):
    """Grootste stijgers/dalers: standaard op absolute verandering in euro.
    Op percentage enkel zinvol met een minimale beginwaarde (€50k -> €1m is
    +1900% maar zegt weinig)."""
    cutoff = pd.Timestamp(datetime.now() - timedelta(days=months_back * 30))
    allowlist_sql, allowlist_params = allowed_competitions_sql(
        "p.current_club_domestic_competition_id", get_allowed_competition_ids()
    )
    filter_sql, filter_params = filters.sql("p")
    con = get_connection()
    try:
        valuations = con.execute("SELECT player_id, date, market_value_in_eur FROM tm_player_valuations").fetchdf()
        players = con.execute(
            f"""
            SELECT {_PLAYER_COLS}
            FROM tm_players p
            LEFT JOIN tm_competitions c ON c.competition_id = p.current_club_domestic_competition_id
            WHERE {allowlist_sql} AND {filter_sql}
            """,
            allowlist_params + filter_params,
        ).fetchdf()

        valuations["date"] = pd.to_datetime(valuations["date"])
        ordered = valuations.sort_values("date")
        latest = ordered.groupby("player_id").tail(1).set_index("player_id")
        # Enkel spelers met een waardering ná het vergelijkingspunt: anders
        # is "nu" gewoon dezelfde oude waarde.
        latest = latest[latest["date"] > cutoff]
        baseline = ordered[ordered["date"] <= cutoff].groupby("player_id").tail(1).set_index("player_id")

        joined = latest[["market_value_in_eur", "date"]].join(
            baseline[["market_value_in_eur", "date"]], how="inner", lsuffix="_nu", rsuffix="_toen"
        )
        joined = joined[(joined["market_value_in_eur_toen"] > 0) & (joined["market_value_in_eur_toen"] >= min_value)]
        joined["verandering_abs"] = joined["market_value_in_eur_nu"] - joined["market_value_in_eur_toen"]
        joined["verandering_pct"] = (joined["verandering_abs"] / joined["market_value_in_eur_toen"] * 100).round(1)
        joined = joined[joined["verandering_abs"] > 0] if direction == "up" else joined[joined["verandering_abs"] < 0]
        # inner: tm_player_valuations bevat ook spelers buiten de gevolgde competities.
        joined = joined.join(players.set_index("player_id"), how="inner")

        key = "verandering_abs" if sort == "abs" else "verandering_pct"
        top = joined.sort_values(key, ascending=(direction == "down")).head(limit).reset_index()
        top["date_toen"] = top["date_toen"].dt.strftime("%Y-%m-%d")
        top["date_nu"] = top["date_nu"].dt.strftime("%Y-%m-%d")
        top = top.rename(columns={"market_value_in_eur": "market_value_in_eur_profiel"}, errors="ignore")
        if top.empty:
            return []
        top = _enrich(con, top)
    finally:
        con.close()
    return to_records(top)
