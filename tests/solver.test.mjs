import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { instantiate } from "../public/room-simulator/wasm/room-acoustics.js";
import {
  DEFAULT_ALPHA,
  DEFAULT_SCATTERING,
  createRoomMesh,
  encodeStereoFloatWav,
  solveMeshEarlyPaths,
  solveEarlyPaths,
  synthesizeEarly,
  synthesizeTail,
  tailCalibrationGain,
} from "../public/room-simulator/room-acoustics-core.js";

const bytes = await readFile(new URL("../public/room-simulator/wasm/room-acoustics.wasm", import.meta.url));
const { renderBinauralEarly, traceLateTail, version } = await instantiate(
  await WebAssembly.compile(bytes),
);
const config = {
  width: 8,
  depth: 8,
  height: 2.8,
  armWidth: 3,
  baseDepth: 3,
  source: [1.4, 6.2, 1.4],
  microphone: [6.3, 4.2, 1.4],
  alpha: DEFAULT_ALPHA,
  scattering: DEFAULT_SCATTERING,
  sourcePattern: "cardioid",
  sourceYaw: 270,
  microphonePattern: "cardioid",
  microphoneYaw: 180,
  order: 3,
};

function trace(rayCount = 2_000, overrides = {}) {
  const settings = { ...config, ...overrides };
  const mesh = createRoomMesh(settings);
  return traceLateTail(
    mesh.vertices,
    mesh.triangles,
    mesh.materials,
    mesh.bvhBounds,
    mesh.bvhMeta,
    ...settings.source,
    ...settings.microphone,
    new Float64Array(settings.alpha),
    1,
    rayCount,
    0.2,
    2,
    0.08,
    new Float64Array(settings.scattering),
    (settings.sourceYaw * Math.PI) / 180,
    settings.sourcePattern === "cardioid" ? 1 : 0,
    (settings.microphoneYaw * Math.PI) / 180,
    settings.microphonePattern === "cardioid" ? 1 : 0,
    20260820,
    80,
  );
}

test("every room preset produces an accelerated closed mesh", () => {
  for (const preset of ["u-corridor", "shoebox", "echo-hall", "cylinder", "sphere", "ring"]) {
    const settings = { ...config, preset };
    const mesh = createRoomMesh(settings);
    assert.ok(mesh.vertices.length >= 24, `${preset} has no usable vertices`);
    assert.ok(mesh.triangles.length >= 36, `${preset} has no usable triangles`);
    assert.equal(mesh.materials.length, mesh.triangles.length / 3);
    assert.equal(mesh.bvhBounds.length / 6, mesh.bvhMeta.length / 4);
  }
});

test("curved presets produce direct or first-order mesh paths", () => {
  for (const preset of ["cylinder", "sphere", "ring"]) {
    const settings = { ...config, preset, sourcePattern: "omni", microphonePattern: "omni" };
    const paths = solveMeshEarlyPaths(settings);
    assert.ok(paths.length > 0, `${preset} produced no early path`);
    assert.ok(paths.some((path) => path.order <= 1));
  }
});

test("the solver contract and deterministic ray trace remain stable", () => {
  assert.equal(version(), 5);
  const first = trace(20_000);
  const second = trace(20_000);
  assert.deepEqual(first, second);
  assert.ok(first[0] > 2_400 && first[0] < 3_400, `unexpected capture count ${first[0]}`);
  assert.ok(first[5] > 0.8 && first[5] < 1.1, `unexpected decay ${first[5]}`);
});

test("the binaural renderer follows head-relative arrival direction", () => {
  const hrir = new Float32Array(2 * 2 * 4);
  hrir[0] = 1;
  hrir[4] = 0.2;
  hrir[8] = 0.2;
  hrir[12] = 1;
  const render = (yaw) =>
    renderBinauralEarly(
      new Float64Array([0.01]),
      new Float64Array([0, 1, 0]),
      new Float64Array(8).fill(1),
      new Float64Array([90, 0, 270, 0]),
      hrir,
      4,
      yaw,
      48_000,
      0.05,
    );
  const forward = render(0);
  const turned = render(Math.PI);
  const channelEnergy = (samples, ear) =>
    samples.slice(ear * 2_400, (ear + 1) * 2_400).reduce((sum, sample) => sum + sample * sample, 0);
  assert.ok(channelEnergy(forward, 0) > channelEnergy(forward, 1) * 20);
  assert.ok(channelEnergy(turned, 1) > channelEnergy(turned, 0) * 20);
});

test("bundled measured head profiles preserve a strong side cue and differ from each other", async () => {
  const profileBytes = await readFile(
    new URL("../public/room-simulator/hrtf/hutubs-19.bin", import.meta.url),
  );
  const profiles = new Float32Array(
    profileBytes.buffer,
    profileBytes.byteOffset,
    profileBytes.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
  const directions = new Float64Array([
    [0, 0], [30, 0], [60, 0], [90, 0], [120, 0], [150, 0],
    [180, 0], [210, 0], [240, 0], [270, 0], [300, 0], [330, 0],
    [0, -30], [0, 30], [0, 60], [0, 90], [180, 30], [180, 60], [180, -30],
  ].flat());
  const profileLength = 19 * 2 * 256;
  const renderProfile = (profileIndex) =>
    renderBinauralEarly(
      new Float64Array([0.01]),
      new Float64Array([0, 1, 0]),
      new Float64Array(8).fill(0.1),
      directions,
      profiles.slice(profileIndex * profileLength, (profileIndex + 1) * profileLength),
      256,
      0,
      48_000,
      0.05,
    );
  const first = renderProfile(0);
  const reference = renderProfile(16);
  const channelLength = 2_400;
  const energy = (response, ear) =>
    response
      .slice(ear * channelLength, (ear + 1) * channelLength)
      .reduce((sum, sample) => sum + sample * sample, 0);
  assert.ok(energy(first, 0) > energy(first, 1) * 20);
  assert.ok(energy(reference, 0) > energy(reference, 1) * 20);
  assert.notDeepEqual(first, reference);
});

test("late-field calibration cannot bury the resolved spatial cue", () => {
  const early = new Float32Array([0, 0.5, -0.25]);
  const tail = new Float32Array([0, 4, -2]);
  const gain = tailCalibrationGain(early, tail);
  assert.ok(Math.abs(gain - 0.03952847075210474) < 1e-12);
  assert.ok(Math.max(...tail.map((sample) => Math.abs(sample * gain))) <= 0.5 * 10 ** (-10 / 20) + 1e-7);
});

test("the early solver includes diffraction and vertical reflections", () => {
  const paths = solveEarlyPaths(config);
  assert.equal(paths.filter((path) => path.kind !== "diffraction").length, 13);
  assert.equal(paths.filter((path) => path.kind === "diffraction").length, 1);
  assert.ok(paths.some((path) => path.surfaces.includes("floor")));
  assert.ok(paths.some((path) => path.surfaces.includes("ceiling")));
  assert.ok(synthesizeEarly(paths, 48_000, 1).some((sample) => sample !== 0));
});

test("frequency-dependent scattering changes the late field", () => {
  const frequencyDependent = trace();
  const scalar = trace(2_000, { scattering: Array(8).fill(0.2) });
  const histogramLength = 8 * frequencyDependent[7];
  assert.notDeepEqual(
    frequencyDependent.subarray(10, 10 + histogramLength),
    scalar.subarray(10, 10 + histogramLength),
  );
});

test("tail synthesis and stereo WAV encoding preserve their contracts", () => {
  const packed = trace();
  const bins = packed[7];
  const histogram = Array.from({ length: 8 }, (_, band) =>
    packed.slice(10 + band * bins, 10 + (band + 1) * bins),
  );
  const tail = synthesizeTail(histogram, packed[1], packed[2], 48_000, 1, 20260820);
  assert.equal(tail.length, 48_000);
  assert.ok(tail.some((sample) => sample !== 0));
  const wav = new DataView(
    encodeStereoFloatWav(new Float32Array([0.25]), new Float32Array([-0.25]), 48_000),
  );
  assert.equal(wav.getUint16(22, true), 2);
  assert.equal(wav.getFloat32(44, true), 0.25);
  assert.equal(wav.getFloat32(48, true), -0.25);
});

test("the first-run experiment ships with playable audio and traced state", async () => {
  const demo = new URL("../public/room-simulator/demo/", import.meta.url);
  const [source, combined, early, tailAudio, tailResponse, stateBytes] = await Promise.all([
    readFile(new URL("echo-pulse.wav", demo)),
    readFile(new URL("combined.wav", demo)),
    readFile(new URL("early.wav", demo)),
    readFile(new URL("tail.wav", demo)),
    readFile(new URL("tail-response.f32", demo)),
    readFile(new URL("state.json", demo)),
  ]);
  const state = JSON.parse(stateBytes.toString("utf8"));
  assert.equal(source.subarray(0, 4).toString(), "RIFF");
  for (const rendered of [combined, early, tailAudio]) {
    assert.equal(rendered.subarray(0, 4).toString(), "RIFF");
    assert.equal(rendered.readUInt16LE(20), 3, "rendered demo must use floating-point audio");
    assert.equal(rendered.readUInt16LE(22), 2, "rendered demo must remain stereo");
  }
  assert.equal(tailResponse.byteLength, 2 * 48_000 * Float32Array.BYTES_PER_ELEMENT);
  const tails = new Float32Array(
    tailResponse.buffer,
    tailResponse.byteOffset,
    tailResponse.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
  assert.notDeepEqual(
    tails.slice(0, 48_000),
    tails.slice(48_000),
    "headphone tail must preserve separate left- and right-ear captures",
  );
  assert.equal(state.version, 3);
  assert.equal(state.configuration.preset, "u-corridor");
  assert.deepEqual(state.configuration.source, [1.4, 6.2, 1.4]);
  assert.deepEqual(state.configuration.head, {
    position: [6.25, 4.28, 1.4],
    yaw: 90,
  });
  assert.equal(state.configuration.hrtfProfile, "pp96");
  assert.equal(state.configuration.rayCount, 20_000);
  assert.ok(state.paths.length > 0);
  assert.ok(state.sampledRays.length > 0);
  assert.ok(state.stats.captures > 0);
  assert.ok(state.stats.rt60 > 0);
});
