"""Shared test fixtures — wire the app to a throwaway SQLite database.

DATABASE_URL is set before any app module is imported, so the SQLAlchemy engine
points at a temporary file for the whole test session. A file (rather than
`:memory:`) lets every test's event loop open its own connection: an in-memory
database lives in one shared connection, which is bound to the loop that opened it
and hangs when a later test's loop reuses it.
"""
import os
import shutil
import tempfile

_tmp_dir = tempfile.mkdtemp(prefix="mission-control-tests-")
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_tmp_dir}/test.db"


def pytest_sessionfinish(session, exitstatus) -> None:  # noqa: ARG001
    shutil.rmtree(_tmp_dir, ignore_errors=True)
