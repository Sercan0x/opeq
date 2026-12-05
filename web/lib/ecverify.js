export const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
export const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];

const md = (a, m) => { const r = a % m; return r < 0n ? r + m : r; };
const mp = (a) => md(a, P);
export function inv(a, m) {
  let [r0, r1, t0, t1] = [md(a, m), m, 1n, 0n];
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; }
  if (r0 !== 1n) throw new Error("no inverse");
  return md(t0, m);
}
function pw(b, e, m) { let r = 1n; b = md(b, m); while (e) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
export const big = (b) => { let x = 0n; for (const v of b) x = (x << 8n) | BigInt(v); return x; };
export const bytes32 = (v) => { const o = new Uint8Array(32); for (let i = 31; i >= 0; i--) { o[i] = Number(v & 255n); v >>= 8n; } return o; };

function jdbl([x, y, z]) {
  if (y === 0n || z === 0n) return [0n, 1n, 0n];
  const a = mp(x * x), b = mp(y * y), c = mp(b * b);
  const d = mp(2n * (mp((x + b) * (x + b)) - a - c));
  const e = mp(3n * a), f = mp(e * e);
  const x3 = mp(f - 2n * d);
  return [x3, mp(e * (d - x3) - 8n * c), mp(2n * y * z)];
}
function jadd(p1, p2) {
  if (p1[2] === 0n) return p2;
  if (p2[2] === 0n) return p1;
  const [x1, y1, z1] = p1, [x2, y2, z2] = p2;
  const z1z1 = mp(z1 * z1), z2z2 = mp(z2 * z2);
  const u1 = mp(x1 * z2z2), u2 = mp(x2 * z1z1);
  const s1 = mp(y1 * z2 * z2z2), s2 = mp(y2 * z1 * z1z1);
  if (u1 === u2) return s1 === s2 ? jdbl(p1) : [0n, 1n, 0n];
  const h = mp(u2 - u1), i = mp(4n * h * h), j = mp(h * i), r = mp(2n * (s2 - s1)), v = mp(u1 * i);
  const x3 = mp(r * r - j - 2n * v);
  return [x3, mp(r * (v - x3) - 2n * s1 * j), mp((mp((z1 + z2) * (z1 + z2)) - z1z1 - z2z2) * h)];
}
export function twoMul(k1, p1, k2, p2) {
  const a = [p1[0], p1[1], 1n], b = [p2[0], p2[1], 1n], ab = jadd(a, b);
  let acc = [0n, 1n, 0n];
  for (let i = 255; i >= 0; i--) {
    acc = jdbl(acc);
    const x = (k1 >> BigInt(i)) & 1n, y = (k2 >> BigInt(i)) & 1n;
    if (x && y) acc = jadd(acc, ab); else if (x) acc = jadd(acc, a); else if (y) acc = jadd(acc, b);
  }
  return acc;
}
export function affine(J) {
  if (J[2] === 0n) return null;
  const zi = inv(J[2], P), zi2 = mp(zi * zi);
  return [mp(J[0] * zi2), mp(J[1] * zi2 * zi)];
}

export function liftX(x, odd) {
  if (x >= P) return null;
  const rhs = mp(x * x * x + 7n);
  let y = pw(rhs, (P + 1n) / 4n, P);
  if (mp(y * y) !== rhs) return null;
  if ((y & 1n) !== (odd ? 1n : 0n)) y = P - y;
  return [x, y];
}

export function parsePubkey(pub) {
  if (pub.length === 33 && (pub[0] === 2 || pub[0] === 3)) return liftX(big(pub.subarray(1)), pub[0] === 3);
  if (pub.length === 65 && (pub[0] === 4 || pub[0] === 6 || pub[0] === 7)) {
    const x = big(pub.subarray(1, 33)), y = big(pub.subarray(33));
    if (x >= P || y >= P || mp(y * y) !== mp(x * x * x + 7n)) return null;
    if (pub[0] !== 4 && (y & 1n) !== BigInt(pub[0] & 1)) return null;
    return [x, y];
  }
  return null;
}

export function parseDerLax(sig) {
  let pos = 0;
  const len = sig.length;
  const fail = null;
  if (pos === len || sig[pos] !== 0x30) return fail;
  pos++;
  if (pos === len) return fail;
  let lenbyte = sig[pos++];
  if (lenbyte & 0x80) { lenbyte -= 0x80; if (lenbyte > len - pos) return fail; pos += lenbyte; }
  if (pos === len || sig[pos] !== 0x02) return fail;
  pos++;
  if (pos === len) return fail;
  lenbyte = sig[pos++];
  let rlen;
  if (lenbyte & 0x80) {
    lenbyte -= 0x80;
    if (lenbyte > len - pos) return fail;
    while (lenbyte > 0 && sig[pos] === 0) { pos++; lenbyte--; }
    if (lenbyte >= 4) return fail;
    rlen = 0;
    while (lenbyte > 0) { rlen = (rlen << 8) + sig[pos]; pos++; lenbyte--; }
  } else rlen = lenbyte;
  if (rlen > len - pos) return fail;
  const rpos = pos;
  pos += rlen;
  if (pos === len || sig[pos] !== 0x02) return fail;
  pos++;
  if (pos === len) return fail;
  lenbyte = sig[pos++];
  let slen;
  if (lenbyte & 0x80) {
    lenbyte -= 0x80;
    if (lenbyte > len - pos) return fail;
    while (lenbyte > 0 && sig[pos] === 0) { pos++; lenbyte--; }
    if (lenbyte >= 4) return fail;
    slen = 0;
    while (lenbyte > 0) { slen = (slen << 8) + sig[pos]; pos++; lenbyte--; }
  } else slen = lenbyte;
  if (slen > len - pos) return fail;
  const spos = pos;
  const scalar = (start, n) => {
    let s = start, k = n;
    while (k > 0 && sig[s] === 0) { s++; k--; }
    if (k > 32) return -1n;
    const v = big(sig.subarray(s, s + k));
    return v;
  };
  let r = scalar(rpos, rlen), s = scalar(spos, slen);
  if (r < 0n || s < 0n || r >= N || s >= N) { r = 0n; s = 0n; }
  return { r, s };
}

export function verifyDigest(z, rs, Q) {
  if (!rs || !Q) return false;
  let { r, s } = rs;
  if (r <= 0n || s <= 0n || r >= N || s >= N) return false;
  if (s > N / 2n) s = N - s;
  const w = inv(s, N);
  const R = affine(twoMul(md(z * w, N), G, md(r * w, N), Q));
  return !!R && md(R[0], N) === r;
}

export function recover(z, r, s, odd, high = false) {
  if (r <= 0n || s <= 0n || r >= N || s >= N) return null;
  const x = high ? r + N : r;
  if (x >= P) return null;
  const R = liftX(x, odd);
  if (!R) return null;
  const ri = inv(r, N);
  return affine(twoMul(md(-z * ri, N), G, md(s * ri, N), R));
}

export function compress(Q) {
  const o = new Uint8Array(33);
  o[0] = Q[1] & 1n ? 3 : 2;
  o.set(bytes32(Q[0]), 1);
  return o;
}
