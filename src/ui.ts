/**
 * Instrument surface: the top-left tabular readout, the 12-bar vessel meter and the
 * five-button icon dock. Display-only elements never take pointer input; every action
 * lives in the dock or on its keyboard shortcut. Canvas input (zoom, pan, Julia bend)
 * belongs to the engine.
 *
 * Readout: magnification · working-slab size · measured rate · signed reversible step
 *          e.g. 1.00e+00 · 58.4 KB · 60.0 Hz · t+000000
 * Meter:   twelve hairline bars, one per vessel, scaled by the live RingModesSolver q[0..11].
 */

import type {
  BrotComputerController,
  BrotComputerSnapshot,
  FractalFamilyId,
  PaletteId,
} from "./engine/BrotComputerApp";
import { DOCK_BUTTONS, type DockAction, type DockButtonSpec } from "./icons";

export interface BrotUiMount {
  readonly readoutEl: HTMLElement;
  readonly meterEl: SVGSVGElement;
  readonly dockEl: HTMLElement;
}

export interface BrotUiHandle {
  render(snapshot: BrotComputerSnapshot): void;
  dispose(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const SEP = " · ";
const METER_BARS = 12;
const METER_HEIGHT = 10;
const METER_PITCH = 4;
const METER_X0 = 2;
/** The rate digits refresh twice a second so they stay legible; everything else is per frame. */
const HZ_REFRESH_MS = 500;

const FAMILY_NAMES: Readonly<Record<FractalFamilyId, string>> = {
  mandelbrot: "Mandelbrot",
  nebulabrot: "Nebulabrot",
  buddhabrot: "Buddhabrot",
  burning_ship: "Burning Ship",
  julia: "Live Julia",
  tricorn: "Tricorn",
  multibrot: "Multibrot",
  newton: "Newton",
};

const PALETTE_NAMES: Readonly<Record<PaletteId, string>> = {
  obsidian_silver: "obsidian silver-ink",
  aquarius_amber: "aquarius amber-cobalt",
  spectral_blackbody: "spectral blackbody",
  distance_relief: "distance relief",
};

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

export function formatStep(step: number): string {
  const n = Math.trunc(Number.isFinite(step) ? step : 0);
  return `t${n < 0 ? "-" : "+"}${String(Math.abs(n)).padStart(6, "0")}`;
}

/** Depth tier drawn by the landmark glyph: below 1e2, below 1e13 (float64 reach), below 1e30, beyond. */
export function depthTier(log10Zoom: number): 0 | 1 | 2 | 3 {
  if (!(log10Zoom >= 2)) return 0;
  if (log10Zoom < 13) return 1;
  if (log10Zoom < 30) return 2;
  return 3;
}

function labelFor(spec: DockButtonSpec, s: BrotComputerSnapshot | null): string {
  switch (spec.action) {
    case "family":
      return s ? `${spec.label}: ${FAMILY_NAMES[s.family] ?? s.family} (F)` : `${spec.label} (F)`;
    case "landmark":
      return s && s.landmarkLabel ? `${spec.label}: ${s.landmarkLabel} (L)` : `${spec.label} (L)`;
    case "palette":
      return s ? `${spec.label}: ${PALETTE_NAMES[s.palette] ?? s.palette} (P)` : `${spec.label} (P)`;
    case "time":
      return `${spec.label} (R); pause (Space)`;
    default:
      return `${spec.label} (${spec.shortcut})`;
  }
}

export function mountBrotUi(controller: BrotComputerController, mount: BrotUiMount): BrotUiHandle {
  const { readoutEl, meterEl, dockEl } = mount;

  // Dock: one button per action, glyph only.
  const buttons = new Map<DockAction, HTMLButtonElement>();
  const specs = new Map<DockAction, DockButtonSpec>();
  dockEl.replaceChildren();
  for (const spec of DOCK_BUTTONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dock-btn";
    btn.dataset.action = spec.action;
    btn.setAttribute("aria-label", labelFor(spec, null));
    btn.setAttribute("aria-keyshortcuts", spec.shortcut);
    if (spec.kind === "toggle") btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = spec.svg;
    dockEl.appendChild(btn);
    buttons.set(spec.action, btn);
    specs.set(spec.action, spec);
  }

  // Meter: twelve 1 px bars on integer x positions, bottom-anchored.
  meterEl.replaceChildren();
  const bars: SVGRectElement[] = [];
  const barHeights = new Float64Array(METER_BARS).fill(-1);
  for (let k = 0; k < METER_BARS; k++) {
    const bar = document.createElementNS(SVG_NS, "rect");
    bar.setAttribute("x", String(METER_X0 + k * METER_PITCH));
    bar.setAttribute("width", "1");
    bar.setAttribute("y", String(METER_HEIGHT));
    bar.setAttribute("height", "0");
    meterEl.appendChild(bar);
    bars.push(bar);
  }

  let lastReadout = "";
  let hzText = "";
  let hzStamp = Number.NEGATIVE_INFINITY;
  const lastAttr = new Map<string, string>();

  const setAttr = (action: DockAction, name: string, value: string): void => {
    const key = `${action}|${name}`;
    if (lastAttr.get(key) === value) return;
    lastAttr.set(key, value);
    buttons.get(action)?.setAttribute(name, value);
  };

  function render(s: BrotComputerSnapshot): void {
    const now = performance.now();
    if (hzText === "" || now - hzStamp >= HZ_REFRESH_MS) {
      hzText = `${clamp(s.fps, 0, 999.9).toFixed(1)} Hz`;
      hzStamp = now;
    }
    const readout =
      s.zoomLabel + SEP + `${s.workingSlabKb.toFixed(1)} KB` + SEP + hzText + SEP + formatStep(s.simStep);
    if (readout !== lastReadout) {
      readoutEl.textContent = readout;
      lastReadout = readout;
    }

    const norm = s.vesselMeterNorm;
    for (let k = 0; k < METER_BARS; k++) {
      const h = Math.round(METER_HEIGHT * clamp(norm[k] ?? 0, 0, 1) * 100) / 100;
      if (h !== barHeights[k]) {
        barHeights[k] = h;
        bars[k].setAttribute("y", String(METER_HEIGHT - h));
        bars[k].setAttribute("height", String(h));
      }
    }

    setAttr("computer", "aria-pressed", String(s.computerVisible));
    setAttr("time", "aria-pressed", String(s.timeDirection === -1));
    setAttr("time", "data-paused", String(s.paused));
    setAttr("family", "data-family", s.family);
    setAttr("family", "aria-label", labelFor(specs.get("family")!, s));
    setAttr("landmark", "data-depth", String(depthTier(s.log10Zoom)));
    setAttr("landmark", "aria-label", labelFor(specs.get("landmark")!, s));
    setAttr("palette", "data-palette", s.palette);
    setAttr("palette", "aria-label", labelFor(specs.get("palette")!, s));
  }

  function run(action: DockAction): void {
    switch (action) {
      case "computer": {
        const btn = buttons.get("computer");
        controller
          .toggleComputerVisible()
          .then(() => {
            btn?.removeAttribute("data-fault");
            render(controller.getSnapshot());
          })
          .catch(() => btn?.setAttribute("data-fault", "true"));
        break;
      }
      case "family":
        controller.stepFamily();
        break;
      case "landmark":
        controller.stepLandmark();
        break;
      case "palette":
        controller.stepPalette();
        break;
      case "time":
        controller.toggleRewind();
        break;
    }
    render(controller.getSnapshot());
  }

  const onClick = (ev: MouseEvent): void => {
    const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>("button.dock-btn");
    if (!btn || !dockEl.contains(btn)) return;
    const action = btn.dataset.action as DockAction | undefined;
    if (!action) return;
    run(action);
    // A pointer press leaves Space free for the global pause binding.
    if (ev.detail > 0) btn.blur();
  };

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const target = ev.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (ev.key === " " || ev.code === "Space") {
      // A focused dock button keeps its native Space activation.
      if (target instanceof HTMLButtonElement && dockEl.contains(target)) return;
      ev.preventDefault();
      if (ev.repeat) return;
      controller.togglePause();
      render(controller.getSnapshot());
      return;
    }
    const spec = DOCK_BUTTONS.find((b) => b.key === ev.key.toLowerCase());
    if (!spec) return;
    ev.preventDefault();
    if (ev.repeat) return;
    run(spec.action);
  };

  dockEl.addEventListener("click", onClick);
  window.addEventListener("keydown", onKey);
  render(controller.getSnapshot());

  return {
    render,
    dispose(): void {
      dockEl.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKey);
      dockEl.replaceChildren();
      meterEl.replaceChildren();
      buttons.clear();
    },
  };
}
