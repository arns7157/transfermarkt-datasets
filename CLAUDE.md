# CLAUDE.md

## Project overview

Football (soccer) dataset built from transfermarkt.com data. Raw data is acquired via scrapers/APIs into `data/raw/`, then transformed with dbt + DuckDB into prepared CSV files in `data/prep/`.

## Key paths

- `data/raw/transfermarkt-scraper/` - raw JSON data from the scraper
- `data/raw/transfermarkt-api/` - raw JSON data from the API
- `data/prep/` - prepared dataset CSV files (gzipped)
- `dbt/` - dbt project root (models, profiles, packages)
- `dbt/models/base/` - base models that parse raw JSON into tables (one per source)
- `dbt/models/curated/` - curated models that join/transform base models into final datasets

## Running dbt

dbt and all Python dependencies live in the local virtualenv:

```sh
.venv/bin/dbt <command>       # run dbt directly
just prepare_local            # full build (dbt deps + dbt build)
```

Always `cd dbt` before running dbt commands, or use `just prepare_local` from the repo root.

Build specific models:
```sh
cd dbt && ../.venv/bin/dbt build -s base_games games --target dev
```

## Querying data with DuckDB

DuckDB is available as a Python package in the virtualenv (no CLI binary). Use Python to run queries:

After a dbt build, a `dbt/duck.db` database is created. Query it with:

```sh
.venv/bin/python -c "import duckdb; print(duckdb.connect('dbt/duck.db').sql('SELECT * FROM dev.games LIMIT 10').fetchdf().to_markdown(index=False))"
```

To query the prepared CSV files directly (no build required):

```sh
.venv/bin/python -c "import duckdb; print(duckdb.sql(\"SELECT * FROM read_csv_auto('data/prep/games.csv.gz') LIMIT 10\").fetchdf().to_markdown(index=False))"
```

## Weekly FotMob update (MyScout site)

```sh
python scripts/fotmob_weekly.py               # fetch + load + fill + swap into data/fotmob.duckdb
python scripts/fotmob_weekly.py --skip-fetch  # only load what data/Fotmob/_bijgewerkt.txt lists
python scripts/fotmob_weekly.py --tm          # load new Transfermarkt CSVs (data/csv) after a TM scrape
python scripts/fotmob_weekly.py --swap-only   # swap a prepared copy if the swap failed earlier
python scripts/fotmob_weekly.py --raw-only    # only sync the raw JSON tables (raw_match/raw_player/raw_league)
```

Fetching uses public FotMob pages (`fotmob_update_pages.py`); the FotMob API returns 401 and must not be bypassed. Loading happens on a copy in `%TEMP%/myscout-fotmob/`, the previous live db is kept there as `fotmob-vorige.duckdb`.

The site only needs `data/fotmob.duckdb`: match details, player pages and competition details are stored zlib-compressed in the `raw_match`, `raw_player` and `raw_league` tables (`scripts/fotmob_raw_to_duckdb.py`, synced incrementally by the weekly script). The backend reads them via `backend/app/fotmob_raw.py` (falls back to the files in `data/Fotmob/`). The JSON files are still the source for the update scripts. Coaches per match (`coach_matches`, for the /trainers pages) are extracted from `raw_match` by `scripts/fotmob_coaches.py`, also incremental in the weekly script. FotMob player-page fields used to enrich `tm_players` (birth date, foot, height, contract, value, current club) are cached per page in `fotmob_player_pages` (`fotmob_fill.refresh_player_pages`, only pages whose `raw_player.mtime` changed), so the fill steps never read the 50k player JSON files.

## Raw data format

Transfermarkt uses **European date format** (DD/MM/YY). When parsing dates in base models, try `%d/%m/%y` before `%m/%d/%y` to avoid day/month swaps on ambiguous dates.

## Tests

```sh
just test                     # Python unit tests (pytest)
cd dbt && ../.venv/bin/dbt test --target dev  # dbt data tests
```
