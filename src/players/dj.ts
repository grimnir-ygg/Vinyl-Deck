import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
} from 'three';

import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { TonearmAnimator, createTonearm, stylusRestPosition } from '../scene/tonearm';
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
  createFlatLabelMesh,
  createHitVolume,
  createKeyButton,
  createKnob,
  createLed,
  createProgressBar,
  createTextTexture,
  drawLcdScreen,
  freezeStatic,
  makePlayerBuild,
  registerControl,
  setLed,
  setProgressBar,
  type ControlId,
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

export function buildDjPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-dj';
  root.visible = false;

  const lighting = createLighting('dj');
  root.add(lighting.group);

  // --- Matte black plinth with rubber feet and corner screws ----------------
  const plinth = new Group();
  const body = new Mesh(
    new BoxGeometry(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH),
    materials.blackMetal,
  );
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  plinth.add(body);

  const deckPlate = new Mesh(
    new BoxGeometry(PLINTH_WIDTH - 0.03, DECK_PLATE_HEIGHT, PLINTH_DEPTH - 0.03),
    materials.charcoalMetal,
  );
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  plinth.add(deckPlate);

  for (const x of [-0.84, 0.84]) {
    for (const z of [-0.64, 0.74]) {
      const foot = new Mesh(new CylinderGeometry(0.095, 0.085, 0.034, 24), materials.rubber);
      foot.position.set(x, 0.017, z);
      foot.castShadow = true;
      plinth.add(foot);
    }
  }

  for (const x of [-0.925, 0.925]) {
    for (const z of [-0.8, 0.89]) {
      const screw = new Mesh(new CylinderGeometry(0.016, 0.016, 0.008, 6), materials.chrome);
      screw.position.set(x, DECK_TOP + 0.004, z);
      plinth.add(screw);
    }
  }

  const badgeTexture = createTextTexture('VINYL DECK · DJ', {
    width: 512,
    height: 64,
    color: '#98a3b1',
    fontPx: 30,
    weight: 700,
  });
  const badgeSource = createFlatLabelMesh(badgeTexture, 0.5, 0.062);
  const badge = new Mesh(badgeSource.geometry, badgeSource.material);
  badge.position.set(0, 0.105, 0.9508);
  plinth.add(badge);

  const knobRing = new Mesh(new CylinderGeometry(0.135, 0.14, 0.006, 40), materials.blackMetal);
  knobRing.position.set(KNOB_POS.x, DECK_TOP + 0.002, KNOB_POS.z);
  knobRing.receiveShadow = true;
  plinth.add(knobRing);

  root.add(plinth);
  freezeStatic(plinth);

  // --- Record, mat and strobe dots -----------------------------------------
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
    strobePositions[index * 3 + 1] = PLATTER_TOP + 0.004;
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

  // --- Straight black tonearm ----------------------------------------------
  const redAccent = new MeshStandardMaterial({
    color: 0xb3261f,
    emissive: 0x4a0b08,
    emissiveIntensity: 0.5,
    roughness: 0.38,
    metalness: 0.45,
  });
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

  const restPoint = stylusRestPosition();
  const restPost = new Mesh(new CylinderGeometry(0.02, 0.026, 0.085, 16), materials.blackMetal);
  restPost.position.set(restPoint.x, DECK_TOP + 0.0425, restPoint.z);
  restPost.castShadow = true;
  root.add(restPost);
  const restCradle = new Mesh(new BoxGeometry(0.075, 0.012, 0.05), materials.blackMetal);
  restCradle.position.set(restPoint.x, DECK_TOP + 0.088, restPoint.z);
  restCradle.castShadow = true;
  root.add(restCradle);

  // --- Cold blue LCD --------------------------------------------------------
  const display = new Group();
  display.position.set(DISPLAY_POS.x, DISPLAY_POS.y, DISPLAY_POS.z);
  display.rotation.x = DISPLAY_TILT;
  const displayHousing = new Mesh(new BoxGeometry(0.52, 0.06, 0.24), materials.blackMetal);
  displayHousing.castShadow = true;
  displayHousing.receiveShadow = true;
  const lcd = createCanvasPanel(512, 128, 0.47, 0.118, [0.86, 0.94, 1.02]);
  lcd.mesh.position.y = 0.0315;
  display.add(displayHousing, lcd.mesh);
  root.add(display);

  // --- Progress bar ---------------------------------------------------------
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

  // --- Keys, speed buttons, knob ---------------------------------------------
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
    radius: 0.1,
    height: 0.066,
    material: materials.blackPlastic,
    indicatorColor: 0xff4a3c,
    segments: 36,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- START / STOP lever ----------------------------------------------------
  const leverBase = new Mesh(new BoxGeometry(0.07, 0.014, 0.115), materials.blackMetal);
  leverBase.position.set(LEVER_X, DECK_TOP + 0.007, KEY_ROW_Z);
  leverBase.castShadow = true;
  root.add(leverBase);

  const leverPivot = new Group();
  leverPivot.position.set(LEVER_X, DECK_TOP + 0.012, KEY_ROW_Z);
  const leverArm = new Mesh(new BoxGeometry(0.036, 0.13, 0.034), materials.charcoalMetal.clone());
  leverArm.position.y = 0.06;
  leverArm.castShadow = true;
  const leverCap = new Mesh(new BoxGeometry(0.042, 0.022, 0.04), redAccent);
  leverCap.position.y = 0.128;
  leverCap.castShadow = true;
  leverPivot.add(leverArm, leverCap);
  root.add(leverPivot);

  const leverHit = createHitVolume(new BoxGeometry(0.11, 0.22, 0.2));
  leverHit.position.set(LEVER_X, DECK_TOP + 0.1, KEY_ROW_Z);
  root.add(leverHit);
  registerControl(refs, 'motor', leverHit);

  // --- LEDs ------------------------------------------------------------------
  const startLed = createLed(0xff3a2c, 0.016, 0.014);
  startLed.mesh.position.set(LEVER_X, DECK_TOP + 0.008, 0.782);
  const playLed = createLed(0x9fe0ff, 0.012, 0.012);
  playLed.mesh.position.set(KEY_ROW_X['play-pause'], DECK_TOP + 0.007, 0.785);
  const muteLed = createLed(0xff4a3c, 0.012, 0.012);
  muteLed.mesh.position.set(KEY_ROW_X.mute, DECK_TOP + 0.007, 0.785);
  const rpm33Led = createLed(0x8fd4ff, 0.012, 0.012);
  rpm33Led.mesh.position.set(RPM_33_POS.x, DECK_TOP + 0.007, 0.785);
  const rpm45Led = createLed(0x8fd4ff, 0.012, 0.012);
  rpm45Led.mesh.position.set(RPM_45_POS.x, DECK_TOP + 0.007, 0.785);
  const pilotLed = createLed(0xff4a3c, 0.015, 0.012);
  pilotLed.mesh.position.set(0.875, DECK_TOP + 0.008, -0.78);

  const leds = [startLed, playLed, muteLed, rpm33Led, rpm45Led, pilotLed];
  for (const led of leds) {
    root.add(led.mesh);
    refs.bloom.push(led.mesh);
  }
  setLed(pilotLed.material, true, 2.2);

  // --- Animation -------------------------------------------------------------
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
    if (strobeMaterial) {
      const phase = positiveModulo((spin * STROBE_COUNT) / (Math.PI * 2), 1);
      const flash = Math.pow(0.5 + 0.5 * Math.cos(phase * Math.PI * 2), 3);
      if (view.reducedMotion) {
        strobeMaterial.opacity = 0.72;
      } else if (view.isPlaying) {
        strobeMaterial.opacity = 0.34 + 0.62 * flash;
      } else {
        strobeMaterial.opacity = 0.5;
      }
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
