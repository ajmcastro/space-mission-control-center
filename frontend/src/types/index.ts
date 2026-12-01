// ─── Domain types mirroring the backend Pydantic models ───────────────────

export type MissionStatus =
  | 'draft' | 'planned' | 'active' | 'paused'
  | 'completed' | 'failed' | 'aborted';

export type ObjectiveType =
  | 'reach_waypoint' | 'collect_sample' | 'survey_area'
  | 'investigate_anomaly' | 'return_to_base';

export interface Objective {
  id: string;
  type: ObjectiveType;
  target_x: number;
  target_y: number;
  description: string;
  priority: number;
  completed: boolean;
  completed_at: string | null;
}

export interface Mission {
  id: string;
  name: string;
  description: string;
  status: MissionStatus;
  environment_id: string;
  rover_ids: string[];
  objectives: Objective[];
  plan_id: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  progress_pct: number;
  /** What-if branches (V5): the mission and checkpoint this one was branched from. */
  branch_of?: string | null;
  branch_checkpoint_id?: string | null;
}

export type RoverState =
  | 'idle' | 'moving' | 'sampling' | 'analysing' | 'charging'
  | 'stuck' | 'comm_lost' | 'error' | 'safe_mode';

export type AutonomyLevel = 'supervised' | 'semi_autonomous' | 'fully_autonomous';

export interface AegisProposal {
  pending: boolean;
  x?: number;
  y?: number;
  score?: number;
  reason?: string;
}

export interface RoverSpec {
  max_battery: number;
  move_cost_per_cell: number;
  sample_cost: number;
  comm_cost: number;
  max_speed_cells_per_step: number;
}

export interface Rover {
  id: string;
  name: string;
  mission_id: string | null;
  state: RoverState;
  x: number;
  y: number;
  battery: number;
  battery_pct: number;
  spec: RoverSpec;
  path_history: [number, number][];
  samples_collected: number;
  steps_taken: number;
  total_distance: number;
  anomalies_encountered: number;
  created_at: string;
  // FPS fields (V4)
  anomaly_streak: number;
  safe_mode_reason: string | null;
  // AEGIS fields (V4)
  autonomy_level: AutonomyLevel;
  aegis_objectives_generated: number;
  deviation_budget: number;
  opportunistic_detours: number;
  hazard_reroutes: number;
  instruments: Instrument[];
  budget: ResourceBudget;
  sol_state: SolState;
}

export type TerrainType = 'flat' | 'rocky' | 'ice' | 'crater' | 'geyser' | 'crevasse';

export interface Cell {
  x: number;
  y: number;
  terrain: TerrainType;
  elevation: number;
  has_sample: boolean;
  is_visited: boolean;
  revealed: boolean;       // false = fog of war; terrain details hidden until rover enters sensor range
  geyser_active: boolean;  // true = erupting (hazardous); false = dormant (safe, high science value)
  science_value: number;   // composite science score [0–10]: geyser proximity + ice-water interface + crater proximity
  geyser_pressure: number | null;  // pressure-model vents (V7): 0 … 1, erupts at 1, vents back to 0
  fallout: number;         // plume fallout from upwind erupting vents (V7), 0 … 1
}

export interface Grid {
  width: number;
  height: number;
  cells: Cell[][];
}

export interface Environment {
  id: string;
  name: string;
  grid: Grid;
  temperature_k: number;
  pressure_pa: number;
  active_geysers: [number, number][];
  hazard_zones: [number, number][];
  // Dynamic terrain state (V4)
  sim_tick: number;
  is_night: boolean;
  // Physics-based terrain (V7)
  wind: Wind;
  geyser_forecast: GeyserForecast[];   // empty with TERRAIN_GEYSER_MODEL=random
}

export interface Wind {
  direction_deg: number;   // the way it blows toward: 0° = +x (east), 90° = +y (down the map)
  speed: number;           // 0 … 1
  changed_tick: number;
}

export interface GeyserForecast {
  x: number;
  y: number;
  active: boolean;
  pressure: number;
  next_change_tick: number;
  ticks_until: number;
  eta_seconds: number;
  next_eruption_tick: number;
}

/** GET /planning/policies (V7): the RL planner's policies and which one is the default. */
export type RlPolicyId = 'heuristic' | 'trained';
export interface RlPolicies {
  default: RlPolicyId;
  policies: {
    id: RlPolicyId;
    label: string;
    description: string;
    model?: { name: string; features: string[]; fit: { samples: number; mae: number; r2: number }; environments: number };
  }[];
}

/** plan.metadata.physics (V7): what slope, turns and fallout did to the planned route. */
export interface RoutePhysics {
  turns: number;
  climb: number;
  descent: number;
  fallout_steps: number;
  vent_crossings: number;
}

export type AnomalyType =
  | 'wheel_stuck' | 'comm_loss' | 'energy_spike' | 'sensor_fault'
  | 'geyser_proximity' | 'low_battery' | 'path_blocked' | 'unknown';

export type AnomalySeverity = 'low' | 'medium' | 'high' | 'critical';

export interface Anomaly {
  id: string;
  type: AnomalyType;
  severity: AnomalySeverity;
  mission_id: string;
  rover_id: string;
  x: number;
  y: number;
  description: string;
  instrument?: InstrumentKind | null;
  detected_at: string;
  resolved_at: string | null;
  resolution: string;
}

export type PlannerType = 'manual' | 'astar' | 'rl' | 'multi_agent';

export interface PlanStep {
  sequence: number;
  command: {
    id: string;
    type: string;
    target_x: number | null;
    target_y: number | null;
    status: string;
  };
  estimated_battery_cost: number;
  rationale: string;
}

export interface Plan {
  id: string;
  mission_id: string;
  rover_id: string;
  planner: PlannerType;
  steps: PlanStep[];
  waypoints: [number, number][];
  estimated_total_battery: number;
  estimated_steps: number;
  total_commands: number;
  created_at: string;
  metadata: Record<string, unknown>;
}

export interface TelemetryEvent {
  id: string;
  type: string;
  mission_id: string;
  rover_id: string;
  timestamp: string;
  x: number | null;
  y: number | null;
  battery: number | null;
  battery_pct: number | null;
  payload: Record<string, unknown>;
}

// ─── Communication Windows (V4) ────────────────────────────────────────────

export type UplinkKind =
  | 'resolve_anomaly' | 'set_autonomy' | 'aegis_approve' | 'aegis_reject' | 'ground_target' | 'analyse_sample' | 'set_deviation_budget'
  | 'instrument_maintenance' | 'set_resource_budget' | 'contact_recovery';

export interface UplinkCommand {
  id: string;
  mission_id: string;
  rover_id: string;
  kind: UplinkKind;
  payload: Record<string, unknown>;
  queued_at: string;
  delivered: boolean;
  delivered_at: string | null;
  /** When the uplink flusher is expected to deliver it (next window opening, or next poll after a failed attempt). */
  estimated_delivery_at: string | null;
  delivery_attempts: number;
  last_error: string | null;
}

export interface CommStatus {
  open: boolean;
  seconds_until_next_open: number;
  seconds_until_close: number;
  slot_seconds: number;
  window_duration_seconds: number;
}

export interface UplinkResult {
  delivered: boolean;
  uplink: UplinkCommand | null;
  result: Record<string, unknown> | null;
}

// ─── Sample Chain of Custody (V5) ────────────────────────────────────────────

export type SampleState = 'collected' | 'analysing' | 'analysed' | 'archived';

export interface CustodyEntry {
  at: string;
  state: SampleState;
  actor: string;
  note: string;
}

export interface SampleAnalysis {
  water_ice_pct: number;
  salinity_ppt: number;
  silica_ppm: number;
  organics_ppm: number;
  phosphate_ppm: number;
  h2_detected: boolean;
  ph: number;
  significance: number;
  flags: string[];
  summary: string;
  spectrometer_health?: number | null;
  provisional?: boolean;
}

export interface Sample {
  id: string;
  code: string;
  mission_id: string;
  rover_id: string;
  rover_name: string;
  x: number;
  y: number;
  terrain: TerrainType;
  elevation: number;
  science_value: number;
  geyser_distance: number | null;
  sim_tick: number;
  night: boolean;
  opportunistic: boolean;
  collected_at: string;
  state: SampleState;
  analysis: SampleAnalysis | null;
  analysed_at: string | null;
  archived_at: string | null;
  custody: CustodyEntry[];
}

export interface SampleSummary {
  mission_id: string;
  total: number;
  analysis_cost: number;
  analysis_seconds: number;
  by_state: Record<SampleState, number>;
  by_terrain: Record<string, number>;
  by_rover: Record<string, number>;
  mean_significance: number | null;
  flags: Record<string, number>;
  top: { id: string; code: string; significance: number; summary: string }[];
}

// ─── Opportunistic Science (V5) ──────────────────────────────────────────────

export interface OpportunisticDeviation {
  timestamp: string;
  x: number;
  y: number;
  kind: 'sample' | 'feature';
  reason: string;
  off_path: number;
  budget: number;
  extra_steps: number;
  battery_cost: number;
  rejoin: [number, number];
  score: number;
  from: [number, number];
}

// ─── Shared Hazard Maps (V5) ─────────────────────────────────────────────────

export interface HazardMark {
  id: string;
  mission_id: string;
  x: number;
  y: number;
  anomaly_type: AnomalyType;
  severity: AnomalySeverity;
  rover_id: string;
  rover_name: string;
  penalty: number;
  at: string;
}

export interface HazardCell {
  x: number;
  y: number;
  /** Extra A* cost to enter this cell. */
  penalty: number;
  /** Anomalies recorded at this exact cell (0 = penalty spread from a neighbour). */
  marks: number;
  types: string[];
  rovers: string[];
  last_at: string | null;
}

export interface HazardMap {
  mission_id: string;
  version: number;
  cells: HazardCell[];
  marks: HazardMark[];
  total_penalty: number;
}

export interface HazardAvoidance {
  known_hazard_cells: number;
  avoided: [number, number][];
  crossed: [number, number][];
  extra_steps: number;
}

export interface HazardReroute {
  timestamp: string;
  from: [number, number];
  end: [number, number];
  avoided: [number, number][];
  extra_steps: number;
  exposure_before: number;
  exposure_after: number;
  sources: string[];
  shared: boolean;
  rover_name: string;
}

// ─── Instrument Health (V5) ──────────────────────────────────────────────────

export type InstrumentKind = 'camera' | 'drill' | 'spectrometer';
export type InstrumentStatus = 'nominal' | 'degraded' | 'offline';

export interface Instrument {
  kind: InstrumentKind;
  health: number;
  /** The most a recalibration can restore; drops with each recalibration. */
  ceiling: number;
  uses: number;
  faults: number;
  maintenance_count: number;
  last_used_at: string | null;
  last_fault_at: string | null;
  last_maintained_at: string | null;
  status: InstrumentStatus;
}

export interface MaintenanceRecommendation {
  instrument: InstrumentKind;
  priority: 'high' | 'medium' | 'low';
  action: string;
  reason: string;
  uses_until_degraded: number | null;
}

export interface InstrumentReport {
  rover_id: string;
  rover_name: string;
  instruments: Instrument[];
  recommendations: MaintenanceRecommendation[];
  maintenance_cost: number;
  /** Sensor-fault chance per use, 0–1. */
  fault_chance: Record<InstrumentKind, number>;
  uses_until_degraded: Record<InstrumentKind, number | null>;
  degraded_threshold: number;
  offline_threshold: number;
}

// ─── Operations Metrics (V5) ─────────────────────────────────────────────────

export interface Deviations {
  detours: number;
  hazard_reroutes: number;
  replans: number;
  recovery_moves: number;
}

export interface RoverMetrics {
  rover_id: string;
  name: string;
  state: RoverState;
  battery_consumed: number;
  samples: number;
  science_return_rate: number | null;
  executed_steps: number;
  on_plan_steps: number;
  plan_adherence_pct: number | null;
  deviations: Deviations;
  uptime_pct: number | null;
  downtime_seconds: number;
  cells_visited: number;
}

export interface MissionMetrics {
  mission_id: string;
  name: string;
  status: MissionStatus;
  computed_at: string;
  has_activity: boolean;
  samples: number;
  science_value: number;
  battery_consumed: number;
  /** Samples per full charge (1 000 battery units) consumed. */
  science_return_rate: number | null;
  executed_steps: number;
  on_plan_steps: number;
  plan_adherence_pct: number | null;
  deviations: Deviations;
  rover_seconds: number;
  downtime_seconds: number;
  uptime_pct: number | null;
  cells_visited: number;
  total_cells: number;
  coverage_pct: number | null;
  charted_pct: number | null;
  /** Share of the charted science value on cells a rover has traversed or sampled (V7). */
  science_coverage_pct: number | null;
  objectives_pct: number;
  anomalies: number;
  mttr_seconds: number | null;
  rovers: RoverMetrics[];
}

// ─── Resource-Aware Scheduling (V5) ──────────────────────────────────────────

export interface ResourceBudget {
  sample_slots: number;
  max_steps_per_sol: number;
  battery_reserve_pct: number;
}

export interface SolState {
  sol: number;
  steps_this_sol: number;
  rests: number;
  deferrals: number;
  refusals: number;
  /** Medium-or-worse anomalies since the last rest; reaching `anomaly_limit` puts the rover in safe mode. */
  anomalies_this_sol: number;
  /** FPS_SOL_ANOMALY_LIMIT (0 = no limit). */
  anomaly_limit: number;
}

export interface SolForecastEntry {
  sol: number;
  first_step: number;
  last_step: number;
  drive_steps: number;
  battery_used: number;
  rest_reason: string | null;
}

export interface SolPlan {
  sols: SolForecastEntry[];
  predicted_sols: number;
  rests: number;
  refused_samples: number;
  end_battery_pct: number;
  max_steps_per_sol: number;
  battery_reserve_pct: number;
  sample_slots: number;
  samples_held: number;
}

// ─── Multi-Mission Fleet View (V5) ───────────────────────────────────────────

export interface FleetRover {
  id: string;
  name: string;
  x: number;
  y: number;
  state: RoverState;
  battery_pct: number;
  sol: number;
  trail: [number, number][];
  /** Flagged by the contact watchdog. */
  out_of_contact: boolean;
  /** Seconds since ground last heard from it, while it should be transmitting. */
  seconds_silent: number | null;
}

export interface FleetMission {
  mission_id: string;
  name: string;
  status: MissionStatus;
  progress_pct: number;
  width: number;
  height: number;
  /** One string per row of one-letter terrain codes (F R I C G D X); lower case = uncharted. */
  terrain: string[];
  is_night: boolean;
  rovers: FleetRover[];
  objectives: { x: number; y: number; completed: boolean }[];
  pending_anomalies: number;
  critical_anomalies: number;
  rovers_needing_attention: number;
  queued_uplinks: number;
}

export interface FleetAlert {
  anomaly_id: string;
  mission_id: string;
  mission_name: string;
  rover_id: string;
  rover_name: string;
  type: AnomalyType;
  severity: AnomalySeverity;
  description: string;
  x: number;
  y: number;
  detected_at: string;
}

export interface FleetSummary {
  active_missions: number;
  active_rovers: number;
  rovers_by_state: Partial<Record<RoverState, number>>;
  rovers_needing_attention: number;
  rovers_out_of_contact: number;
  pending_anomalies: number;
  critical_anomalies: number;
  samples_collected: number;
  samples_analysed: number;
  opportunistic_detours: number;
  science_events: number;
  queued_uplinks: number;
  mean_battery_pct: number | null;
}

export interface FleetOverview {
  generated_at: string;
  summary: FleetSummary;
  missions: FleetMission[];
  alerts: FleetAlert[];
}

// ─── Mission Replay & What-If (V5) ───────────────────────────────────────────

export type CheckpointReason = 'plan_started' | 'sol_ended' | 'mission_completed' | 'manual';
export type BranchStrategy = 'multi_agent' | 'multi_agent_science' | 'astar' | 'rl';

export interface CheckpointSummary {
  id: string;
  mission_id: string;
  reason: CheckpointReason;
  label: string;
  created_at: string;
  summary: {
    objectives_done: number;
    objectives_total: number;
    progress_pct: number;
    samples: number;
    hazard_marks: number;
    rovers: { name: string; x: number; y: number; state: RoverState; battery_pct: number; sol: number }[];
  };
}

export interface BranchRequest {
  name?: string;
  strategy: BranchStrategy;
  deviation_budget?: number;
  max_steps_per_sol?: number;
  battery_reserve_pct?: number;
  auto_run?: boolean;
}

export interface BranchResult {
  mission: Mission;
  checkpoint_id: string;
  strategy: BranchStrategy;
  plan_ids: string[];
  started: boolean;
}

export interface BranchInfo {
  mission_id: string;
  name: string;
  status: MissionStatus;
  created_at: string;
  checkpoint_id: string | null;
  checkpoint_label: string | null;
  progress_pct: number;
}

export interface KpiDelta {
  key: string;
  label: string;
  a: number | null;
  b: number | null;
  delta: number | null;
  better: 'a' | 'b' | 'same' | null;
  unit: string;
}

export interface CompareSide {
  mission_id: string;
  name: string;
  status: MissionStatus;
  branch_of: string | null;
  objectives_done: number;
  objectives_total: number;
  metrics: MissionMetrics;
  map: FleetMission;
}

export interface CompareResult {
  a: CompareSide;
  b: CompareSide;
  kpis: KpiDelta[];
  diverged_at: CheckpointSummary | null;
}

// ─── Contact watchdog (V7) ───────────────────────────────────────────────────

/** Ground's view of whether it can hear a rover (GET /telemetry/contact/{mission_id}). */
export interface ContactStatus {
  rover_id: string;
  mission_id: string;
  last_heard_at: string | null;
  seconds_silent: number | null;
  /** Driving a plan, moving or sampling: it should be sending telemetry. */
  expected_to_transmit: boolean;
  out_of_contact: boolean;
  lost_at: string | null;
  recovery_uplink_id: string | null;
}

// ─── Exploration map (V7) ────────────────────────────────────────────────────

export interface ExplorationMap {
  mission_id: string;
  width: number;
  height: number;
  /** One string per row, a digit per cell indexing `legend`. */
  levels: string[];
  legend: ('uncharted' | 'charted' | 'traversed' | 'sampled' | 'analysed')[];
  counts: Record<string, number>;
  science_coverage_pct: number | null;
}

// ─── Terrain editor (V7) ─────────────────────────────────────────────────────

/** One cell change; unset fields keep their current value. */
export interface CellEdit {
  x: number;
  y: number;
  terrain?: TerrainType;
  has_sample?: boolean;
  geyser_active?: boolean;
}

export interface EditCellsResult {
  applied: number;
  /** Applied to the environment shared by rovers that are driving right now. */
  live: boolean;
  /** Cells that became a crevasse or an active geyser. */
  blocking: [number, number][];
  cells: Cell[];
}
