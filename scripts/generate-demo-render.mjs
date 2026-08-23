import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { instantiate } from "../public/room-simulator/wasm/room-acoustics.js";
import {
  DEFAULT_ALPHA,
  DEFAULT_SCATTERING,
  createRoomMesh,
  encodeStereoFloatWav,
  solveEarlyPaths,
  synthesizeTail,
  tailCalibrationGain,
} from "../public/room-simulator/room-acoustics-core.js";

const sampleRate = 48_000;
const responseSeconds = 1;
const rayCount = 20_000;
const seed = 20260820;
const source = [1.4, 6.2, 1.4];
const head = { position: [6.25, 4.28, 1.4], yaw: 90 };
const halfEarSpacing = 0.09;
const hrtfDirections = [
  [0, 0], [30, 0], [60, 0], [90, 0], [120, 0], [150, 0],
  [180, 0], [210, 0], [240, 0], [270, 0], [300, 0], [330, 0],
  [0, -30], [0, 30], [0, 60], [0, 90], [180, 30], [180, 60], [180, -30],
];
const hrtfIds = [
  "pp3", "pp13", "pp21", "pp28", "pp29", "pp32", "pp34", "pp40", "pp46",
  "pp51", "pp58", "pp75", "pp83", "pp86", "pp87", "pp88", "pp96",
];
const base = {
  preset: "u-corridor",
  width: 8,
  depth: 8,
  height: 2.8,
  armWidth: 3,
  baseDepth: 3,
  source,
  alpha: DEFAULT_ALPHA,
  scattering: DEFAULT_SCATTERING,
  sourcePattern: "omni",
  sourceYaw: 0,
  microphonePattern: "omni",
  microphoneYaw: head.yaw,
  order: 3,
};

function earPositions() {
  const yaw = (head.yaw * Math.PI) / 180;
  const left = [-Math.sin(yaw) * halfEarSpacing, Math.cos(yaw) * halfEarSpacing];
  return {
    L: [head.position[0] + left[0], head.position[1] + left[1], head.position[2]],
    R: [head.position[0] - left[0], head.position[1] - left[1], head.position[2]],
  };
}

function traceEar(traceLateTail, mesh, microphone) {
  const config = { ...base, microphone };
  const paths = solveEarlyPaths(config);
  const latestEarly = Math.max(...paths.map((path) => path.delay));
  const tailStart = Math.max(0.08, latestEarly + 0.005);
  const packed = traceLateTail(
    mesh.vertices,
    mesh.triangles,
    mesh.materials,
    mesh.bvhBounds,
    mesh.bvhMeta,
    ...source,
    ...microphone,
    new Float64Array(DEFAULT_ALPHA),
    responseSeconds,
    rayCount,
    0.2,
    2,
    tailStart,
    new Float64Array(DEFAULT_SCATTERING),
    0,
    0,
    (head.yaw * Math.PI) / 180,
    0,
    seed,
    80,
  );
  const binCount = Math.round(packed[7]);
  const sampleCount = Math.round(packed[8]);
  const maxSamplePoints = Math.round(packed[9]);
  const bandSize = binCount * 8;
  const histogram = Array.from({ length: 8 }, (_, band) =>
    packed.slice(10 + band * binCount, 10 + (band + 1) * binCount),
  );
  const sampleWidth = 1 + maxSamplePoints * 3;
  const sampleOffset = 10 + bandSize * 2;
  const sampledRays = Array.from({ length: sampleCount }, (_, sample) => {
    const offset = sampleOffset + sample * sampleWidth;
    const pointCount = Math.round(packed[offset]);
    return {
      points: Array.from({ length: pointCount }, (_, point) =>
        Array.from(packed.slice(offset + 1 + point * 3, offset + 4 + point * 3)),
      ),
    };
  });
  return {
    response: synthesizeTail(
      histogram,
      packed[1],
      packed[2],
      sampleRate,
      responseSeconds,
      seed,
    ),
    sampledRays,
    captures: packed[0],
    rt60: packed[5],
  };
}

function decodePcm16MonoWav(bytes) {
  if (bytes.subarray(0, 4).toString() !== "RIFF" || bytes.readUInt16LE(20) !== 1)
    throw new Error("The demo source must be a PCM WAV file");
  if (bytes.readUInt16LE(22) !== 1 || bytes.readUInt16LE(34) !== 16)
    throw new Error("The demo source must be mono 16-bit audio");
  const output = new Float32Array((bytes.length - 44) / 2);
  for (let index = 0; index < output.length; index += 1)
    output[index] = bytes.readInt16LE(44 + index * 2) / 0x8000;
  return output;
}

function fft(real, imaginary, inverse = false) {
  const length = real.length;
  for (let index = 1, reversed = 0; index < length; index += 1) {
    let bit = length >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
    }
  }
  for (let size = 2; size <= length; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);
    for (let start = 0; start < length; start += size) {
      let twiddleReal = 1;
      let twiddleImaginary = 0;
      for (let offset = 0; offset < size / 2; offset += 1) {
        const even = start + offset;
        const odd = even + size / 2;
        const oddReal = real[odd] * twiddleReal - imaginary[odd] * twiddleImaginary;
        const oddImaginary = real[odd] * twiddleImaginary + imaginary[odd] * twiddleReal;
        real[odd] = real[even] - oddReal;
        imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal;
        imaginary[even] += oddImaginary;
        const nextReal = twiddleReal * stepReal - twiddleImaginary * stepImaginary;
        twiddleImaginary = twiddleReal * stepImaginary + twiddleImaginary * stepReal;
        twiddleReal = nextReal;
      }
    }
  }
  if (inverse) {
    for (let index = 0; index < length; index += 1) {
      real[index] /= length;
      imaginary[index] /= length;
    }
  }
}

function convolver(input, maximumResponseLength) {
  const outputLength = input.length + maximumResponseLength - 1;
  let fftLength = 1;
  while (fftLength < outputLength) fftLength <<= 1;
  const inputReal = new Float64Array(fftLength);
  const inputImaginary = new Float64Array(fftLength);
  inputReal.set(input);
  fft(inputReal, inputImaginary);
  return (response) => {
    const real = new Float64Array(fftLength);
    const imaginary = new Float64Array(fftLength);
    real.set(response);
    fft(real, imaginary);
    for (let index = 0; index < fftLength; index += 1) {
      const productReal = inputReal[index] * real[index] - inputImaginary[index] * imaginary[index];
      const productImaginary = inputReal[index] * imaginary[index] + inputImaginary[index] * real[index];
      real[index] = productReal;
      imaginary[index] = productImaginary;
    }
    fft(real, imaginary, true);
    return Float32Array.from(real.slice(0, outputLength));
  };
}

const outputDirectory = resolve(process.argv[2] ?? "public/room-simulator/demo");
await mkdir(outputDirectory, { recursive: true });
const wasmBytes = await readFile(new URL("../public/room-simulator/wasm/room-acoustics.wasm", import.meta.url));
const { renderBinauralEarly, traceLateTail } = await instantiate(
  await WebAssembly.compile(wasmBytes),
);
const mesh = createRoomMesh({ ...base, microphone: head.position });
const paths = solveEarlyPaths({ ...base, microphone: head.position });
const ears = earPositions();
const leftTail = traceEar(traceLateTail, mesh, ears.L);
const rightTail = traceEar(traceLateTail, mesh, ears.R);

const hrtfBytes = await readFile(new URL("../public/room-simulator/hrtf/hutubs-19.bin", import.meta.url));
const hrtfPack = new Float32Array(
  hrtfBytes.buffer,
  hrtfBytes.byteOffset,
  hrtfBytes.byteLength / Float32Array.BYTES_PER_ELEMENT,
);
const profileStride = hrtfDirections.length * 2 * 256;
const profileIndex = hrtfIds.indexOf("pp96");
const profile = hrtfPack.slice(profileIndex * profileStride, (profileIndex + 1) * profileStride);
const delays = new Float64Array(paths.map((path) => path.delay));
const arrivals = new Float64Array(
  paths.flatMap((path) => {
    const previous = path.points.at(-2);
    return previous.map((value, axis) => value - head.position[axis]);
  }),
);
const amplitudes = new Float64Array(paths.flatMap((path) => path.bandAmplitudes));
const binaural = renderBinauralEarly(
  delays,
  arrivals,
  amplitudes,
  new Float64Array(hrtfDirections.flat()),
  profile,
  256,
  (head.yaw * Math.PI) / 180,
  sampleRate,
  responseSeconds,
);
const earlyLeft = binaural.slice(0, sampleRate * responseSeconds);
const earlyRight = binaural.slice(sampleRate * responseSeconds);
const leftTailGain = tailCalibrationGain(earlyLeft, leftTail.response);
const rightTailGain = tailCalibrationGain(earlyRight, rightTail.response);
for (let index = 0; index < leftTail.response.length; index += 1) {
  leftTail.response[index] *= leftTailGain;
  rightTail.response[index] *= rightTailGain;
}
const sourceBytes = await readFile(resolve(outputDirectory, "echo-pulse.wav"));
const input = decodePcm16MonoWav(sourceBytes);
const convolve = convolver(input, sampleRate * responseSeconds);
const earlyAudioLeft = convolve(earlyLeft);
const earlyAudioRight = convolve(earlyRight);
const tailAudioLeft = convolve(leftTail.response);
const tailAudioRight = convolve(rightTail.response);
const combinedLeft = Float32Array.from(earlyAudioLeft, (sample, index) => sample + tailAudioLeft[index]);
const combinedRight = Float32Array.from(earlyAudioRight, (sample, index) => sample + tailAudioRight[index]);
let peak = 1e-9;
for (const channel of [combinedLeft, combinedRight])
  for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
const gain = 0.891250938 / peak;
const normalize = (samples) => Float32Array.from(samples, (sample) => sample * gain);
const tailPack = new Float32Array(leftTail.response.length + rightTail.response.length);
tailPack.set(leftTail.response);
tailPack.set(rightTail.response, leftTail.response.length);
const state = {
  version: 3,
  label: "Echo pulse in a U corridor",
  configuration: {
    preset: base.preset,
    source,
    head,
    hrtfProfile: "pp96",
    rayCount,
  },
  paths,
  sampledRays: leftTail.sampledRays,
  stats: {
    captures: leftTail.captures + rightTail.captures,
    rt60: (leftTail.rt60 + rightTail.rt60) / 2,
  },
};

await Promise.all([
  writeFile(resolve(outputDirectory, "early.wav"), Buffer.from(encodeStereoFloatWav(normalize(earlyAudioLeft), normalize(earlyAudioRight), sampleRate))),
  writeFile(resolve(outputDirectory, "tail.wav"), Buffer.from(encodeStereoFloatWav(normalize(tailAudioLeft), normalize(tailAudioRight), sampleRate))),
  writeFile(resolve(outputDirectory, "combined.wav"), Buffer.from(encodeStereoFloatWav(normalize(combinedLeft), normalize(combinedRight), sampleRate))),
  writeFile(resolve(outputDirectory, "tail-response.f32"), Buffer.from(tailPack.buffer)),
  writeFile(resolve(outputDirectory, "state.json"), JSON.stringify(state)),
]);

console.log(`Wrote binaural demo render to ${outputDirectory}`);
