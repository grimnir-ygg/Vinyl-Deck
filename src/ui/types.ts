import type { FpsCap, PlayerCommand, PlayerId } from '../types/player';

/** Everything the HTML chrome can ask the app controller to do. */
export interface UiActions {
  closePanel(): void;
  openPanel(panel: 'playlist' | 'settings'): void;
  importFiles(): void;
  importFolder(): void;
  restoreDemo(): void;
  playIndex(index: number): void;
  removeTrack(index: number): void;
  reorderTrack(from: number, to: number): void;
  toggleShuffle(): void;
  setFpsCap(cap: FpsCap): void;
  toggleUiSounds(): void;
  selectPlayer(id: PlayerId): void;
  command(command: PlayerCommand): void;
  seekRatio(ratio: number): void;
  setVolume(volume: number): void;
  toggleRpm(): void;
}
