import { BrotComputerApp, type BrotComputerController } from "./engine/BrotComputerApp";
import { mountBrotUi, type BrotUiHandle } from "./ui";

declare global {
  interface Window {
    __aquariusBrot?: BrotComputerController;
  }
}

function boot(): void {
  const brotCanvas = document.getElementById("brot-viewport") as HTMLCanvasElement | null;
  const computerCanvas = document.getElementById("computer-viewport") as HTMLCanvasElement | null;
  const readoutEl = document.getElementById("tabular-readout");
  const meterEl = document.getElementById("vessel-micrometer") as SVGSVGElement | null;
  const dockEl = document.getElementById("instrument-dock");

  if (!brotCanvas || !computerCanvas || !readoutEl || !meterEl || !dockEl) {
    throw new Error("Missing aquarius-brot stage mount elements");
  }

  let ui: BrotUiHandle | null = null;
  const app = new BrotComputerApp({
    brotCanvas,
    computerCanvas,
    onSnapshot(snapshot) {
      ui?.render(snapshot);
    },
  });

  ui = mountBrotUi(app, { readoutEl, meterEl, dockEl });
  window.__aquariusBrot = app;
  app.start();
}

boot();
