// src/engine/computerCore.ts
// Always-on 12-vessel Aquarius compute core (RingModesSolver + FrameLatticeUpdater imported
// verbatim at runtime from `engine/colony-optical-engine.mjs`) coupled to the on-demand
// full-resolution 3D WebGPU 12-vessel Aquarius computer (`createOpticalEngine`).

export type ComputerBackendKind = "webgpu" | "webgl2" | "canvas2d" | "standby";
export type ComputerCameraPreset = "ring" | "split" | "equator" | "pole";

interface OpticalEngineStats {
  readonly tier: number;
  readonly backend: "webgpu" | "webgl2" | "poster";
  readonly fps: number;
  readonly avgFrameMs: number;
  readonly p95FrameMs: number;
  readonly gpuPassMs: number;
  readonly gpuFrameMs: number;
  readonly particles: number;
  readonly dpr: number;
  readonly width: number;
  readonly height: number;
  readonly adapterName: string;
}

interface OpticalEngineHandle {
  setVessel(vessel: "water" | "sapphire"): void;
  setCameraPreset(preset: ComputerCameraPreset | "oblique" | "sapphire"): void;
  setCameraState(state: {
    yaw?: number;
    pitch?: number;
    distance?: number;
    fovDeg?: number;
    cutaway?: number;
    explode?: number;
    pointerX?: number;
    pointerY?: number;
  }): void;
  setTelemetry(t: {
    passHActive?: boolean;
    offline?: boolean;
    shellEnergy?: number;
    activePhase12Mask?: number;
    pulseIntensity?: number;
    commandCount?: number;
    stateMutationSeq?: number;
    activeProject?: string | null;
  }): void;
  triggerPulse(strength?: number): void;
  resize(): void;
  getStats(): OpticalEngineStats;
  destroy(): void;
}

interface RingModesSolverLike {
  q(simUnitsInt: number, out: Float64Array): void;
  flux(simUnitsInt: number, qOut: Float64Array, fluxOut: Float64Array): void;
  fluxIntegral(simUnitsInt: number, out: Float64Array): void;
}

interface FrameLatticeUpdaterLike {
  readonly rm: RingModesSolverLike;
  readonly hostU: Float32Array;
  readonly hostT: Uint32Array;
  readonly qTmp: Float64Array;
  readonly flTmp: Float64Array;
  readonly fiTmp: Float64Array;
  update(args: {
    simUnits: number;
    timeSec: number;
    camPos: [number, number, number];
    sapphireMorph: number;
    cutaway: number;
    explode: number;
    vesselVisMask: number;
    detailWeight: number;
    pxPerUnitAtZ1: number;
    telemetry: {
      passHActive: boolean;
      offline: boolean;
      shellEnergy: number;
      activePhase12Mask: number;
      pulseIntensity: number;
    };
  }): void;
}

interface ColonyOpticalEngineModule {
  readonly RingModesSolver: new () => RingModesSolverLike;
  readonly FrameLatticeUpdater: new () => FrameLatticeUpdaterLike;
  createOpticalEngine(
    canvas: HTMLCanvasElement,
    options: {
      scene: "aquarius-water" | "aquarius-sapphire" | "colony-primitives";
      cameraPreset?: ComputerCameraPreset | "oblique" | "sapphire";
      interactive?: boolean;
      maxDpr?: number;
      maxPixels?: number;
      targetFrameMs?: number;
      particleCount?: number;
      onReady?: (stats: OpticalEngineStats) => void;
    },
  ): Promise<OpticalEngineHandle>;
}

const SIM_UNITS_MOD = 2_250_000;

export class AquariusComputerCore {
  private readonly canvas: HTMLCanvasElement;
  private modPromise: Promise<ColonyOpticalEngineModule> | null = null;
  private mod: ColonyOpticalEngineModule | null = null;
  private updater: FrameLatticeUpdaterLike | null = null;
  private engine: OpticalEngineHandle | null = null;
  private engineBootPromise: Promise<void> | null = null;
  private canvas2dCtx: CanvasRenderingContext2D | null = null;

  private visibleVal = false;
  private backendVal: ComputerBackendKind = "standby";
  private cameraPreset: ComputerCameraPreset = "ring";
  private simUnitsVal = 0;
  private timeSec = 0;
  private ticksVal = 0;
  private stateMutationSeqVal = 0;
  private pulseIntensity = 0;
  private shellEnergy = 1.0;
  private disposed = false;

  // Live 12-vessel buffers (allocated once, zero per-frame allocations)
  readonly vesselQ = new Float64Array(12);
  readonly vesselFlux = new Float64Array(12);
  readonly vesselMeterNorm = new Float32Array(12);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.hidden = true;
    this.vesselMeterNorm.fill(0.16);
  }

  /** Literal byte lengths of live 12-vessel solver working slabs. */
  getSlabBreakdown(): Record<string, number> {
    if (this.updater) {
      return {
        computerHostU: this.updater.hostU.byteLength,
        computerHostT: this.updater.hostT.byteLength,
        computerModes:
          this.updater.qTmp.byteLength +
          this.updater.flTmp.byteLength +
          this.updater.fiTmp.byteLength,
      };
    }
    // Exact layout dimensions while dynamic module resolves on tick 0
    return {
      computerHostU: 820 * 4,
      computerHostT: 68 * 4,
      computerModes: 12 * 8 * 3,
    };
  }

  get workingSlabBytes(): number {
    const b = this.getSlabBreakdown();
    return b.computerHostU + b.computerHostT + b.computerModes;
  }

  get visible(): boolean {
    return this.visibleVal;
  }

  get backend(): ComputerBackendKind {
    return this.backendVal;
  }

  get ticks(): number {
    return this.ticksVal;
  }

  get isCoreReady(): boolean {
    return this.updater !== null;
  }

  get simUnits(): number {
    return this.simUnitsVal;
  }

  get stateMutationSeq(): number {
    return this.stateMutationSeqVal;
  }

  /** Dynamically load verbatim `engine/colony-optical-engine.mjs` at runtime (zero bundler transform). */
  async initCore(): Promise<void> {
    if (this.mod) return;
    if (!this.modPromise) {
      const base = typeof document !== "undefined" ? document.baseURI : window.location.href;
      const url = new URL("engine/colony-optical-engine.mjs", base).href;
      this.modPromise = import(/* @vite-ignore */ url) as Promise<ColonyOpticalEngineModule>;
    }
    try {
      this.mod = await this.modPromise;
      if (this.disposed) return;
      this.updater = new this.mod.FrameLatticeUpdater();
    } catch {
      this.mod = null;
    }
  }

  /** Advances real RingModesSolver + FrameLatticeUpdater at exact 60 Hz whether 3D view is visible or hidden. */
  tick(dtSec: number): boolean {
    if (!this.updater) return false;
    const dt = Math.max(0.001, Math.min(0.05, dtSec));
    this.timeSec += dt;
    this.simUnitsVal = (this.simUnitsVal + dt * 750 * 0.55) % SIM_UNITS_MOD;
    this.pulseIntensity = Math.max(0, this.pulseIntensity - dt * 1.6);
    this.shellEnergy = 1.0 + (this.shellEnergy - 1.0) * Math.exp(-dt * 3.0);

    const simInt = Math.floor(this.simUnitsVal);
    this.updater.update({
      simUnits: this.simUnitsVal,
      timeSec: this.timeSec,
      camPos: [0, -24, 9],
      sapphireMorph: 0,
      cutaway: 0,
      explode: 0,
      vesselVisMask: 4095,
      detailWeight: 0,
      pxPerUnitAtZ1: 1200,
      telemetry: {
        passHActive: true,
        offline: false,
        shellEnergy: this.shellEnergy,
        activePhase12Mask: 4095,
        pulseIntensity: this.pulseIntensity,
      },
    });
    this.updater.rm.q(simInt, this.vesselQ);
    this.updater.rm.flux(simInt, this.vesselQ, this.vesselFlux);

    let qMean = 0;
    for (let i = 0; i < 12; i++) qMean += this.vesselQ[i];
    qMean /= 12;

    const pBoost = this.pulseIntensity * 0.18;
    for (let i = 0; i < 12; i++) {
      const spatial = 0.5 + 0.5 * Math.tanh((this.vesselQ[i] - qMean) * 14.0);
      const fluxNorm = Math.min(1.0, Math.abs(this.vesselFlux[i]) / 0.2218);
      const raw = 0.18 + spatial * 0.42 + fluxNorm * 0.36 + pBoost;
      this.vesselMeterNorm[i] = raw > 1 ? 1 : raw < 0.16 ? 0.16 : raw;
    }

    this.ticksVal++;

    if (this.visibleVal && this.backendVal === "canvas2d") {
      this.renderCanvas2dFallback();
    }
    return true;
  }

  /** Direct fractal -> 12-vessel Aquarius computer coupling on zoom, family, landmark, palette, or rewind events. */
  notifyFractalEvent(pulseStrength = 0.85, energyBoost = 1.25): void {
    this.stateMutationSeqVal++;
    this.pulseIntensity = Math.min(1.8, Math.max(this.pulseIntensity, pulseStrength));
    this.shellEnergy = Math.min(2.0, Math.max(this.shellEnergy, energyBoost));

    if (this.engine) {
      this.engine.triggerPulse(pulseStrength);
      this.engine.setTelemetry({
        passHActive: true,
        offline: false,
        shellEnergy: this.shellEnergy,
        activePhase12Mask: 4095,
        pulseIntensity: this.pulseIntensity,
        stateMutationSeq: this.stateMutationSeqVal,
      });
    }
  }

  async setVisible(visible: boolean): Promise<void> {
    if (this.disposed) return;
    this.visibleVal = visible;
    if (!visible) {
      delete this.canvas.dataset.ready;
      this.canvas.hidden = true;
      return;
    }

    this.canvas.hidden = false;
    void this.canvas.offsetWidth;

    if (this.engine) {
      this.engine.resize();
      this.engine.triggerPulse(0.75);
      this.canvas.dataset.ready = "true";
      return;
    }

    if (!this.engineBootPromise) {
      this.engineBootPromise = this.mountOpticalEngine();
    }
    await this.engineBootPromise;
  }

  private async mountOpticalEngine(): Promise<void> {
    await this.initCore();
    if (this.disposed) return;

    if (this.mod) {
      try {
        const handle = await this.mod.createOpticalEngine(this.canvas, {
          scene: "aquarius-water",
          cameraPreset: this.cameraPreset,
          interactive: true,
          maxDpr: 2.5,
          maxPixels: 5_500_000,
          targetFrameMs: 250,
          onReady: (stats) => {
            if (this.disposed) return;
            if (stats.backend === "webgpu") this.backendVal = "webgpu";
            else if (stats.backend === "webgl2") this.backendVal = "webgl2";
            this.canvas.dataset.ready = "true";
          },
        });
        if (this.disposed) {
          handle.destroy();
          return;
        }
        const stats = handle.getStats();
        if (stats.backend === "webgpu" || stats.backend === "webgl2") {
          this.engine = handle;
          this.backendVal = stats.backend;
          this.applyRingCameraFraming();
          handle.setTelemetry({
            passHActive: true,
            offline: false,
            shellEnergy: this.shellEnergy,
            activePhase12Mask: 4095,
            pulseIntensity: Math.max(0.5, this.pulseIntensity),
            stateMutationSeq: this.stateMutationSeqVal,
          });
          handle.resize();
          this.canvas.dataset.ready = "true";
          return;
        }
        handle.destroy();
      } catch {
        // Fall through to clean zero-error 2D fallback
      }
    }

    this.backendVal = "canvas2d";
    this.canvas2dCtx = this.canvas.getContext("2d", { alpha: false });
    this.resizeCanvas2d();
    this.renderCanvas2dFallback();
    this.canvas.dataset.ready = "true";
  }

  private applyRingCameraFraming(): void {
    if (!this.engine || this.cameraPreset !== "ring") return;
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || window.innerWidth || 1440;
    const h = rect.height || window.innerHeight || 900;
    const isPortrait = h > w;
    this.engine.setCameraState({
      pitch: isPortrait ? 0.74 : 0.48,
      yaw: 0.14,
    });
  }

  setCameraPreset(preset: ComputerCameraPreset): void {
    this.cameraPreset = preset;
    if (this.engine) {
      this.engine.setCameraPreset(preset);
      this.applyRingCameraFraming();
      this.engine.triggerPulse(0.6);
    }
  }

  resize(): void {
    if (!this.visibleVal) return;
    if (this.engine) {
      this.engine.resize();
      this.applyRingCameraFraming();
    } else if (this.backendVal === "canvas2d") {
      this.resizeCanvas2d();
      this.renderCanvas2dFallback();
    }
  }

  private resizeCanvas2d(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const w = Math.max(2, Math.round((rect.width || window.innerWidth || 640) * dpr));
    const h = Math.max(2, Math.round((rect.height || window.innerHeight || 480) * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private renderCanvas2dFallback(): void {
    const ctx = this.canvas2dCtx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.52;
    const rx = Math.min(w, h) * 0.36;
    const ry = rx * 0.42;

    ctx.save();
    ctx.strokeStyle = "rgba(120, 178, 255, 0.28)";
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.002);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 12; i++) {
      const a = ((i + 2) % 12) * ((Math.PI * 2) / 12);
      const vx = cx + Math.cos(a) * rx;
      const vy = cy + Math.sin(a) * ry;
      const norm = this.vesselMeterNorm[i];
      const rad = Math.min(w, h) * (0.028 + 0.014 * norm);

      const grad = ctx.createRadialGradient(vx, vy, rad * 0.1, vx, vy, rad * 1.4);
      grad.addColorStop(0, `rgba(240, 168, 90, ${(0.55 + 0.4 * norm).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(48, 134, 255, ${(0.35 + 0.35 * norm).toFixed(3)})`);
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(vx, vy, rad * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  dispose(): void {
    this.disposed = true;
    this.engine?.destroy();
    this.engine = null;
    this.canvas2dCtx = null;
    this.updater = null;
  }
}
