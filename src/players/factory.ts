import type { MaterialSet } from '../scene/materials';
import type { PlayerId } from '../types/player';
import type { PlayerBuild } from './base';
import { buildDjPlayer } from './dj';
import { buildHiFiPlayer } from './hi-fi';
import { buildSovietPlayer } from './soviet';

export type PlayerMap = Record<PlayerId, PlayerBuild>;

/** Instantiates all three turntable models. Only one is shown at a time. */
export function buildPlayers(materials: MaterialSet): PlayerMap {
  return {
    hifi: buildHiFiPlayer(materials),
    dj: buildDjPlayer(materials),
    soviet: buildSovietPlayer(materials),
  };
}
