"""add samples table (sample chain of custody)

Revision ID: c3d9e1f2a4b5
Revises: aaf21fbd308b
Create Date: 2026-11-29 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c3d9e1f2a4b5'
down_revision: Union[str, Sequence[str], None] = 'aaf21fbd308b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'samples',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('code', sa.String(), nullable=False),
        sa.Column('mission_id', sa.String(), nullable=False),
        sa.Column('rover_id', sa.String(), nullable=False),
        sa.Column('rover_name', sa.String(), nullable=False),
        sa.Column('x', sa.Integer(), nullable=False),
        sa.Column('y', sa.Integer(), nullable=False),
        sa.Column('terrain', sa.String(), nullable=False),
        sa.Column('elevation', sa.Float(), nullable=False, server_default='0'),
        sa.Column('science_value', sa.Float(), nullable=False, server_default='0'),
        sa.Column('geyser_distance', sa.Integer(), nullable=True),
        sa.Column('sim_tick', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('night', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('collected_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('state', sa.String(), nullable=False),
        sa.Column('analysis', sa.JSON(), nullable=True),
        sa.Column('analysed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('archived_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('custody', sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_samples_mission_id', 'samples', ['mission_id'])
    op.create_index('ix_samples_rover_id', 'samples', ['rover_id'])
    op.create_index('ix_samples_collected_at', 'samples', ['collected_at'])


def downgrade() -> None:
    op.drop_index('ix_samples_collected_at', table_name='samples')
    op.drop_index('ix_samples_rover_id', table_name='samples')
    op.drop_index('ix_samples_mission_id', table_name='samples')
    op.drop_table('samples')
