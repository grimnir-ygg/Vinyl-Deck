import { computed, signal } from '@preact/signals';
import { clamp01 } from '../utils/math';
import type { FpsCap, PanelId, PlayerId, Rpm, ToastKind, ToastMessage } from '../types/player';
import type { Track } from '../types/track';
import { DEFAULT_SETTINGS, type Settings } from './persist';

export const tracks = signal<Track[]>([]);
export const currentIndex = signal(-1);
export const isPlaying = signal(false);
export const currentTime = signal(0);
export const duration = signal(0);

export const volume = signal(DEFAULT_SETTINGS.volume);
export const muted = signal(DEFAULT_SETTINGS.muted);
export const rpm = signal<Rpm>(DEFAULT_SETTINGS.rpm);
export const activePlayer = signal<PlayerId>(DEFAULT_SETTINGS.activePlayer);
export const fpsCap = signal<FpsCap>(DEFAULT_SETTINGS.fpsCap);
export const shuffle = signal(DEFAULT_SETTINGS.shuffle);
export const uiSounds = signal(DEFAULT_SETTINGS.uiSounds);
export const lastTrackPath = signal<string | null>(null);

export const panel = signal<PanelId>('none');
export const toasts = signal<ToastMessage[]>([]);
export const dropActive = signal(false);
export const autoplayBlocked = signal(false);
export const restored = signal(false);
export const audioLevel = signal(0);
export const reducedMotion = signal(false);

export const currentTrack = computed<Track | null>(() => {
  const index = currentIndex.value;
  return index >= 0 ? (tracks.value[index] ?? null) : null;
});

export const progress = computed(() => {
  const total = duration.value;
  return total > 0 ? clamp01(currentTime.value / total) : 0;
});

let toastSeq = 0;

export function pushToast(text: string, kind: ToastKind = 'info', ttlMs = 4500): number {
  const id = (toastSeq += 1);
  const message: ToastMessage = { id, kind, text };
  const max = kind === 'error' ? 3 : 2;
  toasts.value = [...toasts.value, message].slice(-max);
  if (ttlMs > 0) {
    window.setTimeout(() => dismissToast(id), ttlMs);
  }
  return id;
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

export function getPersistedSettings(): Settings {
  return {
    schemaVersion: 1,
    volume: clamp01(volume.value),
    muted: muted.value,
    rpm: rpm.value,
    activePlayer: activePlayer.value,
    fpsCap: fpsCap.value,
    lastTrackPath: lastTrackPath.value,
    playlist: tracks.value.flatMap((track) =>
      track.source.kind === 'file' ? [track.source.path] : [],
    ),
    shuffle: shuffle.value,
    uiSounds: uiSounds.value,
  };
}

export function applySettings(settings: Settings): void {
  volume.value = settings.volume;
  muted.value = settings.muted;
  rpm.value = settings.rpm;
  activePlayer.value = settings.activePlayer;
  fpsCap.value = settings.fpsCap;
  lastTrackPath.value = settings.lastTrackPath;
  shuffle.value = settings.shuffle;
  uiSounds.value = settings.uiSounds;
}
