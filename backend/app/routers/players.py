import re
import unicodedata

from fastapi import APIRouter, HTTPException, Query

from app.strength import attach_level, level, values_sql
from app.club_info import (
    attach_loan_info,
    attach_playing_club,
    clean_fee,
    club_country,
    club_id_from_crest,
    crest_for,
    valuation_crest_for,
    recover_club_name,
    transfer_type,
)
from app.seasons import player_season_start
from app.fotmob_history import player_history
from app.links import fotmob_id_of
from app.fotmob_only import is_fotmob_only
from app.match_log import build_match_log
from app.fotmob_debut import fotmob_debut
from app.team_split import first_team_season_sql, team_breakdown
from app.positions import player_positions
from app.player_status import attach_status, player_status
from app.db import (
    CONTINENT_SQL,
    CONTINENTS,
    allowed_competitions_sql,
    fill_missing_crests,
    get_allowed_competition_ids,
    get_connection,
    order_by_sql,
    to_record,
    to_records,
)

router = APIRouter(prefix="/api/players", tags=["players"])


def _club_at_injury(transfers: list[dict], injury_date) -> dict:
    """Club waar de speler zat op de startdatum van een blessure: de "naar"-
    club van de laatste transfer op of vóór die datum (vóór de eerste
    transfer: diens "van"-club). Bij een huurdeal ook de moederclub."""
    if not transfers or injury_date is None:
        return {}
    previous = [t for t in transfers if t["transfer_date"] is not None and t["transfer_date"] <= injury_date]
    if not previous:
        first = transfers[-1]
        return {"club_name": first["from_club_name"], "club_crest_url": first["from_club_crest_url"], "on_loan": False}
    t = previous[0]
    on_loan = t["transfer_type"] == "loan"
    return {
        "club_name": t["to_club_name"],
        "club_crest_url": t["to_club_crest_url"],
        "on_loan": on_loan,
        "parent_club_name": t["from_club_name"] if on_loan else None,
        "parent_club_crest_url": t["from_club_crest_url"] if on_loan else None,
    }


_CLUB_NAME_STOPWORDS = {
    "fc", "cf", "sc", "ac", "afc", "cd", "ud", "sv", "sk", "bk", "if", "hk", "ec", "ca", "cp",
    "real", "club", "united", "city", "town", "athletic", "atletico", "deportivo", "sporting",
    "olympique", "dynamo", "dinamo", "inter", "international", "national", "nacional",
    "de", "do", "la", "le",
}
# Pure afkortingen/bijnamen die token-matching niet oplost omdat er geen
# enkel gedeeld woord met de volledige naam is (initialen, geen woorden).
# Klein en bewust beperkt tot gevallen die effectief zijn tegengekomen.
_CLUB_ACRONYMS = {
    "psg": "Paris Saint-Germain",
    "om": "Olympique Marseille",
    "fcb": "FC Bayern Munich",
    "barca": "FC Barcelona",
    "man utd": "Manchester United",
    "man united": "Manchester United",
    "man city": "Manchester City",
    "atleti": "Atletico Madrid",
}


def _name_tokens(name: str) -> set:
    """Woorden van >=4 tekens die geen generiek clubwoord zijn (FC, United,
    Real, ...) - tenzij dat ALLE woorden van de naam wegfiltert (bv.
    "Sporting CP": "sporting" is een stopwoord, "cp" is te kort). In dat
    geval is er niets specifieks om op te matchen, dus valt deze naam terug
    op haar ongefilterde woorden i.p.v. volledig onvindbaar te worden - een
    club als "Pisa Sporting Club" filtert wél naar iets specifieks ("pisa")
    en lekt dus nooit "sporting" naar deze fallback."""
    # Accenten eerst wegnormaliseren (NFKD + enkel ascii behouden, zelfde
    # patroon als backend/app/routers/fotmob.py's _normalize()) - anders
    # matcht transfers.csv's "Fenerbahçe" nooit tm_clubs' "Fenerbahce", en
    # idem voor elke andere naam met een accent in 1 van beide bronnen.
    ascii_name = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode("ascii")
    words = re.findall(r"\w+", ascii_name.lower())
    filtered = {w for w in words if len(w) >= 4 and w not in _CLUB_NAME_STOPWORDS}
    return filtered if filtered else {w for w in words if len(w) >= 2}


def _club_country_by_name(con):
    """clubnaam -> (land, vlag_url), voor transfers.csv's from/to_club_name.
    Die zijn vaak een afkorting van de volledige clubnaam uit tm_clubs
    ("PSG" i.p.v. "Paris Saint-Germain", "Monaco" i.p.v. "AS Monaco") -
    dus eerst een exacte match proberen (hoofdletterongevoelig), anders op
    gedeelde naam-tokens (zelfde aanpak als de FotMob-teammatching), en
    enkel gebruiken als dat ondubbelzinnig naar 1 land wijst."""
    rows = con.execute(
        """
        SELECT cl.name, c.country, c.flag_url
        FROM tm_clubs cl
        JOIN tm_competitions c ON c.competition_id = cl.domestic_competition_id
        WHERE cl.name IS NOT NULL
        """
    ).fetchall()
    exact = {name.lower(): (country, flag) for name, country, flag in rows}
    tokenized = [(_name_tokens(name), country, flag) for name, country, flag in rows]

    cache: dict[str, tuple] = {}

    def resolve(raw_name):
        if not isinstance(raw_name, str) or not raw_name:
            return None, None
        if raw_name in cache:
            return cache[raw_name]
        lowered = raw_name.strip().lower()
        if lowered in exact:
            result = exact[lowered]
        elif lowered in _CLUB_ACRONYMS and _CLUB_ACRONYMS[lowered].lower() in exact:
            result = exact[_CLUB_ACRONYMS[lowered].lower()]
        else:
            target = _name_tokens(raw_name)
            matches = {(c, f) for tokens, c, f in tokenized if target and tokens & target}
            result = matches.pop() if len(matches) == 1 else (None, None)
        cache[raw_name] = result
        return result

    def country_of(raw_name):
        return resolve(raw_name)[0]

    def flag_of(raw_name):
        return resolve(raw_name)[1]

    return country_of, flag_of

LIST_COLUMNS = """
    player_id, name, last_name, position, sub_position, current_club_id, current_club_name,
    current_club_crest_url, current_club_domestic_competition_id,
    market_value_in_eur, market_value_source, market_value_date, date_of_birth, age, foot, height_in_cm,
    contract_expiration_date,
    country_of_citizenship, country_of_citizenship_flag_url, image_url
"""




# query-param sorteerveld -> echte SQL-kolom (whitelist - nooit de
# query-string rechtstreeks in een ORDER BY zetten).
_SORT_COLUMNS = {
    "name": "name",
    "market_value": "market_value_in_eur",
    "age": "TRY_CAST(age AS INTEGER)",
    "nationality": "country_of_citizenship",
    "club": "current_club_name",
    # keeper -> verdediger -> middenvelder -> aanvaller i.p.v. alfabetisch
    "position": "CASE position WHEN 'Goalkeeper' THEN 1 WHEN 'Defender' THEN 2 "
    "WHEN 'Midfield' THEN 3 WHEN 'Attack' THEN 4 END",
    "foot": "nullif(foot, '')",
    # contracteinde staat als tekst (DD/MM/YYYY, soms '-'); al verstreken
    # datums zijn verouderde data en gaan samen met de lege onderaan.
    "contract": "(SELECT CASE WHEN d >= current_date THEN d END FROM (SELECT coalesce("
    "try_strptime(contract_expiration_date, '%d/%m/%Y'), "
    "try_strptime(contract_expiration_date, '%Y-%m-%d')) AS d))",
    # seizoensstatistieken (zie first_team_season_sql)
    "matches": "season_matches",
    "minutes": "season_minutes",
    "goals": "season_goals",
    "assists": "season_assists",
    # competitiesterkte (Opta, zie app/strength.py) en goals+assists gewogen naar die sterkte
    "level": "level_rating",
    "weighted_ga": "(coalesce(season_goals, 0) + coalesce(season_assists, 0)) * exp((coalesce(level_rating, 60) - 85) / 25)",
}

# Dit seizoen (per competitie een eigen begin, zie app/seasons.py): wedstrijden met speeltijd, minuten, goals en assists.
# Enkel het eerste elftal van de huidige club telt (clubvoetbal, sinds hij er
# is); B-ploeg, jeugd en interlands zitten in season_other_matches ("+n") en
# de B-ploeg/jeugdcijfers verschijnen bij hover (zie app/team_split.py).


_FLAG_ID_RE = re.compile(r"/flagge/[a-zA-Z]+/(\d+)\.png")


# Debuutclubs staan soms met Nederlandse plaatsnamen ("Standard Luik",
# "Rode Ster Belgrado"), de transfers in het Engels.
_DUTCH_CITY = {
    "luik": "liege", "praag": "prague", "belgrado": "belgrade", "warschau": "warsaw",
    "munchen": "munich", "jerevan": "yerevan", "wenen": "vienna", "kopenhagen": "copenhagen",
    "boekarest": "bucharest", "moskou": "moscow", "lissabon": "lisbon", "petingen": "petange",
    "luxemburg": "luxembourg", "kiev": "kyiv", "sint": "st",
}
_CLUB_WORDS = {"fc", "sc", "sk", "fk", "ac", "afc", "cf", "cd", "sl", "kv", "krc", "rsc", "club", "ks", "mks",
               "as", "us", "ss", "if", "bk", "nk", "hnk", "cs", "sv", "vfl", "vfb", "tsg", "rc", "ca", "rcd"}


def _club_key(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()
    words = [_DUTCH_CITY.get(w, w) for w in re.findall(r"[a-z0-9]+", ascii_name)]
    kept = [w for w in words if w not in _CLUB_WORDS]
    return " ".join(kept or words)


def _club_similarity(a: str, b: str) -> float:
    from difflib import SequenceMatcher

    ka, kb = _club_key(a), _club_key(b)
    if not ka or not kb:
        return 0.0
    ta, tb = set(ka.split()), set(kb.split())
    overlap = len(ta & tb) / min(len(ta), len(tb))
    return max(SequenceMatcher(None, ka, kb).ratio(), overlap)


def _country_flag_for_club(con, club_id: int):
    return con.execute(
        """
        SELECT coalesce(
            (SELECT country_flag_url FROM tm_clubs WHERE club_id = ? LIMIT 1),
            (SELECT mode(to_country_flag_url) FROM tm_transfers
             WHERE to_club_id = ? OR regexp_matches(to_club_crest_url, ?))
        )
        """,
        [club_id, club_id, rf"/wappen/[a-z]+/{club_id}(_\d+)?\.png"],
    ).fetchone()[0]


def _debut_club(con, player_id: int, club: str, debut_date) -> str | None:
    """Logo van de debuutclub, gezocht in de eigen transferhistoriek van de
    speler: de club waarvan de naam het best overeenkomt, of anders de club
    waar hij op de debuutdatum speelde."""
    rows = con.execute(
        """
        SELECT transfer_date, from_club_name, from_club_crest_url, to_club_name, to_club_crest_url
        FROM tm_transfers WHERE player_id = ? ORDER BY transfer_date
        """,
        [player_id],
    ).fetchall()
    clubs = {}
    for _, from_name, from_crest, to_name, to_crest in rows:
        for name, crest in ((recover_club_name(from_name), from_crest), (recover_club_name(to_name), to_crest)):
            if isinstance(name, str) and isinstance(crest, str) and crest:
                clubs.setdefault(name, crest)
    best = max(clubs.items(), key=lambda kv: _club_similarity(club, kv[0]), default=None)
    if best and _club_similarity(club, best[0]) >= 0.6:
        return best[1]
    if debut_date is not None:
        debut = str(debut_date)[:10]
        before = [r for r in rows if r[0] is not None and str(r[0])[:10] <= debut and isinstance(r[4], str)]
        if before:
            return before[-1][4]
    return None


# Hoogste klasse van landen die niet in tm_competitions zitten (vlag-id ->
# (land, logo)). Tsjechië = TS1 (nu "Chance Liga", vroeger "Fortuna Liga").
_EXTRA_FIRST_TIER = {
    "172": ("Czech Republic", "https://tmssl.akamaized.net/images/logo/header/ts1.png"),
}


def _debut_competition(con, competition, flag_id: str | None):
    """De debuutcompetitie: eerst op exacte naam (in het land van de club als
    de naam in meerdere landen bestaat), anders de hoogste klasse van dat land
    - sponsornamen wisselen ("Fortuna Liga", "Sports Direct Premiership")."""
    from difflib import SequenceMatcher

    name = competition.strip() if isinstance(competition, str) else ""
    same_flag = lambda c: flag_id is not None and str(c[4]).split(".")[0] == flag_id  # noqa: E731
    if name:
        exact = con.execute(
            "SELECT name, country, logo_url, flag_url, flag_id, competition_id FROM tm_competitions WHERE name = ?", [name]
        ).fetchall()
        match = next((c for c in exact if same_flag(c)), None)
        if match or (len(exact) == 1 and flag_id is None):
            return match or exact[0]
    if flag_id is None:
        return None
    firsts = [
        c
        for c in con.execute(
            """
            SELECT name, country, logo_url, flag_url, flag_id, competition_id FROM tm_competitions
            WHERE tier = 'First Tier' AND CAST(flag_id AS VARCHAR) IN (?, ? || '.0')
            """,
            [flag_id, flag_id],
        ).fetchall()
        if "(" not in c[0]  # historische competities ("Oberliga Süd (- 62/63)")
    ]
    if not firsts:
        extra = _EXTRA_FIRST_TIER.get(flag_id)
        return (name or extra[0], extra[0], extra[1], f"https://tmssl.akamaized.net/images/flagge/headerRund/{flag_id}.png", flag_id, None) if extra else None
    return max(
        firsts,
        key=lambda c: (SequenceMatcher(None, name.lower(), c[0].lower()).ratio(), c[2] is not None, -len(c[0])),
    )


def _has_value(v) -> bool:
    try:
        import pandas as pd

        return not pd.isna(v) and str(v).strip() != ""
    except (TypeError, ValueError):
        return v is not None


def _debut_info(con, player_id: int, club, competition, debut_date) -> dict | None:
    """Logo's bij het debuut in de hoogste klasse: clublogo, competitielogo
    en landvlag. Competitienamen zijn niet uniek ("Bundesliga" = Duitsland én
    Oostenrijk), dus eerst de club en haar land bepalen en daarmee de juiste
    competitie kiezen. Kent Transfermarkt de competitie niet, dan blijft
    minstens de vlag van het land van de club."""
    if not isinstance(club, str) or not club.strip():
        return None
    club = club.strip()
    # Volledige Engelse naam ("SL Benfica") -> logo via clubtabel of
    # marktwaardehistoriek; anders via de eigen transfers van de speler.
    club_crest = valuation_crest_for(con, club) or _debut_club(con, player_id, club, debut_date)
    country_flag = None
    club_id = club_id_from_crest(club_crest)
    if club_id is not None:
        country_flag = _country_flag_for_club(con, club_id)
    if not country_flag:
        row = con.execute(
            "SELECT mode(to_club_crest_url), mode(to_country_flag_url) FROM tm_transfers WHERE to_club_name = ?",
            [club],
        ).fetchone()
        club_crest = club_crest or row[0]
        country_flag = row[1]
    flag_match = _FLAG_ID_RE.search(country_flag or "")

    comp = _debut_competition(con, competition, flag_match.group(1) if flag_match else None)
    country = comp[1] if comp else None
    if country is None and flag_match:
        country = con.execute(
            "SELECT any_value(country) FROM tm_competitions WHERE CAST(flag_id AS VARCHAR) IN (?, ? || '.0')",
            [flag_match.group(1), flag_match.group(1)],
        ).fetchone()[0]

    return {
        "club_crest_url": club_crest,
        "competition_id": comp[5] if comp else None,
        "competition_logo_url": comp[2] if comp else None,
        "competition_flag_url": (comp[3] if comp else None) or country_flag,
        "competition_country": country,
    }


@router.get("/meta/nationalities")
def list_nationalities():
    allowlist_sql, allowlist_params = allowed_competitions_sql(
        "current_club_domestic_competition_id", get_allowed_competition_ids()
    )
    con = get_connection()
    try:
        rows = con.execute(
            f"""
            SELECT country_of_citizenship, count(*) AS n,
                   max(country_of_citizenship_flag_url) AS flag_url
            FROM tm_players
            WHERE country_of_citizenship IS NOT NULL AND country_of_citizenship != ''
              AND {allowlist_sql}
            GROUP BY country_of_citizenship ORDER BY country_of_citizenship
            """,
            allowlist_params,
        ).fetchall()
        return [{"name": r[0], "count": r[1], "flag_url": r[2]} for r in rows]
    finally:
        con.close()


@router.get("/meta/feet")
def list_feet():
    allowlist_sql, allowlist_params = allowed_competitions_sql(
        "current_club_domestic_competition_id", get_allowed_competition_ids()
    )
    con = get_connection()
    try:
        rows = con.execute(
            f"""
            SELECT DISTINCT foot FROM tm_players
            WHERE foot IS NOT NULL AND foot != '' AND {allowlist_sql}
            ORDER BY foot
            """,
            allowlist_params,
        ).fetchall()
        return [r[0] for r in rows]
    finally:
        con.close()


@router.get("")
def search_players(
    q: str | None = Query(None, description="Zoekterm op spelersnaam"),
    club_id: int | None = None,
    competition_id: str | None = None,
    exclude_competition_id: str | None = None,
    continent: str | None = Query(None, description='Werelddeel van de competitie, bv. "EUR,SAM" (EUR SAM NAM AFR ASI OCE)'),
    position: str | None = None,
    nationality: str | None = None,
    foot: str | None = None,
    min_age: int | None = None,
    max_age: int | None = None,
    min_value: float | None = None,
    max_value: float | None = None,
    sort: str = Query("market_value", max_length=200, description='Eén of meer velden, bv. "market_value:desc,age:asc"'),
    order: str = Query("desc", pattern="^(asc|desc)$"),
    limit: int = Query(50, le=200),
    offset: int = 0,
):
    con = get_connection()
    try:
        allowlist_sql, allowlist_params = allowed_competitions_sql(
            "current_club_domestic_competition_id", get_allowed_competition_ids()
        )
        where, params = [allowlist_sql], list(allowlist_params)
        if q:
            where.append("name ILIKE ?")
            params.append(f"%{q}%")
        if club_id is not None:
            where.append("current_club_id = ?")
            params.append(club_id)
        # Meerkeuzefilters: komma-gescheiden lijsten ("GB1,ES1").
        for column, raw, negate in (
            ("current_club_domestic_competition_id", competition_id, False),
            ("current_club_domestic_competition_id", exclude_competition_id, True),
            ("position", position, False),
            ("country_of_citizenship", nationality, False),
            ("foot", foot, False),
        ):
            values = [v.strip() for v in (raw or "").split(",") if v.strip()]
            if not values:
                continue
            marks = ", ".join("?" for _ in values)
            if negate:
                where.append(f"({column} IS NULL OR {column} NOT IN ({marks}))")
            else:
                where.append(f"{column} IN ({marks})")
            params.extend(values)
        continents = [v.strip().upper() for v in (continent or "").split(",") if v.strip().upper() in CONTINENTS]
        if continents:
            where.append(
                "current_club_domestic_competition_id IN (SELECT c.competition_id FROM tm_competitions c "
                f"WHERE {CONTINENT_SQL} IN ({', '.join('?' for _ in continents)}))"
            )
            params.extend(continents)
        if min_age is not None:
            where.append("TRY_CAST(age AS INTEGER) >= ?")
            params.append(min_age)
        if max_age is not None:
            where.append("TRY_CAST(age AS INTEGER) <= ?")
            params.append(max_age)
        if min_value is not None:
            where.append("market_value_in_eur >= ?")
            params.append(min_value)
        if max_value is not None:
            where.append("market_value_in_eur <= ?")
            params.append(max_value)
        where_sql = f"WHERE {' AND '.join(where)}" if where else ""
        # player_id als laatste sleutel: bij gelijke waarden (veel spelers op
        # €200k) anders geen vaste volgorde -> dubbels/gaten tussen pagina's.
        order_sql = f"{order_by_sql(sort, order, _SORT_COLUMNS)}, player_id"

        total = con.execute(f"SELECT count(*) FROM tm_players {where_sql}", params).fetchone()[0]
        strength_sql, strength_params = values_sql()
        rows = con.execute(
            f"""
            WITH {first_team_season_sql()},
            strength AS ({strength_sql})
            SELECT {LIST_COLUMNS},
                   coalesce(season_matches, 0) AS season_matches,
                   coalesce(season_minutes, 0) AS season_minutes,
                   coalesce(season_goals, 0) AS season_goals,
                   coalesce(season_assists, 0) AS season_assists,
                   coalesce(season_other_matches, 0) AS season_other_matches
            FROM tm_players LEFT JOIN season_stats USING (player_id)
            LEFT JOIN strength st ON st.competition_id = tm_players.current_club_domestic_competition_id
            {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            strength_params + params + [limit, offset],
        ).fetchdf()
        rows = attach_level(rows)
        rows = fill_missing_crests(con, rows)
        rows = attach_loan_info(con, rows)
        rows = attach_status(con, rows)
        rows = attach_playing_club(con, rows)
        # Uitsplitsing per ploeg/competitie: apart via /{player_id}/teams (uitklaprij).
        return {"total": total, "items": to_records(rows)}
    finally:
        con.close()


@router.get("/{player_id}/teams")
def get_player_teams(player_id: int, days: int | None = Query(None, ge=1, le=400)):
    """Wedstrijden per ploeg en competitie (uitklaprij in de lijsten): dit
    seizoen, of de laatste `days` dagen (Potentie)."""
    con = get_connection()
    try:
        if days is not None:
            since = con.execute(
                "SELECT max(date) - ?::INTEGER FROM tm_appearances", [days]
            ).fetchone()[0]
        else:
            since = player_season_start(con, player_id)
            if since is None:
                raise HTTPException(status_code=404, detail="Speler niet gevonden")
        return {"since": str(since)[:10], "teams": team_breakdown(con, player_id, since)}
    finally:
        con.close()


@router.get("/{player_id}")
def get_player(player_id: int):
    con = get_connection()
    try:
        row = con.execute(
            "SELECT * FROM tm_players WHERE player_id = ?", [player_id]
        ).fetchdf()
        if row.empty:
            raise HTTPException(status_code=404, detail="Speler niet gevonden")
        row = fill_missing_crests(con, row)
        row = attach_loan_info(con, row)
        row = attach_playing_club(con, row)

        transfers = con.execute(
            """
            SELECT transfer_date, transfer_season, from_club_name, to_club_name,
                   from_club_crest_url, to_club_crest_url, transfer_fee,
                   market_value_at_transfer
            FROM tm_transfers WHERE player_id = ?
            ORDER BY transfer_date DESC
            """,
            [player_id],
        ).fetchdf()
        if not transfers.empty:
            transfers["from_club_name"] = transfers["from_club_name"].map(recover_club_name)
            transfers["to_club_name"] = transfers["to_club_name"].map(recover_club_name)
            transfers["transfer_type"] = transfers["transfer_fee"].map(transfer_type)
            transfers["transfer_fee"] = transfers["transfer_fee"].map(clean_fee)
            for side in ("from", "to"):
                transfers[f"{side}_club_crest_url"] = [
                    crest_for(con, name, crest)
                    for name, crest in zip(transfers[f"{side}_club_name"], transfers[f"{side}_club_crest_url"])
                ]
                transfers[f"{side}_club_id"] = transfers[f"{side}_club_crest_url"].map(club_id_from_crest)
            # PATCH: dezelfde transfer staat soms dubbel (1x met de kapotte
            # dict-naam, 1x met de propere naam uit een latere herscrape) -
            # na het herstellen hierboven zijn beide identiek, dus dedupen.
            transfers = transfers.drop_duplicates(
                subset=["transfer_date", "from_club_name", "to_club_name", "transfer_fee"]
            )
            # Land per club via de club_id uit het logo (elke transfer kent de
            # landvlag van haar club); enkel zonder club_id terugvallen op de
            # (onvolledige) naammatching met tm_clubs.
            country_by_name, flag_by_name = _club_country_by_name(con)
            for side in ("from", "to"):
                found = [
                    club_country(con, cid) if cid is not None else (None, None)
                    for cid in transfers[f"{side}_club_id"]
                ]
                names = transfers[f"{side}_club_name"]
                transfers[f"{side}_club_country"] = [
                    c or country_by_name(n) for (c, _), n in zip(found, names)
                ]
                transfers[f"{side}_club_country_flag_url"] = [
                    f if c else flag_by_name(n) for (c, f), n in zip(found, names)
                ]

        valuations = con.execute(
            """
            SELECT v.date, v.market_value_in_eur, v.club_name, cl.crest_url AS club_crest_url
            FROM tm_player_valuations v
            LEFT JOIN tm_clubs cl ON cl.name = v.club_name
            WHERE v.player_id = ? ORDER BY v.date
            """,
            [player_id],
        ).fetchdf()
        if not valuations.empty:
            valuations["club_crest_url"] = [
                valuation_crest_for(con, name, crest)
                for name, crest in zip(valuations["club_name"], valuations["club_crest_url"])
            ]

        injuries = con.execute(
            """
            SELECT season, injury, from_date, until_date, days, games_missed
            FROM tm_injuries WHERE player_id = ? ORDER BY from_date DESC
            """,
            [player_id],
        ).fetchdf()
        if not injuries.empty:
            transfer_rows = to_records(transfers) if not transfers.empty else []
            for t in transfer_rows:
                t["transfer_date"] = str(t["transfer_date"])[:10] if t["transfer_date"] else None
            clubs = [
                _club_at_injury(transfer_rows, str(d)[:10] if d is not None else None)
                for d in injuries["from_date"]
            ]
            for key in ("club_name", "club_crest_url", "on_loan", "parent_club_name", "parent_club_crest_url"):
                injuries[key] = [c.get(key) for c in clubs]

        appearances = con.execute(
            """
            SELECT appearance_id, date, competition_id, goals, assists,
                   minutes_played, yellow_cards, red_cards
            FROM tm_appearances WHERE player_id = ? ORDER BY date
            """,
            [player_id],
        ).fetchdf()

        since = player_season_start(con, player_id)
        match_log = build_match_log(con, player_id, since)
        match_log["season_start"] = str(since)
        # Geen transfers van Transfermarkt: de loopbaan van de FotMob-pagina (als die opgehaald is).
        fotmob_history = None
        if transfers.empty:
            fotmob_history = player_history(con, match_log["fotmob_id"]) or player_history(con, fotmob_id_of(con, player_id))
        return {
            "fotmob_history": fotmob_history,
            # Profiel enkel uit FotMob (competitie zonder Transfermarkt-data).
            "fotmob_only": is_fotmob_only(player_id),
            "player": to_record(row),
            # sterkte van zijn competitie (Opta Power Rankings)
            "level": level(row["current_club_domestic_competition_id"].iloc[0]),
            "transfers": to_records(transfers),
            "valuations": to_records(valuations),
            "injuries": to_records(injuries),
            "appearances": to_records(appearances),
            "match_log": match_log,
            "availability": player_status(con, player_id, match_log["fotmob_id"]),
            "positions": player_positions(con, row["sub_position"].iloc[0], match_log["fotmob_id"], since),
            "debut": _debut_info(
                con,
                player_id,
                row["debut_highest_division_club"].iloc[0],
                row["debut_highest_division_competition"].iloc[0],
                row["debut_highest_division_date"].iloc[0],
            ),
            # geen debuut bij Transfermarkt: eerste seizoen in een hoogste klasse volgens FotMob
            "debut_fotmob": None
            if _has_value(row["debut_highest_division_date"].iloc[0])
            else fotmob_debut(con, match_log["fotmob_id"]),
        }
    finally:
        con.close()
