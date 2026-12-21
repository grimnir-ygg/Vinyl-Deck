import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  createPersist,
  loadSettings,
  normalizeSettings,
  settingsSchema,
  type SettingsAdapter,
} from './persist';

afterEach(() => {
  vi.useRealTimers();
});

describe('normalizeSettings', () => {
  it('fills a full default object from nothing', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('broken')).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it('replaces invalid fields with defaults and keeps valid ones', () => {
    const normalized = normalizeSettings({
      volume: 4,
      muted: true,
      rpm: 78,
      activePlayer: 'hologram',
      fpsCap: 144,
      shuffle: true,
      uiSounds: 'yes',
      lastTrackPath: 42,
      schemaVersion: 99,
    });

    expect(normalized.volume).toBe(DEFAULT_SETTINGS.volume);
    expect(normalized.muted).toBe(true);
    expect(normalized.rpm).toBe(33);
    expect(normalized.activePlayer).toBe('hifi');
    expect(normalized.fpsCap).toBe(60);
    expect(normalized.shuffle).toBe(true);
    expect(normalized.uiSounds).toBe(true);
    expect(normalized.lastTrackPath).toBeNull();
    expect(normalized.schemaVersion).toBe(1);
  });

  it('cleans playlist duplicates and drops a foreign last track', () => {
    const normalized = normalizeSettings({
      playlist: ['C:\\music\\a.mp3', '', 'C:\\music\\a.mp3', 7, 'C:\\music\\b.flac'],
      lastTrackPath: 'C:\\music\\missing.wav',
    });

    expect(normalized.playlist).toEqual(['C:\\music\\a.mp3', 'C:\\music\\b.flac']);
    expect(normalized.lastTrackPath).toBeNull();
  });

  it('keeps a last track that belongs to the playlist', () => {
    const normalized = normalizeSettings({
      playlist: ['C:\\music\\a.mp3', 'C:\\music\\b.flac'],
      lastTrackPath: 'C:\\music\\b.flac',
    });
    expect(normalized.lastTrackPath).toBe('C:\\music\\b.flac');
  });
});

describe('settingsSchema', () => {
  it('accepts valid settings and roundtrips through JSON', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      volume: 0.42,
      rpm: 45 as const,
      activePlayer: 'dj' as const,
      fpsCap: 30 as const,
      playlist: ['D:\\audio\\track.mp3'],
      lastTrackPath: 'D:\\audio\\track.mp3',
      shuffle: true,
    };

    const parsed = settingsSchema.parse(JSON.parse(JSON.stringify(settings)));
    expect(parsed).toEqual(settings);
  });
});

describe('loadSettings', () => {
  it('loads from the adapter through validation', async () => {
    const adapter: SettingsAdapter = {
      load: async () => ({ volume: 0.3, activePlayer: 'dj', fpsCap: 120 }),
      save: async () => undefined,
    };
    const loaded = await loadSettings(adapter);
    expect(loaded.volume).toBe(0.3);
    expect(loaded.activePlayer).toBe('dj');
    expect(loaded.fpsCap).toBe(120);
    expect(loaded.rpm).toBe(33);
  });

  it('falls back to defaults when the adapter throws', async () => {
    const adapter: SettingsAdapter = {
      load: async () => {
        throw new Error('store unavailable');
      },
      save: async () => undefined,
    };
    await expect(loadSettings(adapter)).resolves.toEqual(DEFAULT_SETTINGS);
  });
});

describe('createPersist', () => {
  it('debounces saves and writes the latest snapshot', async () => {
    vi.useFakeTimers();
    const save = vi.fn(async (_settings: unknown) => undefined);
    const adapter: SettingsAdapter = { load: async () => null, save };
    let current = { ...DEFAULT_SETTINGS };
    const persist = createPersist(adapter, () => current, 300);
    const errors: unknown[] = [];
    const guarded = createPersist(adapter, () => current, 300, {
      onError: (error) => errors.push(error),
    });

    current = { ...current, volume: 0.2 };
    persist.schedule();
    current = { ...current, volume: 0.7 };
    persist.schedule();
    await vi.advanceTimersByTimeAsync(299);
    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ volume: 0.7 }));

    guarded.schedule();
    await guarded.flush();
    expect(save).toHaveBeenCalledTimes(2);
    persist.dispose();
    guarded.dispose();
    expect(errors).toEqual([]);
  });

  it('flush writes immediately and cancels the pending timer', async () => {
    vi.useFakeTimers();
    const save = vi.fn(async (_settings: unknown) => undefined);
    const adapter: SettingsAdapter = { load: async () => null, save };
    const persist = createPersist(adapter, () => ({ ...DEFAULT_SETTINGS, volume: 0.5 }), 500);

    persist.schedule();
    await persist.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    persist.dispose();
  });

  it('reports save errors asynchronously instead of throwing from the timer', async () => {
    vi.useFakeTimers();
    const error = new Error('disk full');
    const errors: unknown[] = [];
    const adapter: SettingsAdapter = {
      load: async () => null,
      save: async () => {
        throw error;
      },
    };
    const persist = createPersist(adapter, () => DEFAULT_SETTINGS, 100, {
      onError: (reason) => errors.push(reason),
    });

    persist.schedule();
    await vi.advanceTimersByTimeAsync(100);
    expect(errors).toEqual([error]);
    persist.dispose();
  });

  it('serializes overlapping writes', async () => {
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let call = 0;
    const adapter: SettingsAdapter = {
      load: async () => null,
      save: async () => {
        call += 1;
        order.push(`start-${call}`);
        if (call === 1) {
          await first;
        }
        order.push(`end-${call}`);
      },
    };
    const persist = createPersist(adapter, () => DEFAULT_SETTINGS, 100);

    const firstFlush = persist.flush();
    const secondFlush = persist.flush();
    await Promise.resolve();
    expect(order).toEqual(['start-1']);
    releaseFirst?.();
    await Promise.all([firstFlush, secondFlush]);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    persist.dispose();
  });
});
