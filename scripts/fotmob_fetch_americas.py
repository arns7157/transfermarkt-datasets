#!/usr/bin/env python3
"""Haalt alle (heren)competities uit Noord-, Midden- en Zuid-Amerika op via
scripts/fotmob_fetch_league.py. Rerun = enkel nieuwe wedstrijden."""
import subprocess
import sys
from pathlib import Path

# (FotMob-id, mapnaam zonder seizoen, ccode3)
LEAGUES = [
    # Brazilië
    (268, "BRA_Serie_A", "BRA"), (8814, "BRA_Serie_B", "BRA"), (8971, "BRA_Serie_C", "BRA"), (9067, "BRA_Copa_do_Brasil", "BRA"),
    # Argentinië
    (112, "ARG_Liga_Profesional", "ARG"), (8965, "ARG_Primera_B_Nacional", "ARG"), (9305, "ARG_Copa_Argentina", "ARG"),
    # Rest van Zuid-Amerika
    (274, "COL_Primera_A", "COL"), (9125, "COL_Primera_B", "COL"),
    (273, "CHI_Liga_de_Primera", "CHI"), (9126, "CHI_Liga_de_Ascenso", "CHI"),
    (161, "URU_Liga_AUF", "URU"), (9122, "URU_Segunda_Division", "URU"),
    (199, "PAR_Division_Profesional", "PAR"), (246, "ECU_Serie_A", "ECU"), (131, "PER_Liga_1", "PER"),
    (144, "BOL_Primera_Division", "BOL"), (339, "VEN_Primera_Division", "VEN"),
    # Noord- en Midden-Amerika
    (130, "USA_MLS", "USA"), (8972, "USA_USL_Championship", "USA"), (10282, "USA_MLS_Next_Pro", "USA"), (9441, "USA_Open_Cup", "USA"),
    (230, "MEX_Liga_MX", "MEX"), (8976, "MEX_Liga_de_Expansion", "MEX"),
    (9986, "CAN_Premier_League", "CAN"), (121, "CRC_Primera_Division", "CRC"), (337, "HON_Liga_Nacional", "HON"),
    (336, "GUA_Liga_Nacional", "GUA"), (335, "SLV_Primera_Division", "SLV"), (9039, "PAN_LPF", "PAN"),
    # Continentaal
    (45, "INTL_Copa_Libertadores", ""), (299, "INTL_Copa_Sudamericana", ""), (297, "INTL_CONCACAF_Champions_Cup", ""),
    (10043, "INTL_Leagues_Cup", ""), (9821, "INTL_CONCACAF_Nations_League", ""),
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
