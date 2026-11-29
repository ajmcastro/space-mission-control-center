"""add resource-aware scheduling

Revision ID: a7b1c2d3e4f5
Revises: f6a9c3d4e5b8
Create Date: 2026-11-29 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a7b1c2d3e4f5'
down_revision: Union[str, Sequence[str], None] = 'f6a9c3d4e5b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('rovers') as batch:
        batch.add_column(sa.Column('resource_budget', sa.JSON(), nullable=True))
        batch.add_column(sa.Column('sol_state', sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('rovers') as batch:
        batch.drop_column('sol_state')
        batch.drop_column('resource_budget')
