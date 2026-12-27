import {
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Mesh,
  Vector2,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Replaces UVs with a world-scale box projection: every vertex is projected
 * along its dominant normal axis, so textures keep the same density on tops
 * and thin sides instead of stretching across them. `tile` is the world size
 * of one texture repeat.
 */
export function applyBoxUVs<T extends BufferGeometry>(geometry: T, tile = 1, tileV = tile): T {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  if (!position || !normal) {
    return geometry;
  }
  const uvs = new Float32Array(position.count * 2);
  const scaleU = 1 / Math.max(tile, 1e-6);
  const scaleV = 1 / Math.max(tileV, 1e-6);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const nz = Math.abs(normal.getZ(i));
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = x;
      v = z;
    } else if (nx >= nz) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    uvs[i * 2] = u * scaleU;
    uvs[i * 2 + 1] = v * scaleV;
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Radial planar UVs for flat discs built in the XY plane (CircleGeometry,
 * ShapeGeometry). The disc fills a circle of diameter 0.5 centred on `center`.
 */
export function planarRadialUVs<T extends BufferGeometry>(
  geometry: T,
  radius: number,
  center: readonly [number, number] = [0.5, 0.5],
): T {
  const position = geometry.getAttribute('position');
  if (!position) {
    return geometry;
  }
  const uvs = new Float32Array(position.count * 2);
  const scale = 0.5 / Math.max(radius, 1e-6);
  for (let i = 0; i < position.count; i += 1) {
    uvs[i * 2] = center[0] + position.getX(i) * scale;
    uvs[i * 2 + 1] = center[1] + position.getY(i) * scale;
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}

/** Rounded box with real bevels; the caller applies box UVs if needed. */
export function createRoundedBox(
  width: number,
  height: number,
  depth: number,
  radius: number,
  segments = 3,
): RoundedBoxGeometry {
  const safeRadius = Math.min(radius, Math.min(width, height, depth) * 0.49);
  return new RoundedBoxGeometry(width, height, depth, segments, Math.max(safeRadius, 1e-4));
}

/**
 * Lathe geometry from a `[radius, height]` profile around the Y axis. UVs are
 * tiled by physical size (about 0.35 world units per repeat) so mapped metals
 * and plastics keep the same grain density as box-projected parts instead of
 * stretching one tile around the whole circumference.
 */
export function latheProfile(
  points: ReadonlyArray<readonly [number, number]>,
  segments = 48,
): LatheGeometry {
  const geometry = new LatheGeometry(
    points.map(([radius, height]) => new Vector2(Math.max(radius, 0), height)),
    segments,
  );
  let maxRadius = 0;
  let profileLength = 0;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (!point) {
      continue;
    }
    maxRadius = Math.max(maxRadius, Math.abs(point[0]));
    if (index > 0) {
      const previous = points[index - 1] ?? point;
      profileLength += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    }
  }
  const tilesU = Math.max(1, Math.round((Math.PI * 2 * maxRadius) / 0.35));
  const tilesV = Math.max(1, Math.round(profileLength / 0.35));
  const uv = geometry.getAttribute('uv');
  if (uv && (tilesU > 1 || tilesV > 1)) {
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, uv.getX(i) * tilesU, uv.getY(i) * tilesV);
    }
    uv.needsUpdate = true;
  }
  return geometry;
}

export interface MergeStaticOptions {
  /** Returning true keeps a mesh out of the merge (it stays where it is). */
  keep?: (mesh: Mesh) => boolean;
}

function normalizeForMerge(source: BufferGeometry): BufferGeometry | null {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      geometry.deleteAttribute(name);
    }
  }
  geometry.morphAttributes = {};
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  if (
    !geometry.getAttribute('position') ||
    !geometry.getAttribute('normal') ||
    !geometry.getAttribute('uv')
  ) {
    geometry.dispose();
    return null;
  }
  return geometry;
}

/**
 * Collapses static opaque meshes that share a material into one mesh per
 * material. Animated objects, hit volumes, transparent surfaces and controls
 * registered in `userData.vinylControl` are left untouched. The pieces keep
 * their world placement relative to `root`.
 */
export function mergeStatic(root: Object3D, options: MergeStaticOptions = {}): void {
  root.updateMatrixWorld(true);
  const rootInverse = new Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<
    Material,
    { meshes: Mesh[]; castShadow: boolean; receiveShadow: boolean }
  >();

  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.visible) {
      return;
    }
    const material = mesh.material as Material | undefined;
    if (!material || material.transparent || material.visible === false) {
      return;
    }
    const userData = mesh.userData as { vinylHit?: boolean; vinylControl?: string };
    if (userData.vinylHit || userData.vinylControl) {
      return;
    }
    if (options.keep?.(mesh)) {
      return;
    }
    const bucket = buckets.get(material) ?? {
      meshes: [],
      castShadow: false,
      receiveShadow: false,
    };
    bucket.meshes.push(mesh);
    bucket.castShadow = bucket.castShadow || mesh.castShadow;
    bucket.receiveShadow = bucket.receiveShadow || mesh.receiveShadow;
    buckets.set(material, bucket);
  });

  for (const [material, bucket] of buckets) {
    if (bucket.meshes.length < 2) {
      continue;
    }
    const geometries: BufferGeometry[] = [];
    for (const mesh of bucket.meshes) {
      const relative = new Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
      const normalized = normalizeForMerge(mesh.geometry);
      if (!normalized) {
        continue;
      }
      normalized.applyMatrix4(relative);
      geometries.push(normalized);
    }
    if (geometries.length < 2) {
      for (const geometry of geometries) {
        geometry.dispose();
      }
      continue;
    }
    const merged = mergeGeometries(geometries, false);
    for (const geometry of geometries) {
      geometry.dispose();
    }
    if (!merged || merged.getAttribute('position').count === 0) {
      merged?.dispose();
      continue;
    }
    const mergedMesh = new Mesh(merged, material);
    mergedMesh.name = `merged-${material.name || material.type}`;
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.receiveShadow = bucket.receiveShadow;
    for (const mesh of bucket.meshes) {
      mesh.removeFromParent();
    }
    root.add(mergedMesh);
  }
}
