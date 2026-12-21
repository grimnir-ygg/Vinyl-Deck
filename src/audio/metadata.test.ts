import { describe, expect, it } from 'vitest';
import { buildGarbageFixture, buildId3Fixture, FIXTURE_COVER_BYTES } from '../test/audioFixtures';
import { parseTrackMetadata } from './metadata';

describe('parseTrackMetadata', () => {
  it('reads ID3v2.4 tags, cover art and duration from an MP3 fixture', async () => {
    const blob = new Blob([buildId3Fixture()], { type: 'audio/mpeg' });
    const parsed = await parseTrackMetadata(blob, 'C:\\Музыка\\01 - Ночной трамвай.mp3');

    expect(parsed.title).toBe('Ночной трамвай');
    expect(parsed.artist).toBe('Мастерская плёнка');
    expect(parsed.album).toBe('Пробный тираж');
    expect(parsed.durationSec).toBeGreaterThan(0);
    expect(parsed.durationSec).toBeLessThan(2);
    expect(parsed.coverBlob).toBeInstanceOf(Blob);
    expect(parsed.coverBlob?.type).toBe('image/png');
    expect(parsed.coverBlob?.size).toBe(FIXTURE_COVER_BYTES.length);
  });

  it('falls back to the file name when tags are missing or unreadable', async () => {
    const blob = new Blob([buildGarbageFixture()], { type: 'audio/mpeg' });
    const parsed = await parseTrackMetadata(blob, 'D:\\Music\\02. Тихий вечер.flac');

    expect(parsed.title).toBe('02. Тихий вечер');
    expect(parsed.artist).toBe('Неизвестный исполнитель');
    expect(parsed.album).toBeUndefined();
    expect(parsed.durationSec).toBe(0);
    expect(parsed.coverBlob).toBeUndefined();
  });

  it('uses the file name for an empty title and ignores whitespace-only tags', async () => {
    const blob = new Blob([buildGarbageFixture()], { type: 'audio/wav' });
    const parsed = await parseTrackMetadata(blob, 'без-тегов.wav');

    expect(parsed.title).toBe('без-тегов');
    expect(parsed.artist).toBe('Неизвестный исполнитель');
  });
});
