export const BANDS_HZ = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
export const DEFAULT_ALPHA = [0.12, 0.12, 0.15, 0.18, 0.22, 0.30, 0.42, 0.50];
export const DEFAULT_SCATTERING = [0.05, 0.07, 0.10, 0.16, 0.25, 0.38, 0.52, 0.65];
const C = 343;

export function roomPolygon(config) {
  const { width, depth, armWidth, baseDepth } = config;
  if (config.preset === "echo-hall") {
    return [[0.25, 2], [width - 0.25, 2], [width - 0.25, depth - 2], [0.25, depth - 2]];
  }
  if (config.preset === "shoebox") {
    return [
      [0, 0], [width / 2, 0], [width, 0], [width, depth / 2],
      [width, depth], [width / 2, depth], [0, depth], [0, depth / 2],
    ];
  }
  return [
    [0, 0], [width, 0], [width, depth], [width - armWidth, depth],
    [width - armWidth, baseDepth], [armWidth, baseDepth], [armWidth, depth], [0, depth],
  ];
}

function signedArea(polygon) {
  return polygon.reduce((area, point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return area + point[0] * next[1] - next[0] * point[1];
  }, 0) / 2;
}

function triangulatePolygon(polygon) {
  const points = signedArea(polygon) > 0 ? polygon : [...polygon].reverse();
  const remaining = points.map((_, index) => index);
  const triangles = [];
  const insideTriangle = (point, a, b, c) => {
    const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const first = cross(a, b, point);
    const second = cross(b, c, point);
    const third = cross(c, a, point);
    return first >= -1e-10 && second >= -1e-10 && third >= -1e-10;
  };
  while (remaining.length > 3) {
    let clipped = false;
    for (let slot = 0; slot < remaining.length; slot += 1) {
      const previous = remaining[(slot - 1 + remaining.length) % remaining.length];
      const current = remaining[slot];
      const next = remaining[(slot + 1) % remaining.length];
      const a = points[previous];
      const b = points[current];
      const c = points[next];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 1e-10) continue;
      if (remaining.some((candidate) => candidate !== previous && candidate !== current && candidate !== next
        && insideTriangle(points[candidate], a, b, c))) continue;
      triangles.push([previous, current, next]);
      remaining.splice(slot, 1);
      clipped = true;
      break;
    }
    if (!clipped) throw new Error("Room floor polygon could not be triangulated");
  }
  triangles.push([remaining[0], remaining[1], remaining[2]]);
  return { points, triangles };
}

function polygonPrism(polygon, height) {
  const { points, triangles: floorTriangles } = triangulatePolygon(polygon);
  const vertices = points.flatMap(([x, y]) => [x, y, 0]);
  vertices.push(...points.flatMap(([x, y]) => [x, y, height]));
  const triangles = [];
  const materials = [];
  const add = (a, b, c, material = 0) => {
    triangles.push(a, b, c);
    materials.push(material);
  };
  for (let index = 0; index < points.length; index += 1) {
    const next = (index + 1) % points.length;
    add(index, next, next + points.length);
    add(index, next + points.length, index + points.length);
  }
  floorTriangles.forEach(([a, b, c]) => {
    add(c, b, a);
    add(a + points.length, b + points.length, c + points.length);
  });
  return { vertices, triangles, materials };
}

function cylinderMesh(config, segments = 64) {
  const { width, depth, height } = config;
  const centerX = width / 2;
  const centerY = depth / 2;
  const radius = Math.min(width, depth) * 0.47;
  const vertices = [centerX, centerY, 0, centerX, centerY, height];
  for (let ring = 0; ring < 2; ring += 1) {
    const z = ring * height;
    for (let index = 0; index < segments; index += 1) {
      const angle = 2 * Math.PI * index / segments;
      vertices.push(centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle), z);
    }
  }
  const triangles = [];
  const materials = [];
  const add = (a, b, c) => { triangles.push(a, b, c); materials.push(0); };
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    const bottom = 2 + index;
    const bottomNext = 2 + next;
    const top = 2 + segments + index;
    const topNext = 2 + segments + next;
    add(bottom, bottomNext, topNext);
    add(bottom, topNext, top);
    add(0, bottomNext, bottom);
    add(1, top, topNext);
  }
  return { vertices, triangles, materials };
}

function sphereMesh(config, latitudeBands = 18, longitudeBands = 36) {
  const center = [config.width / 2, config.depth / 2, config.height / 2];
  const radius = Math.min(config.width, config.depth) * 0.47;
  const vertices = [];
  for (let latitude = 0; latitude <= latitudeBands; latitude += 1) {
    const polar = Math.PI * latitude / latitudeBands;
    for (let longitude = 0; longitude < longitudeBands; longitude += 1) {
      const azimuth = 2 * Math.PI * longitude / longitudeBands;
      const radial = radius * Math.sin(polar);
      vertices.push(
        center[0] + radial * Math.cos(azimuth),
        center[1] + radial * Math.sin(azimuth),
        center[2] + radius * Math.cos(polar),
      );
    }
  }
  const triangles = [];
  const materials = [];
  const add = (a, b, c) => { triangles.push(a, b, c); materials.push(0); };
  for (let latitude = 0; latitude < latitudeBands; latitude += 1) {
    for (let longitude = 0; longitude < longitudeBands; longitude += 1) {
      const next = (longitude + 1) % longitudeBands;
      const a = latitude * longitudeBands + longitude;
      const b = latitude * longitudeBands + next;
      const c = (latitude + 1) * longitudeBands + longitude;
      const d = (latitude + 1) * longitudeBands + next;
      if (latitude > 0) add(a, b, c);
      if (latitude < latitudeBands - 1) add(b, d, c);
    }
  }
  return { vertices, triangles, materials };
}

function ringMesh(config, segments = 64) {
  const centerX = config.width / 2;
  const centerY = config.depth / 2;
  const outerRadius = Math.min(config.width, config.depth) * 0.47;
  const innerRadius = Math.min(config.width, config.depth) * 0.24;
  const vertices = [];
  for (const z of [0, config.height]) {
    for (const radius of [outerRadius, innerRadius]) {
      for (let index = 0; index < segments; index += 1) {
        const angle = 2 * Math.PI * index / segments;
        vertices.push(centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle), z);
      }
    }
  }
  const indexOf = (top, inner, index) => (top * 2 + inner) * segments + index;
  const triangles = [];
  const materials = [];
  const add = (a, b, c) => { triangles.push(a, b, c); materials.push(0); };
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    const bo = indexOf(0, 0, index), bon = indexOf(0, 0, next);
    const bi = indexOf(0, 1, index), bin = indexOf(0, 1, next);
    const to = indexOf(1, 0, index), ton = indexOf(1, 0, next);
    const ti = indexOf(1, 1, index), tin = indexOf(1, 1, next);
    add(bo, bon, ton); add(bo, ton, to);
    add(bi, tin, bin); add(bi, ti, tin);
    add(bo, bin, bon); add(bo, bi, bin);
    add(to, ton, tin); add(to, tin, ti);
  }
  return { vertices, triangles, materials };
}

export function buildMeshBvh(mesh, leafSize = 8) {
  const triangleCount = mesh.triangles.length / 3;
  const info = Array.from({ length: triangleCount }, (_, triangle) => {
    const indices = mesh.triangles.slice(triangle * 3, triangle * 3 + 3);
    const points = indices.map((index) => mesh.vertices.slice(index * 3, index * 3 + 3));
    return {
      triangle,
      min: [0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis]))),
      max: [0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis]))),
      centroid: [0, 1, 2].map((axis) => points.reduce((sum, point) => sum + point[axis], 0) / 3),
    };
  });
  const nodes = [];
  const order = [];
  const recurse = (items) => {
    const nodeIndex = nodes.length;
    const min = [0, 1, 2].map((axis) => Math.min(...items.map((item) => item.min[axis])));
    const max = [0, 1, 2].map((axis) => Math.max(...items.map((item) => item.max[axis])));
    nodes.push({ min, max, left: -1, right: -1, start: -1, count: 0 });
    if (items.length <= leafSize) {
      nodes[nodeIndex].start = order.length;
      nodes[nodeIndex].count = items.length;
      order.push(...items.map((item) => item.triangle));
      return nodeIndex;
    }
    const extent = max.map((value, axis) => value - min[axis]);
    const axis = extent.indexOf(Math.max(...extent));
    items.sort((a, b) => a.centroid[axis] - b.centroid[axis]);
    const middle = Math.floor(items.length / 2);
    nodes[nodeIndex].left = recurse(items.slice(0, middle));
    nodes[nodeIndex].right = recurse(items.slice(middle));
    return nodeIndex;
  };
  recurse(info);
  const triangles = [];
  const materials = [];
  order.forEach((triangle) => {
    triangles.push(...mesh.triangles.slice(triangle * 3, triangle * 3 + 3));
    materials.push(mesh.materials[triangle] ?? 0);
  });
  return {
    vertices: new Float64Array(mesh.vertices),
    triangles: new Int32Array(triangles),
    materials: new Int32Array(materials),
    bvhBounds: new Float64Array(nodes.flatMap((node) => [...node.min, ...node.max])),
    bvhMeta: new Int32Array(nodes.flatMap((node) => [node.left, node.right, node.start, node.count])),
  };
}

export function createRoomMesh(config) {
  let mesh;
  if (config.preset === "cylinder") mesh = cylinderMesh(config);
  else if (config.preset === "sphere") mesh = sphereMesh(config);
  else if (config.preset === "ring") mesh = ringMesh(config);
  else mesh = polygonPrism(roomPolygon(config), config.height);
  return buildMeshBvh(mesh);
}

function pointInPolygon(point, polygon) {
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const edgeX = b[0] - a[0];
    const edgeY = b[1] - a[1];
    const offsetX = point[0] - a[0];
    const offsetY = point[1] - a[1];
    const cross = edgeX * offsetY - edgeY * offsetX;
    const projection = offsetX * edgeX + offsetY * edgeY;
    if (Math.abs(cross) <= 1e-9 && projection >= -1e-9
      && projection <= edgeX * edgeX + edgeY * edgeY + 1e-9) return true;
  }
  let inside = false;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    if ((a[1] > point[1]) !== (b[1] > point[1])) {
      const crossingX = (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0];
      if (point[0] < crossingX) inside = !inside;
    }
  }
  return inside;
}

function cross2(a, b) {
  return a[0] * b[1] - a[1] * b[0];
}

function segmentInsidePolygon(start, end, polygon) {
  const direction = [end[0] - start[0], end[1] - start[1]];
  const crossings = [0, 1];
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const edge = [b[0] - a[0], b[1] - a[1]];
    const denominator = cross2(direction, edge);
    if (Math.abs(denominator) < 1e-12) continue;
    const offset = [a[0] - start[0], a[1] - start[1]];
    const t = cross2(offset, edge) / denominator;
    const u = cross2(offset, direction) / denominator;
    if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
      crossings.push(Math.max(0, Math.min(1, t)));
    }
  }
  crossings.sort((a, b) => a - b);
  const unique = crossings.filter((value, index) => index === 0 || Math.abs(value - crossings[index - 1]) > 1e-10);
  for (let index = 0; index < unique.length - 1; index += 1) {
    const t = (unique[index] + unique[index + 1]) / 2;
    if (!pointInPolygon([start[0] + direction[0] * t, start[1] + direction[1] * t], polygon)) return false;
  }
  return true;
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function directivityAmplitude(direction, pattern = "omni", yawDegrees = 0) {
  if (pattern === "omni") return 1;
  const length = Math.hypot(...direction);
  if (length <= 1e-12) return 1;
  const yaw = yawDegrees * Math.PI / 180;
  const cosine = (direction[0] * Math.cos(yaw) + direction[1] * Math.sin(yaw)) / length;
  return 0.5 * (1 + Math.max(-1, Math.min(1, cosine)));
}

function diffractionLossDb(frequency, before, edge, after) {
  // ITU-R P.526 knife-edge loss, applied to each inner edge in the shortest
  // valid U-room path. This is a bounded MVP approximation, not full UTD.
  const via = Math.hypot(...edge.map((value, axis) => value - before[axis]))
    + Math.hypot(...after.map((value, axis) => value - edge[axis]));
  const direct = Math.hypot(...after.map((value, axis) => value - before[axis]));
  const pathExcess = Math.max(0, via - direct);
  const v = Math.sqrt(4 * pathExcess * frequency / C);
  return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
}

function makeSurfaces(polygon, height) {
  const surfaces = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    surfaces.push({
      name: `wall_${index}`,
      point: [a[0], a[1], 0],
      normal: [-dy / length, dx / length, 0],
      edgeStart: a,
      edgeEnd: b,
    });
  }
  surfaces.push({ name: "floor", point: [0, 0, 0], normal: [0, 0, 1], z: 0 });
  surfaces.push({ name: "ceiling", point: [0, 0, height], normal: [0, 0, -1], z: height });
  return surfaces;
}

function mirror(position, surface) {
  const offset = position.map((value, axis) => value - surface.point[axis]);
  const scale = 2 * dot(offset, surface.normal);
  return position.map((value, axis) => value - scale * surface.normal[axis]);
}

function surfaceIntersection(start, target, surface, polygon, height) {
  const direction = target.map((value, axis) => value - start[axis]);
  const denominator = dot(direction, surface.normal);
  if (Math.abs(denominator) < 1e-10) return null;
  const offset = surface.point.map((value, axis) => value - start[axis]);
  const t = dot(offset, surface.normal) / denominator;
  if (t <= 1e-8 || t >= 1 - 1e-8) return null;
  const hit = start.map((value, axis) => value + t * direction[axis]);
  if (surface.z !== undefined) return pointInPolygon(hit, polygon) ? hit : null;
  const edge = [surface.edgeEnd[0] - surface.edgeStart[0], surface.edgeEnd[1] - surface.edgeStart[1]];
  const edgeFraction = (
    (hit[0] - surface.edgeStart[0]) * edge[0] + (hit[1] - surface.edgeStart[1]) * edge[1]
  ) / (edge[0] ** 2 + edge[1] ** 2);
  return edgeFraction >= -1e-8 && edgeFraction <= 1 + 1e-8 && hit[2] >= -1e-8 && hit[2] <= height + 1e-8
    ? hit : null;
}

function reflectionPoints(source, microphone, surfaceIds, images, surfaces, polygon, height) {
  let current = microphone;
  const backward = [];
  for (let index = surfaceIds.length - 1; index >= 0; index -= 1) {
    const hit = surfaceIntersection(current, images[index], surfaces[surfaceIds[index]], polygon, height);
    if (!hit) return null;
    backward.push(hit);
    current = hit;
  }
  const points = [source, ...backward.reverse(), microphone];
  for (let index = 0; index < points.length - 1; index += 1) {
    if (!segmentInsidePolygon(points[index], points[index + 1], polygon)) return null;
  }
  return points;
}

function isoEnergyNepers(frequency, temperatureC = 20, humidityPct = 50) {
  const temperatureK = temperatureC + 273.15;
  const ratio = temperatureK / 293.15;
  const saturation = 10 ** (-6.8346 * (273.16 / temperatureK) ** 1.261 + 4.6151);
  const water = humidityPct * saturation;
  const oxygen = 24 + 4.04e4 * water * (0.02 + water) / (0.391 + water);
  const nitrogen = ratio ** -0.5 * (9 + 280 * water * Math.exp(-4.17 * (ratio ** (-1 / 3) - 1)));
  const classical = 1.84e-11 * Math.sqrt(ratio);
  const molecular = ratio ** -2.5 * (
    0.01275 * Math.exp(-2239.1 / temperatureK) / (oxygen + frequency ** 2 / oxygen)
    + 0.1068 * Math.exp(-3352 / temperatureK) / (nitrogen + frequency ** 2 / nitrogen)
  );
  return 8.686 * frequency ** 2 * (classical + molecular) * Math.LN10 / 10;
}

function meshTriangle(mesh, triangle) {
  return [0, 1, 2].map((corner) => {
    const vertex = mesh.triangles[triangle * 3 + corner];
    return Array.from(mesh.vertices.slice(vertex * 3, vertex * 3 + 3));
  });
}

function triangleNormal(a, b, c) {
  const ab = b.map((value, axis) => value - a[axis]);
  const ac = c.map((value, axis) => value - a[axis]);
  const normal = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const length = Math.hypot(...normal);
  return normal.map((value) => value / length);
}

function rayTriangleDistance(origin, direction, a, b, c) {
  const edge1 = b.map((value, axis) => value - a[axis]);
  const edge2 = c.map((value, axis) => value - a[axis]);
  const p = [
    direction[1] * edge2[2] - direction[2] * edge2[1],
    direction[2] * edge2[0] - direction[0] * edge2[2],
    direction[0] * edge2[1] - direction[1] * edge2[0],
  ];
  const determinant = dot(edge1, p);
  if (Math.abs(determinant) < 1e-10) return Infinity;
  const inverse = 1 / determinant;
  const offset = origin.map((value, axis) => value - a[axis]);
  const u = dot(offset, p) * inverse;
  if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
  const q = [
    offset[1] * edge1[2] - offset[2] * edge1[1],
    offset[2] * edge1[0] - offset[0] * edge1[2],
    offset[0] * edge1[1] - offset[1] * edge1[0],
  ];
  const v = dot(direction, q) * inverse;
  if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
  const distance = dot(edge2, q) * inverse;
  return distance > 1e-8 ? distance : Infinity;
}

function segmentClear(mesh, start, end, ignoredTriangle = -1) {
  const direction = end.map((value, axis) => value - start[axis]);
  const length = Math.hypot(...direction);
  const unit = direction.map((value) => value / length);
  for (let triangle = 0; triangle < mesh.triangles.length / 3; triangle += 1) {
    if (triangle === ignoredTriangle) continue;
    const distance = rayTriangleDistance(start, unit, ...meshTriangle(mesh, triangle));
    if (distance < length - 1e-6) return false;
  }
  return true;
}

export function solveMeshEarlyPaths(config, mesh = createRoomMesh(config)) {
  const source = config.source;
  const microphone = config.microphone;
  const paths = [];
  const seen = new Set();
  const addPath = (points, triangle = -1) => {
    const distance = points.slice(0, -1).reduce((sum, point, index) => (
      sum + Math.hypot(...point.map((value, axis) => points[index + 1][axis] - value))
    ), 0);
    const key = `${points.length}:${distance.toFixed(6)}:${points.slice(1, -1).flat().map((value) => value.toFixed(4)).join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    const sourceDirection = points[1].map((value, axis) => value - points[0][axis]);
    const microphoneDirection = points.at(-2).map((value, axis) => value - points.at(-1)[axis]);
    const directionalGain = directivityAmplitude(sourceDirection, config.sourcePattern, config.sourceYaw)
      * directivityAmplitude(microphoneDirection, config.microphonePattern, config.microphoneYaw);
    const material = triangle >= 0 ? mesh.materials[triangle] : 0;
    const bandAmplitudes = BANDS_HZ.map((frequency, band) => {
      const absorption = triangle >= 0 ? config.alpha[material * BANDS_HZ.length + band] : 0;
      return 1 / (4 * Math.PI * distance)
        * (triangle >= 0 ? Math.sqrt(1 - absorption) : 1)
        * Math.exp(-isoEnergyNepers(frequency) * distance / 2)
        * directionalGain;
    });
    paths.push({
      kind: "reflection",
      order: triangle >= 0 ? 1 : 0,
      surfaces: triangle >= 0 ? [`triangle_${triangle}`] : [],
      points,
      distance,
      delay: distance / C,
      bandAmplitudes,
    });
  };

  if (segmentClear(mesh, source, microphone)) addPath([source, microphone]);
  for (let triangle = 0; triangle < mesh.triangles.length / 3; triangle += 1) {
    const [a, b, c] = meshTriangle(mesh, triangle);
    const normal = triangleNormal(a, b, c);
    const scale = 2 * dot(source.map((value, axis) => value - a[axis]), normal);
    const image = source.map((value, axis) => value - scale * normal[axis]);
    const direction = microphone.map((value, axis) => image[axis] - value);
    const denominator = dot(direction, normal);
    if (Math.abs(denominator) < 1e-10) continue;
    const t = dot(a.map((value, axis) => value - microphone[axis]), normal) / denominator;
    if (t <= 1e-8 || t >= 1 - 1e-8) continue;
    const hit = microphone.map((value, axis) => value + t * direction[axis]);
    const hitDistance = rayTriangleDistance(microphone, direction.map((value) => value / Math.hypot(...direction)), a, b, c);
    if (!Number.isFinite(hitDistance)) continue;
    if (!segmentClear(mesh, source, hit, triangle) || !segmentClear(mesh, hit, microphone, triangle)) continue;
    addPath([source, hit, microphone], triangle);
  }
  paths.sort((a, b) => a.delay - b.delay || a.order - b.order);
  return paths;
}

export function solveEarlyPaths(config) {
  const polygon = roomPolygon(config);
  const surfaces = makeSurfaces(polygon, config.height);
  const source = config.source;
  const microphone = config.microphone;
  const paths = [];

  const addPath = (points, surfaceIds, kind = "reflection") => {
    let distance = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      distance += Math.hypot(...points[index].map((value, axis) => points[index + 1][axis] - value));
    }
    const spreading = 1 / (4 * Math.PI * distance);
    const sourceDirection = points[1].map((value, axis) => value - points[0][axis]);
    const microphoneDirection = points.at(-2).map((value, axis) => value - points.at(-1)[axis]);
    const directionalGain = directivityAmplitude(
      sourceDirection, config.sourcePattern, config.sourceYaw,
    ) * directivityAmplitude(
      microphoneDirection, config.microphonePattern, config.microphoneYaw,
    );
    const bandAmplitudes = BANDS_HZ.map((frequency, band) => (
      spreading * Math.sqrt(1 - config.alpha[band]) ** surfaceIds.length
      * Math.exp(-isoEnergyNepers(frequency) * distance / 2) * directionalGain
    ));
    paths.push({
      kind,
      order: surfaceIds.length,
      surfaces: surfaceIds.map((index) => surfaces[index].name),
      points,
      distance,
      delay: distance / C,
      bandAmplitudes,
    });
  };

  if (segmentInsidePolygon(source, microphone, polygon)) addPath([source, microphone], []);
  const recurse = (surfaceIds, images) => {
    if (surfaceIds.length === config.order) return;
    surfaces.forEach((surface, surfaceIndex) => {
      if (surfaceIds.at(-1) === surfaceIndex) return;
      const image = mirror(images.at(-1) ?? source, surface);
      const nextIds = [...surfaceIds, surfaceIndex];
      const nextImages = [...images, image];
      const points = reflectionPoints(source, microphone, nextIds, nextImages, surfaces, polygon, config.height);
      if (points) addPath(points, nextIds);
      recurse(nextIds, nextImages);
    });
  };
  recurse([], []);

  if (config.preset !== "shoebox" && !segmentInsidePolygon(source, microphone, polygon)) {
    const cornerSets = [
      [[config.armWidth, config.baseDepth]],
      [[config.width - config.armWidth, config.baseDepth]],
      [[config.armWidth, config.baseDepth], [config.width - config.armWidth, config.baseDepth]],
      [[config.width - config.armWidth, config.baseDepth], [config.armWidth, config.baseDepth]],
    ];
    const candidates = cornerSets.map((corners) => {
      const xy = [source.slice(0, 2), ...corners, microphone.slice(0, 2)];
      if (!xy.slice(0, -1).every((point, index) => segmentInsidePolygon(point, xy[index + 1], polygon))) return null;
      const horizontalLengths = xy.slice(0, -1).map((point, index) => Math.hypot(
        xy[index + 1][0] - point[0], xy[index + 1][1] - point[1],
      ));
      const horizontalTotal = horizontalLengths.reduce((sum, length) => sum + length, 0);
      let travelled = 0;
      const points = xy.map((point, index) => {
        if (index > 0) travelled += horizontalLengths[index - 1];
        const z = source[2] + (microphone[2] - source[2]) * travelled / horizontalTotal;
        return [point[0], point[1], z];
      });
      const distance = points.slice(0, -1).reduce((sum, point, index) => sum + Math.hypot(
        ...points[index + 1].map((value, axis) => value - point[axis]),
      ), 0);
      return { points, distance, cornerCount: corners.length };
    }).filter(Boolean).sort((a, b) => a.distance - b.distance || a.cornerCount - b.cornerCount);

    if (candidates.length) {
      const candidate = candidates[0];
      const surfaceIds = Array.from({ length: candidate.cornerCount }, (_, index) => `corner_${index}`);
      addPath(candidate.points, [], "diffraction");
      const path = paths.at(-1);
      path.order = candidate.cornerCount;
      path.surfaces = surfaceIds;
      path.bandAmplitudes = BANDS_HZ.map((frequency, band) => {
        const lossDb = candidate.points.slice(1, -1).reduce((loss, edge, index) => (
          loss + diffractionLossDb(frequency, candidate.points[index], edge, candidate.points[index + 2])
        ), 0);
        const directionalGain = directivityAmplitude(
          candidate.points[1].map((value, axis) => value - source[axis]),
          config.sourcePattern, config.sourceYaw,
        ) * directivityAmplitude(
          candidate.points.at(-2).map((value, axis) => value - microphone[axis]),
          config.microphonePattern, config.microphoneYaw,
        );
        return 1 / (4 * Math.PI * candidate.distance)
          * 10 ** (-lossDb / 20)
          * Math.exp(-isoEnergyNepers(frequency) * candidate.distance / 2)
          * directionalGain;
      });
    }
  }
  paths.sort((a, b) => a.delay - b.delay || a.order - b.order);
  return paths;
}

function lagrange3(fraction) {
  return [
    -(fraction - 1) * (fraction - 2) * (fraction - 3) / 6,
    fraction * (fraction - 2) * (fraction - 3) / 2,
    -fraction * (fraction - 1) * (fraction - 3) / 2,
    fraction * (fraction - 1) * (fraction - 2) / 6,
  ];
}

function lowpass(cutoff, sampleRate, length) {
  const output = new Float64Array(length);
  const center = (length - 1) / 2;
  let sum = 0;
  for (let index = 0; index < length; index += 1) {
    const x = index - center;
    const normalized = cutoff / sampleRate;
    const sinc = x === 0 ? 2 * normalized : Math.sin(2 * Math.PI * normalized * x) / (Math.PI * x);
    const window = 0.42 - 0.5 * Math.cos(2 * Math.PI * index / (length - 1))
      + 0.08 * Math.cos(4 * Math.PI * index / (length - 1));
    output[index] = sinc * window;
    sum += output[index];
  }
  for (let index = 0; index < length; index += 1) output[index] /= sum;
  return output;
}

function bandFilters(sampleRate, length = 257) {
  const boundaries = BANDS_HZ.slice(0, -1).map((frequency, index) => Math.sqrt(frequency * BANDS_HZ[index + 1]));
  const lowpasses = boundaries.map((cutoff) => lowpass(cutoff, sampleRate, length));
  const filters = BANDS_HZ.map(() => new Float64Array(length));
  filters[0].set(lowpasses[0]);
  for (let band = 1; band < BANDS_HZ.length - 1; band += 1) {
    for (let tap = 0; tap < length; tap += 1) filters[band][tap] = lowpasses[band][tap] - lowpasses[band - 1][tap];
  }
  filters.at(-1)[(length - 1) / 2] = 1;
  for (let tap = 0; tap < length; tap += 1) filters.at(-1)[tap] -= lowpasses.at(-1)[tap];
  return filters;
}

export function synthesizeEarly(paths, sampleRate, durationSeconds) {
  const firLength = 257;
  const filters = bandFilters(sampleRate, firLength);
  const output = new Float32Array(Math.round(sampleRate * durationSeconds));
  paths.forEach((path) => {
    const delay = path.delay * sampleRate;
    const base = Math.floor(delay);
    const fractional = lagrange3(delay - base);
    for (let tap = 0; tap < firLength; tap += 1) {
      let value = 0;
      for (let band = 0; band < BANDS_HZ.length; band += 1) value += filters[band][tap] * path.bandAmplitudes[band];
      for (let subTap = 0; subTap < 4; subTap += 1) {
        const index = base + tap + subTap;
        if (index < output.length) output[index] += value * fractional[subTap];
      }
    }
  });
  return output;
}

function xorshift(seed) {
  let state = seed >>> 0 || 0x6d2b79f5;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function gaussianNoise(length, seed) {
  const random = xorshift(seed);
  const output = new Float64Array(length);
  for (let index = 0; index < length; index += 2) {
    const radius = Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12)));
    const phase = 2 * Math.PI * random();
    output[index] = radius * Math.cos(phase);
    if (index + 1 < length) output[index + 1] = radius * Math.sin(phase);
  }
  return output;
}

function biquad(input, sampleRate, type, frequency, q = Math.SQRT1_2) {
  const w0 = 2 * Math.PI * frequency / sampleRate;
  const cosine = Math.cos(w0);
  const sine = Math.sin(w0);
  const alpha = sine / (2 * q);
  let b0; let b1; let b2;
  if (type === "lowpass") {
    b0 = (1 - cosine) / 2; b1 = 1 - cosine; b2 = b0;
  } else if (type === "highpass") {
    b0 = (1 + cosine) / 2; b1 = -(1 + cosine); b2 = b0;
  } else {
    b0 = alpha; b1 = 0; b2 = -alpha;
  }
  const a0 = 1 + alpha;
  const a1 = -2 * cosine / a0;
  const a2 = (1 - alpha) / a0;
  b0 /= a0; b1 /= a0; b2 /= a0;
  const output = new Float64Array(input.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let index = 0; index < input.length; index += 1) {
    const x0 = input[index];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    output[index] = y0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return output;
}

export function synthesizeTail(histogram, binSeconds, tailStart, sampleRate, durationSeconds, seed) {
  const length = Math.round(sampleRate * durationSeconds);
  const bins = histogram[0].length;
  const noise = gaussianNoise(length, seed);
  const boundaries = BANDS_HZ.slice(0, -1).map((frequency, index) => Math.sqrt(frequency * BANDS_HZ[index + 1]));
  const output = new Float32Array(length);
  for (let band = 0; band < BANDS_HZ.length; band += 1) {
    let filtered;
    if (band === 0) filtered = biquad(noise, sampleRate, "lowpass", boundaries[0]);
    else if (band === BANDS_HZ.length - 1) filtered = biquad(noise, sampleRate, "highpass", boundaries.at(-1));
    else {
      const center = Math.sqrt(boundaries[band - 1] * boundaries[band]);
      filtered = biquad(noise, sampleRate, "bandpass", center, center / (boundaries[band] - boundaries[band - 1]));
    }
    let energy = 0;
    for (const value of filtered) energy += value * value;
    const deviation = Math.sqrt(energy / filtered.length) || 1;
    for (let sample = Math.floor(tailStart * sampleRate); sample < length; sample += 1) {
      const binPosition = sample / sampleRate / binSeconds - 0.5;
      const left = Math.max(0, Math.min(bins - 1, Math.floor(binPosition)));
      const right = Math.min(bins - 1, left + 1);
      const fraction = Math.max(0, Math.min(1, binPosition - left));
      const binEnergy = histogram[band][left] * (1 - fraction) + histogram[band][right] * fraction;
      output[sample] += filtered[sample] / deviation * Math.sqrt(Math.max(0, binEnergy / (binSeconds * sampleRate)));
    }
  }
  const fade = Math.round(0.01 * sampleRate);
  const start = Math.round(tailStart * sampleRate);
  for (let index = 0; index < fade && start + index < output.length; index += 1) {
    output[start + index] *= Math.sin(index / Math.max(1, fade - 1) * Math.PI / 2) ** 2;
  }
  return output;
}

/**
 * Keep the stochastic late field below the strongest resolved arrival.
 *
 * Receiver-sphere capture gives the ray histogram its decay shape, but its
 * absolute level is not calibrated by that geometry alone. Without this
 * boundary the synthesized tail can mask the direct and early binaural cues.
 * A -10 dB peak ceiling preserves the audible decay while keeping resolved
 * paths in front of the diffuse field.
 */
export function tailCalibrationGain(early, tail, maximumPeakRatio = 10 ** (-10 / 20)) {
  let earlyPeak = 0;
  let tailPeak = 0;
  for (const sample of early) earlyPeak = Math.max(earlyPeak, Math.abs(sample));
  for (const sample of tail) tailPeak = Math.max(tailPeak, Math.abs(sample));
  if (earlyPeak <= 1e-12 || tailPeak <= 1e-12) return 1;
  return Math.min(1, earlyPeak * maximumPeakRatio / tailPeak);
}

export function encodeFloatWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 4);
  const view = new DataView(buffer);
  const text = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 4, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true);
  text(36, "data"); view.setUint32(40, samples.length * 4, true);
  samples.forEach((sample, index) => view.setFloat32(44 + index * 4, sample, true));
  return buffer;
}

export function encodeStereoFloatWav(left, right, sampleRate) {
  if (left.length !== right.length) throw new Error("Stereo channels must have the same length");
  const channelCount = 2;
  const bytesPerSample = 4;
  const frameBytes = channelCount * bytesPerSample;
  const dataBytes = left.length * frameBytes;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true);
  view.setUint16(22, channelCount, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true); view.setUint16(32, frameBytes, true); view.setUint16(34, 32, true);
  text(36, "data"); view.setUint32(40, dataBytes, true);
  for (let index = 0; index < left.length; index += 1) {
    view.setFloat32(44 + index * frameBytes, left[index], true);
    view.setFloat32(48 + index * frameBytes, right[index], true);
  }
  return buffer;
}
