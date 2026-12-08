#!/usr/bin/env python3
"""
Haalt de loopbaan van spelers op van hun openbare FotMob-spelerspagina, voor
spelers zonder transfers in de Transfermarkt-data (bv. Brazilië, MLS).

Per speler wordt enkel de historiek bewaard in data/Fotmob/players/<FotMob-id>.json:
loopbaan (clubs, periodes, huur, wedstrijden/goals), transfers met bedrag,
waardeverloop (schattingen die FotMob toont), contracteinde en blessure.

    python scripts/fotmob_fetch_players.py --limit 100          # test
    python scripts/fotmob_fetch_players.py --limit 100 --dry-run
    python scripts/fotmob_fetch_players.py --player-ids 580461   # 1 speler
    python scripts/fotmob_fetch_players.py --limit 1000 --by-value --pause 0

Rustig: 1 pagina per keer met een pauze ertussen. Bij een weigering (403/429)
of een pagina zonder gegevens (controlepagina) stopt het script meteen -
nooit omzeilen. Al opgehaalde spelers worden overgeslagen.
"""
import argparse
import gzip
import json
import random
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
OUT_DIR = ROOT / "data" / "Fotmob" / "players"
PAUSE_SECONDS = 1.5
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "text/html", "Accept-Encoding": "gzip"}
NEXT_DATA = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
KEEP = ("id", "name", "birthDate", "contractEnd", "primaryTeam", "injuryInformation",
        "careerHistory", "transfers", "marketValues",
        # versie 2: ook prijzen, vergelijking met de positie, posities, spelersinfo,
        # cijfers van dit seizoen, laatste wedstrijden en de lijst van seizoenen
        "trophies", "traits", "positionDescription", "playerInformation", "mainLeague",
        "statSeasons", "recentMatches")
# Uit firstSeasonStats (cijfers van dit seizoen) enkel de cijfers: de schotkaart en
# heatmap zijn groot en de schoten staan al in de wedstrijddata.
SEASON_STATS_KEEP = ("topStatCard", "statsSection")
VERSION = 2


class Stop(Exception):
    """FotMob weigert of toont een andere pagina: niet verder gaan."""


class NoProfile(Exception):
    """Gewone pagina, maar FotMob heeft (nog) geen profiel voor dit id."""


def fetch_player(fotmob_id: int) -> dict:
    req = urllib.request.Request(f"https://www.fotmob.com/players/{fotmob_id}", headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 429):
            raise Stop(f"HTTP {e.code} bij speler {fotmob_id}") from e
        raise
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    m = NEXT_DATA.search(raw.decode("utf-8", "replace"))
    props = ((json.loads(m.group(1)).get("props") or {}).get("pageProps")) if m else None
    if not isinstance(props, dict) or "data" not in props:
        raise Stop(f"onverwachte pagina voor {fotmob_id} (controlepagina?)")
    data = props["data"]
    if not isinstance(data, dict) or int(data.get("id") or 0) != fotmob_id:
        raise NoProfile(fotmob_id)
    out = {k: data.get(k) for k in KEEP}
    season = data.get("firstSeasonStats") or {}
    out["firstSeasonStats"] = {k: season.get(k) for k in SEASON_STATS_KEEP} if season else None
    out["version"] = VERSION
    out["fetched_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return out


MISSING = OUT_DIR / "_zonder_profiel.txt"


def _done(fotmob_id: int) -> bool:
    """Al opgehaald met de huidige versie (oudere bestanden worden opnieuw opgehaald)."""
    try:
        return json.loads((OUT_DIR / f"{fotmob_id}.json").read_text(encoding="utf-8")).get("version", 1) >= VERSION
    except (OSError, ValueError):
        return False


def _missing() -> set[int]:
    """FotMob-id's zonder profiel (niet opnieuw opvragen)."""
    try:
        return {int(x) for x in MISSING.read_text(encoding="utf-8").split()}
    except OSError:
        return set()


# Velden die de FotMob-spelerspagina kan aanvullen (zie fotmob_fill.fill_player_info).
GAPS_SQL = """
    player_id >= ? OR player_id NOT IN (SELECT player_id FROM tm_transfers)
    OR date_of_birth IS NULL OR foot IS NULL OR height_in_cm IS NULL
    OR market_value_in_eur IS NULL OR contract_expiration_date IS NULL
"""


def candidates(limit: int, seed: int, by_value: bool = False, gaps: bool = False,
               everyone: bool = False) -> list[tuple[int, int, str]]:
    """(FotMob-id, speler-id, competitie) van spelers zonder Transfermarkt-transfers,
    nog niet opgehaald: verdeeld over de competities (round robin), of met
    by_value de hoogste marktwaarde eerst."""
    from app.db import get_connection
    from app.fotmob_only import FOTMOB_ID_OFFSET
    from app.links import link_index

    con = get_connection()
    try:
        fotmob_of = {int(p): int(f) for f, p in link_index(con)["players"].items() if int(f) > 0}
        where = "current_club_id IS NOT NULL AND ? IS NOT NULL" if everyone else f"current_club_id IS NOT NULL AND ({GAPS_SQL})" if gaps else             "player_id < ? AND player_id NOT IN (SELECT player_id FROM tm_transfers)"
        rows = con.execute(
            f"""
            SELECT player_id, coalesce(current_club_domestic_competition_id, '-') FROM tm_players
            WHERE {where}
            ORDER BY market_value_in_eur DESC NULLS LAST, player_id
            """,
            [FOTMOB_ID_OFFSET],
        ).fetchall()
        # Spelers die enkel uit FotMob komen: id = offset + FotMob-id.
        fotmob_of.update({int(p): int(p) - FOTMOB_ID_OFFSET for p, _ in rows if int(p) >= FOTMOB_ID_OFFSET})
    finally:
        con.close()
    per_comp: dict[str, list] = {}
    skip = _missing()
    for pid, comp in rows:
        f = fotmob_of.get(int(pid))
        if f and f not in skip and not _done(f):
            per_comp.setdefault(comp, []).append((f, int(pid), comp))
    if by_value:
        ordered = [(f, int(pid), comp) for pid, comp in rows
                   if (f := fotmob_of.get(int(pid))) and f not in skip and not _done(f)]
        print(f"{len(ordered):,} kandidaten, hoogste marktwaarde eerst")
        return ordered[:limit]
    rng = random.Random(seed)
    for lst in per_comp.values():
        rng.shuffle(lst)
    picked, comps = [], sorted(per_comp, key=lambda c: -len(per_comp[c]))
    while len(picked) < limit and any(per_comp[c] for c in comps):
        for c in comps:
            if per_comp[c] and len(picked) < limit:
                picked.append(per_comp[c].pop())
    print(f"{sum(len(v) for v in per_comp.values()) + len(picked):,} kandidaten in {len(comps)} competities")
    return picked


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--by-value", action="store_true", help="hoogste marktwaarde eerst")
    parser.add_argument("--pause", type=float, default=PAUSE_SECONDS, help="seconden tussen 2 pagina's")
    parser.add_argument("--player-ids", help="enkel deze spelers (Transfermarkt-id's, kommagescheiden)")
    parser.add_argument("--gaps", action="store_true",
                        help="alle spelers met een leeg veld dat FotMob kan aanvullen (transfers, geboortedatum, "
                             "voet, lengte, marktwaarde, contract), ook spelers die enkel uit FotMob komen")
    parser.add_argument("--all", action="store_true",
                        help="alle spelers met een huidige club (seizoensstatistieken van de spelerspagina), "
                             "hoogste marktwaarde eerst")
    args = parser.parse_args()

    if args.player_ids:
        from app.db import get_connection
        from app.links import fotmob_id_of

        con = get_connection()
        try:
            todo = [(fotmob_id_of(con, int(p)), int(p), "-") for p in args.player_ids.split(",")]
        finally:
            con.close()
        todo = [t for t in todo if t[0]]
    else:
        todo = candidates(args.limit, args.seed, args.by_value or args.gaps or args.all, args.gaps, args.all)
    print(f"{len(todo)} spelers ophalen", flush=True)
    if args.dry_run:
        for t in todo[:20]:
            print(" ", t)
        return 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    done = failed = no_profile = 0
    missing = _missing()
    for i, (fotmob_id, player_id, comp) in enumerate(todo, 1):
        if i > 1 and args.pause > 0:
            time.sleep(args.pause)
        try:
            data = fetch_player(fotmob_id)
        except NoProfile:
            no_profile += 1
            missing.add(fotmob_id)
            MISSING.write_text("\n".join(map(str, sorted(missing))), encoding="utf-8")
            continue
        except Stop as e:
            print(f"GESTOPT na {done} spelers: {e}", flush=True)
            return 1
        except Exception as e:  # netwerkfout bij 1 speler: overslaan
            failed += 1
            print(f"  [{i}] {fotmob_id}: fout {e}", flush=True)
            if failed >= 5:
                print("GESTOPT: 5 fouten", flush=True)
                return 1
            continue
        data["player_id"] = player_id
        (OUT_DIR / f"{fotmob_id}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        done += 1
        if i % 50 == 0:
            print(f"  {i}/{len(todo)} {datetime.now():%H:%M:%S}", flush=True)
    print(f"KLAAR: {done} opgehaald, {no_profile} zonder profiel bij FotMob, {failed} mislukt", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
