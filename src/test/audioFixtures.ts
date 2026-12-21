const textEncoder = new TextEncoder();

function ascii(value: string): number[] {
  return [...value].map((char) => char.charCodeAt(0));
}

function syncsafe(value: number): number[] {
  return [(value >>> 21) & 0x7f, (value >>> 14) & 0x7f, (value >>> 7) & 0x7f, value & 0x7f];
}

function textFrame(id: string, text: string): number[] {
  const payload = [3, ...textEncoder.encode(text)];
  return [...ascii(id), ...syncsafe(payload.length), 0, 0, ...payload];
}

function pictureFrame(mime: string, bytes: Uint8Array): number[] {
  const payload = [3, ...ascii(mime), 0, 3, 0, ...bytes];
  return [...ascii('APIC'), ...syncsafe(payload.length), 0, 0, ...payload];
}

function mp3Frames(count: number): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const frame = new Array<number>(417).fill(0);
    frame[0] = 0xff;
    frame[1] = 0xfb;
    frame[2] = 0x90;
    frame[3] = 0x64;
    bytes.push(...frame);
  }
  return bytes;
}

const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export const FIXTURE_COVER_BYTES: Uint8Array<ArrayBuffer> = new Uint8Array(
  Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64'),
);

export function buildId3Fixture(): Uint8Array<ArrayBuffer> {
  const frames = [
    ...textFrame('TIT2', 'Ночной трамвай'),
    ...textFrame('TPE1', 'Мастерская плёнка'),
    ...textFrame('TALB', 'Пробный тираж'),
    ...pictureFrame('image/png', FIXTURE_COVER_BYTES),
  ];
  const header = [...ascii('ID3'), 4, 0, 0, ...syncsafe(frames.length)];
  return Uint8Array.from([...header, ...frames, ...mp3Frames(12)]);
}

export function buildGarbageFixture(): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length: 256 }, (_, index) => (index * 37) % 251);
}
