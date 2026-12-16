# aquarius brot

We render eight fractal families in softspace at the display's native resolution, on a working slab whose size stays the same at every depth. The plate runs alongside the 12-vessel aquarius computer, which keeps computing whether you can see it or not.

## What runs

`public/space/softspace_brot.wasm` computes every pixel. It's 92,206 B of freestanding C11 built from `native/softspace_brot.c` for WebAssembly SIMD128, with zero imports. A native self-test compiles the same source for the host, and the wasm reproduces its pixel digests bit for bit. Workers in `public/space/softspace-brot-worker.js` share the plate through one `SharedArrayBuffer`. When you stop moving, they refine it from an interactive plate to 1:1 CSS pixels and then to native device pixels.

Deep Mandelbrot and Burning Ship views take one reference orbit in 24-limb fixed point, about 221 decimal digits, and iterate each pixel as a perturbation of it. A bilinear-approximation table skips runs of iterations, and rebasing keeps each pixel on a valid reference. Every pixel is shaded from its analytical distance estimate, so filaments stay a pixel wide at any depth. The deepest landmark sits at 1.00e+120. Near the boundary, Burning Ship plates take 3 × 3 samples per pixel, and Tricorn and Multibrot take 2 × 2.

Nebulabrot and Buddhabrot run a seeded Metropolis–Hastings sampler over three escape bands: 45 to 420, 420 to 2,200 and 2,200 to 14,000 iterations. A plate settles after 4,608,000 proposals on any core count, and Beer–Lambert optical thickness maps the density onto black.

`public/engine/colony-optical-engine.mjs` (124,801 B) is the aquarius computer. `RingModesSolver` and `FrameLatticeUpdater` start at load and keep a fixed 60 Hz step, shown or hidden. When you show it, `createOpticalEngine` draws the 12-vessel ring in WebGPU. The vessel amplitudes `q[0..11]` drive the twelve meter bars, and `q[0]` and `q[3]` nudge the Live Julia parameter as it circles.

The working slab is 337,624 B (329.7 KB): the reference orbit, the approximation table, the computer state, the plate uniforms and the rewind ring. The readout measures it from the live arrays, and it reads the same at 1.00e+00 and at 1.00e+120. On desktop the 12-vessel computer opens side by side with the live fractal plate across a 1 px hairline seam. Every change of view is reversible: a 320-step involutory N2 XOR ring restores prior views bit-exactly, and continuing backward crosses past t = 0 into unbounded negative time via a zero-history modular bijection.

## Instrument

| Key | Control |
| --- | --- |
| `V` | toggle simultaneous 12-vessel aquarius computer split view |
| `F` | fractal family: Mandelbrot, Nebulabrot, Buddhabrot, Burning Ship, Live Julia, Tricorn, Multibrot, Newton |
| `L` | next landmark for the current family |
| `P` | palette: obsidian silver-ink, aquarius amber-cobalt, spectral blackbody, distance relief |
| `R` | run time forward or reverse past t = 0 |
| `Space` | pause |

Drag to pan. Scroll or pinch to zoom around the pointer, and double-click to zoom in 4×. Shift-drag bends the Julia parameter.

The readout prints `magnification · working slab · measured rate · signed step`, for example `1.00e+120 · 329.7 KB · 60.0 Hz · t+000164`. Live vessel amplitudes drive the twelve bars under it.

## Build

```sh
npm install
make -C native wasm      # native/softspace_brot.c -> public/space/softspace_brot.wasm
make -C native selftest  # the same source built for the host, with its pixel digests
npm run build            # tsc --noEmit && vite build
npm run preview          # serves dist/ on port 4183
npm run verify           # static checks, then live checks in a headless Chromium-family browser
```

The wasm build needs LLVM `clang` and `wasm-ld`; `native/Makefile` names their paths.

`npm run verify` also checks the deep landmarks against an independent BigInt fixed-point iteration of 30 pixels each.

`public/_headers` and the preview server send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. The shared plate needs both.

## Engine files

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `public/space/softspace_brot.wasm` | 92,206 | `3539cce70b5a8af8ce2ee99fcef01804167a27068d93515a70ab4d8b02dd5a46` |
| `public/space/softspace-brot-worker.js` | 12,347 | `64c1839b42f586cfd5a96ced4ec422424cc4cedbcb38a5fdb24e9379d2cc5560` |
| `public/engine/colony-optical-engine.mjs` | 124,801 | `715914b02b05d8cf771ba0023d2969a80c664953960ea9178e449057cead9dc7` |

We mount `colony-optical-engine.mjs` unchanged, byte for byte. The wasm and the worker are built in this repository.

## License

It's under the MIT license. Copyright (c) 2026 colony.technology.
