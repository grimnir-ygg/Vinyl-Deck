import { Mesh, PlaneGeometry, PMREMGenerator, type Texture, type WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

import type { MaterialSet } from './materials';

export interface SceneEnvironment {
  texture: Texture;
  dispose(): void;
}

/**
 * Image-based lighting from three's procedural RoomEnvironment. No external
 * HDR files are loaded; the environment is generated on the GPU at startup.
 */
export function createEnvironment(renderer: WebGLRenderer): SceneEnvironment {
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const target = pmrem.fromScene(room, 0.045);
  room.dispose();
  pmrem.dispose();

  return {
    texture: target.texture,
    dispose() {
      target.dispose();
    },
  };
}

/** World size of one tabletop texture tile (metres per repeat). */
export const TABLE_TILE = 1.5;

/** Dark tabletop shared by all three turntables. */
export function createTable(materials: MaterialSet): Mesh {
  const geometry = new PlaneGeometry(18, 12);
  // Scale UVs to world size so the shared texture keeps one repeat per tile.
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * (18 / TABLE_TILE), uv.getY(i) * (12 / TABLE_TILE));
  }
  uv.needsUpdate = true;
  const table = new Mesh(geometry, materials.table);
  table.name = 'tabletop';
  table.rotation.x = -Math.PI / 2;
  table.position.y = 0;
  table.receiveShadow = true;
  table.matrixAutoUpdate = false;
  table.updateMatrix();
  return table;
}
