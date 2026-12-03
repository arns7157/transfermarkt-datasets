"""Waar links naartoe gaan (zie app/links.py); de site laadt dit 1 keer."""
from fastapi import APIRouter

from app.db import get_connection
from app.fotmob_only import FOTMOB_ID_OFFSET
from app.links import link_index

router = APIRouter(prefix="/api/links", tags=["links"])


@router.get("")
def get_links():
    con = get_connection()
    try:
        index = link_index(con)
        return {
            "fotmob_offset": FOTMOB_ID_OFFSET,
            "clubs": sorted(index["clubs"]),
            "competitions": sorted(index["competitions"]),
            "placeholders": sorted(index["placeholders"]),
            **{key: index[key] for key in ("aliases", "teams", "leagues", "split", "cups")},
        }
    finally:
        con.close()
