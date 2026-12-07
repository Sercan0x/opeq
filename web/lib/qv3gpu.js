import { Sha256 } from "./sha256.js";
import { removeCodeSeparators } from "./legacy.js";
import { N, bytes32 } from "./ecverify.js";
import * as Q3 from "./qv3.js";
import WGSL0 from "./qv4wgsl.js";
import WGSL1, { WG3 } from "./qv3wgsl.js";

const SEQ = 1200000000;
const PER = 4, WG = 128;
const CHUNK0 = 65535 * WG * PER;
const CHUNK1 = 1 << 20;
const words = (b) => { const o = new Uint32Array(Math.ceil(b.length / 4)); for (let i = 0; i < b.length; i++) o[i >> 2] |= b[i] << (24 - 8 * (i & 3)); return o; };
const pow2 = (k) => { const o = new Uint32Array(8); o[7 - Math.floor(k / 32)] = (1 << (k % 32)) >>> 0; return o; };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const MAXC = 0xffffffff;

const BINOM = (() => {
  const t = new Uint32Array(257 * 6);
  for (let n = 0; n <= 256; n++) for (let k = 0; k <= 5; k++) {
    let v = 1;
    for (let i = 0; i < k; i++) v = (v * (n - i)) / (i + 1);
    t[n * 6 + k] = k > n ? 0 : Math.min(MAXC, Math.round(v));
  }
  return t;
})();

export function unrank(r, pool, t) {
  const out = [];
  let rem = r, hiN = pool.length;
  for (let q = 0; q < t; q++) {
    const k = t - q;
    let lo = k - 1, hi = hiN - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (BINOM[m * 6 + k] <= rem) lo = m; else hi = m - 1; }
    rem -= BINOM[lo * 6 + k];
    hiN = lo;
    out.push(pool[pool.length - 1 - lo]);
  }
  return out.sort((a, b) => a - b);
}

function candidates(list, D) {
  const cand = [];
  for (const s of list) cand.push(s, N - s);
  cand.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const cw = new Uint32Array(8 * cand.length);
  cand.forEach((c, i) => cw.set(words(bytes32(c)), 8 * i));
  const bmp = new Uint32Array(32768);
  const hiBit = 8 * (D - 28) - 1;
  const span = (hiBit >= 224 ? 2 ** (hiBit - 224) : 0) + 16;
  for (let i = 0; i < cand.length; i++) {
    const top = cw[8 * i];
    if (span >= 2 ** 31) { bmp.fill(0xffffffff); break; }
    for (let x = top - span; x <= top + span; x += 4096) { const y = (x >>> 0) >>> 12; bmp[y >>> 5] |= (1 << (y & 31)) >>> 0; }
    const y = ((top + span) >>> 0) >>> 12; bmp[y >>> 5] |= (1 << (y & 31)) >>> 0;
  }
  return { cw, bmp, n: cand.length, lo: pow2(8 * (D - 28) - 9), hi: pow2(8 * (D - 28) - 1) };
}

export class V3Gpu {
  static async create() {
    if (typeof navigator === "undefined" || !navigator.gpu) throw new Error("this browser has no WebGPU");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("no WebGPU adapter");
    const device = await adapter.requestDevice();
    const make = async (code) => {
      const module = device.createShaderModule({ code });
      const info = await module.getCompilationInfo();
      const errs = info.messages.filter((m) => m.type === "error");
      if (errs.length) throw new Error(errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("\n"));
      return device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "search" } });
    };
    const g = new V3Gpu();
    Object.assign(g, { adapter, device, p0: await make(WGSL0), p1: await make(WGSL1) });
    return g;
  }

  buf(data, usage) {
    const b = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage, mappedAtCreation: true });
    new Uint32Array(b.getMappedRange()).set(data);
    b.unmap();
    return b;
  }

  async dispatch(pipeline, prm, cand, bmp, groups) {
    const d = this.device;
    d.pushErrorScope("validation");
    const prmBuf = this.buf(prm, GPUBufferUsage.STORAGE);
    const outBuf = this.buf(new Uint32Array(4096), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const dbgBuf = this.buf(new Uint32Array(256), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const bind = d.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [prmBuf, cand, outBuf, dbgBuf, bmp].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const enc = d.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(groups);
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
    return { found: o[0], hits: Array.from(o.subarray(1, 1 + Math.min(o[0], 4095))).sort((x, y) => x - y), dbg };
  }

  load(b, tpl) {
    this.b = b; this.tpl = tpl; this.cx = Q3.contexts(b);
    const c0 = candidates(b.sec.lists[0], b.params.D[0]);
    this.c0 = { cand: this.buf(c0.cw, GPUBufferUsage.STORAGE), bmp: this.buf(c0.bmp, GPUBufferUsage.STORAGE) };
    this.prm0 = new Uint32Array(112);
    this.prm0.set(c0.lo, 88); this.prm0.set(c0.hi, 96); this.prm0[86] = c0.n;
    this.codes = [removeCodeSeparators(this.cx.full), removeCodeSeparators(this.cx.V)];
  }

  setSeq(seq) {
    const tx = Q3.withNonce(this.tpl, seq * SEQ);
    for (let k = 0; k < 2; k++) {
      const sp = Q3.splitPreimage(tx, this.codes[k]);
      const full = cat(sp.prefix, sp.tail);
      const pre = full.subarray(0, full.length - 8);
      const cut = Math.floor(pre.length / 64) * 64;
      const h = new Sha256().update(pre.subarray(0, cut));
      for (let i = 0; i < 8; i++) this.prm0[8 * k + i] = h.H[i] >>> 0;
      const r = pre.length - cut;
      if (r + 17 > 128) throw new Error("withdrawal template too long for the GPU search");
      const tail = new Uint8Array(128);
      tail.set(pre.subarray(cut));
      tail[r + 4] = 1; tail[r + 8] = 0x80;
      const blocks = r + 17 <= 64 ? 1 : 2;
      const bits = (pre.length + 8) * 8;
      for (let i = 0; i < 4; i++) tail[64 * blocks - 1 - i] = (bits >>> (8 * i)) & 255;
      this.prm0.set(words(tail), 16 + 32 * k);
      this.prm0[80 + k] = blocks; this.prm0[82 + k] = r;
    }
  }

  run0(base, count, mode = 0) {
    const p = this.prm0.slice();
    p[84] = base >>> 0; p[85] = count; p[104] = mode;
    return this.dispatch(this.p0, p, this.c0.cand, this.c0.bmp, Math.ceil(count / (WG * PER)));
  }

  component(tx, i, used) {
    const b = this.b, cx = this.cx;
    const t = b.params.t[i - 1], K = b.params.K;
    const V = removeCodeSeparators(cx.V);
    const first = cat(Uint8Array.of(b.aux[0].J.length), b.aux[0].J);
    let at = -1;
    for (let p = 0; p + first.length <= V.length && at < 0; p++) { let m = true; for (let q = 0; q < first.length; q++) if (V[p + q] !== first[q]) { m = false; break; } if (m) at = p; }
    if (at < 0) throw new Error("aux table not found");
    for (let e = 0; e < K; e++) if (V[at + 31 * e] !== 9) throw new Error("aux table layout differs");
    const shortLen = V.length - 10 * t;
    const sp = Q3.splitPreimage(tx, new Uint8Array(shortLen));
    const H = sp.prefix.subarray(0, sp.prefix.length - shortLen);
    const S = cat(H, V, sp.tail);
    const AT = H.length + at;
    const nblk = Math.floor((AT + 31 * K) / 64) + 1;
    const mids = new Uint32Array(8 * nblk);
    const h = new Sha256();
    for (let k = 0; k < nblk; k++) { for (let q = 0; q < 8; q++) mids[8 * k + q] = h.H[q] >>> 0; h.update(S.subarray(64 * k, 64 * k + 64)); }
    const pool = Array.from({ length: K }, (_, e) => e).filter((e) => !used.has(e));
    const sw = words(cat(S, new Uint8Array(8)));
    const head = 40;
    const TS = head, MS = TS + sw.length, POOL = MS + mids.length, BIN = POOL + pool.length;
    const prm = new Uint32Array(BIN + BINOM.length);
    prm.set(sw, TS); prm.set(mids, MS); prm.set(pool, POOL); prm.set(BINOM, BIN);
    prm[0] = S.length; prm[1] = TS; prm[2] = MS; prm[3] = AT; prm[4] = t; prm[5] = POOL; prm[6] = pool.length; prm[7] = BIN;
    const c = candidates(b.sec.lists[i], b.params.D[i]);
    prm[10] = c.n;
    prm.set(words(bytes32(Q3.digest0(b, tx, i, cx))), 16);
    prm.set(c.lo, 24); prm.set(c.hi, 32);
    return { prm, cand: this.buf(c.cw, GPUBufferUsage.STORAGE), bmp: this.buf(c.bmp, GPUBufferUsage.STORAGE), pool, t, total: BINOM[pool.length * 6 + t] };
  }

  run1(job, base, count, mode = 0) {
    const p = job.prm.slice();
    p[8] = base >>> 0; p[9] = count; p[11] = mode;
    return this.dispatch(this.p1, p, job.cand, job.bmp, Math.ceil(count / WG3));
  }

  async searchComponent(tx, i, used, shouldStop) {
    const job = this.component(tx, i, used);
    const z0 = Q3.digest0(this.b, tx, i, this.cx);
    try {
      const bases = [];
      for (let base = 0; base < job.total; base += CHUNK1) bases.push(base);
      let next = bases.length ? this.run1(job, bases[0], Math.min(CHUNK1, job.total - bases[0])) : null;
      for (let j = 0; j < bases.length; j++) {
        const cur = next;
        if (shouldStop && shouldStop()) { await cur.catch(() => null); return { stopped: true }; }
        next = j + 1 < bases.length ? this.run1(job, bases[j + 1], Math.min(CHUNK1, job.total - bases[j + 1])) : null;
        const r = await cur;
        for (const rank of r.hits) {
          const X = unrank(rank, job.pool, job.t);
          const z1 = Q3.digest1(this.b, tx, X, this.cx);
          const h = Q3.hit(this.b.sec.lists[i], z0, z1, this.b.params.D[i]);
          if (h) { if (next) await next.catch(() => null); return { X, tried: bases[j] + CHUNK1 }; }
        }
      }
      return { none: true };
    } finally { job.cand.destroy(); job.bmp.destroy(); }
  }

  async solve({ startNonce = 0, onProgress, shouldStop } = {}) {
    const t0 = performance.now();
    let tried = 0;
    const first = Math.floor(startNonce / SEQ);
    for (let seq = first; ; seq++) {
      this.setSeq(seq);
      for (let base = seq === first ? startNonce % SEQ : 0; base < SEQ; base += CHUNK0) {
        if (shouldStop && shouldStop()) return null;
        const count = Math.min(CHUNK0, SEQ - base);
        const r = await this.run0(base, count);
        tried += count;
        if (onProgress) onProgress({ stage: 0, tried, rate: tried / ((performance.now() - t0) / 1000), nonce: seq * SEQ + base });
        for (const off of r.hits) {
          const nonce = seq * SEQ + off;
          const tx = Q3.withNonce(this.tpl, nonce);
          const { z1, z0 } = Q3.digests0(this.b, tx, this.cx);
          if (!Q3.hit(this.b.sec.lists[0], z0, z1, this.b.params.D[0])) continue;
          const used = new Set(), picks = [];
          let ok = true;
          for (let i = 1; i <= 3; i++) {
            if (onProgress) onProgress({ stage: i, tried, rate: tried / ((performance.now() - t0) / 1000), nonce });
            const c = await this.searchComponent(tx, i, used, shouldStop);
            if (c.stopped) return null;
            if (!c.X) { ok = false; break; }
            c.X.forEach((e) => used.add(e));
            picks.push(c.X);
          }
          if (ok) return Q3.fromPicks(this.b, this.tpl, nonce, picks);
        }
      }
    }
  }
}
