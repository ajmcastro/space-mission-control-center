import type { CellEdit, Environment, TerrainType } from '@/types';

export type BrushId = TerrainType | 'geyser_dormant' | 'sample_add' | 'sample_remove';

/** What one click with each brush does to a cell. */
export const BRUSHES: { id: BrushId; label: string; edit: Omit<CellEdit, 'x' | 'y'> }[] = [
  { id: 'flat', label: 'Flat', edit: { terrain: 'flat' } },
  { id: 'ice', label: 'Ice', edit: { terrain: 'ice' } },
  { id: 'rocky', label: 'Rocky', edit: { terrain: 'rocky' } },
  { id: 'crater', label: 'Crater', edit: { terrain: 'crater' } },
  { id: 'geyser', label: 'Active geyser', edit: { terrain: 'geyser', geyser_active: true } },
  { id: 'geyser_dormant', label: 'Dormant geyser', edit: { terrain: 'geyser', geyser_active: false } },
  { id: 'crevasse', label: 'Crevasse', edit: { terrain: 'crevasse' } },
  { id: 'sample_add', label: 'Add sample', edit: { has_sample: true } },
  { id: 'sample_remove', label: 'Remove sample', edit: { has_sample: false } },
];

const key = (x: number, y: number) => `${x},${y}`;

/** Add a brush stroke to the pending edits; strokes on one cell merge, the later value winning. */
export function addEdit(pending: CellEdit[], x: number, y: number, brush: BrushId): CellEdit[] {
  const b = BRUSHES.find(br => br.id === brush)!;
  const existing = pending.find(e => e.x === x && e.y === y);
  // A terrain brush that is not a geyser drops a pending geyser state.
  const base = existing && b.edit.terrain && b.edit.terrain !== 'geyser' ? { ...existing, geyser_active: undefined } : existing;
  const merged: CellEdit = { ...(base ?? { x, y }), ...b.edit };
  if (merged.terrain === 'crevasse') merged.has_sample = undefined;
  return [...pending.filter(e => e !== existing), merged];
}

/** The environment as it will look once the pending edits are applied (for the map preview).
 * The editor works on the simulated world, so it shows every cell, uncharted ones included. */
export function previewEnvironment(env: Environment, pending: CellEdit[]): Environment {
  const byCell = new Map(pending.map(e => [key(e.x, e.y), e]));
  return {
    ...env,
    grid: {
      ...env.grid,
      cells: env.grid.cells.map(row => row.map(c => {
        const e = byCell.get(key(c.x, c.y));
        if (!e) return c.revealed ? c : { ...c, revealed: true };
        const terrain = e.terrain ?? c.terrain;
        return {
          ...c,
          revealed: true,
          terrain,
          geyser_active: e.geyser_active ?? (terrain === 'geyser' && c.terrain !== 'geyser' ? true : c.geyser_active),
          has_sample: terrain === 'crevasse' ? false : e.has_sample ?? c.has_sample,
        };
      })),
    },
  };
}

/** Why a cell must stay passable, mirroring the backend check (null when it may become a crevasse). */
export function mustStayPassable(x: number, y: number, rovers: { name: string; x: number; y: number }[], objectives: [number, number][]): string | null {
  if (x === 0 && y === 0) return 'the base site';
  const rover = rovers.find(r => r.x === x && r.y === y);
  if (rover) return `${rover.name}'s position`;
  if (objectives.some(([ox, oy]) => ox === x && oy === y)) return 'an objective';
  return null;
}
