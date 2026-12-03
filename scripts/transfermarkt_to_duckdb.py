#!/usr/bin/env python3
"""
Laadt de bestaande, voorbereide Transfermarkt-CSV's (data/csv/*.csv.gz) als
tabellen in hetzelfde lokale DuckDB-bestand als scripts/fotmob_to_duckdb.py
(data/fotmob.duckdb) - zodat we 1 uniforme lokale databank hebben met zowel
de Transfermarkt- als de FotMob-data, als test vóór de overstap naar een
gehoste Postgres.

In tegenstelling tot de FotMob-JSON (die eerst geflattened moet worden) zijn
dit al nette, platte CSV's - DuckDB leest die rechtstreeks in, geen eigen
parsing nodig.

Laadt bewust NIET de "_jpl"-gesuffixte bestanden (clubs_jpl.csv.gz,
players_jpl.csv.gz, ...) - dat zijn losse testbestanden van een eerdere
Jupiler Pro League-poging, niet de bestanden die de Streamlit-app effectief
leest (zie streamlit/utils.py _read_csv()).

Gebruik:
    python scripts/transfermarkt_to_duckdb.py
"""
import json
import re
import unicodedata
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
CSV_DIR = ROOT / "data" / "csv"
DB_PATH = ROOT / "data" / "fotmob.duckdb"

# tabelnaam -> bronbestand (zonder "_jpl"-varianten, zie moduledocstring)
TABLES = {
    "tm_clubs": "clubs.csv.gz",
    "tm_competitions": "competitions.csv.gz",
    "tm_players": "players.csv.gz",
    "tm_games": "games.csv.gz",
    "tm_appearances": "appearances.csv.gz",
    "tm_transfers": "transfers.csv.gz",
    "tm_player_valuations": "player_valuations.csv.gz",
    "tm_injuries": "injuries.csv.gz",
}


# Transfermarkt schrijft datums EUROPEES (DD/MM/YY). Met een tweecijferig
# jaar raadt DuckDB's sniffer dat als YY/MM/DD ("03/10/24" -> 2003-10-24 i.p.v.
# 2024-10-03) en gooit rijen in een ander formaat ("2024-10-26") stilzwijgend
# weg (ignore_errors). Deze tabellen daarom als tekst inlezen en de datum zelf
# parsen: eerst %d/%m/%y, dan de andere voorkomende formaten.
DATE_COLUMNS = {
    "tm_appearances": {
        "date": ["%d/%m/%y", "%Y-%m-%d", "%d/%m/%Y"],
    },
    "tm_games": {
        "date": ["%a, %d/%m/%y", "%a, %d/%m/%Y", "%d/%m/%y", "%Y-%m-%d"],
    },
}
# Kolomtypes voor de als tekst ingelezen tabellen (rest blijft VARCHAR).
INT_COLUMNS = {
    "tm_appearances": ["game_id", "player_id", "player_club_id", "yellow_cards", "red_cards", "goals", "assists", "minutes_played"],
    "tm_games": ["game_id", "season", "home_club_id", "away_club_id"],
}


def _typed_select(table: str, columns: list[str]) -> str:
    parts = []
    for col in columns:
        q = f'"{col}"'
        if col in DATE_COLUMNS.get(table, {}):
            fmts = DATE_COLUMNS[table][col]
            tries = ", ".join(f"try_strptime(trim({q}), '{f}')" for f in fmts)
            parts.append(f"CAST(coalesce({tries}) AS DATE) AS {q}")
        elif col in INT_COLUMNS.get(table, []):
            parts.append(f"TRY_CAST({q} AS BIGINT) AS {q}")
        else:
            parts.append(q)
    return ", ".join(parts)


def _fix_player_positions(con) -> None:
    """In de scraperdata staat de hoofdpositie bij ~10.000 spelers fout op
    "Midfield" (o.a. 1.682 keepers en 2.337 centrale verdedigers), terwijl de
    detailpositie (sub_position, "Defender - Centre-Back") wel klopt. Leid
    de hoofdpositie daarom af uit sub_position."""
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "tm_players" not in tables:
        return
    fixed = con.execute("""
        UPDATE tm_players SET position = CASE
            WHEN sub_position = 'Goalkeeper' THEN 'Goalkeeper'
            WHEN sub_position LIKE 'Defender%' THEN 'Defender'
            WHEN sub_position LIKE 'Midfield%' THEN 'Midfield'
            WHEN sub_position LIKE 'Attack%' THEN 'Attack'
            ELSE position END
        WHERE sub_position IS NOT NULL AND position IS DISTINCT FROM CASE
            WHEN sub_position = 'Goalkeeper' THEN 'Goalkeeper'
            WHEN sub_position LIKE 'Defender%' THEN 'Defender'
            WHEN sub_position LIKE 'Midfield%' THEN 'Midfield'
            WHEN sub_position LIKE 'Attack%' THEN 'Attack'
            ELSE position END
    """).fetchone()[0]
    print(f"  tm_players: hoofdpositie gecorrigeerd uit sub_position bij {fixed:,} spelers")


def _fill_missing_flags(con) -> None:
    """Bij ~40% van de spelers ontbreekt de vlag van nationaliteit en/of
    geboorteland (bv. veel Brazilianen), terwijl dezelfde landvlag wel bij
    andere spelers of competities staat. Per landnaam de meest gebruikte vlag
    invullen."""
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "tm_players" not in tables:
        return
    con.execute("""
        CREATE OR REPLACE TEMP TABLE _country_flags AS
        SELECT country, mode(flag) AS flag FROM (
            SELECT country_of_citizenship AS country, country_of_citizenship_flag_url AS flag FROM tm_players
            UNION ALL SELECT country_of_birth, country_of_birth_flag_url FROM tm_players
            UNION ALL SELECT country, flag_url FROM tm_competitions
        ) WHERE country IS NOT NULL AND country <> '' AND flag IS NOT NULL AND flag <> ''
        GROUP BY country
    """)
    citizenship = con.execute("""
        UPDATE tm_players p SET country_of_citizenship_flag_url = f.flag
        FROM _country_flags f
        WHERE f.country = p.country_of_citizenship
          AND (p.country_of_citizenship_flag_url IS NULL OR p.country_of_citizenship_flag_url = '')
    """).fetchone()[0]
    birth = con.execute("""
        UPDATE tm_players p SET country_of_birth_flag_url = f.flag
        FROM _country_flags f
        WHERE f.country = p.country_of_birth
          AND (p.country_of_birth_flag_url IS NULL OR p.country_of_birth_flag_url = '')
    """).fetchone()[0]
    left = con.execute(
        "SELECT count(*) FROM tm_players WHERE country_of_citizenship IS NOT NULL"
        " AND (country_of_citizenship_flag_url IS NULL OR country_of_citizenship_flag_url = '')"
    ).fetchone()[0]
    print(f"  tm_players: vlaggen ingevuld - nationaliteit {citizenship:,}, geboorteland {birth:,} (nog zonder: {left:,})")


_LEGAL_WORDS = re.compile(
    r"\b(football club|futbol(?:ni|ayin)? (?:klub|akumb)|spółka akcyjna|sp\. z o\.o\.|s\.a\.d\.?|sad|s\.a\.|sa|"
    r"plc|limited|ltd|gmbh(?: & co\. kgaa)?|e\.v\.|kgaa|miejski klub sportowy|klub sportowy|"
    r"ungmennafélagið|knattspyrnufélagið)\b",
    re.IGNORECASE,
)


# Clubtype-voorvoegsels/-achtervoegsels van Latijns-Amerikaanse clubs
# ("Esporte Clube Bahia", "CA Talleres", "Coritiba Foot Ball Club").
_AMERICAS_CLUB_TYPE = re.compile(
    r"^(?:esporte\s+clube|club\s+deportivo|clube|club(?:\s+de)?|ca|aa|cs|cd)\s+(?=\S)|\s+(?:foot\s*ball\s+club|futebol\s+clube)$",
    re.IGNORECASE,
)


# Competities die wel gescraped worden (data/competitions/*.json) maar niet in
# competitions.csv staan (bv. Tsjechië na de naamswijziging van de liga).
# Fase-competities (kampioenen-/degradatiegroep) worden de hoofdcompetitie.
_MISSING_COMPETITIONS = {
    # id: (naam, land, tier, TM-vlag-id)
    "TS1": ("Chance Liga", "Czech Republic", "First Tier", 172),
    "TS2": ("Chance Národní Liga", "Czech Republic", "Second Tier", 172),
}
_PHASE_COMPETITIONS = {"T1MR": "TS1", "T1EL": "TS1", "T1AR": "TS1"}


def _add_missing_competitions(con) -> None:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "tm_competitions" not in tables:
        return
    have = {r[0] for r in con.execute("SELECT competition_id FROM tm_competitions").fetchall()}
    cols = [c for c in con.execute("SELECT * FROM tm_competitions LIMIT 0").fetchdf().columns]
    added = 0
    for cid, (name, country, tier, flag_id) in _MISSING_COMPETITIONS.items():
        if cid in have:
            continue
        row = {
            "competition_id": cid, "name": name, "country": country, "tier": tier,
            "continent": "EUR", "continent_id": "EUR", "flag_id": flag_id, "country_num_id": flag_id,
            "flag_url": f"https://tmssl.akamaized.net//images/flagge/headerRund/{flag_id}.png",
            "logo_url": f"https://tmssl.akamaized.net//images/logo/header/{cid.lower()}.png",
            "url": f"https://www.transfermarkt.co.uk/-/startseite/wettbewerb/{cid}",
        }
        use = [c for c in cols if c in row]
        con.execute(
            f"INSERT INTO tm_competitions ({', '.join(use)}) VALUES ({', '.join('?' for _ in use)})",
            [str(row[c]) if not isinstance(row[c], int) else row[c] for c in use],
        )
        added += 1
    moved = 0
    for phase, main in _PHASE_COMPETITIONS.items():
        moved += con.execute(
            "UPDATE tm_clubs SET domestic_competition_id = ? WHERE domestic_competition_id = ?", [main, phase]
        ).fetchone()[0]
        con.execute(
            "UPDATE tm_players SET current_club_domestic_competition_id = ? WHERE current_club_domestic_competition_id = ?",
            [main, phase],
        )
    print(f"  tm_competitions: {added} ontbrekende competities toegevoegd, {moved} clubs uit fase-competities verplaatst")


def _sync_americas_player_competitions(con) -> None:
    """Amerikaanse clubs wisselen per seizoenshelft van competitie-id
    (Apertura/Clausura). Spelers die in die scrape niet vernieuwd werden,
    hielden de oude fase: neem dan de competitie van hun huidige club over."""
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    path = ROOT / "data" / "competitions" / "world_americas.json"
    if not {"tm_clubs", "tm_players"} <= tables or not path.exists():
        return
    ids = [json.loads(l)["country_code"] for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
    marks = ",".join("?" for _ in ids)
    moved = con.execute(
        f"""
        UPDATE tm_players p SET current_club_domestic_competition_id = c.domestic_competition_id
        FROM tm_clubs c
        WHERE c.club_id = p.current_club_id AND c.name IS NOT NULL AND c.name <> ''
          AND c.domestic_competition_id IN ({marks}) AND p.current_club_domestic_competition_id IN ({marks})
          AND p.current_club_domestic_competition_id <> c.domestic_competition_id
        """,
        ids + ids,
    ).fetchone()[0]
    print(f"  tm_players: competitie gelijkgezet met die van de club bij {moved:,} Amerikaanse spelers")


def _name_words(name: str) -> set:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()
    return set(re.findall(r"[a-z0-9]+", plain))


def _shorten_club_names(con) -> None:
    """Spelers hebben de volledige, officiële clubnaam ("Miejski Klub Sportowy
    Korona Kielce Spółka Akcyjna", "Crystal Palace Football Club"); de rest
    van de data (clubtabel, wedstrijden, transfers) de gangbare korte naam
    ("Korona Kielce"). Overal de korte naam gebruiken:
      1. de naam uit tm_clubs (zelfde club_id);
      2. anders de kortste naam uit wedstrijden/transfers waarvan alle woorden
         in de lange naam voorkomen (dus een echte verkorting, geen afkorting
         als "Man City");
      3. anders de meest gebruikte naam in de wedstrijddata ("APOEL Nicosia");
      4. anders de lange naam zonder rechtsvorm ("Football Club", "S.A.", ...)."""
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "tm_players" not in tables:
        return
    long_names = con.execute(
        "SELECT DISTINCT current_club_id, current_club_name FROM tm_players"
        " WHERE current_club_id IS NOT NULL AND current_club_name IS NOT NULL"
    ).fetchall()
    official = dict(con.execute("SELECT club_id, name FROM tm_clubs WHERE name IS NOT NULL").fetchall()) if "tm_clubs" in tables else {}
    candidates: dict[int, set] = {}
    # Meest gebruikte naam in de wedstrijddata per club_id (bv. "APOEL Nicosia"
    # voor "Athletikos Podosferikos Omilos Ellinon Lefkosias").
    match_name: dict[int, str] = {}
    if "tm_games" in tables:
        for cid, name, _n in con.execute(
            """
            SELECT cid, name, count(*) AS n FROM (
                SELECT home_club_id AS cid, home_club_name AS name FROM tm_games
                UNION ALL SELECT away_club_id, away_club_name FROM tm_games
            ) WHERE cid IS NOT NULL AND name IS NOT NULL GROUP BY 1, 2 ORDER BY n
            """
        ).fetchall():
            candidates.setdefault(int(cid), set()).add(name)
            match_name[int(cid)] = name  # oplopend gesorteerd: de laatste is de meest gebruikte
    if "tm_transfers" in tables:
        for cid, name in con.execute(
            r"""
            SELECT DISTINCT TRY_CAST(regexp_extract(to_club_crest_url, '/wappen/[a-zA-Z0-9]+/(\d+)', 1) AS BIGINT),
                   to_club_name
            FROM tm_transfers WHERE to_club_crest_url IS NOT NULL AND to_club_name NOT LIKE '{%'
            """
        ).fetchall():
            if cid is not None and name:
                candidates.setdefault(int(cid), set()).add(name)

    # Amerikaanse clubs: daar is óók de tm_clubs-naam de volledige officiële
    # ("Sociedade Esportiva Palmeiras", "CA Boca Juniors"); de transferdata
    # heeft wel de gangbare korte naam ("Palmeiras", "Boca Juniors").
    americas_ids = set()
    comp_dir = ROOT / "data" / "competitions"
    americas_file = comp_dir / "world_americas.json"
    if americas_file.exists() and "tm_clubs" in tables:
        entries = [json.loads(l) for l in americas_file.read_text(encoding="utf-8").splitlines() if l.strip()]
        # Ook de Amerikaanse competities uit de batch met nieuwe competities.
        americas_countries = {e["country_name"] for e in entries} | {
            "Canada", "Costa Rica", "Honduras", "Guatemala", "El Salvador", "Panama",
        }
        new_file = comp_dir / "new_americas.json"
        if new_file.exists():
            entries += [
                e for e in (json.loads(l) for l in new_file.read_text(encoding="utf-8").splitlines() if l.strip())
                if e["country_name"] in americas_countries
            ]
        comp_ids = [e["country_code"] for e in entries]
        if comp_ids:
            placeholders = ",".join("?" for _ in comp_ids)
            americas_ids = {
                int(r[0])
                for r in con.execute(
                    f"SELECT club_id FROM tm_clubs WHERE domestic_competition_id IN ({placeholders})", comp_ids
                ).fetchall()
            }
    club_updates = []
    for cid in americas_ids:
        name = official.get(cid)
        if not name:
            continue
        words = _name_words(name)
        fits = [
            n for n in candidates.get(cid, ())
            if len(n) < len(name) and _name_words(n) and _name_words(n) <= words
            # "Defensa y Justicia" niet inkorten tot "Defensa"
            and ("y" not in words or "y" in _name_words(n))
        ]
        short = min(fits, key=len) if fits else name
        short = _AMERICAS_CLUB_TYPE.sub("", short).strip() or short
        if short != name:
            official[cid] = short
            club_updates.append((short, cid))
    if club_updates:
        con.executemany("UPDATE tm_clubs SET name = ? WHERE club_id = ?", club_updates)
        print(f"  tm_clubs: korte naam voor {len(club_updates):,} Amerikaanse clubs")

    updates = []
    for cid, long_name in long_names:
        short = official.get(int(cid))
        if not short:
            words = _name_words(long_name)
            fits = [n for n in candidates.get(int(cid), ()) if len(n) < len(long_name) and _name_words(n) <= words]
            short = min(fits, key=len) if fits else None
        if not short and len(match_name.get(int(cid), long_name)) < len(long_name):
            short = match_name[int(cid)]
        if not short:
            stripped = re.sub(r"\s{2,}", " ", _LEGAL_WORDS.sub("", long_name)).strip(" -,.")
            short = stripped if len(stripped) >= 3 else None
        if short and short != long_name:
            updates.append((short, int(cid), long_name))
    if updates:
        con.executemany(
            "UPDATE tm_players SET current_club_name = ? WHERE current_club_id = ? AND current_club_name = ?", updates
        )
    print(f"  tm_players: korte clubnaam gebruikt voor {len(updates):,} clubs")


def main():
    con = duckdb.connect(str(DB_PATH))
    for table, filename in TABLES.items():
        path = CSV_DIR / filename
        if not path.exists():
            print(f"  overgeslagen (niet gevonden): {filename}")
            continue
        con.execute(f"DROP TABLE IF EXISTS {table}")
        if table in DATE_COLUMNS:
            source = "read_csv(?, all_varchar=true)"
            columns = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM {source}", [str(path)]).fetchall()]
            con.execute(f"CREATE TABLE {table} AS SELECT {_typed_select(table, columns)} FROM {source}", [str(path)])
            for col in DATE_COLUMNS[table]:
                bad = con.execute(
                    f'SELECT count(*) FROM {table} WHERE "{col}" IS NULL OR "{col}" > current_date + 400'
                ).fetchone()[0]
                if bad:
                    print(f"  let op: {table}.{col} - {bad:,} rijen zonder (geldige) datum")
        else:
            con.execute(
                f"CREATE TABLE {table} AS SELECT * FROM read_csv_auto(?, ignore_errors=true)",
                [str(path)],
            )
        count = con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        print(f"  {table}: {count:,} rijen (uit {filename})")

    _add_missing_competitions(con)
    _fix_player_positions(con)
    _shorten_club_names(con)
    _sync_americas_player_competitions(con)
    # Competities zonder Transfermarkt-clubs: aanvullen met FotMob (vóór de
    # vlaggen, zodat ook die spelers een landvlag krijgen).
    import fotmob_fallback
    fotmob_fallback.apply(con)
    # Ontbrekende wedstrijden van Transfermarkt-spelers aanvullen, dubbele weghalen.
    import fotmob_fill
    fotmob_fill.apply(con)
    fotmob_fill.fill_market_values(con)
    _fill_missing_flags(con)
    con.close()
    size_mb = DB_PATH.stat().st_size / 1024 / 1024
    print(f"\n{DB_PATH} nu in totaal: {size_mb:.1f} MB")


if __name__ == "__main__":
    main()
