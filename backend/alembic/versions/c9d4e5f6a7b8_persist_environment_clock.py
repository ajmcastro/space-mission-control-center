"""persist the environment's terrain clock (sim tick and day/night)

Revision ID: c9d4e5f6a7b8
Revises: b8c2d3e4f5a6
Create Date: 2026-11-30 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c9d4e5f6a7b8'
down_revision: Union[str, Sequence[str], None] = 'b8c2d3e4f5a6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('environments') as batch:
        batch.add_column(sa.Column('sim_tick', sa.Integer(), nullable=False, server_default='0'))
        batch.add_column(sa.Column('is_night', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table('environments') as batch:
        batch.drop_column('is_night')
        batch.drop_column('sim_tick')
