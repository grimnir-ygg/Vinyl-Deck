import { describe, expect, it } from 'vitest';
import { DEMO_SAMPLE_RATE, createDemoTrackSource } from './demo';

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('createDemoTrackSource', () => {
  it('generates a non-silent PCM WAV with a valid header and duration', async () => {
    const source = createDemoTrackSource();
    const buffer = await readBlob(source.blob);
    const view = new DataView(buffer);
    const text = (offset: number, length: number) =>
      String.fromCharCode(...new Uint8Array(buffer, offset, length));

    expect(source.blob.type).toBe('audio/wav');
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 4)).toBe('WAVE');
    expect(text(12, 4)).toBe('fmt ');
    expect(text(36, 4)).toBe('data');

    expect(view.getUint32(4, true)).toBe(buffer.byteLength - 8);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(DEMO_SAMPLE_RATE);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(buffer.byteLength - 44);

    const samples = (buffer.byteLength - 44) / 2;
    expect(source.durationSec).toBeCloseTo(samples / DEMO_SAMPLE_RATE, 5);
    expect(source.durationSec).toBeGreaterThan(10);
    expect(source.durationSec).toBeLessThan(40);

    let peak = 0;
    let nonZero = 0;
    for (let offset = 44; offset < buffer.byteLength; offset += 2) {
      const sample = Math.abs(view.getInt16(offset, true));
      peak = Math.max(peak, sample);
      if (sample > 64) {
        nonZero += 1;
      }
    }
    expect(peak).toBeGreaterThan(2000);
    expect(peak).toBeLessThan(32767);
    expect(nonZero / samples).toBeGreaterThan(0.3);
  });

  it('returns fresh metadata and blob instances on every call', () => {
    const first = createDemoTrackSource();
    const second = createDemoTrackSource();
    expect(first.blob).not.toBe(second.blob);
    expect(first.title).toBe(second.title);
    expect(first.artist).toBe(second.artist);
    expect(first.fileName).toBe('vinyl-deck-demo.wav');
    expect(first.durationSec).toBeGreaterThan(0);
  });
});
