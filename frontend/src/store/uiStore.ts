import { create } from 'zustand';
import type { LucideIcon } from 'lucide-react';
import type { Tone } from '@/theme/semantic';

export interface Toast {
  id: number;
  tone: Tone;
  title: string;
  body?: string;
  icon?: LucideIcon;
  durationMs: number;
}

export interface Command {
  id: string;
  label: string;
  group: string;
  icon?: LucideIcon;
  shortcut?: string[];
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

interface UIState {
  toasts: Toast[];
  pushToast: (t: Omit<Toast, 'id' | 'durationMs'> & { durationMs?: number }) => void;
  dismissToast: (id: number) => void;

  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;

  /** Commands contributed by the current page, keyed by the page that registered them. */
  commandSets: Record<string, Command[]>;
  registerCommands: (owner: string, commands: Command[]) => void;
  unregisterCommands: (owner: string) => void;
}

let nextToastId = 1;
const MAX_TOASTS = 5;

export const useUIStore = create<UIState>((set) => ({
  toasts: [],
  pushToast: (t) => {
    const toast: Toast = { durationMs: 5000, ...t, id: nextToastId++ };
    set(s => ({ toasts: [...s.toasts, toast].slice(-MAX_TOASTS) }));
  },
  dismissToast: (id) => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),

  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  helpOpen: false,
  setHelpOpen: (helpOpen) => set({ helpOpen }),

  commandSets: {},
  registerCommands: (owner, commands) => set(s => ({ commandSets: { ...s.commandSets, [owner]: commands } })),
  unregisterCommands: (owner) => set(s => {
    const next = { ...s.commandSets };
    delete next[owner];
    return { commandSets: next };
  }),
}));

/** Convenience for non-component code paths (mutation callbacks). */
export const toast = (t: Parameters<UIState['pushToast']>[0]) => useUIStore.getState().pushToast(t);
