# Architecture

## Website

Astro owns the page and metadata. React owns the interactive simulator. StyleX compiles the component styles into static atomic CSS. `panzoom` provides idiomatic wheel, pinch, and empty-space panning.

The public route hydrates one React island. Audio decoding and convolution use the browser Web Audio API. The simulation worker stays off the main thread.

## Acoustic pipeline

1. Each preset generates a closed triangle mesh. A bounding-volume hierarchy accelerates nearest-triangle queries.
2. JavaScript solves direct sound and first-order reflections against curved-room meshes. Planar rooms retain image-source reflections and the bounded corner path.
3. `assembly/room-acoustics.ts` is compiled from AssemblyScript to WebAssembly. It traces the late field through the same mesh in three dimensions; the module is shared by every room preset.
4. Each ray carries eight energy bands. One scalar scattering decision changes its direction at a surface. Each triangle references a material slot that supplies absorption and scattering loss.
5. The worker synthesizes separate early and late room responses. Because receiver-sphere capture does not establish an absolute level, it keeps the stochastic tail peak below the strongest resolved arrival before returning their sum.
6. In headphone mode, the WebAssembly module rotates each early path into head-local coordinates, selects the nearest measured HUTUBS direction, and accumulates separate left- and right-ear responses. The ray tracer measures the late field independently at the two ear positions, so the late response is stereo rather than a centered mono tail.
   Changing the head profile reuses the cached paths and late tail; only the binaural early response and output audio are rebuilt.
7. An offline Web Audio graph convolves the selected output response with the input sound. Native convolver normalization is disabled so the solver controls level.
8. The headphone ears or stereo microphones become left and right channels in a 32-bit floating-point WAV file.

The top-down canvas is a projection. Floor and ceiling reflections are included even though the canvas does not draw room height.

## Reproducibility

The fixed seed and fixed accumulation order make the current WebAssembly ray trace deterministic in its tested environment. Browser and future GPU implementations should use tolerance-based comparisons rather than promise bit identity across devices.

## Astro host boundary

This repository is the canonical implementation and also builds as a standalone Astro website. `scripts/sync-to-astro-host.sh` supports deployment inside another Astro project without importing that host's configuration or content back into Room / Signal.

The sync direction is one-way. It copies the simulator component directory, help document, isolated stylesheet, runtime assets, and social image into a host path supplied at runtime. The destination owns its route, metadata, dependency versions, deployment configuration, content, and Git history. No host path or repository identity is stored here.

Synchronization fails when the host lacks its integration route or required packages. `--check` compares the dedicated component and asset trees plus the individual integration files without writing. The normal sync verifies the result and runs the host's production build unless `--skip-build` is explicitly selected.
