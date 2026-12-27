import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { applyBoxUVs, createRoundedBox, latheProfile, mergeStatic } from '../scene/geometry';
import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { createContactShadow, createFoot, createLedBezel } from '../scene/parts';
import { TonearmAnimator, createTonearm } from '../scene/tonearm';
import { createVinyl } from '../scene/vinyl';
import type { PlayerCommand } from '../types/player';
import { clamp01, damp, rmsToNeedle, volumeToKnobAngle } from '../utils/math';
import {
  DECK_PLATE_HEIGHT,
  DECK_TOP,
  DISPLAY_POS,
  DISPLAY_TILT,
  KEY_ROW_X,
  KEY_ROW_Z,
  KNOB_POS,
  KNOB_SCALE_SPREAD,
  KNOB_SCALE_TICKS,
  PLINTH_CENTER_Y,
  PLINTH_DEPTH,
  PLINTH_HEIGHT,
  PLINTH_TOP,
  PLINTH_WIDTH,
  PLATTER_RADIUS,
  PROGRESS_CENTER_X,
  PROGRESS_LENGTH,
  PROGRESS_Z,
  PlatterMotor,
  PressRegistry,
  RPM_33_POS,
  RPM_45_POS,
  TONEARM_PIVOT_Y,
  createBaseRefs,
  createCanvasPanel,
  createDisplayConsole,
  createFlatLabelMesh,
  createHitVolume,
  createKeyButton,
  createKnob,
  createKnobScale,
  createLed,
  createProgressBar,
  createTextTexture,
  createTonearmRest,
  freezeStatic,
  makePlayerBuild,
  registerControl,
  setLed,
  setProgressBar,
  type ControlId,
  type PlayerBuild,
  type SceneView,
} from './base';
import { VU_HEIGHT, VU_SCALE, VU_WIDTH, drawVuFace } from './vuFace';

const KEY_DEFS: Array<{ id: PlayerCommand; label: string }> = [
  { id: 'play-pause', label: 'ПУСК' },
  { id: 'prev', label: 'НАЗАД' },
  { id: 'next', label: 'ВПЕРЁД' },
  { id: 'stop', label: 'СТОП' },
  { id: 'mute', label: 'ТИШЕ' },
];

const SERIF_FONT = "Georgia, 'Times New Roman', serif";

const VU_PLANE_WIDTH = 0.44;
const VU_PLANE_HEIGHT = 0.22;

const DECK_WIDTH = PLINTH_WIDTH - 0.04;
const DECK_DEPTH = PLINTH_DEPTH - 0.04;

/** Placement constants used by the build and by the clearance tests. */
export const SOVIET_LAYOUT = {
  deckHalfWidth: DECK_WIDTH / 2,
  deckHalfDepth: DECK_DEPTH / 2,
  deckCenterZ: 0.05,
  knobRadius: 0.102,
  knobSpread: KNOB_SCALE_SPREAD,
  knobTicks: KNOB_SCALE_TICKS,
  trim: {
    frontZ: 0.05 + DECK_DEPTH / 2 + 0.002,
    frontHalfDepth: 0.014 / 2,
    frontHalfWidth: (PLINTH_WIDTH - 0.13) / 2,
    sideX: DECK_WIDTH / 2 - 0.012,
    sideHalfWidth: 0.01 / 2,
    sideZMin: 0.05 - (DECK_DEPTH - 0.09) / 2,
    sideZMax: 0.05 + (DECK_DEPTH - 0.09) / 2,
  },
  keyBedZ: KEY_ROW_Z,
  keyBedHalfWidth: 0.172 / 2,
  keyBedHalfDepth: 0.132 / 2,
  rpmSeatRadius: 0.066,
} as const;

const KNOB_RADIUS = SOVIET_LAYOUT.knobRadius;

export function buildSovietPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-soviet';
  root.visible = false;

  const lighting = createLighting('soviet');
  root.add(lighting.group);

  const contactShadow = createContactShadow(2.92, 2.74, 0.64);
  contactShadow.position.set(0, 0.0015, 0.05);
  root.add(contactShadow);

  // Player-owned accent materials: warm dark trim and a lacquered red arm ring.
  const darkTrim = materials.blackPlastic.clone();
  darkTrim.color.setHex(0x181410);
  darkTrim.roughness = 0.84;
  darkTrim.name = 'soviet-trim';
  const tonearmAccent = new MeshStandardMaterial({
    name: 'soviet-red',
    color: 0xa5321d,
    roughness: 0.4,
    metalness: 0.35,
    emissive: 0x2b0a05,
    emissiveIntensity: 0.4,
  });

  // Static hardware is collapsed to one mesh per material before the first frame.
  const staticGroup = new Group();
  staticGroup.name = 'soviet-static';

  // --- Veneered oak case with rounded bevels ----------------------------------
  const bodyGeometry = createRoundedBox(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH, 0.028, 4);
  applyBoxUVs(bodyGeometry, 1.1, 0.55);
  const body = new Mesh(bodyGeometry, materials.oak);
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  staticGroup.add(body);

  // Dark shadow gap below the deck plate.
  const gapGeometry = createRoundedBox(PLINTH_WIDTH - 0.024, 0.006, PLINTH_DEPTH - 0.02, 0.005, 2);
  applyBoxUVs(gapGeometry, 0.3);
  const gap = new Mesh(gapGeometry, darkTrim);
  gap.position.set(0, PLINTH_TOP + 0.001, 0.05);
  gap.receiveShadow = true;
  staticGroup.add(gap);

  // --- Grey hammertone steel top deck -----------------------------------------
  const deckGeometry = createRoundedBox(DECK_WIDTH, DECK_PLATE_HEIGHT, DECK_DEPTH, 0.006, 3);
  applyBoxUVs(deckGeometry, 0.5);
  const deckPlate = new Mesh(deckGeometry, materials.hammertone);
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  staticGroup.add(deckPlate);

  // Brushed aluminium trim: a slim lip wrapped over the front edge of the deck
  // plus narrow side bindings. Sitting on the edge face keeps the lip clear of
  // the key beds, speed seats and the volume knob scale.
  const trimGeometry = createRoundedBox(
    SOVIET_LAYOUT.trim.frontHalfWidth * 2,
    0.006,
    SOVIET_LAYOUT.trim.frontHalfDepth * 2,
    0.003,
    2,
  );
  applyBoxUVs(trimGeometry, 0.4);
  const deckTrim = new Mesh(trimGeometry, materials.brushedAluminum);
  deckTrim.position.set(0, DECK_TOP - 0.003, SOVIET_LAYOUT.trim.frontZ);
  deckTrim.castShadow = true;
  deckTrim.receiveShadow = true;
  staticGroup.add(deckTrim);
  for (const side of [-1, 1]) {
    const sideTrimGeometry = createRoundedBox(
      SOVIET_LAYOUT.trim.sideHalfWidth * 2,
      0.004,
      DECK_DEPTH - 0.09,
      0.002,
      2,
    );
    applyBoxUVs(sideTrimGeometry, 0.4);
    const sideTrim = new Mesh(sideTrimGeometry, materials.brushedAluminum);
    sideTrim.position.set(side * SOVIET_LAYOUT.trim.sideX, DECK_TOP + 0.001, 0.05);
    sideTrim.receiveShadow = true;
    staticGroup.add(sideTrim);
  }

  // --- Rubber feet with turned aluminium caps ----------------------------------
  for (const x of [-0.82, 0.82]) {
    for (const z of [-0.62, 0.72]) {
      staticGroup.add(
        createFoot({
          x,
          z,
          radius: 0.085,
          height: 0.034,
          rubber: materials.rubber,
          cap: materials.brushedAluminum,
        }),
      );
    }
  }

  // --- Embossed «ВЕРСТА» badge plate on the front face ---------------------------
  const badgeBackingGeometry = createRoundedBox(0.64, 0.092, 0.01, 0.004, 2);
  applyBoxUVs(badgeBackingGeometry, 0.3);
  const badgeBacking = new Mesh(badgeBackingGeometry, materials.darkAluminum);
  badgeBacking.position.set(0, 0.108, 0.951);
  badgeBacking.castShadow = true;
  badgeBacking.receiveShadow = true;
  staticGroup.add(badgeBacking);
  const badgeTexture = createTextTexture('ВЕРСТА', {
    width: 1024,
    height: 128,
    color: '#f2e6c8',
    font: SERIF_FONT,
    fontPx: 84,
    weight: 700,
    maxWidth: 880,
  });
  const badge = createFlatLabelMesh(badgeTexture, 0.56, 0.07);
  badge.rotation.x = 0;
  badge.position.set(0, 0.108, 0.9568);
  staticGroup.add(badge);
  for (const y of [0.0685, 0.1475]) {
    const rule = new Mesh(new BoxGeometry(0.56, 0.0024, 0.003), materials.brass);
    rule.position.set(0, y, 0.9565);
    rule.receiveShadow = true;
    staticGroup.add(rule);
  }

  // --- Analog VU meter: moulded console, aluminium bezel, cover glass ------------
  const vu = createCanvasPanel(
    VU_WIDTH * VU_SCALE,
    VU_HEIGHT * VU_SCALE,
    VU_PLANE_WIDTH,
    VU_PLANE_HEIGHT,
    [1.05, 0.98, 0.86],
  );
  drawVuFace(vu.ctx, rmsToNeedle(0));
  vu.texture.needsUpdate = true;
  const display = createDisplayConsole({
    screen: vu.mesh,
    screenWidth: VU_PLANE_WIDTH,
    screenHeight: VU_PLANE_HEIGHT,
    housingMaterial: materials.greyPlastic,
    frameMaterial: materials.brushedAluminum,
    screwMaterial: materials.brass,
    glassMaterial: materials.screenGlass,
    width: 0.52,
    depth: 0.31,
    height: 0.06,
  });
  display.position.set(DISPLAY_POS.x + 0.012, DISPLAY_POS.y, DISPLAY_POS.z + 0.01);
  display.rotation.x = DISPLAY_TILT;
  staticGroup.add(display);

  // --- Key beds, speed-button seats, faceted knob scale ---------------------------
  for (const def of KEY_DEFS) {
    const bedGeometry = createRoundedBox(0.172, 0.008, 0.132, 0.006, 2);
    applyBoxUVs(bedGeometry, 0.3);
    const bed = new Mesh(bedGeometry, materials.darkAluminum);
    bed.position.set(KEY_ROW_X[def.id], DECK_TOP + 0.004, KEY_ROW_Z);
    bed.castShadow = true;
    bed.receiveShadow = true;
    staticGroup.add(bed);
  }

  for (const position of [RPM_33_POS, RPM_45_POS]) {
    const seat = new Mesh(
      latheProfile(
        [
          [0, 0],
          [0.062, 0],
          [0.066, 0.002],
          [0.064, 0.005],
          [0.057, 0.006],
          [0, 0.006],
        ],
        40,
      ),
      materials.darkAluminum,
    );
    seat.position.set(position.x, DECK_TOP, position.z);
    seat.receiveShadow = true;
    staticGroup.add(seat);
  }

  staticGroup.add(
    createKnobScale({
      x: KNOB_POS.x,
      z: KNOB_POS.z,
      radius: KNOB_RADIUS,
      ringMaterial: materials.brushedAluminum,
      tickMaterial: darkTrim,
      ticks: SOVIET_LAYOUT.knobTicks,
      spread: SOVIET_LAYOUT.knobSpread,
    }),
  );

  // --- Tonearm rest ---------------------------------------------------------------
  staticGroup.add(
    createTonearmRest({
      material: materials.greyPlastic,
      padMaterial: materials.rubber,
      accentMaterial: materials.brass,
    }),
  );

  // --- Warm pilot lamp in an aluminium bezel (the lens is animated) ----------------
  const lamp = createLed(0xffab52, 0.024, 0.034);
  lamp.mesh.position.set(0.865, DECK_TOP + 0.017, -0.775);
  const lampBezel = createLedBezel(materials.brushedAluminum, 0.024, 0.012);
  lampBezel.position.set(0.865, DECK_TOP, -0.775);
  staticGroup.add(lampBezel);

  mergeStatic(staticGroup);
  freezeStatic(staticGroup);
  root.add(staticGroup);

  // --- Record & platter -------------------------------------------------------------
  const vinyl = createVinyl({
    materials,
    platterRadius: PLATTER_RADIUS,
    platterMaterial: materials.darkAluminum,
    labelColor: '#8f3a22',
    labelInk: '#f6e9cf',
    brand: 'Верста',
  });
  root.add(vinyl.root);

  // --- Straight tonearm with grey base and lacquered red accents ----------------------
  const armRig = createTonearm({
    style: 'straight',
    tubeMaterial: materials.brushedAluminum.clone(),
    metalMaterial: materials.chrome.clone(),
    headshellMaterial: materials.blackPlastic.clone(),
    cartridgeMaterial: materials.greyPlastic.clone(),
    accentMaterial: tonearmAccent,
    needleMaterial: materials.chrome.clone(),
    baseMaterial: materials.greyPlastic.clone(),
    baseY: DECK_TOP,
    pivotY: TONEARM_PIVOT_Y,
  });
  root.add(armRig.group);
  const tonearm = new TonearmAnimator(armRig);

  // --- Progress bar -------------------------------------------------------------------
  const progressBar = createProgressBar({
    z: PROGRESS_Z,
    depth: 0.048,
    height: 0.017,
    slotMaterial: materials.darkAluminum,
    fillColor: 0xffb45a,
  });
  root.add(progressBar.group);
  const progressHit = createHitVolume(new BoxGeometry(PROGRESS_LENGTH + 0.1, 0.13, 0.13));
  progressHit.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.05, PROGRESS_Z);
  root.add(progressHit);

  // --- Keys, speed buttons, faceted knob -----------------------------------------------
  const pressRegistry = new PressRegistry();
  const refs = createBaseRefs(vinyl, progressBar);
  for (const mesh of armRig.interactive) {
    registerControl(refs, 'tonearm', mesh);
  }
  refs.anchors.vu = vu.texture;
  refs.anchors.vuCtx = vu.ctx;
  refs.bloom.push(lamp.mesh);
  registerControl(refs, 'progress', progressHit);

  for (const def of KEY_DEFS) {
    const button = createKeyButton({
      x: KEY_ROW_X[def.id],
      z: KEY_ROW_Z,
      width: 0.145,
      depth: 0.105,
      height: 0.036,
      label: def.label,
      baseMaterial: materials.ivoryPlastic,
      capColor: '#e4dcc8',
      textColor: '#2a231a',
      fontPx: 34,
    });
    root.add(button.group);
    registerControl(refs, def.id, button.hit);
    pressRegistry.register(button.group, def.id, 0.015);
  }

  for (const [position, label] of [
    [RPM_33_POS, '33'],
    [RPM_45_POS, '45'],
  ] as const) {
    const button = createKeyButton({
      x: position.x,
      z: position.z,
      width: 0.09,
      depth: 0.09,
      height: 0.028,
      label,
      round: true,
      radius: 0.046,
      baseMaterial: materials.greyPlastic,
      ringMaterial: materials.brushedAluminum,
      capColor: '#d8cfb9',
      textColor: '#2a231a',
      fontPx: 50,
      accentBorder: '#756a55',
    });
    root.add(button.group);
    registerControl(refs, 'rpm', button.hit);
    pressRegistry.register(button.group, 'rpm', 0.01);
  }

  const knob = createKnob({
    x: KNOB_POS.x,
    z: KNOB_POS.z,
    radius: KNOB_RADIUS,
    height: 0.072,
    material: materials.greyPlastic,
    indicatorColor: 0xffb45a,
    flatShading: true,
    segments: 10,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- LEDs -------------------------------------------------------------------------------
  root.add(lamp.mesh);
  setLed(lamp.material, true, 3.4);

  // --- Animation --------------------------------------------------------------------------
  const motor = new PlatterMotor(8, 5);
  let smoothedLevel = 0;
  let lastNeedleAngle = Number.NaN;
  let lastLabelKey = '';

  const update = (view: SceneView, dt: number): void => {
    pressRegistry.update(dt);

    const spin = motor.update(view, dt);
    vinyl.spinGroup.rotation.y = -spin;

    knob.group.rotation.y = -volumeToKnobAngle(view.volume);
    setProgressBar(refs, view.progress);
    tonearm.update(view, dt);

    // VU needle: the movement is slow and physical, so the display level is
    // smoothed before being mapped to dB.
    const targetLevel = view.muted ? 0 : clamp01(view.level);
    smoothedLevel = damp(smoothedLevel, targetLevel, view.isPlaying ? 11 : 6, dt);
    if (!view.isPlaying && smoothedLevel < 0.0008) {
      smoothedLevel = 0;
    }
    const needleAngle = rmsToNeedle(smoothedLevel);
    if (Number.isNaN(lastNeedleAngle) || Math.abs(needleAngle - lastNeedleAngle) > 0.0025) {
      lastNeedleAngle = needleAngle;
      drawVuFace(vu.ctx, needleAngle);
      vu.texture.needsUpdate = true;
    }

    const track = view.track;
    const labelKey = track
      ? `${track.id}|${track.title}|${track.artist}|${track.coverUrl ?? ''}`
      : 'none';
    if (labelKey !== lastLabelKey) {
      lastLabelKey = labelKey;
      vinyl.redrawLabel(track);
    }
  };

  return makePlayerBuild({
    id: 'soviet',
    root,
    refs,
    camera: { position: [0.3, 2.06, 2.78], target: [-0.04, 0.3, 0.08], fov: 30 },
    hoverColor: 0xffb45a,
    tonearm,
    materials,
    update,
    press: (controlId: ControlId) => {
      pressRegistry.press(controlId);
    },
  });
}
