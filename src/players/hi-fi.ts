import { BoxGeometry, CylinderGeometry, Group, Mesh } from 'three';

import { applyBoxUVs, createRoundedBox, latheProfile, mergeStatic } from '../scene/geometry';
import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { createContactShadow, createFoot, createLedBezel } from '../scene/parts';
import { TonearmAnimator, createTonearm } from '../scene/tonearm';
import { createVinyl } from '../scene/vinyl';
import type { PlayerCommand } from '../types/player';
import { volumeToKnobAngle } from '../utils/math';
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
  background: '#f0a52c',
  backgroundEdge: '#bf7412',
  ink: '#241403',
  softInk: '#55300a',
  accent: '#5f2004',
  line: 'rgba(70, 35, 5, 0.08)',
};

const KEY_DEFS: Array<{ id: PlayerCommand; label: string }> = [
  { id: 'play-pause', label: 'PLAY' },
  { id: 'prev', label: 'PREV' },
  { id: 'next', label: 'NEXT' },
  { id: 'stop', label: 'STOP' },
  { id: 'mute', label: 'MUTE' },
];

/** Inset deck plate leaves a thin rim of walnut around the brushed top. */
const DECK_WIDTH = PLINTH_WIDTH - 0.035;
const DECK_DEPTH = PLINTH_DEPTH - 0.02;

/** Placement constants used by the build and by the clearance tests. */
export const HIFI_LAYOUT = {
  deckHalfWidth: DECK_WIDTH / 2,
  deckHalfDepth: DECK_DEPTH / 2,
  deckCenterZ: 0.05,
  knobRadius: 0.09,
  knobSpread: KNOB_SCALE_SPREAD,
  knobTicks: KNOB_SCALE_TICKS,
  frontTrimZ: 0.9365,
  frontTrimHalfDepth: 0.004,
  frontTrimHalfWidth: 0.9,
  sideTrimX: 0.976,
  sideTrimHalfWidth: 0.004,
  sideTrimZMin: 0.05 - 0.86,
  sideTrimZMax: 0.05 + 0.86,
  keyBedZ: KEY_ROW_Z,
  keyBedHalfWidth: 0.168 / 2,
  keyBedHalfDepth: 0.126 / 2,
  rpmSeatRadius: 0.064,
} as const;

const KNOB_RADIUS = HIFI_LAYOUT.knobRadius;

export function buildHiFiPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-hifi';
  root.visible = false;

  const lighting = createLighting('hifi');
  root.add(lighting.group);

  const contactShadow = createContactShadow(2.9, 2.72, 0.62);
  contactShadow.position.set(0, 0.0015, 0.05);
  root.add(contactShadow);

  // Static hardware is collected here and collapsed into one mesh per
  // material before the frame loop starts.
  const staticGroup = new Group();
  staticGroup.name = 'hifi-static';

  // --- Walnut case with rounded bevels --------------------------------------
  const bodyGeometry = createRoundedBox(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH, 0.03, 4);
  applyBoxUVs(bodyGeometry, 1.1, 0.55);
  const body = new Mesh(bodyGeometry, materials.walnut);
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  staticGroup.add(body);

  // Dark shadow gap that makes the aluminium plate read as recessed.
  const gapGeometry = createRoundedBox(PLINTH_WIDTH - 0.024, 0.006, 1.79, 0.005, 2);
  applyBoxUVs(gapGeometry, 0.3);
  const gap = new Mesh(gapGeometry, materials.blackPlastic);
  gap.position.set(0, PLINTH_TOP + 0.001, 0.05);
  gap.receiveShadow = true;
  staticGroup.add(gap);

  const deckGeometry = createRoundedBox(DECK_WIDTH, DECK_PLATE_HEIGHT, DECK_DEPTH, 0.006, 3);
  applyBoxUVs(deckGeometry, 0.42);
  const deckPlate = new Mesh(deckGeometry, materials.brushedAluminum);
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  staticGroup.add(deckPlate);

  // Polished chrome beading inlaid along the plate edges.
  const frontTrim = new Mesh(
    new BoxGeometry(HIFI_LAYOUT.frontTrimHalfWidth * 2, 0.002, HIFI_LAYOUT.frontTrimHalfDepth * 2),
    materials.chrome,
  );
  frontTrim.position.set(0, DECK_TOP + 0.001, HIFI_LAYOUT.frontTrimZ);
  frontTrim.receiveShadow = true;
  staticGroup.add(frontTrim);
  for (const x of [-HIFI_LAYOUT.sideTrimX, HIFI_LAYOUT.sideTrimX]) {
    const sideTrim = new Mesh(
      new BoxGeometry(HIFI_LAYOUT.sideTrimHalfWidth * 2, 0.002, 1.72),
      materials.chrome,
    );
    sideTrim.position.set(x, DECK_TOP + 0.001, 0.05);
    sideTrim.receiveShadow = true;
    staticGroup.add(sideTrim);
  }

  // --- Isolation feet: rubber body, aluminium cap ----------------------------
  for (const x of [-0.82, 0.82]) {
    for (const z of [-0.62, 0.72]) {
      staticGroup.add(
        createFoot({
          x,
          z,
          radius: 0.088,
          height: 0.032,
          rubber: materials.rubber,
          cap: materials.brushedAluminum,
        }),
      );
    }
  }

  // --- Inlaid badge plate with brass rules on the front face -----------------
  const badgeBackingGeometry = createRoundedBox(0.64, 0.092, 0.01, 0.004, 2);
  applyBoxUVs(badgeBackingGeometry, 0.3);
  const badgeBacking = new Mesh(badgeBackingGeometry, materials.darkAluminum);
  badgeBacking.position.set(0, 0.108, 0.951);
  badgeBacking.castShadow = true;
  badgeBacking.receiveShadow = true;
  staticGroup.add(badgeBacking);
  const badgeTexture = createTextTexture('VINYL DECK · HI-FI', {
    width: 1024,
    height: 128,
    color: '#f3e4c2',
    fontPx: 62,
    weight: 700,
    maxWidth: 900,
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

  // --- Amber LCD console under cover glass ------------------------------------
  const lcd = createCanvasPanel(1024, 256, 0.43, 0.1075, [1.15, 1.02, 0.78]);
  const display = createDisplayConsole({
    screen: lcd.mesh,
    screenWidth: 0.43,
    screenHeight: 0.1075,
    housingMaterial: materials.darkAluminum,
    frameMaterial: materials.brushedAluminum,
    screwMaterial: materials.chrome,
    glassMaterial: materials.screenGlass,
    width: 0.5,
    depth: 0.25,
    height: 0.054,
  });
  display.position.set(DISPLAY_POS.x, DISPLAY_POS.y, DISPLAY_POS.z);
  display.rotation.x = DISPLAY_TILT;
  staticGroup.add(display);

  // --- Machined key beds and knob scale ---------------------------------------
  for (const def of KEY_DEFS) {
    const bedGeometry = createRoundedBox(0.168, 0.008, 0.126, 0.006, 2);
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
          [0.06, 0],
          [0.064, 0.002],
          [0.062, 0.005],
          [0.055, 0.006],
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
      ringMaterial: materials.darkAluminum,
      tickMaterial: materials.chrome,
      ticks: HIFI_LAYOUT.knobTicks,
      spread: HIFI_LAYOUT.knobSpread,
    }),
  );

  // --- Tonearm rest, seated at the real parking height ------------------------
  staticGroup.add(
    createTonearmRest({
      material: materials.darkAluminum,
      padMaterial: materials.rubber,
      accentMaterial: materials.copper,
    }),
  );

  // --- LED bezels (the lenses themselves animate with playback) --------------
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
  const playLed = createStatusLed(0xffb347, 0.018, 0.014, KEY_ROW_X['play-pause'], 0.775);
  const muteLed = createStatusLed(0xff5a36, 0.018, 0.014, KEY_ROW_X.mute, 0.775);
  const rpm33Led = createStatusLed(0xffb347, 0.018, 0.014, RPM_33_POS.x, 0.775);
  const rpm45Led = createStatusLed(0xffb347, 0.018, 0.014, RPM_45_POS.x, 0.775);
  const pilotLamp = createStatusLed(0xff9d3a, 0.024, 0.03, 0.865, -0.78, 0.012);

  // --- Partially open smoked dust cover with aluminium rails and hinges ------
  const lid = new Group();
  lid.name = 'dust-cover';
  lid.position.set(0, PLINTH_TOP + 0.014, -0.87);
  lid.rotation.x = -1.12;

  const glass = new Mesh(new BoxGeometry(2.02, 0.014, 1.8), materials.glass);
  glass.position.set(0, 0.006, 0.91);
  lid.add(glass);

  const railSpecs: Array<{ size: [number, number, number]; position: [number, number, number] }> = [
    { size: [2.06, 0.03, 0.04], position: [0, 0.004, 1.81] },
    { size: [2.06, 0.026, 0.036], position: [0, 0.004, 0.01] },
    { size: [0.04, 0.03, 1.8], position: [-1.015, 0.004, 0.91] },
    { size: [0.04, 0.03, 1.8], position: [1.015, 0.004, 0.91] },
  ];
  for (const spec of railSpecs) {
    const geometry = createRoundedBox(...spec.size, 0.008, 2);
    applyBoxUVs(geometry, 0.4);
    const rail = new Mesh(geometry, materials.darkAluminum);
    rail.position.set(...spec.position);
    rail.castShadow = true;
    rail.receiveShadow = true;
    lid.add(rail);
  }
  const lidBeading = new Mesh(new BoxGeometry(1.92, 0.008, 0.006), materials.chrome);
  lidBeading.position.set(0, 0.004, 1.832);
  lid.add(lidBeading);

  for (const x of [-0.68, 0.68]) {
    const hinge = new Mesh(new CylinderGeometry(0.032, 0.032, 0.14, 24), materials.darkAluminum);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(x, 0, 0);
    hinge.castShadow = true;
    lid.add(hinge);

    const pin = new Mesh(new CylinderGeometry(0.011, 0.011, 0.17, 16), materials.chrome);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(x, 0, 0);
    lid.add(pin);

    const plateGeometry = createRoundedBox(0.17, 0.006, 0.07, 0.003, 2);
    applyBoxUVs(plateGeometry, 0.3);
    const plate = new Mesh(plateGeometry, materials.darkAluminum);
    plate.position.set(x, -0.004, 0.045);
    plate.castShadow = true;
    lid.add(plate);
  }
  staticGroup.add(lid);

  mergeStatic(staticGroup);
  freezeStatic(staticGroup);
  root.add(staticGroup);

  // --- Record & platter --------------------------------------------------------
  const vinyl = createVinyl({
    materials,
    platterRadius: PLATTER_RADIUS,
    platterMaterial: materials.brushedAluminum,
    labelColor: '#b95a24',
    labelInk: '#f7e9cf',
    brand: 'Vinyl Deck Hi-Fi',
  });
  root.add(vinyl.root);

  // --- S-shaped tonearm with copper accents ------------------------------------
  const armRig = createTonearm({
    style: 's',
    tubeMaterial: materials.brushedAluminum.clone(),
    metalMaterial: materials.chrome.clone(),
    headshellMaterial: materials.darkAluminum.clone(),
    cartridgeMaterial: materials.blackPlastic.clone(),
    accentMaterial: materials.copper.clone(),
    needleMaterial: materials.chrome.clone(),
    baseMaterial: materials.darkAluminum.clone(),
    baseY: DECK_TOP,
    pivotY: TONEARM_PIVOT_Y,
  });
  root.add(armRig.group);
  const tonearm = new TonearmAnimator(armRig);

  // --- Progress bar --------------------------------------------------------------
  const progressBar = createProgressBar({
    z: PROGRESS_Z,
    depth: 0.05,
    height: 0.018,
    slotMaterial: materials.darkAluminum,
    fillColor: 0xffa63d,
  });
  root.add(progressBar.group);
  const progressHit = createHitVolume(new BoxGeometry(PROGRESS_LENGTH + 0.1, 0.13, 0.13));
  progressHit.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.05, PROGRESS_Z);
  root.add(progressHit);

  // --- Keys, speed buttons, knob -------------------------------------------------
  const pressRegistry = new PressRegistry();
  const refs = createBaseRefs(vinyl, progressBar);
  for (const mesh of armRig.interactive) {
    registerControl(refs, 'tonearm', mesh);
  }
  refs.anchors.lcd = lcd.texture;
  refs.anchors.lcdCtx = lcd.ctx;
  refs.bloom.push(lcd.mesh);
  registerControl(refs, 'progress', progressHit);

  for (const def of KEY_DEFS) {
    const button = createKeyButton({
      x: KEY_ROW_X[def.id],
      z: KEY_ROW_Z,
      width: 0.14,
      depth: 0.1,
      height: 0.028,
      label: def.label,
      baseMaterial: materials.brushedAluminum,
      capColor: '#c3c8cc',
      textColor: '#26282a',
      fontPx: 40,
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
      baseMaterial: materials.darkAluminum,
      ringMaterial: materials.chrome,
      capColor: '#22262a',
      textColor: '#e9e2d3',
      fontPx: 50,
      accentBorder: '#8e9499',
    });
    root.add(button.group);
    registerControl(refs, 'rpm', button.hit);
    pressRegistry.register(button.group, 'rpm', 0.008);
  }

  const knob = createKnob({
    x: KNOB_POS.x,
    z: KNOB_POS.z,
    radius: KNOB_RADIUS,
    height: 0.062,
    material: materials.brushedAluminum,
    indicatorColor: 0xffa63d,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- Status LEDs and pilot lamp --------------------------------------------------
  const leds = [playLed, muteLed, rpm33Led, rpm45Led, pilotLamp];
  for (const led of leds) {
    root.add(led.mesh);
    refs.bloom.push(led.mesh);
  }
  setLed(pilotLamp.material, true, 3.0);

  const motor = new PlatterMotor(7, 4.5);
  let lastLcdKey = '';
  let lastLabelKey = '';

  const update = (view: SceneView, dt: number): void => {
    pressRegistry.update(dt);

    const spin = motor.update(view, dt);
    vinyl.spinGroup.rotation.y = -spin;

    knob.group.rotation.y = -volumeToKnobAngle(view.volume);
    setProgressBar(refs, view.progress);
    tonearm.update(view, dt);

    setLed(playLed.material, view.isPlaying, 2.8);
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
      drawLcdScreen(lcd.ctx, 512, 128, view, LCD_PALETTE, 'VINYL DECK · HI-FI');
      lcd.texture.needsUpdate = true;
    }
  };

  return makePlayerBuild({
    id: 'hifi',
    root,
    refs,
    camera: { position: [0.38, 2.02, 2.86], target: [0, 0.29, 0.06], fov: 30 },
    hoverColor: 0xffb060,
    tonearm,
    materials,
    update,
    press: (controlId: ControlId) => {
      pressRegistry.press(controlId);
    },
  });
}
