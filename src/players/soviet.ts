import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { TonearmAnimator, createTonearm, stylusRestPosition } from '../scene/tonearm';
import { createVinyl } from '../scene/vinyl';
import type { PlayerCommand } from '../types/player';
import {
  DEFAULT_NEEDLE_RANGE,
  clamp01,
  damp,
  lerp,
  rmsToNeedle,
  volumeToKnobAngle,
} from '../utils/math';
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
  UI_FONT,
  createBaseRefs,
  createCanvasPanel,
  createFlatLabelMesh,
  createHitVolume,
  createKeyButton,
  createKnob,
  createLed,
  createProgressBar,
  createTextTexture,
  freezeStatic,
  makePlayerBuild,
  registerControl,
  setLed,
  setProgressBar,
  type ControlId,
  type PlayerBuild,
  type SceneView,
} from './base';

const KEY_DEFS: Array<{ id: PlayerCommand; label: string }> = [
  { id: 'play-pause', label: 'ПУСК' },
  { id: 'prev', label: 'НАЗАД' },
  { id: 'next', label: 'ВПЕРЁД' },
  { id: 'stop', label: 'СТОП' },
  { id: 'mute', label: 'ТИШЕ' },
];

const VU_WIDTH = 512;
const VU_HEIGHT = 256;
const VU_CX = VU_WIDTH / 2;
const VU_CY = 204;
const VU_RADIUS = 152;
const DB_FLOOR = DEFAULT_NEEDLE_RANGE.floorDb;

const VU_TICKS: Array<{ db: number; label?: string; major: boolean }> = [
  { db: -40, major: true },
  { db: -30, major: false },
  { db: -20, label: '-20', major: true },
  { db: -15, major: false },
  { db: -10, label: '-10', major: true },
  { db: -7, major: false },
  { db: -5, label: '-5', major: true },
  { db: -3, label: '-3', major: true },
  { db: -1, major: false },
  { db: 0, label: '0', major: true },
];

function vuAngleForDb(db: number): number {
  return lerp(
    DEFAULT_NEEDLE_RANGE.minAngle,
    DEFAULT_NEEDLE_RANGE.maxAngle,
    clamp01((db - DB_FLOOR) / -DB_FLOOR),
  );
}

function vuPoint(angle: number, radius: number): { x: number; y: number } {
  return {
    x: VU_CX + Math.sin(angle) * radius,
    y: VU_CY - Math.cos(angle) * radius,
  };
}

function drawVuFace(ctx: CanvasRenderingContext2D, needleAngle: number): void {
  const w = VU_WIDTH;
  const h = VU_HEIGHT;

  // Warm backlit dial glass: cream centre, amber falloff at the edges.
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.36, 18, w * 0.5, h * 0.5, w * 0.62);
  glow.addColorStop(0, '#efdfbd');
  glow.addColorStop(0.55, '#e0cba0');
  glow.addColorStop(0.86, '#b8955f');
  glow.addColorStop(1, '#74572f');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Dial lettering.
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#241a0f';
  ctx.font = `700 34px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = 'center';
  ctx.fillText('ВЕРСТА', VU_CX, 32);
  ctx.font = `700 17px ${UI_FONT}`;
  ctx.fillStyle = '#46341c';
  ctx.textAlign = 'left';
  ctx.fillText('VU', 30, 32);
  ctx.textAlign = 'right';
  ctx.fillText('СТЕРЕО', w - 30, 32);

  // Scale arc and red overload zone.
  const aMin = DEFAULT_NEEDLE_RANGE.minAngle;
  const aMax = DEFAULT_NEEDLE_RANGE.maxAngle;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(VU_CX, VU_CY, VU_RADIUS, -Math.PI / 2 + aMin, -Math.PI / 2 + aMax);
  ctx.strokeStyle = '#241a0f';
  ctx.lineWidth = 7;
  ctx.stroke();

  const redStart = vuAngleForDb(-3);
  ctx.beginPath();
  ctx.arc(VU_CX, VU_CY, VU_RADIUS + 9, -Math.PI / 2 + redStart, -Math.PI / 2 + aMax);
  ctx.strokeStyle = '#8f2314';
  ctx.lineWidth = 15;
  ctx.stroke();

  // Ticks and figure labels. Only the -20, -10 and 0 marks carry numbers:
  // the dB scale compresses toward full deflection, so more labels would
  // collide at the size the meter is shown on screen.
  for (const tick of VU_TICKS) {
    const angle = vuAngleForDb(tick.db);
    const inner = vuPoint(angle, VU_RADIUS - (tick.major ? 30 : 17));
    const outer = vuPoint(angle, VU_RADIUS);
    const overload = tick.db > -3;
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(outer.x, outer.y);
    ctx.strokeStyle = overload ? '#841d10' : '#241a0f';
    ctx.lineWidth = tick.major ? 9 : 5;
    ctx.stroke();

    if (tick.label === '-20' || tick.label === '-10' || tick.label === '0') {
      const labelPoint = vuPoint(angle, VU_RADIUS - 66);
      ctx.font = `700 ${tick.label === '0' ? 52 : 44}px ${UI_FONT}`;
      ctx.fillStyle = overload ? '#841d10' : '#241a0f';
      ctx.textAlign = 'center';
      ctx.fillText(tick.label, labelPoint.x, labelPoint.y + 4);
    }
  }

  // Fine print along the bottom edge of the dial.
  ctx.font = `700 15px ${UI_FONT}`;
  ctx.fillStyle = 'rgba(56, 40, 20, 0.82)';
  ctx.textAlign = 'center';
  ctx.fillText('ПЕРЕМЕННЫЙ ТОК · 50 ГЦ', VU_CX, h - 18);

  // Needle with a soft cast shadow.
  ctx.save();
  ctx.lineCap = 'round';
  const tail = vuPoint(needleAngle + Math.PI, 38);
  const tip = vuPoint(needleAngle, VU_RADIUS - 4);
  ctx.strokeStyle = 'rgba(40, 25, 10, 0.22)';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(VU_CX + 6, VU_CY + 6);
  ctx.lineTo(tip.x + 8, tip.y + 6);
  ctx.stroke();
  ctx.strokeStyle = '#17120c';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.strokeStyle = '#3c2f20';
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(VU_CX, VU_CY);
  ctx.stroke();
  ctx.fillStyle = '#211912';
  ctx.beginPath();
  ctx.arc(VU_CX, VU_CY, 21, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b3924f';
  ctx.beginPath();
  ctx.arc(VU_CX, VU_CY, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Glass sheen across the upper-left corner.
  const sheen = ctx.createLinearGradient(0, 0, w * 0.7, h * 0.9);
  sheen.addColorStop(0, 'rgba(255, 252, 240, 0.2)');
  sheen.addColorStop(0.35, 'rgba(255, 252, 240, 0.04)');
  sheen.addColorStop(1, 'rgba(255, 252, 240, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w * 0.56, 0);
  ctx.lineTo(w * 0.22, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Inset bezel shadow and frame.
  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.42, w / 2, h / 2, w * 0.62);
  vignette.addColorStop(0, 'rgba(20, 12, 4, 0)');
  vignette.addColorStop(1, 'rgba(20, 12, 4, 0.46)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#1d1812';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.strokeStyle = 'rgba(214, 188, 138, 0.52)';
  ctx.lineWidth = 2;
  ctx.strokeRect(11, 11, w - 22, h - 22);
}

export function buildSovietPlayer(materials: MaterialSet): PlayerBuild {
  const root = new Group();
  root.name = 'player-soviet';
  root.visible = false;

  const lighting = createLighting('soviet');
  root.add(lighting.group);

  // --- Veneered case with a grey plastic top deck --------------------------
  const plinth = new Group();
  const body = new Mesh(
    new BoxGeometry(PLINTH_WIDTH, PLINTH_HEIGHT, PLINTH_DEPTH),
    materials.lightWood,
  );
  body.position.set(0, PLINTH_CENTER_Y, 0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  plinth.add(body);

  const deckPlate = new Mesh(
    new BoxGeometry(PLINTH_WIDTH - 0.035, DECK_PLATE_HEIGHT, PLINTH_DEPTH - 0.035),
    materials.greyPlastic,
  );
  deckPlate.position.set(0, PLINTH_TOP + DECK_PLATE_HEIGHT / 2, 0.05);
  deckPlate.castShadow = true;
  deckPlate.receiveShadow = true;
  plinth.add(deckPlate);

  // Thin aluminium trim across the front lip of the top deck.
  const deckTrim = new Mesh(
    new BoxGeometry(PLINTH_WIDTH - 0.12, 0.008, 0.022),
    materials.brushedAluminum,
  );
  deckTrim.position.set(0, DECK_TOP + 0.003, 0.918);
  plinth.add(deckTrim);

  for (const x of [-0.82, 0.82]) {
    for (const z of [-0.62, 0.72]) {
      const foot = new Mesh(new CylinderGeometry(0.085, 0.078, 0.034, 20), materials.rubber);
      foot.position.set(x, 0.017, z);
      foot.castShadow = true;
      plinth.add(foot);
    }
  }

  const badgeTexture = createTextTexture('ВЕРСТА', {
    width: 512,
    height: 96,
    color: '#eadcbd',
    background: '#2b241c',
    border: '#a4814e',
    fontPx: 58,
    weight: 700,
    maxWidth: 390,
  });
  const badgeSource = createFlatLabelMesh(badgeTexture, 0.44, 0.082);
  const badge = new Mesh(badgeSource.geometry, badgeSource.material);
  badge.position.set(0, 0.105, 0.9508);
  plinth.add(badge);

  const knobPlate = new Mesh(new CylinderGeometry(0.142, 0.146, 0.006, 36), materials.darkAluminum);
  knobPlate.position.set(KNOB_POS.x, DECK_TOP + 0.002, KNOB_POS.z);
  plinth.add(knobPlate);

  root.add(plinth);
  freezeStatic(plinth);

  // --- Record & platter ------------------------------------------------------
  const vinyl = createVinyl({
    materials,
    platterRadius: PLATTER_RADIUS,
    platterMaterial: materials.darkAluminum,
    labelColor: '#8f3a22',
    labelInk: '#f6e9cf',
    brand: 'Верста',
  });
  root.add(vinyl.root);

  // --- Tonearm ---------------------------------------------------------------
  const tonearmAccent = new MeshStandardMaterial({
    color: 0xa5321d,
    roughness: 0.4,
    metalness: 0.35,
    emissive: 0x2b0a05,
    emissiveIntensity: 0.4,
  });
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

  const restPoint = stylusRestPosition();
  const restPost = new Mesh(new CylinderGeometry(0.022, 0.028, 0.085, 16), materials.greyPlastic);
  restPost.position.set(restPoint.x, DECK_TOP + 0.0425, restPoint.z);
  restPost.castShadow = true;
  root.add(restPost);
  const restCradle = new Mesh(new BoxGeometry(0.075, 0.014, 0.052), materials.greyPlastic);
  restCradle.position.set(restPoint.x, DECK_TOP + 0.088, restPoint.z);
  restCradle.castShadow = true;
  root.add(restCradle);

  // --- Analog VU meter -------------------------------------------------------
  const display = new Group();
  display.position.set(DISPLAY_POS.x - 0.01, DISPLAY_POS.y, DISPLAY_POS.z + 0.01);
  display.rotation.x = DISPLAY_TILT;
  const displayHousing = new Mesh(new BoxGeometry(0.52, 0.062, 0.3), materials.blackPlastic);
  displayHousing.castShadow = true;
  displayHousing.receiveShadow = true;
  const vu = createCanvasPanel(VU_WIDTH, VU_HEIGHT, 0.462, 0.231, [0.98, 0.93, 0.86]);
  vu.mesh.position.y = 0.0325;
  display.add(displayHousing, vu.mesh);
  root.add(display);

  // --- Progress bar ----------------------------------------------------------
  const progressBar = createProgressBar({
    z: PROGRESS_Z,
    depth: 0.048,
    height: 0.017,
    slotMaterial: materials.blackPlastic,
    fillColor: 0xffb45a,
  });
  root.add(progressBar.group);
  const progressHit = createHitVolume(new BoxGeometry(PROGRESS_LENGTH + 0.1, 0.13, 0.13));
  progressHit.position.set(PROGRESS_CENTER_X, DECK_TOP + 0.05, PROGRESS_Z);
  root.add(progressHit);

  // --- Keys, speed buttons, faceted knob -------------------------------------
  const pressRegistry = new PressRegistry();
  const refs = createBaseRefs(vinyl, progressBar);
  for (const mesh of armRig.interactive) {
    registerControl(refs, 'tonearm', mesh);
  }
  refs.anchors.vu = vu.texture;
  refs.anchors.vuCtx = vu.ctx;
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
      fontPx: 30,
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
    radius: 0.102,
    height: 0.072,
    material: materials.greyPlastic,
    indicatorColor: 0xffb45a,
    flatShading: true,
    segments: 10,
  });
  root.add(knob.group);
  registerControl(refs, 'volume', knob.hit);

  // --- Warm pilot lamp in a metal bezel ---------------------------------------
  const lamp = createLed(0xffab52, 0.024, 0.034);
  lamp.mesh.position.set(0.865, DECK_TOP + 0.017, -0.775);
  const lampBezel = new Mesh(
    new CylinderGeometry(0.034, 0.038, 0.012, 24),
    materials.brushedAluminum,
  );
  lampBezel.position.set(0.865, DECK_TOP + 0.006, -0.775);
  lampBezel.castShadow = true;
  root.add(lamp.mesh, lampBezel);
  refs.bloom.push(lamp.mesh);
  setLed(lamp.material, true, 3.4);

  // --- Animation --------------------------------------------------------------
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
