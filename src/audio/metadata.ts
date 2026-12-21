import { parseBlob, selectCover } from 'music-metadata-browser';
import { titleFromFileName } from '../types/track';

export const UNKNOWN_ARTIST = 'Неизвестный исполнитель';

export interface ParsedMetadata {
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  coverBlob?: Blob;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function fallbackMetadata(fileName: string): ParsedMetadata {
  return {
    title: titleFromFileName(fileName),
    artist: UNKNOWN_ARTIST,
    durationSec: 0,
  };
}

export async function parseTrackMetadata(blob: Blob, fileName: string): Promise<ParsedMetadata> {
  let metadata;
  try {
    metadata = await parseBlob(blob, { duration: true });
  } catch {
    return fallbackMetadata(fileName);
  }

  const title = nonEmpty(metadata.common.title) ?? titleFromFileName(fileName);
  const artist = nonEmpty(metadata.common.artist) ?? UNKNOWN_ARTIST;
  const album = nonEmpty(metadata.common.album);
  const rawDuration = metadata.format.duration;
  const durationSec =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration
      : 0;

  let coverBlob: Blob | undefined;
  try {
    const pictures = metadata.common.picture;
    if (pictures && pictures.length > 0) {
      const cover = selectCover(pictures);
      if (cover && cover.data.byteLength > 0) {
        const bytes = new Uint8Array(cover.data.byteLength);
        bytes.set(cover.data);
        coverBlob = new Blob([bytes], {
          type: cover.format || 'image/jpeg',
        });
      }
    }
  } catch {
    coverBlob = undefined;
  }

  return {
    title,
    artist,
    durationSec,
    ...(album !== undefined ? { album } : {}),
    ...(coverBlob !== undefined ? { coverBlob } : {}),
  };
}
