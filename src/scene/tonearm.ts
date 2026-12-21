import {
  BoxGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  TubeGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three';

import { clamp, clamp01, damp, lerp, ratioToAngle } from '../utils/math';
import type { SceneView } from '../players/base';

export const TONEARM_PIVOT_X = 0.8;
export const TONEARM_PIVOT_Z = -0.52;
export const TONEARM_LENGTH = 0.8;
export const TONEARM_HEIGHT_ABOVE_RECORD = 0.085;
export const GROOVE_OUTER_RADIUS = 0.56;
export const GROOVE_INNER_RADIUS = 0.22;

const PIVOT_TO_CENTER = Math.hypot(TONEARM_PIVOT_X, TONEARM_PIVOT_Z);
const CENTER_ANGLE = Math.atan2(-(0 - TONEARM_PIVOT_Z), 0 - TONEARM_PIVOT_X);

/**
 * Angle of the arm (rotation around Y) for which the stylus sits at the given
 * distance from the record centre. The arm extends along local +X; a rotation
 * by theta points it at (cos theta, -sin theta) in XZ.
 */
function angleForRadius(radius: number): number {
  const cosAlpha =
    (PIVOT_TO_CENTER * PIVOT_TO_CENTER + TONEARM_LENGTH * TONEARM_LENGTH - radius * radius) /
    (2 * PIVOT_TO_CENTER * TONEARM_LENGTH);
  const alpha = Math.acos(clamp(cosAlpha, -1, 1));
  return CENTER_ANGLE + alpha;
}

export const TONEARM_ANGLES = {
  rest: angleForRadius(GROOVE_OUTER_RADIUS) + 0.42,
  grooveStart: angleForRadius(GROOVE_OUTER_RADIUS),
  grooveEnd: angleForRadius(GROOVE_INNER_RADIUS),
} as const;

export function stylusRadiusAtAngle(angle: number): number {
  const x = TONEARM_PIVOT_X + TONEARM_LENGTH * Math.cos(angle);
  const z = TONEARM_PIVOT_Z - TONEARM_LENGTH * Math.sin(angle);
  return Math.hypot(x, z);
}

export function grooveAngleForProgress(progress: number): number {
  return ratioToAngle(progress, TONEARM_ANGLES.grooveStart, TONEARM_ANGLES.grooveEnd);
}

export function progressForTonearmAngle(angle: number): number {
  const span = TONEARM_ANGLES.grooveEnd - TONEARM_ANGLES.grooveStart;
  if (span === 0) {
    return 0;
  }
  return clamp01((angle - TONEARM_ANGLES.grooveStart) / span);
}

/** World position of the stylus tip when the arm is down. */
export function stylusRestPosition(): { x: number; z: number } {
  const angle = TONEARM_ANGLES.rest;
  return {
    x: TONEARM_PIVOT_X + TONEARM_LENGTH * Math.cos(angle),
    z: TONEARM_PIVOT_Z - TONEARM_LENGTH * Math.sin(angle),
  };
}

// ---------------------------------------------------------------------------
// Mesh assembly
// ---------------------------------------------------------------------------

export interface TonearmRigOptions {
  style: 's' | 'straight';
  tubeMaterial: Material;
  metalMaterial: Material;
  headshellMaterial: Material;
  cartridgeMaterial: Material;
  accentMaterial: Material;
  needleMaterial: Material;
  baseMaterial: Material;
  baseY: number;
  pivotY: number;
}

export interface TonearmRig {
  group: Group;
  interactive: Object3D[];
  setAngle(angle: number): void;
  setLift(lift: number): void;
  getAngle(): number;
}

const MAX_LIFT = 0.11;

export function createTonearm(options: TonearmRigOptions): TonearmRig {
  const group = new Group();
  group.name = 'tonearm';

  const baseHeight = 0.028;
  const base = new Mesh(new CylinderGeometry(0.125, 0.14, baseHeight, 36), options.baseMaterial);
  base.position.set(TONEARM_PIVOT_X, options.baseY + baseHeight / 2, TONEARM_PIVOT_Z);
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const collar = new Mesh(new CylinderGeometry(0.06, 0.072, 0.05, 28), options.metalMaterial);
  collar.position.set(TONEARM_PIVOT_X, options.baseY + baseHeight + 0.025, TONEARM_PIVOT_Z);
  collar.castShadow = true;
  group.add(collar);

  const pillarBottom = options.baseY + baseHeight + 0.05;
  const pillarHeight = Math.max(0.02, options.pivotY - pillarBottom);
  const pillar = new Mesh(
    new CylinderGeometry(0.036, 0.044, pillarHeight, 20),
    options.metalMaterial,
  );
  pillar.position.set(TONEARM_PIVOT_X, pillarBottom + pillarHeight / 2, TONEARM_PIVOT_Z);
  pillar.castShadow = true;
  group.add(pillar);

  const yawGroup = new Group();
  yawGroup.position.set(TONEARM_PIVOT_X, options.pivotY, TONEARM_PIVOT_Z);
  group.add(yawGroup);

  const pitchGroup = new Group();
  yawGroup.add(pitchGroup);

  const rotateAlongX = Math.PI / 2;

  const counterweight = new Mesh(
    new CylinderGeometry(0.08, 0.086, 0.14, 28),
    options.metalMaterial,
  );
  counterweight.rotation.z = rotateAlongX;
  counterweight.position.set(-0.19, 0, 0);
  counterweight.castShadow = true;
  pitchGroup.add(counterweight);

  const accentRing = new Mesh(
    new CylinderGeometry(0.079, 0.079, 0.013, 28),
    options.accentMaterial,
  );
  accentRing.rotation.z = rotateAlongX;
  accentRing.position.set(-0.135, 0, 0);
  accentRing.castShadow = true;
  pitchGroup.add(accentRing);

  if (options.style === 's') {
    const curve = new CatmullRomCurve3([
      new Vector3(-0.12, 0, 0),
      new Vector3(0.03, 0, 0.045),
      new Vector3(0.24, 0, 0.04),
      new Vector3(0.48, 0, -0.028),
      new Vector3(0.64, 0, -0.02),
      new Vector3(0.725, 0, 0),
    ]);
    const tube = new Mesh(new TubeGeometry(curve, 56, 0.018, 10, false), options.tubeMaterial);
    tube.castShadow = true;
    pitchGroup.add(tube);
  } else {
    const tubeLength = 0.9;
    const tube = new Mesh(new CylinderGeometry(0.019, 0.019, tubeLength, 16), options.tubeMaterial);
    tube.rotation.z = rotateAlongX;
    tube.position.set(-0.12 + tubeLength / 2, 0, 0);
    tube.castShadow = true;
    pitchGroup.add(tube);
  }

  const headshell = new Mesh(new BoxGeometry(0.15, 0.03, 0.078), options.headshellMaterial);
  headshell.position.set(TONEARM_LENGTH - 0.09, -0.006, 0);
  headshell.castShadow = true;
  pitchGroup.add(headshell);

  const fingerLift = new Mesh(new BoxGeometry(0.048, 0.01, 0.018), options.accentMaterial);
  fingerLift.position.set(TONEARM_LENGTH - 0.04, 0.012, 0.05);
  fingerLift.rotation.y = 0.4;
  fingerLift.castShadow = true;
  pitchGroup.add(fingerLift);

  const cartridge = new Mesh(new BoxGeometry(0.074, 0.056, 0.046), options.cartridgeMaterial);
  cartridge.position.set(TONEARM_LENGTH - 0.086, -0.047, 0);
  cartridge.castShadow = true;
  pitchGroup.add(cartridge);

  const needleHeight = 0.036;
  const stylus = new Mesh(
    new CylinderGeometry(0.006, 0.0012, needleHeight, 10),
    options.needleMaterial,
  );
  stylus.position.set(TONEARM_LENGTH, -TONEARM_HEIGHT_ABOVE_RECORD + needleHeight / 2, 0);
  pitchGroup.add(stylus);

  // Generous invisible grab volume covering tube, counterweight and headshell.
  const hit = new Mesh(
    new BoxGeometry(0.95, 0.17, 0.19),
    new MeshBasicMaterial({ visible: false }),
  );
  hit.position.set(0.34, -0.01, 0);
  pitchGroup.add(hit);

  let angle = TONEARM_ANGLES.rest;
  let lift = 1;

  return {
    group,
    interactive: [hit],
    setAngle(next) {
      angle = next;
      yawGroup.rotation.y = next;
    },
    setLift(next) {
      lift = clamp01(next);
      pitchGroup.rotation.z = lerp(0, MAX_LIFT, lift);
    },
    getAngle() {
      return angle;
    },
  };
}

// ---------------------------------------------------------------------------
// Tonearm state machine: rest -> drag -> drop -> groove -> return
// ---------------------------------------------------------------------------

export type TonearmMode = 'rest' | 'drag' | 'drop' | 'groove' | 'return';

export class TonearmAnimator {
  private mode: TonearmMode = 'rest';
  private angle = TONEARM_ANGLES.rest;
  private lift = 1;
  private dragAngle = TONEARM_ANGLES.rest;
  private dropRatio: number | null = null;
  private dropTime = 0;

  constructor(private readonly rig: TonearmRig) {
    this.rig.setAngle(this.angle);
    this.rig.setLift(this.lift);
  }

  get currentMode(): TonearmMode {
    return this.mode;
  }

  get currentAngle(): number {
    return this.angle;
  }

  get currentLift(): number {
    return this.lift;
  }

  beginDrag(): void {
    this.mode = 'drag';
    this.dragAngle = clamp(this.angle, TONEARM_ANGLES.grooveEnd, TONEARM_ANGLES.rest);
    this.dropRatio = null;
  }

  drag(angle: number): void {
    if (this.mode !== 'drag') {
      return;
    }
    // While held above the record the stylus may travel from the inner groove
    // all the way to the arm rest, but never past either stop.
    this.dragAngle = clamp(angle, TONEARM_ANGLES.grooveEnd, TONEARM_ANGLES.rest);
  }

  /**
   * Ends a drag. `ratio` is the groove position under the stylus, or null when
   * the arm was not over the record. Without a track the arm returns to rest.
   */
  release(ratio: number | null, hasTrack: boolean): void {
    if (this.mode !== 'drag') {
      return;
    }
    if (ratio === null || !hasTrack) {
      this.mode = 'return';
      return;
    }
    this.mode = 'drop';
    this.dropRatio = clamp01(ratio);
    this.dropTime = 0;
  }

  cueToRest(): void {
    this.mode = 'return';
    this.dropRatio = null;
  }

  update(view: SceneView, dt: number): void {
    let targetAngle = TONEARM_ANGLES.rest;
    let targetLift = 1;
    let stiffness = 9;

    switch (this.mode) {
      case 'rest':
        targetAngle = TONEARM_ANGLES.rest;
        targetLift = 1;
        break;
      case 'drag':
        this.angle = this.dragAngle;
        targetAngle = this.dragAngle;
        targetLift = 1;
        stiffness = 30;
        break;
      case 'return':
        targetAngle = TONEARM_ANGLES.rest;
        targetLift = 1;
        stiffness = 11;
        if (Math.abs(this.angle - targetAngle) < 0.012 && Math.abs(this.lift - 1) < 0.02) {
          this.mode = 'rest';
        }
        break;
      case 'drop':
        this.dropTime += dt;
        targetAngle = grooveAngleForProgress(this.dropRatio ?? view.progress);
        targetLift = 0;
        stiffness = 18;
        if (this.dropTime >= 0.16) {
          this.mode = 'groove';
          this.dropRatio = null;
        }
        break;
      case 'groove':
        if (!view.track) {
          this.mode = 'return';
          break;
        }
        if (!view.isPlaying && (view.progress >= 0.999 || view.time <= 0.02)) {
          this.mode = 'return';
          break;
        }
        targetAngle = grooveAngleForProgress(view.progress);
        targetLift = 0;
        break;
    }

    this.angle =
      this.mode === 'drag' ? this.dragAngle : damp(this.angle, targetAngle, stiffness, dt);
    this.lift = damp(this.lift, targetLift, this.mode === 'drop' ? 16 : 11, dt);
    if (this.lift < 0.001) {
      this.lift = 0;
    } else if (this.lift > 0.999) {
      this.lift = 1;
    }

    this.rig.setAngle(this.angle);
    this.rig.setLift(this.lift);
  }
}
