import type { Settings } from '../types';

/**
 * Настройки по умолчанию для нового состояния приложения.
 * Предзаполненных профилей больше нет: при пустой базе показывается онбординг.
 */
export function defaultSettings(activeProfileId: string): Settings {
  return {
    key: 'app',
    activeProfileId,
    theme: 'dark',
    reminders: { enabled: false, hour: 19, minute: 0 },
    schemaVersion: 1,
    hiddenMachines: [],
  };
}
