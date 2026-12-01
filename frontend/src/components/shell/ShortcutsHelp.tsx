import { Keyboard, X } from 'lucide-react';
import { useUIStore } from '@/store/uiStore';
import { Kbd } from '@/components/ui/primitives';

const SHORTCUTS: { group: string; items: { keys: string[]; label: string }[] }[] = [
  {
    group: 'Global',
    items: [
      { keys: ['⌘', 'K'], label: 'Open command palette' },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
      { keys: ['G', 'D'], label: 'Go to dashboard' },
      { keys: ['G', 'F'], label: 'Go to fleet view' },
      { keys: ['G', 'P'], label: 'Go to mission planner' },
      { keys: ['⇧', 'L'], label: 'Toggle light / dark theme' },
    ],
  },
  {
    group: 'Mission workspace',
    items: [
      { keys: ['1', '–', '9'], label: 'Switch tab (Map, 3D, Telemetry, Charts, Timeline, Explain, Anomalies, Samples, Instruments)' },
      { keys: ['\\'], label: 'Show / hide the side panel' },
      { keys: ['S'], label: 'Toggle science overlay (2D map)' },
      { keys: ['Z'], label: 'Toggle shared hazard map (2D map)' },
      { keys: ['E'], label: 'Toggle exploration overlay (2D map)' },
      { keys: ['⇧', 'T'], label: 'Open or close the terrain editor (Map tab); Esc closes it' },
    ],
  },
  {
    group: '3D view',
    items: [
      { keys: ['O'], label: 'Overview camera' },
      { keys: ['T'], label: 'Top-down camera' },
      { keys: ['V'], label: 'Horizon camera (looking towards Saturn)' },
      { keys: ['C'], label: 'Chase camera (follow the selected rover)' },
      { keys: ['M'], label: 'Mast camera (rover point of view)' },
      { keys: ['X'], label: 'Send to target: click a cell to send the selected rover there' },
      { keys: ['B'], label: 'Replay the recorded traverse in 3D' },
      { keys: ['R'], label: 'Toggle routes and tracks' },
      { keys: ['H'], label: 'Toggle science heatmap' },
      { keys: ['Z'], label: 'Toggle shared hazard map' },
      { keys: ['E'], label: 'Toggle exploration layer' },
      { keys: ['F'], label: 'Toggle fog of war' },
      { keys: ['Esc'], label: 'Leave chase / mast camera or cancel targeting' },
    ],
  },
  {
    group: 'Timeline tab',
    items: [
      { keys: ['Space'], label: 'Play / pause playback' },
      { keys: ['←', '→'], label: 'Step back / forward one event' },
      { keys: ['Home', 'End'], label: 'Jump to the first / last event' },
    ],
  },
  {
    group: 'Explain tab',
    items: [
      { keys: ['I'], label: 'Ask Claude for the plan analysis or mission briefing (whichever is selected)' },
    ],
  },
  {
    group: 'Anomalies tab',
    items: [
      { keys: ['I'], label: 'Ask Claude to explain the selected anomaly, or the newest active one' },
    ],
  },
  {
    group: 'Samples tab',
    items: [
      { keys: ['J'], label: 'Select next sample' },
      { keys: ['K'], label: 'Select previous sample' },
      { keys: ['A'], label: 'Analyse the selected sample (sent through the uplink window)' },
      { keys: ['I'], label: 'Open the science brief' },
    ],
  },
  {
    group: 'Instruments tab',
    items: [
      { keys: ['I'], label: 'Ask Claude for a maintenance brief for the selected rover' },
    ],
  },
];

export function ShortcutsHelp() {
  const open = useUIStore(s => s.helpOpen);
  const setOpen = useUIStore(s => s.setHelpOpen);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={() => setOpen(false)}>
      <div className="dialog" role="dialog" aria-label="Keyboard shortcuts" onMouseDown={e => e.stopPropagation()} style={{ width: 'min(560px, calc(100vw - 32px))' }}>
        <header className="panel-header">
          <Keyboard size={15} className="muted" />
          <h2>Keyboard shortcuts</h2>
          <div className="actions">
            <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setOpen(false)} aria-label="Close"><X size={14} /></button>
          </div>
        </header>
        <div className="panel-body" style={{ display: 'grid', gap: 18, overflowY: 'auto' }}>
          {SHORTCUTS.map(g => (
            <div key={g.group}>
              <div className="eyebrow" style={{ marginBottom: 8 }}>{g.group}</div>
              {g.items.map(it => (
                <div key={it.label} style={{ display: 'flex', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--border)', gap: 12 }}>
                  <span className="sec" style={{ flex: 1 }}>{it.label}</span>
                  <span style={{ display: 'flex', gap: 4 }}>{it.keys.map((k, i) => k === '–' ? <span key={i} className="muted">–</span> : <Kbd key={i}>{k}</Kbd>)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
