# ──────────────────────────────────────────────────────────────────────────────
# Enceladus Mission Control — Backend Dockerfile
# Uses uv for reproducible builds and fast layer caching
# ──────────────────────────────────────────────────────────────────────────────
FROM python:3.12-slim AS base

# Install uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

WORKDIR /app

# Use the image's Python 3.12 (a supported version, see requires-python) and never download
# another: backend/.python-version pins the local dev version, which would otherwise make
# `uv run` discard the image's virtualenv and rebuild it on every container start.
# The virtualenv lives outside /app, so the source bind mount in docker-compose.yml cannot
# hide it; packages are copied rather than hardlinked (the uv cache and the venv are on
# different filesystems), and the dev dependency group is never installed.
ENV UV_PYTHON=/usr/local/bin/python3 \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1

# Copy dependency files first for layer caching
COPY pyproject.toml uv.lock ./

# Create virtualenv and install deps (no editable install)
RUN uv sync --frozen --no-dev

# Copy application source
COPY . .

# Expose API port
EXPOSE 8000

# Run via uv so the managed venv is used. --no-dev keeps `uv run` from installing the dev
# group (pytest and friends) on every container start; the image was synced without it.
CMD ["uv", "run", "--no-dev", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
