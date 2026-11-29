from datetime import datetime
from sqlalchemy import DateTime, Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column
from core.database import Base


class HazardMarkRow(Base):
    __tablename__ = "hazard_marks"

    id:           Mapped[str]      = mapped_column(String, primary_key=True)
    mission_id:   Mapped[str]      = mapped_column(String, nullable=False, index=True)
    x:            Mapped[int]      = mapped_column(Integer, nullable=False)
    y:            Mapped[int]      = mapped_column(Integer, nullable=False)
    anomaly_type: Mapped[str]      = mapped_column(String, nullable=False)
    severity:     Mapped[str]      = mapped_column(String, nullable=False)
    rover_id:     Mapped[str]      = mapped_column(String, nullable=False)
    rover_name:   Mapped[str]      = mapped_column(String, default="")
    penalty:      Mapped[float]    = mapped_column(Float, nullable=False)
    at:           Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
