"""add the environment's wind state (physics-based terrain)

Revision ID: d1e2f3a4b5c6
Revises: c9d4e5f6a7b8
Create Date: 2026-12-01 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd1e2f3a4b5c6'
down_revision: Union[str, Sequence[str], None] = 'c9d4e5f6a7b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('environments') as batch:
        batch.add_column(sa.Column('wind', sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('environments') as batch:
        batch.drop_column('wind')
