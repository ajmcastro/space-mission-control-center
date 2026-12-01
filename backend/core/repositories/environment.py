from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.db_models.environment import EnvironmentRow
from core.models import physics
from core.models.environment import Environment, Grid, TerrainType


def _to_domain(row: EnvironmentRow) -> Environment:
    env = Environment.model_validate({
        "id": row.id,
        "name": row.name,
        "grid": row.grid,
        "temperature_k": row.temperature_k,
        "pressure_pa": row.pressure_pa,
        "active_geysers": row.active_geysers,
        "hazard_zones": row.hazard_zones,
        "sim_tick": row.sim_tick or 0,
        "is_night": bool(row.is_night),
        **({"wind": row.wind} if row.wind else {}),
    })
    # Saved before V7: give it its seeded wind and start each vent in its pressure cycle,
    # so state, forecast and fallout agree from the first read.
    legacy_vents = physics.pressure_model() and any(
        c.terrain == TerrainType.GEYSER and c.geyser_pressure is None for r in env.grid.cells for c in r
    )
    if not row.wind or legacy_vents:
        if not row.wind:
            env.wind = physics.initial_wind(env.id)
        if legacy_vents:
            physics.init_vents(env.grid)
        physics.compute_fallout(env)
    return env


def _to_row(env: Environment) -> EnvironmentRow:
    return EnvironmentRow(
        id=env.id,
        name=env.name,
        grid=env.grid.model_dump(mode="json"),
        temperature_k=env.temperature_k,
        pressure_pa=env.pressure_pa,
        active_geysers=[list(g) for g in env.active_geysers],
        hazard_zones=[list(h) for h in env.hazard_zones],
        sim_tick=env.sim_tick,
        is_night=env.is_night,
        wind=env.wind.model_dump(mode="json"),
    )


class EnvironmentRepository:
    async def get(self, session: AsyncSession, env_id: str) -> Environment | None:
        row = await session.get(EnvironmentRow, env_id)
        return _to_domain(row) if row else None

    async def delete(self, session: AsyncSession, env_id: str) -> None:
        row = await session.get(EnvironmentRow, env_id)
        if row:
            await session.delete(row)

    async def save(self, session: AsyncSession, env: Environment) -> Environment:
        existing = await session.get(EnvironmentRow, env.id)
        if existing:
            existing.name = env.name
            existing.grid = env.grid.model_dump(mode="json")
            existing.temperature_k = env.temperature_k
            existing.pressure_pa = env.pressure_pa
            existing.active_geysers = [list(g) for g in env.active_geysers]
            existing.hazard_zones = [list(h) for h in env.hazard_zones]
            existing.sim_tick = env.sim_tick
            existing.is_night = env.is_night
            existing.wind = env.wind.model_dump(mode="json")
        else:
            session.add(_to_row(env))
        await session.flush()
        return env
