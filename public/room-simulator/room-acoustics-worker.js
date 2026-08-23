import { instantiate } from "./wasm/room-acoustics.js";
import {
  createRoomMesh,
  solveEarlyPaths,
  solveMeshEarlyPaths,
  synthesizeEarly,
  synthesizeTail,
  tailCalibrationGain,
} from "./room-acoustics-core.js";

const wasm = WebAssembly.compileStreaming(
  fetch(new URL("./wasm/room-acoustics.wasm", import.meta.url)),
).then((module) => instantiate(module));

const HRTF_PROFILE_IDS = [
  "pp3",
  "pp13",
  "pp21",
  "pp28",
  "pp29",
  "pp32",
  "pp34",
  "pp40",
  "pp46",
  "pp51",
  "pp58",
  "pp75",
  "pp83",
  "pp86",
  "pp87",
  "pp88",
  "pp96",
];
const HRTF_DIRECTIONS = [
  [0, 0],
  [30, 0],
  [60, 0],
  [90, 0],
  [120, 0],
  [150, 0],
  [180, 0],
  [210, 0],
  [240, 0],
  [270, 0],
  [300, 0],
  [330, 0],
  [0, -30],
  [0, 30],
  [0, 60],
  [0, 90],
  [180, 30],
  [180, 60],
  [180, -30],
];
const HRTF_LENGTH = 256;
let hrtfPackPromise;

function loadHrtfPack() {
  hrtfPackPromise ??= fetch(new URL("./hrtf/hutubs-19.bin", import.meta.url))
    .then((response) => {
      if (!response.ok) throw new Error(`Could not load headphone profiles (${response.status})`);
      return response.arrayBuffer();
    })
    .then((buffer) => new Float32Array(buffer));
  return hrtfPackPromise;
}

async function renderHeadProfile(renderBinauralEarly, paths, config) {
  self.postMessage({ type: "progress", message: "Applying the selected head profile" });
  const pack = await loadHrtfPack();
  const profileIndex = Math.max(0, HRTF_PROFILE_IDS.indexOf(config.hrtfProfile));
  const profileStride = HRTF_DIRECTIONS.length * 2 * HRTF_LENGTH;
  const profile = pack.slice(profileIndex * profileStride, (profileIndex + 1) * profileStride);
  if (profile.length !== profileStride)
    throw new Error("The selected headphone profile is incomplete");
  const delays = new Float64Array(paths.map((path) => path.delay));
  const arrivalDirections = new Float64Array(
    paths.flatMap((path) => {
      const previous = path.points.at(-2);
      return previous.map((value, axis) => value - config.microphone[axis]);
    }),
  );
  const bandAmplitudes = new Float64Array(paths.flatMap((path) => path.bandAmplitudes));
  const packedBinaural = renderBinauralEarly(
    delays,
    arrivalDirections,
    bandAmplitudes,
    new Float64Array(HRTF_DIRECTIONS.flat()),
    profile,
    HRTF_LENGTH,
    (config.microphoneYaw * Math.PI) / 180,
    config.sampleRate,
    config.durationSeconds,
  );
  const sampleCount = Math.round(config.sampleRate * config.durationSeconds);
  return {
    left: packedBinaural.slice(0, sampleCount),
    right: packedBinaural.slice(sampleCount),
  };
}

self.onmessage = async ({ data: config }) => {
  try {
    const { renderBinauralEarly, traceLateTail } = await wasm;
    if (config.task === "head-profile") {
      const binauralEarly = await renderHeadProfile(renderBinauralEarly, config.paths, config);
      self.postMessage({ type: "head-profile-complete", binauralEarly }, [
        binauralEarly.left.buffer,
        binauralEarly.right.buffer,
      ]);
      return;
    }
    const channel = config.channel ? `${config.channel}: ` : "";
    const mesh = createRoomMesh(config);
    self.postMessage({ type: "progress", message: `${channel}solving exact early paths` });
    const meshEarly = ["cylinder", "sphere", "ring"].includes(config.preset);
    const paths = meshEarly ? solveMeshEarlyPaths(config, mesh) : solveEarlyPaths(config);
    if (!paths.length) throw new Error("No geometric path reaches the microphone");
    const early = synthesizeEarly(paths, config.sampleRate, config.durationSeconds);
    const latestEarly = Math.max(...paths.map((path) => path.delay));
    const tailStart = Math.max(0.08, latestEarly + 0.005);
    self.postMessage({
      type: "progress",
      message: `${channel}tracing ${config.rayCount.toLocaleString()} rays in 3D`,
    });
    const packed = traceLateTail(
      mesh.vertices,
      mesh.triangles,
      mesh.materials,
      mesh.bvhBounds,
      mesh.bvhMeta,
      ...config.source,
      ...config.microphone,
      new Float64Array(config.alpha),
      config.durationSeconds,
      config.rayCount,
      config.receiverRadius,
      2,
      tailStart,
      new Float64Array(config.scattering),
      (config.sourceYaw * Math.PI) / 180,
      config.sourcePattern === "cardioid" ? 1 : 0,
      (config.microphoneYaw * Math.PI) / 180,
      config.microphonePattern === "cardioid" ? 1 : 0,
      config.seed,
      80,
    );
    const binCount = Math.round(packed[7]);
    const sampleCount = Math.round(packed[8]);
    const maxSamplePoints = Math.round(packed[9]);
    const bandSize = binCount * 8;
    const histogram = Array.from({ length: 8 }, (_, band) =>
      packed.slice(10 + band * binCount, 10 + (band + 1) * binCount),
    );
    const standardError = Array.from({ length: 8 }, (_, band) =>
      packed.slice(10 + bandSize + band * binCount, 10 + bandSize + (band + 1) * binCount),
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
    self.postMessage({ type: "progress", message: `${channel}synthesizing the late field` });
    const tail = synthesizeTail(
      histogram,
      packed[1],
      packed[2],
      config.sampleRate,
      config.durationSeconds,
      config.seed,
    );
    const tailGain = tailCalibrationGain(early, tail);
    if (tailGain < 1) {
      for (let index = 0; index < tail.length; index += 1) tail[index] *= tailGain;
    }
    const combined = new Float32Array(early.length);
    for (let index = 0; index < combined.length; index += 1)
      combined[index] = early[index] + tail[index];
    let binauralEarly;
    if (config.outputMode === "headphones") {
      binauralEarly = await renderHeadProfile(renderBinauralEarly, paths, config);
    }
    self.postMessage(
      {
        type: "complete",
        early,
        tail,
        combined,
        binauralEarly,
        paths,
        sampledRays,
        stats: {
          captures: packed[0],
          binSeconds: packed[1],
          tailStart: packed[2],
          receiverRadius: packed[3],
          normalization: packed[4],
          rt60: packed[5],
          rays: packed[6],
          binCount,
          standardError: standardError.map((band) => Array.from(band)),
          histogram: histogram.map((band) => Array.from(band)),
        },
      },
      [
        early.buffer,
        tail.buffer,
        combined.buffer,
        ...(binauralEarly ? [binauralEarly.left.buffer, binauralEarly.right.buffer] : []),
      ],
    );
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
