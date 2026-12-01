"""Bring the database to the current schema at startup.

`make dev` on a fresh clone and `make migrate` after a `git pull` must both just work:

- **Empty database:** every table is created from the ORM models and Alembic is stamped
  at head, so later migrations apply on top.
- **Database managed by Alembic:** pending migrations are applied (`upgrade head`), so a
  pull that adds a migration needs no manual step.
- **Tables but no Alembic version** (created by `create_all` before this module existed):
  if every model column is already there, the schema is the current one and Alembic is
  stamped at head; otherwise the missing tables are created and a warning explains how to
  recover, since the right revision cannot be guessed.
"""
import asyncio
from pathlib import Path

import structlog
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from sqlalchemy.pool import NullPool

import core.db_models  # noqa: F401  (registers every table on Base.metadata)
from .database import Base, engine

log = structlog.get_logger(__name__)

_INI = Path(__file__).resolve().parents[1] / "alembic.ini"
_head: str | None = None


def _config(url: str | None = None) -> Config:
    cfg = Config(str(_INI))
    cfg.attributes["configure_logger"] = False   # keep the app's logging setup
    if url:
        cfg.attributes["database_url"] = url     # read by alembic/env.py instead of settings
    return cfg


def _head_revision() -> str:
    global _head
    if _head is None:
        _head = ScriptDirectory.from_config(_config()).get_current_head() or ""
    return _head


def _state(conn: Connection) -> tuple[set[str], str | None, list[str]]:
    insp = inspect(conn)
    tables = set(insp.get_table_names())
    version = None
    if "alembic_version" in tables:
        version = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    missing = [
        f"{t.name}.{c.name}"
        for t in Base.metadata.sorted_tables if t.name in tables
        for c in t.columns
        if c.name not in {col["name"] for col in insp.get_columns(t.name)}
    ]
    missing += [t.name for t in Base.metadata.sorted_tables if t.name not in tables]
    return tables - {"alembic_version"}, version, missing


async def init_schema(url: str | None = None) -> str:
    """Returns what was done: "current", "upgraded", "created", "stamped" or "unversioned".

    `url` targets another database than the app's (tests); by default the app engine is used.
    """
    db: AsyncEngine = create_async_engine(url, poolclass=NullPool) if url else engine
    try:
        return await _init(db, url)
    finally:
        if url:
            await db.dispose()


async def _init(db: AsyncEngine, url: str | None) -> str:
    async with db.connect() as conn:
        tables, version, missing = await conn.run_sync(_state)
    head = _head_revision()

    if version is not None:
        if version == head:
            return "current"
        log.info("schema_upgrade", current=version, head=head)
        await asyncio.to_thread(command.upgrade, _config(url), "head")
        return "upgraded"

    if not tables or not missing:
        # Fresh database, or one created by create_all that already matches the models.
        async with db.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        await asyncio.to_thread(command.stamp, _config(url), "head")
        log.info("schema_created" if not tables else "schema_stamped", head=head)
        return "created" if not tables else "stamped"

    async with db.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    log.warning(
        "schema_unversioned",
        missing=missing,
        hint="This database predates automatic migrations and lacks newer columns. "
             "Back it up and delete it to start fresh (it is recreated on startup), or run "
             "`cd backend && uv run alembic stamp <revision>` for the revision it matches, then `make migrate`.",
    )
    return "unversioned"
