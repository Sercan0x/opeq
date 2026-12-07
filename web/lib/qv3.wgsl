@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> cand: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;
@group(0) @binding(4) var<storage, read> bmp: array<u32>;

alias U = array<u32, 8>;

const P_NS = 0u;
const P_TS = 1u;
const P_MS = 2u;
const P_AT = 3u;
const P_T = 4u;
const P_POOL = 5u;
const P_NPOOL = 6u;
const P_BINOM = 7u;
const P_BASE = 8u;
const P_COUNT = 9u;
const P_NCAND = 10u;
const P_MODE = 11u;
const P_Z0 = 16u;
const P_LO = 24u;
const P_HI = 32u;
const NONE = 0xFFFFFFFFu;

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }

fn comp(s: U, m: array<u32, 16>) -> U {
  var a = s[0]; var b = s[1]; var c = s[2]; var d = s[3]; var e = s[4]; var f = s[5]; var g = s[6]; var h = s[7];
  var w0 = m[0]; var w1 = m[1]; var w2 = m[2]; var w3 = m[3]; var w4 = m[4]; var w5 = m[5]; var w6 = m[6]; var w7 = m[7]; var w8 = m[8]; var w9 = m[9]; var w10 = m[10]; var w11 = m[11]; var w12 = m[12]; var w13 = m[13]; var w14 = m[14]; var w15 = m[15];
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x428a2f98u + w0; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x71374491u + w1; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xb5c0fbcfu + w2; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xe9b5dba5u + w3; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x3956c25bu + w4; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x59f111f1u + w5; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x923f82a4u + w6; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xab1c5ed5u + w7; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xd807aa98u + w8; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x12835b01u + w9; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x243185beu + w10; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x550c7dc3u + w11; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x72be5d74u + w12; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x80deb1feu + w13; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x9bdc06a7u + w14; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xc19bf174u + w15; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w0 = w0 + (rotr(w1, 7u) ^ rotr(w1, 18u) ^ (w1 >> 3u)) + w9 + (rotr(w14, 17u) ^ rotr(w14, 19u) ^ (w14 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xe49b69c1u + w0; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w1 = w1 + (rotr(w2, 7u) ^ rotr(w2, 18u) ^ (w2 >> 3u)) + w10 + (rotr(w15, 17u) ^ rotr(w15, 19u) ^ (w15 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xefbe4786u + w1; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w2 = w2 + (rotr(w3, 7u) ^ rotr(w3, 18u) ^ (w3 >> 3u)) + w11 + (rotr(w0, 17u) ^ rotr(w0, 19u) ^ (w0 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x0fc19dc6u + w2; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w3 = w3 + (rotr(w4, 7u) ^ rotr(w4, 18u) ^ (w4 >> 3u)) + w12 + (rotr(w1, 17u) ^ rotr(w1, 19u) ^ (w1 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x240ca1ccu + w3; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w4 = w4 + (rotr(w5, 7u) ^ rotr(w5, 18u) ^ (w5 >> 3u)) + w13 + (rotr(w2, 17u) ^ rotr(w2, 19u) ^ (w2 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x2de92c6fu + w4; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w5 = w5 + (rotr(w6, 7u) ^ rotr(w6, 18u) ^ (w6 >> 3u)) + w14 + (rotr(w3, 17u) ^ rotr(w3, 19u) ^ (w3 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x4a7484aau + w5; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w6 = w6 + (rotr(w7, 7u) ^ rotr(w7, 18u) ^ (w7 >> 3u)) + w15 + (rotr(w4, 17u) ^ rotr(w4, 19u) ^ (w4 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x5cb0a9dcu + w6; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w7 = w7 + (rotr(w8, 7u) ^ rotr(w8, 18u) ^ (w8 >> 3u)) + w0 + (rotr(w5, 17u) ^ rotr(w5, 19u) ^ (w5 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x76f988dau + w7; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w8 = w8 + (rotr(w9, 7u) ^ rotr(w9, 18u) ^ (w9 >> 3u)) + w1 + (rotr(w6, 17u) ^ rotr(w6, 19u) ^ (w6 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x983e5152u + w8; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w9 = w9 + (rotr(w10, 7u) ^ rotr(w10, 18u) ^ (w10 >> 3u)) + w2 + (rotr(w7, 17u) ^ rotr(w7, 19u) ^ (w7 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xa831c66du + w9; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w10 = w10 + (rotr(w11, 7u) ^ rotr(w11, 18u) ^ (w11 >> 3u)) + w3 + (rotr(w8, 17u) ^ rotr(w8, 19u) ^ (w8 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xb00327c8u + w10; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w11 = w11 + (rotr(w12, 7u) ^ rotr(w12, 18u) ^ (w12 >> 3u)) + w4 + (rotr(w9, 17u) ^ rotr(w9, 19u) ^ (w9 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xbf597fc7u + w11; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w12 = w12 + (rotr(w13, 7u) ^ rotr(w13, 18u) ^ (w13 >> 3u)) + w5 + (rotr(w10, 17u) ^ rotr(w10, 19u) ^ (w10 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xc6e00bf3u + w12; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w13 = w13 + (rotr(w14, 7u) ^ rotr(w14, 18u) ^ (w14 >> 3u)) + w6 + (rotr(w11, 17u) ^ rotr(w11, 19u) ^ (w11 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xd5a79147u + w13; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w14 = w14 + (rotr(w15, 7u) ^ rotr(w15, 18u) ^ (w15 >> 3u)) + w7 + (rotr(w12, 17u) ^ rotr(w12, 19u) ^ (w12 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x06ca6351u + w14; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w15 = w15 + (rotr(w0, 7u) ^ rotr(w0, 18u) ^ (w0 >> 3u)) + w8 + (rotr(w13, 17u) ^ rotr(w13, 19u) ^ (w13 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x14292967u + w15; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w0 = w0 + (rotr(w1, 7u) ^ rotr(w1, 18u) ^ (w1 >> 3u)) + w9 + (rotr(w14, 17u) ^ rotr(w14, 19u) ^ (w14 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x27b70a85u + w0; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w1 = w1 + (rotr(w2, 7u) ^ rotr(w2, 18u) ^ (w2 >> 3u)) + w10 + (rotr(w15, 17u) ^ rotr(w15, 19u) ^ (w15 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x2e1b2138u + w1; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w2 = w2 + (rotr(w3, 7u) ^ rotr(w3, 18u) ^ (w3 >> 3u)) + w11 + (rotr(w0, 17u) ^ rotr(w0, 19u) ^ (w0 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x4d2c6dfcu + w2; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w3 = w3 + (rotr(w4, 7u) ^ rotr(w4, 18u) ^ (w4 >> 3u)) + w12 + (rotr(w1, 17u) ^ rotr(w1, 19u) ^ (w1 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x53380d13u + w3; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w4 = w4 + (rotr(w5, 7u) ^ rotr(w5, 18u) ^ (w5 >> 3u)) + w13 + (rotr(w2, 17u) ^ rotr(w2, 19u) ^ (w2 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x650a7354u + w4; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w5 = w5 + (rotr(w6, 7u) ^ rotr(w6, 18u) ^ (w6 >> 3u)) + w14 + (rotr(w3, 17u) ^ rotr(w3, 19u) ^ (w3 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x766a0abbu + w5; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w6 = w6 + (rotr(w7, 7u) ^ rotr(w7, 18u) ^ (w7 >> 3u)) + w15 + (rotr(w4, 17u) ^ rotr(w4, 19u) ^ (w4 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x81c2c92eu + w6; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w7 = w7 + (rotr(w8, 7u) ^ rotr(w8, 18u) ^ (w8 >> 3u)) + w0 + (rotr(w5, 17u) ^ rotr(w5, 19u) ^ (w5 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x92722c85u + w7; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w8 = w8 + (rotr(w9, 7u) ^ rotr(w9, 18u) ^ (w9 >> 3u)) + w1 + (rotr(w6, 17u) ^ rotr(w6, 19u) ^ (w6 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xa2bfe8a1u + w8; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w9 = w9 + (rotr(w10, 7u) ^ rotr(w10, 18u) ^ (w10 >> 3u)) + w2 + (rotr(w7, 17u) ^ rotr(w7, 19u) ^ (w7 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xa81a664bu + w9; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w10 = w10 + (rotr(w11, 7u) ^ rotr(w11, 18u) ^ (w11 >> 3u)) + w3 + (rotr(w8, 17u) ^ rotr(w8, 19u) ^ (w8 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xc24b8b70u + w10; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w11 = w11 + (rotr(w12, 7u) ^ rotr(w12, 18u) ^ (w12 >> 3u)) + w4 + (rotr(w9, 17u) ^ rotr(w9, 19u) ^ (w9 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xc76c51a3u + w11; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w12 = w12 + (rotr(w13, 7u) ^ rotr(w13, 18u) ^ (w13 >> 3u)) + w5 + (rotr(w10, 17u) ^ rotr(w10, 19u) ^ (w10 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xd192e819u + w12; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w13 = w13 + (rotr(w14, 7u) ^ rotr(w14, 18u) ^ (w14 >> 3u)) + w6 + (rotr(w11, 17u) ^ rotr(w11, 19u) ^ (w11 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xd6990624u + w13; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w14 = w14 + (rotr(w15, 7u) ^ rotr(w15, 18u) ^ (w15 >> 3u)) + w7 + (rotr(w12, 17u) ^ rotr(w12, 19u) ^ (w12 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xf40e3585u + w14; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w15 = w15 + (rotr(w0, 7u) ^ rotr(w0, 18u) ^ (w0 >> 3u)) + w8 + (rotr(w13, 17u) ^ rotr(w13, 19u) ^ (w13 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x106aa070u + w15; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w0 = w0 + (rotr(w1, 7u) ^ rotr(w1, 18u) ^ (w1 >> 3u)) + w9 + (rotr(w14, 17u) ^ rotr(w14, 19u) ^ (w14 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x19a4c116u + w0; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w1 = w1 + (rotr(w2, 7u) ^ rotr(w2, 18u) ^ (w2 >> 3u)) + w10 + (rotr(w15, 17u) ^ rotr(w15, 19u) ^ (w15 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x1e376c08u + w1; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w2 = w2 + (rotr(w3, 7u) ^ rotr(w3, 18u) ^ (w3 >> 3u)) + w11 + (rotr(w0, 17u) ^ rotr(w0, 19u) ^ (w0 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x2748774cu + w2; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w3 = w3 + (rotr(w4, 7u) ^ rotr(w4, 18u) ^ (w4 >> 3u)) + w12 + (rotr(w1, 17u) ^ rotr(w1, 19u) ^ (w1 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x34b0bcb5u + w3; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w4 = w4 + (rotr(w5, 7u) ^ rotr(w5, 18u) ^ (w5 >> 3u)) + w13 + (rotr(w2, 17u) ^ rotr(w2, 19u) ^ (w2 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x391c0cb3u + w4; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w5 = w5 + (rotr(w6, 7u) ^ rotr(w6, 18u) ^ (w6 >> 3u)) + w14 + (rotr(w3, 17u) ^ rotr(w3, 19u) ^ (w3 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x4ed8aa4au + w5; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w6 = w6 + (rotr(w7, 7u) ^ rotr(w7, 18u) ^ (w7 >> 3u)) + w15 + (rotr(w4, 17u) ^ rotr(w4, 19u) ^ (w4 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x5b9cca4fu + w6; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w7 = w7 + (rotr(w8, 7u) ^ rotr(w8, 18u) ^ (w8 >> 3u)) + w0 + (rotr(w5, 17u) ^ rotr(w5, 19u) ^ (w5 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x682e6ff3u + w7; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w8 = w8 + (rotr(w9, 7u) ^ rotr(w9, 18u) ^ (w9 >> 3u)) + w1 + (rotr(w6, 17u) ^ rotr(w6, 19u) ^ (w6 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x748f82eeu + w8; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w9 = w9 + (rotr(w10, 7u) ^ rotr(w10, 18u) ^ (w10 >> 3u)) + w2 + (rotr(w7, 17u) ^ rotr(w7, 19u) ^ (w7 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x78a5636fu + w9; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w10 = w10 + (rotr(w11, 7u) ^ rotr(w11, 18u) ^ (w11 >> 3u)) + w3 + (rotr(w8, 17u) ^ rotr(w8, 19u) ^ (w8 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x84c87814u + w10; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w11 = w11 + (rotr(w12, 7u) ^ rotr(w12, 18u) ^ (w12 >> 3u)) + w4 + (rotr(w9, 17u) ^ rotr(w9, 19u) ^ (w9 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x8cc70208u + w11; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w12 = w12 + (rotr(w13, 7u) ^ rotr(w13, 18u) ^ (w13 >> 3u)) + w5 + (rotr(w10, 17u) ^ rotr(w10, 19u) ^ (w10 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0x90befffau + w12; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w13 = w13 + (rotr(w14, 7u) ^ rotr(w14, 18u) ^ (w14 >> 3u)) + w6 + (rotr(w11, 17u) ^ rotr(w11, 19u) ^ (w11 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xa4506cebu + w13; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w14 = w14 + (rotr(w15, 7u) ^ rotr(w15, 18u) ^ (w15 >> 3u)) + w7 + (rotr(w12, 17u) ^ rotr(w12, 19u) ^ (w12 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xbef9a3f7u + w14; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  w15 = w15 + (rotr(w0, 7u) ^ rotr(w0, 18u) ^ (w0 >> 3u)) + w8 + (rotr(w13, 17u) ^ rotr(w13, 19u) ^ (w13 >> 10u));
  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + 0xc67178f2u + w15; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  return U(s[0] + a, s[1] + b, s[2] + c, s[3] + d, s[4] + e, s[5] + f, s[6] + g, s[7] + h);
}

fn qv() -> U { return U(0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFEu, 0xBAAEDCE6u, 0xAF48A03Bu, 0xBFD25E8Cu, 0xD0364141u); }
fn halfq() -> U { return U(0x7FFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0x5D576E73u, 0x57A4501Du, 0xDFE92F46u, 0x681B20A0u); }

fn cmpU(a: U, b: U) -> i32 {
  for (var i = 0u; i < 8u; i++) { if (a[i] != b[i]) { if (a[i] < b[i]) { return -1; } return 1; } }
  return 0;
}
fn subU(a: U, b: U) -> U {
  var r: U; var br = 0u;
  for (var k = 0u; k < 8u; k++) {
    let i = 7u - k;
    let d = a[i] - b[i];
    let b1 = select(0u, 1u, a[i] < b[i]);
    let d2 = d - br;
    let b2 = select(0u, 1u, d < br);
    r[i] = d2; br = b1 | b2;
  }
  return r;
}
fn addCarry(a: U, b: U, r: ptr<function, U>) -> u32 {
  var c = 0u;
  for (var k = 0u; k < 8u; k++) {
    let i = 7u - k;
    let s = a[i] + b[i];
    let c1 = select(0u, 1u, s < a[i]);
    let s2 = s + c;
    let c2 = select(0u, 1u, s2 < s);
    (*r)[i] = s2; c = c1 | c2;
  }
  return c;
}
fn modq(a: U) -> U { if (cmpU(a, qv()) >= 0) { return subU(a, qv()); } return a; }
fn subq(a: U, b: U) -> U {
  if (cmpU(a, b) >= 0) { return subU(a, b); }
  var t: U; let c = addCarry(a, qv(), &t);
  return subU(t, b);
}
fn addq(a: U, b: U) -> U {
  var r: U; let c = addCarry(a, b, &r);
  if (c != 0u || cmpU(r, qv()) >= 0) { return subU(r, qv()); }
  return r;
}
fn candAt(i: u32) -> U {
  let b = 8u * i;
  return U(cand[b], cand[b + 1u], cand[b + 2u], cand[b + 3u], cand[b + 4u], cand[b + 5u], cand[b + 6u], cand[b + 7u]);
}
fn loadU(at: u32) -> U { return U(prm[at], prm[at + 1u], prm[at + 2u], prm[at + 3u], prm[at + 4u], prm[at + 5u], prm[at + 6u], prm[at + 7u]); }
fn cdist(d: U, c: U) -> U {
  var u = subq(d, c);
  if (cmpU(u, halfq()) > 0) { u = subU(qv(), u); }
  return u;
}
fn predicate(z0: U, z1: U) -> bool {
  let t = subq(z0, z1);
  let d = addq(t, t);
  let n = prm[P_NCAND];
  let lo = loadU(P_LO); let hi = loadU(P_HI);
  var a = 0u; var b = n;
  loop { if (a >= b) { break; } let m = (a + b) >> 1u; if (cmpU(candAt(m), d) <= 0) { a = m + 1u; } else { b = m; } }
  for (var k = 0u; k < n; k++) {
    let u = cdist(d, candAt((a + 2u * n - 1u - k) % n));
    if (cmpU(u, hi) >= 0) { break; }
    if (cmpU(u, lo) >= 0) { return true; }
  }
  for (var k = 0u; k < n; k++) {
    let u = cdist(d, candAt((a + k) % n));
    if (cmpU(u, hi) >= 0) { break; }
    if (cmpU(u, lo) >= 0) { return true; }
  }
  return false;
}
fn finish(st: U) -> U {
  let o = comp(U(0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u),
    array<u32, 16>(st[0], st[1], st[2], st[3], st[4], st[5], st[6], st[7], 0x80000000u, 0u, 0u, 0u, 0u, 0u, 0u, 256u));
  return modq(o);
}

fn quick(z0: U, z1: U) -> bool {
  let t = z0[0] - z1[0];
  let b = (t + t) >> 12u;
  return (bmp[b >> 5u] & (1u << (b & 31u))) != 0u;
}
fn bswap(x: u32) -> u32 { return (x << 24u) | ((x & 0xff00u) << 8u) | ((x >> 8u) & 0xff00u) | (x >> 24u); }


fn srcByte(s: u32) -> u32 { return (prm[prm[P_TS] + (s >> 2u)] >> (24u - 8u * (s & 3u))) & 255u; }
fn srcWord(s: u32) -> u32 {
  let a = s & 3u;
  let w1 = prm[prm[P_TS] + (s >> 2u)];
  if (a == 0u) { return w1; }
  let w2 = prm[prm[P_TS] + (s >> 2u) + 1u];
  return (w1 << (8u * a)) | (w2 >> (32u - 8u * a));
}
fn shiftAt(o: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  return 10u * (select(0u, 1u, o >= d0) + select(0u, 1u, o >= d1) + select(0u, 1u, o >= d2) + select(0u, 1u, o >= d3) + select(0u, 1u, o >= d4));
}
fn outByte(o: u32, L: u32, padEnd: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  if (o < L) { return srcByte(o + shiftAt(o, d0, d1, d2, d3, d4)); }
  if (o == L) { return 0x80u; }
  let bits = 8u * L;
  if (o + 4u >= padEnd) { return (bits >> (8u * (padEnd - 1u - o))) & 255u; }
  return 0u;
}
fn outWord(o: u32, L: u32, padEnd: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  if (o + 3u < L) {
    let s0 = shiftAt(o, d0, d1, d2, d3, d4);
    if (s0 == shiftAt(o + 3u, d0, d1, d2, d3, d4)) { return srcWord(o + s0); }
  }
  return (outByte(o, L, padEnd, d0, d1, d2, d3, d4) << 24u) | (outByte(o + 1u, L, padEnd, d0, d1, d2, d3, d4) << 16u) | (outByte(o + 2u, L, padEnd, d0, d1, d2, d3, d4) << 8u) | outByte(o + 3u, L, padEnd, d0, d1, d2, d3, d4);
}
fn binom(n: u32, k: u32) -> u32 { return prm[prm[P_BINOM] + n * 6u + k]; }

fn subsetDigest(r: u32) -> U {
  let t = prm[P_T];
  let np = prm[P_NPOOL];
  var e: array<u32, 5>;
  var rem = r;
  var hiN = np;
  for (var j = 0u; j < 5u; j++) { e[j] = NONE; }
  for (var q = 0u; q < t; q++) {
    let k = t - q;
    var c = k - 1u;
    var lo2 = k - 1u; var hi2 = hiN - 1u;
    loop { if (lo2 >= hi2) { break; } let m = (lo2 + hi2 + 1u) >> 1u; if (binom(m, k) <= rem) { lo2 = m; } else { hi2 = m - 1u; } }
    c = lo2;
    rem = rem - binom(c, k);
    hiN = c;
    e[q] = prm[prm[P_POOL] + (np - 1u - c)];
  }
  for (var a = 1u; a < 5u; a++) { var b = a; loop { if (b == 0u || e[b - 1u] <= e[b]) { break; } let x = e[b]; e[b] = e[b - 1u]; e[b - 1u] = x; b = b - 1u; } }
  let at = prm[P_AT];
  let d0 = select(NONE, at + 31u * e[0], e[0] != NONE);
  let d1 = select(NONE, at + 31u * e[1] - 10u, e[1] != NONE);
  let d2 = select(NONE, at + 31u * e[2] - 20u, e[2] != NONE);
  let d3 = select(NONE, at + 31u * e[3] - 30u, e[3] != NONE);
  let d4 = select(NONE, at + 31u * e[4] - 40u, e[4] != NONE);
  let L = prm[P_NS] - 10u * t;
  let padEnd = ((L + 9u + 63u) / 64u) * 64u;
  var blk = d0 / 64u;
  var st = loadU(prm[P_MS] + 8u * blk);
  loop {
    let o = 64u * blk;
    if (o >= padEnd) { break; }
    var m: array<u32, 16>;
    for (var w = 0u; w < 16u; w++) { m[w] = outWord(o + 4u * w, L, padEnd, d0, d1, d2, d3, d4); }
    st = comp(st, m);
    blk = blk + 1u;
  }
  return finish(st);
}

@compute @workgroup_size(64)
fn search(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= prm[P_COUNT]) { return; }
  let r = prm[P_BASE] + i;
  let z1 = subsetDigest(r);
  let z0 = loadU(P_Z0);
  if (prm[P_MODE] == 1u && i < 16u) { for (var k = 0u; k < 8u; k++) { dbg[i * 8u + k] = z1[k]; } }
  if (quick(z0, z1) && predicate(z0, z1)) {
    let s = atomicAdd(&outb[0], 1u);
    if (s < 4095u) { atomicStore(&outb[1u + s], r); }
  }
}
