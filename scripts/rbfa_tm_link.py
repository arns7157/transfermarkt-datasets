"""
Koppelt RBFA-amateurspelers aan Transfermarkt-spelers (geboortedatum e.d.).

RBFA-spelers hebben geen id: enkel naam + ploeg. Transfermarkt (via
scripts/tm_be_amateur_birthdates.py -> data/raw/tm_be_amateur/players.csv
en squads.csv) geeft naam + club + seizoen + geboortedatum.

Werkwijze:
  1. Ploeg <-> TM-club: per RBFA-ploeg tellen hoeveel spelersnamen
     voorkomen in de recente TM-kern van elke club. De beste club wint als
     er genoeg overlap is en ze duidelijk beter is dan de tweede.
  2. Speler binnen gekoppelde ploeg: exacte naam (zonder accenten,
     streepjes, volgorde), dan voorletter + familienaam, dan bijna-gelijke
     schrijfwijze. Enkel bij precies één kandidaat.
  3. Rest (o.a. provinciale reeksen, die niet op Transfermarkt staan):
     exacte naam over alle TM-spelers, enkel als die naam bij één
     TM-speler hoort. Gemarkeerd als minder zeker.

Resultaat: tabellen rbfa_speler_tm en rbfa_team_tm in rbfa.duckdb. Wordt
automatisch gedraaid door scripts/rbfa_to_duckdb.py; los draaien geeft
enkel een rapport:

    python scripts/rbfa_tm_link.py [--tm-dir map] [--show-unmatched]
"""
from __future__ import annotations

import argparse
import csv
import difflib
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TM_DIR = ROOT / "data" / "raw" / "tm_be_amateur"
DB_PATH = ROOT / "data" / "rbfa.duckdb"

CURRENT_SEASON = 2026      # TM saison_id van het lopende seizoen (2026/27)
RECENT_SEASONS = 2         # kern van dit + vorig seizoen telt voor de clubkoppeling
MIN_OVERLAP = 3            # min. gemeenschappelijke namen voor een clubkoppeling
GLOBAL_MIN_LAST_SEASON = CURRENT_SEASON - 5  # naam-alleen: TM-speler recent actief

_PARTICLES = {"van", "de", "der", "den", "le", "la", "du", "des", "da", "di", "dos", "el", "ten", "ter", "t", "vd"}


def _norm_tokens(name: str) -> list[str]:
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = s.replace("’", "").replace("'", "").replace("`", "")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return s.split()


def name_keys(name: str) -> set[str]:
    """Exacte sleutels: aaneengeschreven (Van den Eynde == Vandeneynde) en
    gesorteerde tokens (voornaam/familienaam omgewisseld)."""
    t = _norm_tokens(name)
    if not t:
        return set()
    return {"".join(t), " ".join(sorted(t))}


def concat_key(name: str) -> str:
    return "".join(_norm_tokens(name))


def initial_key(name: str) -> str | None:
    """Voorletter + familienaam: 'Jean-Pierre Vandeneynde' -> 'j|vandeneynde'."""
    t = _norm_tokens(name)
    if len(t) < 2:
        return None
    return t[0][0] + "|" + "".join(t[1:])


# Transfermarkt-competitiecodes -> huidige RBFA-benaming (niveau).
TM_COMP_LABEL = {
    "BEL3": ("1e Afdeling", 1), "BE3V": ("1e Afdeling VV", 1), "BE3A": ("1e Afdeling ACFF", 1),
    "VFVA": ("2e Afdeling VV A", 2), "VFVB": ("2e Afdeling VV B", 2), "ACFF": ("2e Afdeling ACFF", 2),
    "BE5A": ("3e Afdeling VV A", 3), "BE5B": ("3e Afdeling VV B", 3),
}


# --- Transfermarkt inlezen -------------------------------------------------

def _clean(v):
    return None if v is None or str(v).strip().lower() in ("", "nan", "none", "null") else str(v).strip()


def load_tm(tm_dir: Path):
    players, squads = {}, []
    pf, sf = tm_dir / "players.csv", tm_dir / "squads.csv"
    if not pf.exists() or not sf.exists():
        return players, squads
    with open(pf, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            players[int(r["player_id"])] = r
    with open(sf, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["player_id"] and r["club_id"] and r["season"]:
                squads.append({"player_id": int(r["player_id"]), "club_id": int(r["club_id"]),
                               "club": r["club"], "season": int(r["season"]),
                               "competition": _clean(r.get("competition")),
                               "shirt_number": _clean(r.get("shirt_number")),
                               "previous_club": _clean(r.get("previous_club"))})
    return players, squads


# --- Koppeling ---------------------------------------------------------------

def compute(rbfa_players: list[dict], rbfa_teams: dict[int, str], tm_players: dict, tm_squads: list[dict]):
    """rbfa_players: [{speler_key, team_id, speler}]. Geeft (team_links, player_links)."""
    by_team: dict[int, list[dict]] = defaultdict(list)
    for p in rbfa_players:
        by_team[p["team_id"]].append(p)

    tm_name = {pid: p["name"] for pid, p in tm_players.items()}
    club_name = {}
    recent: dict[int, set[int]] = defaultdict(set)       # club -> spelers (recente seizoenen)
    for s in tm_squads:
        club_name.setdefault(s["club_id"], s["club"])
        if s["season"] > CURRENT_SEASON - RECENT_SEASONS:
            recent[s["club_id"]].add(s["player_id"])

    # sleutel -> TM-clubs (recent)
    key_clubs: dict[str, set[int]] = defaultdict(set)
    for cid, pids in recent.items():
        for pid in pids:
            for k in name_keys(tm_name.get(pid, "")):
                key_clubs[k].add(cid)

    # 1. ploeg <-> club
    cand = []
    for tid, plist in by_team.items():
        cnt: Counter = Counter()
        for p in plist:
            hit = set()
            for k in name_keys(p["speler"]):
                hit |= key_clubs.get(k, set())
            cnt.update(hit)
        if not cnt:
            continue
        (best, n1), *rest = cnt.most_common(2)
        n2 = rest[0][1] if rest else 0
        if n1 >= MIN_OVERLAP and n1 >= 2 * n2:
            cand.append((n1, tid, best))
    team_links: dict[int, dict] = {}
    used_clubs: set[int] = set()
    for n, tid, cid in sorted(cand, reverse=True):   # één TM-club per RBFA-ploeg, hoogste overlap eerst
        if cid in used_clubs:
            continue
        used_clubs.add(cid)
        team_links[tid] = {"team_id": tid, "tm_club_id": cid, "tm_club": club_name.get(cid), "overlap": n,
                           "spelers": len(by_team[tid])}

    # alle seizoenen per club (voor spelers binnen een gekoppelde ploeg mag de kern ook iets ouder zijn)
    club_all: dict[int, dict[int, int]] = defaultdict(dict)   # club -> speler -> laatste seizoen
    for s in tm_squads:
        d = club_all[s["club_id"]]
        d[s["player_id"]] = max(d.get(s["player_id"], 0), s["season"])

    links: dict[str, dict] = {}

    def add(p, pid, methode, zeker):
        links[p["speler_key"]] = {"speler_key": p["speler_key"], "team_id": p["team_id"], "tm_id": pid,
                                  "methode": methode, "zeker": zeker}

    # 2. binnen gekoppelde ploegen
    for tid, tl in team_links.items():
        pool = {pid: season for pid, season in club_all[tl["tm_club_id"]].items()
                if season > CURRENT_SEASON - 4}
        idx_exact: dict[str, set[int]] = defaultdict(set)
        idx_init: dict[str, set[int]] = defaultdict(set)
        for pid in pool:
            for k in name_keys(tm_name.get(pid, "")):
                idx_exact[k].add(pid)
            ik = initial_key(tm_name.get(pid, ""))
            if ik:
                idx_init[ik].add(pid)
        taken: set[int] = set()
        todo = []
        for p in by_team[tid]:
            hits = set().union(*(idx_exact.get(k, set()) for k in name_keys(p["speler"])))
            if len(hits) == 1:
                pid = next(iter(hits))
                add(p, pid, "club+naam", True)
                taken.add(pid)
            else:
                todo.append(p)
        rest = []
        for p in todo:
            ik = initial_key(p["speler"])
            hits = (idx_init.get(ik, set()) - taken) if ik else set()
            if len(hits) == 1:
                pid = next(iter(hits))
                add(p, pid, "club+voorletter", True)
                taken.add(pid)
            else:
                rest.append(p)
        for p in rest:
            ck = concat_key(p["speler"])
            if len(ck) < 6:
                continue
            scores = sorted(((difflib.SequenceMatcher(None, ck, concat_key(tm_name.get(pid, ""))).ratio(), pid)
                             for pid in pool if pid not in taken), reverse=True)
            if scores and scores[0][0] >= 0.88 and (len(scores) == 1 or scores[1][0] < scores[0][0] - 0.06):
                add(p, scores[0][1], "club+naam~", True)
                taken.add(scores[0][1])

    # 3. naam alleen, over alle TM-spelers
    glob: dict[str, set[int]] = defaultdict(set)
    for pid, p in tm_players.items():
        try:
            last = int(p.get("last_season") or 0)
        except ValueError:
            last = 0
        if last < GLOBAL_MIN_LAST_SEASON:
            continue
        for k in name_keys(p["name"]):
            glob[k].add(pid)
    # TM-spelers die al via hun club aan een RBFA-speler gekoppeld zijn, zijn een andere persoon
    # dan een naamgenoot elders. Staat een TM-speler dit seizoen nog bij een club zonder dat hij in
    # de RBFA-kern van die club zit, dan loopt Transfermarkt achter (transfer niet verwerkt): die
    # mag wel op naam gekoppeld worden.
    busy = {l["tm_id"] for l in links.values()}
    # een naam die bij meerdere RBFA-ploegen voorkomt (bv. Ousmane Camara) is niet eenduidig
    name_teams: dict[str, set[int]] = defaultdict(set)
    for p in rbfa_players:
        name_teams[" ".join(sorted(_norm_tokens(p["speler"])))].add(p["team_id"])
    for p in rbfa_players:
        if p["speler_key"] in links:
            continue
        toks = _norm_tokens(p["speler"])
        if len(toks) < 2 or len("".join(toks)) < 7:
            continue
        if len(name_teams[" ".join(sorted(toks))]) > 1:
            continue
        hits = set().union(*(glob.get(k, set()) for k in name_keys(p["speler"])))
        if len(hits) == 1 and not (hits & busy):
            add(p, next(iter(hits)), "naam", False)

    return team_links, links


def _to_int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def link(con, tm_dir: Path = TM_DIR, write: bool = True, verbose: bool = True):
    """Berekent de koppeling op een open rbfa-databank (met rbfa_spelers/rbfa_teams)."""
    tm_players, tm_squads = load_tm(tm_dir)
    rbfa_players = [
        {"speler_key": k, "team_id": int(t), "speler": n}
        for k, t, n in con.execute(
            "SELECT DISTINCT speler_key, team_id, speler FROM rbfa_spelers WHERE speler_key IS NOT NULL"
        ).fetchall()
    ]
    rbfa_teams = dict(con.execute("SELECT team_id, naam FROM rbfa_teams").fetchall())
    team_links, links = compute(rbfa_players, rbfa_teams, tm_players, tm_squads) if tm_players else ({}, {})

    rows = []
    for l in links.values():
        tp = tm_players.get(l["tm_id"], {})
        rows.append((l["speler_key"], l["team_id"], l["tm_id"], tp.get("name"), tp.get("date_of_birth") or None,
                     tp.get("nationality") or None, tp.get("position") or None, _to_int(tp.get("height_cm")),
                     tp.get("foot") or None, tp.get("profile_url") or None, l["methode"], l["zeker"]))
    if write:
        con.execute("DROP TABLE IF EXISTS rbfa_speler_tm")
        con.execute("""
            CREATE TABLE rbfa_speler_tm (speler_key VARCHAR, team_id BIGINT, tm_id BIGINT, tm_naam VARCHAR,
                geboortedatum DATE, nationaliteit VARCHAR, positie VARCHAR, lengte_cm INTEGER, voet VARCHAR,
                tm_url VARCHAR, methode VARCHAR, zeker BOOLEAN)
        """)
        if rows:
            con.executemany("INSERT INTO rbfa_speler_tm VALUES (?, ?, ?, ?, TRY_CAST(? AS DATE), ?, ?, ?, ?, ?, ?, ?)", rows)
        # loopbaan: alle TM-kernen (club x seizoen) van de gekoppelde spelers
        club_team = {t["tm_club_id"]: t["team_id"] for t in team_links.values()}
        wanted = {l["tm_id"] for l in links.values()}
        hist, seen = [], set()
        for sq in tm_squads:
            pid = sq["player_id"]
            if pid not in wanted or (pid, sq["season"], sq["club_id"]) in seen:
                continue
            seen.add((pid, sq["season"], sq["club_id"]))
            label, rang = TM_COMP_LABEL.get(sq["competition"] or "", (None, None))
            hist.append((pid, sq["season"], sq["club_id"], sq["club"], sq["competition"], label, rang,
                         _to_int(sq["shirt_number"]), sq["previous_club"], club_team.get(sq["club_id"])))
        con.execute("DROP TABLE IF EXISTS rbfa_tm_historiek")
        con.execute("""
            CREATE TABLE rbfa_tm_historiek (tm_id BIGINT, seizoen INTEGER, tm_club_id BIGINT, club VARCHAR,
                competitie VARCHAR, reeks VARCHAR, rang INTEGER, rugnummer INTEGER, vorige_club VARCHAR,
                rbfa_team_id BIGINT)
        """)
        if hist:
            con.executemany("INSERT INTO rbfa_tm_historiek VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", hist)
        con.execute("DROP TABLE IF EXISTS rbfa_team_tm")
        con.execute("CREATE TABLE rbfa_team_tm (team_id BIGINT, tm_club_id BIGINT, tm_club VARCHAR, overlap INTEGER)")
        if team_links:
            con.executemany("INSERT INTO rbfa_team_tm VALUES (?, ?, ?, ?)",
                            [(t["team_id"], t["tm_club_id"], t["tm_club"], t["overlap"]) for t in team_links.values()])
    if verbose:
        n = len(rbfa_players)
        m = Counter(l["methode"] for l in links.values())
        dob = sum(1 for r in rows if r[4])
        print(f"  TM-koppeling: {len(tm_players)} TM-spelers; {len(team_links)} ploegen gekoppeld; "
              f"{len(links)}/{n} spelers ({100 * len(links) / max(n, 1):.0f}%), {dob} met geboortedatum; "
              + ", ".join(f"{k}: {v}" for k, v in m.most_common()))
    return team_links, links, rows


def main(argv: list[str]) -> int:
    import duckdb

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tm-dir", type=Path, default=TM_DIR)
    ap.add_argument("--db", type=Path, default=DB_PATH)
    ap.add_argument("--show-unmatched", action="store_true", help="nationale ploegen zonder TM-club tonen")
    args = ap.parse_args(argv)

    src = duckdb.connect(str(args.db), read_only=True)
    con = duckdb.connect()
    for t in ("rbfa_spelers", "rbfa_teams", "rbfa_reeksen"):
        con.register("_df", src.execute(f"SELECT * FROM {t}").fetchdf())
        con.execute(f"CREATE TABLE {t} AS SELECT * FROM _df")
        con.unregister("_df")
    src.close()
    team_links, links, _ = link(con, args.tm_dir)

    print("\nPer niveau:")
    print(con.sql("""
        SELECT r.niveau, count(*) AS spelers, count(l.speler_key) AS gekoppeld,
               round(100.0 * count(l.speler_key) / count(*), 0) AS pct,
               count(*) FILTER (WHERE l.zeker) AS zeker
        FROM rbfa_spelers s JOIN rbfa_reeksen r USING (reeks_id)
        LEFT JOIN rbfa_speler_tm l USING (speler_key)
        GROUP BY ALL ORDER BY min(r.rang)
    """).fetchdf().to_string(index=False))
    if args.show_unmatched:
        print("\nPloegen in nationale reeksen zonder TM-club:")
        print(con.sql("""
            SELECT r.niveau, t.naam, t.team_id
            FROM rbfa_teams t JOIN rbfa_reeksen r USING (reeks_id)
            WHERE r.rang <= 3 AND t.team_id NOT IN (SELECT team_id FROM rbfa_team_tm)
            ORDER BY r.rang, t.naam
        """).fetchdf().to_string(index=False))
        print("\nGekoppelde ploegen:")
        print(con.sql("""
            SELECT t.naam, l.tm_club, l.overlap FROM rbfa_team_tm l JOIN rbfa_teams t USING (team_id) ORDER BY t.naam
        """).fetchdf().to_string(index=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
