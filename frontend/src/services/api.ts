import axios from 'axios';
import type {
  HazardMap, InstrumentKind, InstrumentReport, MissionMetrics, FleetOverview, ContactStatus, ExplorationMap, CellEdit, EditCellsResult,
  CheckpointSummary, BranchRequest, BranchResult, BranchInfo, CompareResult,
  Mission, Rover, Environment, Plan, Anomaly, TelemetryEvent,
  AutonomyLevel, AegisProposal, CommStatus, UplinkCommand, UplinkResult, Sample, SampleSummary, RlPolicies, RlPolicyId } from '@/types';

const http = axios.create({
  baseURL: '/api/v1',
  headers: { 'Content-Type': 'application/json' },
});

// ─── Missions ────────────────────────────────────────────────────────────────

export interface CreateMissionPayload {
  name: string;
  description?: string;
  environment_id?: string;
  grid_width?: number;
  grid_height?: number;
  objectives?: {
    type: string;
    target_x: number;
    target_y: number;
    description?: string;
    priority?: number;
  }[];
}

export const missionsApi = {
  list: () => http.get<Mission[]>('/missions/').then(r => r.data),
  get: (id: string) => http.get<Mission>(`/missions/${id}`).then(r => r.data),
  create: (payload: CreateMissionPayload) =>
    http.post<Mission>('/missions/', payload).then(r => r.data),
  update: (id: string, payload: Partial<Pick<Mission, 'name' | 'description' | 'status'>>) =>
    http.patch<Mission>(`/missions/${id}`, payload).then(r => r.data),
  delete: (id: string) => http.delete(`/missions/${id}`),
  start: (id: string) => http.post<Mission>(`/missions/${id}/start`).then(r => r.data),
  complete: (id: string) => http.post<Mission>(`/missions/${id}/complete`).then(r => r.data),
  getEnvironment: (id: string) =>
    http.get<Environment>(`/missions/${id}/environment`).then(r => r.data),
  editCells: (id: string, edits: CellEdit[]) =>
    http.patch<EditCellsResult>(`/missions/${id}/environment/cells`, { edits }).then(r => r.data),
};

// ─── Planning ────────────────────────────────────────────────────────────────

export const planningApi = {
  autoPlan: (payload: { mission_id: string; rover_id: string; start_x?: number; start_y?: number; planner?: string; rl_policy?: RlPolicyId }) =>
    http.post<Plan>('/planning/auto', payload).then(r => r.data),
  manualPlan: (payload: { mission_id: string; rover_id: string; waypoints: [number, number][] }) =>
    http.post<Plan>('/planning/manual', payload).then(r => r.data),
  multiAgentPlan: (payload: { mission_id: string; rover_ids: string[]; optimize_science?: boolean }) =>
    http.post<Plan[]>('/planning/multi-agent', payload).then(r => r.data),
  getPlan: (id: string) => http.get<Plan>(`/planning/${id}`).then(r => r.data),
  getMissionPlan: (missionId: string) =>
    http.get<Plan>(`/planning/mission/${missionId}`).then(r => r.data),
  listMissionPlans: (missionId: string) =>
    http.get<Plan[]>(`/planning/mission/${missionId}/all`).then(r => r.data),
  policies: () => http.get<RlPolicies>('/planning/policies').then(r => r.data),
};

// ─── Simulation ──────────────────────────────────────────────────────────────

export const simulationApi = {
  spawnRover: (payload: { mission_id: string; name: string; start_x?: number; start_y?: number }) =>
    http.post<Rover>('/simulation/rovers', payload).then(r => r.data),
  listRovers: (mission_id?: string) =>
    http.get<Rover[]>('/simulation/rovers', { params: { mission_id } }).then(r => r.data),
  getRover: (id: string) => http.get<Rover>(`/simulation/rovers/${id}`).then(r => r.data),
  runPlan: (payload: { mission_id: string; plan_id: string }) =>
    http.post('/simulation/run', payload).then(r => r.data),
  stop: (missionId: string) =>
    http.post(`/simulation/${missionId}/stop`).then(r => r.data),
  status: (missionId: string) =>
    http.get(`/simulation/${missionId}/status`).then(r => r.data),
  setAutonomy: (roverId: string, level: AutonomyLevel) =>
    http.patch<UplinkResult>(`/simulation/rovers/${roverId}/autonomy`, { level }).then(r => r.data),
  setDeviationBudget: (roverId: string, budget: number) =>
    http.patch<UplinkResult>(`/simulation/rovers/${roverId}/deviation-budget`, { budget }).then(r => r.data),
  setResourceBudget: (roverId: string, budget: { max_steps_per_sol?: number; battery_reserve_pct?: number }) =>
    http.patch<UplinkResult>(`/simulation/rovers/${roverId}/resource-budget`, budget).then(r => r.data),
  instruments: (roverId: string) =>
    http.get<InstrumentReport>(`/simulation/rovers/${roverId}/instruments`).then(r => r.data),
  maintainInstrument: (roverId: string, kind: InstrumentKind) =>
    http.post<UplinkResult>(`/simulation/rovers/${roverId}/instruments/${kind}/maintain`).then(r => r.data),
  getAegisProposal: (roverId: string) =>
    http.get<AegisProposal>(`/simulation/rovers/${roverId}/aegis-proposal`).then(r => r.data),
  approveAegisProposal: (roverId: string, missionId: string) =>
    http.post<UplinkResult>(`/simulation/rovers/${roverId}/aegis-proposal/approve`, null, {
      params: { mission_id: missionId },
    }).then(r => r.data),
  rejectAegisProposal: (roverId: string) =>
    http.post<UplinkResult>(`/simulation/rovers/${roverId}/aegis-proposal/reject`).then(r => r.data),
  /** Send a rover to a ground-selected cell; gated by the uplink window (V6). */
  sendToTarget: (roverId: string, x: number, y: number) =>
    http.post<UplinkResult>(`/simulation/rovers/${roverId}/target`, { x, y }).then(r => r.data),
};

// ─── Telemetry ───────────────────────────────────────────────────────────────

export const telemetryApi = {
  getEvents: (missionId: string, limit = 100) =>
    http.get<TelemetryEvent[]>(`/telemetry/events/${missionId}`, { params: { limit } }).then(r => r.data),
  /** The newest `limit` events of the given telemetry types, oldest first. */
  getLatestOfTypes: (missionId: string, types: string[], limit = 30) =>
    http.get<TelemetryEvent[]>(`/telemetry/events/${missionId}`, { params: { limit, types: types.join(',') } }).then(r => r.data),
  contact: (missionId: string) =>
    http.get<ContactStatus[]>(`/telemetry/contact/${missionId}`).then(r => r.data),
  getAnomalies: (missionId?: string) => {
    const url = missionId ? `/telemetry/anomalies/${missionId}` : '/telemetry/anomalies';
    return http.get<Anomaly[]>(url).then(r => r.data);
  },
  resolveAnomaly: (anomalyId: string, resolution = 'ignored') =>
    http.patch<UplinkResult>(`/telemetry/anomalies/${anomalyId}/resolve`, { resolution }).then(r => r.data),
  dismissAll: (missionId: string) =>
    http.post<{ delivered: Anomaly[]; queued: UplinkCommand[] }>(`/telemetry/anomalies/${missionId}/dismiss-all`).then(r => r.data),
};

// ─── Communication Windows ───────────────────────────────────────────────────

export const commApi = {
  status: () => http.get<CommStatus>('/comm/status').then(r => r.data),
  queue: (missionId: string) => http.get<UplinkCommand[]>(`/comm/${missionId}/queue`).then(r => r.data),
};

// ─── Samples (V5) ────────────────────────────────────────────────────────────

export const samplesApi = {
  list: (missionId: string) => http.get<Sample[]>(`/samples/mission/${missionId}`).then(r => r.data),
  summary: (missionId: string) => http.get<SampleSummary>(`/samples/mission/${missionId}/summary`).then(r => r.data),
  analyse: (sampleId: string) => http.post<UplinkResult>(`/samples/${sampleId}/analyse`).then(r => r.data),
  archive: (sampleId: string, note = '') => http.post<Sample>(`/samples/${sampleId}/archive`, { note }).then(r => r.data),
};

// ─── Shared Hazard Maps ──────────────────────────────────────────────────────

export const hazardsApi = {
  get: (missionId: string) => http.get<HazardMap>(`/hazards/mission/${missionId}`).then(r => r.data),
  clear: (missionId: string) => http.delete<{ mission_id: string; removed: number }>(`/hazards/mission/${missionId}`).then(r => r.data),
};

// ─── Mission Replay & What-If ────────────────────────────────────────────────

export const replayApi = {
  checkpoints: (missionId: string) =>
    http.get<CheckpointSummary[]>(`/replay/missions/${missionId}/checkpoints`).then(r => r.data),
  saveCheckpoint: (missionId: string, label = '') =>
    http.post<CheckpointSummary>(`/replay/missions/${missionId}/checkpoints`, { label }).then(r => r.data),
  branch: (checkpointId: string, req: BranchRequest) =>
    http.post<BranchResult>(`/replay/checkpoints/${checkpointId}/branch`, req).then(r => r.data),
  branches: (missionId: string) =>
    http.get<BranchInfo[]>(`/replay/missions/${missionId}/branches`).then(r => r.data),
  compare: (a: string, b: string) =>
    http.get<CompareResult>('/replay/compare', { params: { a, b } }).then(r => r.data),
};

// ─── Multi-Mission Fleet View ────────────────────────────────────────────────

export const fleetApi = {
  overview: () => http.get<FleetOverview>('/fleet/overview').then(r => r.data),
};

// ─── Operations Metrics ──────────────────────────────────────────────────────

export const metricsApi = {
  all: () => http.get<MissionMetrics[]>('/metrics/missions').then(r => r.data),
  mission: (missionId: string) => http.get<MissionMetrics>(`/metrics/missions/${missionId}`).then(r => r.data),
  exploration: (missionId: string) => http.get<ExplorationMap>(`/metrics/missions/${missionId}/exploration`).then(r => r.data),
};

// ─── Explainability ──────────────────────────────────────────────────────────

export type ExplainSubject = 'plan' | 'mission' | 'anomaly' | 'samples' | 'instruments';

export const explainApi = {
  plan: (planId: string) => http.get(`/explain/plan/${planId}`).then(r => r.data),
  mission: (missionId: string) => http.get(`/explain/mission/${missionId}`).then(r => r.data),
  anomaly: (anomalyId: string) => http.get(`/explain/anomaly/${anomalyId}`).then(r => r.data),
  llmStream: (subject: ExplainSubject, id: string): EventSource =>
    new EventSource(`/api/v1/explain/llm/${subject}/${id}`),
};
