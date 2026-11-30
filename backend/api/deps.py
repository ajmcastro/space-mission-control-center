"""
Dependency injection for FastAPI routes.
All services are singletons stored on app.state at startup.
"""
from collections.abc import AsyncGenerator
from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import AsyncSessionLocal
from services.mission_service.service import MissionService
from services.planning_service.service import PlanningService
from services.simulation_service.service import SimulationService
from services.explainability_service.service import ExplainabilityService
from services.comm_service.service import CommWindowService
from services.sample_service.service import SampleService
from services.hazard_service.service import HazardMapService
from services.metrics_service.service import MetricsService
from services.fleet_service.service import FleetService
from services.replay_service.service import ReplayService
from services.telemetry_service.watchdog import ContactWatchdog


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


def get_mission_service(request: Request) -> MissionService:
    return request.app.state.mission_service


def get_planning_service(request: Request) -> PlanningService:
    return request.app.state.planning_service


def get_simulation_service(request: Request) -> SimulationService:
    return request.app.state.simulation_service


def get_explainability_service(request: Request) -> ExplainabilityService:
    return request.app.state.explainability_service


def get_comm_service(request: Request) -> CommWindowService:
    return request.app.state.comm_service


def get_sample_service(request: Request) -> SampleService:
    return request.app.state.sample_service


def get_hazard_service(request: Request) -> HazardMapService:
    return request.app.state.hazard_service


def get_metrics_service(request: Request) -> MetricsService:
    return request.app.state.metrics_service


def get_fleet_service(request: Request) -> FleetService:
    return request.app.state.fleet_service


def get_replay_service(request: Request) -> ReplayService:
    return request.app.state.replay_service


def get_watchdog(request: Request) -> ContactWatchdog:
    return request.app.state.watchdog
