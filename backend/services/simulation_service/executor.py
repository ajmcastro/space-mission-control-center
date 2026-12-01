"""Command executor — applies a single Command to a Rover, emitting telemetry."""
import asyncio
from sqlalchemy.ext.asyncio import AsyncSession

from core.models.rover import Rover, RoverState
from core.models.command import Command, CommandType, CommandStatus
from core.models.telemetry import TelemetryEvent, TelemetryType
from core.models.anomaly import Anomaly, AnomalyResolution, AnomalyType
from core.models.environment import Environment
from core.models import physics
from core.events import EventBus, MissionEvent, EventType
from core.config import settings
from core.repositories import TelemetryRepository, RoverRepository, SampleRepository, EnvironmentRepository
from services.sample_service.analysis import new_sample
from .anomaly_engine import AnomalyEngine
from .instruments import StatusChange, is_offline, wear_for_anomaly, wear_for_command
from core.models.instrument import InstrumentKind


class CommandExecutor:
    def __init__(self, event_bus: EventBus) -> None:
        self._bus = event_bus
        self._anomaly_engine = AnomalyEngine()
        self._telemetry = TelemetryRepository()
        self._rovers = RoverRepository()
        self._samples = SampleRepository()
        self._environments = EnvironmentRepository()

    async def execute(
        self,
        command: Command,
        rover: Rover,
        env: Environment,
        session: AsyncSession,
    ) -> tuple[Command, Anomaly | None]:
        command.mark_sent()
        await asyncio.sleep(min(settings.comm_delay_seconds, 0.1))
        command.mark_executing()

        anomaly = self._anomaly_engine.check(rover, command, env)
        if anomaly:
            self._anomaly_engine.apply(rover, anomaly)
            await self.publish_instrument_changes(rover, wear_for_anomaly(rover, anomaly))
            # A rover below the low-battery threshold does not start the activity: fault protection
            # puts it in safe mode where it stands.
            if (rover.state in (RoverState.STUCK, RoverState.COMM_LOST, RoverState.ERROR)
                    or anomaly.type == AnomalyType.LOW_BATTERY):
                command.mark_failed(anomaly.description)
                await self._emit_anomaly(anomaly, rover)
                return command, anomaly

        try:
            if command.type == CommandType.MOVE:
                await self._execute_move(command, rover, env, session)
            elif command.type == CommandType.COLLECT_SAMPLE:
                await self._execute_sample(command, rover, env, session)
            elif command.type == CommandType.WAIT:
                await asyncio.sleep(settings.sim_step_delay_seconds)
            elif command.type == CommandType.CHARGE:
                rover.battery = min(rover.spec.max_battery, rover.battery + 50.0)
                rover.state = RoverState.IDLE
            elif command.type == CommandType.ABORT:
                rover.state = RoverState.IDLE
                command.mark_failed("Aborted by operator")
                return command, None

            command.mark_completed()
            await self.publish_instrument_changes(rover, wear_for_command(rover, command, env))

        except Exception as exc:
            command.mark_failed(str(exc))

        _CMD_TELEM_TYPE: dict[CommandType, TelemetryType] = {
            CommandType.MOVE:           TelemetryType.POSITION,
            CommandType.COLLECT_SAMPLE: TelemetryType.SAMPLE_COLLECTED,
            CommandType.CHARGE:         TelemetryType.STATE_CHANGE,
            CommandType.WAIT:           TelemetryType.HEARTBEAT,
            CommandType.TRANSMIT:       TelemetryType.COMMAND_ACK,
            CommandType.ABORT:          TelemetryType.STATE_CHANGE,
        }
        telem = TelemetryEvent(
            type=_CMD_TELEM_TYPE.get(command.type, TelemetryType.POSITION),
            mission_id=command.mission_id,
            rover_id=rover.id,
            x=rover.x,
            y=rover.y,
            battery=rover.battery,
            battery_pct=rover.battery_pct,
            payload={"command_id": command.id, "command_type": command.type.value},
        )
        await self._telemetry.append(session, telem)
        await self._bus.publish(MissionEvent(
            type=EventType.TELEMETRY_EMITTED,
            stream=settings.telemetry_stream,
            mission_id=command.mission_id,
            rover_id=rover.id,
            payload=telem.model_dump(mode="json"),
        ))

        return command, anomaly

    async def _execute_move(
        self, command: Command, rover: Rover, env: Environment, session: AsyncSession
    ) -> None:
        tx, ty = command.target_x, command.target_y
        cell = env.grid.get_cell(tx, ty)
        if not cell or not cell.passable:
            raise ValueError(f"Target ({tx},{ty}) is impassable")
        # Directional slope, turn and night frost (V7 physics).
        prev = rover.path_history[-1] if rover.path_history else None
        cost = physics.drive_battery(rover.spec.move_cost_per_cell, env, (rover.x, rover.y), (tx, ty), prev)
        if rover.battery < cost:
            raise ValueError("Insufficient battery for move")
        rover.state = RoverState.MOVING
        # Commit MOVING state so HTTP polls (every 2 s) see the rover in motion.
        await self._rovers.save(session, rover)
        await session.commit()
        await asyncio.sleep(settings.sim_step_delay_seconds)
        rover.move_to(tx, ty, cost)
        await self._bus.publish(MissionEvent(
            type=EventType.ROVER_MOVED,
            stream=settings.telemetry_stream,
            mission_id=command.mission_id,
            rover_id=rover.id,
            payload={"x": tx, "y": ty, "battery": rover.battery},
        ))

    async def _execute_sample(
        self, command: Command, rover: Rover, env: Environment, session: AsyncSession
    ) -> None:
        if rover.battery < rover.spec.sample_cost:
            raise ValueError("Insufficient battery for sample collection")
        if is_offline(rover, InstrumentKind.DRILL):
            raise ValueError(f"Drill offline (health {rover.instrument(InstrumentKind.DRILL).health:.0f} %): sample not collected")
        rover.state = RoverState.SAMPLING
        # Commit SAMPLING state so HTTP polls see it during the collection delay.
        await self._rovers.save(session, rover)
        await session.commit()
        await asyncio.sleep(settings.sim_step_delay_seconds * 2)
        rover.collect_sample()
        sequence = await self._samples.count_for_mission(session, command.mission_id) + 1
        sample = new_sample(rover, env, sequence, opportunistic=bool(command.payload.get("opportunistic")))
        sample.mission_id = command.mission_id
        await self._samples.save(session, sample)
        cell = env.grid.get_cell(rover.x, rover.y)
        if cell and cell.has_sample:
            cell.has_sample = False
            # Persist now: the plan loop only saves the environment on reveals and terrain
            # events, so the cleared flag could otherwise be lost and the cell sampled twice.
            await self._environments.save(session, env)
        await self._bus.publish(MissionEvent(
            type=EventType.SAMPLE_COLLECTED,
            stream=settings.telemetry_stream,
            mission_id=command.mission_id,
            rover_id=rover.id,
            payload={"x": rover.x, "y": rover.y, "total": rover.samples_collected,
                     "sample_id": sample.id, "code": sample.code, "terrain": sample.terrain.value,
                     "opportunistic": sample.opportunistic},
        ))

    async def publish_instrument_changes(self, rover: Rover, changes: list[StatusChange]) -> None:
        for c in changes:
            await self._bus.publish(MissionEvent(
                type=EventType.INSTRUMENT_STATUS_CHANGED,
                stream=settings.telemetry_stream,
                mission_id=rover.mission_id,
                rover_id=rover.id,
                payload={"instrument": c.kind.value, "before": c.before.value, "after": c.after.value,
                         "health": c.health, "rover_name": rover.name},
            ))

    async def _emit_anomaly(self, anomaly: Anomaly, rover: Rover) -> None:
        await self._bus.publish(MissionEvent(
            type=EventType.ANOMALY_DETECTED,
            stream=settings.anomaly_stream,
            mission_id=anomaly.mission_id,
            rover_id=rover.id,
            payload={
                "anomaly_id": anomaly.id,
                "type": anomaly.type.value,
                "severity": anomaly.severity.value,
                "description": anomaly.description,
                "x": anomaly.x,
                "y": anomaly.y,
                "rover_name": rover.name,
                "instrument": anomaly.instrument,
            },
        ))
