"""
Gedeelde spelersfilters (zoals op Spelers zoeken) voor Potentie en
Signalen: komma-gescheiden meerkeuzelijsten ("GB1,ES1").
"""
from fastapi import Query


def _values(raw: str | None) -> list[str]:
    return [v.strip() for v in (raw or "").split(",") if v.strip()]


class PlayerFilterParams:
    """FastAPI-dependency: dezelfde queryparameters als /api/players."""

    def __init__(
        self,
        competition_id: str | None = Query(None, description="Competitie(s) van de huidige club"),
        exclude_competition_id: str | None = Query(None, description="Uit te sluiten competitie(s), bv. Big 5"),
        position: str | None = Query(None),
        nationality: str | None = Query(None),
        foot: str | None = Query(None),
    ):
        self.competition_id = competition_id
        self.exclude_competition_id = exclude_competition_id
        self.position = position
        self.nationality = nationality
        self.foot = foot

    def sql(self, alias: str = "p") -> tuple[str, list]:
        """(SQL-voorwaarde, parameters) op tm_players met de gegeven alias."""
        where, params = [], []
        for column, raw, negate in (
            (f"{alias}.current_club_domestic_competition_id", self.competition_id, False),
            (f"{alias}.current_club_domestic_competition_id", self.exclude_competition_id, True),
            (f"{alias}.position", self.position, False),
            (f"{alias}.country_of_citizenship", self.nationality, False),
            (f"{alias}.foot", self.foot, False),
        ):
            values = _values(raw)
            if not values:
                continue
            marks = ", ".join("?" for _ in values)
            where.append(f"({column} IS NULL OR {column} NOT IN ({marks}))" if negate else f"{column} IN ({marks})")
            params.extend(values)
        return (" AND ".join(where) if where else "TRUE"), params
