// src/engine/BrotComputerApp.ts
// Unified softspace 8K+ fractal instrument uniting:
//   1. Freestanding zero-import `space/softspace_brot.wasm` + parallel `space/softspace-brot-worker.js`
//      (all 8 fractal families, Q32.736 multi-limb reference + perturbation + BLA + Zhuoran rebasing,
//       analytical DE, N3a cardioid/bulb skip, reversible Metropolis Nebulabrot/Buddhabrot with AgX)
//   2. Verbatim `engine/colony-optical-engine.mjs`
//      (always-on 60 Hz 12-vessel RingModesSolver + FrameLatticeUpdater whether 3D view is visible or hidden)
//   3. Exact 64-word (256 B) involutory N2 bitwise XOR rewind ring (320 steps) covering full logical state
//      including 24-limb Q32.736 centerRe/centerIm, zoom, family, palette, landmark, Julia c, exposure & RNG.

import {
  SoftspaceBrotPool,
  type BrotBackendKind,
  type BrotFrameInput,
  type PixelProbeResult,
} from "./brotPool";
import {
  AquariusComputerCore,
  type ComputerBackendKind,
  type ComputerCameraPreset,
} from "./computerCore";
import {
  BIG_WORDS,
  CURATED_LANDMARKS,
  FAMILY_ORDER,
  PALETTE_ORDER,
  computePixelScaleExp,
  decimalStringToQ736,
  doubleExpToQ736,
  familyIndexOf,
  formatZoomLabel,
  isMetropolisFamily,
  paletteIndexOf,
  q736ToDecimalString,
  q736ToWords,
  wordsToQ736,
  type FractalFamilyId,
  type LandmarkSpec,
  type PaletteId,
} from "./landmarks";

export type {
  BrotBackendKind,
  ComputerBackendKind,
  ComputerCameraPreset,
  FractalFamilyId,
  LandmarkSpec,
  PaletteId,
  PixelProbeResult,
};

export type TimeDirection = 1 | -1;

export interface BrotComputerSnapshot {
  readonly family: FractalFamilyId;
  readonly familyIndex: number; // 0..7
  readonly landmarkId: string;
  readonly landmarkIndex: number;
  readonly landmarkCount: number;
  readonly landmarkLabel: string;
  readonly palette: PaletteId;
  readonly paletteIndex: number; // 0..3

  readonly centerRe: string;
  readonly centerIm: string;
  readonly log10Zoom: number;
  readonly zoomLabel: string; // e.g. "1.00e+00", "2.40e+18", "3.16e+35"
  readonly maxIter: number;
  readonly precisionMode: "double" | "perturbation_bla" | "metropolis";
  readonly refOrbitLen: number;
  readonly blaNodes: number;
  readonly glitchRebases: number;
  readonly juliaRe: number;
  readonly juliaIm: number;
  readonly metropolisSamples: number;
  readonly metropolisTarget: number;
  readonly metropolisAcceptRate: number;
  readonly exposure: number;

  /** Honest literal byte sum of live interior working Softspace slabs (0 B growth across zoom). */
  readonly workingSlabBytes: number;
  readonly workingSlabKb: number;
  readonly slabBreakdown: Readonly<Record<string, number>>;
  readonly fps: number;

  readonly simStep: number;
  readonly timeDirection: TimeDirection;
  readonly paused: boolean;
  readonly rewindDepth: number;
  readonly rewindCapacity: number;

  readonly computerVisible: boolean;
  readonly computerBackend: ComputerBackendKind;
  readonly computerTicks: number;
  readonly droppedTicks: number;
  readonly simUnits: number;
  readonly vesselQ: Float64Array;
  readonly vesselFlux: Float64Array;
  readonly vesselMeterNorm: Float32Array;
  readonly stateMutationSeq: number;

  readonly brotBackend: BrotBackendKind;
  readonly brotStage: 0 | 1 | 2;
  readonly plateWidth: number;
  readonly plateHeight: number;
  readonly framesRendered: number;
  readonly workersReady: number;
  readonly sharedSlabActive: boolean;
  readonly isSettled: boolean;
}

export interface BrotComputerMount {
  readonly brotCanvas: HTMLCanvasElement;
  readonly computerCanvas: HTMLCanvasElement;
  readonly onSnapshot?: (snapshot: BrotComputerSnapshot) => void;
}

export interface BrotComputerController {
  start(): void;
  stop(): void;
  dispose(): void;
  setComputerVisible(visible: boolean): Promise<void>;
  toggleComputerVisible(): Promise<boolean>;
  setComputerCameraPreset(preset: ComputerCameraPreset): void;
  setFamily(family: FractalFamilyId): FractalFamilyId;
  stepFamily(): FractalFamilyId;
  getLandmarks(family?: FractalFamilyId): readonly LandmarkSpec[];
  setLandmark(indexOrId: number | string): LandmarkSpec;
  stepLandmark(): LandmarkSpec;
  setPalette(palette: PaletteId): PaletteId;
  stepPalette(): PaletteId;
  setView(params: {
    centerRe?: string;
    centerIm?: string;
    log10Zoom?: number;
    maxIter?: number;
    juliaRe?: number;
    juliaIm?: number;
    exposure?: number;
  }): void;
  zoomAt(nx: number, ny: number, factor: number): void;
  panBy(dnx: number, dny: number): void;
  resetView(): void;
  toggleRewind(): TimeDirection;
  setTimeDirection(dir: TimeDirection): TimeDirection;
  rewindSteps(steps?: number): boolean;
  togglePause(): boolean;
  setPaused(paused: boolean): boolean;
  stepExact(n: number): void;
  stateDigest(): string;
  probePixel(nx: number, ny: number): PixelProbeResult;
  resize(): void;
  getSnapshot(): BrotComputerSnapshot;
  waitForPlateReady(timeoutMs?: number, targetStage?: 1 | 2): Promise<boolean>;
}

// =========================================================================
// Exact 68-Word (272 B) N2 Involutory Bitwise XOR Rewind State Vector
// [0..24]  centerRe (25 u32: sign + 24 Q32.736 limbs)
// [25..49] centerIm (25 u32: sign + 24 Q32.736 limbs)
// [50..51] log10Zoom (f64)
// [52]     maxIter (u32)
// [53]     familyIndex (u32)
// [54]     paletteIndex (u32)
// [55]     landmarkIndex (u32)
// [56..57] juliaRe (f64)
// [58..59] juliaIm (f64)
// [60..61] exposure (f64)
// [62]     power + (novaFlag << 8)
// [63]     metroSeedBase (u32)
// [64..65] phaseShift (f64)
// [66]     juliaThetaSteps (u32)
// [67]     simStep (i32)
// =========================================================================

const STATE_WORDS = 68;
const REWIND_RING_CAPACITY = 320;
const MIN_LOG10_ZOOM = -0.6;
const MAX_LOG10_ZOOM = 155.0;

const F64_PACK_BUF = new ArrayBuffer(8);
const F64_PACK_VIEW = new Float64Array(F64_PACK_BUF);
const U32_PACK_VIEW = new Uint32Array(F64_PACK_BUF);

function writeF64(dst: Uint32Array, idx: number, v: number): void {
  F64_PACK_VIEW[0] = v;
  dst[idx] = U32_PACK_VIEW[0] >>> 0;
  dst[idx + 1] = U32_PACK_VIEW[1] >>> 0;
}

function readF64(src: Uint32Array, idx: number): number {
  U32_PACK_VIEW[0] = src[idx] >>> 0;
  U32_PACK_VIEW[1] = src[idx + 1] >>> 0;
  return F64_PACK_VIEW[0];
}

function seedForLandmark(family: FractalFamilyId, landmarkId: string): number {
  let h = 2166136261 >>> 0;
  const s = `${family}:${landmarkId}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export class BrotComputerApp implements BrotComputerController {
  private readonly brotCanvas: HTMLCanvasElement;
  private readonly brotCtx: CanvasRenderingContext2D;
  private readonly computerCanvas: HTMLCanvasElement;
  private readonly onSnapshot?: (snapshot: BrotComputerSnapshot) => void;

  private readonly pool = new SoftspaceBrotPool();
  private readonly computer: AquariusComputerCore;

  // Viewport geometry
  private cssW = 1440;
  private cssH = 900;
  private dpr = 1;
  private backingW = 1440;
  private backingH = 900;

  // Canonical logical fractal state (fully captured in the 68-word N2 XOR state vector)
  private family: FractalFamilyId = "mandelbrot";
  private palette: PaletteId = "obsidian_silver";
  private landmarkIndex = 0;
  private centerReQ = 0n;
  private centerImQ = 0n;
  private centerReStr = "-0.75";
  private centerImStr = "0.0";
  private log10Zoom = 0.0;
  private maxIter = 512;
  private juliaRe = -0.74543;
  private juliaIm = 0.11301;
  private power = 3;
  private novaFlag = false;
  private exposure = 1.0;
  private phaseShift = 0.0;
  private metroSeedBase = 0x51a70123;
  private juliaThetaSteps = 0;
  private simStep = 0;
  private timeDirection: TimeDirection = 1;
  private paused = false;

  // Exact involutory N2 bitwise XOR rewind ring (fixed flat slab, allocated ONCE)
  private readonly curState = new Uint32Array(STATE_WORDS);
  private readonly tmpState = new Uint32Array(STATE_WORDS);
  private readonly xorRing = new Uint32Array(REWIND_RING_CAPACITY * STATE_WORDS);
  private ringHead = 0;
  private ringLen = 0;
  private ringRedo = 0;
  private inNegBijection = false;
  private negAnchorStep = 0;
  private negAnchorThetaSteps = 0;
  private negAnchorPhaseShift = 0;
  private negAnchorJuliaRe = -0.74543;
  private negAnchorJuliaIm = 0.11301;

  // Pointer & gesture state on #brot-viewport only
  private pointerDown = false;
  private pointerShift = false;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private lastClickMs = 0;
  private lastClickX = 0;
  private lastClickY = 0;
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private interactionActiveUntilMs = 0;
  private wheelAccumulator = 0;
  private lastWheelCommitMs = 0;

  // 60 Hz fixed-timestep loop & FPS metrology
  private rafId = 0;
  private running = false;
  private disposed = false;
  private lastFrameMs = 0;
  private tickAccumSec = 0;
  private droppedTicksVal = 0;
  private clockArmed = false;
  private fpsSamples: number[] = [];
  private measuredFps = 60.0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(mount: BrotComputerMount) {
    this.brotCanvas = mount.brotCanvas;
    this.computerCanvas = mount.computerCanvas;
    this.onSnapshot = mount.onSnapshot;

    const ctx = this.brotCanvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("2D context unavailable on #brot-viewport");
    }
    this.brotCtx = ctx;
    this.computer = new AquariusComputerCore(this.computerCanvas);

    // Initialize at Mandelbrot Full Cardioid landmark
    this.applyLandmarkFields(CURATED_LANDMARKS.mandelbrot[0], 0);
    this.packCurrentState(this.curState);
    this.ringHead = 0;
    this.ringLen = 0;

    this.resize();
    this.bindViewportEvents();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.brotCanvas);
      this.resizeObserver.observe(this.computerCanvas);
    }
    window.addEventListener("resize", this.handleWindowResize, { passive: true });
  }

  private readonly handleWindowResize = (): void => {
    this.resize();
  };

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.lastFrameMs = performance.now();
    void this.computer.initCore().then(() => {
      if (!this.disposed && window.innerWidth >= 850 && window.innerWidth / Math.max(1, window.innerHeight) >= 0.85) {
        void this.setComputerVisible(true);
      }
    });
    this.rafId = requestAnimationFrame(this.frameLoop);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.unbindViewportEvents();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener("resize", this.handleWindowResize);
    this.pool.dispose();
    this.computer.dispose();
  }

  resize(): void {
    const rect = this.brotCanvas.getBoundingClientRect();
    const cssW = Math.max(160, Math.round(rect.width || window.innerWidth || 1440));
    const cssH = Math.max(90, Math.round(rect.height || window.innerHeight || 900));
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const backingW = Math.min(7680, Math.max(cssW, Math.round(cssW * dpr)));
    const backingH = Math.max(90, Math.round((backingW * cssH) / cssW));

    const changed =
      cssW !== this.cssW ||
      cssH !== this.cssH ||
      dpr !== this.dpr ||
      backingW !== this.backingW ||
      backingH !== this.backingH;

    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.backingW = backingW;
    this.backingH = backingH;

    if (this.brotCanvas.width !== backingW || this.brotCanvas.height !== backingH) {
      this.brotCanvas.width = backingW;
      this.brotCanvas.height = backingH;
      this.brotCtx.fillStyle = "#000000";
      this.brotCtx.fillRect(0, 0, backingW, backingH);
    }

    if (changed) {
      this.pool.invalidateScene();
      this.computer.resize();
    }
  }

  // =========================================================================
  // Exact 68-Word N2 Involutory Bitwise XOR Ring Operations
  // =========================================================================

  private canonicalCenterStrings(): void {
    const digits = Math.max(24, Math.ceil(Math.max(0, this.log10Zoom)) + 30);
    this.centerReStr = q736ToDecimalString(this.centerReQ, digits);
    this.centerImStr = q736ToDecimalString(this.centerImQ, digits);
  }

  private packCurrentState(dst: Uint32Array): void {
    q736ToWords(this.centerReQ, dst, 0);
    q736ToWords(this.centerImQ, dst, BIG_WORDS);
    writeF64(dst, 50, this.log10Zoom);
    dst[52] = this.maxIter >>> 0;
    dst[53] = familyIndexOf(this.family) >>> 0;
    dst[54] = paletteIndexOf(this.palette) >>> 0;
    dst[55] = this.landmarkIndex >>> 0;
    writeF64(dst, 56, this.juliaRe);
    writeF64(dst, 58, this.juliaIm);
    writeF64(dst, 60, this.exposure);
    dst[62] = ((this.power & 0xff) | (this.novaFlag ? 0x100 : 0)) >>> 0;
    dst[63] = this.metroSeedBase >>> 0;
    writeF64(dst, 64, this.phaseShift);
    dst[66] = this.juliaThetaSteps >>> 0;
    dst[67] = this.simStep | 0;
  }

  private unpackCurrentState(src: Uint32Array): void {
    this.centerReQ = wordsToQ736(src, 0);
    this.centerImQ = wordsToQ736(src, BIG_WORDS);
    this.log10Zoom = readF64(src, 50);
    this.maxIter = src[52] >>> 0;
    this.family = FAMILY_ORDER[src[53] % FAMILY_ORDER.length] ?? "mandelbrot";
    this.palette = PALETTE_ORDER[src[54] % PALETTE_ORDER.length] ?? "obsidian_silver";
    const lmList = CURATED_LANDMARKS[this.family];
    this.landmarkIndex = (src[55] >>> 0) % lmList.length;
    this.juliaRe = readF64(src, 56);
    this.juliaIm = readF64(src, 58);
    this.exposure = readF64(src, 60);
    const flags = src[62] >>> 0;
    this.power = flags & 0xff;
    this.novaFlag = (flags & 0x100) !== 0;
    this.metroSeedBase = src[63] >>> 0;
    this.phaseShift = readF64(src, 64);
    this.juliaThetaSteps = src[66] >>> 0;
    this.simStep = src[67] | 0;
    this.canonicalCenterStrings();
  }

  /** Commit current mutated logical fields as one exact N2 XOR ring entry and increment simStep. */
  private commitStateOp(invalidate = true, keepMetroDensity = false): void {
    this.simStep += 1;
    this.packCurrentState(this.tmpState);
    const base = this.ringHead * STATE_WORDS;
    for (let i = 0; i < STATE_WORDS; i++) {
      this.xorRing[base + i] = (this.curState[i] ^ this.tmpState[i]) >>> 0;
      this.curState[i] = this.tmpState[i];
    }
    this.ringHead = (this.ringHead + 1) % REWIND_RING_CAPACITY;
    if (this.ringLen < REWIND_RING_CAPACITY) this.ringLen++;
    this.ringRedo = 0;
    this.inNegBijection = false;
    if (invalidate) this.pool.invalidateScene(keepMetroDensity);
  }

  private applyLandmarkFields(spec: LandmarkSpec, idx: number): void {
    this.family = spec.family;
    this.landmarkIndex = idx;
    this.centerReQ = decimalStringToQ736(spec.centerRe);
    this.centerImQ = decimalStringToQ736(spec.centerIm);
    this.log10Zoom = spec.log10Zoom;
    this.maxIter = spec.maxIter;
    if (typeof spec.juliaRe === "number") this.juliaRe = spec.juliaRe;
    if (typeof spec.juliaIm === "number") this.juliaIm = spec.juliaIm;
    this.power = spec.power ?? 3;
    this.novaFlag = spec.id === "newton_nova";
    this.exposure = spec.exposure ?? 1.0;
    this.metroSeedBase = seedForLandmark(spec.family, spec.id);
    this.phaseShift = 0.0;
    this.juliaThetaSteps = 0;
    this.canonicalCenterStrings();
  }

  // =========================================================================
  // Public BrotComputerController API
  // =========================================================================

  async setComputerVisible(visible: boolean): Promise<void> {
    const stage = this.brotCanvas.parentElement;
    if (stage) {
      stage.dataset.computerOpen = visible ? "true" : "false";
    }
    await this.computer.setVisible(visible);
    this.resize();
    this.computer.notifyFractalEvent(0.85, 1.3);
    this.emitSnapshot();
  }

  async toggleComputerVisible(): Promise<boolean> {
    const next = !this.computer.visible;
    await this.setComputerVisible(next);
    return next;
  }

  setComputerCameraPreset(preset: ComputerCameraPreset): void {
    this.computer.setCameraPreset(preset);
  }

  setFamily(family: FractalFamilyId): FractalFamilyId {
    const list = CURATED_LANDMARKS[family] ?? CURATED_LANDMARKS.mandelbrot;
    this.timeDirection = 1;
    this.applyLandmarkFields(list[0], 0);
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(0.95, 1.3);
    this.emitSnapshot();
    return this.family;
  }

  stepFamily(): FractalFamilyId {
    const cur = familyIndexOf(this.family);
    const next = FAMILY_ORDER[(cur + 1) % FAMILY_ORDER.length];
    return this.setFamily(next);
  }

  getLandmarks(family?: FractalFamilyId): readonly LandmarkSpec[] {
    return CURATED_LANDMARKS[family ?? this.family];
  }

  setLandmark(indexOrId: number | string): LandmarkSpec {
    let targetFam = this.family;
    let list = CURATED_LANDMARKS[targetFam];
    let idx = 0;

    if (typeof indexOrId === "number") {
      idx = ((Math.trunc(indexOrId) % list.length) + list.length) % list.length;
    } else {
      const localIdx = list.findIndex((l) => l.id === indexOrId);
      if (localIdx >= 0) {
        idx = localIdx;
      } else {
        // Also support jumping directly by global landmark id across families
        for (const fam of FAMILY_ORDER) {
          const fl = CURATED_LANDMARKS[fam];
          const fi = fl.findIndex((l) => l.id === indexOrId);
          if (fi >= 0) {
            targetFam = fam;
            list = fl;
            idx = fi;
            break;
          }
        }
      }
    }

    const spec = list[idx];
    this.timeDirection = 1;
    this.applyLandmarkFields(spec, idx);
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(1.05, 1.35);
    this.emitSnapshot();
    return spec;
  }

  stepLandmark(): LandmarkSpec {
    const list = CURATED_LANDMARKS[this.family];
    const nextIdx = (this.landmarkIndex + 1) % list.length;
    return this.setLandmark(nextIdx);
  }

  setPalette(palette: PaletteId): PaletteId {
    this.palette = palette;
    this.commitStateOp(true, true);
    this.computer.notifyFractalEvent(0.65, 1.2);
    this.emitSnapshot();
    return this.palette;
  }

  stepPalette(): PaletteId {
    const cur = paletteIndexOf(this.palette);
    const next = PALETTE_ORDER[(cur + 1) % PALETTE_ORDER.length];
    return this.setPalette(next);
  }

  setView(params: {
    centerRe?: string;
    centerIm?: string;
    log10Zoom?: number;
    maxIter?: number;
    juliaRe?: number;
    juliaIm?: number;
    exposure?: number;
  }): void {
    if (typeof params.centerRe === "string") {
      this.centerReQ = decimalStringToQ736(params.centerRe);
    }
    if (typeof params.centerIm === "string") {
      this.centerImQ = decimalStringToQ736(params.centerIm);
    }
    if (typeof params.log10Zoom === "number" && Number.isFinite(params.log10Zoom)) {
      this.log10Zoom = Math.max(MIN_LOG10_ZOOM, Math.min(MAX_LOG10_ZOOM, params.log10Zoom));
    }
    if (typeof params.maxIter === "number" && Number.isFinite(params.maxIter)) {
      this.maxIter = Math.max(32, Math.min(100_000, Math.round(params.maxIter)));
    }
    if (typeof params.juliaRe === "number" && Number.isFinite(params.juliaRe)) {
      this.juliaRe = params.juliaRe;
    }
    if (typeof params.juliaIm === "number" && Number.isFinite(params.juliaIm)) {
      this.juliaIm = params.juliaIm;
    }
    if (typeof params.exposure === "number" && Number.isFinite(params.exposure)) {
      this.exposure = Math.max(0.25, Math.min(3.0, params.exposure));
    }
    this.canonicalCenterStrings();
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(0.75, 1.25);
    this.emitSnapshot();
  }

  zoomAt(nx: number, ny: number, factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const cx = Math.max(0, Math.min(1, Number.isFinite(nx) ? nx : 0.5));
    const cy = Math.max(0, Math.min(1, Number.isFinite(ny) ? ny : 0.5));
    const nextZoom = Math.max(
      MIN_LOG10_ZOOM,
      Math.min(MAX_LOG10_ZOOM, this.log10Zoom + Math.log10(factor)),
    );
    const actualFactor = Math.pow(10, nextZoom - this.log10Zoom);
    if (Math.abs(actualFactor - 1.0) < 1e-9) return;

    // Preserve the exact Q32.736 complex point under normalized cursor (cx, cy)
    const ps = computePixelScaleExp(this.family, this.cssW, this.cssH, this.backingH, this.log10Zoom);
    const dxPx = (cx - 0.5) * this.backingW;
    const dyPx =
      this.family === "burning_ship" ? (cy - 0.5) * this.backingH : (0.5 - cy) * this.backingH;
    const shiftFactor = 1.0 - 1.0 / actualFactor;

    if (isMetropolisFamily(this.family)) {
      // Upright Buddhabrot: vertical = Re, horizontal = Im
      const dRePx = (cy - 0.5) * this.backingH;
      const dImPx = (cx - 0.5) * this.backingW;
      this.centerReQ += doubleExpToQ736(dRePx * shiftFactor * ps.mant, ps.exp);
      this.centerImQ += doubleExpToQ736(dImPx * shiftFactor * ps.mant, ps.exp);
    } else {
      this.centerReQ += doubleExpToQ736(dxPx * shiftFactor * ps.mant, ps.exp);
      this.centerImQ += doubleExpToQ736(dyPx * shiftFactor * ps.mant, ps.exp);
    }

    this.log10Zoom = nextZoom;
    if (!isMetropolisFamily(this.family) && this.family !== "newton") {
      // Smoothly scale iteration ceiling with zoom depth so filaments stay rich at deep zoom
      const adaptiveIter = Math.min(100_000, Math.max(512, Math.round(512 + Math.max(0, nextZoom) * 80)));
      if (adaptiveIter > this.maxIter) this.maxIter = adaptiveIter;
    }
    this.canonicalCenterStrings();
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(0.7, 1.2);
    this.emitSnapshot();
  }

  panBy(dnx: number, dny: number): void {
    if (!Number.isFinite(dnx) || !Number.isFinite(dny)) return;
    const ps = computePixelScaleExp(this.family, this.cssW, this.cssH, this.backingH, this.log10Zoom);
    if (isMetropolisFamily(this.family)) {
      this.centerReQ -= doubleExpToQ736(dny * this.backingH * ps.mant, ps.exp);
      this.centerImQ -= doubleExpToQ736(dnx * this.backingW * ps.mant, ps.exp);
    } else {
      this.centerReQ -= doubleExpToQ736(dnx * this.backingW * ps.mant, ps.exp);
      const imSign = this.family === "burning_ship" ? -1 : 1;
      this.centerImQ += doubleExpToQ736(imSign * dny * this.backingH * ps.mant, ps.exp);
    }
    this.canonicalCenterStrings();
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(0.55, 1.15);
    this.emitSnapshot();
  }

  resetView(): void {
    const list = CURATED_LANDMARKS[this.family];
    this.timeDirection = 1;
    this.applyLandmarkFields(list[0], 0);
    this.commitStateOp(true);
    this.computer.notifyFractalEvent(0.85, 1.25);
    this.emitSnapshot();
  }

  toggleRewind(): TimeDirection {
    return this.setTimeDirection(this.timeDirection === 1 ? -1 : 1);
  }

  setTimeDirection(dir: TimeDirection): TimeDirection {
    this.timeDirection = dir;
    if (dir === -1) {
      this.paused = false;
    }
    this.computer.notifyFractalEvent(0.85, 1.25);
    this.emitSnapshot();
    return this.timeDirection;
  }

  private applyNegBijectionStep(dir: 1 | -1): boolean {
    this.simStep += dir;
    const rel = this.simStep - this.negAnchorStep;
    let visualChanged = false;
    if (rel === 0) {
      this.juliaThetaSteps = this.negAnchorThetaSteps;
      this.phaseShift = this.negAnchorPhaseShift;
      this.juliaRe = this.negAnchorJuliaRe;
      this.juliaIm = this.negAnchorJuliaIm;
      this.inNegBijection = false;
      visualChanged = this.family === "julia";
    } else {
      this.juliaThetaSteps = (this.negAnchorThetaSteps + rel) | 0;
      const twoPi = Math.PI * 2;
      this.phaseShift = (((this.negAnchorPhaseShift + rel * 0.025) % twoPi) + twoPi) % twoPi;
      if (this.family === "julia") {
        const theta = this.juliaThetaSteps * 0.015;
        this.juliaRe = -0.74543 + 0.055 * Math.cos(theta);
        this.juliaIm = 0.11301 + 0.055 * Math.sin(theta * 1.31);
        visualChanged = true;
      }
    }
    this.packCurrentState(this.curState);
    return visualChanged;
  }

  private replayRedoStep(): boolean {
    const base = this.ringHead * STATE_WORDS;
    let visualChanged = false;
    for (let i = 0; i < STATE_WORDS; i++) {
      const delta = this.xorRing[base + i];
      if (delta !== 0 && i < 67) visualChanged = true;
      this.curState[i] = (this.curState[i] ^ delta) >>> 0;
    }
    this.ringHead = (this.ringHead + 1) % REWIND_RING_CAPACITY;
    this.ringLen++;
    this.ringRedo--;
    this.unpackCurrentState(this.curState);
    return visualChanged;
  }

  /**
   * Bit-exact involutory N2 bitwise XOR rewind across all t in (-infinity, +infinity):
   * pops the 320-step N2 XOR ring while entries remain, then steps smoothly past t = 0 into
   * unbounded signed negative time via an exact 0-byte-history modular bijection.
   */
  rewindSteps(steps = 1): boolean {
    const take = Math.trunc(steps);
    if (take <= 0) return false;
    let visualChanged = false;
    let ringPopped = 0;
    for (let s = 0; s < take; s++) {
      if (this.ringLen > 0) {
        this.ringHead = (this.ringHead - 1 + REWIND_RING_CAPACITY) % REWIND_RING_CAPACITY;
        this.ringLen--;
        if (this.ringRedo < REWIND_RING_CAPACITY) this.ringRedo++;
        ringPopped++;
        const base = this.ringHead * STATE_WORDS;
        for (let i = 0; i < STATE_WORDS; i++) {
          const delta = this.xorRing[base + i];
          if (delta !== 0 && i < 67) visualChanged = true;
          this.curState[i] = (this.curState[i] ^ delta) >>> 0;
        }
      } else {
        if (ringPopped > 0) {
          this.unpackCurrentState(this.curState);
          ringPopped = 0;
        }
        if (!this.inNegBijection) {
          this.inNegBijection = true;
          this.negAnchorStep = this.simStep;
          this.negAnchorThetaSteps = this.juliaThetaSteps;
          this.negAnchorPhaseShift = this.phaseShift;
          this.negAnchorJuliaRe = this.juliaRe;
          this.negAnchorJuliaIm = this.juliaIm;
        }
        if (this.applyNegBijectionStep(-1)) visualChanged = true;
      }
    }
    if (ringPopped > 0) {
      this.unpackCurrentState(this.curState);
    }
    if (visualChanged) {
      this.pool.invalidateScene();
    }
    this.computer.notifyFractalEvent(0.65, 1.2);
    this.emitSnapshot();
    return true;
  }

  togglePause(): boolean {
    return this.setPaused(!this.paused);
  }

  setPaused(paused: boolean): boolean {
    this.paused = paused;
    this.emitSnapshot();
    return this.paused;
  }

  /** Deterministic signed exact step (N2 involutory proof: stepExact(+N) then stepExact(-N) restores exact digest). */
  stepExact(n: number): void {
    const k = Math.trunc(n);
    if (k > 0) {
      let visualChanged = false;
      for (let i = 0; i < k; i++) {
        if (this.inNegBijection && this.simStep < this.negAnchorStep) {
          if (this.applyNegBijectionStep(1)) visualChanged = true;
        } else if (this.ringRedo > 0) {
          if (this.replayRedoStep()) visualChanged = true;
        } else {
          this.juliaThetaSteps = (this.juliaThetaSteps + 1) >>> 0;
          const theta = this.juliaThetaSteps * 0.015;
          this.phaseShift = (this.phaseShift + 0.025) % (Math.PI * 2);
          if (this.family === "julia") {
            this.juliaRe = -0.74543 + 0.055 * Math.cos(theta);
            this.juliaIm = 0.11301 + 0.055 * Math.sin(theta * 1.31);
          }
          this.commitStateOp(true);
        }
      }
      if (visualChanged) this.pool.invalidateScene();
      this.emitSnapshot();
    } else if (k < 0) {
      this.rewindSteps(-k);
    }
  }

  /** 128-bit deterministic hex digest over the full canonical 68-word N2 state + ring cursor + Metropolis counter. */
  stateDigest(): string {
    let h0 = 0x811c9dc5 >>> 0;
    let h1 = 0x9e3779b9 >>> 0;
    let h2 = 0x85ebca6b >>> 0;
    let h3 = 0xc2b2ae35 >>> 0;

    const mix = (v: number): void => {
      const x = v >>> 0;
      h0 = Math.imul((h0 ^ x) >>> 0, 0x01000193) >>> 0;
      h1 = Math.imul((h1 ^ ((x + 0x9e3779b9) >>> 0)) >>> 0, 0x85ebca6b) >>> 0;
      h2 = (((h2 << 13) | (h2 >>> 19)) ^ h0 ^ x) >>> 0;
      h3 = (Math.imul((h3 ^ h1 ^ ((x >>> 16) | (x << 16))) >>> 0, 0x27d4eb2f) + h2) >>> 0;
    };

    for (let i = 0; i < STATE_WORDS; i++) mix(this.curState[i]);
    if (isMetropolisFamily(this.family)) {
      mix(this.pool.metropolisSamples);
    }

    const hex = (u: number): string => (u >>> 0).toString(16).padStart(8, "0");
    return `${hex(h0)}${hex(h1)}${hex(h2)}${hex(h3)}`;
  }

  probePixel(nx: number, ny: number): PixelProbeResult {
    return this.pool.probePixel(nx, ny, this.buildFrameInput(false));
  }

  waitForPlateReady(timeoutMs = 15000, targetStage: 1 | 2 = 2): Promise<boolean> {
    return this.pool.waitForPlateReady(timeoutMs, targetStage);
  }

  getSnapshot(): BrotComputerSnapshot {
    const lmList = CURATED_LANDMARKS[this.family];
    const lm = lmList[this.landmarkIndex] ?? lmList[0];

    const compSlab = this.computer.getSlabBreakdown();
    const poolSlab = this.pool.getSlabBreakdown();
    const slabBreakdown: Record<string, number> = {
      ...compSlab,
      ...poolSlab,
      n2CurrentState: this.curState.byteLength,
      n2XorRing: this.xorRing.byteLength,
    };
    let workingSlabBytes = 0;
    for (const v of Object.values(slabBreakdown)) workingSlabBytes += v;

    const precisionMode: "double" | "perturbation_bla" | "metropolis" = isMetropolisFamily(this.family)
      ? "metropolis"
      : (this.family === "mandelbrot" || this.family === "burning_ship") && this.log10Zoom > 12.5
        ? "perturbation_bla"
        : "double";

    return {
      family: this.family,
      familyIndex: familyIndexOf(this.family),
      landmarkId: lm.id,
      landmarkIndex: this.landmarkIndex,
      landmarkCount: lmList.length,
      landmarkLabel: lm.label,
      palette: this.palette,
      paletteIndex: paletteIndexOf(this.palette),

      centerRe: this.centerReStr,
      centerIm: this.centerImStr,
      log10Zoom: this.log10Zoom,
      zoomLabel: formatZoomLabel(this.log10Zoom),
      maxIter: this.maxIter,
      precisionMode,
      refOrbitLen: this.pool.refOrbitLen,
      blaNodes: this.pool.blaNodes,
      glitchRebases: this.pool.glitchRebases,
      juliaRe: this.juliaRe,
      juliaIm: this.juliaIm,
      metropolisSamples: this.pool.metropolisSamples,
      metropolisTarget: this.pool.metropolisTarget,
      metropolisAcceptRate: Number(this.pool.metropolisAcceptRate.toFixed(4)),
      exposure: Number(this.exposure.toFixed(3)),

      workingSlabBytes,
      workingSlabKb: Number((workingSlabBytes / 1024).toFixed(1)),
      slabBreakdown,
      fps: Number(this.measuredFps.toFixed(1)),

      simStep: this.simStep,
      timeDirection: this.timeDirection,
      paused: this.paused,
      rewindDepth: this.ringLen,
      rewindCapacity: REWIND_RING_CAPACITY,

      computerVisible: this.computer.visible,
      computerBackend: this.computer.backend,
      computerTicks: this.computer.ticks,
      droppedTicks: this.droppedTicksVal,
      simUnits: this.computer.simUnits,
      vesselQ: this.computer.vesselQ,
      vesselFlux: this.computer.vesselFlux,
      vesselMeterNorm: this.computer.vesselMeterNorm,
      stateMutationSeq: this.computer.stateMutationSeq,

      brotBackend: this.pool.backend,
      brotStage: this.pool.presentedStage,
      plateWidth: this.pool.plateWidth,
      plateHeight: this.pool.plateHeight,
      framesRendered: this.pool.framesRendered,
      workersReady: this.pool.workersReady,
      sharedSlabActive: this.pool.sharedSlabActive,
      isSettled: this.pool.isSettled,
    };
  }

  private emitSnapshot(): void {
    if (this.onSnapshot) {
      this.onSnapshot(this.getSnapshot());
    }
  }

  private buildFrameInput(isInteractive: boolean, isAnimating = false): BrotFrameInput {
    return {
      cssWidth: this.cssW,
      cssHeight: this.cssH,
      dpr: this.dpr,
      family: this.family,
      palette: this.palette,
      landmarkId: (CURATED_LANDMARKS[this.family][this.landmarkIndex] ?? CURATED_LANDMARKS[this.family][0]).id,
      centerReQ: this.centerReQ,
      centerImQ: this.centerImQ,
      centerReStr: this.centerReStr,
      centerImStr: this.centerImStr,
      log10Zoom: this.log10Zoom,
      maxIter: this.maxIter,
      juliaRe: this.juliaRe,
      juliaIm: this.juliaIm,
      power: this.power,
      novaFlag: this.novaFlag,
      exposure: this.exposure,
      phaseShift: this.phaseShift,
      metroSeedBase: this.metroSeedBase,
      isInteractive,
      isAnimating,
    };
  }

  // =========================================================================
  // Direct Canvas Input on #brot-viewport Only (Zero Keyboard Listeners Here)
  // =========================================================================

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.computer.visible) return;
    const rect = this.brotCanvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
    const now = performance.now();

    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }

    const isDoubleClick =
      this.activePointers.size === 1 &&
      now - this.lastClickMs < 320 &&
      Math.hypot(e.clientX - this.lastClickX, e.clientY - this.lastClickY) < 32;
    this.lastClickMs = now;
    this.lastClickX = e.clientX;
    this.lastClickY = e.clientY;

    if (isDoubleClick) {
      this.interactionActiveUntilMs = now + 120;
      this.zoomAt(nx, ny, 4.0);
      return;
    }

    this.pointerDown = true;
    this.pointerShift = e.shiftKey;
    this.pointerLastX = e.clientX;
    this.pointerLastY = e.clientY;

    try {
      this.brotCanvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.computer.visible) return;
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Two-finger pinch zoom around pinch midpoint
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.lastPinchDist > 8 && dist > 8) {
        const factor = dist / this.lastPinchDist;
        const rect = this.brotCanvas.getBoundingClientRect();
        const midX = ((pts[0].x + pts[1].x) * 0.5 - rect.left) / Math.max(1, rect.width);
        const midY = ((pts[0].y + pts[1].y) * 0.5 - rect.top) / Math.max(1, rect.height);
        this.interactionActiveUntilMs = performance.now() + 180;
        this.zoomAt(midX, midY, factor);
      }
      this.lastPinchDist = dist;
      return;
    }

    if (!this.pointerDown) return;
    const rect = this.brotCanvas.getBoundingClientRect();
    const dnx = (e.clientX - this.pointerLastX) / Math.max(1, rect.width);
    const dny = (e.clientY - this.pointerLastY) / Math.max(1, rect.height);
    this.pointerLastX = e.clientX;
    this.pointerLastY = e.clientY;
    if (Math.abs(dnx) < 1e-5 && Math.abs(dny) < 1e-5) return;

    this.interactionActiveUntilMs = performance.now() + 160;
    if (this.pointerShift || e.shiftKey) {
      if (this.family === "julia") {
        this.juliaRe = Math.max(-1.6, Math.min(1.6, this.juliaRe + dnx * 1.4));
        this.juliaIm = Math.max(-1.6, Math.min(1.6, this.juliaIm - dny * 1.4));
      } else {
        this.exposure = Math.max(0.35, Math.min(2.6, this.exposure * Math.exp(-dny * 2.0 + dnx * 0.5)));
      }
      this.commitStateOp(true);
      this.emitSnapshot();
    } else {
      this.panBy(dnx, dny);
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDist = 0;
    }
    if (this.activePointers.size === 0) {
      this.pointerDown = false;
      this.pointerShift = false;
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.computer.visible) return;
    e.preventDefault();
    const rect = this.brotCanvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
    const now = performance.now();
    this.interactionActiveUntilMs = now + 200;

    // Smooth cursor-anchored zoom factor
    const factor = Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.0022);
    this.wheelAccumulator += Math.log(factor);
    if (now - this.lastWheelCommitMs >= 16 || Math.abs(this.wheelAccumulator) >= 0.04) {
      const f = Math.exp(this.wheelAccumulator);
      this.wheelAccumulator = 0;
      this.lastWheelCommitMs = now;
      this.zoomAt(nx, ny, f);
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private bindViewportEvents(): void {
    this.brotCanvas.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove, { passive: true });
    window.addEventListener("pointerup", this.onPointerUp, { passive: true });
    window.addEventListener("pointercancel", this.onPointerUp, { passive: true });
    this.brotCanvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.brotCanvas.addEventListener("contextmenu", this.onContextMenu);
  }

  private unbindViewportEvents(): void {
    this.brotCanvas.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    this.brotCanvas.removeEventListener("wheel", this.onWheel);
    this.brotCanvas.removeEventListener("contextmenu", this.onContextMenu);
  }

  // =========================================================================
  // Fixed 60 Hz Always-On 12-Vessel Compute Core + Progressive Fractal Frame Loop
  // =========================================================================

  private readonly frameLoop = (nowMs: number): void => {
    if (!this.running || this.disposed) return;
    this.rafId = requestAnimationFrame(this.frameLoop);

    const rawDtMs = Math.max(0, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;
    const clampedFpsDt = Math.max(1, Math.min(100, rawDtMs));

    this.fpsSamples.push(clampedFpsDt);
    if (this.fpsSamples.length > 30) this.fpsSamples.shift();
    if (this.fpsSamples.length >= 6) {
      let sum = 0;
      for (let i = 0; i < this.fpsSamples.length; i++) sum += this.fpsSamples[i];
      const avg = sum / this.fpsSamples.length;
      if (avg > 0) this.measuredFps = Math.min(120, 1000 / avg);
    }

    const FIXED_DT_SEC = 1 / 60;
    const MAX_COMPUTER_CATCHUP = 3600;

    if (this.computer.isCoreReady) {
      if (!this.clockArmed) {
        this.clockArmed = true;
        this.tickAccumSec = FIXED_DT_SEC;
      } else {
        this.tickAccumSec += rawDtMs * 0.001;
      }

      let steps = Math.floor(this.tickAccumSec / FIXED_DT_SEC);
      if (steps > MAX_COMPUTER_CATCHUP) {
        this.droppedTicksVal += steps - MAX_COMPUTER_CATCHUP;
        this.tickAccumSec -= (steps - MAX_COMPUTER_CATCHUP) * FIXED_DT_SEC;
        steps = MAX_COMPUTER_CATCHUP;
      }

      for (let s = 0; s < steps; s++) {
        this.tickAccumSec -= FIXED_DT_SEC;
        this.computer.tick(FIXED_DT_SEC);

        if (!this.paused && s < 2) {
          // Reversible 15 Hz logical step clock (every 4th 60 Hz computer tick):
          //   - Forward on static escape-time & Metropolis families advances simStep via N2 XOR
          //     without invalidating the settled native plate (0% idle worker churn).
          //   - Forward on Live Julia smoothly evolves c(theta) along RingModesSolver phase at Stage 1 (1:1 CSS).
          //   - Backward (R) rewinds the exact N2 XOR ring step-by-step (restoring both clock
          //     ticks and every prior view op: zoom, pan, family, landmark, palette).
          if ((this.computer.ticks & 3) === 0) {
            if (this.timeDirection < 0) {
              this.rewindSteps(1);
            } else if (this.inNegBijection && this.simStep < this.negAnchorStep) {
              if (this.applyNegBijectionStep(1)) this.pool.invalidateScene();
            } else if (this.ringRedo > 0) {
              if (this.replayRedoStep()) this.pool.invalidateScene();
            } else if (this.family === "julia" && !this.pointerDown) {
              this.juliaThetaSteps = (this.juliaThetaSteps + 1) >>> 0;
              const q0 = this.computer.vesselQ[0] || 0;
              const q3 = this.computer.vesselQ[3] || 0;
              const theta = this.juliaThetaSteps * 0.024;
              this.juliaRe = -0.74543 + 0.048 * Math.cos(theta) + q0 * 0.015;
              this.juliaIm = 0.11301 + 0.048 * Math.sin(theta * 1.27) + q3 * 0.015;
              this.commitStateOp(false);
            } else {
              this.commitStateOp(false);
            }
          }
        }
      }
    }

    // Keep fractal worker pool live simultaneously beside the 12-vessel WebGPU computer
    {
      const isInteractive =
        this.pointerDown ||
        nowMs < this.interactionActiveUntilMs ||
        (!this.paused && this.timeDirection < 0 && this.ringLen > 0);
      const isAnimating =
        !isInteractive && !this.paused && this.timeDirection > 0 && this.family === "julia";
      const rendered = this.pool.renderOrBlit(
        this.brotCtx,
        this.backingW,
        this.backingH,
        this.buildFrameInput(isInteractive, isAnimating),
      );
      if (!rendered) {
        this.brotCtx.fillStyle = "#000000";
        this.brotCtx.fillRect(0, 0, this.backingW, this.backingH);
      }
    }

    this.emitSnapshot();
  };
}
