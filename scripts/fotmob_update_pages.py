#!/usr/bin/env python3
"""
Werkt alle lopende FotMob-competities bij (stand, programma, uitslagen en de
nieuwe afgelopen wedstrijden) via de openbare FotMob-pagina's - de API van
FotMob geeft sinds december 2026 401, dus fotmob_update.py werkt niet meer.

    python scripts/fotmob_update_pages.py --dry-run   # lijst tonen
    python scripts/fotmob_update_pages.py             # alles bijwerken
    python scripts/fotmob_update_pages.py --only NIR_Premiership,Premier_League

Lopend = de nieuwste map per competitie (de vorige seizoenen uit
data/Fotmob/_vorige_seizoenen.txt tellen niet). Al opgehaalde, afgelopen
wedstrijden worden overgeslagen. Bij een weigering stopt alles meteen.
Daarna inlezen per map: fotmob_to_duckdb.refresh_league(<map>, <db>); de
gewijzigde mappen staan in data/Fotmob/_bijgewerkt.txt.
"""
import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fotmob_fetch_past_season import FOTMOB_DIR, fetch_season  # noqa: E402
from fotmob_fetch_past_seasons import past_folders  # noqa: E402

SEASON = re.compile(r"^(.+?)-(\d{4})(?:-(\d{4}))?$")
DONE_FILE = FOTMOB_DIR / "_bijgewerkt.txt"


def current_leagues() -> list[dict]:
    """Nieuwste map per competitie, met FotMob-id, sleutel en seizoen."""
    past = set(past_folders())
    newest: dict[str, tuple] = {}
    for folder in FOTMOB_DIR.iterdir():
        m = SEASON.match(folder.name)
        if not m or folder.name in past or not (folder / "details.json").exists():
            continue
        try:
            details = json.loads((folder / "details.json").read_text(encoding="utf-8")) or {}
        except (OSError, ValueError):
            continue
        if not details.get("id"):
            continue
        season = str(details.get("selectedSeason") or "").replace("/", "-")
        _, _, phase = season.partition(" - ")
        key = m.group(1).removesuffix("_" + phase.strip().replace(" ", "_")) if phase else m.group(1)
        rank = (int(m.group(3) or m.group(2)), int(m.group(2)), phase)
        base = re.sub(r"_(Apertura|Clausura)$", "", key)
        if base not in newest or rank > newest[base][0]:
            newest[base] = (rank, {"id": int(details["id"]), "key": key, "season": season, "folder": folder.name})
    return [v[1] for v in newest.values()]


def last_activity(folder: str) -> str:
    """Datum van de laatste afgelopen wedstrijd die we al hebben (oudste eerst bijwerken)."""
    try:
        fixtures = json.loads((FOTMOB_DIR / folder / "fixtures.json").read_text(encoding="utf-8")) or {}
    except (OSError, ValueError):
        return ""
    dates = [str((m.get("status") or {}).get("utcTime") or "") for m in fixtures.get("allMatches") or []
             if not (m.get("status") or {}).get("finished")]
    return min(dates) if dates else "9999"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--only", help="enkel deze competities (sleutel zonder seizoen, kommagescheiden)")
    ap.add_argument("--pause", type=float, default=0.0)
    args = ap.parse_args()
    leagues = current_leagues()
    if args.only:
        wanted = set(args.only.split(","))
        leagues = [lg for lg in leagues if lg["key"] in wanted or re.sub(r"_(Apertura|Clausura)$", "", lg["key"]) in wanted]
    # competities met de vroegste openstaande wedstrijd eerst (daar is het meest nieuw)
    leagues.sort(key=lambda lg: last_activity(lg["folder"]))
    print(f"{len(leagues)} lopende competities", flush=True)
    if args.dry_run:
        for lg in leagues:
            print(f"  {lg['key']:<45} {lg['season']:<24} id {lg['id']:<6} (map {lg['folder']})")
        return 0
    changed, fetched_total = [], 0
    for i, lg in enumerate(leagues, 1):
        print(f"=== [{i}/{len(leagues)}] {lg['key']} {lg['season']} {datetime.now():%H:%M:%S}", flush=True)
        try:
            result = fetch_season(lg["id"], lg["key"], lg["season"], args.pause)
        except Exception as exc:  # 1 competitie mislukt: volgende
            print(f"  FOUT: {exc}", flush=True)
            continue
        if result["folder"]:
            changed.append(result["folder"])
            fetched_total += result["fetched"]
        if result["status"] == "stopped":
            print("=== GESTOPT: FotMob weigert. Later opnieuw starten gaat verder.", flush=True)
            break
    DONE_FILE.write_text("\n".join(changed), encoding="utf-8")
    print(f"=== KLAAR {datetime.now():%H:%M:%S}: {len(changed)} competities bijgewerkt, "
          f"{fetched_total} nieuwe wedstrijden (lijst in {DONE_FILE.name})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
