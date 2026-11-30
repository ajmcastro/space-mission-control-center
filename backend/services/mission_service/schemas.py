from pydantic import BaseModel, Field
from core.models.environment import Cell, TerrainType
from core.models.mission import MissionStatus, ObjectiveType


class ObjectiveCreate(BaseModel):
    type: ObjectiveType
    target_x: int
    target_y: int
    description: str = ""
    priority: int = 1


class MissionCreate(BaseModel):
    name: str
    description: str = ""
    environment_id: str | None = None  # auto-generated if omitted
    objectives: list[ObjectiveCreate] = Field(default_factory=list)
    grid_width: int = 20
    grid_height: int = 20


class MissionUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    status: MissionStatus | None = None


class CellEdit(BaseModel):
    """One cell change from the terrain editor. Unset fields keep their current value."""
    x: int
    y: int
    terrain: TerrainType | None = None
    has_sample: bool | None = None
    geyser_active: bool | None = None   # only for geyser cells (after the edit)


class EditCellsRequest(BaseModel):
    edits: list[CellEdit] = Field(min_length=1, max_length=400)


class EditCellsResult(BaseModel):
    applied: int
    live: bool                          # applied to the environment shared by running rovers
    blocking: list[tuple[int, int]]     # cells that became a crevasse or an active geyser
    cells: list[Cell]
