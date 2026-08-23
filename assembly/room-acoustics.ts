/**
 * Shared numerical kernel for every Room / Signal preset.
 *
 * The browser-side geometry code turns shoeboxes, corridors, curved rooms,
 * rings, and echo halls into the same closed triangle-mesh representation.
 * This module therefore knows nothing about a particular floor plan. It
 * performs the expensive, reusable work: accelerated ray intersections,
 * frequency-dependent energy transport, decay statistics, and measured
 * head-response rendering.
 */

const PI: f64 = Math.PI;
const C: f64 = 343.0;
const BAND_COUNT: i32 = 8;
const SURFACE_COUNT: i32 = 10;
const HEADER_LENGTH: i32 = 10;
const SAMPLE_COUNT: i32 = 24;
const MAX_SAMPLE_POINTS: i32 = 21;
const SAMPLE_WIDTH: i32 = 1 + MAX_SAMPLE_POINTS * 3;
const BANDS = StaticArray.fromArray<f64>([63, 125, 250, 500, 1000, 2000, 4000, 8000]);

class Rng {
  state: u32;

  constructor(seed: u32) {
    this.state = seed == 0 ? 0x6d2b79f5 : seed;
  }

  next(): f64 {
    let value = this.state;
    value ^= value << 13;
    value ^= value >> 17;
    value ^= value << 5;
    this.state = value;
    return <f64>value / 4294967296.0;
  }
}

// The older planar prototype used these helpers directly. They remain here
// for compatibility, while all current room presets use the mesh tracer below.

@inline
function cross2(ax: f64, ay: f64, bx: f64, by: f64): f64 {
  return ax * by - ay * bx;
}

function fillPolygon(polygon: Float64Array, width: f64, depth: f64, armWidth: f64,
                     baseDepth: f64, roomKind: i32): void {
  const values = roomKind == 1
    ? [
      0.0, 0.0, width / 2.0, 0.0, width, 0.0, width, depth / 2.0,
      width, depth, width / 2.0, depth, 0.0, depth, 0.0, depth / 2.0,
    ]
    : [
      0.0, 0.0, width, 0.0, width, depth, width - armWidth, depth,
      width - armWidth, baseDepth, armWidth, baseDepth, armWidth, depth, 0.0, depth,
    ];
  for (let index = 0; index < 16; index++) polygon[index] = values[index];
}

function pointInPolygon(x: f64, y: f64, polygon: Float64Array): bool {
  let inside = false;
  for (let index = 0; index < 8; index++) {
    const next = (index + 1) & 7;
    const ax = polygon[index * 2];
    const ay = polygon[index * 2 + 1];
    const bx = polygon[next * 2];
    const by = polygon[next * 2 + 1];
    if ((ay > y) != (by > y)) {
      const crossingX = (bx - ax) * (y - ay) / (by - ay) + ax;
      if (x < crossingX) inside = !inside;
    }
  }
  return inside;
}

function fillSurfaces(polygon: Float64Array, height: f64, points: Float64Array,
                      normals: Float64Array, edgeStarts: Float64Array,
                      edgeEnds: Float64Array): void {
  for (let index = 0; index < 8; index++) {
    const next = (index + 1) & 7;
    const ax = polygon[index * 2];
    const ay = polygon[index * 2 + 1];
    const bx = polygon[next * 2];
    const by = polygon[next * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.sqrt(dx * dx + dy * dy);
    points[index * 3] = ax;
    points[index * 3 + 1] = ay;
    normals[index * 3] = -dy / length;
    normals[index * 3 + 1] = dx / length;
    edgeStarts[index * 2] = ax;
    edgeStarts[index * 2 + 1] = ay;
    edgeEnds[index * 2] = bx;
    edgeEnds[index * 2 + 1] = by;
  }
  points[8 * 3 + 2] = 0;
  normals[8 * 3 + 2] = 1;
  points[9 * 3 + 2] = height;
  normals[9 * 3 + 2] = -1;
}

function isoEnergyNepers(frequency: f64, temperatureC: f64, humidityPct: f64): f64 {
  const temperatureK = temperatureC + 273.15;
  const temperatureRatio = temperatureK / 293.15;
  const saturationRatio = Math.pow(10.0, -6.8346 * Math.pow(273.16 / temperatureK, 1.261) + 4.6151);
  const waterMolarPct = humidityPct * saturationRatio;
  const oxygenRelaxation = 24.0 + 4.04e4 * waterMolarPct * (0.02 + waterMolarPct) / (0.391 + waterMolarPct);
  const nitrogenRelaxation = Math.pow(temperatureRatio, -0.5) * (
    9.0 + 280.0 * waterMolarPct * Math.exp(-4.17 * (Math.pow(temperatureRatio, -1.0 / 3.0) - 1.0))
  );
  const classical = 1.84e-11 * Math.sqrt(temperatureRatio);
  const molecular = Math.pow(temperatureRatio, -2.5) * (
    0.01275 * Math.exp(-2239.1 / temperatureK) / (oxygenRelaxation + frequency * frequency / oxygenRelaxation)
    + 0.1068 * Math.exp(-3352.0 / temperatureK) / (nitrogenRelaxation + frequency * frequency / nitrogenRelaxation)
  );
  const dbPerMeter = 8.686 * frequency * frequency * (classical + molecular);
  return dbPerMeter * Math.LN10 / 10.0;
}

@inline
function horizontalDirectivityGain(dx: f64, dy: f64, dz: f64, yawRadians: f64, cardioidAmount: f64): f64 {
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length <= 1e-12 || cardioidAmount <= 0) return 1.0;
  const cosine = (dx * Math.cos(yawRadians) + dy * Math.sin(yawRadians)) / length;
  const cardioid = 0.5 * (1.0 + Math.max(-1.0, Math.min(1.0, cosine)));
  return (1.0 - cardioidAmount) + cardioidAmount * cardioid;
}

@inline
function surfaceHit(surface: i32, ox: f64, oy: f64, oz: f64,
                    dx: f64, dy: f64, dz: f64, polygon: Float64Array,
                    height: f64, points: Float64Array, normals: Float64Array,
                    edgeStarts: Float64Array, edgeEnds: Float64Array): f64 {
  const nx = normals[surface * 3];
  const ny = normals[surface * 3 + 1];
  const nz = normals[surface * 3 + 2];
  const denominator = dx * nx + dy * ny + dz * nz;
  if (Math.abs(denominator) < 1e-10) return Infinity;
  const distance = (
    (points[surface * 3] - ox) * nx
    + (points[surface * 3 + 1] - oy) * ny
    + (points[surface * 3 + 2] - oz) * nz
  ) / denominator;
  if (distance <= 1e-7) return Infinity;
  const hx = ox + distance * dx;
  const hy = oy + distance * dy;
  const hz = oz + distance * dz;
  if (surface >= 8) return pointInPolygon(hx, hy, polygon) ? distance : Infinity;
  const ex = edgeEnds[surface * 2] - edgeStarts[surface * 2];
  const ey = edgeEnds[surface * 2 + 1] - edgeStarts[surface * 2 + 1];
  const edgeFraction = (
    (hx - edgeStarts[surface * 2]) * ex + (hy - edgeStarts[surface * 2 + 1]) * ey
  ) / (ex * ex + ey * ey);
  return edgeFraction >= -1e-8 && edgeFraction <= 1.0 + 1e-8 && hz >= -1e-8 && hz <= height + 1e-8
    ? distance : Infinity;
}

@inline
function rayHitsBounds(node: i32, ox: f64, oy: f64, oz: f64,
                       dx: f64, dy: f64, dz: f64, bounds: Float64Array,
                       maximumDistance: f64): bool {
  let minimum = 0.0;
  let maximum = maximumDistance;
  const offset = node * 6;
  for (let axis = 0; axis < 3; axis++) {
    const origin = axis == 0 ? ox : axis == 1 ? oy : oz;
    const direction = axis == 0 ? dx : axis == 1 ? dy : dz;
    const lower = bounds[offset + axis];
    const upper = bounds[offset + axis + 3];
    if (Math.abs(direction) < 1e-14) {
      if (origin < lower || origin > upper) return false;
      continue;
    }
    let first = (lower - origin) / direction;
    let second = (upper - origin) / direction;
    if (first > second) { const swap = first; first = second; second = swap; }
    minimum = Math.max(minimum, first);
    maximum = Math.min(maximum, second);
    if (maximum < minimum) return false;
  }
  return maximum >= Math.max(0.0, minimum);
}

function findMeshHit(ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64,
                     vertices: Float64Array, triangles: Int32Array,
                     bvhBounds: Float64Array, bvhMeta: Int32Array,
                     result: Float64Array): void {
  let nearest = Infinity;
  let nearestTriangle = -1;
  let nearestNx = 0.0, nearestNy = 0.0, nearestNz = 0.0;
  const stack = new Int32Array(128);
  let stackCount = 1;
  stack[0] = 0;
  while (stackCount > 0) {
    const node = stack[--stackCount];
    if (!rayHitsBounds(node, ox, oy, oz, dx, dy, dz, bvhBounds, nearest)) continue;
    const metaOffset = node * 4;
    const left = bvhMeta[metaOffset];
    const right = bvhMeta[metaOffset + 1];
    const start = bvhMeta[metaOffset + 2];
    const count = bvhMeta[metaOffset + 3];
    if (count == 0) {
      if (right >= 0 && stackCount < stack.length) stack[stackCount++] = right;
      if (left >= 0 && stackCount < stack.length) stack[stackCount++] = left;
      continue;
    }
    for (let triangle = start; triangle < start + count; triangle++) {
      const ia = triangles[triangle * 3] * 3;
      const ib = triangles[triangle * 3 + 1] * 3;
      const ic = triangles[triangle * 3 + 2] * 3;
      const ax = vertices[ia], ay = vertices[ia + 1], az = vertices[ia + 2];
      const edge1x = vertices[ib] - ax;
      const edge1y = vertices[ib + 1] - ay;
      const edge1z = vertices[ib + 2] - az;
      const edge2x = vertices[ic] - ax;
      const edge2y = vertices[ic + 1] - ay;
      const edge2z = vertices[ic + 2] - az;
      const px = dy * edge2z - dz * edge2y;
      const py = dz * edge2x - dx * edge2z;
      const pz = dx * edge2y - dy * edge2x;
      const determinant = edge1x * px + edge1y * py + edge1z * pz;
      if (Math.abs(determinant) < 1e-11) continue;
      const inverse = 1.0 / determinant;
      const tx = ox - ax, ty = oy - ay, tz = oz - az;
      const u = (tx * px + ty * py + tz * pz) * inverse;
      if (u < -1e-9 || u > 1.0 + 1e-9) continue;
      const qx = ty * edge1z - tz * edge1y;
      const qy = tz * edge1x - tx * edge1z;
      const qz = tx * edge1y - ty * edge1x;
      const v = (dx * qx + dy * qy + dz * qz) * inverse;
      if (v < -1e-9 || u + v > 1.0 + 1e-9) continue;
      const distance = (edge2x * qx + edge2y * qy + edge2z * qz) * inverse;
      if (distance <= 1e-7 || distance >= nearest) continue;
      let nx = edge1y * edge2z - edge1z * edge2y;
      let ny = edge1z * edge2x - edge1x * edge2z;
      let nz = edge1x * edge2y - edge1y * edge2x;
      const normalLength = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx /= normalLength; ny /= normalLength; nz /= normalLength;
      if (dx * nx + dy * ny + dz * nz > 0) { nx = -nx; ny = -ny; nz = -nz; }
      nearest = distance;
      nearestTriangle = triangle;
      nearestNx = nx; nearestNy = ny; nearestNz = nz;
    }
  }
  result[0] = nearest;
  result[1] = nearestTriangle;
  result[2] = nearestNx;
  result[3] = nearestNy;
  result[4] = nearestNz;
}

function schroederRt60(histogram: Float64Array, binCount: i32, binSeconds: f64): f64 {
  const integrated = new Float64Array(binCount);
  let running = 0.0;
  for (let bin = binCount - 1; bin >= 0; bin--) {
    for (let band = 0; band < BAND_COUNT; band++) running += histogram[band * binCount + bin];
    integrated[bin] = running;
  }
  if (integrated[0] <= 0) return -1;
  let count = 0;
  let sumT = 0.0;
  let sumDb = 0.0;
  let sumTT = 0.0;
  let sumTDb = 0.0;
  for (let bin = 0; bin < binCount; bin++) {
    const db = 10.0 * Math.log10(Math.max(integrated[bin] / integrated[0], 1e-15));
    if (db <= -5.0 && db >= -35.0) {
      const time = (<f64>bin + 0.5) * binSeconds;
      count++;
      sumT += time;
      sumDb += db;
      sumTT += time * time;
      sumTDb += time * db;
    }
  }
  if (count < 8) return -1;
  const slope = (count * sumTDb - sumT * sumDb) / (count * sumTT - sumT * sumT);
  return slope < 0 ? -60.0 / slope : -1;
}

/**
 * Trace the diffuse late field through an arbitrary closed triangle mesh.
 *
 * Each ray carries eight energy bands through one geometric path. A single
 * importance-sampled scattering decision chooses its outgoing direction at a
 * bounce, while weights preserve each band's own scattering coefficient.
 * Surface absorption and ISO 9613-1 air attenuation remove energy as the ray
 * travels. A small receiver sphere records Monte Carlo energy estimates; it
 * does not calibrate absolute playback level by itself.
 *
 * Return header + 8-band histogram + 8-band standard error + sampled ray paths.
 * Header: captures, binSeconds, tailStart, radius, normalization, rt60,
 *         rayCount, binCount, sampleCount, maxSamplePoints.
 */
export function traceLateTail(
  vertices: Float64Array, triangles: Int32Array, materials: Int32Array,
  bvhBounds: Float64Array, bvhMeta: Int32Array,
  sourceX: f64, sourceY: f64, sourceZ: f64,
  micX: f64, micY: f64, micZ: f64,
  alpha: Float64Array, durationSeconds: f64, rayCount: i32,
  receiverRadius: f64, binMilliseconds: f64, tailStartSeconds: f64,
  scattering: Float64Array,
  sourceYawRadians: f64, sourceCardioidAmount: f64,
  microphoneYawRadians: f64, microphoneCardioidAmount: f64,
  seed: u32, maxBounces: i32 = 80,
): Float64Array {
  assert(triangles.length % 3 == 0 && materials.length == triangles.length / 3);
  assert(alpha.length % BAND_COUNT == 0 && scattering.length == alpha.length);
  assert(bvhBounds.length % 6 == 0 && bvhMeta.length == bvhBounds.length / 6 * 4);
  assert(rayCount > 0 && durationSeconds > tailStartSeconds);
  const hit = new Float64Array(5);
  const binSeconds = binMilliseconds / 1000.0;
  const binCount = <i32>Math.ceil(durationSeconds / binSeconds);
  const histogram = new Float64Array(BAND_COUNT * binCount);
  const sumSquares = new Float64Array(BAND_COUNT * binCount);
  const perRay = new Float64Array(BAND_COUNT * binCount);
  const touched = new Int32Array(maxBounces);
  const energyNepers = new Float64Array(BAND_COUNT);
  for (let band = 0; band < BAND_COUNT; band++) {
    energyNepers[band] = isoEnergyNepers(BANDS[band], 20.0, 50.0);
  }
  const normalization = 1.0 / (4.0 * PI * PI * receiverRadius * receiverRadius);
  const rayEnergy = 1.0 / <f64>rayCount;
  const goldenAngle = PI * (3.0 - Math.sqrt(5.0));
  const rng = new Rng(seed);
  const sampleCount = <i32>Math.min(SAMPLE_COUNT, rayCount);
  const sampledPaths = new Float64Array(sampleCount * SAMPLE_WIDTH);
  let sampleSlot = 0;
  let captureCount = 0;

  for (let ray = 0; ray < rayCount; ray++) {
    let ox = sourceX;
    let oy = sourceY;
    let oz = sourceZ;
    const z = 1.0 - 2.0 * (<f64>ray + 0.5) / <f64>rayCount;
    const radial = Math.sqrt(Math.max(0, 1.0 - z * z));
    const azimuth = <f64>ray * goldenAngle;
    let dx = radial * Math.cos(azimuth);
    let dy = radial * Math.sin(azimuth);
    let dz = z;
    const energy = new Float64Array(BAND_COUNT);
    const sourceGain = horizontalDirectivityGain(
      dx, dy, dz, sourceYawRadians, sourceCardioidAmount,
    );
    for (let band = 0; band < BAND_COUNT; band++) energy[band] = rayEnergy * sourceGain * sourceGain;
    let travelled = 0.0;
    let touchedCount = 0;
    const sampleRay = sampleSlot < sampleCount
      ? <i32>Math.floor(<f64>sampleSlot * <f64>(rayCount - 1) / <f64>Math.max(1, sampleCount - 1))
      : -1;
    const recordSample = ray == sampleRay;
    let samplePointCount = 0;
    if (recordSample) {
      const sampleOffset = sampleSlot * SAMPLE_WIDTH;
      sampledPaths[sampleOffset + 1] = sourceX;
      sampledPaths[sampleOffset + 2] = sourceY;
      sampledPaths[sampleOffset + 3] = sourceZ;
      samplePointCount = 1;
    }

    for (let bounce = 0; bounce < maxBounces; bounce++) {
      findMeshHit(ox, oy, oz, dx, dy, dz, vertices, triangles, bvhBounds, bvhMeta, hit);
      const nearestDistance = hit[0];
      const nearestSurface = <i32>hit[1];
      if (nearestSurface < 0) break;
      const hx = ox + nearestDistance * dx;
      const hy = oy + nearestDistance * dy;
      const hz = oz + nearestDistance * dz;
      if (recordSample && samplePointCount < MAX_SAMPLE_POINTS) {
        const pointOffset = sampleSlot * SAMPLE_WIDTH + 1 + samplePointCount * 3;
        sampledPaths[pointOffset] = hx;
        sampledPaths[pointOffset + 1] = hy;
        sampledPaths[pointOffset + 2] = hz;
        samplePointCount++;
      }
      let receiverAlong = (micX - ox) * dx + (micY - oy) * dy + (micZ - oz) * dz;
      receiverAlong = Math.max(0, Math.min(nearestDistance, receiverAlong));
      const cx = ox + receiverAlong * dx;
      const cy = oy + receiverAlong * dy;
      const cz = oz + receiverAlong * dz;
      const receiverDistance = Math.sqrt(
        (micX - cx) * (micX - cx) + (micY - cy) * (micY - cy) + (micZ - cz) * (micZ - cz)
      );
      const arrival = (travelled + receiverAlong) / C;
      if (receiverDistance <= receiverRadius && arrival >= tailStartSeconds && arrival < durationSeconds) {
        const bin = <i32>Math.min(<f64>(binCount - 1), Math.floor(arrival / binSeconds));
        let alreadyTouched = false;
        for (let touch = 0; touch < touchedCount; touch++) {
          if (touched[touch] == bin) alreadyTouched = true;
        }
        if (!alreadyTouched && touchedCount < maxBounces) touched[touchedCount++] = bin;
        for (let band = 0; band < BAND_COUNT; band++) {
          const microphoneGain = horizontalDirectivityGain(
            -dx, -dy, -dz, microphoneYawRadians, microphoneCardioidAmount,
          );
          perRay[band * binCount + bin] += energy[band]
            * Math.exp(-energyNepers[band] * receiverAlong)
            * microphoneGain * microphoneGain * normalization;
        }
        captureCount++;
      }

      let energySum = 0.0;
      let diffuseEnergySum = 0.0;
      const material = materials[nearestSurface];
      for (let band = 0; band < BAND_COUNT; band++) {
        energySum += energy[band];
        diffuseEnergySum += energy[band] * scattering[material * BAND_COUNT + band];
      }
      const scatteringProposal = Math.max(
        1e-4, Math.min(1.0 - 1e-4, diffuseEnergySum / Math.max(energySum, 1e-30)),
      );
      const chooseDiffuse = rng.next() < scatteringProposal;
      let maximumEnergy = 0.0;
      for (let band = 0; band < BAND_COUNT; band++) {
        // Importance weights let every band retain its own diffuse fraction
        // even though this Monte Carlo sample follows one outgoing direction.
        const materialBand = material * BAND_COUNT + band;
        const scatteringWeight = chooseDiffuse
          ? scattering[materialBand] / scatteringProposal
          : (1.0 - scattering[materialBand]) / (1.0 - scatteringProposal);
        energy[band] *= Math.exp(-energyNepers[band] * nearestDistance)
          * (1.0 - alpha[materialBand]) * scatteringWeight;
        maximumEnergy = Math.max(maximumEnergy, energy[band]);
      }
      travelled += nearestDistance;
      if (travelled / C >= durationSeconds || maximumEnergy < rayEnergy * 1e-7) break;

      const nx = hit[2];
      const ny = hit[3];
      const nz = hit[4];
      if (chooseDiffuse) {
        const u1 = rng.next();
        const u2 = rng.next();
        const radius = Math.sqrt(u1);
        const localX = radius * Math.cos(2.0 * PI * u2);
        const localY = radius * Math.sin(2.0 * PI * u2);
        const localZ = Math.sqrt(Math.max(0, 1.0 - u1));
        let helperX = 0.0, helperY = 0.0, helperZ = 1.0;
        if (Math.abs(nz) >= 0.9) { helperX = 1.0; helperZ = 0.0; }
        let tx = helperY * nz - helperZ * ny;
        let ty = helperZ * nx - helperX * nz;
        let tz = helperX * ny - helperY * nx;
        const tangentLength = Math.sqrt(tx * tx + ty * ty + tz * tz);
        tx /= tangentLength; ty /= tangentLength; tz /= tangentLength;
        const bx = ny * tz - nz * ty;
        const by = nz * tx - nx * tz;
        const bz = nx * ty - ny * tx;
        dx = tx * localX + bx * localY + nx * localZ;
        dy = ty * localX + by * localY + ny * localZ;
        dz = tz * localX + bz * localY + nz * localZ;
      } else {
        const projection = dx * nx + dy * ny + dz * nz;
        dx -= 2.0 * projection * nx;
        dy -= 2.0 * projection * ny;
        dz -= 2.0 * projection * nz;
      }
      const directionLength = Math.sqrt(dx * dx + dy * dy + dz * dz);
      dx /= directionLength; dy /= directionLength; dz /= directionLength;
      ox = hx + dx * 1e-7;
      oy = hy + dy * 1e-7;
      oz = hz + dz * 1e-7;
    }

    for (let touch = 0; touch < touchedCount; touch++) {
      const bin = touched[touch];
      for (let band = 0; band < BAND_COUNT; band++) {
        const index = band * binCount + bin;
        const contribution = perRay[index];
        histogram[index] += contribution;
        sumSquares[index] += contribution * contribution;
        perRay[index] = 0;
      }
    }
    if (recordSample) {
      sampledPaths[sampleSlot * SAMPLE_WIDTH] = samplePointCount;
      sampleSlot++;
    }
  }

  const output = new Float64Array(HEADER_LENGTH + histogram.length * 2 + sampledPaths.length);
  output[0] = captureCount;
  output[1] = binSeconds;
  output[2] = tailStartSeconds;
  output[3] = receiverRadius;
  output[4] = normalization;
  output[5] = schroederRt60(histogram, binCount, binSeconds);
  output[6] = rayCount;
  output[7] = binCount;
  output[8] = sampleCount;
  output[9] = MAX_SAMPLE_POINTS;
  for (let index = 0; index < histogram.length; index++) {
    output[HEADER_LENGTH + index] = histogram[index];
    const variance = rayCount > 1
      ? <f64>rayCount / <f64>(rayCount - 1) * Math.max(0, sumSquares[index] - histogram[index] * histogram[index] / <f64>rayCount)
      : NaN;
    output[HEADER_LENGTH + histogram.length + index] = Math.sqrt(variance);
  }
  const sampleOffset = HEADER_LENGTH + histogram.length * 2;
  for (let index = 0; index < sampledPaths.length; index++) {
    output[sampleOffset + index] = sampledPaths[index];
  }
  return output;
}

// Reconstruct one broadband path filter from its octave-band amplitudes before
// convolving it with the measured response for the selected arrival direction.
function fillBinauralBandFilters(sampleRate: f64, filterLength: i32): Float64Array {
  const lowpassCount = BAND_COUNT - 1;
  const lowpasses = new Float64Array(lowpassCount * filterLength);
  const center = <f64>(filterLength - 1) / 2.0;
  for (let band = 0; band < lowpassCount; band++) {
    const cutoff = Math.sqrt(unchecked(BANDS[band]) * unchecked(BANDS[band + 1]));
    const normalized = cutoff / sampleRate;
    let sum = 0.0;
    for (let tap = 0; tap < filterLength; tap++) {
      const x = <f64>tap - center;
      const sinc = x == 0.0
        ? 2.0 * normalized
        : Math.sin(2.0 * PI * normalized * x) / (PI * x);
      const window = 0.42
        - 0.5 * Math.cos(2.0 * PI * <f64>tap / <f64>(filterLength - 1))
        + 0.08 * Math.cos(4.0 * PI * <f64>tap / <f64>(filterLength - 1));
      const value = sinc * window;
      lowpasses[band * filterLength + tap] = value;
      sum += value;
    }
    for (let tap = 0; tap < filterLength; tap++) {
      lowpasses[band * filterLength + tap] /= sum;
    }
  }

  const filters = new Float64Array(BAND_COUNT * filterLength);
  for (let tap = 0; tap < filterLength; tap++) {
    filters[tap] = lowpasses[tap];
    for (let band = 1; band < BAND_COUNT - 1; band++) {
      filters[band * filterLength + tap] =
        lowpasses[band * filterLength + tap]
        - lowpasses[(band - 1) * filterLength + tap];
    }
    filters[(BAND_COUNT - 1) * filterLength + tap] =
      (tap == (filterLength - 1) / 2 ? 1.0 : 0.0)
      - lowpasses[(lowpassCount - 1) * filterLength + tap];
  }
  return filters;
}

/**
 * Build a stereo early room impulse response by filtering every resolved
 * geometric path with the nearest measured head-related impulse response.
 * Head rotation changes only this projection, so switching a profile or
 * turning the head can reuse the cached room paths instead of retracing rays.
 *
 * Layouts:
 * - directions: [path][x,y,z], pointing from the listener toward the arrival
 * - bandAmplitudes: [path][8]
 * - hrirDirections: [direction][azimuthDegrees,elevationDegrees]
 * - hrirSamples: [direction][ear:left,right][sample]
 * - return: [left channel][right channel]
 */
export function renderBinauralEarly(
  delays: Float64Array,
  directions: Float64Array,
  bandAmplitudes: Float64Array,
  hrirDirections: Float64Array,
  hrirSamples: Float32Array,
  hrirLength: i32,
  headYawRadians: f64,
  sampleRate: f64,
  durationSeconds: f64,
): Float32Array {
  const pathCount = delays.length;
  const directionCount = hrirDirections.length / 2;
  assert(directions.length == pathCount * 3);
  assert(bandAmplitudes.length == pathCount * BAND_COUNT);
  assert(hrirLength > 0 && directionCount > 0);
  assert(hrirSamples.length == directionCount * 2 * hrirLength);

  const outputLength = <i32>Math.round(sampleRate * durationSeconds);
  const output = new Float32Array(outputLength * 2);
  const filterLength = 257;
  const filters = fillBinauralBandFilters(sampleRate, filterLength);
  const pathFilter = new Float64Array(filterLength + 3);
  const yawCos = Math.cos(headYawRadians);
  const yawSin = Math.sin(headYawRadians);

  for (let path = 0; path < pathCount; path++) {
    const dx = directions[path * 3];
    const dy = directions[path * 3 + 1];
    const dz = directions[path * 3 + 2];
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (length <= 1e-12) continue;
    const localX = (yawCos * dx + yawSin * dy) / length;
    const localY = (-yawSin * dx + yawCos * dy) / length;
    const localZ = dz / length;

    let nearest = 0;
    let bestCosine = -2.0;
    for (let candidate = 0; candidate < directionCount; candidate++) {
      const azimuth = hrirDirections[candidate * 2] * PI / 180.0;
      const elevation = hrirDirections[candidate * 2 + 1] * PI / 180.0;
      const elevationCos = Math.cos(elevation);
      const cosine = localX * elevationCos * Math.cos(azimuth)
        + localY * elevationCos * Math.sin(azimuth)
        + localZ * Math.sin(elevation);
      if (cosine > bestCosine) {
        bestCosine = cosine;
        nearest = candidate;
      }
    }

    const delay = delays[path] * sampleRate;
    const base = <i32>Math.floor(delay);
    const fraction = delay - <f64>base;
    const lagrange0 = -(fraction - 1.0) * (fraction - 2.0) * (fraction - 3.0) / 6.0;
    const lagrange1 = fraction * (fraction - 2.0) * (fraction - 3.0) / 2.0;
    const lagrange2 = -fraction * (fraction - 1.0) * (fraction - 3.0) / 2.0;
    const lagrange3 = fraction * (fraction - 1.0) * (fraction - 2.0) / 6.0;

    pathFilter.fill(0.0);
    for (let tap = 0; tap < filterLength; tap++) {
      let value = 0.0;
      for (let band = 0; band < BAND_COUNT; band++) {
        value += filters[band * filterLength + tap]
          * bandAmplitudes[path * BAND_COUNT + band];
      }
      pathFilter[tap] += value * lagrange0;
      pathFilter[tap + 1] += value * lagrange1;
      pathFilter[tap + 2] += value * lagrange2;
      pathFilter[tap + 3] += value * lagrange3;
    }

    for (let ear = 0; ear < 2; ear++) {
      const hrirOffset = (nearest * 2 + ear) * hrirLength;
      const outputOffset = ear * outputLength;
      for (let filterTap = 0; filterTap < pathFilter.length; filterTap++) {
        const pathValue = pathFilter[filterTap];
        if (Math.abs(pathValue) < 1e-18) continue;
        const outputBase = base + filterTap;
        for (let hrirTap = 0; hrirTap < hrirLength; hrirTap++) {
          const outputIndex = outputBase + hrirTap;
          if (outputIndex >= outputLength) break;
          output[outputOffset + outputIndex] += <f32>(
            pathValue * <f64>hrirSamples[hrirOffset + hrirTap]
          );
        }
      }
    }
  }
  return output;
}

export function version(): i32 {
  return 5;
}
