import { memo } from 'react';
import type { FleetMission } from '@/types';
import { GEYSER_DORMANT_COLOR, TERRAIN_COLOR } from '@/theme/terrain';

const CODE_COLOR: Record<string, string> = {
  F: TERRAIN_COLOR.flat, R: TERRAIN_COLOR.rocky, I: TERRAIN_COLOR.ice, C: TERRAIN_COLOR.crater,
  G: TERRAIN_COLOR.geyser, D: GEYSER_DORMANT_COLOR, X: TERRAIN_COLOR.crevasse,
};
const DISABLED = new Set(['safe_mode', 'stuck', 'comm_lost', 'error']);

/** Terrain rows are static between polls, so they render once per change rather than every rover tick. */
const Terrain = memo(function Terrain({ rows }: { rows: string[] }) {
  return (
    <g shapeRendering="crispEdges">
      {rows.flatMap((row, y) => [...row].map((code, x) => {
        const charted = code === code.toUpperCase();
        return (
          <rect key={`${x},${y}`} x={x} y={y} width={1} height={1}
            fill={charted ? CODE_COLOR[code] : undefined}
            style={charted ? undefined : { fill: 'var(--fog)' }} />
        );
      }))}
    </g>
  );
});

/** A compact, non-interactive mission map: terrain under fog, objectives, rover trails and live positions. */
export function FleetMiniMap({ mission, roverColors }: { mission: FleetMission; roverColors: string[] }) {
  const { width: w, height: h } = mission;
  if (!w || !h) return null;
  return (
    <svg className="fleet-minimap" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet" role="img"
      aria-label={`${mission.name}: ${mission.rovers.length} rovers on a ${w} by ${h} grid`}>
      <Terrain rows={mission.terrain} />
      {mission.is_night && <rect width={w} height={h} fill="rgba(40,70,140,0.18)" />}
      {mission.objectives.map((o, i) => (
        <rect key={i} x={o.x + 0.12} y={o.y + 0.12} width={0.76} height={0.76} rx={0.12} fill="none"
          stroke={o.completed ? '#3ddc97' : '#f5b544'} strokeWidth={0.14} strokeDasharray={o.completed ? undefined : '0.25 0.15'} />
      ))}
      {mission.rovers.map((r, i) => {
        const color = roverColors[i % roverColors.length];
        const pts = [...r.trail, [r.x, r.y] as [number, number]].map(([x, y]) => `${x + 0.5},${y + 0.5}`).join(' ');
        return (
          <g key={r.id}>
            {r.trail.length > 0 && <polyline points={pts} fill="none" stroke={color} strokeOpacity={0.55} strokeWidth={0.22} strokeLinecap="round" strokeLinejoin="round" />}
            {(DISABLED.has(r.state) || r.out_of_contact) && (
              <circle cx={r.x + 0.5} cy={r.y + 0.5} r={0.7} fill="none" style={{ stroke: 'var(--c-danger)' }} strokeWidth={0.12}>
                <animate attributeName="r" values="0.5;0.95;0.5" dur="1.6s" repeatCount="indefinite" />
              </circle>
            )}
            <circle cx={r.x + 0.5} cy={r.y + 0.5} r={0.36} fill={color} stroke="rgba(0,0,0,0.55)" strokeWidth={0.08}>
              <title>{`${r.name}: ${r.state.replace('_', ' ')}, ${r.battery_pct.toFixed(0)} % battery, sol ${r.sol}`}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}
