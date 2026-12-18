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
  const dockEl = document.getElementById("instrument-dock");

  if (!brotCanvas || !computerCanvas || !dockEl) {
    throw new Error("Missing aquarius-brot stage mount elements");
  }

  let ui: BrotUiHandle | null = null;
  const app = new BrotComputerApp({
    brotCanvas,
    computerCanvas,
    hitsDiveHint: (x,y) => ui?.hitsDiveHint(x,y) ?? false,
    onSnapshot(snapshot) {
      ui?.render(snapshot);
    },
  });

  ui = mountBrotUi(app, { dockEl });
  window.__aquariusBrot = app;
  app.start();
}

boot();
