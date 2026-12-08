#!/usr/bin/env python3
"""
Haalt het lopende seizoen op van competities die Transfermarkt wel heeft (met
spelers, zonder clubnamen) maar die nog niet in de FotMob-data zaten, via de
openbare FotMob-pagina's (fotmob_fetch_past_season.fetch_season): de API van
FotMob geeft 401.

    python scripts/fotmob_fetch_new_leagues.py            # alles
    python scripts/fotmob_fetch_new_leagues.py NIR_Premiership

Daarna inlezen per map: python scripts/fotmob_to_duckdb.py --only-league <map>
Rerun = enkel nieuwe wedstrijden. Bij een weigering stopt alles meteen.
"""
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fotmob_fetch_past_season import fetch_season  # noqa: E402

# (FotMob-id, mapnaam zonder seizoen, seizoen zoals FotMob het toont)
LEAGUES = [
    (129, "NIR_Premiership", "2026-2027"),
    (116, "WAL_Cymru_Premier", "2026-2027"),
    (229, "LUX_National_Division", "2026-2027"),
    (260, "ALB_Kategoria_Superiore", "2026-2027"),
    (232, "MNE_1_CFL", "2026-2027"),
    (231, "MDA_National_Division", "2026-2027"),
    (118, "ARM_Premier_League", "2026-2027"),
    (248, "EST_Premium_Liiga", "2026"),
    (263, "BLR_Premier_League", "2026"),
    (225, "KAZ_Premier_League", "2026"),
]


def main() -> int:
    only = set(sys.argv[1:])
    done = []
    for league_id, key, season in LEAGUES:
        if only and key not in only:
            continue
        print(f"=== {key} {season} {datetime.now():%H:%M:%S}", flush=True)
        result = fetch_season(league_id, key, season)
        if result["folder"]:
            done.append(result["folder"])
        if result["status"] == "stopped":
            print("=== GESTOPT: FotMob weigert. Later opnieuw starten gaat verder.", flush=True)
            return 1
    print(f"=== KLAAR {datetime.now():%H:%M:%S}: {' '.join(done)}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
