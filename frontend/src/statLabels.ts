// Nederlandse labels voor de per-wedstrijd playerStats-velden, 1-op-1
// overgenomen van streamlit/fotmob.py's MATCH_STAT_LABELS_NL zodat beide
// apps dezelfde terminologie gebruiken.
export const MATCH_STAT_LABELS_NL: Record<string, string> = {
  "Accurate crosses": "Nauwkeurige voorzetten",
  "Accurate long balls": "Nauwkeurige lange passes",
  "Accurate passes": "Nauwkeurige passes",
  "Acted as sweeper": "Acties als sweeper-keeper",
  "Aerial duels won": "Luchtduels gewonnen",
  Assists: "Assists",
  Started: "Basisplaatsen",
  "Yellow cards": "Gele kaarten",
  "Red cards": "Rode kaarten",
  "Big chances created": "Grote kansen gecreëerd",
  "Big chances missed": "Grote kansen gemist",
  "Blocked shots": "Geblokte schoten",
  Blocks: "Blocks",
  "Chances created": "Kansen gecreëerd",
  "Clearance off the line": "Clearance van de lijn",
  Clearances: "Clearances",
  "Conceded penalty": "Toegestane penalty",
  Corners: "Hoekschoppen",
  "Defensive actions": "Defensieve acties",
  Dispossessed: "Bal verloren onder druk",
  "Diving save": "Reddende duik",
  "Dribbled past": "Gepasseerd",
  "Duels lost": "Duels verloren",
  "Duels won": "Duels gewonnen",
  "Error led to goal": "Fout leidde tot goal",
  "Expected assists (xA)": "Verwachte assists (xA)",
  "Expected goals (xG)": "Verwachte goals (xG)",
  "Expected goals on target (xGOT)": "xG op doel (xGOT)",
  "FotMob rating": "FotMob-rapportcijfer",
  "Fouls committed": "Overtredingen",
  Goals: "Doelpunten",
  "Goals conceded": "Tegendoelpunten",
  "Goals prevented": "Doelpunten voorkomen",
  "Ground duels won": "Grondduels gewonnen",
  "Headed clearance": "Clearance met het hoofd",
  "High claim": "Hoge bal gevangen",
  "Hit woodwork": "Paal/lat geraakt",
  Interceptions: "Onderscheppingen",
  "Last man tackle": "Tackle als laatste man",
  "Line breaking passes": "Linie-doorbrekende passes",
  "Minutes played": "Minuten gespeeld",
  "Missed penalty": "Gemiste penalty",
  Offsides: "Buitenspel",
  "Own goal": "Eigen doelpunt",
  "Passes into final third": "Passes naar laatste derde",
  "Penalties won": "Uitgelokte penalty's",
  Punches: "Weggeboksde ballen",
  Recoveries: "Balveroveringen",
  "Saved penalties": "Gestopte penalty's",
  Saves: "Reddingen",
  "Saves inside box": "Reddingen in de zestien",
  "Shots off target": "Schoten naast",
  "Shots on target": "Schoten op doel",
  "Successful dribbles": "Geslaagde dribbels",
  Tackles: "Tackles",
  Throws: "Ingooien",
  "Total shots": "Totaal schoten",
  Touches: "Balcontacten",
  "Touches in opposition box": "Balcontacten in strafschopgebied",
  "Was fouled": "Gefouleerd",
  "xG Non-penalty": "xG zonder penalty's",
  "xGOT faced": "xGOT tegen",
  "Distance covered": "Afgelegde afstand",
  "Top speed": "Topsnelheid",
  "Number of sprints": "Aantal sprints",
  Walking: "Wandelen",
  Jogging: "Joggen",
  Running: "Lopen",
  Sprinting: "Sprinten",
  "Fantasy points": "Fantasypunten",
  Crosses: "Voorzetten",
  "Errors led to shot": "Fout leidde tot schot",
  "Penalty shootout saves": "Reddingen bij strafschoppenreeks",
  "Headed shots": "Schoten met het hoofd",
  "Pass accuracy": "Succesvolle passes %",
  "Long ball accuracy": "Nauwkeurige lange passes %",
  "Cross accuracy": "Nauwkeurige voorzetten %",
  "Dribble success": "Geslaagde dribbels %",
  "Duels won %": "Duels gewonnen %",
  "Aerial duels won %": "Luchtduels gewonnen %",
  "Ground duels won %": "Grondduels gewonnen %",
  "Possession won final 3rd": "Balbezit gewonnen in het laatste derde",
  "Clean sheets": "Geen tegendoelpunten",
  "Goals conceded while on pitch": "Tegendoelpunten (op het veld)",
  "xG against while on pitch": "xG tegen (op het veld)",
};

// Percentages (geslaagd / pogingen): getoond met "%", per 90 ongewijzigd.
export const PCT_STAT_NAMES = new Set([
  "Pass accuracy",
  "Long ball accuracy",
  "Cross accuracy",
  "Dribble success",
  "Duels won %",
  "Aerial duels won %",
  "Ground duels won %",
]);

// Indeling en volgorde zoals op FotMob. Wat hier niet in staat, komt onder "Overig".
export const STAT_SECTIONS: [string, string[]][] = [
  ["Schieten", [
    "Goals", "Expected goals (xG)", "Total shots", "Shots on target", "Shots off target", "Blocked shots", "Headed shots",
    "Expected goals on target (xGOT)", "xG Non-penalty", "Big chances missed", "Hit woodwork",
    "Penalties won", "Missed penalty", "Offsides",
  ]],
  ["Fysiek", ["Top speed", "Distance covered", "Walking", "Jogging", "Running", "Sprinting", "Number of sprints"]],
  ["Passen", [
    "Assists", "Expected assists (xA)", "Accurate passes", "Pass accuracy", "Accurate long balls", "Long ball accuracy", "Accurate crosses",
    "Cross accuracy", "Line breaking passes", "Passes into final third", "Chances created",
    "Big chances created", "Corners",
  ]],
  ["Balbezit", [
    "Successful dribbles", "Dribble success", "Duels won", "Duels lost", "Duels won %", "Aerial duels won",
    "Aerial duels won %", "Ground duels won", "Ground duels won %", "Touches", "Touches in opposition box",
    "Dispossessed", "Was fouled",
  ]],
  ["Verdedigen", [
    "Defensive actions", "Tackles", "Interceptions", "Blocks", "Clearances", "Headed clearance",
    "Clearance off the line", "Recoveries", "Possession won final 3rd", "Dribbled past", "Fouls committed",
    "Last man tackle", "Conceded penalty", "Error led to goal", "Errors led to shot", "Own goal", "Clean sheets",
    "Goals conceded while on pitch", "xG against while on pitch",
  ]],
  ["Discipline", ["Yellow cards", "Red cards"]],
];

// Eenheid achter de naam. Afstanden en snelheid krijgen hun eenheid bij het
// getal zelf ("9,7 km", "227 m", "35,3 km/u"), zoals op FotMob.
export const STAT_UNITS: Record<string, string> = {
  "Minutes played": "min",
};

// Afstanden: de data staat in meter.
export const DISTANCE_STATS = new Set(["Distance covered", "Walking", "Jogging", "Running", "Sprinting"]);

export function statLabelWithUnit(name: string): string {
  const unit = STAT_UNITS[name];
  return unit ? `${statLabel(name)} (${unit})` : statLabel(name);
}

export const MATCH_STAT_GROUP_LABELS_NL: Record<string, string> = {
  "Top stats": "Topstatistieken",
  Attack: "Aanval",
  Defense: "Verdediging",
  Duels: "Duels",
  Discipline: "Discipline",
};

export const GROUP_ORDER = ["Top stats", "Attack", "Defense", "Duels", "Discipline"];

// Al als tegel getoond bovenaan - niet nog eens in de gedetailleerde tabel.
export const HEADLINE_STAT_NAMES = new Set([
  "Goals",
  "Assists",
  "FotMob rating",
  "Expected goals (xG)",
  "Expected assists (xA)",
  "Minutes played",
]);

export function statLabel(name: string): string {
  return MATCH_STAT_LABELS_NL[name] ?? name;
}
