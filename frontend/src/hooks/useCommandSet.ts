import { useEffect, useRef } from 'react';
import { useUIStore, type Command } from '@/store/uiStore';

/**
 * Registers a page's command-palette commands under `owner` while the page is mounted.
 *
 * Commands are rebuilt every render, so `run` always calls the latest handler (no stale
 * closures), but the palette is only re-registered when what it shows changes: ids,
 * labels, groups, shortcuts or disabled flags. Pass `null` to register nothing.
 */
export function useCommandSet(owner: string, commands: Command[] | null): void {
  const register = useUIStore(s => s.registerCommands);
  const unregister = useUIStore(s => s.unregisterCommands);
  const latest = useRef(commands);
  latest.current = commands;
  const shape = commands === null ? '' : JSON.stringify(
    commands.map(c => [c.id, c.label, c.group, c.shortcut ?? null, c.keywords ?? null, !!c.disabled]),
  );

  useEffect(() => {
    const current = latest.current;
    if (!current) return;
    register(owner, current.map(c => ({
      ...c,
      run: () => latest.current?.find(x => x.id === c.id)?.run(),
    })));
    return () => unregister(owner);
  }, [owner, shape, register, unregister]);
}
