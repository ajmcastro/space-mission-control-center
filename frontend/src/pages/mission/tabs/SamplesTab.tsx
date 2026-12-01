import { useEffect, useMemo, useState } from 'react';
import { ClaudeMarkdown } from '@/components/ClaudeMarkdown';
import {
  FlaskConical, Archive, FilterX, Sparkles, Square, RefreshCw, CircleCheck, SatelliteDish, Moon, Sun,
  Hourglass, TestTubes, TriangleAlert, Microscope, GitBranch,
} from 'lucide-react';
import { useLLMExplain } from '@/hooks/useExplain';
import { useUplinkQueue } from '@/hooks/useComm';
import { UplinkEta } from '@/components/UplinkEta';
import { queuedToastBody } from '@/lib/uplink';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useAnalyseSample, useArchiveSample, useSampleSummary } from '@/hooks/useSamples';
import { neverAffordable, restsFirst } from '@/lib/battery';
import { toast } from '@/store/uiStore';
import { useCommandSet } from '@/hooks/useCommandSet';
import { Badge, Button, Callout, Dot, EmptyState, Input, Meter, Segmented, Select, Stat } from '@/components/ui/primitives';
import { SAMPLE_STATE_TONE, humanize, significanceTone, toneVar, type Tone } from '@/theme/semantic';
import type { Rover, Sample, SampleState, UplinkCommand } from '@/types';

type Sort = 'newest' | 'oldest' | 'significance' | 'code';
type Pane = 'sample' | 'brief';

const LIFECYCLE: SampleState[] = ['collected', 'analysing', 'analysed', 'archived'];

const COMPOSITION: { key: 'water_ice_pct' | 'salinity_ppt' | 'silica_ppm' | 'organics_ppm' | 'phosphate_ppm'; label: string; unit: string; max: number; tone: Tone; hint: string }[] = [
  { key: 'water_ice_pct', label: 'Water ice', unit: '%', max: 100, tone: 'info', hint: 'Fraction of the sample that is water ice' },
  { key: 'salinity_ppt', label: 'Salinity', unit: 'g/kg', max: 25, tone: 'cyan', hint: 'Sodium salts carried up from the subsurface ocean' },
  { key: 'silica_ppm', label: 'Silica', unit: 'ppm', max: 160, tone: 'orange', hint: 'Silica nanoparticles form in hot water–rock reactions' },
  { key: 'organics_ppm', label: 'Organics', unit: 'ppm', max: 50, tone: 'violet', hint: 'Carbon-bearing molecules' },
  { key: 'phosphate_ppm', label: 'Phosphate', unit: 'ppm', max: 30, tone: 'ok', hint: 'A bioessential element, rare in the outer solar system' },
];

function time(iso: string): string {
  return new Date(iso).toISOString().slice(11, 19);
}

export function SamplesTab({ missionId, samples, rovers, roverColors }: {
  missionId: string; samples: Sample[]; rovers: Rover[]; roverColors: Record<string, string>;
}) {
  const { data: summary } = useSampleSummary(missionId);
  const { data: queue = [] } = useUplinkQueue(missionId);
  const analyse = useAnalyseSample(missionId);
  const archive = useArchiveSample(missionId);
  const brief = useLLMExplain('samples', samples.length ? missionId : null);

  const [sort, setSort] = useState<Sort>('newest');
  const [state, setState] = useState<'all' | SampleState>('all');
  const [rover, setRover] = useState('all');
  const [terrain, setTerrain] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pane, setPane] = useState<Pane>('sample');
  const [note, setNote] = useState('');

  const terrains = useMemo(() => Array.from(new Set(samples.map(s => s.terrain))).sort(), [samples]);
  const rows = useMemo(() => samples
    .filter(s => state === 'all' || s.state === state)
    .filter(s => rover === 'all' || s.rover_id === rover)
    .filter(s => terrain === 'all' || s.terrain === terrain)
    .sort((a, b) => {
      if (sort === 'significance') return (b.analysis?.significance ?? -1) - (a.analysis?.significance ?? -1);
      if (sort === 'code') return a.code.localeCompare(b.code);
      return sort === 'newest' ? b.collected_at.localeCompare(a.collected_at) : a.collected_at.localeCompare(b.collected_at);
    }), [samples, state, rover, terrain, sort]);

  const selected = samples.find(s => s.id === selectedId) ?? rows[0] ?? null;
  useEffect(() => { setNote(''); }, [selected?.id]);

  const queuedIds = useMemo(() => new Map(queue
    .filter(q => q.kind === 'analyse_sample' && !q.delivered)
    .map(q => [String(q.payload.sample_id), q] as const)), [queue]);
  const cost = summary?.analysis_cost ?? 0;

  const blocker = (s: Sample): string | null => {
    if (s.state !== 'collected') return null;
    if (queuedIds.has(s.id)) return 'Queued for the next uplink window';
    const r = rovers.find(x => x.id === s.rover_id);
    if (!r) return 'The rover holding this sample is gone';
    if (['safe_mode', 'error', 'comm_lost', 'stuck'].includes(r.state)) return `${r.name} is ${humanize(r.state).toLowerCase()}`;
    const never = neverAffordable(r, cost, 'An analysis');
    if (never) return never;
    return null;
  };
  const awaitingPark = (s: Sample) =>
    s.state === 'collected' && s.custody[s.custody.length - 1]?.note.startsWith('Analysis commanded');

  const runAnalyse = (s: Sample) => analyse.mutate(s.id, {
    onSuccess: r => r.delivered
      ? toast({
        tone: 'violet', icon: Microscope, title: `${s.code} analysis commanded`,
        body: `Runs once ${s.rover_name} is parked`
          + (rovers.find(x => x.id === s.rover_id) && restsFirst(rovers.find(x => x.id === s.rover_id)!, cost)
            ? ', after a rest to keep its battery reserve.' : '.'),
      })
      : toast({ tone: 'warn', icon: SatelliteDish, title: `${s.code} analysis queued`, body: queuedToastBody(r.uplink) }),
    onError: (e: unknown) => toast({ tone: 'danger', icon: TriangleAlert, title: 'Analysis refused', body: (e as { response?: { data?: { detail?: string } } }).response?.data?.detail ?? 'Check the backend connection.' }),
  });
  const runArchive = (s: Sample) => archive.mutate({ sampleId: s.id, note }, {
    onSuccess: () => toast({ tone: 'neutral', icon: Archive, title: `${s.code} archived`, body: 'Catalogued in the mission sample registry.' }),
  });

  const move = (d: number) => {
    if (!rows.length) return;
    const i = Math.max(0, rows.findIndex(r => r.id === selected?.id));
    setSelectedId(rows[Math.min(rows.length - 1, Math.max(0, i + d))].id);
    setPane('sample');
  };
  const canAnalyse = !!selected && selected.state === 'collected' && !blocker(selected) && !awaitingPark(selected);
  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    a: () => { if (selected && canAnalyse) runAnalyse(selected); },
    i: () => setPane('brief'),
  });

  // Recomputed every render, so the count and the analysis cost check are never stale.
  const analysable = samples.filter(s => s.state === 'collected' && !blocker(s) && !awaitingPark(s));
  useCommandSet('samples', [
    { id: 'samples-analyse', group: 'Samples', label: selected ? `Analyse ${selected.code}` : 'Analyse selected sample', icon: Microscope, shortcut: ['A'], disabled: !canAnalyse, run: () => selected && runAnalyse(selected) },
    { id: 'samples-analyse-all', group: 'Samples', label: `Analyse all collected samples (${analysable.length})`, icon: TestTubes, disabled: analysable.length === 0, run: () => analysable.forEach(runAnalyse) },
    { id: 'samples-brief', group: 'Samples', label: 'Science brief from Claude', icon: Sparkles, shortcut: ['I'], disabled: samples.length === 0, run: () => { setPane('brief'); if (!brief.text) brief.trigger(); } },
  ]);

  if (samples.length === 0) {
    return (
      <EmptyState icon={FlaskConical} title="No samples collected yet">
        Add a <b>collect sample</b> objective, or let AEGIS pick science targets. Every sample a rover seals is logged here with its full chain of custody.
      </EmptyState>
    );
  }

  const filtering = state !== 'all' || rover !== 'all' || terrain !== 'all';
  const byState = summary?.by_state;

  return (
    <div className="samples">
      <div className="samples-list">
        <div className="samples-kpis">
          <Stat label="Samples" value={samples.length} />
          <Stat label="Awaiting analysis" value={byState?.collected ?? 0} tone="warn" />
          <Stat label="Analysed" value={(byState?.analysed ?? 0) + (byState?.analysing ?? 0)} tone="ok" />
          <Stat label="Archived" value={byState?.archived ?? 0} />
          <Stat label="Mean significance" value={summary?.mean_significance != null ? summary.mean_significance.toFixed(1) : '—'} tone={summary?.mean_significance != null ? significanceTone(summary.mean_significance) : undefined} />
        </div>
        <div className="samples-toolbar">
          <Select compact value={sort} onChange={e => setSort(e.target.value as Sort)} style={{ width: 140 }} aria-label="Sort">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="significance">By significance</option>
            <option value="code">By code</option>
          </Select>
          <Select compact value={state} onChange={e => setState(e.target.value as 'all' | SampleState)} style={{ width: 140 }} aria-label="State">
            <option value="all">Any state</option>
            {LIFECYCLE.map(s => <option key={s} value={s}>{humanize(s)} ({byState?.[s] ?? 0})</option>)}
          </Select>
          <Select compact value={terrain} onChange={e => setTerrain(e.target.value)} style={{ width: 130 }} aria-label="Terrain">
            <option value="all">Any terrain</option>
            {terrains.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
          </Select>
          {rovers.length > 1 && (
            <Select compact value={rover} onChange={e => setRover(e.target.value)} style={{ width: 150 }} aria-label="Rover">
              <option value="all">Any rover</option>
              {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          )}
          {filtering && <Button size="sm" variant="ghost" icon={FilterX} onClick={() => { setState('all'); setRover('all'); setTerrain('all'); }}>Clear</Button>}
          <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 11 }}>{rows.length} shown</span>
        </div>
        <div style={{ overflow: 'auto', flex: 1 }}>
          {rows.length === 0 ? <EmptyState icon={FilterX} title="No samples match the filters" /> : (
            <table className="dtable mono samples-table">
              <thead>
                <tr><th>Code</th><th>Rover</th><th>Site</th><th>Terrain</th><th title="Distance to the nearest geyser vent, in cells">Vent</th><th>Collected</th><th>State</th><th>Significance</th></tr>
              </thead>
              <tbody>
                {rows.map(s => (
                  <tr key={s.id} aria-selected={s.id === selected?.id} onClick={() => { setSelectedId(s.id); setPane('sample'); }}>
                    <td style={{ color: 'var(--text)', fontWeight: 600 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {s.code}
                        {s.opportunistic && <span title="Collected on an opportunistic detour" style={{ color: 'var(--c-violet)', display: 'inline-flex' }}><GitBranch size={12} /></span>}
                      </span>
                    </td>
                    <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="swatch" style={{ background: roverColors[s.rover_id] ?? 'var(--text-faint)' }} />{s.rover_name}</span></td>
                    <td>{s.x},{s.y}</td>
                    <td>{humanize(s.terrain)}</td>
                    <td>{s.geyser_distance ?? '—'}</td>
                    <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{s.night ? <Moon size={11} className="faint" /> : <Sun size={11} className="faint" />}{time(s.collected_at)}</span></td>
                    <td>
                      {queuedIds.has(s.id)
                        ? <Badge tone="warn" icon={SatelliteDish}>queued · <UplinkEta uplink={queuedIds.get(s.id)!} prefix="" /></Badge>
                        : awaitingPark(s)
                          ? <Badge tone="violet" icon={Hourglass}>commanded</Badge>
                          : <Badge tone={SAMPLE_STATE_TONE[s.state]}>{s.state}</Badge>}
                    </td>
                    <td style={{ width: 130 }}>
                      {s.analysis
                        ? <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ flex: 1 }}><Meter value={s.analysis.significance * 10} tone={significanceTone(s.analysis.significance)} height={5} /></span><span style={{ minWidth: 26, textAlign: 'right', color: toneVar(significanceTone(s.analysis.significance)) }}>{s.analysis.significance.toFixed(1)}</span></span>
                        : <span className="faint">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="samples-detail">
        <div className="samples-detail-head">
          <Segmented<Pane> value={pane} onChange={setPane} options={[
            { value: 'sample', label: selected ? selected.code : 'Sample' },
            { value: 'brief', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Sparkles size={12} />Science brief</span> },
          ]} />
          {pane === 'brief' && (
            <span style={{ marginLeft: 'auto' }}>
              {brief.loading
                ? <Button size="sm" tone="warn" icon={Square} onClick={brief.reset}>Stop</Button>
                : <Button size="sm" variant="primary" icon={brief.text ? RefreshCw : Sparkles} onClick={() => brief.trigger()}>{brief.text ? 'Regenerate' : 'Brief me'}</Button>}
            </span>
          )}
        </div>
        <div style={{ overflow: 'auto', flex: 1 }}>
          {pane === 'brief'
            ? <ScienceBrief brief={brief} summary={summary} onPick={id => { setSelectedId(id); setPane('sample'); }} />
            : selected && (
              <SampleDetail
                s={selected} cost={cost}
                blocker={blocker(selected)} queued={queuedIds.get(selected.id)} awaitingPark={awaitingPark(selected)}
                note={note} setNote={setNote}
                onAnalyse={() => runAnalyse(selected)} analysing={analyse.isPending}
                onArchive={() => runArchive(selected)} archiving={archive.isPending}
              />
            )}
        </div>
      </div>
    </div>
  );
}

function SampleDetail({ s, cost, blocker, queued, awaitingPark, note, setNote, onAnalyse, analysing, onArchive, archiving }: {
  s: Sample; cost: number; blocker: string | null; queued: UplinkCommand | undefined; awaitingPark: boolean;
  note: string; setNote: (v: string) => void;
  onAnalyse: () => void; analysing: boolean; onArchive: () => void; archiving: boolean;
}) {
  const stage = LIFECYCLE.indexOf(s.state);
  const a = s.analysis;
  return (
    <div className="sample-detail">
      <div className="lifecycle" aria-label="Sample lifecycle">
        {LIFECYCLE.map((st, i) => (
          <div key={st} className="lifecycle-step" data-done={i < stage || undefined} data-current={i === stage || undefined}
            style={{ ['--tone' as string]: toneVar(SAMPLE_STATE_TONE[st]) }}>
            <span className="lifecycle-dot" />
            <span>{humanize(st)}</span>
          </div>
        ))}
      </div>

      <div className="sample-meta">
        <Stat label="Rover" value={s.rover_name} />
        <Stat label="Source" value={s.opportunistic ? <span style={{ color: 'var(--c-violet)' }}>Opportunistic</span> : 'Planned'} />
        <Stat label="Site" value={`${s.x}, ${s.y}`} />
        <Stat label="Terrain" value={humanize(s.terrain)} />
        <Stat label="Vent distance" value={s.geyser_distance != null ? `${s.geyser_distance} cells` : 'none'} />
        <Stat label="Cell science" value={s.science_value.toFixed(1)} />
        <Stat label="Elevation" value={s.elevation.toFixed(2)} />
        <Stat label="Collected" value={`${time(s.collected_at)} UTC`} />
        <Stat label="Sim tick" value={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{s.sim_tick}{s.night ? <Moon size={12} /> : <Sun size={12} />}</span>} />
      </div>

      {s.state === 'collected' && (
        <div className="sample-actions">
          {queued
            ? <Callout tone="warn" icon={SatelliteDish}>Analysis is queued for the next uplink window: <UplinkEta uplink={queued} />.</Callout>
            : awaitingPark
              ? <Callout tone="violet" icon={Hourglass}>Analysis commanded. It starts as soon as {s.rover_name} is parked.</Callout>
              : (
                <>
                  <Button variant="primary" icon={Microscope} onClick={onAnalyse} disabled={!!blocker || analysing} title={blocker ?? undefined}>
                    {analysing ? 'Sending…' : 'Analyse sample'}
                  </Button>
                  <span className="muted" style={{ fontSize: 11.5 }}>{blocker ?? `Uses ${cost.toFixed(0)} battery on ${s.rover_name}. Sent through the uplink window.`}</span>
                </>
              )}
        </div>
      )}
      {s.state === 'analysing' && (
        <Callout tone="violet" icon={Microscope}>The instrument suite on {s.rover_name} is running. Results arrive in a few seconds.</Callout>
      )}

      {a && (
        <section className="sample-section">
          <div className="sample-sig">
            <div>
              <div className="eyebrow">Scientific significance</div>
              <div className="sample-sig-value" style={{ color: toneVar(significanceTone(a.significance)) }}>{a.significance.toFixed(1)}<span className="faint"> / 10</span></div>
            </div>
            <p className="sec" style={{ margin: 0, flex: 1, fontSize: 12.5 }}>{a.summary}</p>
          </div>
          {a.provisional && (
            <Callout tone="warn" icon={TriangleAlert}>
              Provisional result: the spectrometer was {a.spectrometer_health != null ? `at ${a.spectrometer_health.toFixed(0)} % ` : ''}when it ran. Re-run after a recalibration before relying on it.
            </Callout>
          )}
          {a.flags.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {a.flags.map(f => <Badge key={f} tone="cyan">{f}</Badge>)}
            </div>
          )}
          <div className="composition">
            {COMPOSITION.map(c => (
              <div key={c.key} className="composition-row" title={c.hint}>
                <span className="sec">{c.label}</span>
                <Meter value={(a[c.key] / c.max) * 100} tone={c.tone} height={6} />
                <span className="mono" style={{ textAlign: 'right' }}>{a[c.key].toFixed(1)} <span className="faint">{c.unit}</span></span>
              </div>
            ))}
            <div className="composition-row">
              <span className="sec">pH</span>
              <Meter value={((a.ph - 7) / 5) * 100} tone="info" height={6} />
              <span className="mono" style={{ textAlign: 'right' }}>{a.ph.toFixed(2)}</span>
            </div>
            <div className="composition-row">
              <span className="sec">H₂</span>
              <span><Badge tone={a.h2_detected ? 'ok' : 'neutral'}>{a.h2_detected ? 'detected' : 'not detected'}</Badge></span>
              <span />
            </div>
          </div>
        </section>
      )}

      {s.state === 'analysed' && (
        <div className="sample-actions">
          <Input compact placeholder="Archive note (optional)" value={note} onChange={e => setNote(e.target.value)} maxLength={500} style={{ flex: 1 }} aria-label="Archive note" />
          <Button icon={Archive} onClick={onArchive} disabled={archiving}>{archiving ? 'Archiving…' : 'Archive'}</Button>
        </div>
      )}

      <section className="sample-section">
        <div className="eyebrow">Chain of custody</div>
        <ol className="custody">
          {s.custody.map((c, i) => (
            <li key={i} style={{ ['--tone' as string]: toneVar(SAMPLE_STATE_TONE[c.state]) }}>
              <span className="custody-dot" />
              <div className="custody-head">
                <span className="mono">{time(c.at)}</span>
                <Badge tone={SAMPLE_STATE_TONE[c.state]}>{c.state}</Badge>
                <span className="muted">{c.actor}</span>
              </div>
              {c.note && <div className="sec custody-note">{c.note}</div>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ScienceBrief({ brief, summary, onPick }: {
  brief: ReturnType<typeof useLLMExplain>;
  summary: ReturnType<typeof useSampleSummary>['data'];
  onPick: (id: string) => void;
}) {
  const flags = Object.entries(summary?.flags ?? {});
  return (
    <div className="sample-detail">
      {summary && (summary.top.length > 0 || flags.length > 0) && (
        <section className="sample-section">
          <div className="eyebrow">Highlights</div>
          {summary.top.map(t => (
            <button key={t.id} className="brief-top" onClick={() => onPick(t.id)}>
              <span className="mono" style={{ fontWeight: 650 }}>{t.code}</span>
              <Dot tone={significanceTone(t.significance)} />
              <span className="mono" style={{ color: toneVar(significanceTone(t.significance)) }}>{t.significance.toFixed(1)}</span>
              <span className="sec truncate" style={{ flex: 1, textAlign: 'left' }}>{t.summary}</span>
            </button>
          ))}
          {flags.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {flags.map(([f, n]) => <Badge key={f} tone="cyan">{f} · {n}</Badge>)}
            </div>
          )}
        </section>
      )}
      {brief.error && <p style={{ color: 'var(--c-danger)', margin: 0, fontSize: 12 }}>{brief.error}</p>}
      {!brief.text && !brief.loading && !brief.error && (
        <EmptyState icon={Sparkles} title="Ask Claude for a science brief">
          Claude reads every sample's site, terrain and chemistry, then explains what the set says about the ocean below and which samples to prioritise.
        </EmptyState>
      )}
      {brief.text && (
        <div className="prose">
          <ClaudeMarkdown>{brief.text}</ClaudeMarkdown>
          {brief.loading
            ? <span style={{ color: 'var(--accent)' }}>▌</span>
            : <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 10 }}>
                <CircleCheck size={13} style={{ color: 'var(--c-ok)' }} /> Brief complete
              </div>}
        </div>
      )}
    </div>
  );
}
