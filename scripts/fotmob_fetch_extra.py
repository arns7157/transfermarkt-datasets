#!/usr/bin/env python3
"""Haalt de extra Europese competities + Australië op via
scripts/fotmob_fetch_league.py. Rerun = enkel nieuwe wedstrijden."""
import subprocess
import sys
from pathlib import Path

# (FotMob-id, mapnaam zonder seizoen, ccode3)
LEAGUES = [
    (173, "SVN_Prva_Liga", "SVN"), (270, "BUL_First_League", "BUL"), (136, "CYP_1_Division", "CYP"),
    (267, "BIH_Premier_League", "BIH"), (51, "FIN_Veikkausliiga", "FIN"), (126, "IRL_Premier_Division", "IRL"),
    (215, "ISL_Besta_deild", "ISL"), (113, "AUS_A_League", "AUS"),
    (123, "SCO_Championship", "SCO"), (85, "DEN_1_Division", "DEN"), (168, "SWE_Superettan", "SWE"),
    (203, "NOR_OBOS_ligaen", "NOR"),
]

script = Path(__file__).with_name("fotmob_fetch_league.py")
only = set(sys.argv[1:])
for fm_id, key, cc in LEAGUES:
    if only and key not in only:
        continue
    print(f"=== {key} ({fm_id})", flush=True)
    r = subprocess.run([sys.executable, str(script), "--id", str(fm_id), "--key", key, "--ccode3", cc])
    if r.returncode:
        print(f"!!! {key} mislukt (code {r.returncode})", flush=True)
