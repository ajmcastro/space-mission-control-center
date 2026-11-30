import { useEffect, useState } from 'react';
import { Check, PencilRuler, Undo2, X } from 'lucide-react';
import type { CellEdit } from '@/types';
import { BRUSHES, type BrushId } from '@/lib/terrainEdit';
import { GEYSER_DORMANT_COLOR, TERRAIN_COLOR } from '@/theme/terrain';
import { Button, Kbd } from '@/components/ui/primitives';

function Swatch({ brush }: { brush: BrushId }) {
  if (brush === 'sample_add' || brush === 'sample_remove') {
    return <span className="brush-swatch" style={{ background: '#f5b544', transform: 'rotate(45deg) scale(0.62)', opacity: brush === 'sample_remove' ? 0.35 : 1 }} />;
  }
  const color = brush === 'geyser_dormant' ? GEYSER_DORMANT_COLOR : TERRAIN_COLOR[brush];
  return <span className="brush-swatch" style={{ background: color }} />;
}

/** Brush palette and pending-edit controls shown above the map while the terrain editor is on. */
export function TerrainEditor({ brush, setBrush, pending, onUndo, onDiscard, onApply, applying, live, onClose }: {
  brush: BrushId;
  setBrush: (b: BrushId) => void;
  pending: CellEdit[];
  onUndo: () => void;
  onDiscard: () => void;
  onApply: () => void;
  applying: boolean;
  /** Rovers are driving: edits change the terrain under them. */
  live: boolean;
  onClose: () => void;
}) {
  // Applying changes the simulated world, so it takes a second click.
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 4000);
    return () => clearTimeout(t);
  }, [confirm]);
  useEffect(() => { if (pending.length === 0) setConfirm(false); }, [pending.length]);

  return (
    <div className="terrain-editor" role="toolbar" aria-label="Terrain editor">
      <span className="terrain-editor-title"><PencilRuler size={13} /> Edit terrain</span>
      <div className="brush-row">
        {BRUSHES.map(b => (
          <button key={b.id} type="button" className="brush" aria-pressed={brush === b.id} onClick={() => setBrush(b.id)} title={b.label}>
            <Swatch brush={b.id} /><span>{b.label}</span>
          </button>
        ))}
      </div>
      <span className="faint terrain-editor-hint">
        Click cells to paint; uncharted terrain is shown while editing. {live ? 'Rovers are driving: a blocked route makes them replan.' : 'Rovers plan with the edited terrain.'}
      </span>
      <div className="terrain-editor-actions">
        <span className="mono muted">{pending.length} pending</span>
        <Button size="sm" variant="ghost" icon={Undo2} disabled={!pending.length} onClick={onUndo} title="Undo the last change">Undo</Button>
        <Button size="sm" variant="ghost" disabled={!pending.length} onClick={onDiscard}>Discard</Button>
        <Button size="sm" variant={confirm ? 'secondary' : 'primary'} icon={Check} disabled={!pending.length || applying}
          onClick={() => { if (confirm) { setConfirm(false); onApply(); } else setConfirm(true); }}>
          {confirm ? `Confirm ${pending.length} edit${pending.length === 1 ? '' : 's'}` : 'Apply'}
        </Button>
        <Button size="sm" variant="ghost" iconOnly icon={X} onClick={onClose} aria-label="Close the terrain editor" title="Close (Esc)" />
        <Kbd>⇧T</Kbd>
      </div>
    </div>
  );
}
