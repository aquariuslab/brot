// A full-width mobile browser may report a smaller large viewport than
// the panel. Only a panel-spanning window can use the screen extent.
// The world and its ray hit tests share the same CSS rectangle.
export function sizePage(canvas: HTMLCanvasElement): void {
  const stage = canvas.parentElement;
  if (!stage) return;
  const width = document.documentElement.clientWidth;
  const h = Math.abs(screen.width - width) <= 1 ? screen.height :
    Math.abs(screen.height - width) <= 1 ? screen.width : 0;
  const panel = matchMedia("(pointer: coarse)").matches && h > 0 &&
    innerHeight <= h + 1 && innerHeight >= h * .6 && (visualViewport?.scale ?? 1) === 1;
  const height = panel ? h + "px" : "";
  if (stage.style.getPropertyValue("--screen-height") !== height)
    stage.style.setProperty("--screen-height", height);
}
