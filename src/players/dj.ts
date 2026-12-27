import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
} from 'three';

import { applyBoxUVs, createRoundedBox, latheProfile, mergeStatic } from '../scene/geometry';
import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { createContactShadow, createFoot, createLedBezel, createScrew } from '../scene/parts';
import { TonearmAnimator, createTonearm } from '../scene/tonearm';
import { createVinyl } from '../scene/vinyl';
import type { PlayerCommand } from '../types/player';
import { damp, positiveModulo, volumeToKnobAngle } from '../utils/math';
import {
  DECK_PLATE_HEIGHT,
  DECK_TOP,
  DISPLAY_POS,
  DISPLAY_TILT,
  KEY_ROW_X,
  KEY_ROW_Z,
  KNOB_POS,
  KNOB_SCALE_SPREAD_COMPACT,
  KNOB_SCALE_TICKS,
  PLINTH_CENTER_Y,
  PLINTH_DEPTH,
  PLINTH_HEIGHT,
  PLINTH_TOP,
  PLINTH_WIDTH,
  PLATTER_RADIUS,
  PLATTER_TOP,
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
  drawLcdScreen,
  freezeStatic,
  makePlayerBuild,
  registerControl,
  setLed,
  setProgressBar,
  type ControlId,
  type LedHandle,
  type PlayerBuild,
  type SceneView,
} from './base';

const LCD_PALETTE = {
  background: '#a9cedd',
  backgroundEdge: '#6e9db4',
  ink: '#06131b',
  softInk: '#173543',
  accent: '#7c1712',
  line: 'rgba(8, 30, 42, 0.08)',
};

const KEY_DEFS: Array<{ id: PlayerCommand; label: string }> = [
  { id: 'play-pause', label: 'PLAY' },
  { id: 'prev', label: 'PREV' },
  { id: 'next', label: 'NEXT' },
  { id: 'stop', label: 'STOP' },
  { id: 'mute', label: 'MUTE' },
];

const STROBE_COUNT = 24;
const STROBE_RADIUS = 0.675;
const LEVER_X = 0.62;

const DECK_WIDTH = PLINTH_WIDTH - 0.035;
const DECK_DEPTH = PLINTH_DEPTH - 0.02;

/** Placement constants used by the build and by the clearance tests. */
export const DJ_LAYOUT = {
  deckHalfWidth: DECK_WIDTH / 2,
  deckHalfDepth: DECK_DEPTH / 2,
  deckCenterZ: 0.05,
  knobRadius: 0.095,
  knobSpread: KNOB_SCALE_SPREAD_COMPACT,
  knobTicks: KNOB_SCALE_TICKS,
  // The gate is narrow enough to clear the 45 RPM seat on its left; the
  // invisible lever hit volume stays clear of both the button and the knob.
  gate: { x: LEVER_X, z: 0.858, halfWidth: 0.068 / 2, halfDepth: 0.105 / 2 },
  leverHit: { x: LEVER_X, z: 0.865, halfWidth: 0.08 / 2, halfDepth: 0.17 / 2, height: 0.22 },
  keyBedZ: KEY_ROW_Z + 0.008,
  keyBedHalfWidth: 0.16 / 2,
  keyBedHalfDepth: 0.105 / 2,
  rpmSeatRadius: 0.064,
} as const;

const KNOB_RADIUS = DJ_LAYOUT.knobRadius;

export function buildDjPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-dj';
  root.visible = false;

  const lighting = createLighting('dj');
  root.add(lighting.group);

  const contactShadow = createContactShadow(2.9, 2.74, 0.66);
  contactShadow.position.set(0, 0.0015, 0.05);
  root.add(contactShadow);

  // Player-owned accent materials: roughened black trim and anodized red.
  const darkTrim = materials.blackPlastic.clone();
  darkTrim.color.setHex(0x101216);
  darkTrim.roughness = 0.8;
  darkTrim.name = 'dj-trim';
  const redAccent = new MeshStandardMaterial({
    name: 'dj-red',
    color: 0xb3261f,
    emissive: 0x4a0b08,
    emissiveIntensity: 0.45,
    roughness: 0.36,
    metalness: 0.4,
  });

  const staticGroup = new Group();
  staticGroup.name = 'dj-static';

  // --- Matte black case with rounded bevels ----------------------------------
  const bodyGeometry = createRoundedBox(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH, 0.03, 4);
  applyBoxUVs(bodyGeometry, 0.55);
  const body = new Mesh(bodyGeometry, materials.blackMetal);
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  staticGroup.add(body);

  const gapGeometry = createRoundedBox(DECK_WIDTH + 0.011, 0.006, DECK_DEPTH + 0.011, 0.005, 2);
  applyBoxUVs(gapGeometry, 0.3);
  const gap = new Mesh(gapGeometry, darkTrim);
  gap.position.set(0, PLINTH_TOP + 0.001, 0.05);
  gap.receiveShadow = true;
  staticGroup.add(gap);

  const deckGeometry = createRoundedBox(DECK_WIDTH, DECK_PLATE_HEIGHT, DECK_DEPTH, 0.006, 3);
  applyBoxUVs(deckGeometry, 0.5);
  const deckPlate = new Mesh(deckGeometry, materials.charcoalMetal);
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  staticGroup.add(deckPlate);

  // --- Corner hex bolts --------------------------------------------------------
  for (const x of [-0.925, 0.925]) {
    for (const z of [-0.8, 0.89]) {
      staticGroup.add(
        createScrew({
          x,
          y: DECK_TOP,
          z,
          radius: 0.015,
          height: 0.006,
          material: materials.chrome,
          style: 'hex',
          rotationY: (x + z) * 1.7,
        }),
      );
    }
  }

  // --- Side cooling vents ------------------------------------------------------
  for (const side of [-1, 1]) {
    for (let index = 0; index < 7; index += 1) {
      const vent = new Mesh(new BoxGeometry(0.01, 0.016, 0.11), darkTrim);
      vent.position.set(side * (PLINTH_WIDTH / 2 + 0.0008), PLINTH_CENTER_Y, -0.42 + index * 0.15);
      staticGroup.add(vent);
    }
  }

  // --- Rubber feet with dark aluminium caps -------------------------------------
  for (const x of [-0.84, 0.84]) {
    for (const z of [-0.64, 0.74]) {
      staticGroup.add(
        createFoot({
          x,
          z,
          radius: 0.095,
          height: 0.034,
          rubber: materials.rubber,
          cap: materials.darkAluminum,
        }),
      );
    }
  }

  // --- Anodized badge plate with a red race stripe --------------------------------
  const badgeBackingGeometry = createRoundedBox(0.64, 0.09, 0.01, 0.004, 2);
  applyBoxUVs(badgeBackingGeometry, 0.3);
  const badgeBacking = new Mesh(badgeBackingGeometry, materials.blackMetal);
  badgeBacking.position.set(0, 0.108, 0.951);
  badgeBacking.castShadow = true;
  badgeBacking.receiveShadow = true;
  staticGroup.add(badgeBacking);
  const badgeTexture = createTextTexture('VINYL DECK · DJ', {
    width: 1024,
    height: 128,
    color: '#e8eff8',
    fontPx: 66,
    weight: 800,
    maxWidth: 900,
  });
  const badge = createFlatLabelMesh(badgeTexture, 0.56, 0.07);
  badge.rotation.x = 0;
  badge.position.set(0, 0.108, 0.9568);
  staticGroup.add(badge);
  const badgeStripe = new Mesh(new BoxGeometry(0.56, 0.004, 0.003), redAccent);
  badgeStripe.position.set(0, 0.0685, 0.9565);
  staticGroup.add(badgeStripe);
  const badgeRule = new Mesh(new BoxGeometry(0.56, 0.0016, 0.003), materials.chrome);
  badgeRule.position.set(0, 0.1475, 0.9565);
  staticGroup.add(badgeRule);

  // --- Ice-blue LCD console under cover glass -------------------------------------
  const lcd = createCanvasPanel(1024, 256, 0.43, 0.1075, [0.98, 1.08, 1.2]);
  const display = createDisplayConsole({
    screen: lcd.mesh,
    screenWidth: 0.43,
    screenHeight: 0.1075,
    housingMaterial: materials.blackMetal,
    frameMaterial: materials.charcoalMetal,
    screwMaterial: materials.chrome,
    glassMaterial: materials.screenGlass,
    width: 0.5,
    depth: 0.25,
    height: 0.054,
  });
  display.position.set(DISPLAY_POS.x, DISPLAY_POS.y, DISPLAY_POS.z);
  display.rotation.x = DISPLAY_TILT;
  staticGroup.add(display);

  // --- Key beds, speed-button seats, knob scale -----------------------------------
  for (const def of KEY_DEFS) {
    const bedGeometry = createRoundedBox(
      DJ_LAYOUT.keyBedHalfWidth * 2,
      0.008,
      DJ_LAYOUT.keyBedHalfDepth * 2,
      0.006,
      2,
    );
    applyBoxUVs(bedGeometry, 0.3);
    const bed = new Mesh(bedGeometry, darkTrim);
    bed.position.set(KEY_ROW_X[def.id], DECK_TOP + 0.004, DJ_LAYOUT.keyBedZ);
    bed.castShadow = true;
    bed.receiveShadow = true;
    staticGroup.add(bed);
  }

  for (const position of [RPM_33_POS, RPM_45_POS]) {
    const seat = new Mesh(
      latheProfile(
        [
          [0, 0],
          [0.06, 0],
          [0.064, 0.002],
          [0.062, 0.005],
          [0.055, 0.006],
          [0, 0.006],
        ],
        40,
      ),
      darkTrim,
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
      ringMaterial: materials.darkAluminum,
      tickMaterial: materials.chrome,
      ticks: DJ_LAYOUT.knobTicks,
      spread: DJ_LAYOUT.knobSpread,
    }),
  );

  // --- START/STOP lever gate: metal plate, guide rails and travel slot ------------
  const gateGeometry = createRoundedBox(
    DJ_LAYOUT.gate.halfWidth * 2,
    0.012,
    DJ_LAYOUT.gate.halfDepth * 2,
    0.006,
    3,
  );
  applyBoxUVs(gateGeometry, 0.3);
  const gate = new Mesh(gateGeometry, materials.darkAluminum);
  gate.position.set(DJ_LAYOUT.gate.x, DECK_TOP + 0.004, DJ_LAYOUT.gate.z);
  gate.castShadow = true;
  gate.receiveShadow = true;
  staticGroup.add(gate);
  for (const side of [-1, 1]) {
    const rail = new Mesh(new BoxGeometry(0.008, 0.008, 0.088), materials.chrome);
    rail.position.set(DJ_LAYOUT.gate.x + side * 0.028, DECK_TOP + 0.013, DJ_LAYOUT.gate.z);
    rail.castShadow = true;
    staticGroup.add(rail);
  }
  const slot = new Mesh(new BoxGeometry(0.03, 0.002, 0.088), darkTrim);
  slot.position.set(DJ_LAYOUT.gate.x, DECK_TOP + 0.011, DJ_LAYOUT.gate.z);
  staticGroup.add(slot);

  // --- Tonearm rest ----------------------------------------------------------------
  staticGroup.add(
    createTonearmRest({
      material: materials.blackMetal,
      padMaterial: materials.rubber,
      accentMaterial: redAccent,
    }),
  );

  // --- LED bezels (lenses themselves are animated) ---------------------------------
  const createStatusLed = (
    color: number,
    radius: number,
    height: number,
    x: number,
    z: number,
    bezelHeight = 0.006,
  ): LedHandle => {
    const led = createLed(color, radius, height);
    led.mesh.position.set(x, DECK_TOP + height / 2, z);
    const bezel = createLedBezel(materials.chrome, radius, bezelHeight);
    bezel.position.set(x, DECK_TOP, z);
    staticGroup.add(bezel);
    return led;
  };
  const startLed = createStatusLed(0xff3a2c, 0.016, 0.014, LEVER_X, 0.782);
  const playLed = createStatusLed(0x9fe0ff, 0.012, 0.012, KEY_ROW_X['play-pause'], 0.785);
  const muteLed = createStatusLed(0xff4a3c, 0.012, 0.012, KEY_ROW_X.mute, 0.785);
  const rpm33Led = createStatusLed(0x8fd4ff, 0.012, 0.012, RPM_33_POS.x, 0.785);
  const rpm45Led = createStatusLed(0x8fd4ff, 0.012, 0.012, RPM_45_POS.x, 0.785);
  const pilotLed = createStatusLed(0xff4a3c, 0.015, 0.012, 0.875, -0.78);

  mergeStatic(staticGroup);
  freezeStatic(staticGroup);
  root.add(staticGroup);

  // --- Record, mat and physical strobe dots ------------------------------------------
  const vinyl = createVinyl({
    materials,
    platterRadius: PLATTER_RADIUS + 0.02,
    platterMaterial: materials.darkAluminum,
    labelColor: '#c0201b',
    labelInk: '#f9e6d2',
    brand: 'Vinyl Deck DJ',
  });
  root.add(vinyl.root);

  const strobePositions = new Float32Array(STROBE_COUNT * 3);
  for (let index = 0; index < STROBE_COUNT; index += 1) {
    const angle = (index / STROBE_COUNT) * Math.PI * 2;
    strobePositions[index * 3] = Math.cos(angle) * STROBE_RADIUS;
    strobePositions[index * 3 + 1] = PLATTER_TOP + 0.0015;
    strobePositions[index * 3 + 2] = Math.sin(angle) * STROBE_RADIUS;
  }
  const strobeGeometry = new BufferGeometry();
  strobeGeometry.setAttribute('position', new Float32BufferAttribute(strobePositions, 3));
  const strobeMaterial = new PointsMaterial({
    color: 0xe4eeff,
    size: 0.027,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const strobe = new Points(strobeGeometry, strobeMaterial);
  strobe.name = 'dj-strobe';
  vinyl.spinGroup.add(strobe);

  // --- Straight black tonearm with red accents ----------------------------------------
  const armRig = createTonearm({
    style: 'straight',
    tubeMaterial: materials.charcoalMetal.clone(),
    metalMaterial: materials.chrome.clone(),
    headshellMaterial: materials.blackMetal.clone(),
    cartridgeMaterial: materials.blackPlastic.clone(),
    accentMaterial: redAccent,
    needleMaterial: materials.chrome.clone(),
    baseMaterial: materials.blackMetal.clone(),
    baseY: DECK_TOP,
    pivotY: TONEARM_PIVOT_Y,
  });
  root.add(armRig.group);
  const tonearm = new TonearmAnimator(armRig);

  // --- Progress bar ---------------------------------------------------------------------
  const progressBar = createProgressBar({
    z: PROGRESS_Z,
    depth: 0.044,
    height: 0.016,
    slotMaterial: materials.blackMetal,
    fillColor: 0xff4636,
  });
  root.add(progressBar.group);
  const progressHit = createHitVolume(new BoxGeometry(PROGRESS_LENGTH + 0.1, 0.13, 0.13));
  progressHit.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.05, PROGRESS_Z);
  root.add(progressHit);

  // --- Keys, speed buttons, knob ----------------------------------------------------------
  const pressRegistry = new PressRegistry();
  const refs = createBaseRefs(vinyl, progressBar);
  for (const mesh of armRig.interactive) {
    registerControl(refs, 'tonearm', mesh);
  }
  refs.anchors.lcd = lcd.texture;
  refs.anchors.lcdCtx = lcd.ctx;
  refs.anchors.strobe = strobe;
  refs.bloom.push(lcd.mesh, strobe);
  registerControl(refs, 'progress', progressHit);

  for (const def of KEY_DEFS) {
    const button = createKeyButton({
      x: KEY_ROW_X[def.id],
      z: KEY_ROW_Z,
      width: 0.14,
      depth: 0.095,
      height: 0.03,
      label: def.label,
      baseMaterial: materials.blackPlastic,
      capColor: '#1c1e22',
      textColor: '#e4eaf2',
      fontPx: 38,
    });
    root.add(button.group);
    registerControl(refs, def.id, button.hit);
    pressRegistry.register(button.group, def.id, 0.012);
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
      height: 0.026,
      label,
      round: true,
      radius: 0.044,
      baseMaterial: materials.blackPlastic,
      ringMaterial: materials.chrome,
      capColor: '#17191c',
      textColor: '#dfe8f2',
      fontPx: 50,
      accentBorder: '#58626f',
    });
    root.add(button.group);
    registerControl(refs, 'rpm', button.hit);
    pressRegistry.register(button.group, 'rpm', 0.008);
  }

  const knob = createKnob({
    x: KNOB_POS.x,
    z: KNOB_POS.z,
    radius: KNOB_RADIUS,
    height: 0.064,
    material: materials.blackPlastic,
    indicatorColor: 0xff4a3c,
    segments: 36,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- START / STOP lever ------------------------------------------------------------------
  const leverPivot = new Group();
  leverPivot.position.set(LEVER_X, DECK_TOP + 0.012, DJ_LAYOUT.gate.z);
  const leverArmGeometry = createRoundedBox(0.034, 0.125, 0.03, 0.006, 3);
  applyBoxUVs(leverArmGeometry, 0.25);
  const leverArmMaterial = materials.charcoalMetal.clone();
  const leverArm = new Mesh(leverArmGeometry, leverArmMaterial);
  leverArm.position.y = 0.055;
  leverArm.castShadow = true;
  leverArm.receiveShadow = true;
  const leverCapGeometry = createRoundedBox(0.044, 0.024, 0.042, 0.008, 3);
  const leverCap = new Mesh(leverCapGeometry, redAccent);
  leverCap.position.y = 0.123;
  leverCap.castShadow = true;
  leverPivot.add(leverArm, leverCap);
  root.add(leverPivot);

  const leverHit = createHitVolume(
    new BoxGeometry(
      DJ_LAYOUT.leverHit.halfWidth * 2,
      DJ_LAYOUT.leverHit.height,
      DJ_LAYOUT.leverHit.halfDepth * 2,
    ),
  );
  leverHit.position.set(DJ_LAYOUT.leverHit.x, DECK_TOP + 0.1, DJ_LAYOUT.leverHit.z);
  root.add(leverHit);
  registerControl(refs, 'motor', leverHit);

  // --- LEDs ------------------------------------------------------------------------------------
  const leds = [startLed, playLed, muteLed, rpm33Led, rpm45Led, pilotLed];
  for (const led of leds) {
    root.add(led.mesh);
    refs.bloom.push(led.mesh);
  }
  setLed(pilotLed.material, true, 2.2);

  // --- Animation ---------------------------------------------------------------------------------
  const motor = new PlatterMotor(2.6, 1.25);
  let leverAngle = -0.52;
  let leverPulse = 0;
  let lastLcdKey = '';
  let lastLabelKey = '';

  const update = (view: SceneView, dt: number): void => {
    pressRegistry.update(dt);

    const spin = motor.update(view, dt);
    vinyl.spinGroup.rotation.y = -spin;

    // Stroboscope: the dots rotate with the platter, while their emission
    // pulses once per dot spacing so the pattern appears to freeze at speed.
    const phase = positiveModulo((spin * STROBE_COUNT) / (Math.PI * 2), 1);
    const flash = Math.pow(0.5 + 0.5 * Math.cos(phase * Math.PI * 2), 3);
    if (view.reducedMotion) {
      strobeMaterial.opacity = 0.72;
    } else if (view.isPlaying) {
      strobeMaterial.opacity = 0.34 + 0.62 * flash;
    } else {
      strobeMaterial.opacity = 0.5;
    }

    knob.group.rotation.y = -volumeToKnobAngle(view.volume);
    setProgressBar(refs, view.progress);
    tonearm.update(view, dt);

    leverPulse = Math.max(0, leverPulse - dt * 4.5);
    const leverTarget = (view.isPlaying ? 0.5 : -0.52) + Math.sin(leverPulse * Math.PI) * 0.16;
    leverAngle = damp(leverAngle, leverTarget, 16, dt);
    leverPivot.rotation.x = leverAngle;

    setLed(startLed.material, view.isPlaying, 3.2);
    setLed(playLed.material, view.isPlaying, 2.6);
    setLed(muteLed.material, view.muted, 2.8);
    setLed(rpm33Led.material, view.rpm === 33, 2.4);
    setLed(rpm45Led.material, view.rpm === 45, 2.4);

    const track = view.track;
    const labelKey = track
      ? `${track.id}|${track.title}|${track.artist}|${track.coverUrl ?? ''}`
      : 'none';
    if (labelKey !== lastLabelKey) {
      lastLabelKey = labelKey;
      vinyl.redrawLabel(track);
    }

    const lcdKey = [
      track?.id ?? '-',
      track?.title ?? '',
      track?.artist ?? '',
      Math.floor(view.time),
      Math.floor(view.duration),
      view.isPlaying ? '1' : '0',
      view.rpm,
      view.muted ? '1' : '0',
    ].join('|');
    if (lcdKey !== lastLcdKey) {
      lastLcdKey = lcdKey;
      // The canvas is 1024×256; draw in the authored 512×128 coordinate space.
      lcd.ctx.setTransform(2, 0, 0, 2, 0, 0);
      drawLcdScreen(lcd.ctx, 512, 128, view, LCD_PALETTE, 'VINYL DECK · DJ');
      lcd.texture.needsUpdate = true;
    }
  };

  return makePlayerBuild({
    id: 'dj',
    root,
    refs,
    camera: { position: [-0.34, 2.14, 2.76], target: [0, 0.3, 0.08], fov: 31 },
    hoverColor: 0x86d2ff,
    tonearm,
    materials,
    update,
    press: (controlId: ControlId) => {
      pressRegistry.press(controlId);
      if (controlId === 'motor') {
        leverPulse = 1;
      }
    },
  });
}
