# Enceladus Mission Control — backend

The FastAPI backend of [Enceladus Mission Control Center](../README.md): mission lifecycle, planning, the rover digital-twin simulation, telemetry, explainability, communication windows, samples, hazard maps, metrics, the fleet view and mission replay, all in one process.

Run it from the repository root with `make dev-backend` (or `make dev` for the frontend too), and the tests with `make test`. Inside this directory, always go through `uv`:

```bash
uv sync                          # install from uv.lock
uv run uvicorn main:app --reload # http://localhost:8000/docs
uv run pytest -v
uv run alembic upgrade head
```

Configuration: copy `.env.example` to `.env`; every setting and its default is listed there.

Documentation lives in [`../docs/`](../docs/): [architecture](../docs/architecture.md), [API workflows](../docs/api-workflows.md), [development](../docs/development.md) and the subsystem guides.
