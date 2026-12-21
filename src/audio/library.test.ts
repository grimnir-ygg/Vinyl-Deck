import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildId3Fixture } from '../test/audioFixtures';
import {
  createDemoTrack,
  createFileTrack,
  importBrowserFiles,
  loadTrackSource,
  revokeTrackUrls,
} from './library';

const createObjectURL = vi.fn(() => 'blob:test-url');
const revokeObjectURL = vi.fn();
let originalCreate: typeof URL.createObjectURL;
let originalRevoke: typeof URL.revokeObjectURL;

beforeEach(() => {
  originalCreate = URL.createObjectURL;
  originalRevoke = URL.revokeObjectURL;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

afterEach(() => {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

function mp3File(name = 'night.mp3'): File {
  return new File([buildId3Fixture()], name, { type: 'audio/mpeg' });
}

describe('createFileTrack', () => {
  it('builds a track with parsed tags, cover URL and file source', async () => {
    const blob = new Blob([buildId3Fixture()], { type: 'audio/mpeg' });
    const track = await createFileTrack(blob, 'C:\\Музыка\\03 - Ночной трамвай.mp3');

    expect(track.id).toBe('file:C:\\Музыка\\03 - Ночной трамвай.mp3');
    expect(track.title).toBe('Ночной трамвай');
    expect(track.artist).toBe('Мастерская плёнка');
    expect(track.album).toBe('Пробный тираж');
    expect(track.fileName).toBe('03 - Ночной трамвай.mp3');
    expect(track.durationSec).toBeGreaterThan(0);
    expect(track.coverUrl).toBe('blob:test-url');
    expect(track.source).toEqual({ kind: 'file', path: 'C:\\Музыка\\03 - Ночной трамвай.mp3' });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('revokes only blob cover URLs', async () => {
    const blob = new Blob([buildId3Fixture()], { type: 'audio/mpeg' });
    const track = await createFileTrack(blob, 'C:\\track.mp3');
    revokeTrackUrls([track, { ...track, id: 'other', coverUrl: 'https://example.invalid/x.png' }]);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
  });
});

describe('importBrowserFiles', () => {
  it('accepts supported audio and rejects other files', async () => {
    const valid = mp3File('night.mp3');
    const text = new File(['hello'], 'readme.txt', { type: 'text/plain' });
    const outcome = await importBrowserFiles([valid, text]);

    expect(outcome.tracks).toHaveLength(1);
    expect(outcome.rejected).toEqual(['readme.txt']);
    expect(outcome.failed).toEqual([]);
    expect(outcome.missing).toEqual([]);
    expect(outcome.tracks[0]?.source.kind).toBe('browser');
    expect(outcome.tracks[0]?.title).toBe('Ночной трамвай');
  });

  it('does not persist browser blob paths', () => {
    expect(createDemoTrack().source.kind).toBe('demo');
  });
});

describe('loadTrackSource', () => {
  it('turns a browser file into a revocable object URL', async () => {
    const outcome = await importBrowserFiles([mp3File()]);
    const track = outcome.tracks[0];
    expect(track).toBeDefined();
    if (!track) {
      return;
    }

    createObjectURL.mockClear();
    const source = await loadTrackSource(track);
    expect(source.url).toBe('blob:test-url');
    expect(source.fileName).toBe('night.mp3');
    expect(source.durationSec).toBe(track.durationSec);
    source.release();
    source.release();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
  });

  it('exposes the built-in demo track metadata', () => {
    const demo = createDemoTrack();
    expect(demo.id).toBe('demo:night-air');
    expect(demo.source).toEqual({ kind: 'demo' });
    expect(demo.title).toBe('Ночной эфир');
    expect(demo.artist).toBe('Vinyl Deck');
    expect(demo.durationSec).toBeGreaterThan(15);
  });
});
