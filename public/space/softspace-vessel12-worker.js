// public/space/softspace-vessel12-worker.js
// Pure-CPU freestanding softspace_vessel12.wasm optical worker (zero GPU, zero imports, 1 band/lane).
let ex = null;
let laneId = 0;

self.onmessage = async (ev) => {
  const m = ev.data;
  if (!m) return;
  if (m.type === "init") {
    laneId = m.workerId | 0;
    try {
      const mod = m.module instanceof WebAssembly.Module
        ? m.module
        : await WebAssembly.compile(m.wasmBytes);
      const inst = await WebAssembly.instantiate(mod, {});
      ex = inst.exports;
      ex.ss_v12_init();
      self.postMessage({ type: "ready", workerId: laneId });
    } catch (err) {
      self.postMessage({ type: "error", workerId: laneId, error: String(err) });
    }
    return;
  }
  if (m.type === "render" && ex) {
    ex.ss_v12_set_sim_units(m.simUnits, m.timeSec);
    if (m.pulse > 0.001) ex.ss_v12_pulse(m.activeMask || 4095, m.pulse);
    const w = m.width | 0;
    const h = m.height | 0;
    const y0 = m.y0 | 0;
    const y1 = m.y1 | 0;
    const lit = ex.ss_v12_render_band(w, h, y0, y1, m.yaw, m.pitch, m.dist, m.focusRing | 0) >>> 0;
    const bytes = w * (y1 - y0) * 4;
    const ptr = ex.ss_v12_rgba_ptr();
    const src = new Uint8Array(ex.memory.buffer, ptr, bytes);
    if (m.sharedRgba && y1 * w * 4 <= m.sharedRgba.byteLength) {
      new Uint8Array(m.sharedRgba, y0 * w * 4, bytes).set(src);
      self.postMessage({ type: "band", frameId: m.frameId, workerId: laneId, y0, y1, lit, shared: true });
    } else {
      const out = new ArrayBuffer(bytes);
      new Uint8Array(out).set(src);
      self.postMessage({ type: "band", frameId: m.frameId, workerId: laneId, y0, y1, lit, buffer: out }, [out]);
    }
  }
};
