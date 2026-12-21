export const DEMO_SAMPLE_RATE = 22050;
export const DEMO_TITLE = 'Ночной эфир';
export const DEMO_ARTIST = 'Vinyl Deck';
export const DEMO_FILE_NAME = 'vinyl-deck-demo.wav';

const BPM = 92;
const BEATS = 32;
const TAU = Math.PI * 2;

type Chord = readonly [number, number, number, number];

const CHORDS: readonly Chord[] = [
  [146.83, 174.61, 220.0, 261.63],
  [98.0, 146.83, 196.0, 233.08],
  [110.0, 130.81, 164.81, 196.0],
  [82.41, 123.47, 164.81, 196.0],
];

const FALLBACK_CHORD: Chord = [146.83, 174.61, 220.0, 261.63];
const ARP_STEPS: readonly number[] = [0, 2, 1, 3, 2, 1, 3, 2];

export const DEMO_SAMPLE_COUNT = Math.floor(BEATS * (60 / BPM) * DEMO_SAMPLE_RATE);
export const DEMO_DURATION_SEC = DEMO_SAMPLE_COUNT / DEMO_SAMPLE_RATE;

function pseudoNoise(index: number): number {
  const value = Math.sin(index * 12.9898) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

function renderDemoSamples(): Int16Array {
  const beat = 60 / BPM;
  const bar = beat * 4;
  const eighth = beat / 2;
  const samples = new Int16Array(DEMO_SAMPLE_COUNT);

  for (let index = 0; index < DEMO_SAMPLE_COUNT; index += 1) {
    const time = index / DEMO_SAMPLE_RATE;
    const barPosition = (time / bar) % CHORDS.length;
    const chord = CHORDS[Math.floor(barPosition)] ?? FALLBACK_CHORD;
    const localBar = time % bar;
    const padEnvelope = Math.min(1, localBar / 0.25) * Math.min(1, (bar - localBar) / 0.25);

    let sample = 0;
    for (const frequency of chord) {
      sample += Math.sin(TAU * frequency * time) * 0.085;
      sample += Math.sin(TAU * frequency * 2 * time) * 0.022;
      sample += Math.sin(TAU * frequency * 0.5 * time + 0.6) * 0.035;
    }
    sample *= padEnvelope;

    const beatPosition = (time % beat) / beat;
    const beatTime = beatPosition * beat;
    const bassFrequency = chord[0] * 0.5;
    const bass =
      (Math.sin(TAU * bassFrequency * beatTime) +
        0.35 * Math.sin(TAU * bassFrequency * 2 * beatTime)) *
      Math.exp(-beatPosition * 2.8) *
      0.26;
    sample += bass;

    const kick =
      Math.sin(TAU * (47 * beatTime + 2.1 * (1 - Math.exp(-beatTime * 32)))) *
      Math.exp(-beatTime * 17) *
      0.5;
    sample += kick;

    const eighthPosition = (time % eighth) / eighth;
    const eighthTime = eighthPosition * eighth;
    const arpFrequency =
      (chord[ARP_STEPS[Math.floor(time / eighth) % ARP_STEPS.length] ?? 0] ?? 220) * 2;
    const arp = Math.sin(TAU * arpFrequency * eighthTime) * Math.exp(-eighthTime * 11) * 0.055;
    sample += arp;

    const hat = pseudoNoise(index) * Math.exp(-eighthTime * 70) * 0.045;
    sample += hat;

    const shaped = Math.tanh(sample * 1.35) * 0.82;
    samples[index] = Math.max(-32767, Math.min(32767, Math.round(shaped * 32767)));
  }

  return samples;
}

let cachedSamples: Int16Array | null = null;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

function encodeWav(samples: Int16Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(44 + index * bytesPerSample, samples[index] ?? 0, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface DemoTrackSource {
  blob: Blob;
  fileName: string;
  title: string;
  artist: string;
  durationSec: number;
}

export function createDemoTrackSource(): DemoTrackSource {
  cachedSamples ??= renderDemoSamples();
  return {
    blob: encodeWav(cachedSamples, DEMO_SAMPLE_RATE),
    fileName: DEMO_FILE_NAME,
    title: DEMO_TITLE,
    artist: DEMO_ARTIST,
    durationSec: DEMO_DURATION_SEC,
  };
}
