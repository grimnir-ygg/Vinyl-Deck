import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { TonearmAnimator, createTonearm, stylusRestPosition } from '../scene/tonearm';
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

export function buildHiFiPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-hifi';
  root.visible = false;

  const lighting = createLighting('hifi');
  root.add(lighting.group);

  // --- Plinth: walnut body, brushed aluminium deck, rubber feet ------------
  const plinth = new Group();
  const body = new Mesh(
    new BoxGeometry(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH),
    materials.walnut,
  );
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  plinth.add(body);

  const deckPlate = new Mesh(
    new BoxGeometry(PLINTH_WIDTH - 0.035, DECK_PLATE_HEIGHT, PLINTH_DEPTH - 0.035),
    materials.brushedAluminum,
  );
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  plinth.add(deckPlate);

  for (const x of [-0.82, 0.82]) {
    for (const z of [-0.62, 0.72]) {
      const foot = new Mesh(new CylinderGeometry(0.085, 0.075, 0.032, 24), materials.rubber);
      foot.position.set(x, 0.016, z);
      foot.castShadow = true;
      plinth.add(foot);

      const footCap = new Mesh(new CylinderGeometry(0.05, 0.05, 0.008, 20), materials.darkAluminum);
      footCap.position.set(x, 0.034, z);
      plinth.add(footCap);
    }
  }

  const badgeTexture = createTextTexture('VINYL DECK · HI-FI', {
    width: 512,
    height: 64,
    color: '#ddd5c6',
    fontPx: 30,
    weight: 600,
  });
  // Badge is a plane standing on the front face of the plinth (+Z normal).
  const badgeSource = createFlatLabelMesh(badgeTexture, 0.56, 0.07);
  const badge = new Mesh(badgeSource.geometry, badgeSource.material);
  badge.position.set(0, 0.105, 0.9508);
  plinth.add(badge);

  // Recessed ring under the volume knob.
  const knobRing = new Mesh(new CylinderGeometry(0.13, 0.135, 0.006, 40), materials.darkAluminum);
  knobRing.position.set(KNOB_POS.x, DECK_TOP + 0.002, KNOB_POS.z);
  knobRing.receiveShadow = true;
  plinth.add(knobRing);

  root.add(plinth);
  freezeStatic(plinth);

  // --- Record & platter ----------------------------------------------------
  const vinyl = createVinyl({
    materials,
    platterRadius: PLATTER_RADIUS,
    platterMaterial: materials.brushedAluminum,
    labelColor: '#b95a24',
    labelInk: '#f7e9cf',
    brand: 'Vinyl Deck Hi-Fi',
  });
  root.add(vinyl.root);

  // --- Tonearm -------------------------------------------------------------
  const copperAccent = new MeshStandardMaterial({
    color: 0xb87333,
    metalness: 0.9,
    roughness: 0.3,
    envMapIntensity: 1,
  });
  const armRig = createTonearm({
    style: 's',
    tubeMaterial: materials.brushedAluminum.clone(),
    metalMaterial: materials.chrome.clone(),
    headshellMaterial: materials.darkAluminum.clone(),
    cartridgeMaterial: materials.blackPlastic.clone(),
    accentMaterial: copperAccent,
    needleMaterial: materials.chrome.clone(),
    baseMaterial: materials.darkAluminum.clone(),
    baseY: DECK_TOP,
    pivotY: TONEARM_PIVOT_Y,
  });
  root.add(armRig.group);
  const tonearm = new TonearmAnimator(armRig);

  const restPoint = stylusRestPosition();
  const restPost = new Mesh(new CylinderGeometry(0.02, 0.026, 0.085, 16), materials.darkAluminum);
  restPost.position.set(restPoint.x, DECK_TOP + 0.0425, restPoint.z);
  restPost.castShadow = true;
  root.add(restPost);
  const restCradle = new Mesh(new BoxGeometry(0.075, 0.012, 0.05), materials.darkAluminum);
  restCradle.position.set(restPoint.x, DECK_TOP + 0.088, restPoint.z);
  restCradle.castShadow = true;
  root.add(restCradle);

  // --- Amber LCD -----------------------------------------------------------
  const display = new Group();
  display.position.set(DISPLAY_POS.x, DISPLAY_POS.y, DISPLAY_POS.z);
  display.rotation.x = DISPLAY_TILT;
  const displayHousing = new Mesh(new BoxGeometry(0.52, 0.06, 0.24), materials.darkAluminum);
  displayHousing.castShadow = true;
  displayHousing.receiveShadow = true;
  const lcd = createCanvasPanel(512, 128, 0.48, 0.12, [1.12, 1.05, 0.92]);
  lcd.mesh.position.y = 0.0315;
  display.add(displayHousing, lcd.mesh);
  root.add(display);

  // --- Progress bar --------------------------------------------------------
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

  // --- Keys, speed buttons, knob --------------------------------------------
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
    radius: 0.095,
    height: 0.062,
    material: materials.brushedAluminum,
    indicatorColor: 0xffa63d,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- Status LEDs and pilot lamp ------------------------------------------
  const playLed = createLed(0xffb347, 0.018, 0.014);
  playLed.mesh.position.set(KEY_ROW_X['play-pause'], DECK_TOP + 0.007, 0.775);
  const muteLed = createLed(0xff5a36, 0.018, 0.014);
  muteLed.mesh.position.set(KEY_ROW_X.mute, DECK_TOP + 0.007, 0.775);
  const rpm33Led = createLed(0xffb347, 0.018, 0.014);
  rpm33Led.mesh.position.set(RPM_33_POS.x, DECK_TOP + 0.007, 0.775);
  const rpm45Led = createLed(0xffb347, 0.018, 0.014);
  rpm45Led.mesh.position.set(RPM_45_POS.x, DECK_TOP + 0.007, 0.775);
  const pilotLamp = createLed(0xff9d3a, 0.024, 0.03);
  pilotLamp.mesh.position.set(0.865, DECK_TOP + 0.019, -0.78);
  const pilotBezel = new Mesh(new CylinderGeometry(0.034, 0.038, 0.012, 24), materials.chrome);
  pilotBezel.position.set(0.865, DECK_TOP + 0.006, -0.78);
  pilotBezel.castShadow = true;

  const leds = [playLed, muteLed, rpm33Led, rpm45Led, pilotLamp];
  for (const led of leds) {
    root.add(led.mesh);
    refs.bloom.push(led.mesh);
  }
  root.add(pilotBezel);
  setLed(pilotLamp.material, true, 3.0);

  // --- Partially open glass lid --------------------------------------------
  const lid = new Group();
  lid.position.set(0, PLINTH_TOP + 0.014, -0.87);
  lid.rotation.x = -0.56;
  const glass = new Mesh(new BoxGeometry(2.04, 0.016, 1.82), materials.glass);
  glass.position.set(0, 0.006, 0.91);
  const railMaterial = materials.darkAluminum;
  const frontRail = new Mesh(new BoxGeometry(2.06, 0.026, 0.032), railMaterial);
  frontRail.position.set(0, 0.002, 1.82);
  const leftRail = new Mesh(new BoxGeometry(0.032, 0.026, 1.82), railMaterial);
  leftRail.position.set(-1.015, 0.002, 0.91);
  const rightRail = new Mesh(new BoxGeometry(0.032, 0.026, 1.82), railMaterial);
  rightRail.position.set(1.015, 0.002, 0.91);
  frontRail.castShadow = true;
  leftRail.castShadow = true;
  rightRail.castShadow = true;
  lid.add(glass, frontRail, leftRail, rightRail);
  for (const x of [-0.68, 0.68]) {
    const hinge = new Mesh(new CylinderGeometry(0.03, 0.03, 0.12, 16), materials.darkAluminum);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(x, 0, 0);
    hinge.castShadow = true;
    lid.add(hinge);
  }
  root.add(lid);

  // --- Furniture that must not be picked as a control ------------------------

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
