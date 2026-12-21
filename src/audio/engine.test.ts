import { describe, expect, it } from 'vitest';
import {
  AudioEngine,
  gainFromVolume,
  playbackRateForRpm,
  type AudioGraph,
  type EngineEvent,
  type MediaLike,
  type UiSound,
} from './engine';

class FakeMedia implements MediaLike {
  src = '';
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  ended = false;
  playbackRate = 1;
  preservesPitch = true;
  volume = 1;
  preload = 'auto';
  playCalls = 0;
  pauseCalls = 0;
  loadCalls = 0;
  playError: unknown = null;
  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  async play(): Promise<void> {
    this.playCalls += 1;
    if (this.playError !== null) {
      throw this.playError;
    }
    this.paused = false;
    this.ended = false;
    this.emit('play');
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
    this.emit('pause');
  }

  load(): void {
    this.loadCalls += 1;
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener({ type } as Event);
    }
  }
}

class FakeGraph implements AudioGraph {
  gain = 1;
  level = 0;
  unlockCalls = 0;
  sounds: UiSound[] = [];
  disposed = false;

  setGain(gain: number): void {
    this.gain = gain;
  }

  getLevel(): number {
    return this.level;
  }

  async unlock(): Promise<void> {
    this.unlockCalls += 1;
  }

  playUiSound(sound: UiSound): void {
    this.sounds.push(sound);
  }

  dispose(): void {
    this.disposed = true;
  }
}

function setup(options: { graph?: boolean } = {}) {
  const media = new FakeMedia();
  const graph = new FakeGraph();
  const events: EngineEvent[] = [];
  let graphCreates = 0;
  const engine = new AudioEngine({
    createMedia: () => media,
    createGraph: () => {
      graphCreates += 1;
      return options.graph === false ? null : graph;
    },
  });
  engine.subscribe((event) => events.push(event));
  return {
    engine,
    media,
    graph,
    events,
    get graphCreates() {
      return graphCreates;
    },
  };
}

describe('audio math', () => {
  it('maps volume to a squared gain and clamps it', () => {
    expect(gainFromVolume(0)).toBe(0);
    expect(gainFromVolume(0.5)).toBe(0.25);
    expect(gainFromVolume(1)).toBe(1);
    expect(gainFromVolume(4)).toBe(1);
    expect(gainFromVolume(-2)).toBe(0);
    expect(gainFromVolume(Number.NaN)).toBe(0);
  });

  it('maps 33/45 RPM to playbackRate', () => {
    expect(playbackRateForRpm(33)).toBe(1);
    expect(playbackRateForRpm(45)).toBe(1.35);
  });
});

describe('AudioEngine', () => {
  it('loads a source without creating the audio graph before a gesture', () => {
    const { engine, media } = setup();
    engine.load('blob:first', 90);
    expect(media.src).toBe('blob:first');
    expect(media.loadCalls).toBe(1);
    expect(engine.getState().duration).toBe(90);
    expect(engine.getState().playing).toBe(false);
  });

  it('creates the graph on first play/unlock and starts playback', async () => {
    const { engine, media, graph, events } = setup();
    engine.load('blob:first', 90);
    await engine.play();

    expect(graph.unlockCalls).toBeGreaterThanOrEqual(1);
    expect(media.paused).toBe(false);
    expect(engine.getState().playing).toBe(true);
    expect(events.some((event) => event.type === 'state' && event.state.playing)).toBe(true);
  });

  it('applies volume as gain and respects mute', async () => {
    const { engine, graph } = setup();
    engine.load('blob:first', 90);
    await engine.play();

    engine.setVolume(0.5);
    expect(graph.gain).toBeCloseTo(0.25);

    engine.setMuted(true);
    expect(graph.gain).toBe(0);

    engine.setMuted(false);
    expect(graph.gain).toBeCloseTo(0.25);

    engine.setVolume(8);
    expect(engine.getState().volume).toBe(1);
    expect(graph.gain).toBe(1);
  });

  it('falls back to element volume when Web Audio is unavailable', async () => {
    const { engine, media } = setup({ graph: false });
    engine.load('blob:first', 30);
    await engine.play();
    engine.setVolume(0.5);
    expect(media.volume).toBeCloseTo(0.25);
    engine.setMuted(true);
    expect(media.volume).toBe(0);
  });

  it('changes playbackRate with RPM and disables pitch preservation', () => {
    const { engine, media } = setup();
    engine.setRpm(45);
    expect(media.playbackRate).toBe(1.35);
    expect(media.preservesPitch).toBe(false);
    expect(engine.getState().playbackRate).toBe(1.35);

    engine.setRpm(33);
    expect(media.playbackRate).toBe(1);
    expect(engine.getState().rpm).toBe(33);
  });

  it('clamps seek to the known duration and ignores garbage', () => {
    const { engine, media, events } = setup();
    engine.load('blob:first', 100);

    engine.seek(-20);
    expect(media.currentTime).toBe(0);

    engine.seek(999);
    expect(media.currentTime).toBe(100);

    engine.seek(42.5);
    expect(media.currentTime).toBe(42.5);

    engine.seek(Number.NaN);
    expect(media.currentTime).toBe(42.5);
    expect(events.some((event) => event.type === 'time' && event.currentTime === 42.5)).toBe(true);
  });

  it('turns a blocked autoplay into an event instead of a rejection', async () => {
    const { engine, media, events } = setup();
    media.playError = new DOMException('blocked', 'NotAllowedError');
    engine.load('blob:first', 60);

    await expect(engine.play()).resolves.toBeUndefined();
    expect(events.some((event) => event.type === 'autoplay-blocked')).toBe(true);
    expect(engine.getState().playing).toBe(false);
  });

  it('turns other playback failures into error events and ignores aborts', async () => {
    const first = setup();
    first.media.playError = new Error('decode failed');
    first.engine.load('blob:first', 60);
    await first.engine.play();
    expect(first.events.some((event) => event.type === 'error')).toBe(true);

    const second = setup();
    second.media.playError = new DOMException('interrupted', 'AbortError');
    second.engine.load('blob:first', 60);
    await second.engine.play();
    expect(second.events.some((event) => event.type === 'error')).toBe(false);
    expect(second.events.some((event) => event.type === 'autoplay-blocked')).toBe(false);
  });

  it('pauses, stops, and reports ended from the media element', async () => {
    const { engine, media, events } = setup();
    engine.load('blob:first', 60);
    await engine.play();
    engine.pause();
    expect(media.paused).toBe(true);
    expect(engine.getState().playing).toBe(false);

    await engine.play();
    media.currentTime = 40;
    engine.stop();
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBe(0);

    media.emit('timeupdate');
    expect(events.some((event) => event.type === 'time')).toBe(true);
    media.emit('ended');
    expect(events.some((event) => event.type === 'ended')).toBe(true);
  });

  it('reads level from the graph and gates UI sounds by mute and setting', async () => {
    const { engine, graph } = setup();
    graph.level = 0.4;
    engine.load('blob:first', 60);
    await engine.play();
    expect(engine.getLevel()).toBeCloseTo(0.4);

    engine.playUiSound('click');
    expect(graph.sounds).toEqual(['click']);

    engine.setMuted(true);
    engine.playUiSound('click');
    expect(graph.sounds).toEqual(['click']);

    engine.setMuted(false);
    engine.setUiSounds(false);
    engine.playUiSound('needle');
    expect(graph.sounds).toEqual(['click']);

    engine.setUiSounds(true);
    engine.playUiSound('needle');
    expect(graph.sounds).toEqual(['click', 'needle']);
  });

  it('reloads a new source while playing and emits a state change', async () => {
    const { engine, media, events } = setup();
    engine.load('blob:first', 60);
    await engine.play();
    engine.load('blob:second', 30);
    expect(media.src).toBe('blob:second');
    expect(engine.getState().playing).toBe(false);
    expect(engine.getState().duration).toBe(30);
    expect(events.filter((event) => event.type === 'state').length).toBeGreaterThanOrEqual(2);
  });

  it('disposes graph and listeners', async () => {
    const { engine, media, graph } = setup();
    engine.load('blob:first', 60);
    await engine.play();
    engine.dispose();
    expect(graph.disposed).toBe(true);
    expect(media.paused).toBe(true);
    media.emit('ended');
  });
});
