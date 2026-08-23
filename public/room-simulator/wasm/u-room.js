export async function instantiate(module, imports = {}) {
  const adaptedImports = {
    env: Object.setPrototypeOf({
      abort(message, fileName, lineNumber, columnNumber) {
        // ~lib/builtins/abort(~lib/string/String | null?, ~lib/string/String | null?, u32?, u32?) => void
        message = __liftString(message >>> 0);
        fileName = __liftString(fileName >>> 0);
        lineNumber = lineNumber >>> 0;
        columnNumber = columnNumber >>> 0;
        (() => {
          // @external.js
          throw Error(`${message} in ${fileName}:${lineNumber}:${columnNumber}`);
        })();
      },
    }, Object.assign(Object.create(globalThis), imports.env || {})),
  };
  const { exports } = await WebAssembly.instantiate(module, adaptedImports);
  const memory = exports.memory || imports.env.memory;
  const adaptedExports = Object.setPrototypeOf({
    traceLateTail(vertices, triangles, materials, bvhBounds, bvhMeta, sourceX, sourceY, sourceZ, micX, micY, micZ, alpha, durationSeconds, rayCount, receiverRadius, binMilliseconds, tailStartSeconds, scattering, sourceYawRadians, sourceCardioidAmount, microphoneYawRadians, microphoneCardioidAmount, seed, maxBounces) {
      // room-simulator/assembly/u-room/traceLateTail(~lib/typedarray/Float64Array, ~lib/typedarray/Int32Array, ~lib/typedarray/Int32Array, ~lib/typedarray/Float64Array, ~lib/typedarray/Int32Array, f64, f64, f64, f64, f64, f64, ~lib/typedarray/Float64Array, f64, i32, f64, f64, f64, ~lib/typedarray/Float64Array, f64, f64, f64, f64, u32, i32?) => ~lib/typedarray/Float64Array
      vertices = __retain(__lowerTypedArray(Float64Array, 7, 3, vertices) || __notnull());
      triangles = __retain(__lowerTypedArray(Int32Array, 8, 2, triangles) || __notnull());
      materials = __retain(__lowerTypedArray(Int32Array, 8, 2, materials) || __notnull());
      bvhBounds = __retain(__lowerTypedArray(Float64Array, 7, 3, bvhBounds) || __notnull());
      bvhMeta = __retain(__lowerTypedArray(Int32Array, 8, 2, bvhMeta) || __notnull());
      alpha = __retain(__lowerTypedArray(Float64Array, 7, 3, alpha) || __notnull());
      scattering = __lowerTypedArray(Float64Array, 7, 3, scattering) || __notnull();
      try {
        exports.__setArgumentsLength(arguments.length);
        return __liftTypedArray(Float64Array, exports.traceLateTail(vertices, triangles, materials, bvhBounds, bvhMeta, sourceX, sourceY, sourceZ, micX, micY, micZ, alpha, durationSeconds, rayCount, receiverRadius, binMilliseconds, tailStartSeconds, scattering, sourceYawRadians, sourceCardioidAmount, microphoneYawRadians, microphoneCardioidAmount, seed, maxBounces) >>> 0);
      } finally {
        __release(vertices);
        __release(triangles);
        __release(materials);
        __release(bvhBounds);
        __release(bvhMeta);
        __release(alpha);
      }
    },
    renderBinauralEarly(delays, directions, bandAmplitudes, hrirDirections, hrirSamples, hrirLength, headYawRadians, sampleRate, durationSeconds) {
      // room-simulator/assembly/u-room/renderBinauralEarly(~lib/typedarray/Float64Array, ~lib/typedarray/Float64Array, ~lib/typedarray/Float64Array, ~lib/typedarray/Float64Array, ~lib/typedarray/Float32Array, i32, f64, f64, f64) => ~lib/typedarray/Float32Array
      delays = __retain(__lowerTypedArray(Float64Array, 7, 3, delays) || __notnull());
      directions = __retain(__lowerTypedArray(Float64Array, 7, 3, directions) || __notnull());
      bandAmplitudes = __retain(__lowerTypedArray(Float64Array, 7, 3, bandAmplitudes) || __notnull());
      hrirDirections = __retain(__lowerTypedArray(Float64Array, 7, 3, hrirDirections) || __notnull());
      hrirSamples = __lowerTypedArray(Float32Array, 10, 2, hrirSamples) || __notnull();
      try {
        return __liftTypedArray(Float32Array, exports.renderBinauralEarly(delays, directions, bandAmplitudes, hrirDirections, hrirSamples, hrirLength, headYawRadians, sampleRate, durationSeconds) >>> 0);
      } finally {
        __release(delays);
        __release(directions);
        __release(bandAmplitudes);
        __release(hrirDirections);
      }
    },
  }, exports);
  function __liftString(pointer) {
    if (!pointer) return null;
    const
      end = pointer + new Uint32Array(memory.buffer)[pointer - 4 >>> 2] >>> 1,
      memoryU16 = new Uint16Array(memory.buffer);
    let
      start = pointer >>> 1,
      string = "";
    while (end - start > 1024) string += String.fromCharCode(...memoryU16.subarray(start, start += 1024));
    return string + String.fromCharCode(...memoryU16.subarray(start, end));
  }
  function __liftTypedArray(constructor, pointer) {
    if (!pointer) return null;
    return new constructor(
      memory.buffer,
      __getU32(pointer + 4),
      __dataview.getUint32(pointer + 8, true) / constructor.BYTES_PER_ELEMENT
    ).slice();
  }
  function __lowerTypedArray(constructor, id, align, values) {
    if (values == null) return 0;
    const
      length = values.length,
      buffer = exports.__pin(exports.__new(length << align, 1)) >>> 0,
      header = exports.__new(12, id) >>> 0;
    __setU32(header + 0, buffer);
    __dataview.setUint32(header + 4, buffer, true);
    __dataview.setUint32(header + 8, length << align, true);
    new constructor(memory.buffer, buffer, length).set(values);
    exports.__unpin(buffer);
    return header;
  }
  const refcounts = new Map();
  function __retain(pointer) {
    if (pointer) {
      const refcount = refcounts.get(pointer);
      if (refcount) refcounts.set(pointer, refcount + 1);
      else refcounts.set(exports.__pin(pointer), 1);
    }
    return pointer;
  }
  function __release(pointer) {
    if (pointer) {
      const refcount = refcounts.get(pointer);
      if (refcount === 1) exports.__unpin(pointer), refcounts.delete(pointer);
      else if (refcount) refcounts.set(pointer, refcount - 1);
      else throw Error(`invalid refcount '${refcount}' for reference '${pointer}'`);
    }
  }
  function __notnull() {
    throw TypeError("value must not be null");
  }
  let __dataview = new DataView(memory.buffer);
  function __setU32(pointer, value) {
    try {
      __dataview.setUint32(pointer, value, true);
    } catch {
      __dataview = new DataView(memory.buffer);
      __dataview.setUint32(pointer, value, true);
    }
  }
  function __getU32(pointer) {
    try {
      return __dataview.getUint32(pointer, true);
    } catch {
      __dataview = new DataView(memory.buffer);
      return __dataview.getUint32(pointer, true);
    }
  }
  return adaptedExports;
}
