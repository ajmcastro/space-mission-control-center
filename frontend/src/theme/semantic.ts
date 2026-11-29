import type { CSSProperties } from 'react';
import {
  Camera, Drill, Microscope,
  Cog, RadioTower, Zap, ScanLine, Flame, BatteryLow, Construction, CircleHelp,
  MapPin, FlaskConical, Telescope, TriangleAlert, House, type LucideIcon,
} from 'lucide-react';
import type {
  InstrumentKind, InstrumentStatus,
  AnomalySeverity, AnomalyType, AutonomyLevel, MissionStatus, ObjectiveType, RoverState, SampleState,
} from '@/types';

/**
 * Semantic tones map to CSS custom properties (`--c-*`) defined per theme in
 * globals.css, so a single tone renders with readable contrast in both themes.
 */
export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'cyan' | 'orange' | 'neutral' | 'accent';

export function toneVar(t: Tone): string {
  return t === 'accent' ? 'var(--accent)' : `var(--c-${t})`;
}

export function tone(t: Tone): CSSProperties {
  return { ['--tone' as string]: toneVar(t) };
}

export const ROVER_STATE_TONE: Record<RoverState, Tone> = {
  idle: 'ok', moving: 'info', sampling: 'warn', analysing: 'violet', charging: 'violet',
  stuck: 'danger', comm_lost: 'orange', error: 'danger', safe_mode: 'cyan',
};

export const MISSION_STATUS_TONE: Record<MissionStatus, Tone> = {
  draft: 'neutral', planned: 'accent', active: 'ok', paused: 'warn',
  completed: 'violet', failed: 'danger', aborted: 'danger',
};

export const SEVERITY_TONE: Record<AnomalySeverity, Tone> = {
  low: 'ok', medium: 'warn', high: 'orange', critical: 'danger',
};

export const SAMPLE_STATE_TONE: Record<SampleState, Tone> = {
  collected: 'warn', analysing: 'violet', analysed: 'ok', archived: 'neutral',
};

export const INSTRUMENT_STATUS_TONE: Record<InstrumentStatus, Tone> = {
  nominal: 'ok', degraded: 'warn', offline: 'danger',
};

export const INSTRUMENT_ICON: Record<InstrumentKind, LucideIcon> = {
  camera: Camera, drill: Drill, spectrometer: Microscope,
};

export const INSTRUMENT_LABEL: Record<InstrumentKind, string> = {
  camera: 'Camera', drill: 'Drill', spectrometer: 'Spectrometer',
};

/** Operations KPI tones. Adherence below 100 % is often onboard autonomy doing its job, so it only warns when low. */
export function adherenceTone(v: number | null): Tone {
  return v == null ? 'neutral' : v >= 85 ? 'ok' : v >= 60 ? 'info' : 'warn';
}

export function uptimeTone(v: number | null): Tone {
  return v == null ? 'neutral' : v >= 95 ? 'ok' : v >= 80 ? 'warn' : 'danger';
}

export function significanceTone(score: number): Tone {
  if (score >= 7) return 'ok';
  if (score >= 4) return 'warn';
  return 'neutral';
}

export const SEVERITY_ORDER: Record<AnomalySeverity, number> = {
  critical: 0, high: 1, medium: 2, low: 3,
};

export const AUTONOMY_META: Record<AutonomyLevel, { label: string; tone: Tone; blurb: string }> = {
  supervised:       { label: 'Supervised', tone: 'neutral', blurb: 'Proposes targets and waits for ground approval' },
  semi_autonomous:  { label: 'Semi-auto',  tone: 'info',    blurb: 'Self-directs within explored terrain' },
  fully_autonomous: { label: 'Full auto',  tone: 'violet',  blurb: 'Full AEGIS: explores any reachable cell' },
};

export const ANOMALY_ICON: Record<AnomalyType, LucideIcon> = {
  wheel_stuck: Cog, comm_loss: RadioTower, energy_spike: Zap, sensor_fault: ScanLine,
  geyser_proximity: Flame, low_battery: BatteryLow, path_blocked: Construction, unknown: CircleHelp,
};

export const OBJECTIVE_ICON: Record<ObjectiveType, LucideIcon> = {
  reach_waypoint: MapPin, collect_sample: FlaskConical, survey_area: Telescope,
  investigate_anomaly: TriangleAlert, return_to_base: House,
};

export const RESOLUTION_LABEL: Record<string, string> = {
  pending: 'Pending', auto_recovered: 'Auto-recovered',
  replanned: 'Replanned', aborted: 'Aborted', ignored: 'Dismissed',
};

export function resolveActionLabel(type: AnomalyType): string {
  if (type === 'comm_loss') return 'Restore comms';
  if (type === 'low_battery') return 'Recharge';
  return 'Dismiss';
}

export function batteryTone(pct: number): Tone {
  if (pct > 50) return 'ok';
  if (pct > 20) return 'warn';
  return 'danger';
}

export const ROVER_COLOR_VARS = ['var(--rover-1)', 'var(--rover-2)', 'var(--rover-3)', 'var(--rover-4)'];

export function roverColorVar(index: number): string {
  return ROVER_COLOR_VARS[((index % 4) + 4) % 4];
}

export function humanize(s: string): string {
  return s.replace(/_/g, ' ');
}

/** Reads a resolved CSS custom property, for libraries (SVG/canvas/WebGL) that need a literal colour. */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
