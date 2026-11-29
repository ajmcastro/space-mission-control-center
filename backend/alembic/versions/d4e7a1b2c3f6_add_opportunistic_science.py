"""add opportunistic science fields

Revision ID: d4e7a1b2c3f6
Revises: c3d9e1f2a4b5
Create Date: 2026-11-29 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd4e7a1b2c3f6'
down_revision: Union[str, Sequence[str], None] = 'c3d9e1f2a4b5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('rovers', schema=None) as batch_op:
        batch_op.add_column(sa.Column('deviation_budget', sa.Integer(), nullable=False, server_default='3'))
        batch_op.add_column(sa.Column('opportunistic_detours', sa.Integer(), nullable=False, server_default='0'))
    with op.batch_alter_table('samples', schema=None) as batch_op:
        batch_op.add_column(sa.Column('opportunistic', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table('samples', schema=None) as batch_op:
        batch_op.drop_column('opportunistic')
    with op.batch_alter_table('rovers', schema=None) as batch_op:
        batch_op.drop_column('opportunistic_detours')
        batch_op.drop_column('deviation_budget')
