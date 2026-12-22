import { effect } from '@preact/signals';
import { invoke } from '@tauri-apps/api/core';
import type { Store } from '@tauri-apps/plugin-store';
import { h, render } from 'preact';

import { AudioEngine, setupFirstGesture, type EngineEvent } from './audio/engine';
import {
  createDemoTrack,
  importAudioFiles,
  loadTrackSource,
  revokeTrackUrls,
  type ImportOutcome,
  type PlaybackSource,
} from './audio/library';
import { ShuffleBag, moveItem, nextIndex, prevIndex } from './audio/playlist';
import type { SceneView } from './players/base';
import { createScene, type SceneCallbacks, type VinylScene } from './scene/renderer';
import { preloadSceneTextures } from './scene/textureLib';
import {
  activePlayer,
  applySettings,
  audioLevel,
  autoplayBlocked,
  currentIndex,
  currentTime,
  currentTrack,
  dropActive,
  duration,
  fpsCap,
  getPersistedSettings,
  isPlaying,
  lastTrackPath,
  muted,
  panel,
  progress,
  pushToast,
  reducedMotion,
  restored,
  rpm,
  shuffle,
  tracks,
  uiSounds,
  volume,
} from './state/store';
import {
  createPersist,
  loadSettings,
  type PersistController,
  type Settings,
  type SettingsAdapter,
} from './state/persist';
import {
  FPS_CAPS,
  isPlayerId,
  type FpsCap,
  type PlayerCommand,
  type PlayerId,
} from './types/player';
import type { Track } from './types/track';
import { isTauriRuntime, prefersReducedMotion } from './utils/dom';
import { clamp, clamp01 } from './utils/math';
import { AccessibilityLayer } from './ui/Overlay';
import { PanelHost } from './ui/PanelHost';
import { ToastStack } from './ui/Toast';
import type { UiActions } from './ui/types';

const SETTINGS_STORE_FILE = 'settings.json';
const SETTINGS_STORE_KEY = 'settings';
const BROWSER_STORAGE_KEY = 'vinyl-deck:settings';
const SAVE_DEBOUNCE_MS = 350;
const LEVEL_POLL_MS = 90;
const SEEK_KEY_STEP_SECONDS = 5;
const VOLUME_KEY_STEP = 0.05;
const TOAST_INFO_TTL_MS = 4500;

const TEMPLATE = `
<div class="app-shell">
  <header class="app-bar">
    <div class="app-brand">
      <span class="app-brand__mark" aria-hidden="true"></span>
      <h1 class="app-brand__name">Vinyl Deck</h1>
    </div>
    <p class="app-now" id="app-now">Трек не выбран</p>
    <nav class="app-tabs" aria-label="Боковые панели">
      <button type="button" class="app-tab" data-panel="playlist" aria-pressed="false">Плейлист</button>
      <button type="button" class="app-tab" data-panel="settings" aria-pressed="false">Настройки</button>
    </nav>
  </header>
  <main class="stage" id="stage">
    <canvas id="scene" aria-hidden="true"></canvas>
    <div class="stage-loading" id="stage-loading">
      <p class="stage-loading__text">Загрузка сцены…</p>
    </div>
    <div class="stage-error" id="stage-error" hidden>
      <p class="stage-error__title">3D-сцена недоступна</p>
      <p class="stage-error__text">WebGL не запустился. Звук, плейлист и управление с клавиатуры продолжают работать.</p>
    </div>
    <div class="drop-hint" id="drop-hint" hidden>Отпустите, чтобы добавить аудиофайлы</div>
    <aside class="panel-host" id="panel-host"></aside>
    <div class="toast-host" id="toast-host"></div>
    <div class="a11y-host" id="a11y-host"></div>
    <p class="sr-only" id="live-region" aria-live="polite"></p>
    <input class="sr-only" id="file-input" type="file" multiple accept=".mp3,.wav,.ogg,.flac,audio/mpeg,audio/wav,audio/ogg,audio/flac" tabindex="-1" aria-hidden="true" />
    <input class="sr-only" id="folder-input" type="file" multiple webkitdirectory tabindex="-1" aria-hidden="true" />
  </main>
</div>
`;

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Vinyl Deck: не найден элемент ${selector}`);
  }
  return element;
}

function fpsFromNumber(value: number): FpsCap | null {
  for (const cap of FPS_CAPS) {
    if (cap === value) {
      return cap;
    }
  }
  return null;
}

function trackPath(track: Track | null): string | null {
  return track && track.source.kind === 'file' ? track.source.path : null;
}

async function createTauriSettingsAdapter(): Promise<SettingsAdapter> {
  const { load } = await import('@tauri-apps/plugin-store');
  let storePromise: Promise<Store> | null = null;
  const store = (): Promise<Store> => {
    storePromise ??= load(SETTINGS_STORE_FILE, { autoSave: false });
    return storePromise;
  };

  return {
    async load(): Promise<unknown> {
      const instance = await store();
      return instance.get<unknown>(SETTINGS_STORE_KEY);
    },
    async save(settings: Settings): Promise<void> {
      const instance = await store();
      await instance.set(SETTINGS_STORE_KEY, settings);
      await instance.save();
    },
  };
}

function createBrowserSettingsAdapter(): SettingsAdapter {
  return {
    async load(): Promise<unknown> {
      const raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
      return raw === null ? null : (JSON.parse(raw) as unknown);
    },
    async save(settings: Settings): Promise<void> {
      window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(settings));
    },
  };
}

class AppController {
  private readonly canvas: HTMLCanvasElement;
  private readonly fileInput: HTMLInputElement;
  private readonly folderInput: HTMLInputElement;
  private readonly panelHost: HTMLElement;
  private readonly toastHost: HTMLElement;
  private readonly a11yHost: HTMLElement;
  private readonly nowPlaying: HTMLElement;
  private readonly liveRegion: HTMLElement;
  private readonly dropHint: HTMLElement;
  private readonly stageError: HTMLElement;
  private readonly stageLoading: HTMLElement;
  private readonly tabs: HTMLButtonElement[];

  private readonly engine: AudioEngine;
  private readonly persist: PersistController;
  private readonly actions: UiActions;
  private readonly scene: VinylScene | null;
  private readonly disposers: Array<() => void> = [];
  private readonly unsubscribeEngine: () => void;
  private readonly gestureCleanup: () => void;

  private currentSource: PlaybackSource | null = null;
  private loadedTrackId: string | null = null;
  private loadToken = 0;
  private shuffleBag = new ShuffleBag(0);
  private shuffleLength = 0;
  private levelTimer = 0;
  private disposed = false;

  private readonly sceneCallbacks: SceneCallbacks = {
    command: (command) => this.command(command),
    seekRatio: (ratio) => this.seekRatio(ratio),
    seekBy: (delta) => this.seekBy(delta),
    setVolume: (value) => this.setVolume(value),
    toggleRpm: () => this.toggleRpm(),
    toggleMotor: () => this.toggleMotor(),
    needleDrop: (ratio) => this.needleDrop(ratio),
  };

  private readonly onEngineEvent = (event: EngineEvent): void => {
    switch (event.type) {
      case 'state': {
        isPlaying.value = event.state.playing;
        if (event.state.playing) {
          autoplayBlocked.value = false;
        }
        if (event.state.duration > 0) {
          duration.value = event.state.duration;
        }
        break;
      }
      case 'time': {
        if (event.duration > 0) {
          duration.value = event.duration;
        }
        currentTime.value = event.currentTime;
        break;
      }
      case 'ended': {
        this.handleEnded();
        break;
      }
      case 'error': {
        pushToast(event.message, 'error');
        isPlaying.value = false;
        break;
      }
      case 'autoplay-blocked': {
        autoplayBlocked.value = true;
        pushToast('Автозапуск заблокирован. Нажмите «Воспроизведение» на проигрывателе.', 'info');
        break;
      }
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const element = event.target instanceof HTMLElement ? event.target : null;

    // Escape closes a panel even when focus sits on a checkbox inside it.
    if (event.key === 'Escape' && panel.value !== 'none') {
      if (!event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        panel.value = 'none';
      }
      return;
    }

    if (element) {
      const tag = element.tagName;
      if (element.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }
    }
    if (event.altKey || event.metaKey) {
      return;
    }
    if (event.ctrlKey) {
      if (event.key.toLowerCase() === 'o' && !event.shiftKey) {
        event.preventDefault();
        void this.importFiles();
      }
      return;
    }
    // Space and Enter belong to a focused button or link rather than to the
    // global transport shortcut.
    if (
      (event.key === ' ' || event.key === 'Enter') &&
      element?.closest('button, a, [role="button"]')
    ) {
      return;
    }

    switch (event.key) {
      case ' ':
        event.preventDefault();
        this.command('play-pause');
        break;
      case 'ArrowLeft':
        event.preventDefault();
        this.seekBy(-SEEK_KEY_STEP_SECONDS);
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.seekBy(SEEK_KEY_STEP_SECONDS);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.setVolume(volume.value + VOLUME_KEY_STEP);
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.setVolume(volume.value - VOLUME_KEY_STEP);
        break;
      case ',':
        this.command('prev');
        break;
      case '.':
        this.command('next');
        break;
      case 'm':
      case 'M':
        this.command('mute');
        break;
      case 'r':
      case 'R':
        this.toggleRpm();
        break;
      case '1':
        this.selectPlayer('hifi');
        break;
      case '2':
        this.selectPlayer('dj');
        break;
      case '3':
        this.selectPlayer('soviet');
        break;
      default:
        break;
    }
  };

  private readonly onFileInputChange = (): void => {
    const files = Array.from(this.fileInput.files ?? []);
    this.fileInput.value = '';
    if (files.length > 0) {
      void this.importFileList(files);
    }
  };

  private readonly onFolderInputChange = (): void => {
    const files = Array.from(this.folderInput.files ?? []);
    this.folderInput.value = '';
    if (files.length > 0) {
      void this.importFileList(files);
    }
  };

  private readonly onBeforeUnload = (): void => {
    void this.persist.flush().catch(() => undefined);
    this.dispose();
  };

  constructor(
    root: HTMLElement,
    adapter: SettingsAdapter,
    private readonly tauri: boolean,
    initialSettings: Settings,
    textureLoadFailed = false,
  ) {
    this.canvas = requireElement<HTMLCanvasElement>(root, '#scene');
    this.fileInput = requireElement<HTMLInputElement>(root, '#file-input');
    this.folderInput = requireElement<HTMLInputElement>(root, '#folder-input');
    this.panelHost = requireElement<HTMLElement>(root, '#panel-host');
    this.toastHost = requireElement<HTMLElement>(root, '#toast-host');
    this.a11yHost = requireElement<HTMLElement>(root, '#a11y-host');
    this.nowPlaying = requireElement<HTMLElement>(root, '#app-now');
    this.liveRegion = requireElement<HTMLElement>(root, '#live-region');
    this.dropHint = requireElement<HTMLElement>(root, '#drop-hint');
    this.stageError = requireElement<HTMLElement>(root, '#stage-error');
    this.stageLoading = requireElement<HTMLElement>(root, '#stage-loading');
    this.tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.app-tab'));

    this.engine = new AudioEngine({
      initialVolume: initialSettings.volume,
      initialRpm: initialSettings.rpm,
    });
    this.persist = createPersist(adapter, getPersistedSettings, SAVE_DEBOUNCE_MS, {
      onError: (error) => {
        console.error('[Vinyl Deck] не удалось сохранить настройки', error);
        pushToast('Не удалось сохранить настройки', 'error');
      },
    });

    if (textureLoadFailed) {
      this.scene = null;
      const errorText = this.stageError.querySelector<HTMLElement>('.stage-error__text');
      if (errorText) {
        errorText.textContent =
          'Не удалось загрузить текстуры сцены. Звук, плейлист и управление с клавиатуры продолжают работать.';
      }
      this.stageError.hidden = false;
    } else {
      try {
        this.scene = createScene(this.canvas, this.sceneCallbacks, {
          initialPlayer: initialSettings.activePlayer,
        });
      } catch (error) {
        console.error('[Vinyl Deck] 3D-сцена не запустилась', error);
        this.scene = null;
        this.stageError.hidden = false;
      }
    }
    this.stageLoading.hidden = true;

    this.actions = this.createActions();
    render(h(PanelHost, { actions: this.actions }), this.panelHost);
    render(h(ToastStack, {}), this.toastHost);
    render(h(AccessibilityLayer, { actions: this.actions }), this.a11yHost);
    this.disposers.push(() => render(null, this.panelHost));
    this.disposers.push(() => render(null, this.toastHost));
    this.disposers.push(() => render(null, this.a11yHost));

    this.setupReducedMotion();
    this.bindChrome();
    this.installEffects();

    this.unsubscribeEngine = this.engine.subscribe(this.onEngineEvent);
    this.disposers.push(() => this.unsubscribeEngine());
    this.gestureCleanup = setupFirstGesture(this.engine);
    this.disposers.push(() => this.gestureCleanup());

    this.levelTimer = window.setInterval(() => {
      if (this.disposed) {
        return;
      }
      const next = clamp01(this.engine.getLevel());
      if (Math.abs(next - audioLevel.value) > 0.006) {
        audioLevel.value = next;
      }
    }, LEVEL_POLL_MS);

    window.addEventListener('keydown', this.onKeyDown);
    this.disposers.push(() => window.removeEventListener('keydown', this.onKeyDown));
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  async start(settings: Settings): Promise<void> {
    // Saved paths can only be reopened inside the desktop shell; browser-only
    // tracks are intentionally not persisted.
    if (this.tauri && settings.playlist.length > 0) {
      try {
        const outcome = await importAudioFiles(settings.playlist);
        this.mergeOutcome(outcome, true);
      } catch (error) {
        console.error('[Vinyl Deck] не удалось восстановить плейлист', error);
        pushToast('Не удалось восстановить плейлист', 'error');
      }
    }

    if (tracks.value.length === 0) {
      tracks.value = [createDemoTrack()];
    }

    const list = tracks.value;
    let index = 0;
    if (settings.lastTrackPath !== null) {
      const found = list.findIndex(
        (track) => track.source.kind === 'file' && track.source.path === settings.lastTrackPath,
      );
      if (found >= 0) {
        index = found;
      }
    }
    const selected = list[index];
    if (selected) {
      currentIndex.value = index;
      lastTrackPath.value = trackPath(selected);
      duration.value = selected.durationSec;
      currentTime.value = 0;
      await this.ensureTrackLoaded(false);
    }

    if (this.tauri) {
      await this.bindNative();
    } else {
      this.bindBrowserDrop();
    }
    restored.value = true;
  }

  // --- Actions exposed to the HTML chrome and keyboard ------------------------

  private createActions(): UiActions {
    return {
      closePanel: () => {
        panel.value = 'none';
      },
      openPanel: (id) => {
        panel.value = id;
      },
      importFiles: () => {
        void this.importFiles();
      },
      importFolder: () => {
        void this.importFolder();
      },
      restoreDemo: () => this.restoreDemo(),
      playIndex: (index) => {
        void this.playIndex(index, true);
      },
      removeTrack: (index) => this.removeTrack(index),
      reorderTrack: (from, to) => this.reorderTrack(from, to),
      toggleShuffle: () => this.toggleShuffle(),
      setFpsCap: (cap) => this.setFpsCap(cap),
      toggleUiSounds: () => this.toggleUiSounds(),
      selectPlayer: (id) => this.selectPlayer(id),
      command: (command) => this.command(command),
      seekRatio: (ratio) => this.seekRatio(ratio),
      setVolume: (value) => this.setVolume(value),
      toggleRpm: () => this.toggleRpm(),
    };
  }

  private command(command: PlayerCommand): void {
    switch (command) {
      case 'play-pause':
        this.engine.playUiSound('click');
        void this.togglePlay();
        break;
      case 'next':
        this.engine.playUiSound('click');
        void this.step(1);
        break;
      case 'prev':
        this.engine.playUiSound('click');
        void this.step(-1);
        break;
      case 'stop':
        this.engine.playUiSound('click');
        this.stop();
        break;
      case 'mute':
        this.engine.playUiSound('click');
        this.toggleMute();
        break;
    }
  }

  private async togglePlay(): Promise<void> {
    if (tracks.value.length === 0) {
      pushToast('Плейлист пуст. Добавьте аудиофайлы.', 'info');
      return;
    }
    if (isPlaying.value) {
      this.engine.pause();
      return;
    }
    if (currentIndex.value < 0) {
      currentIndex.value = 0;
    }
    await this.ensureTrackLoaded(true);
  }

  private async step(direction: 1 | -1): Promise<void> {
    if (tracks.value.length === 0) {
      pushToast('Плейлист пуст. Добавьте аудиофайлы.', 'info');
      return;
    }
    const index = this.pickIndex(direction);
    if (index < 0) {
      return;
    }
    await this.playIndex(index, true);
  }

  private pickIndex(direction: 1 | -1): number {
    const length = tracks.value.length;
    if (length === 0) {
      return -1;
    }
    if (direction === 1 && shuffle.value) {
      if (this.shuffleLength !== length) {
        this.shuffleLength = length;
        this.shuffleBag = new ShuffleBag(length);
      }
      return this.shuffleBag.next(currentIndex.value);
    }
    return direction === 1
      ? nextIndex(currentIndex.value, length)
      : prevIndex(currentIndex.value, length);
  }

  private async playIndex(index: number, autoplay: boolean): Promise<void> {
    const track = tracks.value[index];
    if (!track) {
      return;
    }
    if (index !== currentIndex.value) {
      currentIndex.value = index;
      currentTime.value = 0;
      duration.value = track.durationSec;
    }
    lastTrackPath.value = trackPath(track);
    await this.ensureTrackLoaded(autoplay);
  }

  private async ensureTrackLoaded(autoplay: boolean): Promise<void> {
    const track = currentTrack.value;
    if (!track) {
      return;
    }
    if (this.loadedTrackId !== track.id) {
      const token = (this.loadToken += 1);
      let source: PlaybackSource;
      try {
        source = await loadTrackSource(track);
      } catch (error) {
        if (token === this.loadToken) {
          console.error('[Vinyl Deck] не удалось открыть трек', error);
          pushToast('Не удалось открыть аудиофайл', 'error');
          isPlaying.value = false;
        }
        return;
      }
      if (token !== this.loadToken) {
        source.release();
        return;
      }
      const previous = this.currentSource;
      this.currentSource = source;
      this.loadedTrackId = track.id;
      duration.value = source.durationSec > 0 ? source.durationSec : track.durationSec;
      currentTime.value = 0;
      await this.engine.load(source.url, track.durationSec);
      previous?.release();
    }
    if (autoplay) {
      await this.engine.play();
    }
  }

  private stop(): void {
    autoplayBlocked.value = false;
    this.engine.stop();
    isPlaying.value = false;
    currentTime.value = 0;
  }

  private toggleMute(): void {
    const next = !muted.value;
    muted.value = next;
    this.engine.setMuted(next);
  }

  private toggleRpm(): void {
    const next = rpm.value === 33 ? 45 : 33;
    rpm.value = next;
    this.engine.playUiSound('click');
    this.engine.setRpm(next);
  }

  private setVolume(value: number): void {
    const next = Math.round(clamp01(value) * 1000) / 1000;
    if (Math.abs(next - volume.value) < 1e-4) {
      return;
    }
    volume.value = next;
    this.engine.setVolume(next);
  }

  private seekRatio(ratio: number): void {
    const total = duration.value;
    if (!(total > 0)) {
      return;
    }
    const target = clamp01(ratio) * total;
    currentTime.value = target;
    this.engine.seek(target);
  }

  private seekBy(delta: number): void {
    const total = duration.value;
    if (!(total > 0)) {
      return;
    }
    const target = clamp(currentTime.value + delta, 0, total);
    currentTime.value = target;
    this.engine.seek(target);
  }

  private needleDrop(ratio: number): void {
    if (!currentTrack.value) {
      pushToast('Игла опущена в пустоту: в плейлисте нет трека.', 'info');
      return;
    }
    this.engine.playUiSound('needle');
    void (async () => {
      await this.ensureTrackLoaded(false);
      this.seekRatio(ratio);
      await this.engine.play();
    })();
  }

  private toggleMotor(): void {
    this.engine.playUiSound('motor');
    if (isPlaying.value) {
      this.engine.pause();
      return;
    }
    void (async () => {
      if (tracks.value.length === 0) {
        pushToast('Плейлист пуст. Добавьте аудиофайлы.', 'info');
        return;
      }
      if (currentIndex.value < 0) {
        currentIndex.value = 0;
      }
      await this.ensureTrackLoaded(true);
    })();
  }

  private handleEnded(): void {
    const list = tracks.value;
    if (list.length > 1) {
      const index = this.pickIndex(1);
      if (index >= 0 && index !== currentIndex.value) {
        void this.playIndex(index, true);
        return;
      }
    }
    this.engine.stop();
    isPlaying.value = false;
    currentTime.value = 0;
  }

  // --- Playlist ---------------------------------------------------------------

  private restoreDemo(): void {
    const existing = tracks.value.findIndex((track) => track.source.kind === 'demo');
    if (existing >= 0) {
      void this.playIndex(existing, true);
      return;
    }
    const index = tracks.value.length;
    tracks.value = [...tracks.value, createDemoTrack()];
    void this.playIndex(index, true);
  }

  private removeTrack(index: number): void {
    const list = tracks.value;
    const target = list[index];
    if (!target) {
      return;
    }
    const wasCurrent = index === currentIndex.value;
    const nextList = list.filter((_, position) => position !== index);
    tracks.value = nextList;

    if (!wasCurrent) {
      if (currentIndex.value > index) {
        currentIndex.value -= 1;
      }
      return;
    }

    // The loaded track is gone: stop, release its URL and load the neighbour.
    this.loadToken += 1;
    this.loadedTrackId = null;
    this.engine.stop();
    this.currentSource?.release();
    this.currentSource = null;
    isPlaying.value = false;
    currentTime.value = 0;

    if (nextList.length === 0) {
      currentIndex.value = -1;
      duration.value = 0;
      lastTrackPath.value = null;
      return;
    }

    const nextIndexValue = Math.min(index, nextList.length - 1);
    const next = nextList[nextIndexValue];
    currentIndex.value = nextIndexValue;
    if (next) {
      duration.value = next.durationSec;
      lastTrackPath.value = trackPath(next);
      void this.ensureTrackLoaded(false);
    }
  }

  private reorderTrack(from: number, to: number): void {
    const list = tracks.value;
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
      return;
    }
    const current = currentTrack.value;
    tracks.value = moveItem(list, from, to);
    if (current) {
      const moved = tracks.value.findIndex((track) => track.id === current.id);
      if (moved >= 0) {
        currentIndex.value = moved;
      }
    }
    this.shuffleLength = tracks.value.length;
    this.shuffleBag = new ShuffleBag(this.shuffleLength);
  }

  private toggleShuffle(): void {
    shuffle.value = !shuffle.value;
    this.shuffleLength = tracks.value.length;
    this.shuffleBag = new ShuffleBag(this.shuffleLength);
    pushToast(
      shuffle.value ? 'Случайный порядок включён' : 'Случайный порядок выключен',
      'info',
      2200,
    );
  }

  private async importFiles(): Promise<void> {
    if (!this.tauri) {
      this.fileInput.value = '';
      this.fileInput.click();
      return;
    }
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        title: 'Добавить аудиофайлы',
        multiple: true,
        filters: [{ name: 'Аудио', extensions: ['mp3', 'wav', 'ogg', 'flac'] }],
      });
      if (selected && selected.length > 0) {
        await this.importPaths(selected);
      }
    } catch (error) {
      console.error('[Vinyl Deck] диалог файлов не открылся', error);
      pushToast('Не удалось открыть диалог выбора файлов', 'error');
    }
  }

  private async importFolder(): Promise<void> {
    if (!this.tauri) {
      this.folderInput.value = '';
      this.folderInput.click();
      return;
    }
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        title: 'Добавить папку с музыкой',
        directory: true,
        multiple: false,
      });
      if (typeof selected === 'string' && selected.length > 0) {
        await this.importPaths([selected]);
      }
    } catch (error) {
      console.error('[Vinyl Deck] диалог папки не открылся', error);
      pushToast('Не удалось открыть диалог выбора папки', 'error');
    }
  }

  private async importPaths(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    await this.runImport(() => importAudioFiles(paths));
  }

  private async importFileList(files: readonly File[]): Promise<void> {
    if (files.length === 0) {
      return;
    }
    await this.runImport(() => importAudioFiles(files));
  }

  private async runImport(loader: () => Promise<ImportOutcome>): Promise<void> {
    try {
      const outcome = await loader();
      this.mergeOutcome(outcome, false);
    } catch (error) {
      console.error('[Vinyl Deck] импорт не удался', error);
      pushToast('Не удалось импортировать файлы', 'error');
    }
  }

  private mergeOutcome(outcome: ImportOutcome, quiet: boolean): void {
    const existing = new Set(tracks.value.map((track) => track.id));
    const added = outcome.tracks.filter((track) => !existing.has(track.id));

    if (added.length > 0) {
      const firstIndex = tracks.value.length;
      tracks.value = [...tracks.value, ...added];
      if (currentIndex.value < 0) {
        const first = added[0];
        currentIndex.value = firstIndex;
        if (first) {
          duration.value = first.durationSec;
          currentTime.value = 0;
          lastTrackPath.value = trackPath(first);
          void this.ensureTrackLoaded(false);
        }
      }
    }

    const skipped =
      outcome.rejected.length +
      outcome.missing.length +
      outcome.failed.length +
      (outcome.tracks.length - added.length);

    if (quiet) {
      if (skipped > 0) {
        pushToast(`При восстановлении плейлиста пропущено файлов: ${skipped}`, 'info');
      }
      return;
    }

    if (added.length > 0) {
      pushToast(`Добавлено треков: ${added.length}`, 'info', TOAST_INFO_TTL_MS);
    }
    if (skipped > 0) {
      pushToast(`Пропущено файлов: ${skipped}`, 'info', TOAST_INFO_TTL_MS);
    }
    if (added.length === 0 && skipped > 0) {
      pushToast('Не удалось добавить ни одного аудиофайла', 'error');
    }
  }

  // --- Players, settings, panels ---------------------------------------------

  private selectPlayer(id: PlayerId): void {
    if (activePlayer.value === id) {
      return;
    }
    activePlayer.value = id;
    this.scene?.setPlayer(id);
  }

  private setFpsCap(cap: FpsCap): void {
    if (fpsCap.value !== cap) {
      fpsCap.value = cap;
    }
  }

  private toggleUiSounds(): void {
    uiSounds.value = !uiSounds.value;
    this.engine.setUiSounds(uiSounds.value);
    if (uiSounds.value) {
      this.engine.playUiSound('click');
    }
  }

  private buildView(): SceneView {
    return {
      track: currentTrack.value,
      progress: progress.value,
      duration: duration.value,
      time: currentTime.value,
      rpm: rpm.value,
      isPlaying: isPlaying.value,
      volume: volume.value,
      level: muted.value ? 0 : audioLevel.value,
      muted: muted.value,
      fpsCap: fpsCap.value,
      reducedMotion: reducedMotion.value,
    };
  }

  // --- Wiring -----------------------------------------------------------------

  private setupReducedMotion(): void {
    reducedMotion.value = prefersReducedMotion();
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion.value = query.matches;
    const onChange = (event: MediaQueryListEvent): void => {
      reducedMotion.value = event.matches;
    };
    query.addEventListener('change', onChange);
    this.disposers.push(() => query.removeEventListener('change', onChange));
  }

  private bindChrome(): void {
    for (const tab of this.tabs) {
      const handler = (): void => {
        const id = tab.dataset.panel === 'settings' ? 'settings' : 'playlist';
        panel.value = panel.value === id ? 'none' : id;
      };
      tab.addEventListener('click', handler);
      this.disposers.push(() => tab.removeEventListener('click', handler));
    }
    this.fileInput.addEventListener('change', this.onFileInputChange);
    this.folderInput.addEventListener('change', this.onFolderInputChange);
    this.disposers.push(() => this.fileInput.removeEventListener('change', this.onFileInputChange));
    this.disposers.push(() =>
      this.folderInput.removeEventListener('change', this.onFolderInputChange),
    );
  }

  private installEffects(): void {
    // One effect mirrors the whole app view into the scene and keeps the
    // visible player in sync with the switch player state.
    this.disposers.push(
      effect(() => {
        const id = activePlayer.value;
        this.scene?.setPlayer(id);
        this.scene?.update(0, this.buildView());
      }),
    );

    this.disposers.push(
      effect(() => {
        this.engine.setVolume(volume.value);
        this.engine.setMuted(muted.value);
        this.engine.setRpm(rpm.value);
        this.engine.setUiSounds(uiSounds.value);
      }),
    );

    this.disposers.push(
      effect(() => {
        getPersistedSettings();
        this.persist.schedule();
      }),
    );

    this.disposers.push(
      effect(() => {
        const payload = {
          player: activePlayer.value,
          fpsCap: fpsCap.value,
          playing: isPlaying.value,
        };
        if (this.tauri) {
          void invoke('sync_native_state', payload).catch(() => undefined);
        }
      }),
    );

    this.disposers.push(
      effect(() => {
        const length = tracks.value.length;
        if (length !== this.shuffleLength) {
          this.shuffleLength = length;
          this.shuffleBag = new ShuffleBag(length);
        }
      }),
    );

    this.disposers.push(
      effect(() => {
        const id = panel.value;
        for (const tab of this.tabs) {
          tab.setAttribute('aria-pressed', tab.dataset.panel === id ? 'true' : 'false');
        }
      }),
    );

    this.disposers.push(
      effect(() => {
        const track = currentTrack.value;
        const playing = isPlaying.value;
        this.nowPlaying.textContent = track ? `${track.title} — ${track.artist}` : 'Трек не выбран';
        this.liveRegion.textContent = track
          ? `${playing ? 'Сейчас играет' : 'Выбран трек'}: ${track.title}, ${track.artist}`
          : 'Плейлист пуст';
      }),
    );

    this.disposers.push(
      effect(() => {
        this.dropHint.hidden = !dropActive.value;
      }),
    );
  }

  private bindBrowserDrop(): void {
    const onDragOver = (event: DragEvent): void => {
      const types = Array.from(event.dataTransfer?.types ?? []);
      if (!types.includes('Files')) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
      dropActive.value = true;
    };
    const onDragLeave = (event: DragEvent): void => {
      if (!(event.relatedTarget instanceof Node)) {
        dropActive.value = false;
      }
    };
    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      dropActive.value = false;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) {
        void this.importFileList(files);
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    this.disposers.push(() => window.removeEventListener('dragover', onDragOver));
    this.disposers.push(() => window.removeEventListener('dragleave', onDragLeave));
    this.disposers.push(() => window.removeEventListener('drop', onDrop));
  }

  private async bindNative(): Promise<void> {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const unlisteners = await Promise.all([
        listen<string>('menu://action', (event) => this.onMenuAction(event.payload)),
        listen<string>('tray://action', (event) => this.onTrayAction(event.payload)),
        listen<string>('media://action', (event) => this.onMediaAction(event.payload)),
        listen<string[]>('open-files', (event) => {
          if (Array.isArray(event.payload) && event.payload.length > 0) {
            void this.importPaths(event.payload);
          }
        }),
        getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            dropActive.value = true;
            return;
          }
          if (payload.type === 'leave') {
            dropActive.value = false;
            return;
          }
          dropActive.value = false;
          if (payload.paths.length > 0) {
            void this.importPaths(payload.paths);
          }
        }),
      ]);
      this.disposers.push(...unlisteners);

      const launch = await invoke<string[]>('take_launch_files');
      if (Array.isArray(launch) && launch.length > 0) {
        await this.importPaths(launch);
      }
      const shortcutError = await invoke<string | null>('take_shortcut_error');
      if (typeof shortcutError === 'string' && shortcutError.length > 0) {
        pushToast(shortcutError, 'error');
      }
    } catch (error) {
      console.error('[Vinyl Deck] нативные слушатели не запустились', error);
    }
  }

  private onMenuAction(action: string): void {
    if (action === 'open-files') {
      void this.importFiles();
      return;
    }
    if (action === 'open-folder') {
      void this.importFolder();
      return;
    }
    if (action === 'about') {
      pushToast(
        'Vinyl Deck 0.1.0. Три виниловых проигрывателя: Hi-Fi, DJ и «Верста».',
        'info',
        6000,
      );
      return;
    }
    if (action.startsWith('player:')) {
      const id = action.slice('player:'.length);
      if (isPlayerId(id)) {
        this.selectPlayer(id);
      }
      return;
    }
    if (action.startsWith('fps:')) {
      const cap = fpsFromNumber(Number(action.slice('fps:'.length)));
      if (cap !== null) {
        this.setFpsCap(cap);
      }
    }
  }

  private onTrayAction(action: string): void {
    if (action === 'play-pause' || action === 'next' || action === 'prev') {
      this.command(action);
    }
  }

  private onMediaAction(action: string): void {
    if (action === 'play-pause' || action === 'next' || action === 'prev') {
      this.command(action);
    }
  }

  // --- Teardown ---------------------------------------------------------------

  private dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    window.clearInterval(this.levelTimer);
    for (const disposer of this.disposers.splice(0).reverse()) {
      try {
        disposer();
      } catch {
        // A failing disposer must not keep the rest of the teardown from running.
      }
    }
    this.persist.dispose();
    this.scene?.dispose();
    this.engine.dispose();
    this.currentSource?.release();
    this.currentSource = null;
    revokeTrackUrls(tracks.value);
  }
}

async function createController(root: HTMLElement): Promise<AppController> {
  const tauri = isTauriRuntime();
  const adapter = tauri ? await createTauriSettingsAdapter() : createBrowserSettingsAdapter();
  const settings = await loadSettings(adapter);
  applySettings(settings);
  reducedMotion.value = prefersReducedMotion();
  let textureLoadFailed = false;
  try {
    await preloadSceneTextures();
  } catch (error) {
    console.error('[Vinyl Deck] не удалось загрузить текстуры сцены', error);
    textureLoadFailed = true;
  }
  const controller = new AppController(root, adapter, tauri, settings, textureLoadFailed);
  await controller.start(settings);
  return controller;
}

/**
 * Entry point called from `main.ts`: builds the HTML chrome and starts the
 * scene, engine and persistence layer. Failures are logged; the caller decides
 * how to surface a fatal startup error.
 */
export async function mountApp(root: HTMLElement): Promise<void> {
  root.innerHTML = TEMPLATE;
  await createController(root);
}
