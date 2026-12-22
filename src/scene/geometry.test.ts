import {
  BoxGeometry,
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';

import { applyBoxUVs, mergeStatic, planarRadialUVs } from './geometry';

function uvBounds(geometry: BoxGeometry): {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
} {
  const uv = geometry.getAttribute('uv');
  let minU = Number.POSITIVE_INFINITY;
  let maxU = Number.NEGATIVE_INFINITY;
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < uv.count; i += 1) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

describe('applyBoxUVs', () => {
  it('projects world-scale UVs on every side of a box', () => {
    const geometry = applyBoxUVs(new BoxGeometry(2, 1, 3), 1);
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    let sawXFace = false;
    let sawYFace = false;
    let sawZFace = false;
    for (let i = 0; i < position.count; i += 1) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const nx = Math.abs(normal.getX(i));
      const ny = Math.abs(normal.getY(i));
      const nz = Math.abs(normal.getZ(i));
      if (ny >= nx && ny >= nz) {
        sawYFace = true;
        expect(uv.getX(i)).toBeCloseTo(x, 6);
        expect(uv.getY(i)).toBeCloseTo(z, 6);
      } else if (nx >= nz) {
        sawXFace = true;
        expect(uv.getX(i)).toBeCloseTo(z, 6);
        expect(uv.getY(i)).toBeCloseTo(y, 6);
      } else {
        sawZFace = true;
        expect(uv.getX(i)).toBeCloseTo(x, 6);
        expect(uv.getY(i)).toBeCloseTo(y, 6);
      }
    }
    expect(sawXFace && sawYFace && sawZFace).toBe(true);
  });

  it('scales UVs with the tile size and keeps them world-sized', () => {
    const big = applyBoxUVs(new BoxGeometry(2, 1, 3), 1);
    const small = applyBoxUVs(new BoxGeometry(2, 1, 3), 2);
    const bigBounds = uvBounds(big);
    const smallBounds = uvBounds(small);
    expect(bigBounds.maxU - bigBounds.minU).toBeCloseTo(3, 5);
    expect(bigBounds.maxV - bigBounds.minV).toBeCloseTo(3, 5);
    expect(smallBounds.maxU - smallBounds.minU).toBeCloseTo(1.5, 5);
    expect(smallBounds.maxV - smallBounds.minV).toBeCloseTo(1.5, 5);
    // UVs do not depend on the mesh transform, only on geometry size.
    expect(uvBounds(big)).toEqual(bigBounds);
  });

  it('gives every vertex finite UVs inside the expected range', () => {
    const geometry = applyBoxUVs(new BoxGeometry(1, 2, 0.5), 2);
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 1) {
      expect(Number.isFinite(uv.getX(i))).toBe(true);
      expect(Number.isFinite(uv.getY(i))).toBe(true);
      expect(Math.abs(uv.getX(i))).toBeLessThanOrEqual(0.51);
      expect(Math.abs(uv.getY(i))).toBeLessThanOrEqual(0.51);
    }
  });
});

describe('planarRadialUVs', () => {
  it('maps a disc to a centred unit circle', () => {
    const geometry = planarRadialUVs(new CircleGeometry(1, 32), 1);
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 1) {
      const du = uv.getX(i) - 0.5;
      const dv = uv.getY(i) - 0.5;
      expect(Math.hypot(du, dv)).toBeLessThanOrEqual(0.5001);
      expect(du).toBeGreaterThanOrEqual(-0.5001);
      expect(dv).toBeGreaterThanOrEqual(-0.5001);
    }
  });

  it('supports a custom centre and radius', () => {
    const geometry = planarRadialUVs(new CircleGeometry(0.4, 16), 0.4, [0.25, 0.75]);
    const uv = geometry.getAttribute('uv');
    let maxRadius = 0;
    for (let i = 0; i < uv.count; i += 1) {
      maxRadius = Math.max(maxRadius, Math.hypot(uv.getX(i) - 0.25, uv.getY(i) - 0.75));
    }
    expect(maxRadius).toBeCloseTo(0.5, 4);
  });
});

describe('mergeStatic', () => {
  it('merges meshes sharing a material and keeps shadow flags', () => {
    const root = new Group();
    const metal = new MeshStandardMaterial();
    const plastic = new MeshStandardMaterial();
    const first = new Mesh(new BoxGeometry(1, 1, 1), metal);
    first.position.set(-1, 0, 0);
    first.castShadow = true;
    first.receiveShadow = true;
    const second = new Mesh(new BoxGeometry(1, 1, 1), metal);
    second.position.set(1, 0, 0);
    second.castShadow = true;
    const other = new Mesh(new BoxGeometry(1, 1, 1), plastic);
    root.add(first, second, other);

    mergeStatic(root);

    expect(root.children.length).toBe(2);
    const merged = root.children.find((child) => child instanceof Mesh && child.material === metal);
    expect(merged).toBeInstanceOf(Mesh);
    if (!(merged instanceof Mesh)) {
      return;
    }
    expect(merged.castShadow).toBe(true);
    expect(merged.receiveShadow).toBe(true);
    expect(merged.geometry.getAttribute('position').count).toBe(72);
  });

  it('skips transparent, hidden, hit and kept meshes', () => {
    const root = new Group();
    const glass = new MeshStandardMaterial({ transparent: true });
    const chrome = new MeshStandardMaterial();
    const labelMaterial = new MeshBasicMaterial({ visible: false });
    const label = new Mesh(new BoxGeometry(1, 1, 1), chrome);
    label.userData.vinylControl = 'volume';
    const keep = new Mesh(new BoxGeometry(1, 1, 1), chrome);
    const a = new Mesh(new BoxGeometry(1, 1, 1), glass);
    const b = new Mesh(new BoxGeometry(1, 1, 1), glass);
    const c = new Mesh(new BoxGeometry(1, 1, 1), labelMaterial);
    const d = new Mesh(new BoxGeometry(1, 1, 1), labelMaterial);
    root.add(a, b, c, d, label, keep);

    mergeStatic(root, { keep: (mesh) => mesh === keep });

    expect(root.children).toHaveLength(6);
    for (const material of [glass, labelMaterial]) {
      const count = root.children.filter(
        (child) => child instanceof Mesh && child.material === material,
      ).length;
      expect(count).toBe(2);
    }
  });

  it('leaves a single mesh per material untouched', () => {
    const root = new Group();
    const material = new MeshStandardMaterial();
    const only = new Mesh(new BoxGeometry(1, 1, 1), material);
    root.add(only);
    mergeStatic(root);
    expect(root.children).toEqual([only]);
  });
});
