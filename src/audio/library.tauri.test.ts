import { invoke } from '@tauri-apps/api/core';
import { readFile } from '@tauri-apps/plugin-fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildId3Fixture } from '../test/audioFixtures';
import { importAudioFiles } from './library';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readFile: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const readFileMock = vi.mocked(readFile);

function setTauriRuntime(enabled: boolean): void {
  const scope = window as unknown as Record<string, unknown>;
  if (enabled) {
    scope.__TAURI_INTERNALS__ = {};
  } else {
    delete scope.__TAURI_INTERNALS__;
  }
}

afterEach(() => {
  setTauriRuntime(false);
  invokeMock.mockReset();
  readFileMock.mockReset();
});

describe('importAudioFiles in Tauri', () => {
  it('delegates paths to the Rust command and reads accepted files', async () => {
    setTauriRuntime(true);
    invokeMock.mockResolvedValue({
      accepted: ['C:\\Music\\night.mp3', 'C:\\Music\\broken.mp3'],
      rejected: ['C:\\Music\\notes.txt'],
      missing: ['C:\\Music\\gone.flac'],
    });
    readFileMock.mockImplementation(async (path) => {
      if (path === 'C:\\Music\\night.mp3') {
        return buildId3Fixture();
      }
      throw new Error('locked');
    });

    const outcome = await importAudioFiles(['C:\\Music']);

    expect(invokeMock).toHaveBeenCalledWith('import_audio_paths', { paths: ['C:\\Music'] });
    expect(outcome.tracks).toHaveLength(1);
    expect(outcome.tracks[0]?.title).toBe('Ночной трамвай');
    expect(outcome.tracks[0]?.artist).toBe('Мастерская плёнка');
    expect(outcome.tracks[0]?.fileName).toBe('night.mp3');
    expect(outcome.tracks[0]?.source).toEqual({ kind: 'file', path: 'C:\\Music\\night.mp3' });
    expect(outcome.rejected).toEqual(['C:\\Music\\notes.txt']);
    expect(outcome.missing).toEqual(['C:\\Music\\gone.flac']);
    expect(outcome.failed).toEqual([{ name: 'broken.mp3', reason: 'Не удалось прочитать файл' }]);
  });

  it('does not call the command for empty input', async () => {
    setTauriRuntime(true);
    await expect(importAudioFiles([])).resolves.toEqual({
      tracks: [],
      rejected: [],
      missing: [],
      failed: [],
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('passes through an invocation failure so the app can report it', async () => {
    setTauriRuntime(true);
    invokeMock.mockRejectedValue(new Error('ipc failed'));
    await expect(importAudioFiles(['C:\\Music'])).rejects.toThrow('ipc failed');
  });
});

describe('importAudioFiles outside Tauri', () => {
  it('uses the browser file fallback', async () => {
    const file = new File([buildId3Fixture()], 'night.mp3', { type: 'audio/mpeg' });
    const outcome = await importAudioFiles([file]);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(outcome.tracks).toHaveLength(1);
    expect(outcome.tracks[0]?.source.kind).toBe('browser');
  });

  it('explains that filesystem paths need the desktop runtime', async () => {
    await expect(importAudioFiles(['C:\\Music\\night.mp3'])).rejects.toThrow(
      'Импорт путей доступен только внутри приложения',
    );
  });
});
