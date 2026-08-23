import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const sampleRate = 48_000;
const durationSeconds = 1.8;
const samples = new Float32Array(Math.round(sampleRate * durationSeconds));
let seed = 0x726f6f6d;

function noise() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) / 0xffffffff) * 2 - 1;
}

function addPulse(time, frequency, length, gain) {
  const start = Math.round(time * sampleRate);
  const frames = Math.round(length * sampleRate);
  for (let frame = 0; frame < frames && start + frame < samples.length; frame += 1) {
    const seconds = frame / sampleRate;
    const envelope = Math.exp(-seconds * 23) * Math.min(1, seconds * 900);
    const body = Math.sin(2 * Math.PI * frequency * seconds);
    const overtone = 0.42 * Math.sin(2 * Math.PI * frequency * 2.41 * seconds);
    const strike = noise() * Math.exp(-seconds * 95) * 0.7;
    samples[start + frame] += gain * envelope * (body + overtone + strike);
  }
}

addPulse(0.08, 165, 0.32, 0.72);
addPulse(0.36, 247, 0.26, 0.62);
addPulse(0.61, 330, 0.24, 0.58);
addPulse(0.92, 220, 0.42, 0.74);
addPulse(1.32, 494, 0.28, 0.5);

let peak = 1e-9;
for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
const scale = 0.82 / peak;

const wav = new ArrayBuffer(44 + samples.length * 2);
const view = new DataView(wav);
const text = (offset, value) =>
  [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
text(0, "RIFF");
view.setUint32(4, 36 + samples.length * 2, true);
text(8, "WAVE");
text(12, "fmt ");
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 1, true);
view.setUint32(24, sampleRate, true);
view.setUint32(28, sampleRate * 2, true);
view.setUint16(32, 2, true);
view.setUint16(34, 16, true);
text(36, "data");
view.setUint32(40, samples.length * 2, true);
for (let index = 0; index < samples.length; index += 1) {
  view.setInt16(44 + index * 2, samples[index] * scale * 0x7fff, true);
}

const output = resolve(process.argv[2] ?? "public/room-simulator/demo/echo-pulse.wav");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, Buffer.from(wav));
console.log(`Wrote original demo signal to ${output}`);
