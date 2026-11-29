"""add mission replay checkpoints and branches

Revision ID: b8c2d3e4f5a6
Revises: a7b1c2d3e4f5
Create Date: 2026-11-30 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'b8c2d3e4f5a6'
down_revision: Union[str, Sequence[str], None] = 'a7b1c2d3e4f5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'checkpoints',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('mission_id', sa.String(), nullable=False),
        sa.Column('reason', sa.String(), nullable=False),
        sa.Column('label', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('summary', sa.JSON(), nullable=True),
        sa.Column('state', sa.JSON(), nullable=True),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_checkpoints_mission_id'), 'checkpoints', ['mission_id'], unique=False)
    op.create_index(op.f('ix_checkpoints_created_at'), 'checkpoints', ['created_at'], unique=False)
    with op.batch_alter_table('missions') as batch:
        batch.add_column(sa.Column('branch_of', sa.String(), nullable=True))
        batch.add_column(sa.Column('branch_checkpoint_id', sa.String(), nullable=True))
        batch.create_index('ix_missions_branch_of', ['branch_of'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('missions') as batch:
        batch.drop_index('ix_missions_branch_of')
        batch.drop_column('branch_checkpoint_id')
        batch.drop_column('branch_of')
    op.drop_index(op.f('ix_checkpoints_created_at'), table_name='checkpoints')
    op.drop_index(op.f('ix_checkpoints_mission_id'), table_name='checkpoints')
    op.drop_table('checkpoints')
