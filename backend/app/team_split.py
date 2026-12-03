"""
Cijfers per ploeg voor de lijsten (Spelers zoeken, Potentie):

- first: het eerste elftal van de club waar hij ingeschreven is (clubvoetbal:
  competitie, beker, Europees - geen jeugd of interlands);
- alt:   de andere ploeg waar hij de meeste minuten maakte (B-ploeg,
  satellietclub, U21/U19), getoond als je over de rij hovert;
- other_matches: alle wedstrijden die niet in "first" zitten.

Enkel wedstrijden sinds hij bij zijn huidige club kwam ("bij club sinds")
tellen, zodat een zomertransfer niet als "speelt elders" verschijnt.
"""
from app.competition_filters import NATIONAL_AND_YOUTH_IDS, YOUTH_TIERS
from app.fotmob_only import FOTMOB_ID_OFFSET
from app.match_log import _tm_competition_name
from app.seasons import season_start_sql

_TIER_NL = {
    "First Tier": "1e", "Second Tier": "2e", "Third Tier": "3e", "Fourth Tier": "4e",
    "Fifth Tier": "5e", "Sixth Tier": "6e", "Youth league": "jeugd", "Reserve league": "beloften",
}

# Interlands (geen club): wel in other_matches, nooit als "alt".
_NATIONAL_IDS = tuple(i for i in NATIONAL_AND_YOUTH_IDS if i != "19YL")


def _kind_sql() -> str:
    youth_tiers = ", ".join(f"'{t}'" for t in YOUTH_TIERS)
    national = ", ".join(f"'{i}'" for i in _NATIONAL_IDS)
    return f"""
        CASE
            WHEN a.competition_id IN ({national}) OR regexp_matches(a.competition_id, '^(WMQ|EMQ)') THEN 'national'
            WHEN coalesce(co.tier, '') IN ({youth_tiers}) OR a.competition_id = '19YL' THEN 'youth'
            ELSE 'senior'
        END
    """


# Voor de server-side sortering van Spelers zoeken: eerste-elftalcijfers dit seizoen.
def first_team_season_sql() -> str:
    return f"""
    season_stats AS (
        SELECT a.player_id,
               count(*) FILTER (WHERE first_team) AS season_matches,
               sum(a.minutes_played) FILTER (WHERE first_team) AS season_minutes,
               sum(a.goals) FILTER (WHERE first_team) AS season_goals,
               sum(a.assists) FILTER (WHERE first_team) AS season_assists,
               count(*) FILTER (WHERE NOT first_team) AS season_other_matches
        FROM (
            SELECT a.*, ({_kind_sql()}) = 'senior' AND a.player_club_id = p.current_club_id AS first_team
            FROM tm_appearances a
            JOIN tm_players p ON p.player_id = a.player_id
            LEFT JOIN tm_competitions co ON co.competition_id = a.competition_id
            WHERE coalesce(a.minutes_played, 0) > 0
              -- het seizoen begint niet in elke competitie tegelijk (zie app/seasons.py)
              AND a.date >= {season_start_sql('p.current_club_domestic_competition_id')}
              AND a.date >= coalesce(try_strptime(trim(p.joined), '%d/%m/%Y')::DATE, DATE '1900-01-01')
        ) a
        GROUP BY a.player_id
    )
    """


_KIND_ORDER = {"first": 0, "senior": 1, "youth": 2, "national": 3}


def team_breakdown(con, player_id: int, since) -> list[dict]:
    """Alle ploegen + competities van 1 speler vanaf `since` (uitklaprij in de
    lijsten): eerste elftal, B-ploeg/satellietclub, jeugd en nationale ploeg."""
    rows = con.execute(
        f"""
        WITH apps AS (
            SELECT a.player_club_id, a.competition_id, a.minutes_played AS m,
                   coalesce(a.goals, 0) AS g, coalesce(a.assists, 0) AS x,
                   coalesce(a.yellow_cards, 0) AS yc, coalesce(a.red_cards, 0) AS rc,
                   ({_kind_sql()}) AS kind, p.current_club_id
            FROM tm_appearances a
            JOIN tm_players p ON p.player_id = a.player_id
            LEFT JOIN tm_competitions co ON co.competition_id = a.competition_id
            WHERE a.player_id = ? AND coalesce(a.minutes_played, 0) > 0 AND a.date >= ?::DATE
        ), grouped AS (
            SELECT player_club_id, competition_id,
                   CASE WHEN any_value(kind) = 'senior' AND player_club_id = any_value(current_club_id)
                        THEN 'first' ELSE any_value(kind) END AS kind,
                   count(*) AS matches, sum(m) AS minutes, sum(g) AS goals, sum(x) AS assists,
                   sum(yc) AS yellow, sum(rc) AS red
            FROM apps GROUP BY 1, 2
        ), club_names AS (
            SELECT club_id, arg_min(name, prio) AS name, arg_min(crest_url, prio) AS crest FROM (
                SELECT club_id, name, crest_url, 1 AS prio FROM tm_clubs
                UNION ALL SELECT home_club_id, home_club_name, NULL, 2 FROM tm_games
                UNION ALL SELECT away_club_id, away_club_name, NULL, 2 FROM tm_games
                -- ploegen zonder Transfermarkt-club (aangevuld uit FotMob)
                UNION ALL SELECT {FOTMOB_ID_OFFSET} + home_id, home_name,
                    'https://images.fotmob.com/image_resources/logo/teamlogo/' || home_id::BIGINT || '_small.png', 4 FROM matches
                UNION ALL SELECT {FOTMOB_ID_OFFSET} + away_id, away_name,
                    'https://images.fotmob.com/image_resources/logo/teamlogo/' || away_id::BIGINT || '_small.png', 4 FROM matches
                UNION ALL
                SELECT TRY_CAST(regexp_extract(to_club_crest_url, '/wappen/[a-zA-Z0-9]+/(\\d+)', 1) AS BIGINT),
                       to_club_name, to_club_crest_url, 3
                FROM tm_transfers
                WHERE to_club_crest_url IS NOT NULL AND to_club_name NOT LIKE '{{%'
            ) WHERE club_id IN (SELECT player_club_id FROM grouped) AND name IS NOT NULL GROUP BY club_id
        )
        SELECT g.player_club_id, n.name, n.crest, g.kind, g.competition_id, c.name, c.tier, c.logo_url,
               c.flag_url, g.matches, g.minutes, g.goals, g.assists, g.yellow, g.red
        FROM grouped g
        LEFT JOIN club_names n ON n.club_id = g.player_club_id
        LEFT JOIN tm_competitions c ON c.competition_id = g.competition_id
        """,
        [int(player_id), str(since)[:10]],
    ).fetchall()
    player = con.execute(
        "SELECT current_club_name, country_of_citizenship, country_of_citizenship_flag_url FROM tm_players WHERE player_id = ?",
        [int(player_id)],
    ).fetchone() or (None, None, None)
    current_club, country, country_flag = player

    def fallback_name(kind, comp_id):
        if kind == "national":
            age = next((a for a in ("U17", "U18", "U19", "U20", "U21", "U23") if a[1:] in str(comp_id)), "")
            return f"{country or 'Nationale ploeg'}{' ' + age if age else ''}"
        if kind == "youth" and current_club:
            return f"{current_club} (jeugd)"
        return "Onbekende ploeg"

    out = []
    for (club_id, name, crest, kind, comp_id, comp, tier, logo, flag, m, mins, g, a, yc, rc) in rows:
        if kind == "national":
            # nationale ploeg: altijd land (+ leeftijdsgroep) en de landvlag
            name, crest = fallback_name(kind, comp_id), country_flag
        if comp is None:
            comp = _tm_competition_name(comp_id, None)
        out.append({
            "club_id": int(club_id) if club_id is not None else None,
            "club_name": name or fallback_name(kind, comp_id),
            "club_crest_url": crest
            or (f"https://tmssl.akamaized.net/images/wappen/tiny/{int(club_id)}.png" if club_id is not None else None),
            "kind": kind,  # first | senior (B-ploeg/satelliet) | youth | national
            "competition_id": comp_id,
            "competition_name": comp,
            "competition_tier": _TIER_NL.get(tier),  # enkel voor competities (1e, 2e, ...)
            "competition_logo_url": logo,
            "competition_flag_url": flag,
            "matches": int(m),
            "minutes": int(mins or 0),
            "goals": int(g or 0),
            "assists": int(a or 0),
            "yellow_cards": int(yc or 0),
            "red_cards": int(rc or 0),
        })
    out.sort(key=lambda r: (_KIND_ORDER.get(r["kind"], 9), r["club_name"] or "", -r["minutes"]))
    return out


def team_split(con, player_ids, since) -> dict:
    """player_id -> {"first": {...}, "alt": {...} | None, "other_matches": n} vanaf `since`."""
    ids = [int(p) for p in player_ids if p is not None]
    if not ids:
        return {}
    rows = con.execute(
        f"""
        WITH apps AS (
            SELECT a.player_id, a.player_club_id, a.competition_id, a.minutes_played AS m,
                   coalesce(a.goals, 0) AS g, coalesce(a.assists, 0) AS x,
                   ({_kind_sql()}) AS kind, p.current_club_id
            FROM tm_appearances a
            JOIN tm_players p ON p.player_id = a.player_id
            LEFT JOIN tm_competitions co ON co.competition_id = a.competition_id
            WHERE a.player_id IN (SELECT unnest(?::BIGINT[]))
              AND coalesce(a.minutes_played, 0) > 0
              AND a.date >= ?::DATE
              AND a.date >= coalesce(try_strptime(trim(p.joined), '%d/%m/%Y')::DATE, DATE '1900-01-01')
        ), flagged AS (
            SELECT *, kind = 'senior' AND player_club_id = current_club_id AS first_team FROM apps
        ), per_team AS (
            SELECT player_id, player_club_id, any_value(kind) AS kind, mode(competition_id) AS competition_id,
                   count(*) AS matches, sum(m) AS minutes, sum(g) AS goals, sum(x) AS assists
            FROM flagged WHERE NOT first_team AND kind <> 'national'
            GROUP BY 1, 2
        ), ranked AS (
            -- B-ploeg/satellietclub (seniorenvoetbal) gaat voor op een jeugdploeg,
            -- daarbinnen de ploeg met de meeste minuten.
            SELECT *, row_number() OVER (
                PARTITION BY player_id ORDER BY (kind = 'senior') DESC, minutes DESC
            ) AS rn
            FROM per_team
        ), alt AS (
            SELECT player_id, player_club_id AS club_id, kind, competition_id, matches, minutes, goals, assists
            FROM ranked WHERE rn = 1
        ), first AS (
            SELECT player_id,
                   count(*) FILTER (WHERE first_team) AS matches,
                   coalesce(sum(m) FILTER (WHERE first_team), 0) AS minutes,
                   coalesce(sum(g) FILTER (WHERE first_team), 0) AS goals,
                   coalesce(sum(x) FILTER (WHERE first_team), 0) AS assists,
                   count(*) FILTER (WHERE NOT first_team) AS other
            FROM flagged GROUP BY 1
        ), club_names AS (
            -- volgorde = voorkeur: clubtabel, wedstrijden, dan transfers (via de
            -- club_id in het logo - zo ook jeugdploegen als "Salzburg U19").
            SELECT club_id, arg_min(name, prio) AS name, arg_min(crest_url, prio) AS crest FROM (
                SELECT club_id, name, crest_url, 1 AS prio FROM tm_clubs
                UNION ALL SELECT home_club_id, home_club_name, NULL, 2 FROM tm_games
                UNION ALL SELECT away_club_id, away_club_name, NULL, 2 FROM tm_games
                -- ploegen zonder Transfermarkt-club (aangevuld uit FotMob)
                UNION ALL SELECT {FOTMOB_ID_OFFSET} + home_id, home_name,
                    'https://images.fotmob.com/image_resources/logo/teamlogo/' || home_id::BIGINT || '_small.png', 4 FROM matches
                UNION ALL SELECT {FOTMOB_ID_OFFSET} + away_id, away_name,
                    'https://images.fotmob.com/image_resources/logo/teamlogo/' || away_id::BIGINT || '_small.png', 4 FROM matches
                UNION ALL
                SELECT TRY_CAST(regexp_extract(to_club_crest_url, '/wappen/[a-zA-Z0-9]+/(\\d+)', 1) AS BIGINT),
                       to_club_name, to_club_crest_url, 3
                FROM tm_transfers
                WHERE to_club_crest_url IS NOT NULL AND to_club_name NOT LIKE '{{%'
            ) WHERE club_id IN (SELECT club_id FROM alt) AND name IS NOT NULL GROUP BY club_id
        )
        SELECT f.player_id, f.matches, f.minutes, f.goals, f.assists, f.other,
               al.club_id, n.name, n.crest, al.kind, coalesce(c.name, al.competition_id), c.tier, c.logo_url, c.flag_url,
               al.matches, al.minutes, al.goals, al.assists
        FROM first f
        LEFT JOIN alt al ON al.player_id = f.player_id
        LEFT JOIN club_names n ON n.club_id = al.club_id
        LEFT JOIN tm_competitions c ON c.competition_id = al.competition_id
        """,
        [ids, str(since)[:10]],
    ).fetchall()

    out = {}
    for (pid, f_m, f_min, f_g, f_a, other, club_id, name, crest, kind, comp, tier, logo, flag,
         a_m, a_min, a_g, a_a) in rows:
        alt = None
        if club_id is not None and a_m:
            alt = {
                "club_id": int(club_id),
                "name": name or "Andere ploeg",
                "crest_url": crest or f"https://tmssl.akamaized.net/images/wappen/tiny/{int(club_id)}.png",
                "kind": kind,  # senior (B-ploeg/satellietclub) of youth
                # code -> naam voor competities buiten tm_competitions (19YL = UEFA Youth League)
                "competition_name": _tm_competition_name(comp, None),
                "competition_tier": _TIER_NL.get(tier, tier),
                "competition_logo_url": logo,
                "competition_flag_url": flag,
                "matches": int(a_m),
                "minutes": int(a_min or 0),
                "goals": int(a_g or 0),
                "assists": int(a_a or 0),
            }
        out[int(pid)] = {
            "first": {"matches": int(f_m), "minutes": int(f_min), "goals": int(f_g), "assists": int(f_a)},
            "alt": alt,
            "other_matches": int(other),
        }
    return out
