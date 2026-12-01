from datetime import datetime, timezone
from enum import Enum
from uuid import uuid4
from pydantic import BaseModel, Field


class EventType(str, Enum):
    # Mission lifecycle
    MISSION_CREATED = "mission.created"
    MISSION_STARTED = "mission.started"
    MISSION_COMPLETED = "mission.completed"
    MISSION_FAILED = "mission.failed"
    MISSION_ABORTED = "mission.aborted"

    # Planning
    PLAN_CREATED = "plan.created"
    PLAN_UPDATED = "plan.updated"

    # Rover / Command
    COMMAND_QUEUED = "command.queued"
    COMMAND_EXECUTED = "command.executed"
    COMMAND_FAILED = "command.failed"
    ROVER_MOVED = "rover.moved"
    ROVER_STATE_CHANGED = "rover.state_changed"
    SAMPLE_COLLECTED = "rover.sample_collected"

    # Telemetry
    TELEMETRY_EMITTED = "telemetry.emitted"

    # Anomaly
    ANOMALY_DETECTED = "anomaly.detected"
    ANOMALY_RESOLVED = "anomaly.resolved"
    REPLAN_TRIGGERED = "replan.triggered"

    # Fog of War (V4)
    CELLS_REVEALED = "cells.revealed"

    # Fault Protection System (V4)
    FPS_RULE_TRIGGERED = "fps.rule_triggered"
    SAFE_MODE_ENTERED  = "fps.safe_mode_entered"
    SAFE_MODE_EXITED   = "fps.safe_mode_exited"

    # Dynamic Terrain Events (V4)
    GEYSER_ERUPTION   = "terrain.geyser_eruption"
    GEYSER_DORMANCY   = "terrain.geyser_dormancy"
    ICE_FRACTURE      = "terrain.ice_fracture"
    FROST_CYCLE_START = "terrain.frost_cycle_start"
    FROST_CYCLE_END   = "terrain.frost_cycle_end"
    WIND_CHANGED      = "terrain.wind_changed"   # the mission wind drifted; fallout moved with it

    # AEGIS Autonomous Target Selection (V4)
    AEGIS_TARGET_SELECTED = "aegis.target_selected"   # rover autonomously selected a new objective
    AEGIS_TARGET_PROPOSED = "aegis.target_proposed"   # supervised rover awaiting approval

    # Communication Windows (V4)
    UPLINK_QUEUED    = "comm.uplink_queued"    # ground command held pending the next comm window
    UPLINK_DELIVERED = "comm.uplink_delivered" # queued ground command executed on window open

    # Sample Chain of Custody (V5)
    SAMPLE_ANALYSIS_STARTED = "sample.analysis_started"
    SAMPLE_ANALYSED         = "sample.analysed"
    SAMPLE_ARCHIVED         = "sample.archived"

    # Opportunistic Science (V5)
    OPPORTUNISTIC_SCIENCE   = "science.opportunistic"

    # Shared Hazard Maps (V5)
    HAZARD_MARKED   = "hazard.marked"     # an anomaly added a penalty to the shared map
    HAZARD_REROUTED = "hazard.rerouted"   # a driving rover changed its route to avoid a known hazard
    HAZARD_CLEARED  = "hazard.cleared"    # ground cleared a mission's hazard map

    # Instrument Health (V5)
    INSTRUMENT_STATUS_CHANGED = "instrument.status_changed"  # crossed into degraded / offline
    INSTRUMENT_MAINTAINED     = "instrument.maintained"      # ground-commanded recalibration ran

    # Resource-Aware Scheduling (V5)
    SOL_ENDED          = "sol.ended"           # rover stopped for a rest/charge phase
    SOL_STARTED        = "sol.started"         # rest over, next sol begins
    ACTIVITY_DEFERRED  = "activity.deferred"   # pushed to the next sol to stay within budget
    ACTIVITY_REFUSED   = "activity.refused"    # skipped: it would violate a hard budget

    # Mission Replay & What-If (V5)
    PLAN_EXECUTION_STARTED = "plan.execution_started"  # a rover began executing a plan
    CHECKPOINT_SAVED       = "replay.checkpoint_saved"
    MISSION_BRANCHED       = "replay.mission_branched"  # a what-if branch was created from this mission

    # Contact watchdog (V7)
    ROVER_CONTACT_LOST     = "rover.contact_lost"       # ground stopped hearing from a rover that should be transmitting
    ROVER_CONTACT_RESTORED = "rover.contact_restored"   # it transmitted again, or no longer needs to

    # Environment editing (V7)
    TERRAIN_EDITED = "terrain.edited"   # cells changed from the terrain editor (simulation authoring, not ground control)


class MissionEvent(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    type: EventType
    stream: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    mission_id: str | None = None
    rover_id: str | None = None
    payload: dict = Field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "type": self.type.value,
            "stream": self.stream,
            "timestamp": self.timestamp.isoformat(),
            "mission_id": self.mission_id or "",
            "rover_id": self.rover_id or "",
            **{f"payload_{k}": str(v) for k, v in self.payload.items()},
        }
