import type { Rpm } from '../types/player';
import { clamp, clamp01 } from '../utils/math';

export type UiSound = 'click' | 'needle' | 'motor';

export interface MediaLike {
  src: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  playbackRate: number;
  preservesPitch: boolean;
  volume: number;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface AudioGraph {
  setGain(gain: number): void;
  getLevel(): number;
  unlock(): Promise<void>;
  playUiSound?(sound: UiSound): void;
  dispose?(): void;
}

export interface AudioEngineDeps {
  createMedia?: () => MediaLike;
  createGraph?: (media: MediaLike) => AudioGraph | null;
  initialVolume?: number;
  initialRpm?: Rpm;
}

export interface EngineState {
  hasSource: boolean;
  duration: number;
  currentTime: number;
  paused: boolean;
  ended: boolean;
  playing: boolean;
  playbackRate: number;
  volume: number;
  muted: boolean;
  rpm: Rpm;
}

export type EngineEvent =
  | { type: 'state'; state: EngineState }
  | { type: 'time'; currentTime: number; duration: number }
  | { type: 'ended' }
  | { type: 'error'; message: string }
  | { type: 'autoplay-blocked' };

const DEFAULT_VOLUME = 0.8;

export function gainFromVolume(volume: number): number {
  const normalized = clamp01(volume);
  return normalized * normalized;
}

export function playbackRateForRpm(rpm: Rpm): number {
  return rpm === 45 ? 1.35 : 1;
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === 'string' ? name : '';
  }
  return '';
}

function makeNoiseBuffer(context: AudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.random() * 2 - 1;
  }
  return buffer;
}

function synthUiSound(context: AudioContext, sound: UiSound): void {
  const start = context.currentTime;
  const output = context.createGain();
  output.connect(context.destination);

  if (sound === 'click') {
    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(1700, start);
    oscillator.frequency.exponentialRampToValueAtTime(520, start + 0.028);
    output.gain.setValueAtTime(0.0001, start);
    output.gain.exponentialRampToValueAtTime(0.07, start + 0.004);
    output.gain.exponentialRampToValueAtTime(0.0001, start + 0.05);
    oscillator.connect(output);
    oscillator.onended = () => output.disconnect();
    oscillator.start(start);
    oscillator.stop(start + 0.06);
    return;
  }

  if (sound === 'needle') {
    const source = context.createBufferSource();
    source.buffer = makeNoiseBuffer(context, 0.14);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1500, start);
    filter.frequency.exponentialRampToValueAtTime(420, start + 0.12);
    output.gain.setValueAtTime(0.0001, start);
    output.gain.exponentialRampToValueAtTime(0.09, start + 0.006);
    output.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
    source.connect(filter);
    filter.connect(output);
    source.onended = () => {
      output.disconnect();
      filter.disconnect();
    };
    source.start(start);
    source.stop(start + 0.14);
    return;
  }

  const oscillator = context.createOscillator();
  oscillator.type = 'sawtooth';
  oscillator.frequency.setValueAtTime(46, start);
  oscillator.frequency.exponentialRampToValueAtTime(74, start + 0.38);
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(320, start);
  output.gain.setValueAtTime(0.0001, start);
  output.gain.exponentialRampToValueAtTime(0.04, start + 0.06);
  output.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
  oscillator.connect(filter);
  filter.connect(output);
  oscillator.onended = () => {
    output.disconnect();
    filter.disconnect();
  };
  oscillator.start(start);
  oscillator.stop(start + 0.44);
}

function createBrowserGraph(media: MediaLike): AudioGraph | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const ContextCtor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!ContextCtor) {
    return null;
  }

  let context: AudioContext;
  try {
    context = new ContextCtor();
  } catch {
    return null;
  }

  const element = media as unknown as HTMLMediaElement;
  let source: MediaElementAudioSourceNode;
  let analyser: AnalyserNode;
  let gain: GainNode;
  try {
    element.volume = 1;
    source = context.createMediaElementSource(element);
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.6;
    gain = context.createGain();
    gain.gain.value = 0.0001;
    source.connect(analyser);
    analyser.connect(gain);
    gain.connect(context.destination);
  } catch {
    void context.close().catch(() => undefined);
    return null;
  }

  let disposed = false;
  let samples: Uint8Array<ArrayBuffer> | null = null;

  return {
    setGain(value: number): void {
      const target = clamp01(value);
      try {
        const now = context.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(target, now, 0.015);
      } catch {
        gain.gain.value = target;
      }
    },
    getLevel(): number {
      if (disposed) {
        return 0;
      }
      if (samples === null || samples.length !== analyser.fftSize) {
        samples = new Uint8Array(analyser.fftSize);
      }
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (let index = 0; index < samples.length; index += 1) {
        const value = ((samples[index] ?? 128) - 128) / 128;
        sum += value * value;
      }
      return clamp01(Math.sqrt(sum / samples.length) * 2.4);
    },
    unlock(): Promise<void> {
      if (context.state === 'suspended') {
        return context.resume();
      }
      return Promise.resolve();
    },
    playUiSound(sound: UiSound): void {
      if (disposed) {
        return;
      }
      try {
        synthUiSound(context, sound);
      } catch {
        // A failed UI blip must never interrupt playback.
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        source.disconnect();
        analyser.disconnect();
        gain.disconnect();
      } catch {
        // Already disconnected.
      }
      void context.close().catch(() => undefined);
    },
  };
}

export class AudioEngine {
  private readonly media: MediaLike;
  private readonly graphFactory: (media: MediaLike) => AudioGraph | null;
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  private graph: AudioGraph | null = null;
  private graphAttempted = false;
  private sourceUrl: string | null = null;
  private durationHint = 0;
  private currentVolume: number;
  private currentMuted = false;
  private currentRpm: Rpm;
  private uiEnabled = true;
  private disposed = false;

  constructor(deps: AudioEngineDeps = {}) {
    this.media = deps.createMedia ? deps.createMedia() : (new Audio() as MediaLike);
    this.graphFactory = deps.createGraph ?? createBrowserGraph;
    this.currentVolume = clamp01(deps.initialVolume ?? DEFAULT_VOLUME);
    this.currentRpm = deps.initialRpm ?? 33;
    this.media.preload = 'auto';
    this.media.volume = 1;
    this.media.preservesPitch = false;
    this.bindMedia();
    this.applyRate();
  }

  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async load(url: string, durationSec: number): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.media.pause();
    this.sourceUrl = url;
    this.durationHint = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    this.media.src = url;
    this.media.load();
    this.media.currentTime = 0;
    this.applyRate();
    this.emitTime();
    this.emitState();
  }

  async play(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.sourceUrl === null) {
      this.emit({ type: 'error', message: 'Сначала выберите трек' });
      return;
    }
    const graph = this.ensureGraph();
    if (graph !== null) {
      void graph.unlock().catch(() => undefined);
    }
    try {
      await this.media.play();
      this.emitState();
    } catch (error) {
      const name = errorName(error);
      if (name === 'AbortError') {
        this.emitState();
        return;
      }
      if (name === 'NotAllowedError') {
        this.emit({ type: 'autoplay-blocked' });
      } else {
        this.emit({ type: 'error', message: 'Не удалось воспроизвести файл' });
      }
      this.emitState();
    }
  }

  pause(): void {
    if (this.disposed) {
      return;
    }
    this.media.pause();
    this.emitState();
  }

  stop(): void {
    if (this.disposed) {
      return;
    }
    this.media.pause();
    this.media.currentTime = 0;
    this.emitTime();
    this.emitState();
  }

  seek(seconds: number): void {
    if (this.disposed || this.sourceUrl === null || !Number.isFinite(seconds)) {
      return;
    }
    const target = clamp(seconds, 0, this.currentDuration());
    this.media.currentTime = target;
    this.emitTime();
  }

  setVolume(volume: number): void {
    this.currentVolume = clamp01(volume);
    this.applyGain();
    this.emitState();
  }

  setMuted(muted: boolean): void {
    this.currentMuted = muted;
    this.applyGain();
    this.emitState();
  }

  setRpm(rpm: Rpm): void {
    this.currentRpm = rpm === 45 ? 45 : 33;
    this.applyRate();
    this.emitState();
  }

  setUiSounds(enabled: boolean): void {
    this.uiEnabled = enabled;
  }

  unlock(): void {
    if (this.disposed) {
      return;
    }
    const graph = this.ensureGraph();
    if (graph !== null) {
      void graph.unlock().catch(() => undefined);
    }
  }

  playUiSound(sound: UiSound): void {
    if (this.disposed || this.currentMuted || !this.uiEnabled) {
      return;
    }
    const graph = this.ensureGraph();
    graph?.playUiSound?.(sound);
  }

  getLevel(): number {
    return this.graph?.getLevel() ?? 0;
  }

  getState(): EngineState {
    const hasSource = this.sourceUrl !== null;
    const paused = this.media.paused;
    const ended = this.media.ended;
    return {
      hasSource,
      duration: this.currentDuration(),
      currentTime: this.currentTime(),
      paused,
      ended,
      playing: hasSource && !paused && !ended,
      playbackRate: playbackRateForRpm(this.currentRpm),
      volume: this.currentVolume,
      muted: this.currentMuted,
      rpm: this.currentRpm,
    };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unbindMedia();
    this.media.pause();
    this.graph?.dispose?.();
    this.graph = null;
    this.listeners.clear();
  }

  private currentDuration(): number {
    const mediaDuration = this.media.duration;
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) {
      return mediaDuration;
    }
    return this.durationHint > 0 ? this.durationHint : 0;
  }

  private currentTime(): number {
    const time = this.media.currentTime;
    return Number.isFinite(time) && time > 0 ? time : 0;
  }

  private ensureGraph(): AudioGraph | null {
    if (this.graphAttempted) {
      return this.graph;
    }
    this.graphAttempted = true;
    let graph: AudioGraph | null = null;
    try {
      graph = this.graphFactory(this.media);
    } catch {
      graph = null;
    }

    if (graph === null) {
      const media = this.media;
      graph = {
        setGain(gain: number): void {
          media.volume = clamp01(gain);
        },
        getLevel(): number {
          return 0;
        },
        unlock(): Promise<void> {
          return Promise.resolve();
        },
      };
    } else {
      this.media.volume = 1;
    }

    this.graph = graph;
    graph.setGain(this.currentMuted ? 0 : gainFromVolume(this.currentVolume));
    return graph;
  }

  private applyGain(): void {
    if (this.graph !== null) {
      this.graph.setGain(this.currentMuted ? 0 : gainFromVolume(this.currentVolume));
    }
  }

  private applyRate(): void {
    this.media.preservesPitch = false;
    this.media.playbackRate = playbackRateForRpm(this.currentRpm);
  }

  private readonly onTimeUpdate = (): void => {
    this.emitTime();
  };

  private readonly onDurationChange = (): void => {
    this.emitTime();
    this.emitState();
  };

  private readonly onEnded = (): void => {
    this.emit({ type: 'ended' });
    this.emitState();
  };

  private readonly onPlayState = (): void => {
    this.emitState();
  };

  private readonly onMediaError = (): void => {
    if (this.sourceUrl !== null) {
      this.emit({ type: 'error', message: 'Не удалось декодировать аудиофайл' });
    }
  };

  private bindMedia(): void {
    this.media.addEventListener('timeupdate', this.onTimeUpdate);
    this.media.addEventListener('loadedmetadata', this.onDurationChange);
    this.media.addEventListener('durationchange', this.onDurationChange);
    this.media.addEventListener('ended', this.onEnded);
    this.media.addEventListener('play', this.onPlayState);
    this.media.addEventListener('pause', this.onPlayState);
    this.media.addEventListener('error', this.onMediaError);
  }

  private unbindMedia(): void {
    this.media.removeEventListener('timeupdate', this.onTimeUpdate);
    this.media.removeEventListener('loadedmetadata', this.onDurationChange);
    this.media.removeEventListener('durationchange', this.onDurationChange);
    this.media.removeEventListener('ended', this.onEnded);
    this.media.removeEventListener('play', this.onPlayState);
    this.media.removeEventListener('pause', this.onPlayState);
    this.media.removeEventListener('error', this.onMediaError);
  }

  private emit(event: EngineEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  private emitState(): void {
    this.emit({ type: 'state', state: this.getState() });
  }

  private emitTime(): void {
    this.emit({
      type: 'time',
      currentTime: this.currentTime(),
      duration: this.currentDuration(),
    });
  }
}

/**
 * The AudioContext is created on the first real gesture: pointerdown/keydown
 * listeners run before click handlers, so the click that starts playback
 * already has an unlocked graph.
 */
export function setupFirstGesture(engine: AudioEngine): () => void {
  let done = false;
  const cleanup = (): void => {
    window.removeEventListener('pointerdown', handler, true);
    window.removeEventListener('keydown', handler, true);
  };
  const handler = (): void => {
    if (done) {
      return;
    }
    done = true;
    engine.unlock();
    cleanup();
  };
  window.addEventListener('pointerdown', handler, true);
  window.addEventListener('keydown', handler, true);
  return () => {
    done = true;
    cleanup();
  };
}
