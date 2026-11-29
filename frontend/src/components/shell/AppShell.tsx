import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useMatch, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Globe2,
  LayoutDashboard, Compass, Moon, Sun, Monitor, Command as CommandIcon, Keyboard,
  Orbit, Rocket, SatelliteDish,
} from 'lucide-react';
import { useTheme, type ThemePreference } from '@/hooks/useTheme';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useCommStatus } from '@/hooks/useComm';
import { useMission, useMissions } from '@/hooks/useMissions';
import { simulationApi, telemetryApi } from '@/services/api';
import { useUIStore, type Command } from '@/store/uiStore';
import { Dot, Kbd } from '@/components/ui/primitives';
import type { Anomaly, Rover } from '@/types';
import type { Tone } from '@/theme/semantic';
import { CommandPalette } from './CommandPalette';
import { Toaster } from './Toaster';
import { ShortcutsHelp } from './ShortcutsHelp';

function useLinkStatus(): { label: string; tone: Tone; detail: string } {
  const { data: missions = [] } = useMissions();
  const { data: rovers = [] } = useQuery<Rover[]>({
    queryKey: ['rovers', undefined],
    queryFn: () => simulationApi.listRovers(),
    refetchInterval: 3000,
  });
  const { data: anomalies = [] } = useQuery<Anomaly[]>({
    queryKey: ['anomalies'],
    queryFn: () => telemetryApi.getAnomalies(),
    refetchInterval: 4000,
  });

  const active = new Set(missions.filter(m => m.status === 'active').map(m => m.id));
  const activeRovers = rovers.filter(r => r.mission_id && active.has(r.mission_id));
  // A pending comm_loss anomaly means the link is degraded even if the rover has since recovered.
  const commLoss = anomalies.filter(a => a.type === 'comm_loss' && a.resolution === 'pending'
    && activeRovers.some(r => r.id === a.rover_id));

  if (active.size === 0) return { label: 'Standby', tone: 'neutral', detail: 'No active missions' };
  if (commLoss.length > 0) {
    const names = [...new Set(commLoss.map(a => activeRovers.find(r => r.id === a.rover_id)?.name ?? a.rover_id.slice(0, 8)))];
    return { label: 'Degraded', tone: 'warn', detail: `Comm loss · ${names.join(', ')}` };
  }
  return { label: 'Nominal', tone: 'ok', detail: `${activeRovers.length} rover${activeRovers.length === 1 ? '' : 's'} on surface` };
}

function LinkReadout() {
  const link = useLinkStatus();
  return (
    <div className="readout" title={`${link.detail} · one-way light time ≈ 67 min`}>
      <Dot tone={link.tone} pulse={link.tone !== 'neutral'} />
      <span className="label">DSN link</span>
      <span className="value" style={{ color: `var(--c-${link.tone})` }}>{link.label}</span>
    </div>
  );
}

function CommReadout() {
  const { data: s } = useCommStatus();
  if (!s) return null;
  const secs = Math.ceil(s.open ? s.seconds_until_close : s.seconds_until_next_open);
  const pct = s.open
    ? (s.seconds_until_close / s.window_duration_seconds) * 100
    : 100 - (s.seconds_until_next_open / Math.max(1, s.slot_seconds - s.window_duration_seconds)) * 100;
  const t: Tone = s.open ? 'ok' : 'warn';
  return (
    <div
      className="readout"
      title={s.open ? `Uplink window open: closes in ${secs}s` : `Uplink window closed: opens in ${secs}s. Ground commands queue until then.`}
      style={{ ['--tone' as string]: `var(--c-${t})` }}
    >
      <SatelliteDish size={14} style={{ color: `var(--c-${t})` }} />
      <span className="label">Uplink</span>
      <span className="value" style={{ color: `var(--c-${t})`, minWidth: 64 }}>
        {s.open ? 'OPEN' : 'CLOSED'} <span className="muted" style={{ fontWeight: 500 }}>{secs}s</span>
      </span>
      <div className="meter" style={{ width: 42, height: 4, ['--tone' as string]: `var(--c-${t})` }}>
        <span style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

function ClockReadout() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const h = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(h); }, []);
  return (
    <div className="readout" title="Coordinated Universal Time">
      <span className="label">UTC</span>
      <span className="value">{now.toISOString().slice(11, 19)}</span>
    </div>
  );
}

const THEME_ORDER: ThemePreference[] = ['dark', 'light', 'system'];
const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const;

function Crumb() {
  const missionMatch = useMatch('/missions/:id');
  const plannerMatch = useMatch('/planner');
  const fleetMatch = useMatch('/fleet');
  const compareMatch = useMatch('/compare');
  const { data: mission } = useMission(missionMatch?.params.id ?? '');
  if (missionMatch) return <div className="topbar-crumb">Missions / <b>{mission?.name ?? '…'}</b></div>;
  if (plannerMatch) return <div className="topbar-crumb"><b>Mission planner</b></div>;
  if (fleetMatch) return <div className="topbar-crumb"><b>Fleet view</b></div>;
  if (compareMatch) return <div className="topbar-crumb">Replay / <b>Compare outcomes</b></div>;
  return <div className="topbar-crumb"><b>Surface operations</b></div>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { preference, setPreference, toggle } = useTheme();
  const setPaletteOpen = useUIStore(s => s.setPaletteOpen);
  const setHelpOpen = useUIStore(s => s.setHelpOpen);
  const paletteOpen = useUIStore(s => s.paletteOpen);
  const { data: missions = [] } = useMissions();
  const leader = useRef(0);

  const cycleTheme = () => setPreference(THEME_ORDER[(THEME_ORDER.indexOf(preference) + 1) % THEME_ORDER.length]);
  const ThemeIcon = THEME_ICON[preference];

  useHotkeys({
    'mod+k': () => setPaletteOpen(!paletteOpen),
    '?': () => setHelpOpen(true),
    'shift+l': toggle,
    g: () => { leader.current = Date.now(); },
    d: () => { if (Date.now() - leader.current < 1200) navigate('/'); },
    p: () => { if (Date.now() - leader.current < 1200) navigate('/planner'); },
    f: () => { if (Date.now() - leader.current < 1200) navigate('/fleet'); },
    escape: () => { setPaletteOpen(false); setHelpOpen(false); },
  });

  const globalCommands = useMemo<Command[]>(() => [
    { id: 'nav-dashboard', group: 'Navigate', label: 'Go to dashboard', icon: LayoutDashboard, shortcut: ['G', 'D'], run: () => navigate('/') },
    { id: 'nav-fleet', group: 'Navigate', label: 'Open fleet view', icon: Globe2, shortcut: ['G', 'F'], keywords: 'all missions overview alerts', run: () => navigate('/fleet') },
    { id: 'nav-planner', group: 'Navigate', label: 'Plan a new mission', icon: Compass, shortcut: ['G', 'P'], keywords: 'create new', run: () => navigate('/planner') },
    ...missions.map<Command>(m => ({
      id: `mission-${m.id}`, group: 'Missions', label: m.name, icon: Rocket, keywords: `open ${m.status}`,
      run: () => navigate(`/missions/${m.id}`),
    })),
    { id: 'theme-toggle', group: 'Appearance', label: 'Toggle light / dark theme', icon: Sun, shortcut: ['⇧', 'L'], run: toggle },
    { id: 'theme-system', group: 'Appearance', label: 'Follow system appearance', icon: Monitor, run: () => setPreference('system') },
    { id: 'help', group: 'Help', label: 'Show keyboard shortcuts', icon: Keyboard, shortcut: ['?'], run: () => setHelpOpen(true) },
  ], [missions, navigate, toggle, setPreference, setHelpOpen]);

  return (
    <div className="app">
      <nav className="rail" aria-label="Primary">
        <div className="rail-logo" title="Enceladus Mission Control"><Orbit size={20} /></div>
        <NavLink to="/" end className={({ isActive }) => `rail-link${isActive ? ' active' : ''}`} aria-label="Dashboard">
          <LayoutDashboard size={19} /><span className="rail-tip">Dashboard</span>
        </NavLink>
        <NavLink to="/fleet" className={({ isActive }) => `rail-link${isActive ? ' active' : ''}`} aria-label="Fleet view">
          <Globe2 size={19} /><span className="rail-tip">Fleet view</span>
        </NavLink>
        <NavLink to="/planner" className={({ isActive }) => `rail-link${isActive ? ' active' : ''}`} aria-label="Mission planner">
          <Compass size={19} /><span className="rail-tip">Mission planner</span>
        </NavLink>
        <div className="rail-spacer" />
        <button className="rail-link" style={{ border: 0, background: 'transparent', cursor: 'pointer' }} onClick={() => setHelpOpen(true)} aria-label="Keyboard shortcuts">
          <Keyboard size={18} /><span className="rail-tip">Shortcuts <Kbd>?</Kbd></span>
        </button>
        <button className="rail-link" style={{ border: 0, background: 'transparent', cursor: 'pointer' }} onClick={cycleTheme} aria-label={`Theme: ${preference}`}>
          <ThemeIcon size={18} /><span className="rail-tip">Theme: {preference}</span>
        </button>
      </nav>

      <header className="topbar">
        <div className="topbar-brand">
          <b>ENCELADUS</b>
          <span>Mission Control</span>
        </div>
        <div className="topbar-sep" />
        <Crumb />
        <div className="topbar-right">
          <CommReadout />
          <LinkReadout />
          <ClockReadout />
          <button className="btn" onClick={() => setPaletteOpen(true)} style={{ gap: 10, color: 'var(--text-muted)' }} aria-label="Open command palette">
            <CommandIcon size={14} />
            <span style={{ fontWeight: 500 }}>Commands</span>
            <span style={{ display: 'flex', gap: 3 }}><Kbd>⌘</Kbd><Kbd>K</Kbd></span>
          </button>
        </div>
      </header>

      <main className="main">{children}</main>

      <CommandPalette globalCommands={globalCommands} />
      <ShortcutsHelp />
      <Toaster />
    </div>
  );
}
