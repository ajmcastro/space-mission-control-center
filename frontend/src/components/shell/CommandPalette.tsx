import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, CornerDownLeft, ArrowUp, ArrowDown } from 'lucide-react';
import { useUIStore, type Command } from '@/store/uiStore';
import { Kbd } from '@/components/ui/primitives';

function matches(cmd: Command, query: string): boolean {
  if (!query) return true;
  const hay = `${cmd.label} ${cmd.group} ${cmd.keywords ?? ''}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(tok => hay.includes(tok));
}

export function CommandPalette({ globalCommands }: { globalCommands: Command[] }) {
  const open = useUIStore(s => s.paletteOpen);
  const setOpen = useUIStore(s => s.setPaletteOpen);
  const commandSets = useUIStore(s => s.commandSets);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Page commands first: they are the most relevant to what the operator is looking at.
  const all = useMemo(
    () => [...Object.values(commandSets).flat(), ...globalCommands].filter(c => !c.disabled),
    [commandSets, globalCommands],
  );
  const results = useMemo(() => all.filter(c => matches(c, query)), [all, query]);

  const groups = useMemo(() => {
    const g = new Map<string, Command[]>();
    results.forEach(c => g.set(c.group, [...(g.get(c.group) ?? []), c]));
    return [...g.entries()];
  }, [results]);
  const flat = useMemo(() => groups.flatMap(([, cmds]) => cmds), [groups]);

  useEffect(() => {
    if (open) { setQuery(''); setCursor(0); requestAnimationFrame(() => inputRef.current?.focus()); }
  }, [open]);
  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const run = (cmd: Command | undefined) => {
    if (!cmd) return;
    setOpen(false);
    cmd.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(flat.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(0, c - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(flat[cursor]); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
  };

  let idx = -1;
  return (
    <div className="overlay" onMouseDown={() => setOpen(false)}>
      <div className="dialog" role="dialog" aria-label="Command palette" onMouseDown={e => e.stopPropagation()}>
        <div className="palette-input">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Type a command or search missions…"
            aria-label="Search commands"
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {flat.length === 0 && <div className="empty" style={{ padding: 28 }}><p>No matching commands.</p></div>}
          {groups.map(([group, cmds]) => (
            <div key={group}>
              <div className="palette-group eyebrow">{group}</div>
              {cmds.map(cmd => {
                idx += 1;
                const i = idx;
                const Icon = cmd.icon;
                return (
                  <button
                    key={cmd.id}
                    className="palette-item"
                    role="option"
                    aria-selected={i === cursor}
                    onMouseMove={() => setCursor(i)}
                    onClick={() => run(cmd)}
                  >
                    {Icon && <Icon size={15} />}
                    <span>{cmd.label}</span>
                    {cmd.shortcut && (
                      <span className="hint">{cmd.shortcut.map(k => <Kbd key={k}>{k}</Kbd>)}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span><ArrowUp size={12} /><ArrowDown size={12} /> navigate</span>
          <span><CornerDownLeft size={12} /> run</span>
          <span style={{ marginLeft: 'auto' }}><Kbd>?</Kbd> all shortcuts</span>
        </div>
      </div>
    </div>
  );
}
