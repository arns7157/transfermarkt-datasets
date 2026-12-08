"""
Terugval op FotMob voor competities zonder (actuele) Transfermarkt-clubdata.

scripts/fotmob_fallback.py maakt voor die competities clubs, spelers en
optredens aan in de tm_*-tabellen, op basis van de FotMob-stand en
-opstellingen. Zo werken de competitie-, club- en spelerspagina's ongewijzigd.
Gegevens die enkel Transfermarkt heeft (contract, transfers, waardeverloop,
voet, lengte) blijven leeg.

De competitie-id is die van Transfermarkt (naam, niveau, vlag en logo staan
al in tm_competitions). Zodra Transfermarkt zelf clubs voor die competitie
levert, slaat het script ze over en verdwijnen de FotMob-rijen vanzelf.

Id's van FotMob-clubs en -spelers: FOTMOB_ID_OFFSET + het FotMob-id, ver
boven elk Transfermarkt-id.
"""

FOTMOB_ID_OFFSET = 1_000_000_000

# FotMob-competitie (mapnaam zonder seizoen) -> Transfermarkt-competitie.
# Bij competities met meerdere reeksen: groepsnaam in de stand -> id.
FOTMOB_ONLY_COMPETITIONS: dict[str, str | dict[str, str]] = {
    # Europa
    "SVN_Prva_Liga": "SL1",
    "BUL_First_League": "BU1",
    "CYP_1_Division": "ZYP1",
    "BIH_Premier_League": "BOS1",
    "FIN_Veikkausliiga": "FI1",
    "IRL_Premier_Division": "IR1",
    "ISL_Besta_deild": "IS1",
    "SCO_Championship": "SC2",
    "DEN_1_Division": "DK2",
    "SWE_Superettan": "SE2",
    "NOR_OBOS_ligaen": "NO2",
    # scripts/fotmob_fetch_new_leagues.py (Transfermarkt: spelers zonder clubnamen)
    "NIR_Premiership": "NIR1",
    "WAL_Cymru_Premier": "WAL1",
    "LUX_National_Division": "LUX1",
    "ALB_Kategoria_Superiore": "ALB1",
    "MNE_1_CFL": "MNE1",
    "MDA_National_Division": "MOL1",
    "ARM_Premier_League": "ARM1",
    "EST_Premium_Liiga": "EST1",
    "BLR_Premier_League": "WER1",
    "KAZ_Premier_League": "KAS1",
    "ESP_Segunda_Federacion": {
        "Group 1": "E4G1", "Group 2": "E4G2", "Group 3": "E4G3", "Group 4": "E4G4", "Group 5": "E4G5",
    },
    "GER_Regionalliga": {
        "North": "RLN3", "Northeast": "RLN4", "West": "RLW3", "Southwest": "RLSW", "Bayern": "RLB3",
    },
    # Oceanië
    "AUS_A_League": "AUS1",
    # Amerika (bij Apertura/Clausura: de fase van de huidige seizoenshelft)
    "BRA_Serie_B": "BRA2",
    "BRA_Serie_C": "BRA3",
    "ARG_Primera_B_Nacional": "ARG2",
    "COL_Primera_B": "CO22",
    "CHI_Liga_de_Ascenso": "CL2B",
    "URU_Segunda_Division": "URU2",
    "USA_USL_Championship": "USL",
    "USA_MLS_Next_Pro": "MNP3",
    "MEX_Liga_de_Expansion": "MEXB",
    "CAN_Premier_League": "CDN1",
    "CRC_Primera_Division": "CRPD",
    "HON_Liga_Nacional_Apertura": "HO1A",
    "GUA_Liga_Nacional": "GU1A",
    "SLV_Primera_Division_Apertura": "SL1A",
    "PAN_LPF": "PN1C",
}


def fotmob_only_competition_ids() -> set[str]:
    ids = set()
    for target in FOTMOB_ONLY_COMPETITIONS.values():
        ids.update(target.values() if isinstance(target, dict) else [target])
    return ids


def is_fotmob_only(entity_id) -> bool:
    try:
        return int(entity_id) >= FOTMOB_ID_OFFSET
    except (TypeError, ValueError):
        return False
