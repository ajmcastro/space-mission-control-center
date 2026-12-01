import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Flame, Moon, Snowflake, Construction, Wind as WindIcon, Gauge } from 'lucide-react';
import type { Environment, GeyserForecast, HazardCell, Rover, TerrainType } from '@/types';
import { FALLOUT_COLOR, falloutOpacity, ventPressureColor, GEYSER_DORMANT_COLOR, TERRAIN_COLOR, TERRAIN_DESCRIPTION, TERRAIN_LABEL, hazardOverlayColor, labelOn, scienceOverlayColor, shade, EXPLORATION_LEVELS, explorationColor } from '@/theme/terrain';
import { INSTRUMENT_STATUS_TONE, ROVER_STATE_TONE, batteryTone, humanize, toneVar } from '@/theme/semantic';
import { useThemeColors } from '@/hooks/useThemeColors';
import { Badge } from '@/components/ui/primitives';
import { forecastAt, forecastText } from '@/lib/physics';

export interface MapPath {
  key: string;
  color: string;
  points: [number, number][];
}

interface GridMapProps {
  environment: Environment;
  rovers?: Rover[];
  /** Planned cells (union across rovers), used for hover details. */
  highlightPath?: [number, number][];
  /** Per-rover planned routes drawn as lines. */
  paths?: MapPath[];
  targetCells?: [number, number][];
  /** Cells with pending terrain-editor changes, outlined. */
  editedCells?: [number, number][];
  /** Fixed cell size in px; omit to fit the container width. */
  cellSize?: number;
  maxCellSize?: number;
  showScienceOverlay?: boolean;
  /** Shared hazard-map cells, drawn when showHazardOverlay is on. */
  hazards?: HazardCell[];
  showHazardOverlay?: boolean;
  /** Exploration levels[y][x] (0 uncharted … 4 analysed), drawn when showExplorationOverlay is on. */
  exploration?: number[][];
  showExplorationOverlay?: boolean;
  showTerrainLabels?: boolean;
  showLegend?: boolean;
  /** Rover colours by rover id (falls back to the theme rover palette by index). */
  roverColors?: Record<string, string>;
  onCellClick?: (x: number, y: number) => void;
}

interface Hover { clientX: number; clientY: number; x: number; y: number }

const AXIS = 18;

export function GridMap({
  environment,
  rovers = [],
  highlightPath = [],
  paths = [],
  targetCells = [],
  editedCells = [],
  cellSize: fixedCell,
  maxCellSize = 34,
  showScienceOverlay = false,
  hazards = [],
  showHazardOverlay = false,
  exploration,
  showExplorationOverlay = false,
  showTerrainLabels = false,
  showLegend = true,
  roverColors,
  onCellClick,
}: GridMapProps) {
  const { grid } = environment;
  const colors = useThemeColors();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);

  useEffect(() => {
    if (fixedCell || !wrapRef.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [fixedCell]);

  const cell = fixedCell ?? Math.max(10, Math.min(maxCellSize, Math.floor((width - AXIS) / grid.width) || 20));

  const pathSet = useMemo(() => new Set(highlightPath.map(([x, y]) => `${x},${y}`)), [highlightPath]);
  const targetSet = useMemo(() => new Set(targetCells.map(([x, y]) => `${x},${y}`)), [targetCells]);
  const hazardAt = useMemo(() => {
    const m: Record<string, HazardCell> = {};
    hazards.forEach(hc => { m[`${hc.x},${hc.y}`] = hc; });
    return m;
  }, [hazards]);
  const roverAt = useMemo(() => {
    const m: Record<string, Rover> = {};
    rovers.forEach(r => { m[`${r.x},${r.y}`] = r; });
    return m;
  }, [rovers]);
  const colorOf = useCallback(
    (r: Rover) => roverColors?.[r.id] ?? colors.rovers[Math.max(0, rovers.indexOf(r)) % 4],
    [roverColors, colors.rovers, rovers],
  );

  const w = grid.width * cell;
  const h = grid.height * cell;
  const c = (v: number) => v * cell + cell / 2;
  const line = (pts: [number, number][]) => pts.map(([x, y]) => `${c(x)},${c(y)}`).join(' ');

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left - AXIS) / cell);
    const y = Math.floor((e.clientY - rect.top - AXIS) / cell);
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) { setHover(null); return; }
    setHover({ clientX: e.clientX, clientY: e.clientY, x, y });
  };

  const hoveredCell = hover ? grid.cells[hover.y]?.[hover.x] : null;

  return (
    <div ref={wrapRef} style={{ position: 'relative', minWidth: 0 }}>
      <svg
        width={w + AXIS} height={h + AXIS}
        style={{ display: 'block', cursor: onCellClick ? 'pointer' : 'crosshair', userSelect: 'none' }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        onClick={() => hover && onCellClick?.(hover.x, hover.y)}
        role="img"
        aria-label={`Terrain map, ${grid.width} by ${grid.height} cells`}
      >
        <defs>
          <pattern id="fog-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: 'var(--fog-hatch)' }} strokeWidth="2" />
          </pattern>
          <pattern id="fallout-dots" width="5" height="5" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="0.9" fill={FALLOUT_COLOR} />
            <circle cx="4" cy="3.8" r="0.6" fill={FALLOUT_COLOR} />
          </pattern>
          <filter id="rover-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.2" />
          </filter>
        </defs>

        {/* Axis labels */}
        {Array.from({ length: grid.width }, (_, x) => (x % (cell < 16 ? 5 : cell < 22 ? 2 : 1) === 0) && (
          <text key={`ax${x}`} x={AXIS + c(x)} y={12} textAnchor="middle" fontSize={9} fill={colors['text-faint']} fontFamily="var(--font-mono)">{x}</text>
        ))}
        {Array.from({ length: grid.height }, (_, y) => (y % (cell < 16 ? 5 : cell < 22 ? 2 : 1) === 0) && (
          <text key={`ay${y}`} x={AXIS - 5} y={AXIS + c(y) + 3} textAnchor="end" fontSize={9} fill={colors['text-faint']} fontFamily="var(--font-mono)">{y}</text>
        ))}

        <g transform={`translate(${AXIS},${AXIS})`}>
          <rect width={w} height={h} rx={4} style={{ fill: 'var(--fog)' }} />

          {/* Terrain */}
          {grid.cells.map((row, y) => row.map((cl, x) => {
            const px = x * cell, py = y * cell;
            if (!cl.revealed) {
              return <rect key={`${x},${y}`} x={px} y={py} width={cell} height={cell} fill="url(#fog-hatch)" />;
            }
            const dormant = cl.terrain === 'geyser' && !cl.geyser_active;
            const base = dormant ? GEYSER_DORMANT_COLOR : TERRAIN_COLOR[cl.terrain];
            const frosty = environment.is_night && (cl.terrain === 'flat' || cl.terrain === 'ice');
            return (
              <g key={`${x},${y}`}>
                <rect x={px} y={py} width={cell} height={cell} fill={shade(base, cl.elevation ?? 0)} />
                {frosty && <rect x={px} y={py} width={cell} height={cell} fill="rgba(170,210,255,0.22)" />}
                {cl.fallout > 0 && (
                  <rect x={px} y={py} width={cell} height={cell} fill="url(#fallout-dots)" opacity={falloutOpacity(cl.fallout)} />
                )}
                {showScienceOverlay && cl.science_value > 0 && (
                  <rect x={px} y={py} width={cell} height={cell} fill={scienceOverlayColor(cl.science_value)} />
                )}
                {showExplorationOverlay && (exploration?.[y]?.[x] ?? 0) > 0 && (
                  <rect x={px} y={py} width={cell} height={cell} fill={explorationColor(exploration![y][x])} />
                )}
                {cl.terrain === 'geyser' && cl.geyser_active && (
                  <circle cx={px + cell / 2} cy={py + cell / 2} r={cell * 0.36} fill="none" stroke="#e9d5ff" strokeOpacity={0.55} strokeWidth={1}>
                    <animate attributeName="r" values={`${cell * 0.18};${cell * 0.46}`} dur="2.2s" repeatCount="indefinite" />
                    <animate attributeName="stroke-opacity" values="0.8;0" dur="2.2s" repeatCount="indefinite" />
                  </circle>
                )}
                {dormant && cl.geyser_pressure != null && cell >= 16 && (() => {
                  // Pressure gauge: the ring fills as the vent builds towards its next eruption.
                  const r = cell * 0.34, len = 2 * Math.PI * r;
                  return (
                    <g pointerEvents="none">
                      <circle cx={px + cell / 2} cy={py + cell / 2} r={r} fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth={2.4} />
                      <circle cx={px + cell / 2} cy={py + cell / 2} r={r} fill="none" stroke={ventPressureColor(cl.geyser_pressure)}
                        strokeWidth={2} strokeDasharray={`${len * Math.min(1, cl.geyser_pressure)} ${len}`}
                        transform={`rotate(-90 ${px + cell / 2} ${py + cell / 2})`} strokeLinecap="round" />
                    </g>
                  );
                })()}
                {cl.has_sample && (
                  <rect x={px + cell / 2 - 2.5} y={py + cell / 2 - 2.5} width={5} height={5} transform={`rotate(45 ${px + cell / 2} ${py + cell / 2})`} fill="#f5b544" stroke="rgba(0,0,0,0.35)" strokeWidth={0.6} />
                )}
                {showTerrainLabels && cell >= 20 && !cl.has_sample && (
                  <text x={px + cell / 2} y={py + cell / 2 + 3} textAnchor="middle" fontSize={8.5} fill={labelOn(cl.terrain)} fontFamily="var(--font-mono)">
                    {TERRAIN_LABEL[cl.terrain][0]}
                  </text>
                )}
              </g>
            );
          }))}

          {/* Subtle cell grid */}
          <g stroke="rgba(0,0,0,0.18)" strokeWidth={0.5}>
            {Array.from({ length: grid.width - 1 }, (_, i) => <line key={`gx${i}`} x1={(i + 1) * cell} y1={0} x2={(i + 1) * cell} y2={h} />)}
            {Array.from({ length: grid.height - 1 }, (_, i) => <line key={`gy${i}`} x1={0} y1={(i + 1) * cell} x2={w} y2={(i + 1) * cell} />)}
          </g>

          {/* Shared hazard map: tint by penalty, outline + glyph where an anomaly actually happened */}
          {showHazardOverlay && hazards.map(hc => {
            const px = hc.x * cell, py = hc.y * cell;
            const g = Math.max(6, cell * 0.3);
            return (
              <g key={`hz-${hc.x},${hc.y}`} pointerEvents="none">
                <rect x={px} y={py} width={cell} height={cell} fill={hazardOverlayColor(hc.penalty)} />
                {hc.marks > 0 && (
                  <>
                    <rect x={px + 1.5} y={py + 1.5} width={cell - 3} height={cell - 3} rx={2} fill="none"
                      style={{ stroke: 'var(--c-danger)' }} strokeWidth={1.4} strokeDasharray="3 2" />
                    <path d={`M${px + cell - 3 - g / 2},${py + 3} l${g / 2},${g * 0.86} h${-g} z`}
                      style={{ fill: 'var(--c-danger)' }} stroke="rgba(0,0,0,0.4)" strokeWidth={0.6} />
                  </>
                )}
              </g>
            );
          })}

          {/* Traversed tracks */}
          {rovers.map(r => r.path_history.length > 1 && (
            <polyline key={`trk-${r.id}`} points={line(r.path_history)} fill="none"
              stroke={colorOf(r)} strokeOpacity={0.45} strokeWidth={Math.max(2, cell * 0.16)} strokeLinecap="round" strokeLinejoin="round" />
          ))}

          {/* Planned routes */}
          {paths.map(p => p.points.length > 1 && (
            <g key={`plan-${p.key}`}>
              <polyline points={line(p.points)} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
              <polyline points={line(p.points)} fill="none" stroke={p.color} strokeWidth={1.8} strokeDasharray="5 4" strokeLinecap="round" strokeLinejoin="round">
                <animate attributeName="stroke-dashoffset" from="18" to="0" dur="1.2s" repeatCount="indefinite" />
              </polyline>
            </g>
          ))}

          {/* Pending terrain-editor changes */}
          {editedCells.map(([x, y]) => (
            <rect key={`ed-${x},${y}`} x={x * cell + 1} y={y * cell + 1} width={cell - 2} height={cell - 2} rx={2}
              fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth={2} strokeDasharray="4 2" pointerEvents="none" />
          ))}

          {/* Objectives: known from orbital survey, visible through fog */}
          {targetCells.map(([x, y], i) => {
            const fog = !grid.cells[y]?.[x]?.revealed;
            const s = cell * 0.78, o = (cell - s) / 2;
            return (
              <g key={`tgt-${i}`}>
                <rect x={x * cell + o} y={y * cell + o} width={s} height={s} rx={3} fill="none"
                  stroke={fog ? '#b98a2e' : '#f5b544'} strokeWidth={1.6} strokeDasharray="3 2" />
                {cell >= 18 && (
                  <text x={x * cell + cell - 3} y={y * cell + 9} textAnchor="end" fontSize={8} fontWeight={700} fill="#f5b544" fontFamily="var(--font-mono)">{i + 1}</text>
                )}
              </g>
            );
          })}

          {/* Rovers */}
          {rovers.map((r, i) => {
            const col = colorOf(r);
            const st = toneVar(ROVER_STATE_TONE[r.state] ?? 'neutral');
            const rr = Math.max(5, cell * 0.36);
            return (
              <g key={`rv-${r.id}`} transform={`translate(${c(r.x)},${c(r.y)})`} style={{ transition: 'transform 300ms ease' }}>
                <circle r={rr + 3} fill={col} opacity={0.45} filter="url(#rover-glow)" />
                <circle r={rr} fill={colors['bg-elev']} stroke={col} strokeWidth={2.2} />
                <circle r={rr * 0.42} style={{ fill: st }} />
                {cell >= 22 && (
                  <text y={-rr - 4} textAnchor="middle" fontSize={9} fontWeight={700} fill={col} fontFamily="var(--font-mono)"
                    paintOrder="stroke" stroke={colors['bg-elev']} strokeWidth={3}>
                    R{i + 1}
                  </text>
                )}
              </g>
            );
          })}

          {hover && (
            <rect x={hover.x * cell} y={hover.y * cell} width={cell} height={cell} fill="none" stroke={colors.accent} strokeWidth={1.5} pointerEvents="none" />
          )}
        </g>
      </svg>

      {hover && hoveredCell && (
        <div className="hovercard" style={{ left: hover.clientX + 16, top: hover.clientY + 16 }}>
          <CellDetails
            x={hover.x} y={hover.y}
            terrain={hoveredCell.terrain}
            revealed={hoveredCell.revealed}
            elevation={hoveredCell.elevation ?? 0}
            geyserActive={hoveredCell.geyser_active}
            forecast={hoveredCell.revealed ? forecastAt(environment, hover.x, hover.y) : undefined}
            fallout={hoveredCell.fallout ?? 0}
            science={hoveredCell.science_value ?? 0}
            hazard={hazardAt[`${hover.x},${hover.y}`]}
            sample={hoveredCell.has_sample}
            isTarget={targetSet.has(`${hover.x},${hover.y}`)}
            isPath={pathSet.has(`${hover.x},${hover.y}`)}
            night={environment.is_night}
            rover={roverAt[`${hover.x},${hover.y}`]}
            roverColor={roverAt[`${hover.x},${hover.y}`] ? colorOf(roverAt[`${hover.x},${hover.y}`]) : undefined}
          />
        </div>
      )}

      {showLegend && <MapLegend night={environment.is_night}
        fallout={grid.cells.some(row => row.some(cl => cl.revealed && cl.fallout > 0))}
        pressure={(environment.geyser_forecast?.length ?? 0) > 0}
        science={showScienceOverlay} hazards={showHazardOverlay && hazards.length > 0} exploration={showExplorationOverlay && !!exploration} />}
    </div>
  );
}

export function CellDetails(p: {
  x: number; y: number; terrain: TerrainType; revealed: boolean; elevation: number; geyserActive: boolean;
  forecast?: GeyserForecast; fallout?: number;
  science: number; hazard?: HazardCell; sample: boolean; isTarget: boolean; isPath: boolean; night: boolean; rover?: Rover; roverColor?: string;
}) {
  const tags: ReactNode[] = [];
  if (p.sample) tags.push(<Badge key="s" tone="warn">sample</Badge>);
  if (p.isTarget) tags.push(<Badge key="t" tone="warn">objective</Badge>);
  if (p.isPath) tags.push(<Badge key="p" tone="ok">planned</Badge>);
  if (p.night && (p.terrain === 'flat' || p.terrain === 'ice')) tags.push(<Badge key="f" tone="info" icon={Snowflake}>frost</Badge>);

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span className="mono" style={{ fontWeight: 700, color: 'var(--accent)' }}>({p.x}, {p.y})</span>
        {p.revealed && <span className="sec" style={{ fontWeight: 600 }}>{TERRAIN_LABEL[p.terrain]}</span>}
      </div>
      {p.rover && (
        <div style={{ paddingBottom: 6, marginBottom: 6, borderBottom: '1px solid var(--border)' }}>
          <div style={{ fontWeight: 650, color: p.roverColor }}>{p.rover.name}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            {humanize(p.rover.state)} · <span style={{ color: toneVar(batteryTone(p.rover.battery_pct)) }}>{p.rover.battery_pct.toFixed(1)}%</span> · {p.rover.samples_collected} samples · sol {p.rover.sol_state.sol}
          </div>
          <div className="mono" style={{ fontSize: 10.5, display: 'flex', gap: 10, marginTop: 3 }}>
            {p.rover.instruments.map(i => (
              <span key={i.kind} style={{ color: toneVar(INSTRUMENT_STATUS_TONE[i.status]) }} title={`${i.kind}: ${i.status}`}>
                {i.kind.slice(0, 4)} {i.health.toFixed(0)}%
              </span>
            ))}
          </div>
        </div>
      )}
      {!p.revealed ? (
        <div className="muted" style={{ fontSize: 11, fontStyle: 'italic' }}>Uncharted. Deploy a rover nearby to reveal it.</div>
      ) : (
        <>
          <div className="muted" style={{ fontSize: 11 }}>{TERRAIN_DESCRIPTION[p.terrain]}</div>
          <div className="mono sec" style={{ fontSize: 10.5, marginTop: 4 }}>
            elev {p.elevation >= 0 ? '+' : ''}{p.elevation.toFixed(2)}
            {p.science > 0 && <> · science <span style={{ color: 'var(--c-warn)', fontWeight: 700 }}>{p.science.toFixed(1)}</span>/10</>}
          </div>
          {p.hazard && (
            <div style={{ fontSize: 11, marginTop: 4, color: 'var(--c-danger)', display: 'flex', gap: 5, alignItems: 'flex-start' }}>
              <Construction size={12} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Hazard +{p.hazard.penalty.toFixed(1)} route cost
                {p.hazard.marks > 0
                  ? <> · {p.hazard.types.map(t => t.replace(/_/g, ' ')).join(', ')} ({p.hazard.rovers.join(', ') || 'rover'})</>
                  : <> · next to a hazard</>}
              </span>
            </div>
          )}
          {p.terrain === 'geyser' && (
            <div style={{ fontSize: 11, marginTop: 4, color: p.geyserActive ? 'var(--c-violet)' : 'var(--c-ok)' }}>
              {p.geyserActive ? 'Erupting: hazardous traversal' : 'Dormant: safe, high science value'}
            </div>
          )}
          {p.forecast && (
            <div className="mono" style={{ fontSize: 10.5, marginTop: 3, display: 'flex', gap: 5, alignItems: 'center' }}>
              <Gauge size={11} className="muted" />
              <span>pressure {Math.round(p.forecast.pressure * 100)}% · {forecastText(p.forecast).toLowerCase()}</span>
            </div>
          )}
          {(p.fallout ?? 0) > 0 && (
            <div style={{ fontSize: 11, marginTop: 4, color: 'var(--c-info)', display: 'flex', gap: 5, alignItems: 'flex-start' }}>
              <WindIcon size={12} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Plume fallout {Math.round((p.fallout ?? 0) * 100)}%: camera wear and hazard risk ↑, planners avoid it</span>
            </div>
          )}
        </>
      )}
      {tags.length > 0 && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>{tags}</div>}
    </>
  );
}

export function MapLegend({ night, fallout, pressure, science, hazards, exploration }: {
  night?: boolean; fallout?: boolean; pressure?: boolean; science?: boolean; hazards?: boolean; exploration?: boolean;
}) {
  return (
    <div className="legend" style={{ marginTop: 10 }}>
      {(Object.keys(TERRAIN_COLOR) as TerrainType[]).map(t => (
        <span key={t} className="legend-item"><span className="swatch" style={{ background: TERRAIN_COLOR[t] }} />{TERRAIN_LABEL[t]}</span>
      ))}
      <span className="legend-item"><span className="swatch" style={{ background: GEYSER_DORMANT_COLOR }} />Dormant geyser</span>
      <span className="legend-item"><span className="swatch" style={{ background: '#f5b544', transform: 'rotate(45deg) scale(0.6)' }} />Sample</span>
      <span className="legend-item"><span className="swatch" style={{ border: '1.5px dashed #f5b544', background: 'transparent' }} />Objective</span>
      <span className="legend-item"><span className="swatch" style={{ background: 'repeating-linear-gradient(45deg, var(--fog) 0 3px, color-mix(in srgb, var(--fog) 80%, var(--text)) 3px 5px)' }} />Uncharted</span>
      {night && <span className="legend-item" style={{ color: 'var(--c-info)' }}><Moon size={12} /> Night frost: movement cost ↑</span>}
      {fallout && (
        <span className="legend-item">
          <span className="swatch" style={{ background: `radial-gradient(${FALLOUT_COLOR} 30%, transparent 32%) 0 0 / 4px 4px, ${TERRAIN_COLOR.flat}` }} />
          Plume fallout (downwind)
        </span>
      )}
      {pressure && (
        <span className="legend-item">
          <span className="swatch" style={{ borderRadius: '50%', background: 'transparent', border: `2px solid ${ventPressureColor(0.8)}` }} />
          Vent pressure (ring fills to eruption)
        </span>
      )}
      {science && (
        <span className="legend-item">
          <span className="swatch" style={{ width: 40, background: 'linear-gradient(90deg, rgba(13,148,136,.7), rgba(132,204,22,.7), rgba(245,158,11,.85))' }} />
          Science value
        </span>
      )}
      {hazards && (
        <span className="legend-item">
          <span className="swatch" style={{ width: 40, background: `linear-gradient(90deg, ${hazardOverlayColor(1)}, ${hazardOverlayColor(20)})` }} />
          <Construction size={12} style={{ color: 'var(--c-danger)' }} /> Hazard (shared map)
        </span>
      )}
      {exploration && EXPLORATION_LEVELS.slice(1).map(l => (
        <span key={l.key} className="legend-item"><span className="swatch" style={{ background: l.color, boxShadow: 'inset 0 0 0 1px var(--border)' }} />{l.label}</span>
      ))}
      <span className="legend-item"><Flame size={12} style={{ color: TERRAIN_COLOR.geyser }} /> Rings = active eruption</span>
    </div>
  );
}
