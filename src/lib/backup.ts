import { db } from '../db/db';
import { defaultSettings } from '../db/seed';
import { APP_ID, SCHEMA_VERSION } from './constants';
import { todayKey } from './dates';
import { uid } from './id';
import type {
  CustomWorkout,
  Measurement,
  NutritionEntry,
  NutritionTarget,
  Profile,
  RecurrenceRule,
  ScheduledSession,
  Settings,
} from '../types';

export interface ProfileBackup {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
  kind: 'profile';
  profile: Profile;
  measurements: Measurement[];
  scheduled: ScheduledSession[];
  recurrence: RecurrenceRule[];
  nutrition: NutritionEntry[];
  targets: NutritionTarget[];
  customWorkouts: CustomWorkout[];
}

export interface FullBackup {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
  kind: 'full';
  profiles: Profile[];
  measurements: Measurement[];
  scheduled: ScheduledSession[];
  recurrence: RecurrenceRule[];
  nutrition: NutritionEntry[];
  targets: NutritionTarget[];
  customWorkouts: CustomWorkout[];
  settings: Settings;
}

export type Backup = ProfileBackup | FullBackup;

export async function buildProfileBackup(profileId: string): Promise<ProfileBackup | null> {
  const profile = await db.profiles.get(profileId);
  if (!profile) return null;

  const [measurements, scheduled, recurrence, nutrition, targets, customWorkouts] =
    await Promise.all([
      db.measurements.where('profileId').equals(profileId).toArray(),
      db.scheduled.where('profileId').equals(profileId).toArray(),
      db.recurrence.where('profileId').equals(profileId).toArray(),
      db.nutrition.where('profileId').equals(profileId).toArray(),
      db.targets.where('profileId').equals(profileId).toArray(),
      db.customWorkouts.where('profileId').equals(profileId).toArray(),
    ]);

  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    kind: 'profile',
    profile,
    measurements,
    scheduled,
    recurrence,
    nutrition,
    targets,
    customWorkouts,
  };
}

export async function buildFullBackup(): Promise<FullBackup> {
  const [profiles, measurements, scheduled, recurrence, nutrition, targets, customWorkouts] =
    await Promise.all([
      db.profiles.toArray(),
      db.measurements.toArray(),
      db.scheduled.toArray(),
      db.recurrence.toArray(),
      db.nutrition.toArray(),
      db.targets.toArray(),
      db.customWorkouts.toArray(),
    ]);
  const settings = (await db.settings.get('app')) ?? defaultSettings(profiles[0]?.id ?? '');

  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    kind: 'full',
    profiles,
    measurements,
    scheduled,
    recurrence,
    nutrition,
    targets,
    customWorkouts,
    settings,
  };
}

export function profileBackupFilename(profile: Profile): string {
  const safeName =
    profile.name
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'profile';
  return `workout-app-${safeName}-${todayKey()}.json`;
}

export function fullBackupFilename(): string {
  return `workout-app-all-${todayKey()}.json`;
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function arrayOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function isProfile(value: unknown): value is Profile {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    (value.sex === 'male' || value.sex === 'female') &&
    typeof value.heightCm === 'number'
  );
}

export function parseBackup(text: string): Backup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Файл не является корректным JSON');
  }
  if (!isRecord(raw)) throw new Error('Неизвестный формат файла');
  if (raw.app !== APP_ID) throw new Error('Это не файл приложения «Тренировки»');
  if (typeof raw.schemaVersion !== 'number') throw new Error('В файле нет версии схемы');
  if (raw.schemaVersion > SCHEMA_VERSION) {
    throw new Error('Файл создан более новой версией приложения');
  }
  if (raw.kind === 'profile') {
    if (!isProfile(raw.profile)) throw new Error('В файле нет корректного профиля');
    return {
      app: APP_ID,
      schemaVersion: raw.schemaVersion,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
      kind: 'profile',
      profile: raw.profile,
      measurements: arrayOf<Measurement>(raw.measurements),
      scheduled: arrayOf<ScheduledSession>(raw.scheduled),
      recurrence: arrayOf<RecurrenceRule>(raw.recurrence),
      nutrition: arrayOf<NutritionEntry>(raw.nutrition),
      targets: arrayOf<NutritionTarget>(raw.targets),
      customWorkouts: arrayOf<CustomWorkout>(raw.customWorkouts),
    };
  }
  if (raw.kind === 'full') {
    if (!Array.isArray(raw.profiles)) throw new Error('В файле нет списка профилей');
    return {
      app: APP_ID,
      schemaVersion: raw.schemaVersion,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
      kind: 'full',
      profiles: raw.profiles.filter(isProfile),
      measurements: arrayOf<Measurement>(raw.measurements),
      scheduled: arrayOf<ScheduledSession>(raw.scheduled),
      recurrence: arrayOf<RecurrenceRule>(raw.recurrence),
      nutrition: arrayOf<NutritionEntry>(raw.nutrition),
      targets: arrayOf<NutritionTarget>(raw.targets),
      customWorkouts: arrayOf<CustomWorkout>(raw.customWorkouts),
      settings: isRecord(raw.settings)
        ? (raw.settings as unknown as Settings)
        : defaultSettings(''),
    };
  }
  throw new Error('Неизвестный тип резервной копии');
}

async function clearProfileRecords(profileId: string): Promise<void> {
  await Promise.all([
    db.measurements.where('profileId').equals(profileId).delete(),
    db.scheduled.where('profileId').equals(profileId).delete(),
    db.recurrence.where('profileId').equals(profileId).delete(),
    db.nutrition.where('profileId').equals(profileId).delete(),
    db.targets.where('profileId').equals(profileId).delete(),
    db.customWorkouts.where('profileId').equals(profileId).delete(),
  ]);
  await db.profiles.delete(profileId);
}

export type ProfileImportMode = 'replace' | 'copy';

export async function importProfileBackup(
  backup: ProfileBackup,
  mode: ProfileImportMode,
): Promise<Profile> {
  const sourceId = backup.profile.id;
  const profileId = mode === 'copy' ? uid() : sourceId;
  const profile: Profile = { ...backup.profile, id: profileId };

  const customIdMap = new Map<string, string>();
  const customWorkouts: CustomWorkout[] = (backup.customWorkouts ?? []).map((workout) => {
    const id = mode === 'copy' ? uid() : workout.id;
    customIdMap.set(workout.id, id);
    return { ...workout, id, profileId };
  });

  const scheduled: ScheduledSession[] = (backup.scheduled ?? []).map((session) => {
    const id = mode === 'copy' ? uid() : session.id;
    const mappedCustomId = session.customWorkoutId
      ? customIdMap.get(session.customWorkoutId) ?? session.customWorkoutId
      : undefined;
    return {
      ...session,
      id,
      profileId,
      ...(mappedCustomId ? { customWorkoutId: mappedCustomId } : {}),
    };
  });

  const measurements: Measurement[] = (backup.measurements ?? []).map((item) => ({
    ...item,
    id: mode === 'copy' ? uid() : item.id,
    profileId,
  }));
  const recurrence: RecurrenceRule[] = (backup.recurrence ?? []).map((item) => ({
    ...item,
    id: mode === 'copy' ? uid() : item.id,
    profileId,
  }));
  const nutrition: NutritionEntry[] = (backup.nutrition ?? []).map((item) => ({
    ...item,
    id: mode === 'copy' ? uid() : item.id,
    profileId,
  }));
  const targets: NutritionTarget[] = (backup.targets ?? []).map((item) => ({
    ...item,
    profileId,
  }));

  await db.transaction('rw', db.tables, async () => {
      if (mode === 'replace') await clearProfileRecords(sourceId);
      await db.profiles.put(profile);
      if (measurements.length) await db.measurements.bulkPut(measurements);
      if (scheduled.length) await db.scheduled.bulkPut(scheduled);
      if (recurrence.length) await db.recurrence.bulkPut(recurrence);
      if (nutrition.length) await db.nutrition.bulkPut(nutrition);
      if (targets.length) await db.targets.bulkPut(targets);
      if (customWorkouts.length) await db.customWorkouts.bulkPut(customWorkouts);
    },
  );

  return profile;
}

export async function importFullBackup(backup: FullBackup): Promise<void> {
  const profileIds = new Set(backup.profiles.map((profile) => profile.id));
  const settings: Settings = {
    ...backup.settings,
    key: 'app',
    activeProfileId: profileIds.has(backup.settings?.activeProfileId)
      ? backup.settings.activeProfileId
      : (backup.profiles[0]?.id ?? ''),
  };

  await db.transaction('rw', db.tables, async () => {
      await Promise.all([
        db.profiles.clear(),
        db.measurements.clear(),
        db.scheduled.clear(),
        db.recurrence.clear(),
        db.nutrition.clear(),
        db.targets.clear(),
        db.customWorkouts.clear(),
        db.settings.clear(),
      ]);
      if (backup.profiles.length) await db.profiles.bulkPut(backup.profiles);
      if (backup.measurements.length) await db.measurements.bulkPut(backup.measurements);
      if (backup.scheduled.length) await db.scheduled.bulkPut(backup.scheduled);
      if (backup.recurrence.length) await db.recurrence.bulkPut(backup.recurrence);
      if (backup.nutrition.length) await db.nutrition.bulkPut(backup.nutrition);
      if (backup.targets.length) await db.targets.bulkPut(backup.targets);
      if (backup.customWorkouts.length) await db.customWorkouts.bulkPut(backup.customWorkouts);
      await db.settings.put(settings);
    },
  );
}

export async function deleteProfileData(profileId: string): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
      await clearProfileRecords(profileId);
      const settings = await db.settings.get('app');
      if (settings?.activeProfileId === profileId) {
        const remaining = await db.profiles.toArray();
        await db.settings.put({
          ...settings,
          activeProfileId: remaining[0]?.id ?? '',
        });
      }
    },
  );
}

/** Полный сброс: очищает IndexedDB и localStorage. */
export async function resetAppData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
      await Promise.all([
        db.profiles.clear(),
        db.measurements.clear(),
        db.scheduled.clear(),
        db.recurrence.clear(),
        db.nutrition.clear(),
        db.targets.clear(),
        db.customWorkouts.clear(),
        db.settings.clear(),
      ]);
    },
  );

  try {
    localStorage.clear();
  } catch {
    /* localStorage может быть недоступен */
  }
}
