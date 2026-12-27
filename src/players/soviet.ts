import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { applyBoxUVs, createRoundedBox, latheProfile, mergeStatic } from '../scene/geometry';
import { createLighting } from '../scene/lighting';
import type { MaterialSet } from '../scene/materials';
import { createContactShadow, createFoot, createLedBezel } from '../scene/parts';
import { TonearmAnimator, createTonearm } from '../scene/tonearm';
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

const KEY_DEFS: Array<{ id: PlayerCommand; label: string }> = [
  { id: 'play-pause', label: 'ПУСК' },
  { id: 'prev', label: 'НАЗАД' },
  { id: 'next', label: 'ВПЕРЁД' },
  { id: 'stop', label: 'СТОП' },
  { id: 'mute', label: 'ТИШЕ' },
];

const SERIF_FONT = "Georgia, 'Times New Roman', serif";

/** VU face is authored in a 512×256 dial space and rasterised at 2× density. */
const VU_WIDTH = 512;
const VU_HEIGHT = 256;
const VU_SCALE = 2;
const VU_CX = VU_WIDTH / 2;
const VU_CY = 204;
const VU_RADIUS = 152;
const DB_FLOOR = DEFAULT_NEEDLE_RANGE.floorDb;
const VU_PLANE_WIDTH = 0.44;
const VU_PLANE_HEIGHT = 0.22;

const DECK_WIDTH = PLINTH_WIDTH - 0.04;
const DECK_DEPTH = PLINTH_DEPTH - 0.04;
const KNOB_RADIUS = 0.102;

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

// Deterministic paper stock for the dial: a tileable speckle of warm fibres
// and age spots laid over the backlit cream gradient.
let paperTile: HTMLCanvasElement | null = null;
function getPaperTile(): HTMLCanvasElement | null {
  if (paperTile) {
    return paperTile;
  }
  const tile = document.createElement('canvas');
  tile.width = 192;
  tile.height = 96;
  const brush = tile.getContext('2d');
  if (!brush) {
    return null;
  }
  let seed = 0x51f15e;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let index = 0; index < 1500; index += 1) {
    const x = next() * tile.width;
    const y = next() * tile.height;
    const length = 0.6 + next() * 2.4;
    const dark = next() > 0.42;
    const alpha = 0.025 + next() * 0.06;
    brush.fillStyle = dark ? `rgba(74, 50, 24, ${alpha})` : `rgba(255, 248, 226, ${alpha})`;
    brush.fillRect(x, y, length, 0.7);
  }
  for (let index = 0; index < 26; index += 1) {
    const x = next() * tile.width;
    const y = next() * tile.height;
    const r = 0.6 + next() * 1.6;
    brush.fillStyle = `rgba(112, 74, 32, ${0.035 + next() * 0.04})`;
    brush.beginPath();
    brush.arc(x, y, r, 0, Math.PI * 2);
    brush.fill();
  }
  paperTile = tile;
  return tile;
}

function drawVuFace(ctx: CanvasRenderingContext2D, needleAngle: number): void {
  const w = VU_WIDTH;
  const h = VU_HEIGHT;
  ctx.setTransform(VU_SCALE, 0, 0, VU_SCALE, 0, 0);

  // Warm backlit dial glass: cream centre, amber falloff at the edges.
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.36, 18, w * 0.5, h * 0.5, w * 0.62);
  glow.addColorStop(0, '#f0e1c0');
  glow.addColorStop(0.55, '#e2cda2');
  glow.addColorStop(0.86, '#b9965f');
  glow.addColorStop(1, '#74572f');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Paper grain and faint age mottling under the printed scale.
  const tile = getPaperTile();
  if (tile && typeof ctx.createPattern === 'function') {
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // Dial lettering.
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#241a0f';
  ctx.font = `700 34px ${SERIF_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('ВЕРСТА', VU_CX, 34);
  ctx.font = `600 11px ${UI_FONT}`;
  ctx.fillStyle = '#4b371d';
  ctx.fillText('И Н Д И К А Т О Р   У Р О В Н Я', VU_CX, 57);
  ctx.font = `700 17px ${UI_FONT}`;
  ctx.fillStyle = '#46341c';
  ctx.textAlign = 'left';
  ctx.fillText('VU', 30, 32);
  ctx.textAlign = 'right';
  ctx.fillText('СТЕРЕО', w - 30, 32);

  // Hairline rule between header and scale.
  ctx.strokeStyle = 'rgba(46, 32, 16, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(26, 68);
  ctx.lineTo(w - 26, 68);
  ctx.stroke();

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

  // Fine secondary tick comb between the labelled marks.
  ctx.strokeStyle = 'rgba(46, 32, 16, 0.55)';
  ctx.lineWidth = 1.6;
  for (let db = -38; db <= 0; db += 1) {
    if (VU_TICKS.some((tick) => Math.abs(tick.db - db) < 0.5)) {
      continue;
    }
    const angle = vuAngleForDb(db);
    const inner = vuPoint(angle, VU_RADIUS - 10);
    const outer = vuPoint(angle, VU_RADIUS);
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(outer.x, outer.y);
    ctx.stroke();
  }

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
      ctx.font = `700 ${tick.label === '0' ? 52 : 44}px ${SERIF_FONT}`;
      ctx.fillStyle = overload ? '#841d10' : '#241a0f';
      ctx.textAlign = 'center';
      ctx.fillText(tick.label, labelPoint.x, labelPoint.y + 4);
    }
  }

  // Scale captions set into the lower arc.
  ctx.font = `700 12px ${UI_FONT}`;
  ctx.fillStyle = '#7a2415';
  ctx.textAlign = 'center';
  ctx.fillText('+3', VU_CX + 106, 150);
  ctx.fillStyle = 'rgba(56, 40, 20, 0.7)';
  ctx.fillText('dB', VU_CX, 174);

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
  vignette.addColorStop(1, 'rgba(20, 12, 4, 0.34)');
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

  // Brushed aluminium trim: front lip and slim side bindings.
  const trimGeometry = createRoundedBox(PLINTH_WIDTH - 0.13, 0.008, 0.02, 0.003, 2);
  applyBoxUVs(trimGeometry, 0.4);
  const deckTrim = new Mesh(trimGeometry, materials.brushedAluminum);
  deckTrim.position.set(0, DECK_TOP + 0.002, 0.912);
  deckTrim.castShadow = true;
  deckTrim.receiveShadow = true;
  staticGroup.add(deckTrim);
  for (const side of [-1, 1]) {
    const sideTrimGeometry = createRoundedBox(0.01, 0.004, DECK_DEPTH - 0.09, 0.002, 2);
    applyBoxUVs(sideTrimGeometry, 0.4);
    const sideTrim = new Mesh(sideTrimGeometry, materials.brushedAluminum);
    sideTrim.position.set(side * (DECK_WIDTH / 2 - 0.012), DECK_TOP + 0.001, 0.05);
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
