import { create } from 'zustand';
import { db } from '../db/db';
import { defaultSettings } from '../db/seed';
import { withRetry } from '../lib/errors';
import type { Theme } from '../types';

const THEME_KEY = 'workout-theme';

export function readStoredTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark' || t === 'system') return t;
  } catch {
    /* localStorage недоступен — используем значение по умолчанию */
  }
  return 'dark';
}

function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* некритично */
  }
}

interface AppState {
  ready: boolean;
  activeProfileId: string | null;
  theme: Theme;
  hiddenMachines: string[];
  toast: string | null;
  init: () => Promise<void>;
  setActiveProfile: (id: string) => Promise<void>;
  setTheme: (theme: Theme) => Promise<void>;
  toggleMachine: (machineId: string) => Promise<void>;
  notify: (message: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let initStarted = false;

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  activeProfileId: null,
  theme: readStoredTheme(),
  hiddenMachines: [],
  toast: null,

  init: async () => {
    if (get().ready || initStarted) return;
    initStarted = true;
    try {
      const profiles = await withRetry(() => db.profiles.toArray());
      let settings = await withRetry(() => db.settings.get('app'));
      if (!settings) {
        settings = defaultSettings(profiles[0]?.id ?? '');
        await withRetry(() => db.settings.put(settings!));
      }
      if (!profiles.some((p) => p.id === settings!.activeProfileId) && profiles[0]) {
        settings = { ...settings, activeProfileId: profiles[0].id };
        await withRetry(() => db.settings.put(settings!));
      }
      set({
        ready: true,
        activeProfileId: settings.activeProfileId,
        theme: settings.theme ?? readStoredTheme(),
        hiddenMachines: settings.hiddenMachines ?? [],
      });
    } catch (error) {
      console.error('Не удалось инициализировать приложение', error);
      set({ ready: true, toast: 'Ошибка доступа к хранилищу устройства' });
    }
  },

  setActiveProfile: async (id) => {
    const settings = await withRetry(() => db.settings.get('app'));
    if (settings) {
      await withRetry(() => db.settings.put({ ...settings, activeProfileId: id }));
    }
    set({ activeProfileId: id });
  },

  setTheme: async (theme) => {
    storeTheme(theme);
    const settings = await withRetry(() => db.settings.get('app'));
    if (settings) await withRetry(() => db.settings.put({ ...settings, theme }));
    set({ theme });
  },

  toggleMachine: async (machineId) => {
    const current = get().hiddenMachines;
    const next = current.includes(machineId)
      ? current.filter((id) => id !== machineId)
      : [...current, machineId];
    const settings = await withRetry(() => db.settings.get('app'));
    if (settings) {
      await withRetry(() => db.settings.put({ ...settings, hiddenMachines: next }));
    }
    set({ hiddenMachines: next });
  },

  notify: (message) => {
    set({ toast: message });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
}));
