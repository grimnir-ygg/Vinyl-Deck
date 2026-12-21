export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'flac'] as const;
export type AudioExtension = (typeof AUDIO_EXTENSIONS)[number];

export type TrackSource =
  { kind: 'demo' } | { kind: 'file'; path: string } | { kind: 'browser'; blob: Blob };

export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  coverUrl?: string;
  source: TrackSource;
  fileName: string;
}

export function extensionOf(fileName: string): string {
  const clean = fileName.split(/[?#]/, 1)[0] ?? fileName;
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : '';
}

export function isSupportedAudioPath(fileName: string): boolean {
  return (AUDIO_EXTENSIONS as readonly string[]).includes(extensionOf(fileName));
}

export function titleFromFileName(fileName: string): string {
  const slash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).trim() || 'Без названия';
}
