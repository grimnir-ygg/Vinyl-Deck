import { z } from 'zod';
import { FPS_CAPS, PLAYER_IDS, RPMS, type FpsCap, type PlayerId, type Rpm } from '../types/player';

export const SETTINGS_SCHEMA_VERSION = 1 as const;

export interface Settings {
  schemaVersion: typeof SETTINGS_SCHEMA_VERSION;
  volume: number;
  muted: boolean;
  rpm: Rpm;
  activePlayer: PlayerId;
  fpsCap: FpsCap;
  lastTrackPath: string | null;
  playlist: string[];
  shuffle: boolean;
  uiSounds: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  volume: 0.8,
  muted: false,
  rpm: 33,
  activePlayer: 'hifi',
  fpsCap: 60,
  lastTrackPath: null,
  playlist: [],
  shuffle: false,
  uiSounds: true,
};

const volumeSchema = z.number().min(0).max(1).catch(DEFAULT_SETTINGS.volume);
const rpmSchema = z.union([z.literal(RPMS[0]), z.literal(RPMS[1])]).catch(DEFAULT_SETTINGS.rpm);
const playerSchema = z.enum(PLAYER_IDS).catch(DEFAULT_SETTINGS.activePlayer);
const fpsSchema = z
  .union([z.literal(FPS_CAPS[0]), z.literal(FPS_CAPS[1]), z.literal(FPS_CAPS[2])])
  .catch(DEFAULT_SETTINGS.fpsCap);

/**
 * Each field is guarded on its own so one corrupted value never wipes the rest.
 * The full object is parsed again after `normalizeSettings` cleans collections.
 */
export const settingsSchema = z.object({
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION).catch(SETTINGS_SCHEMA_VERSION),
  volume: volumeSchema,
  muted: z.boolean().catch(DEFAULT_SETTINGS.muted),
  rpm: rpmSchema,
  activePlayer: playerSchema,
  fpsCap: fpsSchema,
  lastTrackPath: z.string().nullable().catch(null),
  playlist: z.array(z.string().catch('')).catch([]),
  shuffle: z.boolean().catch(DEFAULT_SETTINGS.shuffle),
  uiSounds: z.boolean().catch(DEFAULT_SETTINGS.uiSounds),
});

export function normalizeSettings(raw: unknown): Settings {
  const source =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const parsed = settingsSchema.parse(source);

  const seen = new Set<string>();
  const playlist: string[] = [];
  for (const entry of parsed.playlist) {
    if (entry.length === 0 || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    playlist.push(entry);
  }

  const lastTrackPath =
    parsed.lastTrackPath !== null && seen.has(parsed.lastTrackPath) ? parsed.lastTrackPath : null;

  return {
    ...parsed,
    playlist,
    lastTrackPath,
  };
}

export interface SettingsAdapter {
  load(): Promise<unknown>;
  save(settings: Settings): Promise<void>;
}

export async function loadSettings(adapter: SettingsAdapter): Promise<Settings> {
  try {
    return normalizeSettings(await adapter.load());
  } catch {
    return normalizeSettings(null);
  }
}

export interface PersistOptions {
  onError?: (error: unknown) => void;
}

export interface PersistController {
  schedule(): void;
  flush(): Promise<void>;
  dispose(): void;
}

/**
 * Debounced, serialized writer. A failed save never breaks the chain and is
 * reported through `onError` instead of surfacing as an unhandled rejection.
 */
export function createPersist(
  adapter: SettingsAdapter,
  getSettings: () => Settings,
  debounceMs = 350,
  options: PersistOptions = {},
): PersistController {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;

  const enqueue = (): Promise<void> => {
    const snapshot = getSettings();
    const write = chain.then(() => adapter.save(snapshot));
    chain = write.catch(() => undefined);
    return write;
  };

  const report = (error: unknown): void => {
    options.onError?.(error);
  };

  const flush = (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    const write = enqueue();
    return write.catch((error: unknown) => {
      report(error);
      throw error;
    });
  };

  const schedule = (): void => {
    if (disposed) {
      return;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(
      () => {
        timer = undefined;
        void flush().catch(() => undefined);
      },
      Math.max(0, debounceMs),
    );
  };

  const dispose = (): void => {
    disposed = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  return { schedule, flush, dispose };
}
