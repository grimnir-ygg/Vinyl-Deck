export const PLAYER_IDS = ['hifi', 'dj', 'soviet'] as const;
export type PlayerId = (typeof PLAYER_IDS)[number];

export const FPS_CAPS = [30, 60, 120] as const;
export type FpsCap = (typeof FPS_CAPS)[number];

export const RPMS = [33, 45] as const;
export type Rpm = (typeof RPMS)[number];

export type PlayerCommand = 'play-pause' | 'next' | 'prev' | 'stop' | 'mute';
export type PanelId = 'none' | 'playlist' | 'settings';
export type ToastKind = 'info' | 'error';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

export const PLAYER_LABELS: Record<PlayerId, string> = {
  hifi: 'Hi-Fi',
  dj: 'DJ',
  soviet: 'Советский',
};

export function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === 'string' && (PLAYER_IDS as readonly string[]).includes(value);
}
