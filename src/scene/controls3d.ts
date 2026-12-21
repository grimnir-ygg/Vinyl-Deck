import { Plane, Raycaster, Vector2, Vector3, type Object3D, type PerspectiveCamera } from 'three';

import {
  DECK_TOP,
  PROGRESS_LENGTH,
  PROGRESS_X_MIN,
  TONEARM_PIVOT_Y,
  collectInteractiveMeshes,
  type ControlId,
  type PlayerBuild,
  type SceneView,
} from '../players/base';
import {
  TONEARM_ANGLES,
  TONEARM_PIVOT_X,
  TONEARM_PIVOT_Z,
  progressForTonearmAngle,
} from './tonearm';
import type { PlayerCommand } from '../types/player';
import { clamp, clamp01 } from '../utils/math';

export interface ControlsCallbacks {
  command(command: PlayerCommand): void;
  seekRatio(ratio: number): void;
  seekBy(deltaSeconds: number): void;
  setVolume(volume: number): void;
  toggleRpm(): void;
  toggleMotor(): void;
  needleDrop(ratio: number): void;
}

export interface ControlsContext {
  camera: PerspectiveCamera;
  player: PlayerBuild;
  view: SceneView;
}

export interface Controls3D {
  /** Supplies the camera, active player and latest view for hit testing. */
  setContext(context: ControlsContext | null): void;
  /** Aborts any drag and clears hover state (used on player switch/dispose). */
  reset(): void;
  dispose(): void;
}

type DragState =
  | { kind: 'button'; pointerId: number }
  | { kind: 'lever'; pointerId: number; startY: number; fired: boolean }
  | { kind: 'knob'; pointerId: number; startY: number; startVolume: number }
  | { kind: 'progress'; pointerId: number }
  | { kind: 'tonearm'; pointerId: number; ratio: number | null };

const GROOVE_TOP_Y = DECK_TOP + 0.03;
const LEVER_DRAG_THRESHOLD_PX = 26;
const KNOB_DRAG_RANGE_PX = 160;
const VOLUME_WHEEL_STEP = 0.05;
const SEEK_WHEEL_STEP_S = 5;

function cursorForControl(control: ControlId): string {
  switch (control) {
    case 'tonearm':
      return 'grab';
    case 'volume':
      return 'ns-resize';
    default:
      return 'pointer';
  }
}

function cursorForDrag(drag: DragState): string {
  switch (drag.kind) {
    case 'tonearm':
      return 'grabbing';
    case 'knob':
      return 'ns-resize';
    case 'progress':
      return 'ew-resize';
    case 'lever':
      return 'grabbing';
    default:
      return 'pointer';
  }
}

function controlOf(object: Object3D): ControlId | null {
  let current: Object3D | null = object;
  while (current) {
    const id = current.userData.vinylControl;
    if (typeof id === 'string') {
      return id as ControlId;
    }
    current = current.parent;
  }
  return null;
}

/**
 * Direct 3D manipulation: every control is picked with a raycast against
 * invisible hit volumes registered by the active player. No HTML overlays take
 * part in interaction.
 */
export function createControls3d(
  canvas: HTMLCanvasElement,
  callbacks: ControlsCallbacks,
): Controls3D {
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const plane = new Plane(new Vector3(0, 1, 0), 0);
  const planeHit = new Vector3();
  const rect = { left: 0, top: 0, width: 1, height: 1 };

  let context: ControlsContext | null = null;
  let hoverId: ControlId | null = null;
  let drag: DragState | null = null;
  let disposed = false;

  const measure = (): void => {
    const bounds = canvas.getBoundingClientRect();
    rect.left = bounds.left;
    rect.top = bounds.top;
    rect.width = Math.max(1, bounds.width);
    rect.height = Math.max(1, bounds.height);
  };

  const setRayFromClient = (clientX: number, clientY: number): boolean => {
    if (!context) {
      return false;
    }
    measure();
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    context.camera.updateMatrixWorld();
    raycaster.setFromCamera(pointerNdc, context.camera);
    return true;
  };

  const pick = (clientX: number, clientY: number): ControlId | null => {
    if (!context || !setRayFromClient(clientX, clientY)) {
      return null;
    }
    const meshes = collectInteractiveMeshes(context.player.refs);
    if (meshes.length === 0) {
      return null;
    }
    const hits = raycaster.intersectObjects(meshes, true);
    for (const hit of hits) {
      const id = controlOf(hit.object);
      if (id) {
        return id;
      }
    }
    return null;
  };

  const intersectHorizontalPlane = (
    y: number,
    clientX: number,
    clientY: number,
  ): Vector3 | null => {
    if (!context || !setRayFromClient(clientX, clientY)) {
      return null;
    }
    plane.constant = -y;
    const hit = raycaster.ray.intersectPlane(plane, planeHit);
    return hit ? planeHit : null;
  };

  const pointerRatio = (clientX: number, clientY: number): number | null => {
    const hit = intersectHorizontalPlane(GROOVE_TOP_Y, clientX, clientY);
    if (!hit) {
      return null;
    }
    return clamp01((hit.x - PROGRESS_X_MIN) / PROGRESS_LENGTH);
  };

  const tonearmAngleAt = (clientX: number, clientY: number): number | null => {
    const hit = intersectHorizontalPlane(TONEARM_PIVOT_Y, clientX, clientY);
    if (!hit) {
      return null;
    }
    return Math.atan2(-(hit.z - TONEARM_PIVOT_Z), hit.x - TONEARM_PIVOT_X);
  };

  const applyHover = (next: ControlId | null): void => {
    if (next === hoverId) {
      return;
    }
    hoverId = next;
    context?.player.setHover(next);
  };

  const updateCursor = (): void => {
    if (drag) {
      canvas.style.cursor = cursorForDrag(drag);
      return;
    }
    if (hoverId) {
      canvas.style.cursor = cursorForControl(hoverId);
      return;
    }
    canvas.style.cursor = '';
  };

  const capture = (pointerId: number): void => {
    try {
      if (!canvas.hasPointerCapture(pointerId)) {
        canvas.setPointerCapture(pointerId);
      }
    } catch {
      // Pointer capture is best-effort (synthetic events have no active pointer).
    }
  };

  const releaseCapture = (pointerId: number): void => {
    try {
      if (canvas.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore: the pointer may already be gone.
    }
  };

  const finishDrag = (cancelled: boolean): void => {
    if (!drag) {
      return;
    }
    const finished = drag;
    drag = null;
    releaseCapture(finished.pointerId);

    if (finished.kind === 'tonearm') {
      const player = context?.player;
      if (player) {
        if (cancelled) {
          player.tonearm.cueToRest();
        } else {
          const hasTrack = Boolean(context?.view.track);
          player.tonearm.release(finished.ratio, hasTrack);
          if (finished.ratio !== null) {
            // Even without a loaded track the app is told about the drop, so it
            // can explain why nothing started playing.
            callbacks.needleDrop(finished.ratio);
          }
        }
      }
    } else if (finished.kind === 'lever' && !cancelled && !finished.fired) {
      callbacks.toggleMotor();
      context?.player.press('motor');
    }
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (disposed || !context || drag) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const control = pick(event.clientX, event.clientY);
    if (!control) {
      return;
    }
    const player = context.player;
    const pointerId = event.pointerId;

    switch (control) {
      case 'play-pause':
      case 'next':
      case 'prev':
      case 'stop':
      case 'mute': {
        event.preventDefault();
        drag = { kind: 'button', pointerId };
        capture(pointerId);
        callbacks.command(control);
        player.press(control);
        updateCursor();
        break;
      }
      case 'rpm': {
        event.preventDefault();
        drag = { kind: 'button', pointerId };
        capture(pointerId);
        callbacks.toggleRpm();
        player.press('rpm');
        updateCursor();
        break;
      }
      case 'motor': {
        event.preventDefault();
        drag = { kind: 'lever', pointerId, startY: event.clientY, fired: false };
        capture(pointerId);
        updateCursor();
        break;
      }
      case 'volume': {
        event.preventDefault();
        drag = {
          kind: 'knob',
          pointerId,
          startY: event.clientY,
          startVolume: context.view.volume,
        };
        capture(pointerId);
        updateCursor();
        break;
      }
      case 'progress': {
        event.preventDefault();
        drag = { kind: 'progress', pointerId };
        capture(pointerId);
        applyHover(null);
        const ratio = pointerRatio(event.clientX, event.clientY);
        if (ratio !== null) {
          callbacks.seekRatio(ratio);
        }
        updateCursor();
        break;
      }
      case 'tonearm': {
        event.preventDefault();
        drag = { kind: 'tonearm', pointerId, ratio: null };
        capture(pointerId);
        player.tonearm.beginDrag();
        updateCursor();
        break;
      }
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (disposed || !context) {
      return;
    }

    if (drag) {
      if (event.pointerId !== drag.pointerId) {
        return;
      }
      switch (drag.kind) {
        case 'tonearm': {
          const rawAngle = tonearmAngleAt(event.clientX, event.clientY);
          if (rawAngle === null) {
            break;
          }
          const player = context.player;
          player.tonearm.drag(rawAngle);
          const clamped = clamp(rawAngle, TONEARM_ANGLES.grooveEnd, TONEARM_ANGLES.rest);
          drag.ratio =
            clamped <= TONEARM_ANGLES.grooveStart + 1e-4 ? progressForTonearmAngle(clamped) : null;
          break;
        }
        case 'knob': {
          const delta = (drag.startY - event.clientY) / KNOB_DRAG_RANGE_PX;
          const next = clamp01(drag.startVolume + delta);
          if (Math.abs(next - context.view.volume) > 0.0005) {
            callbacks.setVolume(Math.round(next * 1000) / 1000);
          }
          break;
        }
        case 'progress': {
          const ratio = pointerRatio(event.clientX, event.clientY);
          if (ratio !== null) {
            callbacks.seekRatio(ratio);
          }
          break;
        }
        case 'lever': {
          if (!drag.fired && Math.abs(event.clientY - drag.startY) > LEVER_DRAG_THRESHOLD_PX) {
            drag.fired = true;
            callbacks.toggleMotor();
            context.player.press('motor');
          }
          break;
        }
        case 'button':
          break;
      }
      return;
    }

    applyHover(pick(event.clientX, event.clientY));
    updateCursor();
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (disposed || !drag || event.pointerId !== drag.pointerId) {
      return;
    }
    finishDrag(false);
    updateCursor();
    applyHover(pick(event.clientX, event.clientY));
    updateCursor();
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    finishDrag(true);
    applyHover(null);
    updateCursor();
  };

  const onPointerLeave = (): void => {
    if (drag) {
      return;
    }
    applyHover(null);
    updateCursor();
  };

  const onWheel = (event: WheelEvent): void => {
    if (disposed || !context) {
      return;
    }
    const control = pick(event.clientX, event.clientY);
    if (control === 'volume') {
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : -1;
      callbacks.setVolume(
        clamp01(Math.round((context.view.volume + direction * VOLUME_WHEEL_STEP) * 1000) / 1000),
      );
    } else if (control === 'progress') {
      event.preventDefault();
      callbacks.seekBy(event.deltaY < 0 ? SEEK_WHEEL_STEP_S : -SEEK_WHEEL_STEP_S);
    }
  };

  const onLostCapture = (event: PointerEvent): void => {
    // A capture can also be lost during a normal pointerup, after finishDrag
    // has already cleared the state; only an in-flight drag is cancelled here.
    if (drag && drag.pointerId === event.pointerId) {
      finishDrag(true);
      applyHover(null);
      updateCursor();
    }
  };

  const onContextMenu = (event: Event): void => {
    if (drag) {
      event.preventDefault();
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('lostpointercapture', onLostCapture);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);

  return {
    setContext(next) {
      const previous = context?.player ?? null;
      if (next === context) {
        return;
      }
      if (previous && previous !== next?.player) {
        previous.setHover(null);
        hoverId = null;
      }
      context = next;
    },
    reset() {
      if (drag) {
        finishDrag(true);
      }
      applyHover(null);
      updateCursor();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      if (drag) {
        finishDrag(true);
      }
      context?.player.setHover(null);
      hoverId = null;
      drag = null;
      context = null;
      canvas.style.cursor = '';
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('lostpointercapture', onLostCapture);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
    },
  };
}
