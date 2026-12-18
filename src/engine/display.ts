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
  // Safari places document y=0 below its status bar. Lay the entire native
  // plane behind it. Standalone, split and desktop views have no such offset.
  if (!stage.isConnected) return;
  let top=0;
  if(panel && h>width && h>innerHeight && CSS.supports("-webkit-touch-callout","none") &&
     !matchMedia("(display-mode: standalone)").matches){
    const large=Number.parseFloat(getComputedStyle(stage).minHeight);
    if(large>0)top=Math.max(0,Math.min(64,h-large-58));
  }
  if(Math.abs(scrollY-top)>.5)window.scrollTo(0,top);
}
