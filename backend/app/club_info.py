"""
Clubnamen, clublogo's en uitleenstatus uit tm_transfers - gedeeld door alle
routers die spelers of transfers tonen.
"""
import ast
import re

from app.db import DB_PATH


# PATCH: ~54% van transfers.csv's from/to_club_name-kolommen bevat een
# gestringifyde Python-dict i.p.v. de uitgepakte naam (een historische bug
# verder terug in de pijplijn, van vóór de club_name()-fix in
# scripts/merge_csv.py - niet elke oude rij is ooit herscraped). De dict
# zelf bevat wel nog de echte naam (sleutel "clubName"), dus die herstellen
# we hier i.p.v. gewoon weg te laten.
def recover_club_name(value):
    if isinstance(value, str) and value.startswith("{'"):
        try:
            return ast.literal_eval(value).get("clubName", "") or value
        except (ValueError, SyntaxError):
            return value
    return value


_HTML_TAG = re.compile(r"<[^>]+>")


def clean_fee(value):
    """PATCH: sommige fee-waarden bevatten rauwe HTML uit de brontekst
    (bv. "Loan fee:<br /><i class=...>450K</i>") i.p.v. enkel platte tekst,
    en "M"/"K"-eenheden staan soms in hoofdletters, soms niet (bv. "€76.00M"
    vs "€76.00m" voor dezelfde transfer) - allebei genormaliseerd zodat
    identieke transfers ook als identiek gededupliceerd worden."""
    if not isinstance(value, str):
        return value
    cleaned = _HTML_TAG.sub("", value).strip() if "<" in value else value
    return re.sub(r"(\d)([mk])\b", lambda m: m.group(1) + m.group(2).upper(), cleaned)


def transfer_type(fee) -> str:
    """'loan' (huurdeal), 'loan_end' (terugkeer na huur) of 'transfer'."""
    fee_l = (clean_fee(fee) or "").lower() if isinstance(fee, str) else ""
    if "end of loan" in fee_l:
        return "loan_end"
    if "loan" in fee_l:
        return "loan"
    return "transfer"


# Clubnaam -> logo, opgebouwd uit tm_transfers zelf: elke rij met een logo
# (kolom, of de clubEmblem-1x-sleutel in de kapotte dict-namen) leert de
# koppeling voor die naam, zodat ook de ~2/3 rijen zonder eigen logo er een
# krijgen. Transfers gebruiken korte namen ("Gent", "Benfica") die op
# tm_clubs' volledige namen niet eenduidig matchen - deze bron wel.
_CREST_MAP_SQL = r"""
WITH raw AS (
    SELECT from_club_name AS n, from_club_crest_url AS c FROM tm_transfers
    UNION ALL
    SELECT to_club_name, to_club_crest_url FROM tm_transfers
), parsed AS (
    SELECT
        CASE WHEN n LIKE '{''%'
             THEN regexp_extract(n, '''clubName'': [''"]([^''"]*)[''"]', 1)
             ELSE n END AS name,
        coalesce(
            nullif(c, ''),
            CASE WHEN n LIKE '{''%'
                 THEN nullif(regexp_extract(n, '''clubEmblem-1x'': ''([^'']*)''', 1), '') END
        ) AS crest
    FROM raw
)
SELECT name, replace(mode(crest), '.net//images', '.net/images')
FROM parsed WHERE crest IS NOT NULL AND name <> ''
GROUP BY name
"""

_crest_cache: dict = {"mtime": None, "map": {}}


def club_crest_map(con) -> dict:
    """Herberekend wanneer data/fotmob.duckdb opnieuw opgebouwd is."""
    mtime = DB_PATH.stat().st_mtime
    if _crest_cache["mtime"] != mtime:
        _crest_cache["map"] = dict(con.execute(_CREST_MAP_SQL).fetchall())
        _crest_cache["mtime"] = mtime
    return _crest_cache["map"]


# club_id -> landvlag. Elke transfer kent de vlag van de club waar hij naartoe
# gaat (to_country_flag_url) en de kapotte dict-namen bevatten "countryFlag";
# de club_id zit in de logo-URL (.../wappen/tiny/157.png). Zo krijgt elke club
# een land zonder te moeten gokken op (verkorte) clubnamen.
_CLUB_FLAG_SQL = r"""
WITH raw AS (
    SELECT to_club_name AS n, to_club_crest_url AS c, to_country_flag_url AS f FROM tm_transfers
    UNION ALL
    SELECT from_club_name, from_club_crest_url, NULL FROM tm_transfers
), parsed AS (
    SELECT
        coalesce(nullif(c, ''), CASE WHEN n LIKE '{''%'
            THEN nullif(regexp_extract(n, '''clubEmblem-1x'': ''([^'']*)''', 1), '') END) AS crest,
        coalesce(nullif(f, ''), CASE WHEN n LIKE '{''%'
            THEN nullif(regexp_extract(n, '''countryFlag'': ''([^'']*)''', 1), '') END) AS flag
    FROM raw
), ids AS (
    SELECT TRY_CAST(regexp_extract(crest, '/wappen/[a-zA-Z0-9]+/(\d+)', 1) AS INTEGER) AS club_id, flag
    FROM parsed WHERE crest IS NOT NULL AND flag IS NOT NULL
)
SELECT club_id, mode(flag) FROM ids WHERE club_id IS NOT NULL GROUP BY club_id
"""

# vlag-id -> landnaam, uit de nationaliteiten/geboortelanden van spelers en de competities.
_FLAG_COUNTRY_SQL = r"""
WITH pairs AS (
    SELECT country_of_citizenship_flag_url AS f, country_of_citizenship AS c FROM tm_players
    UNION ALL SELECT country_of_birth_flag_url, country_of_birth FROM tm_players
    UNION ALL SELECT flag_url, country FROM tm_competitions
)
SELECT TRY_CAST(regexp_extract(f, '/flagge/[a-zA-Z]+/(\d+)\.png', 1) AS INTEGER) AS flag_id, mode(c)
FROM pairs WHERE f IS NOT NULL AND c IS NOT NULL AND c <> ''
GROUP BY 1 HAVING flag_id IS NOT NULL
"""

_country_cache: dict = {"mtime": None, "club_flag": {}, "flag_country": {}}
_FLAG_ID = re.compile(r"/flagge/[a-zA-Z]+/(\d+)\.png")


def _country_maps(con):
    mtime = DB_PATH.stat().st_mtime
    if _country_cache["mtime"] != mtime:
        club_flag = dict(con.execute(_CLUB_FLAG_SQL).fetchall())
        for club_id, flag in con.execute(
            "SELECT club_id, country_flag_url FROM tm_clubs WHERE country_flag_url IS NOT NULL"
        ).fetchall():
            club_flag[int(club_id)] = flag
        _country_cache["club_flag"] = club_flag
        _country_cache["flag_country"] = dict(con.execute(_FLAG_COUNTRY_SQL).fetchall())
        _country_cache["mtime"] = mtime
    return _country_cache["club_flag"], _country_cache["flag_country"]


def club_country(con, club_id) -> tuple:
    """(land, vlag-URL) van een club op basis van haar club_id, of (None, None)."""
    # pandas maakt van een ontbrekende id in een getallenkolom NaN (NaN != NaN)
    if club_id is None or club_id != club_id:
        return None, None
    club_flag, flag_country = _country_maps(con)
    flag = club_flag.get(int(club_id))
    m = _FLAG_ID.search(flag or "")
    if not m:
        return None, None
    return flag_country.get(int(m.group(1))), flag


# Waar een speler écht speelt: de club met de meeste minuten in een
# competitie (geen jeugdliga/beker/nationale ploeg) in de laatste 120 dagen.
# Bv. Johannes Moser: ingeschreven bij Red Bull Salzburg (enkel bank),
# speelt bij FC Liefering in de 2. Liga.
_PLAYING_CLUB_SQL = r"""
WITH joined AS (
    -- "bij club sinds" (DD/MM/YYYY met witruimte): wedstrijden van vóór een
    -- transfer (bij de vorige club) tellen niet mee.
    SELECT player_id, try_strptime(trim(joined), '%d/%m/%Y')::DATE AS joined
    FROM tm_players
), recent AS (
    SELECT a.player_id, a.player_club_id, a.competition_id, a.minutes_played
    FROM tm_appearances a
    JOIN tm_competitions c ON c.competition_id = a.competition_id
    LEFT JOIN joined j ON j.player_id = a.player_id
    WHERE c.tier LIKE '%Tier' AND coalesce(a.minutes_played, 0) > 0
      AND a.date >= (SELECT max(date) FROM tm_appearances) - INTERVAL 120 DAY
      AND (j.joined IS NULL OR a.date >= j.joined)
), per_club AS (
    SELECT player_id, player_club_id, mode(competition_id) AS competition_id,
           sum(minutes_played) AS minutes, count(*) AS matches
    FROM recent GROUP BY 1, 2
), best AS (
    SELECT player_id,
           arg_max(player_club_id, minutes) AS club_id,
           arg_max(competition_id, minutes) AS competition_id,
           max(minutes) AS minutes,
           arg_max(matches, minutes) AS matches
    FROM per_club GROUP BY 1
), club_names AS (
    SELECT club_id, any_value(name) AS name, any_value(crest_url) AS crest FROM (
        SELECT club_id, name, crest_url FROM tm_clubs
        UNION ALL SELECT home_club_id, home_club_name, NULL FROM tm_games
        UNION ALL SELECT away_club_id, away_club_name, NULL FROM tm_games
    ) WHERE name IS NOT NULL GROUP BY club_id
)
SELECT b.player_id, b.club_id, n.name, n.crest, b.matches, b.minutes,
       c.name, c.tier, c.logo_url, c.flag_url, c.country, b.competition_id
FROM best b
LEFT JOIN club_names n ON n.club_id = b.club_id
LEFT JOIN tm_competitions c ON c.competition_id = b.competition_id
"""

_playing_cache: dict = {"mtime": None, "map": {}}


def playing_club_map(con) -> dict:
    mtime = DB_PATH.stat().st_mtime
    if _playing_cache["mtime"] != mtime:
        _playing_cache["map"] = {r[0]: r[1:] for r in con.execute(_PLAYING_CLUB_SQL).fetchall()}
        _playing_cache["mtime"] = mtime
    return _playing_cache["map"]


_TIER_NL = {
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e",
    "Fifth Tier": "5e", "Sixth Tier": "6e",
}


def attach_playing_club(con, rows):
    """Kolommen playing_club_* - enkel ingevuld als de speler de laatste
    maanden vooral bij een ándere club speelde dan zijn huidige club."""
    cols = [
        "playing_club_id", "playing_club_name", "playing_club_crest_url",
        "playing_competition_name", "playing_competition_tier", "playing_competition_logo_url",
        "playing_competition_flag_url", "playing_competition_country", "playing_competition_id",
    ]
    for col in cols:
        rows[col] = None
    if rows.empty or "player_id" not in rows.columns:
        return rows
    playing = playing_club_map(con)
    for i, (pid, current) in enumerate(zip(rows["player_id"], rows.get("current_club_id", [None] * len(rows)))):
        hit = playing.get(int(pid)) if pid is not None else None
        if not hit:
            continue
        club_id, name, crest, _matches, _minutes, comp, tier, logo, flag, country, comp_id = hit
        try:
            same = current is not None and int(current) == int(club_id)
        except (TypeError, ValueError):
            same = False
        if same or not name:
            continue
        values = [
            int(club_id), name,
            crest or f"https://tmssl.akamaized.net/images/wappen/tiny/{int(club_id)}.png",
            comp, _TIER_NL.get(tier, tier), logo, flag, country, comp_id,
        ]
        for col, value in zip(cols, values):
            rows.at[rows.index[i], col] = value
    return rows


def crest_for(con, name, crest=None):
    if isinstance(crest, str) and crest:
        return crest
    if not isinstance(name, str) or not name:
        return None
    crests = club_crest_map(con)
    return crests.get(name) or crests.get(name.strip())


# Marktwaardes gebruiken de VOLLEDIGE clubnaam ("FC Flora Tallinn",
# "Sevilla Atlético"), transfers de korte ("Flora", "Sevilla B") - op naam
# matchen lukt dus vaak niet. Daarom: per marktwaarde de club waar de speler
# op die datum zat volgens zijn transfers (ASOF-join), en per volledige naam
# het meest voorkomende logo over alle spelers heen. Dat filtert toevallige
# afwijkingen (marktwaarde net voor/na een transfer) weg.
_VALUATION_CREST_SQL = r"""
WITH raw AS (
    SELECT from_club_name AS n, from_club_crest_url AS c FROM tm_transfers
    UNION ALL
    SELECT to_club_name, to_club_crest_url FROM tm_transfers
), parsed AS (
    SELECT
        CASE WHEN n LIKE '{''%'
             THEN regexp_extract(n, '''clubName'': [''"]([^''"]*)[''"]', 1)
             ELSE n END AS name,
        coalesce(nullif(c, ''),
                 CASE WHEN n LIKE '{''%'
                      THEN nullif(regexp_extract(n, '''clubEmblem-1x'': ''([^'']*)''', 1), '') END) AS crest
    FROM raw
), names AS (
    SELECT name, mode(crest) AS crest FROM parsed WHERE crest IS NOT NULL AND name <> '' GROUP BY name
), timeline AS (
    SELECT t.player_id, t.transfer_date,
           coalesce(nullif(t.to_club_crest_url, ''),
                    CASE WHEN t.to_club_name LIKE '{''%'
                         THEN nullif(regexp_extract(t.to_club_name, '''clubEmblem-1x'': ''([^'']*)''', 1), '') END,
                    n.crest) AS crest
    FROM tm_transfers t
    LEFT JOIN names n ON n.name = CASE WHEN t.to_club_name LIKE '{''%'
                                       THEN regexp_extract(t.to_club_name, '''clubName'': [''"]([^''"]*)[''"]', 1)
                                       ELSE t.to_club_name END
    WHERE t.transfer_date <= current_date
), matched AS (
    SELECT trim(v.club_name) AS club_name, tl.crest
    FROM tm_player_valuations v
    ASOF JOIN timeline tl ON v.player_id = tl.player_id AND v.date >= tl.transfer_date
    WHERE tl.crest IS NOT NULL AND coalesce(trim(v.club_name), '') <> ''
)
SELECT club_name, replace(mode(crest), '.net//images', '.net/images')
FROM matched GROUP BY club_name
HAVING count(*) >= 2
"""

_valuation_cache: dict = {"mtime": None, "map": {}}


def valuation_crest_map(con) -> dict:
    mtime = DB_PATH.stat().st_mtime
    if _valuation_cache["mtime"] != mtime:
        _valuation_cache["map"] = dict(con.execute(_VALUATION_CREST_SQL).fetchall())
        _valuation_cache["mtime"] = mtime
    return _valuation_cache["map"]


def valuation_crest_for(con, name, crest=None):
    """Logo voor een clubnaam zoals die in de marktwaardes staat."""
    found = crest_for(con, name, crest)
    if found or not isinstance(name, str):
        return found
    return valuation_crest_map(con).get(name.strip())


_CLUB_ID_IN_CREST = re.compile(r"/wappen/[^/]+/(\d+)(?:_\d+)?\.png")


def club_id_from_crest(crest):
    """Transfermarkt-logo-URL's bevatten de club_id (.../wappen/tiny/157.png)
    - de enige betrouwbare club_id voor oudere transfers, waar
    from_club_id/to_club_id leeg is."""
    m = _CLUB_ID_IN_CREST.search(crest) if isinstance(crest, str) else None
    return int(m.group(1)) if m else None


# Transfermarkt zet de GEPLANDE terugkeer na een huurperiode al als
# transfer in de lijst ("End of loan", gedateerd op het einde van de huur,
# dus in de toekomst). Voor de huidige status tellen dus enkel transfers tot
# vandaag; die eerstvolgende geplande terugkeer is het einde van de huur.
CURRENT_LOANS_SQL = """
    WITH past AS (
        SELECT *, row_number() OVER (PARTITION BY player_id ORDER BY transfer_date DESC) AS rn
        FROM tm_transfers WHERE transfer_date <= current_date {player_filter}
    ), planned_return AS (
        SELECT player_id, min(transfer_date) AS loan_until FROM tm_transfers
        WHERE transfer_date > current_date AND transfer_fee ILIKE '%end of loan%' {player_filter}
        GROUP BY player_id
    )
    SELECT p.player_id, p.from_club_id, p.from_club_name, p.from_club_crest_url, r.loan_until,
           p.transfer_date AS loan_since
    FROM past p LEFT JOIN planned_return r USING (player_id)
    WHERE p.rn = 1 AND p.transfer_fee ILIKE '%loan%' AND p.transfer_fee NOT ILIKE '%end of loan%'
"""


# Tweede bron: een GEPLANDE terugkeer ("End of loan" in de toekomst) betekent
# dat de speler nu uitgeleend is, ook als de oorspronkelijke huurtransfer
# ontbreekt of anders genoteerd is (bv. "Suduva -> Raków, 30/11/2026": op
# huur bij Suduva, keert terug naar Raków). De "naar"-club is de moederclub.
PLANNED_RETURNS_SQL = """
    SELECT player_id, arg_min(to_club_id, transfer_date), arg_min(to_club_name, transfer_date),
           arg_min(to_club_crest_url, transfer_date), min(transfer_date)
    FROM tm_transfers
    WHERE transfer_date > current_date AND transfer_fee ILIKE '%end of loan%' {player_filter}
    GROUP BY player_id
"""


def parent_club_id(con, from_id, from_name, from_crest):
    if from_id is not None and str(from_id).isdigit():
        return int(from_id)
    return club_id_from_crest(crest_for(con, recover_club_name(from_name), from_crest))


def attach_loan_info(con, rows):
    """Uitgeleend = de meest recente (niet-toekomstige) transfer van de
    speler is een huurdeal. De "van"-club daarvan is de moederclub."""
    rows["on_loan"] = False
    for col in ("parent_club_name", "parent_club_crest_url", "parent_club_id", "loan_until", "loan_since"):
        rows[col] = None
    if rows.empty or "player_id" not in rows.columns:
        return rows
    ids = [int(x) for x in rows["player_id"].dropna().unique()]
    if not ids:
        return rows
    placeholders = ",".join("?" for _ in ids)
    player_filter = f"AND player_id IN ({placeholders})"
    current = con.execute(CURRENT_LOANS_SQL.format(player_filter=player_filter), ids + ids).fetchall()
    loans = {}
    for player_id, from_id, from_name, from_crest, loan_until, loan_since in current:
        name = recover_club_name(from_name)
        crest = crest_for(con, name, from_crest)
        loans[player_id] = {
            "parent_club_name": name,
            "parent_club_crest_url": crest,
            "parent_club_id": parent_club_id(con, from_id, name, crest),
            "loan_until": str(loan_until) if loan_until else None,
            "loan_since": str(loan_since)[:10] if loan_since else None,
        }
    # Geplande terugkeer zonder (herkende) huurtransfer: toch uitgeleend.
    planned = con.execute(PLANNED_RETURNS_SQL.format(player_filter=player_filter), ids).fetchall()
    for player_id, to_id, to_name, to_crest, return_date in planned:
        if player_id in loans:
            continue
        name = recover_club_name(to_name)
        crest = crest_for(con, name, to_crest)
        loans[player_id] = {
            "parent_club_name": name,
            "parent_club_crest_url": crest,
            "parent_club_id": parent_club_id(con, to_id, name, crest),
            "loan_until": str(return_date) if return_date else None,
            "loan_since": None,
        }
    # Ontbrekende "End of loan"-rij: de speler staat al terug bij zijn
    # moederclub, maar de laatste transfer is nog de huurdeal.
    if "current_club_id" in rows.columns:
        current = dict(zip(rows["player_id"], rows["current_club_id"]))
        loans = {p: l for p, l in loans.items() if l["parent_club_id"] is None or l["parent_club_id"] != current.get(p)}
    # Achterhaalde huur: de speler kwam bij zijn huidige club ná die huurdeal,
    # bv. een recentere overgang volgens FotMob. Een "geplande terugkeer" in de
    # Transfermarkt-data is dan ook verouderd (Yarlen: huur bij América-MG
    # afgebroken op 17/07/2026, op 20/07/2026 definitief naar Athletic Club MG).
    if loans:
        marks = ",".join("?" for _ in loans)
        joined = dict(con.execute(
            f"""SELECT player_id, try_strptime(trim(joined), '%d/%m/%Y')::DATE FROM tm_players
                WHERE player_id IN ({marks})""",
            list(loans),
        ).fetchall())
        last_transfer = dict(con.execute(
            f"""SELECT player_id, max(transfer_date) FROM tm_transfers
                WHERE transfer_date <= current_date AND player_id IN ({marks}) GROUP BY 1""",
            list(loans),
        ).fetchall())
        def outdated(p, loan):
            j = joined.get(p)
            ref = loan["loan_since"] or (str(last_transfer[p])[:10] if last_transfer.get(p) else None)
            return j is not None and ref is not None and str(j)[:10] > ref
        loans = {p: l for p, l in loans.items() if not outdated(p, l)}
    if loans:
        loaned = rows["player_id"].isin(loans.keys())
        rows["on_loan"] = loaned
        for col in ("parent_club_name", "parent_club_crest_url", "parent_club_id", "loan_until", "loan_since"):
            rows.loc[loaned, col] = rows.loc[loaned, "player_id"].map(lambda p, c=col: loans[p][c])
    return rows
