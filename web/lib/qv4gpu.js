import { Sha256 } from "./sha256.js";
import { segwitPreimage } from "./legacy.js";
import { N, bytes32 } from "./ecverify.js";
import * as Q4 from "./qv4.js";
import WGSL from "./qv4wgsl.js";

const SEQ = 536870912;
const CHUNK = 65535 * 64;
const words = (b) => { const o = new Uint32Array(b.length / 4); for (let i = 0; i < o.length; i++) o[i] = ((b[4 * i] << 24) | (b[4 * i + 1] << 16) | (b[4 * i + 2] << 8) | b[4 * i + 3]) >>> 0; return o; };
const pow2 = (k) => { const o = new Uint32Array(8); o[7 - Math.floor(k / 32)] = (1 << (k % 32)) >>> 0; return o; };

export class V4Gpu {
  static async create(wgsl = WGSL) {
    if (typeof navigator === "undefined" || !navigator.gpu) throw new Error("this browser has no WebGPU");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("no WebGPU adapter");
    const device = await adapter.requestDevice();
    const module = device.createShaderModule({ code: wgsl });
    const info = await module.getCompilationInfo();
    const errs = info.messages.filter((m) => m.type === "error");
    if (errs.length) throw new Error(errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("\n"));
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "search" } });
    const g = new V4Gpu();
    Object.assign(g, { adapter, device, pipeline });
    return g;
  }

  load(b, tpl, amount) {
    const cand = [];
    for (const s of b.scalars) { cand.push(s, N - s); }
    cand.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    const cw = new Uint32Array(8 * cand.length);
    cand.forEach((c, i) => cw.set(words(bytes32(c)), 8 * i));
    const mk = (data, usage) => { const buf = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage, mappedAtCreation: true }); new Uint32Array(buf.getMappedRange()).set(data); buf.unmap(); return buf; };
    this.candBuf = mk(cw, GPUBufferUsage.STORAGE);
    this.b = b; this.tpl = tpl; this.amount = amount; this.ncand = cand.length;
    this.cx = Q4.contexts(b);
    this.prm = new Uint32Array(112);
    const D0 = b.params.D[0] - 28;
    this.prm.set(pow2(8 * D0 - 9), 88); this.prm.set(pow2(8 * D0 - 1), 96);
    this.prm[86] = this.ncand;
    this.mk = mk;
  }

  setSeq(seq) {
    const tx = Q4.withNonce(this.tpl, seq * SEQ);
    for (let k = 0; k < 2; k++) {
      const full = segwitPreimage(tx, 0, this.cx[k], this.amount, 1);
      const pre = full.subarray(0, full.length - 8);
      const cut = Math.floor(pre.length / 64) * 64;
      const h = new Sha256().update(pre.subarray(0, cut));
      for (let i = 0; i < 8; i++) this.prm[8 * k + i] = h.H[i] >>> 0;
      const tail = new Uint8Array(128);
      const r = pre.length - cut;
      tail.set(pre.subarray(cut));
      tail[r + 4] = 1; tail[r + 8] = 0x80;
      const blocks = r + 17 <= 64 ? 1 : 2;
      const bits = (pre.length + 8) * 8;
      for (let i = 0; i < 4; i++) tail[64 * blocks - 1 - i] = (bits >>> (8 * i)) & 255;
      this.prm.set(words(tail), 16 + 32 * k);
      this.prm[80 + k] = blocks; this.prm[82 + k] = r;
    }
    this.seq = seq;
  }

  async run(base, count, mode = 0) {
    const d = this.device;
    if (count > 65535 * 64) throw new Error("too many tries for one dispatch");
    const p = this.prm.slice();
    p[84] = base >>> 0; p[85] = count; p[104] = mode;
    d.pushErrorScope("validation");
    const prmBuf = this.mk(p, GPUBufferUsage.STORAGE);
    const outBuf = this.mk(new Uint32Array(4096), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const dbgBuf = this.mk(new Uint32Array(256), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const bind = d.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [prmBuf, this.candBuf, outBuf, dbgBuf].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const enc = d.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    const rOut = d.createBuffer({ size: 4096 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const rDbg = d.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(outBuf, 0, rOut, 0, 4096 * 4);
    enc.copyBufferToBuffer(dbgBuf, 0, rDbg, 0, 256 * 4);
    d.queue.submit([enc.finish()]);
    const bad = await d.popErrorScope();
    if (bad) throw new Error(`the graphics card refused the work: ${bad.message}`);
    await rOut.mapAsync(GPUMapMode.READ); const o = new Uint32Array(rOut.getMappedRange()).slice(); rOut.unmap();
    await rDbg.mapAsync(GPUMapMode.READ); const dbg = new Uint32Array(rDbg.getMappedRange()).slice(); rDbg.unmap();
    [prmBuf, outBuf, dbgBuf, rOut, rDbg].forEach((x) => x.destroy());
    const n = Math.min(o[0], 4095);
    return { found: o[0], hits: Array.from(o.subarray(1, 1 + n)).sort((x, y) => x - y), dbg };
  }

  async solve({ startNonce = 0, onProgress, shouldStop, chunk = CHUNK } = {}) {
    let tried = 0;
    const t0 = performance.now();
    for (let seq = Math.floor(startNonce / SEQ); ; seq++) {
      this.setSeq(seq);
      for (let base = seq === Math.floor(startNonce / SEQ) ? startNonce % SEQ : 0; base < SEQ; base += chunk) {
        if (shouldStop && shouldStop()) return null;
        const count = Math.min(chunk, SEQ - base);
        const r = await this.run(base, count);
        tried += count;
        for (const off of r.hits) {
          const sol = Q4.fromNonce(this.b, this.tpl, this.amount, seq * SEQ + off);
          if (sol) return sol;
        }
        if (onProgress) onProgress({ tried, rate: tried / ((performance.now() - t0) / 1000), seq, base });
      }
    }
  }
}
