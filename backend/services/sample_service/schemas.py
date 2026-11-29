from pydantic import BaseModel, Field


class ArchiveSampleRequest(BaseModel):
    note: str = Field(default="", max_length=500)


class SampleTopEntry(BaseModel):
    id: str
    code: str
    significance: float
    summary: str


class SampleSummary(BaseModel):
    mission_id: str
    total: int
    analysis_cost: float
    analysis_seconds: float
    by_state: dict[str, int]
    by_terrain: dict[str, int]
    by_rover: dict[str, int]
    mean_significance: float | None
    flags: dict[str, int]
    top: list[SampleTopEntry]
