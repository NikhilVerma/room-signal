# Contributing

Start with a focused issue that states the acoustic behavior being changed and how it will be measured. Physics changes need a deterministic test or an analytic comparison; an audio example alone is not enough.

Before opening a pull request, run:

```sh
npm test
npm run build
```

Keep these boundaries intact:

- use exact paths for direct sound and early planar reflections;
- keep every room as a closed triangle mesh and preserve bounding-volume hierarchy traversal tests;
- keep the late ray trace off the main thread;
- carry all eight frequency bands along one ray path unless a measured experiment justifies splitting traces;
- treat air absorption as an energy coefficient in the ray solver and as half that exponent for pressure amplitude;
- keep `ConvolverNode.normalize` disabled;
- label approximations and calibration gaps in the interface and documentation.

Do not add analytics, audio uploads, or network storage without an explicit privacy design and discussion.
