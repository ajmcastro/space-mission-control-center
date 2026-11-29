"""add instrument health

Revision ID: f6a9c3d4e5b8
Revises: e5f8b2c3d4a7
Create Date: 2026-11-29 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f6a9c3d4e5b8'
down_revision: Union[str, Sequence[str], None] = 'e5f8b2c3d4a7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('rovers') as batch:
        batch.add_column(sa.Column('instruments', sa.JSON(), nullable=True))
    with op.batch_alter_table('anomalies') as batch:
        batch.add_column(sa.Column('instrument', sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('anomalies') as batch:
        batch.drop_column('instrument')
    with op.batch_alter_table('rovers') as batch:
        batch.drop_column('instruments')
