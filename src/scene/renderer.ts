import {
  Color,
  Fog,
  HalfFloatType,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import gsap from 'gsap';
import {
  BlendFunction,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SelectiveBloomEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';

import { buildPlayers, type PlayerMap } from '../players/factory';
import {
  MAX_DT,
  type CameraPose,
  type ControlId,
  type PlayerBuild,
  type SceneView,
} from '../players/base';
import { PLAYER_IDS, type PlayerCommand, type PlayerId } from '../types/player';
import { clamp } from '../utils/math';
import { createControls3d, type ControlsCallbacks } from './controls3d';
import { createEnvironment, createTable, type SceneEnvironment } from './environment';
import { FrameLimiter } from './frameLimiter';
import { createMaterials, type MaterialSet } from './materials';
import { getTextureSet } from './textureLib';

export interface SceneCallbacks extends ControlsCallbacks {
  command(command: PlayerCommand): void;
}

export interface SceneOptions {
  /** Player shown on the first frame. Defaults to `hifi`. */
  initialPlayer?: PlayerId;
  /** Log FPS/draw statistics once per second. Defaults to `import.meta.env.DEV`. */
  devMetrics?: boolean;
}

export interface SceneMetrics {
  fps: number;
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
}

export interface VinylScene {
  /** Switches the visible turntable. `instant` skips the camera fly-over. */
  setPlayer(id: PlayerId, instant?: boolean): void;
  getPlayer(): PlayerId;
  /**
   * Supplies the latest playback/app state. The scene runs its own animation
   * loop at the capped frame rate; `dt` is accepted for callers that keep a
   * frame delta but the renderer measures its own time.
   */
  update(dt: number, view: SceneView): void;
  /** Triggers the pressed-state animation of a hardware control. */
  press(controlId: ControlId): void;
  getMetrics(): SceneMetrics;
  dispose(): void;
}

interface PoseValues {
  px: number;
  py: number;
  pz: number;
  tx: number;
  ty: number;
  tz: number;
  fov: number;
}

function poseValues(pose: CameraPose): PoseValues {
  return {
    px: pose.position[0],
    py: pose.position[1],
    pz: pose.position[2],
    tx: pose.target[0],
    ty: pose.target[1],
    tz: pose.target[2],
    fov: pose.fov,
  };
}

const BLOOM = {
  blendFunction: BlendFunction.SCREEN,
  luminanceThreshold: 0.85,
  luminanceSmoothing: 0.3,
  intensity: 0.5,
  mipmapBlur: true,
  radius: 0.35,
  levels: 6,
} as const;

const MSAA_SAMPLES = 4;
const TONE_MAPPING_EXPOSURE = 1.18;

const CAMERA_FLY_SECONDS = 0.62;
const SNAPSHOT_FADE_SECONDS = 0.42;

/**
 * Builds the WebGL presentation layer: renderer, post-processing, lighting
 * environment, all three turntables, direct 3D controls, camera moves and the
 * frame-capped render loop.
 */
export function createScene(
  canvas: HTMLCanvasElement,
  callbacks: SceneCallbacks,
  options: SceneOptions = {},
): VinylScene {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false, // SMAA runs in the post-processing chain instead.
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  // three r187 folded the former PCFSoftShadowMap into PCFShadowMap; softness
  // now comes from the light's shadow.radius (see lighting.ts).
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NoToneMapping; // ACES Filmic is applied by the composer.
  renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.info.autoReset = false;

  const scene = new Scene();
  const backdrop = new Color(0x07080a);
  scene.background = backdrop;
  scene.fog = new Fog(0x07080a, 4.8, 10.2);

  const camera = new PerspectiveCamera(30, 1, 0.1, 60);

  const environment: SceneEnvironment = createEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.85;

  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const materials: MaterialSet = createMaterials(anisotropy, getTextureSet(anisotropy));
  const table = createTable(materials);
  scene.add(table);

  const players: PlayerMap = buildPlayers(materials);
  for (const id of PLAYER_IDS) {
    scene.add(players[id].root);
  }

  let activeId: PlayerId = options.initialPlayer ?? 'hifi';
  let active: PlayerBuild = players[activeId];
  active.root.visible = true;
  scene.environment = environment.setStyle(activeId);

  // --- Post-processing: MSAA 4× (SMAA fallback), selective bloom, ACES ------
  let composer: EffectComposer;
  try {
    composer = new EffectComposer(renderer, {
      frameBufferType: HalfFloatType,
      multisampling: MSAA_SAMPLES,
    });
  } catch {
    composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType });
  }
  const useSmaa = composer.multisampling === 0;
  const renderPass = new RenderPass(scene, camera);
  const bloom = new SelectiveBloomEffect(scene, camera, { ...BLOOM });
  const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
  const vignette = new VignetteEffect({ offset: 0.55, darkness: 0.2 });
  const gradePass = new EffectPass(camera, bloom, toneMapping, vignette);
  composer.addPass(renderPass);
  composer.addPass(gradePass);
  if (useSmaa) {
    composer.addPass(new EffectPass(camera, new SMAAEffect()));
  }

  const applyBloomSelection = (player: PlayerBuild): void => {
    bloom.selection.clear();
    bloom.selection.set(player.refs.bloom);
  };
  applyBloomSelection(active);

  // --- Camera pose & transitions ---------------------------------------------
  const pose: PoseValues = { ...poseValues(active.camera) };
  let cameraTween: ReturnType<typeof gsap.to> | null = null;
  let fadeTween: ReturnType<typeof gsap.to> | null = null;

  const applyPose = (): void => {
    camera.position.set(pose.px, pose.py, pose.pz);
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(pose.tx, pose.ty, pose.tz);
  };
  applyPose();

  const flyTo = (target: CameraPose, instant: boolean): void => {
    if (cameraTween) {
      cameraTween.kill();
      cameraTween = null;
    }
    const destination = poseValues(target);
    if (instant) {
      Object.assign(pose, destination);
      applyPose();
      return;
    }
    cameraTween = gsap.to(pose, {
      ...destination,
      duration: CAMERA_FLY_SECONDS,
      ease: 'power2.inOut',
      overwrite: true,
      onUpdate: applyPose,
      onComplete: () => {
        cameraTween = null;
      },
    });
  };

  // --- Snapshot crossfade overlay --------------------------------------------
  const host = canvas.parentElement ?? canvas;
  let overlay: HTMLCanvasElement | null = null;
  let overlayCtx: CanvasRenderingContext2D | null = null;

  if (typeof document !== 'undefined') {
    overlay = document.createElement('canvas');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.dataset.vinylOverlay = 'true';
    overlay.style.position = 'absolute';
    overlay.style.left = '0';
    overlay.style.top = '0';
    overlay.style.width = '100%';
    overlay.style.height = '100%';
    overlay.style.pointerEvents = 'none';
    overlay.style.opacity = '0';
    overlay.style.zIndex = '2';
    if (typeof getComputedStyle === 'function' && getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    host.appendChild(overlay);
    overlayCtx = overlay.getContext('2d');
  }

  const hideOverlay = (): void => {
    if (fadeTween) {
      fadeTween.kill();
      fadeTween = null;
    }
    if (overlay) {
      overlay.style.opacity = '0';
    }
  };

  const startCrossfade = (): void => {
    if (!overlay || !overlayCtx) {
      return;
    }
    const width = canvas.width;
    const height = canvas.height;
    if (width === 0 || height === 0) {
      return;
    }
    if (overlay.width !== width) {
      overlay.width = width;
    }
    if (overlay.height !== height) {
      overlay.height = height;
    }
    overlayCtx.clearRect(0, 0, width, height);
    try {
      overlayCtx.drawImage(canvas, 0, 0);
    } catch {
      hideOverlay();
      return;
    }
    overlay.style.opacity = '1';
    if (fadeTween) {
      fadeTween.kill();
    }
    fadeTween = gsap.to(overlay.style, {
      opacity: 0,
      duration: SNAPSHOT_FADE_SECONDS,
      delay: 0.05,
      ease: 'power1.out',
      onComplete: () => {
        fadeTween = null;
        if (overlay) {
          overlay.style.opacity = '0';
        }
      },
    });
  };

  // --- State -----------------------------------------------------------------
  let disposed = false;
  let latestView: SceneView | null = null;
  const limiter = new FrameLimiter(60);
  const metrics: SceneMetrics = {
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    pixelRatio: Math.min(Math.max(window.devicePixelRatio || 1, 1), 2),
  };
  let metricFrames = 0;
  let metricElapsed = 0;
  const devMetrics = options.devMetrics ?? Boolean(import.meta.env.DEV);

  // --- Controls ----------------------------------------------------------------
  const controls = createControls3d(canvas, callbacks);

  // --- Sizing ------------------------------------------------------------------
  const resize = (): void => {
    if (disposed) {
      return;
    }
    const width = Math.max(
      1,
      Math.round(host.clientWidth || canvas.clientWidth || window.innerWidth || 1),
    );
    const height = Math.max(
      1,
      Math.round(host.clientHeight || canvas.clientHeight || window.innerHeight || 1),
    );
    const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    renderer.setPixelRatio(ratio);
    composer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    metrics.pixelRatio = ratio;
  };

  // --- Rendering ---------------------------------------------------------------
  const renderOnce = (dt: number): void => {
    if (!latestView) {
      return;
    }
    controls.setContext({ camera, player: active, view: latestView });
    active.update(latestView, dt);
    renderer.info.reset();
    composer.render(dt);
  };

  let rafId = 0;
  let lastRenderedAt = performance.now();

  const tick = (now: number): void => {
    if (disposed) {
      return;
    }
    rafId = window.requestAnimationFrame(tick);

    if (typeof document !== 'undefined' && document.hidden) {
      limiter.reset();
      lastRenderedAt = now;
      return;
    }
    if (!latestView) {
      lastRenderedAt = now;
      return;
    }
    if (!limiter.consume(now)) {
      return;
    }

    const dt = clamp((now - lastRenderedAt) / 1000, 0, MAX_DT);
    lastRenderedAt = now;
    renderOnce(dt);

    metricFrames += 1;
    metricElapsed += dt;
    if (metricElapsed >= 1) {
      metrics.fps = Math.round((metricFrames / metricElapsed) * 10) / 10;
      metrics.drawCalls = renderer.info.render.calls;
      metrics.triangles = renderer.info.render.triangles;
      metricFrames = 0;
      metricElapsed = 0;
      if (devMetrics) {
        console.debug(
          `[Vinyl Deck scene] ${metrics.fps} fps · ${metrics.drawCalls} draws · ${metrics.triangles} tris`,
        );
      }
    }
  };

  const setPlayer = (id: PlayerId, instant = false): void => {
    if (disposed || id === activeId) {
      return;
    }
    const reduced = Boolean(latestView?.reducedMotion);
    const animate = !instant && !reduced && overlay !== null;

    if (active.root.visible && animate) {
      // Render a fresh frame so the snapshot always reflects the outgoing deck.
      renderOnce(0);
      startCrossfade();
    } else {
      hideOverlay();
    }

    controls.reset();
    active.setHover(null);
    active.root.visible = false;

    activeId = id;
    active = players[id];
    active.root.visible = true;
    scene.environment = environment.setStyle(id);
    applyBloomSelection(active);

    if (latestView) {
      active.update(latestView, 0);
      controls.setContext({ camera, player: active, view: latestView });
    }
    flyTo(active.camera, instant || reduced);
  };

  const update = (_dt: number, view: SceneView): void => {
    if (disposed) {
      return;
    }
    latestView = view;
    if (view.fpsCap !== limiter.cap) {
      limiter.setCap(view.fpsCap);
    }
    controls.setContext({ camera, player: active, view });
  };

  const press = (controlId: ControlId): void => {
    if (!disposed) {
      active.press(controlId);
    }
  };

  const getMetrics = (): SceneMetrics => ({
    fps: metrics.fps,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    pixelRatio: renderer.getPixelRatio(),
  });

  // --- Listeners -----------------------------------------------------------------
  const onWindowResize = (): void => {
    resize();
  };
  const onVisibility = (): void => {
    if (!document.hidden) {
      limiter.reset();
      lastRenderedAt = performance.now();
      resize();
    }
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(host);
  }
  window.addEventListener('resize', onWindowResize);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  resize();
  rafId = window.requestAnimationFrame(tick);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    window.cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    resizeObserver = null;
    window.removeEventListener('resize', onWindowResize);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }

    hideOverlay();
    if (cameraTween) {
      cameraTween.kill();
      cameraTween = null;
    }
    if (fadeTween) {
      fadeTween.kill();
      fadeTween = null;
    }
    overlay?.remove();
    overlay = null;
    overlayCtx = null;

    controls.dispose();
    for (const id of PLAYER_IDS) {
      players[id].dispose();
    }
    scene.remove(table);
    table.geometry.dispose();
    scene.environment = null;
    environment.dispose();
    materials.dispose();
    scene.clear();
    composer.dispose();
    renderer.dispose();
  };

  return { setPlayer, getPlayer: () => activeId, update, press, getMetrics, dispose };
}
