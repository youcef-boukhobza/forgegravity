"""Add reasoning fields to messages.

Revision ID: 0002_message_thinking
Revises: 0001_baseline
"""

from alembic import op
import sqlalchemy as sa

revision = "0002_message_thinking"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {row[1] for row in bind.execute(sa.text("PRAGMA table_info(messages)"))}
    if "thinking" not in columns:
        op.add_column("messages", sa.Column("thinking", sa.Text(), nullable=True))
    if "thinking_ms" not in columns:
        op.add_column("messages", sa.Column("thinking_ms", sa.Integer(), nullable=True))


def downgrade() -> None:
    pass
