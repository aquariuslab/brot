# aquarius brot

[![aquarius brot](.github/social-preview.jpg)](https://brot.aquariuslab.org/)

[Follow the spiral](https://brot.aquariuslab.org/) through eight fractal families. Pinch to zoom and run the path backward.

## What runs

The native machine computes a high-precision reference orbit. The WebGL 2 plate evaluates nearby pixels by perturbation, traces the exterior light from the derivative and colours the boundary. The CPU path also runs without WebGL 2. Buddhabrot and Nebulabrot use a seeded sampler.

The reading shows magnification and the iteration limit or the accumulated sample count. The cube reveals the twelve-vessel computer, drawing buffer size and measured frame rate.

The visit retains changes to the orbit, framing and controls. Idle steps advance a signed counter. Reversing through arrival continues the model phase into negative time.

## Instrument

| Key | Control |
| --- | --- |
| `V` | show or hide the twelve-vessel computer |
| `F` | fractal family: Mandelbrot, Nebulabrot, Buddhabrot, Burning Ship, Live Julia, Tricorn, Multibrot, Newton |
| `L` | next landmark for the current family |
| `P` | palette: obsidian silver-ink, aquarius amber-cobalt, spectral blackbody, distance relief |
| `R` | run time forward or reverse past t = 0 |
| `Space` | pause |

Drag to pan. Scroll or pinch to zoom around the pointer, and double-click to zoom in 4×. Shift-drag bends the Julia parameter.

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

## License

It's under the MIT license. Copyright (c) 2026 colony.technology.
