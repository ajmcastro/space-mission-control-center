from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
    )

    # App
    app_name: str = "Enceladus Mission Control"
    app_version: str = "1.0.0"
    debug: bool = False
    log_level: str = "INFO"

    # Database
    database_url: str = "sqlite+aiosqlite:///./mission_control.db"

    # Redis
    redis_url: str = "redis://localhost:6379/0"
    redis_stream_maxlen: int = 10_000
    use_redis: bool = False  # set USE_REDIS=true to activate RedisStreamBus

    # Simulation
    sim_step_delay_seconds: float = 0.5
    comm_delay_seconds: float = 2.5      # One-way light travel delay (Enceladus ~ 1.2B km)
    max_rovers_per_mission: int = 4

    # Grid world defaults
    default_grid_width: int = 20
    default_grid_height: int = 20

    # Rover defaults
    rover_battery_capacity: float = 1000.0
    rover_move_cost: float = 10.0
    rover_sample_cost: float = 25.0
    rover_comm_cost: float = 5.0

    # Event streams
    telemetry_stream: str = "telemetry"
    mission_stream: str = "missions"
    command_stream: str = "commands"
    anomaly_stream: str = "anomalies"

    # CORS
    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:3000"]

    # Claude API (V3)
    anthropic_api_key: str = ""
    claude_model: str = "claude-sonnet-4-6"
    claude_max_tokens: int = 4096

    # RL Planner (V3)
    rl_episode_budget: int = 500
    rl_weight_target: float = 2.0
    rl_weight_terrain: float = 1.0
    rl_weight_geyser: float = 3.0
    rl_policy: str = "trained"            # heuristic (hand-tuned reward) | trained (value model in policies/value_v1.json)

    # Physics (V3)
    physics_elevation_cost_factor: float = 0.5
    physics_thermal_anomaly_scale: float = 1.0
    # Physics-based terrain (V7)
    physics_uphill_cost: float = 1.5          # extra cost per unit of elevation climbed in one step
    physics_downhill_relief: float = 0.5      # cost reduction per unit of elevation descended in one step
    physics_downhill_floor: float = 0.7       # lowest slope factor on a descent
    physics_turn_cost: float = 0.25           # extra cost, in flat-cell units, for a 90° turn (a reversal costs double)
    physics_fallout_cost: float = 1.0         # planning cost of a cell under full plume fallout

    # Fog of War (V4)
    fog_of_war: bool = True          # set FOG_OF_WAR=false to reveal all terrain at start
    sensor_range: int = 2            # cells revealed in each direction from rover position

    # Fault Protection System (V4)
    fps_wheel_stuck_retry_limit: int = 2   # retries before attempting reverse
    fps_comm_loss_retry_limit: int = 2     # wait cycles before safe mode on comm loss
    fps_safe_mode_battery_pct: float = 15.0  # below this battery % a low_battery anomaly forces safe mode
    fps_sol_anomaly_limit: int = 3           # medium-or-worse anomalies in one sol that force safe mode (0 = off)
    fps_steep_slope: float = 0.6             # |elevation| at which a stuck wheel reverses and replans at once

    # Contact watchdog (V7)
    watchdog_timeout_seconds: float = 10.0   # silence from a rover that should be transmitting before it is out of contact

    # Dynamic Terrain Events (V4)
    terrain_geyser_cycle_ticks: int = 15         # steps between geyser eruption/dormancy evaluations
    terrain_geyser_flip_prob: float = 0.35       # probability each geyser changes state per cycle
    terrain_fracture_prob_per_tick: float = 0.004  # probability crevasse spreads to adjacent cell each step
    terrain_frost_period_ticks: int = 20         # full day/night cycle length (night = half this)
    terrain_frost_cost_factor: float = 1.4       # movement cost multiplier during night frost
    terrain_geyser_model: str = "pressure"       # pressure (predictable cycles with forecasts) | random (coin flips)
    terrain_geyser_pressure_rate: float = 0.05   # mean pressure a dormant vent gains per tick (erupts at 1.0)
    terrain_geyser_eruption_ticks: int = 6       # ticks a vent erupts before it vents and goes dormant
    terrain_geyser_forecast_margin: int = 2      # ticks either side of a forecast eruption that planners treat the vent as active
    terrain_wind_drift_ticks: int = 20           # ticks between wind changes
    terrain_wind_drift_deg: float = 45.0         # largest change of wind direction per drift
    terrain_fallout_range: int = 3               # downwind reach of plume fallout, in cells, at full wind speed
    terrain_fallout_hazard_prob: float = 0.08    # geyser_proximity probability per step under full fallout
    terrain_fallout_camera_wear: float = 4.0     # extra camera wear per drive step under full fallout (× the normal step wear)

    # AEGIS Autonomous Target Selection (V4)
    aegis_max_auto_objectives: int = 10   # cap on self-generated objectives per rover (0 turns AEGIS off)

    # Communication Windows (V4)
    comm_slot_seconds: float = 60.0           # seconds between successive uplink window openings
    comm_window_duration_seconds: float = 15.0  # how long each uplink window stays open

    # Sample Chain of Custody (V5)
    sample_analysis_cost: float = 40.0      # battery units drawn by one onboard analysis
    sample_analysis_seconds: float = 4.0    # instrument run time before results are available

    # Opportunistic Science (V5)
    opportunistic_deviation_budget: int = 3        # default max cells a rover may stray off its route (0 = off)
    opportunistic_min_science: float = 6.0         # science value a feature needs to be worth a detour
    opportunistic_max_per_plan: int = 3            # detours allowed per plan execution
    opportunistic_battery_reserve_pct: float = 25.0  # battery % that must remain after detour + rest of plan

    # Shared Hazard Maps (V5)
    hazard_maps: bool = True                 # record anomalies on a shared per-mission hazard map
    hazard_spread_factor: float = 0.25       # share of a mark's penalty applied to its 8 neighbours
    hazard_max_penalty: float = 20.0         # cap on the summed penalty at one cell
    hazard_reroute_threshold: float = 3.0    # penalty ahead on its route that makes a driving rover reroute
    hazard_reroute_max_extra_steps: int = 6  # longest detour a reroute may add to avoid a hazard

    # Instrument Health (V5)
    instrument_wear_scale: float = 1.0            # multiplier on all per-use and anomaly wear
    instrument_degraded_threshold: float = 60.0   # below this an instrument may raise sensor faults
    instrument_critical_threshold: float = 25.0   # at or below this it is offline until maintained
    instrument_fault_prob_max: float = 0.35       # sensor-fault chance per use at 0 % health
    instrument_maintenance_cost: float = 30.0     # battery drawn by one recalibration
    instrument_maintenance_restore: float = 35.0  # health a recalibration restores
    instrument_ceiling_loss: float = 5.0          # recoverable ceiling lost per recalibration

    # Resource-Aware Scheduling (V5)
    sol_max_steps: int = 20                       # default drive steps per sol before a rest/charge phase
    sol_rest_seconds: float = 3.0                 # wall-clock length of a simulated rest phase
    sol_recharge: float = 250.0                   # battery units an RTG rest phase restores
    resource_battery_reserve_pct: float = 20.0    # default reserve no activity may dip below
    resource_sample_slots: int = 6                # sealed-sample cache capacity per rover


settings = Settings()
