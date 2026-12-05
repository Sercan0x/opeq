import { Sha256 } from "./sha256.js";
import { serializeLegacy } from "./legacy.js";
import { twoMul, affine, liftX, inv, N, G } from "./ecverify.js";
import { sigParts, scriptCodeFor, SIGHASH_ALL } from "./qsb.js";
import { nonceVary } from "./qsbsolve.js";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const limbs = (v) => { const o = new Uint32Array(8); for (let i = 0; i < 8; i++) { o[i] = Number(v & 0xffffffffn); v >>= 32n; } return o; };
const mul = (k, pt) => affine(twoMul(((k % N) + N) % N, pt, 0n, pt));
const add = (a, b) => affine(twoMul(1n, a, 1n, b));

export function nonceTable(sig) {
  const { r, s } = sigParts(sig);
  const rinv = inv(r, N);
  const negK = mul(N - rinv, G);
  const table = new Uint32Array(16384 + 64);
  let base = negK;
  for (let j = 0; j < 64; j++) {
    let pt = base;
    for (let d = 1; d < 16; d++) {
      const at = (j * 16 + d) * 16;
      table.set(limbs(pt[0]), at);
      table.set(limbs(pt[1]), at + 8);
      if (d < 15) pt = add(pt, base);
    }
    base = add(pt, base);
  }
  const cands = [];
  for (const high of [false, true]) for (const odd of [false, true]) {
    const x = high ? r + N : r;
    if (x >= P) continue;
    const R = liftX(x, odd);
    if (!R) continue;
    cands.push(mul(rinv * s, R));
  }
  cands.forEach((A, c) => { table.set(limbs(A[0]), 16384 + c * 16); table.set(limbs(A[1]), 16384 + c * 16 + 8); });
  return { table, count: cands.length };
}

export function pinParams(b, tx, index) {
  if (!b.pinCode) b.pinCode = scriptCodeFor(b.script, [b.nonceSigs[0]]);
  const marker = nonceVary(tx, 0xa5a5a5a5a5a5);
  const ins = marker.ins.map((x, k) => ({ ...x, scriptSig: k === index ? b.pinCode : new Uint8Array(0) }));
  const body = serializeLegacy({ ...marker, ins });
  const pre = new Uint8Array(body.length + 4);
  pre.set(body); pre[body.length] = SIGHASH_ALL;
  const last = marker.outs[marker.outs.length - 1].script;
  let off = -1;
  for (let i = pre.length - 1 - last.length; i >= 0 && off < 0; i--) if (pre.subarray(i, i + last.length).every((x, k) => x === last[k])) off = i + 2;
  if (off < 0) throw new Error("search nonce not found in the transaction");
  const midLen = Math.floor(off / 64) * 64;
  const h = new Sha256().update(pre.subarray(0, midLen));
  const tailLen = Math.ceil((pre.length - midLen + 9) / 64) * 64;
  if (tailLen > 128) throw new Error("search nonce is too far from the end of the transaction");
  const tail = new Uint8Array(tailLen);
  tail.set(pre.subarray(midLen));
  tail[pre.length - midLen] = 0x80;
  const bits = pre.length * 8;
  tail[tailLen - 4] = bits >>> 24; tail[tailLen - 3] = bits >>> 16; tail[tailLen - 2] = bits >>> 8; tail[tailLen - 1] = bits;
  tail[tailLen - 8] = Math.floor(bits / 2 ** 32) >>> 24; tail[tailLen - 7] = Math.floor(bits / 2 ** 32) >>> 16; tail[tailLen - 6] = Math.floor(bits / 2 ** 32) >>> 8; tail[tailLen - 5] = Math.floor(bits / 2 ** 32);
  const prm = new Uint32Array(48);
  for (let i = 0; i < 8; i++) prm[i] = h.H[i] >>> 0;
  for (let i = 0; i < tailLen / 4; i++) prm[8 + i] = ((tail[4 * i] << 24) | (tail[4 * i + 1] << 16) | (tail[4 * i + 2] << 8) | tail[4 * i + 3]) >>> 0;
  prm[40] = tailLen / 64;
  prm[41] = off - midLen;
  return prm;
}

export class GpuSearch {
  static async create(wgsl) {
    if (typeof navigator === "undefined" || !navigator.gpu) throw new Error("this browser has no WebGPU");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("no WebGPU adapter");
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize } });
    const module = device.createShaderModule({ code: wgsl });
    const info = await module.getCompilationInfo();
    const errs = info.messages.filter((m) => m.type === "error");
    if (errs.length) throw new Error(errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("\n"));
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "pin" } });
    const g = new GpuSearch();
    Object.assign(g, { adapter, device, pipeline });
    return g;
  }

  async run(prm, table, { nhi = 0, start = 0, count, candidates, easy = false, debug = false }) {
    const d = this.device;
    const p = prm.slice();
    p[42] = nhi >>> 0; p[43] = start >>> 0; p[44] = count; p[45] = candidates; p[46] = easy ? 1 : 0; p[47] = debug ? 1 : 0;
    const mk = (data, usage) => { const buf = d.createBuffer({ size: Math.max(16, data.byteLength), usage, mappedAtCreation: true }); new Uint32Array(buf.getMappedRange()).set(data); buf.unmap(); return buf; };
    const prmBuf = mk(p, GPUBufferUsage.STORAGE);
    const tblBuf = this.tbl && this.tblSrc === table ? this.tbl : (this.tbl = mk(table, GPUBufferUsage.STORAGE), this.tblSrc = table, this.tbl);
    const outSize = 4 * (1 + 2 * 4096);
    const outBuf = mk(new Uint32Array(outSize / 4), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const dbgBuf = mk(new Uint32Array(64 * 4 * 5), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const bind = d.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [prmBuf, tblBuf, outBuf, dbgBuf].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const enc = d.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    const readOut = d.createBuffer({ size: outSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const readDbg = d.createBuffer({ size: 64 * 4 * 5 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(outBuf, 0, readOut, 0, outSize);
    enc.copyBufferToBuffer(dbgBuf, 0, readDbg, 0, 64 * 4 * 5 * 4);
    d.queue.submit([enc.finish()]);
    await readOut.mapAsync(GPUMapMode.READ);
    const o = new Uint32Array(readOut.getMappedRange()).slice();
    readOut.unmap();
    await readDbg.mapAsync(GPUMapMode.READ);
    const dbg = new Uint32Array(readDbg.getMappedRange()).slice();
    readDbg.unmap();
    [prmBuf, outBuf, dbgBuf, readOut, readDbg].forEach((x) => x.destroy());
    const n = Math.min(o[0], 4096);
    const hits = [];
    for (let i = 0; i < n; i++) hits.push({ nonce: o[1 + 2 * i] + nhi * 2 ** 32, candidate: o[2 + 2 * i] });
    return { found: o[0], hits, dbg };
  }
}

export function binom(n, k) { let r = 1n; for (let i = 0; i < k; i++) r = (r * BigInt(n - i)) / BigInt(i + 1); return r; }

export function unrank(rank, n, k) {
  const out = [];
  let r = BigInt(rank);
  let top = n;
  for (let i = k; i >= 1; i--) {
    let c = i - 1;
    while (c + 1 < top && binom(c + 1, i) <= r) c++;
    out.push(c);
    r -= binom(c, i);
    top = c;
  }
  return out;
}

export function roundJob(b, tx, index, r) {
  const n = b.params.n, k = b.params.rounds[r].signed + b.params.rounds[r].bonus;
  const enc = (x) => Uint8Array.of(x.length, ...x);
  const find = (needle) => { for (let i = 0; i + needle.length <= b.script.length; i++) { let ok = true; for (let j = 0; j < needle.length; j++) if (b.script[i + j] !== needle[j]) { ok = false; break; } if (ok) return i; } return -1; };
  const chunks = [];
  for (let pos = 0; pos < n; pos++) chunks.push(enc(b.dummies[r * n + (n - 1 - pos)]));
  const blockStart = find(chunks[0]);
  const blockEnd = blockStart + 10 * n;
  for (let pos = 0; pos < n; pos++) if (find(chunks[pos]) !== blockStart + 10 * pos) throw new Error("dummy block is not contiguous");
  const noncePush = enc(b.nonceSigs[1 + r]);
  const nonceAt = find(noncePush);
  if (nonceAt !== blockEnd + 1) throw new Error("nonce signature is not right after the dummy block");
  const codeLen = b.script.length - 10 - 10 * k;
  const ins = tx.ins.map((x, i) => ({ ...x, scriptSig: i === index ? new Uint8Array(codeLen) : new Uint8Array(0) }));
  const body = serializeLegacy({ ...tx, ins });
  const pre = new Uint8Array(body.length + 4); pre.set(body); pre[body.length] = SIGHASH_ALL;
  if (index !== 0) throw new Error("the vault input must be input 0");
  const vlen = codeLen < 0xfd ? 1 : codeLen <= 0xffff ? 3 : 5;
  const codeAt = 4 + 1 + 36 + vlen;
  const prefix = new Uint8Array(codeAt + blockStart);
  prefix.set(pre.subarray(0, codeAt));
  prefix.set(b.script.subarray(0, blockStart), codeAt);
  const rest = new Uint8Array((b.script.length - blockEnd - 10) + (pre.length - codeAt - codeLen));
  rest.set(b.script.subarray(blockEnd, nonceAt), 0);
  rest.set(b.script.subarray(nonceAt + 10), nonceAt - blockEnd);
  rest.set(pre.subarray(codeAt + codeLen), b.script.length - blockEnd - 10);
  const midLen = Math.floor(prefix.length / 64) * 64;
  const h = new Sha256().update(prefix.subarray(0, midLen));
  return { n, k, midstate: Uint32Array.from(h.H, (x) => x >>> 0), head: prefix.subarray(midLen), chunks, rest, total: pre.length, space: binom(n, k) };
}

export function roundPreimage(job, picks) {
  const skip = new Set(picks.map((j) => job.n - 1 - j));
  const parts = [job.head];
  job.chunks.forEach((c, pos) => { if (!skip.has(pos)) parts.push(c); });
  parts.push(job.rest);
  const len = parts.reduce((a, x) => a + x.length, 0);
  const o = new Uint8Array(len); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; }
  return o;
}
