"""
Vult ontbrekende optredens van Transfermarkt-spelers aan met FotMob en haalt
dubbele optredens weg. Alle lijsten (Spelers zoeken, clubselecties, Potentie,
Vergelijken, aflopende contracten) tellen op tm_appearances, en daar
ontbreken voor sommige competities bijna alle wedstrijden (bv. Brazilië, MLS,
Zweden 2026).

- Een FotMob-wedstrijd komt er enkel bij als de speler zeker gekoppeld is
  (app/links.py) en Transfermarkt binnen 1 dag geen optreden van hem heeft
  (tijdzones). Zo telt niets dubbel, en zodra Transfermarkt de wedstrijd zelf
  levert, verdwijnt de FotMob-rij bij de volgende verwerking.
- Aangevulde rijen herken je aan appearance_id "FA..." (FotMob-aanvulling).

- Spelers zonder marktwaarde krijgen er een uit het Transfermarkt-verloop of
  van FotMob, met de bron erbij (fill_market_values).

Draait automatisch mee in transfermarkt_to_duckdb.py; apart kan ook (de
backend mag dan niet met de database bezig zijn):

    python scripts/fotmob_fill.py [pad naar database]
"""
import sys
from pathlib import Path

import duckdb
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app.fotmob_only import FOTMOB_ID_OFFSET  # noqa: E402

PREFIX = "FA"
# Minstens zoveel gedeelde optredens om een FotMob-competitie aan een
# Transfermarkt-code te koppelen, en minstens dit deel met dezelfde code.
MIN_SHARED = 10
MIN_SHARE = 0.6

# Toernooien waarvoor er te weinig gedeelde optredens kunnen zijn. Voor
# interlands moet de code kloppen: die tellen niet mee bij het eerste elftal.
COMPETITION_CODES = {
    "INTL_Friendlies": "FS",
    "INTL_World_Cup": "FIWC",
    "INTL_Nations_League_A": "UNLA",
    "INTL_Nations_League_B": "UNLB",
    "INTL_Nations_League_C": "UNLC",
    "INTL_Nations_League_D": "UNLD",
    "INTL_CONCACAF_Nations_League": "CNLA",
}


def remove_duplicates(con) -> int:
    """Dezelfde wedstrijd van dezelfde speler staat soms 2 keer in de data
    (appearance_id "speler_datum" en "wedstrijd_speler"). Houd de rij met de
    meeste minuten, en bij gelijke minuten die met de spelersnaam."""
    return con.execute(
        """
        DELETE FROM tm_appearances WHERE rowid IN (
            SELECT rid FROM (
                SELECT rowid AS rid, row_number() OVER (
                    PARTITION BY player_id, game_id
                    ORDER BY coalesce(minutes_played, 0) DESC, (player_name IS NULL), appearance_id
                ) AS rn
                FROM tm_appearances WHERE game_id IS NOT NULL AND player_id IS NOT NULL
            ) WHERE rn > 1
        )
        """
    ).fetchone()[0]


def _competition_codes(con, index) -> dict[str, str]:
    """FotMob-competitie -> Transfermarkt-code, uit de optredens die in beide bronnen staan."""
    from app.routers.fotmob import _SEASON_SUFFIX

    codes = {}
    for league, code, n, total in con.execute(
        """
        WITH shared AS (
            SELECT f.league_key, a.competition_id, count(*) AS n
            FROM _fill_fm f
            JOIN tm_appearances a ON a.player_id = f.player_id AND a.minutes_played > 0
                                 AND a.date BETWEEN f.day - 1 AND f.day + 1
            WHERE a.competition_id IS NOT NULL
            GROUP BY 1, 2
        )
        SELECT league_key, arg_max(competition_id, n), max(n), sum(n) FROM shared GROUP BY 1
        """
    ).fetchall():
        if n >= MIN_SHARED and n / total >= MIN_SHARE:
            codes[league] = code
    for league in index["leagues"]:
        fixed = COMPETITION_CODES.get(_SEASON_SUFFIX.sub("", league))
        page = index["leagues"][league]
        if fixed:
            codes[league] = fixed
        elif league not in codes:
            # competitiepagina, en anders de FotMob-sleutel (de site toont dan de FotMob-naam)
            codes[league] = page if page in index["competitions"] else league
    return codes


def apply(con) -> None:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if not {"tm_appearances", "tm_players", "tm_clubs", "matches", "player_match_stats"} <= tables:
        print("  FotMob-aanvulling overgeslagen: tabellen ontbreken")
        return
    con.execute(f"DELETE FROM tm_appearances WHERE starts_with(appearance_id, '{PREFIX}')")
    print(f"  tm_appearances: {remove_duplicates(con):,} dubbele optredens verwijderd")

    from app.club_stats import club_fotmob_data
    from app.links import link_index

    index = link_index(con)
    club_team = club_fotmob_data(con)["club_team"]
    con.register("_fill_players", pd.DataFrame(
        # Spelers die enkel uit FotMob komen hebben geen "bij club sinds": hun vorige
        # club zou dan als "speelt elders" verschijnen (zie fotmob_fallback.py).
        [(int(f), int(p)) for f, p in index["players"].items() if int(f) > 0 and int(p) < FOTMOB_ID_OFFSET],
        columns=["fotmob_id", "player_id"],
    ))
    con.execute(
        """
        CREATE OR REPLACE TEMP TABLE _fill_fm AS
        SELECT pl.player_id, s.player_id AS fotmob_id, s.league_key, s.match_id,
               any_value(s.team_id)::BIGINT AS team_id, any_value(m.date)::DATE AS day,
               any_value(s.player_name) AS player_name,
               coalesce(max(s.value) FILTER (WHERE s.stat_name = 'Minutes played'), 0)::BIGINT AS minutes,
               coalesce(max(s.value) FILTER (WHERE s.stat_name = 'Goals'), 0)::BIGINT AS goals,
               coalesce(max(s.value) FILTER (WHERE s.stat_name = 'Assists'), 0)::BIGINT AS assists,
               coalesce(max(s.value) FILTER (WHERE s.stat_name = 'Yellow cards'), 0)::BIGINT AS yellow,
               coalesce(max(s.value) FILTER (WHERE s.stat_name = 'Red cards'), 0)::BIGINT AS red
        FROM player_match_stats s
        JOIN _fill_players pl ON pl.fotmob_id = s.player_id
        JOIN matches m ON m.league_key = s.league_key AND m.match_id = s.match_id
        WHERE m.finished AND m.date IS NOT NULL
        GROUP BY ALL
        HAVING minutes > 0
        """
    )

    codes = _competition_codes(con, index)
    con.register("_fill_codes", pd.DataFrame(list(codes.items()), columns=["league_key", "competition_id"]))
    split = [(lg, int(t), c) for lg, per_team in index["split"].items() for t, c in per_team.items()]
    con.register("_fill_split", pd.DataFrame(split, columns=["league_key", "team_id", "competition_id"]))
    con.register("_fill_teams", pd.DataFrame(
        [(int(t), int(c)) for t, c in index["teams"].items()], columns=["team_id", "club_id"]
    ))
    # Meerdere clubs kunnen bij 1 FotMob-ploeg horen: de eigen club van de speler gaat voor.
    con.register("_fill_club_team", pd.DataFrame(
        [(int(c), int(t)) for c, t in club_team.items()], columns=["club_id", "team_id"]
    ))

    added = con.execute(
        f"""
        INSERT INTO tm_appearances (appearance_id, game_id, player_id, player_club_id, date, player_name,
                                    competition_id, yellow_cards, red_cards, goals, assists, minutes_played)
        SELECT '{PREFIX}' || f.match_id || '_' || f.fotmob_id, {FOTMOB_ID_OFFSET} + f.match_id, f.player_id,
               coalesce(own.club_id, t.club_id, {FOTMOB_ID_OFFSET} + f.team_id), f.day, f.player_name,
               coalesce(sp.competition_id, c.competition_id), f.yellow, f.red, f.goals, f.assists, f.minutes
        FROM (
            -- dezelfde wedstrijd kan bij FotMob in 2 competities staan
            SELECT * FROM _fill_fm
            QUALIFY row_number() OVER (PARTITION BY player_id, day ORDER BY minutes DESC, league_key, match_id) = 1
        ) f
        JOIN tm_players p ON p.player_id = f.player_id
        LEFT JOIN _fill_club_team own ON own.club_id = p.current_club_id AND own.team_id = f.team_id
        LEFT JOIN _fill_teams t ON t.team_id = f.team_id
        LEFT JOIN _fill_split sp ON sp.league_key = f.league_key AND sp.team_id = f.team_id
        LEFT JOIN _fill_codes c ON c.league_key = f.league_key
        WHERE NOT EXISTS (
            SELECT 1 FROM tm_appearances a
            WHERE a.player_id = f.player_id AND a.minutes_played > 0
              AND a.date BETWEEN f.day - 1 AND f.day + 1
        )
        """
    ).fetchone()[0]
    players = con.execute(
        f"SELECT count(DISTINCT player_id) FROM tm_appearances WHERE starts_with(appearance_id, '{PREFIX}')"
    ).fetchone()[0]
    print(f"  FotMob-aanvulling: {added:,} ontbrekende optredens toegevoegd bij {players:,} spelers")


def fill_market_values(con) -> None:
    """Marktwaarde van spelers zonder waarde op hun Transfermarkt-profiel.

    Volgorde: de laatste waarde uit het Transfermarkt-verloop (hoogstens een
    jaar oud), anders de recentste schatting van FotMob. De bron staat in
    market_value_source (leeg = gewoon het Transfermarkt-profiel), de datum in
    market_value_date."""
    con.execute("ALTER TABLE tm_players ADD COLUMN IF NOT EXISTS market_value_source VARCHAR")
    con.execute("ALTER TABLE tm_players ADD COLUMN IF NOT EXISTS market_value_date VARCHAR")
    # Opnieuw uitvoeren: eerst de vorige aanvulling weghalen.
    con.execute(
        f"""
        UPDATE tm_players SET market_value_in_eur = NULL, market_value_source = NULL, market_value_date = NULL
        WHERE market_value_source IS NOT NULL AND player_id < {FOTMOB_ID_OFFSET}
        """
    )
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    history = fotmob = 0
    if "tm_player_valuations" in tables:
        history = con.execute(
            f"""
            UPDATE tm_players SET market_value_in_eur = v.value, market_value_source = 'transfermarkt_history',
                                  market_value_date = v.day::VARCHAR
            FROM (
                SELECT player_id, arg_max(market_value_in_eur, date)::BIGINT AS value, max(date)::DATE AS day
                FROM tm_player_valuations
                WHERE date <= current_date AND market_value_in_eur IS NOT NULL
                GROUP BY player_id
            ) v
            WHERE v.player_id = tm_players.player_id AND tm_players.market_value_in_eur IS NULL
              AND tm_players.player_id < {FOTMOB_ID_OFFSET}
              AND v.value > 0 AND v.day >= current_date - 365
            """
        ).fetchone()[0]
    # Spelers die enkel uit FotMob komen: hun waarde is altijd van FotMob.
    con.execute(
        f"""
        UPDATE tm_players SET market_value_source = 'fotmob'
        WHERE player_id >= {FOTMOB_ID_OFFSET} AND market_value_in_eur IS NOT NULL
        """
    )
    if "fotmob_market_values" in tables:
        from app.links import link_index

        con.register("_value_players", pd.DataFrame(
            [(int(f), int(p)) for f, p in link_index(con)["players"].items() if int(f) > 0],
            columns=["fotmob_id", "player_id"],
        ))
        fotmob = con.execute(
            """
            UPDATE tm_players SET market_value_in_eur = v.value, market_value_source = 'fotmob',
                                  market_value_date = v.day::VARCHAR
            FROM (
                SELECT pl.player_id, arg_max(f.value, f.date) AS value, max(f.date) AS day
                FROM fotmob_market_values f JOIN _value_players pl ON pl.fotmob_id = f.player_id
                GROUP BY pl.player_id
            ) v
            WHERE v.player_id = tm_players.player_id AND tm_players.market_value_in_eur IS NULL
            """
        ).fetchone()[0]
    else:
        print("  let op: tabel fotmob_market_values ontbreekt (draai fotmob_to_duckdb.py --only-market-values)")
    print(f"  Marktwaarden aangevuld: {history:,} uit het Transfermarkt-verloop, {fotmob:,} schattingen van FotMob")


# Velden van de FotMob-spelerspagina (scripts/fotmob_fetch_players.py) die een
# leeg Transfermarkt-veld aanvullen. Welke velden uit FotMob komen staat per
# speler in tm_players.fotmob_fields (kommagescheiden).
PLAYER_FIELDS = ("date_of_birth", "age", "foot", "height_in_cm", "country_of_citizenship",
                 "contract_expiration_date", "market_value_in_eur")
_FOOT = {"right": "right", "left": "left", "both": "both"}


# Per FotMob-spelerspagina de velden die fill_player_info en
# fix_current_club_from_fotmob nodig hebben. Gevuld uit raw_player (de
# spelerspagina's in de database); enkel nieuwe of gewijzigde pagina's (andere
# mtime) worden opnieuw gelezen, zodat de aanvulstappen geen 50.000 JSON-
# bestanden meer hoeven te openen.
PAGES_TABLE = "fotmob_player_pages"
_PAGES_COLUMNS = ("fotmob_id", "mtime", "page_id", "json_player_id", "dob", "foot", "height", "country",
                  "contract", "value", "day", "team_id", "team_start")


def _page_row(fotmob_id: int, mtime: float, d: dict) -> tuple:
    info = {x.get("title"): x.get("value") or {} for x in d.get("playerInformation") or [] if isinstance(x, dict)}

    def day(v):
        s = str((v or {}).get("utcTime") or "")[:10]
        return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if len(s) == 10 else None

    height = (info.get("Height") or {}).get("numberValue")
    value = (info.get("Market value") or {}).get("numberValue")
    team = (d.get("primaryTeam") or {}).get("teamId")
    entries = ((d.get("careerHistory") or {}).get("careerItems") or {}).get("senior", {}).get("teamEntries") or []
    entry = next((e for e in entries if team and e.get("teamId") == team and e.get("active")), None)
    try:
        page_id = int(d.get("id") or 0) or None
        json_player_id = int(d.get("player_id") or 0) or None
        team = int(team) if team else None
    except (TypeError, ValueError):
        page_id = json_player_id = team = None
    return (
        fotmob_id, mtime, page_id, json_player_id,
        day(d.get("birthDate")),
        _FOOT.get(str((info.get("Preferred foot") or {}).get("key") or "").lower()),
        int(height) if isinstance(height, (int, float)) and 140 <= height <= 215 else None,
        (info.get("Country") or {}).get("fallback") or None,
        day(d.get("contractEnd")),
        int(value) if isinstance(value, (int, float)) and value > 0 else None,
        str(d.get("fetched_at") or "")[:10] or None,
        team,
        str((entry or {}).get("startDate") or "")[:10] or None,
    )


def refresh_player_pages(con) -> None:
    """fotmob_player_pages bijwerken uit raw_player (enkel gewijzigde pagina's)."""
    import json
    import zlib

    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "raw_player" not in tables:
        print("  let op: tabel raw_player ontbreekt (draai fotmob_weekly.py --raw-only); geen FotMob-spelersinfo")
        return
    con.execute(f"""
        CREATE TABLE IF NOT EXISTS {PAGES_TABLE} (
            fotmob_id BIGINT PRIMARY KEY, mtime DOUBLE, page_id BIGINT, json_player_id BIGINT, dob VARCHAR,
            foot VARCHAR, height INTEGER, country VARCHAR, contract VARCHAR, value BIGINT, day VARCHAR,
            team_id BIGINT, team_start VARCHAR)
    """)
    removed = con.execute(f"""
        DELETE FROM {PAGES_TABLE} p WHERE NOT EXISTS (
            SELECT 1 FROM raw_player r WHERE r.fotmob_id = p.fotmob_id AND r.mtime = p.mtime)
    """).fetchone()[0]
    cur = con.cursor()
    cur.execute(f"""
        SELECT r.fotmob_id, r.mtime, r.data FROM raw_player r
        WHERE NOT EXISTS (SELECT 1 FROM {PAGES_TABLE} p WHERE p.fotmob_id = r.fotmob_id)
    """)
    added = 0
    while batch := cur.fetchmany(5000):
        rows = []
        for fm, mtime, blob in batch:
            try:
                d = json.loads(zlib.decompress(blob))
            except (zlib.error, ValueError, TypeError):
                d = {}
            rows.append(_page_row(int(fm), mtime, d if isinstance(d, dict) else {}))
        con.register("_pages_new", pd.DataFrame(rows, columns=list(_PAGES_COLUMNS)))
        con.execute(f"INSERT INTO {PAGES_TABLE} SELECT * FROM _pages_new")
        con.unregister("_pages_new")
        added += len(rows)
    cur.close()
    total = con.execute(f"SELECT count(*) FROM {PAGES_TABLE}").fetchone()[0]
    print(f"  FotMob-spelerspagina's: {added:,} (opnieuw) gelezen, {total:,} in {PAGES_TABLE}"
          + (f" ({removed:,} verouderd)" if removed > added else ""))


def _player_info_rows(con, index) -> list[tuple]:
    """(speler-id, FotMob-only-id, id bij ophalen, geboortedatum, voet, lengte, land, contracteinde, marktwaarde, datum)."""
    refresh_player_pages(con)
    if PAGES_TABLE not in {r[0] for r in con.execute("SHOW TABLES").fetchall()}:
        return []
    tm_of = {int(f): int(p) for f, p in index["players"].items() if int(f) > 0}
    return [
        (tm_of.get(fm_id), FOTMOB_ID_OFFSET + fm_id, *rest)
        for fm_id, *rest in con.execute(
            f"SELECT page_id, json_player_id, dob, foot, height, country, contract, value, day "
            f"FROM {PAGES_TABLE} WHERE page_id IS NOT NULL"
        ).fetchall()
    ]


# Beloften, B-ploegen en satellietclubs (FotMob zet spelers daar als ze er hun minuten maken).
_RESERVE = __import__("re").compile(r"(\bU1[6-9]\b|\bU2[0-3]\b|\bII\b| B$|\bNXT\b|liefering|futures|primavera|\bjong\b|reserves?\b|castilla|madrile|next gen|promesas|\b2$|\bB\b)", __import__("re").I)


def fix_current_club_from_fotmob(con) -> int:
    """FotMob kent soms een recentere overgang dan Transfermarkt (profiel en
    transfers): de actieve club op de FotMob-spelerspagina, sinds een datum na
    de laatste Transfermarkt-transfer, wordt dan de huidige club. Enkel als
    die FotMob-ploeg bij een club in onze data hoort (of een FotMob-club is)."""
    from datetime import date

    from app.links import link_index

    index = link_index(con)
    tm_of = {int(f): int(p) for f, p in index["players"].items() if int(f) > 0 and int(p) < FOTMOB_ID_OFFSET}
    team_club = {int(t): int(c) for t, c in index["teams"].items()}
    clubs = {int(c): (n, crest, comp) for c, n, crest, comp in con.execute(
        "SELECT club_id, name, crest_url, domestic_competition_id FROM tm_clubs WHERE coalesce(name, '') <> ''"
    ).fetchall()} if "crest_url" in {r[0] for r in con.execute("DESCRIBE tm_clubs").fetchall()} else {
        int(c): (n, None, comp) for c, n, comp in con.execute(
            "SELECT club_id, name, domestic_competition_id FROM tm_clubs WHERE coalesce(name, '') <> ''"
        ).fetchall()}
    last_tm = dict(con.execute(
        "SELECT player_id, max(transfer_date) FROM tm_transfers WHERE transfer_date <= current_date GROUP BY 1"
    ).fetchall())
    current = dict(con.execute("SELECT player_id, current_club_id FROM tm_players").fetchall())
    today = date.today().isoformat()
    updates = []
    refresh_player_pages(con)
    if PAGES_TABLE not in {r[0] for r in con.execute("SHOW TABLES").fetchall()}:
        return 0
    for page_id, team, start in con.execute(
        f"SELECT page_id, team_id, team_start FROM {PAGES_TABLE} WHERE page_id IS NOT NULL AND team_id IS NOT NULL"
    ).fetchall():
        pid = tm_of.get(int(page_id))
        if not pid or not start or start > today:
            continue
        tm_last = last_tm.get(pid)
        if tm_last is not None and start <= str(tm_last)[:10]:
            continue  # Transfermarkt is even recent of recenter
        club = team_club.get(int(team))
        if club is None and (FOTMOB_ID_OFFSET + int(team)) in clubs:
            club = FOTMOB_ID_OFFSET + int(team)
        if club is None or club not in clubs or club == current.get(pid):
            continue
        name, crest, comp = clubs[club]
        if _RESERVE.search(name or ""):
            continue  # beloften/B-ploeg/satellietclub: dat toont "Speelt bij", hij blijft bij zijn club
        updates.append((club, name, crest, comp, f"{start[8:10]}/{start[5:7]}/{start[:4]}", pid))
    if updates:
        con.execute("CREATE OR REPLACE TEMP TABLE _fm_club(club BIGINT, name VARCHAR, crest VARCHAR, comp VARCHAR, joined VARCHAR, pid BIGINT)")
        con.executemany("INSERT INTO _fm_club VALUES (?, ?, ?, ?, ?, ?)", updates)
        con.execute(
            """
            UPDATE tm_players SET current_club_id = f.club, current_club_name = f.name,
                   current_club_crest_url = coalesce(f.crest, tm_players.current_club_crest_url),
                   current_club_domestic_competition_id = f.comp, joined = f.joined
            FROM _fm_club f WHERE tm_players.player_id = f.pid
            """
        )
    print(f"  Huidige club volgens FotMob (recentere overgang dan Transfermarkt): {len(updates):,} spelers")
    return len(updates)


def fill_player_info(con) -> None:
    """Lege spelersvelden aanvullen met de FotMob-spelerspagina: geboortedatum
    (en leeftijd), voorkeursvoet, lengte, nationaliteit, contracteinde en - als
    er nog geen is - de marktwaarde. Transfermarkt blijft voorrang hebben."""
    from app.links import link_index

    rows = _player_info_rows(con, link_index(con))
    con.execute("ALTER TABLE tm_players ADD COLUMN IF NOT EXISTS fotmob_fields VARCHAR")
    if not rows:
        print("  Spelersinfo FotMob: geen spelerspagina's gevonden")
        return
    con.register("_fm_info_raw", pd.DataFrame(rows, columns=[
        "linked_id", "fotmob_only_id", "json_id", "dob", "foot", "height", "country", "contract", "value", "day",
    ]))
    # Koppeling: eerst de huidige link, dan de FotMob-only-id, dan het id van bij het ophalen.
    con.execute(
        """
        CREATE OR REPLACE TEMP TABLE _fm_info AS
        WITH r AS (
            SELECT r.*, coalesce(r.linked_id, CASE WHEN o.player_id IS NOT NULL THEN r.fotmob_only_id END, r.json_id) AS target
            FROM _fm_info_raw r
            LEFT JOIN (SELECT DISTINCT player_id FROM tm_players) o ON o.player_id = r.fotmob_only_id
        )
        SELECT p.player_id, r.* EXCLUDE (linked_id, fotmob_only_id, json_id, target)
        FROM r JOIN tm_players p ON p.player_id = r.target
        QUALIFY row_number() OVER (PARTITION BY p.player_id ORDER BY r.linked_id IS NULL) = 1
        """
    )
    empty = {
        "date_of_birth": "nullif(trim(t.date_of_birth), '') IS NULL",
        "foot": "nullif(trim(t.foot), '') IS NULL",
        "height_in_cm": "t.height_in_cm IS NULL OR t.height_in_cm = 0",
        "country_of_citizenship": "nullif(trim(t.country_of_citizenship), '') IS NULL",
        "contract_expiration_date": "coalesce(nullif(trim(t.contract_expiration_date), ''), '-') = '-'",
        "market_value_in_eur": "t.market_value_in_eur IS NULL",
    }
    source = {"date_of_birth": "dob", "foot": "foot", "height_in_cm": "height",
              "country_of_citizenship": "country", "contract_expiration_date": "contract", "market_value_in_eur": "value"}
    counts = {}
    for field, col in source.items():
        extra = ""
        if field == "market_value_in_eur":
            extra = ", market_value_source = 'fotmob', market_value_date = f.day"
        counts[field] = con.execute(
            f"""
            UPDATE tm_players t SET {field} = f.{col}{extra},
                fotmob_fields = concat_ws(',', nullif(t.fotmob_fields, ''), '{field}')
            FROM _fm_info f
            WHERE f.player_id = t.player_id AND f.{col} IS NOT NULL AND ({empty[field]})
            """
        ).fetchone()[0]
    # Leeftijd bij een aangevulde geboortedatum.
    con.execute(
        """
        UPDATE tm_players SET age = date_diff('year', strptime(date_of_birth, '%d/%m/%Y'), current_date)
            - CASE WHEN strftime(strptime(date_of_birth, '%d/%m/%Y'), '%m%d') > strftime(current_date, '%m%d') THEN 1 ELSE 0 END
        WHERE contains(coalesce(fotmob_fields, ''), 'date_of_birth') AND try_strptime(date_of_birth, '%d/%m/%Y') IS NOT NULL
        """
    )
    labels = {"date_of_birth": "geboortedatum", "foot": "voet", "height_in_cm": "lengte",
              "country_of_citizenship": "nationaliteit", "contract_expiration_date": "contract",
              "market_value_in_eur": "marktwaarde"}
    print(f"  Spelersinfo FotMob ({len(rows):,} pagina's): "
          + ", ".join(f"{labels[k]} {v:,}" for k, v in counts.items()))


def main():
    from app.db import DB_PATH

    con = duckdb.connect(sys.argv[1] if len(sys.argv) > 1 else str(DB_PATH))
    try:
        con.execute("BEGIN")
        # Onbekende spelers hebben bij FotMob allemaal id 0: geen echte speler.
        for table in ("tm_appearances", "tm_players"):
            con.execute(f"DELETE FROM {table} WHERE player_id = ?", [FOTMOB_ID_OFFSET])
        apply(con)
        fill_market_values(con)
        fill_player_info(con)
        con.execute("COMMIT")
    finally:
        con.close()


if __name__ == "__main__":
    main()
