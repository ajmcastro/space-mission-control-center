from pydantic import BaseModel

from core.models.hazard import HazardCell, HazardMark


class HazardMapView(BaseModel):
    mission_id: str
    version: int
    cells: list[HazardCell]
    marks: list[HazardMark]
    total_penalty: float


class HazardClearResult(BaseModel):
    mission_id: str
    removed: int
