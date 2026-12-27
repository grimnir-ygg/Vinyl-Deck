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
import { applyBoxUVs, createRoundedBox, latheProfile, mergeStatic } from './geometry';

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

/** Stylus tip in `pitchGroup` local space: end of the arm, one lift above the record. */
export function stylusTipLocalPosition(): [number, number, number] {
  return [TONEARM_LENGTH, -TONEARM_HEIGHT_ABOVE_RECORD, 0];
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

/** Lift angle (radians) applied to `pitchGroup` when the arm is parked. */
export const MAX_LIFT = 0.11;

function shadowed<T extends Mesh>(mesh: T, cast = true, receive = true): T {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

export function createTonearm(options: TonearmRigOptions): TonearmRig {
  const group = new Group();
  group.name = 'tonearm';
  const baseParts = new Group();
  baseParts.name = 'tonearm-base';

  // --- Bearing base flange with hex bolts ------------------------------------
  const baseTop = 0.024;
  const flangeExtra = 0.004;
  const base = new Mesh(
    latheProfile(
      [
        [0, 0],
        [0.128, 0],
        [0.146, 0.006],
        [0.146, 0.014],
        [0.132, baseTop],
        [0.086, baseTop],
        [0.086, baseTop + flangeExtra],
        [0, baseTop + flangeExtra],
      ],
      48,
    ),
    options.baseMaterial,
  );
  base.position.set(TONEARM_PIVOT_X, options.baseY, TONEARM_PIVOT_Z);
  shadowed(base);
  baseParts.add(base);

  for (const angle of [0.55, 2.65, 4.75]) {
    const bolt = new Mesh(new CylinderGeometry(0.011, 0.011, 0.007, 6), options.metalMaterial);
    bolt.position.set(
      TONEARM_PIVOT_X + Math.cos(angle) * 0.112,
      options.baseY + baseTop + 0.0035,
      TONEARM_PIVOT_Z + Math.sin(angle) * 0.112,
    );
    bolt.rotation.y = angle;
    shadowed(bolt);
    baseParts.add(bolt);
  }

  // --- Bearing collar and pillar ---------------------------------------------
  const collar = new Mesh(
    latheProfile(
      [
        [0, 0],
        [0.082, 0],
        [0.082, 0.008],
        [0.068, 0.016],
        [0.058, 0.016],
        [0.058, 0.034],
        [0.07, 0.042],
        [0.07, 0.052],
        [0.058, 0.058],
        [0.04, 0.058],
        [0.04, 0.062],
        [0, 0.062],
      ],
      40,
    ),
    options.metalMaterial,
  );
  collar.position.set(TONEARM_PIVOT_X, options.baseY + baseTop + flangeExtra, TONEARM_PIVOT_Z);
  shadowed(collar);
  baseParts.add(collar);

  const pillarBottom = options.baseY + baseTop + flangeExtra + 0.062;
  const pillarHeight = Math.max(0.02, options.pivotY - pillarBottom);
  const pillar = new Mesh(
    new CylinderGeometry(0.03, 0.036, pillarHeight, 28),
    options.metalMaterial,
  );
  pillar.position.set(TONEARM_PIVOT_X, pillarBottom + pillarHeight / 2, TONEARM_PIVOT_Z);
  shadowed(pillar);
  baseParts.add(pillar);

  const pillarBand = new Mesh(new CylinderGeometry(0.041, 0.041, 0.012, 32), options.metalMaterial);
  pillarBand.position.set(
    TONEARM_PIVOT_X,
    pillarBottom + Math.min(0.02, pillarHeight * 0.3),
    TONEARM_PIVOT_Z,
  );
  shadowed(pillarBand);
  baseParts.add(pillarBand);

  mergeStatic(baseParts);
  group.add(baseParts);

  // --- Yaw / pitch gimbal ------------------------------------------------------
  const yawGroup = new Group();
  yawGroup.position.set(TONEARM_PIVOT_X, options.pivotY, TONEARM_PIVOT_Z);
  group.add(yawGroup);

  const gimbal = new Mesh(new CylinderGeometry(0.036, 0.036, 0.104, 28), options.metalMaterial);
  gimbal.rotation.x = Math.PI / 2;
  shadowed(gimbal);
  yawGroup.add(gimbal);

  const gimbalCap = new Mesh(
    latheProfile(
      [
        [0, 0],
        [0.03, 0],
        [0.032, 0.006],
        [0.022, 0.014],
        [0, 0.014],
      ],
      24,
    ),
    options.metalMaterial,
  );
  gimbalCap.position.set(0, 0.03, 0);
  shadowed(gimbalCap);
  yawGroup.add(gimbalCap);

  const pitchGroup = new Group();
  yawGroup.add(pitchGroup);

  const alongX = Math.PI / 2;

  // --- Counterweight shaft, weight, scale ring, accent ring and lock screw ----
  const shaft = new Mesh(new CylinderGeometry(0.024, 0.024, 0.3, 24), options.metalMaterial);
  shaft.rotation.z = alongX;
  shaft.position.set(-0.23, 0, 0);
  shadowed(shaft);
  pitchGroup.add(shaft);

  const counterweight = new Mesh(
    latheProfile(
      [
        [0, -0.078],
        [0.048, -0.078],
        [0.064, -0.07],
        [0.074, -0.05],
        [0.074, 0.03],
        [0.068, 0.05],
        [0.068, 0.06],
        [0.05, 0.068],
        [0.03, 0.068],
        [0.03, 0.078],
        [0, 0.078],
      ],
      40,
    ),
    options.metalMaterial,
  );
  counterweight.rotation.z = alongX;
  counterweight.position.set(-0.255, 0, 0);
  shadowed(counterweight);
  pitchGroup.add(counterweight);

  const scaleRing = new Mesh(
    new CylinderGeometry(0.0762, 0.0762, 0.007, 40, 1, true),
    options.baseMaterial,
  );
  scaleRing.rotation.z = alongX;
  scaleRing.position.set(-0.2, 0, 0);
  pitchGroup.add(scaleRing);

  const accentRing = new Mesh(
    latheProfile(
      [
        [0.073, -0.008],
        [0.077, -0.006],
        [0.077, 0.006],
        [0.073, 0.008],
      ],
      40,
    ),
    options.accentMaterial,
  );
  accentRing.rotation.z = alongX;
  accentRing.position.set(-0.165, 0, 0);
  shadowed(accentRing);
  pitchGroup.add(accentRing);

  const lockScrew = new Mesh(new CylinderGeometry(0.012, 0.012, 0.012, 6), options.baseMaterial);
  lockScrew.position.set(-0.225, 0.079, 0);
  shadowed(lockScrew);
  pitchGroup.add(lockScrew);

  // --- Arm tube ----------------------------------------------------------------
  const tubeEndX = 0.665;
  if (options.style === 's') {
    const curve = new CatmullRomCurve3([
      new Vector3(-0.09, 0, 0),
      new Vector3(0.03, 0, 0.036),
      new Vector3(0.2, 0, 0.05),
      new Vector3(0.38, 0, 0.024),
      new Vector3(0.52, 0, -0.02),
      new Vector3(0.62, 0, -0.014),
      new Vector3(tubeEndX, 0, -0.002),
    ]);
    const tube = new Mesh(new TubeGeometry(curve, 128, 0.0165, 16, false), options.tubeMaterial);
    shadowed(tube);
    pitchGroup.add(tube);

    const tubeCollar = new Mesh(
      new CylinderGeometry(0.021, 0.021, 0.018, 24),
      options.accentMaterial,
    );
    tubeCollar.rotation.z = alongX;
    tubeCollar.position.set(-0.085, 0, 0);
    shadowed(tubeCollar);
    pitchGroup.add(tubeCollar);
  } else {
    const tubeStart = -0.09;
    const tubeLength = tubeEndX - tubeStart;
    const tube = new Mesh(
      new CylinderGeometry(0.0185, 0.0185, tubeLength, 28),
      options.tubeMaterial,
    );
    tube.rotation.z = alongX;
    tube.position.set(tubeStart + tubeLength / 2, 0, 0);
    shadowed(tube);
    pitchGroup.add(tube);

    const tubeBand = new Mesh(
      new CylinderGeometry(0.023, 0.023, 0.022, 28),
      options.accentMaterial,
    );
    tubeBand.rotation.z = alongX;
    tubeBand.position.set(0.6, 0, 0);
    shadowed(tubeBand);
    pitchGroup.add(tubeBand);
  }

  const connector = new Mesh(
    latheProfile(
      [
        [0.022, -0.016],
        [0.031, -0.012],
        [0.034, 0],
        [0.034, 0.01],
        [0.028, 0.016],
        [0.022, 0.016],
      ],
      28,
    ),
    options.metalMaterial,
  );
  connector.rotation.z = -alongX;
  connector.position.set(0.664, 0, 0);
  shadowed(connector);
  pitchGroup.add(connector);

  // --- Headshell ---------------------------------------------------------------
  const headshellGeometry = createRoundedBox(0.16, 0.026, 0.074, 0.007, 3);
  applyBoxUVs(headshellGeometry, 0.25);
  const headshell = new Mesh(headshellGeometry, options.headshellMaterial);
  headshell.position.set(0.72, -0.002, 0);
  shadowed(headshell);
  pitchGroup.add(headshell);

  const headshellInlay = new Mesh(
    createRoundedBox(0.09, 0.004, 0.05, 0.0015, 2),
    options.headshellMaterial,
  );
  headshellInlay.position.set(0.7, 0.012, 0);
  pitchGroup.add(headshellInlay);

  const colorStripe = new Mesh(new BoxGeometry(0.03, 0.0025, 0.052), options.accentMaterial);
  colorStripe.position.set(0.69, 0.0148, 0);
  pitchGroup.add(colorStripe);

  // Finger lift: a bent bracket beside the headshell.
  const liftRiser = new Mesh(
    createRoundedBox(0.014, 0.034, 0.012, 0.003, 2),
    options.headshellMaterial,
  );
  liftRiser.position.set(0.765, 0.004, 0.039);
  liftRiser.rotation.x = 0.28;
  shadowed(liftRiser);
  pitchGroup.add(liftRiser);

  const lift = new Mesh(createRoundedBox(0.058, 0.007, 0.013, 0.003, 3), options.accentMaterial);
  lift.position.set(0.795, 0.022, 0.049);
  lift.rotation.y = -0.32;
  shadowed(lift);
  pitchGroup.add(lift);

  // Two cartridge mounting screws on the headshell top.
  for (const z of [-0.027, 0.027]) {
    const bolt = new Mesh(new CylinderGeometry(0.0068, 0.0068, 0.005, 6), options.metalMaterial);
    bolt.position.set(0.782, 0.015, z);
    shadowed(bolt, true, false);
    pitchGroup.add(bolt);
  }

  // --- Cartridge and stylus ------------------------------------------------------
  const cartridgeGeometry = createRoundedBox(0.062, 0.052, 0.044, 0.006, 3);
  applyBoxUVs(cartridgeGeometry, 0.2);
  const cartridge = new Mesh(cartridgeGeometry, options.cartridgeMaterial);
  cartridge.position.set(0.772, -0.043, 0);
  shadowed(cartridge);
  pitchGroup.add(cartridge);

  const cartridgeFrontMark = new Mesh(new BoxGeometry(0.0025, 0.008, 0.03), options.accentMaterial);
  cartridgeFrontMark.position.set(0.8045, -0.032, 0);
  pitchGroup.add(cartridgeFrontMark);

  const needleHeight = 0.039;
  const [tipX, tipY, tipZ] = stylusTipLocalPosition();
  const stylus = new Mesh(
    new CylinderGeometry(0.0068, 0.0018, needleHeight, 14),
    options.needleMaterial,
  );
  stylus.position.set(tipX, tipY + needleHeight / 2, tipZ);
  pitchGroup.add(stylus);

  const stylusCarrier = new Mesh(
    new CylinderGeometry(0.0085, 0.0095, 0.008, 16),
    options.cartridgeMaterial,
  );
  stylusCarrier.position.set(0.794, -0.073, 0);
  stylusCarrier.rotation.z = 0.32;
  shadowed(stylusCarrier, true, false);
  pitchGroup.add(stylusCarrier);

  // Generous invisible grab volume covering tube, counterweight and headshell.
  const hit = new Mesh(
    new BoxGeometry(0.95, 0.17, 0.19),
    new MeshBasicMaterial({ visible: false }),
  );
  hit.position.set(0.34, -0.01, 0);
  hit.userData.vinylHit = true;
  pitchGroup.add(hit);

  // The arm moves as one rigid body, so its opaque pieces can share draw
  // calls: the invisible hit volume is skipped by mergeStatic.
  mergeStatic(pitchGroup);

  let angle = TONEARM_ANGLES.rest;
  let liftAmount = 1;

  return {
    group,
    interactive: [hit],
    setAngle(next) {
      angle = next;
      yawGroup.rotation.y = next;
    },
    setLift(next) {
      liftAmount = clamp01(next);
      pitchGroup.rotation.z = lerp(0, MAX_LIFT, liftAmount);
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
