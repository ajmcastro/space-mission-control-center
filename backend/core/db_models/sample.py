from datetime import datetime
from sqlalchemy import Boolean, DateTime, Float, Integer, JSON, String
from sqlalchemy.orm import Mapped, mapped_column
from core.database import Base


class SampleRow(Base):
    __tablename__ = "samples"

    id:              Mapped[str]             = mapped_column(String, primary_key=True)
    code:            Mapped[str]             = mapped_column(String, nullable=False)
    mission_id:      Mapped[str]             = mapped_column(String, nullable=False, index=True)
    rover_id:        Mapped[str]             = mapped_column(String, nullable=False, index=True)
    rover_name:      Mapped[str]             = mapped_column(String, nullable=False)
    x:               Mapped[int]             = mapped_column(Integer, nullable=False)
    y:               Mapped[int]             = mapped_column(Integer, nullable=False)
    terrain:         Mapped[str]             = mapped_column(String, nullable=False)
    elevation:       Mapped[float]           = mapped_column(Float, default=0.0)
    science_value:   Mapped[float]           = mapped_column(Float, default=0.0)
    geyser_distance: Mapped[int | None]      = mapped_column(Integer, nullable=True)
    sim_tick:        Mapped[int]             = mapped_column(Integer, default=0)
    night:           Mapped[bool]            = mapped_column(Boolean, default=False)
    opportunistic:   Mapped[bool]            = mapped_column(Boolean, default=False)
    collected_at:    Mapped[datetime]        = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    state:           Mapped[str]             = mapped_column(String, nullable=False)
    analysis:        Mapped[dict | None]     = mapped_column(JSON, nullable=True)
    analysed_at:     Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    archived_at:     Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    custody:         Mapped[list]            = mapped_column(JSON, default=list)
