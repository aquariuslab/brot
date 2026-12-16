// src/engine/computerCore.ts
// Always-on 12-vessel aquarius computer core powered directly by freestanding zero-import
// `space/softspace_vessel12.wasm` (exact RingModesSolver on Z_M x Z_M + pure-CPU analytic
// 12-vessel PMMA/copper/cobalt/flux band renderer over SharedArrayBuffer).
// Zero legacy GPU dependency, zero duplicate FrameLatticeUpdater, zero second rAF loop.

export type ComputerBackendKind = "softspace-wasm" | "standby";
export type ComputerCameraPreset = "ring" | "split" | "equator" | "pole";

export interface ComputerEngineStats {
  readonly tier: number;
  readonly backend: ComputerBackendKind;
  readonly fps: number;
  readonly avgFrameMs: number;
  readonly particles: number;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  readonly adapterName: string;
}

export class AquariusComputerCore {
  private readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null = null;
  private coreEx: Record<string, any> | null = null;
  private qView: Float64Array | null = null;
  private fluxView: Float64Array | null = null;

  private workers: Worker[] = [];
  private workersReady = 0;
  private sharedRgba: SharedArrayBuffer | null = null;
  private sharedBytes: Uint8Array | null = null;
  private assembleImg: ImageData | null = null;
  private frameInFlight = false;
  private activeFrameId = 0;
  private activeW = 0;
  private activeH = 0;
  private bandsPending = 0;
  private lastDispatchMs = 0;
  private avgFrameMs = 12.0;
  private renderedFrames = 0;

  private visibleVal = false;
  private backendVal: ComputerBackendKind = "standby";
  private cameraPreset: ComputerCameraPreset = "ring";
  private yaw = 0.24;
  private pitch = 0.48;
  private dist = 24.5;
  private dragging = false;
  private lastPx = 0;
  private lastPy = 0;

  private simUnitsVal = 0;
  private timeSecVal = 0;
  private tickCount = 0;
  private mutationSeq = 0;
  private pulseIntensity = 0;
  private energyScale = 1.0;
  private activeMask = 4095;
  private disposed = false;

  readonly vesselQ = new Float64Array(12);
  readonly vesselFlux = new Float64Array(12);
  readonly vesselMeterNorm = new Float32Array(12);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.bindPointerOrbit();
  }

  private bindPointerOrbit(): void {
    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.visibleVal) return;
      this.dragging = true;
      this.lastPx = e.clientX;
      this.lastPy = e.clientY;
      this.canvas.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPx;
      const dy = e.clientY - this.lastPy;
      this.lastPx = e.clientX;
      this.lastPy = e.clientY;
      this.yaw -= dx * 0.0065;
      this.pitch = Math.max(0.08, Math.min(1.52, this.pitch + dy * 0.0055));
    }, { passive: true });
    window.addEventListener("pointerup", () => {
      this.dragging = false;
    }, { passive: true });
    this.canvas.addEventListener("wheel", (e) => {
      if (!this.visibleVal) return;
      this.dist = Math.max(6.0, Math.min(36.0, this.dist * (1 + e.deltaY * 0.0008)));
    }, { passive: true });
  }

  get visible(): boolean { return this.visibleVal; }
  get isVisible(): boolean { return this.visibleVal; }
  get backend(): ComputerBackendKind { return this.backendVal; }
  get activeBackend(): ComputerBackendKind { return this.backendVal; }
  get simUnits(): number { return this.simUnitsVal; }
  get ticks(): number { return this.tickCount; }
  get stateMutationSeq(): number { return this.mutationSeq; }
  get isCoreReady(): boolean { return this.coreEx !== null; }

  getSlabBreakdown(): Record<string, number> {
    return {
      computerWasmBytes: 20888,
      computerModes: 12 * 8 * 2 + 12 * 4,
    };
  }

  get workingSlabBytes(): number {
    const b = this.getSlabBreakdown();
    return b.computerWasmBytes + b.computerModes;
  }

  getStats(): ComputerEngineStats | null {
    if (!this.coreEx) return null;
    const fps = this.avgFrameMs > 0.1 ? Math.min(120, 1000 / this.avgFrameMs) : 60;
    return {
      tier: 0,
      backend: "softspace-wasm",
      fps: Number(fps.toFixed(1)),
      avgFrameMs: Number(this.avgFrameMs.toFixed(2)),
      particles: 12,
      width: this.canvas.width || 0,
      height: this.canvas.height || 0,
      frameCount: this.renderedFrames,
      adapterName: "pure-cpu-softspace-wasm-simd128",
    };
  }

  async initCore(): Promise<void> {
    if (this.coreEx || this.disposed) return;
    try {
      const resp = await fetch("/space/softspace_vessel12.wasm");
      if (!resp.ok) return;
      const bytes = await resp.arrayBuffer();
      const mod = await WebAssembly.compile(bytes);
      if (this.disposed) return;
      const inst = await WebAssembly.instantiate(mod, {});
      const ex = inst.exports as Record<string, any>;
      ex.ss_v12_init();
      this.coreEx = ex;
      this.qView = new Float64Array(ex.memory.buffer, ex.ss_v12_q_ptr(), 12);
      this.fluxView = new Float64Array(ex.memory.buffer, ex.ss_v12_flux_ptr(), 12);
      this.backendVal = "softspace-wasm";
      (window as unknown as { __colonyOpticalEngineStats?: () => ComputerEngineStats | null }).__colonyOpticalEngineStats =
        () => this.getStats();
      this.spawnWorkers(mod, bytes);
    } catch {
      // Remain standby cleanly if fetch fails
    }
  }

  private spawnWorkers(mod: WebAssembly.Module, bytes: ArrayBuffer): void {
    const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
    const count = Math.max(2, Math.min(4, cores >= 8 ? 3 : 2));
    for (let i = 0; i < count; i++) {
      const w = new Worker("/space/softspace-vessel12-worker.js");
      w.onmessage = (ev) => this.onWorkerMessage(ev.data);
      this.workers.push(w);
      try {
        w.postMessage({ type: "init", workerId: i, module: mod });
      } catch {
        w.postMessage({ type: "init", workerId: i, wasmBytes: bytes.slice(0) });
      }
    }
  }

  private onWorkerMessage(msg: any): void {
    if (!msg || this.disposed) return;
    if (msg.type === "ready") {
      this.workersReady++;
      return;
    }
    if (msg.type === "band") {
      if (msg.frameId !== this.activeFrameId) return;
      if (!msg.shared && msg.buffer && this.assembleImg) {
        const dst = new Uint8Array(this.assembleImg.data.buffer, msg.y0 * this.activeW * 4, msg.buffer.byteLength);
        dst.set(new Uint8Array(msg.buffer));
      }
      this.bandsPending--;
      if (this.bandsPending <= 0) {
        this.frameInFlight = false;
        const dt = performance.now() - this.lastDispatchMs;
        if (dt > 0.5 && dt < 250) {
          this.avgFrameMs = this.avgFrameMs * 0.8 + dt * 0.2;
        }
        if (this.ctx && this.assembleImg) {
          if (this.sharedBytes && this.assembleImg.data.byteLength <= this.sharedBytes.byteLength) {
            this.assembleImg.data.set(this.sharedBytes.subarray(0, this.assembleImg.data.byteLength));
          }
          if (this.canvas.width !== this.activeW || this.canvas.height !== this.activeH) {
            this.canvas.width = this.activeW;
            this.canvas.height = this.activeH;
          }
          this.ctx.putImageData(this.assembleImg, 0, 0);
          this.renderedFrames++;
        }
      }
    }
  }

  tick(dtSec: number, energyScale = 1.0, activePhase12Mask = 4095): boolean {
    if (!this.coreEx || !this.qView || !this.fluxView) return false;
    const dt = Math.max(0.001, Math.min(0.05, dtSec));
    this.timeSecVal += dt;
    this.energyScale = Math.max(0.35, Math.min(2.2, energyScale));
    this.activeMask = activePhase12Mask || 4095;
    this.pulseIntensity = Math.max(0, this.pulseIntensity - dt * 1.6);
    this.simUnitsVal = (this.simUnitsVal + dt * 750 * 0.55) % 2250000;
    this.tickCount++;

    this.coreEx.ss_v12_set_sim_units(this.simUnitsVal, this.timeSecVal);
    if (this.pulseIntensity > 0.001) {
      this.coreEx.ss_v12_pulse(this.activeMask, this.pulseIntensity);
    }

    let qMean = 0;
    for (let i = 0; i < 12; i++) {
      this.vesselQ[i] = this.qView[i];
      this.vesselFlux[i] = this.fluxView[i];
      qMean += this.vesselQ[i];
    }
    qMean /= 12;
    const pBoost = this.pulseIntensity * 0.18;
    for (let i = 0; i < 12; i++) {
      const qSpatial = Math.min(1.0, Math.abs(this.vesselQ[i] - qMean) * 1.65);
      const fluxNorm = Math.min(1.0, Math.abs(this.vesselFlux[i]) / 0.2218);
      this.vesselMeterNorm[i] = Math.max(0.14, Math.min(1.0, 0.20 + 0.42 * qSpatial + 0.34 * fluxNorm + pBoost));
    }

    if (this.visibleVal) {
      this.dispatchFrame();
    }
    return true;
  }

  private dispatchFrame(): void {
    if (this.frameInFlight || !this.coreEx) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width || this.canvas.clientWidth || 604));
    const cssH = Math.max(120, Math.round(rect.height || this.canvas.clientHeight || 900));
    const rw = Math.min(720, cssW);
    const rh = Math.min(900, Math.max(120, Math.round((rw * cssH) / cssW)));

    if (!this.assembleImg || this.assembleImg.width !== rw || this.assembleImg.height !== rh) {
      this.assembleImg = new ImageData(rw, rh);
    }

    const totalBytes = rw * rh * 4;
    const useShared = typeof SharedArrayBuffer !== "undefined" && self.crossOriginIsolated;
    if (useShared && (!this.sharedRgba || this.sharedRgba.byteLength < totalBytes)) {
      this.sharedRgba = new SharedArrayBuffer(totalBytes);
      this.sharedBytes = new Uint8Array(this.sharedRgba);
    }

    const focusRing = this.cameraPreset === "ring" ? 1 : 0;
    if (this.workersReady > 0 && this.workers.length > 0) {
      const lanes = this.workers.length;
      this.activeFrameId++;
      this.activeW = rw;
      this.activeH = rh;
      this.bandsPending = lanes;
      this.frameInFlight = true;
      this.lastDispatchMs = performance.now();
      for (let i = 0; i < lanes; i++) {
        const y0 = Math.floor((i * rh) / lanes);
        const y1 = Math.floor(((i + 1) * rh) / lanes);
        this.workers[i].postMessage({
          type: "render",
          frameId: this.activeFrameId,
          width: rw,
          height: rh,
          y0,
          y1,
          simUnits: this.simUnitsVal,
          timeSec: this.timeSecVal,
          pulse: this.pulseIntensity,
          activeMask: this.activeMask,
          yaw: this.yaw,
          pitch: this.pitch,
          dist: this.dist,
          focusRing,
          sharedRgba: useShared ? this.sharedRgba : null,
        });
      }
      return;
    }

    const t0 = performance.now();
    this.coreEx.ss_v12_render_band(rw, rh, 0, rh, this.yaw, this.pitch, this.dist, focusRing);
    const src = new Uint8Array(this.coreEx.memory.buffer, this.coreEx.ss_v12_rgba_ptr(), totalBytes);
    this.assembleImg.data.set(src);
    if (this.ctx) {
      if (this.canvas.width !== rw || this.canvas.height !== rh) {
        this.canvas.width = rw;
        this.canvas.height = rh;
      }
      this.ctx.putImageData(this.assembleImg, 0, 0);
      this.renderedFrames++;
    }
    const dt = performance.now() - t0;
    if (dt > 0.5 && dt < 250) this.avgFrameMs = this.avgFrameMs * 0.8 + dt * 0.2;
  }

  notifyFractalEvent(pulseStrength = 0.85, energyBoost = 1.25): void {
    this.mutationSeq++;
    this.pulseIntensity = Math.min(1.8, Math.max(this.pulseIntensity, pulseStrength));
    this.energyScale = Math.max(this.energyScale, Math.min(2.0, energyBoost));
    if (this.coreEx) {
      this.coreEx.ss_v12_pulse(this.activeMask, this.pulseIntensity);
    }
  }

  async setVisible(visible: boolean): Promise<void> {
    if (this.disposed) return;
    this.visibleVal = visible;
    this.canvas.hidden = !visible;
    if (!visible) return;
    void this.canvas.getBoundingClientRect();
    this.applyRingCameraFraming();
    this.pulseIntensity = Math.max(this.pulseIntensity, 0.75);
    if (!this.coreEx) {
      await this.initCore();
    }
    this.dispatchFrame();
  }

  private applyRingCameraFraming(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || window.innerWidth || 604;
    const h = rect.height || window.innerHeight || 900;
    const isPortraitPane = h > w;
    this.pitch = isPortraitPane ? 0.62 : 0.48;
    this.dist = isPortraitPane ? 29.5 : 23.5;
  }

  setCameraPreset(preset: ComputerCameraPreset): void {
    this.cameraPreset = preset;
    if (preset === "ring") {
      this.applyRingCameraFraming();
    } else if (preset === "pole") {
      this.yaw = 0.0;
      this.pitch = 1.50;
      this.dist = 6.2;
    } else if (preset === "equator") {
      this.yaw = -0.14;
      this.pitch = 0.14;
      this.dist = 6.8;
    } else {
      this.yaw = -0.42;
      this.pitch = 0.48;
      this.dist = 7.4;
    }
    if (this.visibleVal) this.dispatchFrame();
  }

  resize(): void {
    if (!this.visibleVal) return;
    this.applyRingCameraFraming();
    this.dispatchFrame();
  }

  dispose(): void {
    this.disposed = true;
    for (const w of this.workers) {
      try { w.terminate(); } catch {}
    }
    this.workers = [];
  }
}
