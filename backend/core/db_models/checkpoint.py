from datetime import datetime
from sqlalchemy import DateTime, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from core.database import Base


class CheckpointRow(Base):
    __tablename__ = "checkpoints"

    id:         Mapped[str]      = mapped_column(String, primary_key=True)
    mission_id: Mapped[str]      = mapped_column(String, nullable=False, index=True)
    reason:     Mapped[str]      = mapped_column(String, nullable=False)
    label:      Mapped[str]      = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    summary:    Mapped[dict]     = mapped_column(JSON, default=dict)
    state:      Mapped[dict]     = mapped_column(JSON, default=dict)
