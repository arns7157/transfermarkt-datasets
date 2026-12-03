"""
Sportieve gegevens per Transfermarkt-club uit de FotMob-data: plaats in de
stand, W/G/V, doelsaldo, punten, vorm (laatste uitslagen), wedstrijden en
teamstatistieken. De koppeling club -> FotMob-team gebeurt via gedeelde
spelers (betrouwbaar, zie routers/fotmob.py) met naammatching als terugval.
Alles wordt 1 keer per database-versie berekend (gecachet op mtime).
"""
import re

from app.db import DB_PATH
from app.routers.fotmob import _club_team_map, _competition_images, _core_tokens, _current_leagues, _label, _tokens

_SEASON = re.compile(r"-(\d{4})(?:-(\d{4}))?$")

# Teamstatistieken (FotMob-leaderboards) met Nederlandse naam; False = lager is beter.
TEAM_STATS = {
    "goals_team_match": ("Goals per wedstrijd", True),
    "goals_conceded_team_match": ("Tegengoals per wedstrijd", False),
    "expected_goals_team": ("xG", True),
    "expected_goals_conceded_team": ("xG tegen", False),
    "_xg_diff_team": ("xG-saldo", True),
    "possession_percentage_team": ("Balbezit %", True),
    "clean_sheet_team": ("Clean sheets", True),
    "big_chance_team": ("Grote kansen", True),
    "big_chance_missed_team": ("Gemiste grote kansen", False),
    "ontarget_scoring_att_team": ("Schoten op doel", True),
    "touches_in_opp_box_team": ("Balcontacten in de 16", True),
    "accurate_pass_team": ("Geslaagde passes", True),
    "accurate_long_balls_team": ("Geslaagde lange ballen", True),
    "accurate_cross_team": ("Geslaagde voorzetten", True),
    "corner_taken_team": ("Corners", True),
    "_set_piece_goals_team": ("Goals uit stilstaande fasen", True),
    "_set_piece_goals_conceded_team": ("Tegengoals uit stilstaande fasen", False),
    "total_tackle_team": ("Tackles", True),
    "interception_team": ("Onderscheppingen", True),
    "effective_clearance_team": ("Ontzettingen", True),
    "poss_won_att_3rd_team": ("Balwinst op helft tegenstander", True),
    "saves_team": ("Reddingen", True),
    "penalty_won_team": ("Strafschoppen gekregen", True),
    "penalty_conceded_team": ("Strafschoppen tegen", False),
    "fk_foul_lost_team": ("Fouten", False),
    "total_yel_card_team": ("Gele kaarten", False),
    "total_red_card_team": ("Rode kaarten", False),
    "rating_team": ("Gemiddeld rapportcijfer", True),
    "home_attendance_team": ("Gem. toeschouwers thuis", True),
}


# Nagekeken in de data: bij deze statistieken is FotMob's plaats 1 de hoogste waarde.
_RANK_HIGHEST_IS_WORST = {
    "big_chance_missed_team", "fk_foul_lost_team", "penalty_conceded_team",
    "total_yel_card_team", "total_red_card_team",
}


_PHASES = ("apertura", "clausura")


def _group_score(league_key: str, group, group_sizes: dict) -> tuple:
    """Hoe 'hoofd'-tabel een groep is: geen groep > huidige fase > grootte."""
    if group is None:
        return (2, 0)
    lk, g = league_key.lower(), str(group).lower()
    phase = next((p for p in _PHASES if p in lk), None)
    in_phase = 1 if phase and phase in g else 0
    return (in_phase, group_sizes.get((league_key, group), 0))


def _season_rank(league_key: str) -> tuple:
    """Nieuwer seizoen = hoger; binnen 1 seizoen Clausura na Apertura."""
    m = _SEASON.search(league_key)
    lk = league_key.lower()
    phase = 2 if "_clausura-" in lk else 1 if "_apertura-" in lk else 0
    return (int(m.group(2) or m.group(1)), phase) if m else (0, 0)


_cache: dict = {"mtime": None}


def _build(con) -> dict:
    # 1. Transfermarkt-club -> FotMob-team (spelers, anders naam).
    club_team = dict(_club_team_map(con))
    # Naam-terugval (zelfde regels als routers/fotmob._match_team), met de
    # teamlijst 1 keer geladen i.p.v. per club.
    teams = [
        (int(tid), _tokens(name), _core_tokens(name))
        for tid, name in con.execute(
            "SELECT DISTINCT team_id, name FROM teams WHERE NOT starts_with(league_key, 'INTL_') AND name IS NOT NULL"
        ).fetchall()
    ]
    for club_id, name in con.execute("SELECT club_id, name FROM tm_clubs WHERE name IS NOT NULL").fetchall():
        if int(club_id) in club_team:
            continue
        target = _tokens(name)
        subset = [(tid, len(target - tok)) for tid, tok, _ in teams if tok and tok <= target]
        ids = set()
        if subset:
            best = min(extra for _, extra in subset)
            ids = {tid for tid, extra in subset if extra == best}
        if len(ids) != 1:
            core = _core_tokens(name)
            ids = {tid for tid, _, c in teams if c == core}
        if len(ids) == 1:
            club_team[int(club_id)] = ids.pop()

    # 2. Stand: per team de meest recente binnenlandse competitie.
    # Veel (vooral Amerikaanse) competities hebben meerdere tabellen tegelijk
    # (Apertura/Clausura, conferences, reguliere fase + play-offs). Voorkeur:
    # geen groep > groep van de huidige fase (uit de mapnaam) > grootste tabel.
    group_sizes = {
        (lk, g): n
        for lk, g, n in con.execute(
            "SELECT league_key, group_name, count(*) FROM standings GROUP BY 1, 2"
        ).fetchall()
    }
    # Enkel lopende competities: een vorig seizoen is geen huidige stand.
    current = _current_leagues(con)
    standing = {}
    for row in con.execute(
        """
        SELECT league_key, group_name, team_id, name, idx, played, wins, draws, losses,
               scores_str, goal_con_diff, pts
        FROM standings WHERE NOT starts_with(league_key, 'INTL_') AND league_key NOT LIKE '%Cup%' AND league_key NOT LIKE '%Copa%'
        """
    ).fetchall():
        league_key, group, team_id = row[0], row[1], int(row[2])
        if league_key not in current:
            continue
        best = standing.get(team_id)
        key = (_season_rank(league_key), _group_score(league_key, group, group_sizes))
        if best and best["_key"] >= key:
            continue
        gf, ga = (row[9] or "-").split("-") if row[9] and "-" in row[9] else (None, None)
        standing[team_id] = {
            "_key": key,
            "league_key": league_key,
            "league_label": _label(league_key),
            "group": group,
            "fm_team_id": team_id,
            "fm_name": row[3],
            "position": row[4],
            "played": row[5],
            "wins": row[6],
            "draws": row[7],
            "losses": row[8],
            "goals_for": int(gf) if gf and gf.strip().isdigit() else None,
            "goals_against": int(ga) if ga and ga.strip().isdigit() else None,
            "goal_diff": row[10],
            "points": row[11],
        }
    league_sizes = dict(
        con.execute("SELECT league_key, count(*) FROM standings GROUP BY league_key").fetchall()
    )
    for s in standing.values():
        s["league_size"] = league_sizes.get(s["league_key"])
        s.update({f"league_{k}": v for k, v in _competition_images(s["league_key"]).items()})

    # 3. Vorm: laatste uitslagen over alle competities (competitie, beker, Europees).
    form: dict[int, list] = {}
    form_matches: dict[int, list] = {}
    # Enkel lopende competities (zoals voor de vorige seizoenen erbij kwamen):
    # een uitslag van vorig seizoen is geen huidige vorm.
    con.execute("CREATE OR REPLACE TEMP TABLE _current_leagues AS SELECT unnest(?::VARCHAR[]) AS league_key", [sorted(current)])
    for team_id, result, league_key, match_id, title in con.execute(
        r"""
        WITH played AS (
            SELECT league_key, match_id, home_name || ' ' || score || ' ' || away_name AS title, date, home_id AS team_id,
                   TRY_CAST(split_part(score, ' - ', 1) AS INT) AS gf, TRY_CAST(split_part(score, ' - ', 2) AS INT) AS ga
            FROM matches WHERE finished AND league_key IN (SELECT league_key FROM _current_leagues)
            UNION ALL
            SELECT league_key, match_id, home_name || ' ' || score || ' ' || away_name, date, away_id, TRY_CAST(split_part(score, ' - ', 2) AS INT), TRY_CAST(split_part(score, ' - ', 1) AS INT)
            FROM matches WHERE finished AND league_key IN (SELECT league_key FROM _current_leagues)
        ), ranked AS (
            SELECT *, row_number() OVER (PARTITION BY team_id ORDER BY date DESC) AS rn
            FROM played WHERE gf IS NOT NULL AND ga IS NOT NULL
        )
        SELECT team_id, CASE WHEN gf > ga THEN 'W' WHEN gf = ga THEN 'D' ELSE 'L' END,
               league_key, match_id, title
        FROM ranked WHERE rn <= 5 ORDER BY team_id, date
        """
    ).fetchall():
        form.setdefault(int(team_id), []).append(result)
        form_matches.setdefault(int(team_id), []).append(
            {"league_key": league_key, "match_id": int(match_id), "title": title}
        )

    # 4. Competitie (Transfermarkt) -> FotMob-competitie: waar de meeste clubs in de stand staan.
    comp_league: dict[str, str] = {}
    counts: dict[str, dict] = {}
    for club_id, comp in con.execute(
        "SELECT club_id, domestic_competition_id FROM tm_clubs WHERE domestic_competition_id IS NOT NULL"
    ).fetchall():
        team = club_team.get(int(club_id))
        s = standing.get(team) if team else None
        if s:
            bucket = counts.setdefault(comp, {})
            bucket[s["league_key"]] = bucket.get(s["league_key"], 0) + 1
    comp_sizes = dict(
        con.execute(
            "SELECT domestic_competition_id, count(*) FROM tm_clubs WHERE name IS NOT NULL AND name <> '' GROUP BY 1"
        ).fetchall()
    )
    for comp, bucket in counts.items():
        league_key, n = max(bucket.items(), key=lambda kv: (kv[1], _season_rank(kv[0])))
        # Minstens de helft van de clubs: anders is het een competitie die FotMob
        # niet heeft, met enkel een paar (gedegradeerde) clubs in een andere reeks.
        if n >= 0.5 * comp_sizes.get(comp, n):
            comp_league[comp] = league_key

    return {
        "club_team": club_team, "standing": standing, "form": form, "form_matches": form_matches,
        "comp_league": comp_league,
    }


def club_fotmob_data(con) -> dict:
    mtime = DB_PATH.stat().st_mtime
    if _cache.get("mtime") != mtime:
        _cache.update(_build(con))
        _cache["mtime"] = mtime
    return _cache


def club_sport(con, club_id) -> dict | None:
    """Stand + vorm van 1 Transfermarkt-club (None als niet gekoppeld)."""
    data = club_fotmob_data(con)
    team = data["club_team"].get(int(club_id)) if club_id is not None else None
    return None if team is None else team_sport(con, team)


def team_sport(con, team: int) -> dict:
    """Stand + vorm van 1 FotMob-ploeg."""
    data = club_fotmob_data(con)
    s = data["standing"].get(team)
    out = {k: v for k, v in (s or {}).items() if not k.startswith("_")}
    out["fm_team_id"] = team
    out["form"] = data["form"].get(team, [])
    out["form_matches"] = data["form_matches"].get(team, [])
    return out


def competition_league(con, competition_id: str) -> str | None:
    return club_fotmob_data(con)["comp_league"].get(competition_id)


def team_stats(con, league_key: str, team_id: int) -> list[dict]:
    """Teamstatistieken van een club in zijn competitie, met plaats in de rangschikking."""
    rows = con.execute(
        """
        SELECT stat_key, value, rank, (SELECT count(*) FROM leaderboard_team_stats t2
                                        WHERE t2.league_key = t.league_key AND t2.stat_key = t.stat_key) AS total
        FROM leaderboard_team_stats t WHERE league_key = ? AND team_id = ?
        """,
        [league_key, team_id],
    ).fetchall()
    out = []
    for key, value, rank, total in rows:
        if key not in TEAM_STATS:
            continue
        label, higher_better = TEAM_STATS[key]
        # Plaats waarbij 1 = beste van de competitie. FotMob doet dat al voor
        # tegengoals/xG tegen (1 = minst), maar bij kaarten, fouten, gemiste
        # kansen en strafschoppen tegen is zijn 1 de hoogste waarde (= slechtste).
        good = total - rank + 1 if key in _RANK_HIGHEST_IS_WORST and rank and total else rank
        out.append({
            "key": key, "label": label, "value": value, "rank": good, "total": total, "higher_better": higher_better,
        })
    order = list(TEAM_STATS)
    return sorted(out, key=lambda r: order.index(r["key"]))
