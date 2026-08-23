declare namespace __AdaptedExports {
  /** Exported memory */
  export const memory: WebAssembly.Memory;
  // Exported runtime interface
  export function __new(size: number, id: number): number;
  export function __pin(ptr: number): number;
  export function __unpin(ptr: number): void;
  export function __collect(): void;
  export const __rtti_base: number;
  /**
   * assembly/room-acoustics/traceLateTail
   * @param vertices `~lib/typedarray/Float64Array`
   * @param triangles `~lib/typedarray/Int32Array`
   * @param materials `~lib/typedarray/Int32Array`
   * @param bvhBounds `~lib/typedarray/Float64Array`
   * @param bvhMeta `~lib/typedarray/Int32Array`
   * @param sourceX `f64`
   * @param sourceY `f64`
   * @param sourceZ `f64`
   * @param micX `f64`
   * @param micY `f64`
   * @param micZ `f64`
   * @param alpha `~lib/typedarray/Float64Array`
   * @param durationSeconds `f64`
   * @param rayCount `i32`
   * @param receiverRadius `f64`
   * @param binMilliseconds `f64`
   * @param tailStartSeconds `f64`
   * @param scattering `~lib/typedarray/Float64Array`
   * @param sourceYawRadians `f64`
   * @param sourceCardioidAmount `f64`
   * @param microphoneYawRadians `f64`
   * @param microphoneCardioidAmount `f64`
   * @param seed `u32`
   * @param maxBounces `i32`
   * @returns `~lib/typedarray/Float64Array`
   */
  export function traceLateTail(vertices: Float64Array, triangles: Int32Array, materials: Int32Array, bvhBounds: Float64Array, bvhMeta: Int32Array, sourceX: number, sourceY: number, sourceZ: number, micX: number, micY: number, micZ: number, alpha: Float64Array, durationSeconds: number, rayCount: number, receiverRadius: number, binMilliseconds: number, tailStartSeconds: number, scattering: Float64Array, sourceYawRadians: number, sourceCardioidAmount: number, microphoneYawRadians: number, microphoneCardioidAmount: number, seed: number, maxBounces?: number): Float64Array;
  /**
   * assembly/room-acoustics/renderBinauralEarly
   * @param delays `~lib/typedarray/Float64Array`
   * @param directions `~lib/typedarray/Float64Array`
   * @param bandAmplitudes `~lib/typedarray/Float64Array`
   * @param hrirDirections `~lib/typedarray/Float64Array`
   * @param hrirSamples `~lib/typedarray/Float32Array`
   * @param hrirLength `i32`
   * @param headYawRadians `f64`
   * @param sampleRate `f64`
   * @param durationSeconds `f64`
   * @returns `~lib/typedarray/Float32Array`
   */
  export function renderBinauralEarly(delays: Float64Array, directions: Float64Array, bandAmplitudes: Float64Array, hrirDirections: Float64Array, hrirSamples: Float32Array, hrirLength: number, headYawRadians: number, sampleRate: number, durationSeconds: number): Float32Array;
  /**
   * assembly/room-acoustics/version
   * @returns `i32`
   */
  export function version(): number;
}
/** Instantiates the compiled WebAssembly module with the given imports. */
export declare function instantiate(module: WebAssembly.Module, imports: {
  env: unknown,
}): Promise<typeof __AdaptedExports>;
