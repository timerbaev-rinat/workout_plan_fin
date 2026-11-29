import { useRef, useState, useSyncExternalStore } from 'react';
import {
  CalendarIcon,
  ChartIcon,
  CheckIcon,
  ChevronLeftIcon,
  DownloadIcon,
  DumbbellIcon,
  NutritionIcon,
  PhoneIcon,
  ShareIcon,
  ShieldIcon,
} from '../components/icons';
import { Field, Segmented } from '../components/ui';
import { db } from '../db/db';
import { defaultSettings } from '../db/seed';
import { importFullBackup, importProfileBackup, parseBackup } from '../lib/backup';
import { bmi, leanMass } from '../lib/calc';
import { isoNow, todayKey } from '../lib/dates';
import { isStorageError, saveErrorMessage, withRetry } from '../lib/errors';
import { uid } from '../lib/id';
import { canPromptInstall, isIOS, promptInstall, subscribeInstall } from '../lib/install';
import { useAppStore } from '../store/useAppStore';
import type { Measurement, Sex } from '../types';

const STEPS = [
  { id: 'welcome', label: 'Знакомство' },
  { id: 'profile', label: 'Профиль' },
  { id: 'measurement', label: 'Замер' },
  { id: 'install', label: 'Установка' },
] as const;

type Step = (typeof STEPS)[number]['id'];

interface MeasurementForm {
  weightKg: string;
  bodyFatPct: string;
  muscleKg: string;
  waterL: string;
  proteinKg: string;
  mineralsKg: string;
  visceralFat: string;
  bmrKcal: string;
}

const EMPTY_MEASUREMENT: MeasurementForm = {
  weightKg: '',
  bodyFatPct: '',
  muscleKg: '',
  waterL: '',
  proteinKg: '',
  mineralsKg: '',
  visceralFat: '',
  bmrKcal: '',
};

function parseNum(value: string): number | undefined {
  const normalized = value.trim().replace(',', '.');
  if (normalized === '') return undefined;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}

function usePromptAvailable(): boolean {
  return useSyncExternalStore(subscribeInstall, canPromptInstall, () => false);
}

export function OnboardingPage() {
  const setActiveProfile = useAppStore((s) => s.setActiveProfile);
  const notify = useAppStore((s) => s.notify);
  const promptAvailable = usePromptAvailable();

  const [step, setStep] = useState<Step>('welcome');
  const [name, setName] = useState('');
  const [sex, setSex] = useState<Sex>('male');
  const [height, setHeight] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [measurement, setMeasurement] = useState<MeasurementForm>(EMPTY_MEASUREMENT);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stepIndex = STEPS.findIndex((item) => item.id === step);
  const ios = isIOS();

  function updateMeasurement(key: keyof MeasurementForm, value: string) {
    setMeasurement((prev) => ({ ...prev, [key]: value }));
  }

  function validateProfile(): string | null {
    if (!name.trim()) return 'Укажите имя профиля';
    const heightCm = parseNum(height);
    if (heightCm == null || heightCm < 100 || heightCm > 230) {
      return 'Укажите корректный рост в сантиметрах';
    }
    const goal = parseNum(goalWeight);
    if (goal != null && (goal < 20 || goal > 300)) {
      return 'Цель по весу должна быть от 20 до 300 кг';
    }
    if (birthDate) {
      const date = new Date(birthDate);
      if (Number.isNaN(date.getTime())) return 'Проверьте дату рождения';
      if (date.getTime() > Date.now()) return 'Дата рождения не может быть в будущем';
    }
    return null;
  }

  function goToProfile() {
    setStep('profile');
  }

  function submitProfile() {
    const validation = validateProfile();
    if (validation) {
      notify(validation);
      return;
    }
    setStep('measurement');
  }

  async function finish() {
    const validation = validateProfile();
    if (validation) {
      setStep('profile');
      notify(validation);
      return;
    }

    const heightCm = parseNum(height);
    if (heightCm == null) return;
    const goal = parseNum(goalWeight);
    const weight = parseNum(measurement.weightKg);
    const bodyFat = parseNum(measurement.bodyFatPct);

    setSaving(true);
    try {
      const id = uid();
      await withRetry(() =>
        db.transaction('rw', db.profiles, db.measurements, db.settings, async () => {
          await db.profiles.add({
            id,
            name: name.trim(),
            sex,
            heightCm,
            createdAt: isoNow(),
            ...(birthDate ? { birthDate } : {}),
            ...(goal != null && goal > 0 ? { goalWeightKg: goal } : {}),
          });

          if (weight != null && weight > 0) {
            const payload: Measurement = {
              id: uid(),
              profileId: id,
              date: todayKey(),
              weightKg: weight,
              bodyFatPct: bodyFat,
              muscleKg: parseNum(measurement.muscleKg),
              waterL: parseNum(measurement.waterL),
              proteinKg: parseNum(measurement.proteinKg),
              mineralsKg: parseNum(measurement.mineralsKg),
              visceralFat: parseNum(measurement.visceralFat),
              bmrKcal: parseNum(measurement.bmrKcal),
              bmi: bmi(weight, heightCm) ?? undefined,
              leanMassKg: leanMass(weight, bodyFat) ?? undefined,
              source: 'manual',
              note: 'Стартовый замер при первом запуске.',
            };
            await db.measurements.put(payload);
          }

          const settings = (await db.settings.get('app')) ?? defaultSettings(id);
          await db.settings.put({ ...settings, activeProfileId: id });
        }),
      );

      try {
        window.history.replaceState(null, '', `${import.meta.env.BASE_URL}calendar`);
      } catch {
        /* некритично */
      }

      await setActiveProfile(id);
      notify(weight != null ? 'Профиль и стартовый замер созданы' : 'Профиль создан');
    } catch (error) {
      console.error('Не удалось создать профиль', error);
      notify(saveErrorMessage(error, 'Не удалось создать профиль'));
    } finally {
      setSaving(false);
    }
  }

  async function installApp() {
    const outcome = await promptInstall();
    if (outcome === 'accepted') {
      notify('Приложение устанавливается на устройство');
    } else if (outcome === 'dismissed') {
      notify('Установка отменена — можно продолжить в браузере');
    } else {
      notify('Используйте меню браузера → «Установить приложение»');
    }
  }

  async function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setSaving(true);
    try {
      const backup = parseBackup(await file.text());
      if (backup.kind === 'full') {
        await withRetry(() => importFullBackup(backup));
        window.location.reload();
        return;
      }
      const profile = await withRetry(() => importProfileBackup(backup, 'replace'));
      try {
        window.history.replaceState(null, '', `${import.meta.env.BASE_URL}calendar`);
      } catch {
        /* некритично */
      }
      await setActiveProfile(profile.id);
      notify(`Профиль «${profile.name}» импортирован`);
    } catch (error) {
      console.error('Не удалось импортировать данные', error);
      notify(
        isStorageError(error)
          ? saveErrorMessage(error, 'Не удалось импортировать данные')
          : error instanceof Error
            ? error.message
            : 'Не удалось импортировать данные',
      );
    } finally {
      setSaving(false);
    }
  }

  const features = [
    {
      icon: CalendarIcon,
      title: 'Календарь и планы',
      text: 'Готовые планы на 4 недели и своя тренировка из каталога.',
    },
    {
      icon: ChartIcon,
      title: 'Замеры и прогресс',
      text: 'Состав тела с анализатора, графики и прогноз цели.',
    },
    {
      icon: NutritionIcon,
      title: 'Питание',
      text: 'Цель по калориям и БЖУ, дневник и шаблоны приёмов.',
    },
    {
      icon: ShieldIcon,
      title: 'Только на устройстве',
      text: 'Без аккаунтов и серверов. Работает офлайн после первой загрузки.',
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-base px-4 py-8">
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accentSoft text-accent">
            <DumbbellIcon className="h-8 w-8" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-ink">
              {step === 'welcome' ? 'Добро пожаловать' : 'Настройка приложения'}
            </h1>
            <p className="mt-1 text-sm text-muted">
              {step === 'welcome'
                ? 'Календарь тренировок, замеры состава тела и питание — в одном приложении.'
                : STEPS[stepIndex].label}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-center gap-1.5" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span
              key={item.id}
              className={`h-1.5 rounded-full transition-all ${
                index === stepIndex
                  ? 'w-6 bg-accent'
                  : index < stepIndex
                    ? 'w-3 bg-muted'
                    : 'w-3 bg-line'
              }`}
            />
          ))}
        </div>

        {step === 'welcome' && (
          <div className="space-y-4">
            <div className="card divide-y divide-line p-0">
              {features.map((feature) => (
                <div key={feature.title} className="flex items-start gap-3 p-3.5">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accentSoft text-accent">
                    <feature.icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{feature.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">{feature.text}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                disabled={saving}
                onClick={goToProfile}
              >
                Начать настройку
              </button>
              <button
                type="button"
                className="btn btn-ghost w-full"
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
              >
                Импортировать профиль из JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => void handleImportFile(event)}
              />
            </div>

            <p className="px-1 text-center text-xs leading-relaxed text-muted">
              Данные хранятся только на этом устройстве. Делайте экспорт раз в неделю, чтобы не
              потерять историю.
            </p>
          </div>
        )}

        {step === 'profile' && (
          <div className="card space-y-4 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-ink">Кто будет заниматься?</p>
              <span className="text-xs text-muted">Шаг 1 из 3</span>
            </div>

            <Field label="Имя профиля">
              <input
                type="text"
                className="input"
                placeholder="Например: Он"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <div>
              <p className="label">Пол</p>
              <Segmented<Sex>
                value={sex}
                onChange={setSex}
                options={[
                  { value: 'male', label: 'Мужской' },
                  { value: 'female', label: 'Женский' },
                ]}
              />
              <p className="mt-1.5 text-xs text-muted">
                Пол влияет на рекомендации упражнений и расчёт BMR.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Рост, см">
                <input
                  type="number"
                  inputMode="numeric"
                  className="input"
                  placeholder="0"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                />
              </Field>
              <Field label="Цель по весу, кг" hint="Необязательно">
                <input
                  type="number"
                  inputMode="decimal"
                  className="input"
                  placeholder="0"
                  value={goalWeight}
                  onChange={(e) => setGoalWeight(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Дата рождения" hint="Необязательно — нужна для пересчёта BMR">
              <input
                type="date"
                className="input"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
              />
            </Field>

            <div className="space-y-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                disabled={saving}
                onClick={submitProfile}
              >
                Далее
              </button>
              <button
                type="button"
                className="btn btn-ghost w-full"
                disabled={saving}
                onClick={() => setStep('welcome')}
              >
                <ChevronLeftIcon className="h-4 w-4" /> Назад
              </button>
            </div>
          </div>
        )}

        {step === 'measurement' && (
          <div className="card space-y-4 p-4">
            <div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-ink">Стартовый замер</p>
                <span className="text-xs text-muted">Шаг 2 из 3</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Необязательно. Внесите данные с распечатки анализатора состава тела — или пропустите
                и добавьте замер позже в разделе «Профиль и замеры».
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Вес, кг">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  className="input"
                  placeholder="0"
                  value={measurement.weightKg}
                  onChange={(e) => updateMeasurement('weightKg', e.target.value)}
                />
              </Field>
              <Field label="Жир, %">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  className="input"
                  placeholder="0"
                  value={measurement.bodyFatPct}
                  onChange={(e) => updateMeasurement('bodyFatPct', e.target.value)}
                />
              </Field>
              <Field label="Мышцы, кг">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  className="input"
                  placeholder="0"
                  value={measurement.muscleKg}
                  onChange={(e) => updateMeasurement('muscleKg', e.target.value)}
                />
              </Field>
              <Field label="Висцеральный жир">
                <input
                  type="number"
                  inputMode="numeric"
                  step="1"
                  className="input"
                  placeholder="0"
                  value={measurement.visceralFat}
                  onChange={(e) => updateMeasurement('visceralFat', e.target.value)}
                />
              </Field>
              <Field label="Вода, л">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  className="input"
                  placeholder="0"
                  value={measurement.waterL}
                  onChange={(e) => updateMeasurement('waterL', e.target.value)}
                />
              </Field>
              <Field label="BMR, ккал">
                <input
                  type="number"
                  inputMode="numeric"
                  step="1"
                  className="input"
                  placeholder="0"
                  value={measurement.bmrKcal}
                  onChange={(e) => updateMeasurement('bmrKcal', e.target.value)}
                />
              </Field>
            </div>

            <p className="text-xs leading-relaxed text-muted">
              ИМТ и безжировая масса рассчитаются автоматически. Белок и минералы можно добавить
              позже.
            </p>

            <div className="space-y-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                disabled={saving}
                onClick={() => setStep('install')}
              >
                {parseNum(measurement.weightKg) != null ? 'Далее' : 'Пропустить замер'}
              </button>
              <button
                type="button"
                className="btn btn-ghost w-full"
                disabled={saving}
                onClick={() => setStep('profile')}
              >
                <ChevronLeftIcon className="h-4 w-4" /> Назад
              </button>
            </div>
          </div>
        )}

        {step === 'install' && (
          <div className="space-y-4">
            <div className="card p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-goodSoft text-good">
                  <CheckIcon className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">Всё готово</p>
                  <p className="text-xs text-muted">Остался один необязательный шаг</p>
                </div>
              </div>

              <div className="mt-4 flex items-start gap-3 rounded-xl border border-line bg-surface p-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accentSoft text-accent">
                  {ios ? <PhoneIcon className="h-5 w-5" /> : <DownloadIcon className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">Установите на домашний экран</p>
                  {ios ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      В Safari нажмите{' '}
                      <span className="inline-flex items-center gap-1 font-medium text-ink">
                        <ShareIcon className="h-3.5 w-3.5" /> «Поделиться»
                      </span>{' '}
                      → «На экран “Домой”». Приложение откроется без адресной строки.
                    </p>
                  ) : promptAvailable ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Откроется без адресной строки и будет работать офлайн.
                    </p>
                  ) : (
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Откройте меню браузера (⋮) → «Установить приложение» или «Добавить на главный
                      экран».
                    </p>
                  )}
                </div>
              </div>

              {!ios && promptAvailable && (
                <button
                  type="button"
                  className="btn btn-soft mt-3 w-full"
                  disabled={saving}
                  onClick={() => void installApp()}
                >
                  <DownloadIcon className="h-5 w-5" /> Установить приложение
                </button>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                disabled={saving}
                onClick={() => void finish()}
              >
                {saving ? 'Создаём профиль…' : 'Начать пользоваться'}
              </button>
              <button
                type="button"
                className="btn btn-ghost w-full"
                disabled={saving}
                onClick={() => setStep('measurement')}
              >
                <ChevronLeftIcon className="h-4 w-4" /> Назад
              </button>
            </div>

            <p className="px-1 text-center text-xs leading-relaxed text-muted">
              {parseNum(measurement.weightKg) != null
                ? `Профиль «${name.trim() || 'без имени'}» и стартовый замер сохранятся на этом устройстве.`
                : `Профиль «${name.trim() || 'без имени'}» сохранится на этом устройстве.`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
