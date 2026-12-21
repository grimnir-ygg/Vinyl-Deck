import { invoke } from '@tauri-apps/api/core';
import { isSupportedAudioPath, type Track } from '../types/track';
import { isTauriRuntime } from '../utils/dom';
import { fileNameFromPath, mimeForAudioFile } from '../utils/file';
import {
  DEMO_ARTIST,
  DEMO_DURATION_SEC,
  DEMO_FILE_NAME,
  DEMO_TITLE,
  createDemoTrackSource,
} from './demo';
import { parseTrackMetadata } from './metadata';

interface TauriImportResult {
  accepted: string[];
  rejected: string[];
  missing: string[];
}

export interface FailedImport {
  name: string;
  reason: string;
}

export interface ImportOutcome {
  tracks: Track[];
  rejected: string[];
  missing: string[];
  failed: FailedImport[];
}

function emptyOutcome(): ImportOutcome {
  return { tracks: [], rejected: [], missing: [], failed: [] };
}

export interface PlaybackSource {
  url: string;
  durationSec: number;
  fileName: string;
  release(): void;
}

let browserTrackSeq = 0;

export function createDemoTrack(): Track {
  return {
    id: 'demo:night-air',
    title: DEMO_TITLE,
    artist: DEMO_ARTIST,
    album: 'Встроенный демо-трек',
    durationSec: DEMO_DURATION_SEC,
    source: { kind: 'demo' },
    fileName: DEMO_FILE_NAME,
  };
}

async function coverUrlFor(coverBlob: Blob | undefined): Promise<string | undefined> {
  if (!coverBlob) {
    return undefined;
  }
  try {
    return URL.createObjectURL(coverBlob);
  } catch {
    return undefined;
  }
}

export async function createFileTrack(blob: Blob, path: string): Promise<Track> {
  const fileName = fileNameFromPath(path);
  const parsed = await parseTrackMetadata(blob, fileName);
  const coverUrl = await coverUrlFor(parsed.coverBlob);

  return {
    id: `file:${path}`,
    title: parsed.title,
    artist: parsed.artist,
    ...(parsed.album !== undefined ? { album: parsed.album } : {}),
    durationSec: parsed.durationSec,
    ...(coverUrl !== undefined ? { coverUrl } : {}),
    source: { kind: 'file', path },
    fileName,
  };
}

export async function createBrowserTrack(blob: Blob, fileName: string): Promise<Track> {
  const parsed = await parseTrackMetadata(blob, fileName);
  const coverUrl = await coverUrlFor(parsed.coverBlob);
  browserTrackSeq += 1;

  return {
    id: `browser:${browserTrackSeq}`,
    title: parsed.title,
    artist: parsed.artist,
    ...(parsed.album !== undefined ? { album: parsed.album } : {}),
    durationSec: parsed.durationSec,
    ...(coverUrl !== undefined ? { coverUrl } : {}),
    source: { kind: 'browser', blob },
    fileName,
  };
}

async function bytesToBlob(bytes: Uint8Array, fileName: string): Promise<Blob> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mimeForAudioFile(fileName) });
}

async function readTauriFile(path: string): Promise<Blob> {
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const bytes = await readFile(path);
  return bytesToBlob(bytes, fileNameFromPath(path));
}

export async function importTauriPaths(paths: readonly string[]): Promise<ImportOutcome> {
  if (paths.length === 0) {
    return emptyOutcome();
  }
  if (!isTauriRuntime()) {
    throw new Error('Импорт путей доступен только внутри приложения');
  }

  const result = await invoke<TauriImportResult>('import_audio_paths', {
    paths: [...paths],
  });
  const outcome: ImportOutcome = {
    tracks: [],
    rejected: [...(result.rejected ?? [])],
    missing: [...(result.missing ?? [])],
    failed: [],
  };

  for (const path of result.accepted ?? []) {
    const fileName = fileNameFromPath(path);
    try {
      const blob = await readTauriFile(path);
      outcome.tracks.push(await createFileTrack(blob, path));
    } catch {
      outcome.failed.push({ name: fileName, reason: 'Не удалось прочитать файл' });
    }
  }

  return outcome;
}

export async function importBrowserFiles(files: readonly File[]): Promise<ImportOutcome> {
  const outcome = emptyOutcome();

  for (const file of files) {
    if (!isSupportedAudioPath(file.name)) {
      outcome.rejected.push(file.name);
      continue;
    }
    try {
      outcome.tracks.push(await createBrowserTrack(file, file.name));
    } catch {
      outcome.failed.push({ name: file.name, reason: 'Не удалось прочитать файл' });
    }
  }

  return outcome;
}

export type ImportInput = readonly string[] | readonly File[] | ArrayLike<string | File>;

/**
 * One entry point for dialog/drag-drop imports. Inside Tauri the paths go
 * through the Rust command (which expands folders and grants fs scope); in a
 * plain browser the File objects are parsed directly. Nothing is persisted for
 * browser-only tracks because their blob paths are meaningless after reload.
 */
export async function importAudioFiles(input: ImportInput): Promise<ImportOutcome> {
  const entries = Array.from(input as ArrayLike<string | File>);
  if (entries.length === 0) {
    return emptyOutcome();
  }
  const paths: string[] = [];
  const files: File[] = [];
  for (const entry of entries) {
    if (typeof entry === 'string') {
      if (entry.length > 0) {
        paths.push(entry);
      }
    } else if (entry !== null && entry !== undefined) {
      files.push(entry);
    }
  }
  if (paths.length > 0 && files.length > 0) {
    const [fromPaths, fromFiles] = await Promise.all([
      importTauriPaths(paths),
      importBrowserFiles(files),
    ]);
    return {
      tracks: [...fromPaths.tracks, ...fromFiles.tracks],
      rejected: [...fromPaths.rejected, ...fromFiles.rejected],
      missing: [...fromPaths.missing, ...fromFiles.missing],
      failed: [...fromPaths.failed, ...fromFiles.failed],
    };
  }
  if (paths.length > 0) {
    return importTauriPaths(paths);
  }
  return importBrowserFiles(files);
}

function wrapBlob(blob: Blob, durationSec: number, fileName: string): PlaybackSource {
  const url = URL.createObjectURL(blob);
  let released = false;
  return {
    url,
    durationSec,
    fileName,
    release(): void {
      if (released) {
        return;
      }
      released = true;
      URL.revokeObjectURL(url);
    },
  };
}

export async function loadTrackSource(track: Track): Promise<PlaybackSource> {
  if (track.source.kind === 'demo') {
    const demo = createDemoTrackSource();
    return wrapBlob(demo.blob, demo.durationSec, demo.fileName);
  }

  if (track.source.kind === 'browser') {
    return wrapBlob(track.source.blob, track.durationSec, track.fileName);
  }

  if (!isTauriRuntime()) {
    throw new Error('Файл с диска доступен только в настольном приложении');
  }

  const blob = await readTauriFile(track.source.path);
  return wrapBlob(blob, track.durationSec, track.fileName);
}

export function revokeTrackUrls(tracks: readonly Track[]): void {
  for (const track of tracks) {
    if (track.coverUrl?.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(track.coverUrl);
      } catch {
        // An already revoked URL is harmless.
      }
    }
  }
}
