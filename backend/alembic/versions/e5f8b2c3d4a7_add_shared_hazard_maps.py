"""add shared hazard maps

Revision ID: e5f8b2c3d4a7
Revises: d4e7a1b2c3f6
Create Date: 2026-11-29 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e5f8b2c3d4a7'
down_revision: Union[str, Sequence[str], None] = 'd4e7a1b2c3f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'hazard_marks',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('mission_id', sa.String(), nullable=False),
        sa.Column('x', sa.Integer(), nullable=False),
        sa.Column('y', sa.Integer(), nullable=False),
        sa.Column('anomaly_type', sa.String(), nullable=False),
        sa.Column('severity', sa.String(), nullable=False),
        sa.Column('rover_id', sa.String(), nullable=False),
        sa.Column('rover_name', sa.String(), nullable=True),
        sa.Column('penalty', sa.Float(), nullable=False),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_hazard_marks_mission_id'), 'hazard_marks', ['mission_id'], unique=False)
    with op.batch_alter_table('plans') as batch:
        batch.add_column(sa.Column('metadata', sa.JSON(), nullable=True))
    with op.batch_alter_table('rovers') as batch:
        batch.add_column(sa.Column('hazard_reroutes', sa.Integer(), nullable=False, server_default='0'))


def downgrade() -> None:
    with op.batch_alter_table('rovers') as batch:
        batch.drop_column('hazard_reroutes')
    with op.batch_alter_table('plans') as batch:
        batch.drop_column('metadata')
    op.drop_index(op.f('ix_hazard_marks_mission_id'), table_name='hazard_marks')
    op.drop_table('hazard_marks')
