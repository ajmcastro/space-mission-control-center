"""Startup schema handling (core/schema.py): fresh, current, behind and unversioned databases."""
import asyncio
import sqlite3

from alembic import command

from core.schema import _config, _head_revision, init_schema


def url(path) -> str:
    return f"sqlite+aiosqlite:///{path}"


def version(path) -> str | None:
    with sqlite3.connect(path) as conn:
        try:
            return conn.execute("SELECT version_num FROM alembic_version").fetchone()[0]
        except sqlite3.OperationalError:
            return None


def columns(path, table: str) -> set[str]:
    with sqlite3.connect(path) as conn:
        return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}


async def test_fresh_database_is_created_and_stamped(tmp_path):
    db = tmp_path / "fresh.db"
    assert await init_schema(url(db)) == "created"
    assert version(db) == _head_revision() and "wind" in columns(db, "environments")
    assert await init_schema(url(db)) == "current"


async def test_versioned_database_is_upgraded(tmp_path):
    db = tmp_path / "old.db"
    await asyncio.to_thread(command.upgrade, _config(url(db)), "c9d4e5f6a7b8")   # before the wind column
    assert "wind" not in columns(db, "environments")
    assert await init_schema(url(db)) == "upgraded"
    assert version(db) == _head_revision() and "wind" in columns(db, "environments")


async def test_unversioned_database_matching_the_models_is_stamped(tmp_path):
    db = tmp_path / "legacy.db"
    await init_schema(url(db))
    with sqlite3.connect(db) as conn:
        conn.execute("DROP TABLE alembic_version")       # as left by the old create_all startup
    assert await init_schema(url(db)) == "stamped"
    assert version(db) == _head_revision()


async def test_unversioned_database_missing_columns_is_left_unstamped(tmp_path):
    db = tmp_path / "stale.db"
    await asyncio.to_thread(command.upgrade, _config(url(db)), "c9d4e5f6a7b8")
    with sqlite3.connect(db) as conn:
        conn.execute("DROP TABLE alembic_version")
    assert await init_schema(url(db)) == "unversioned"
    assert version(db) is None


def test_migrations_build_every_table(tmp_path):
    db = tmp_path / "migrated.db"
    command.upgrade(_config(url(db)), "head")
    with sqlite3.connect(db) as conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"missions", "environments", "samples", "hazard_marks", "checkpoints"} <= tables
