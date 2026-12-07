@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> cand: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;
@group(0) @binding(4) var<storage, read> bmp: array<u32>;

alias U = array<u32, 8>;

const P_MID = 0u;
const P_TAIL = 16u;
const P_BLOCKS = 80u;
const P_LOCK = 82u;
const P_BASE = 84u;
const P_COUNT = 85u;
const P_NCAND = 86u;
const P_LO = 88u;
const P_HI = 96u;
const P_MODE = 104u;
const PER = 4u;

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

fn tailBlock00(L: u32) -> array<u32, 16> {
  let gw = prm[P_LOCK + 0u] >> 2u; let sh = 8u * (prm[P_LOCK + 0u] & 3u);
  let hi = L >> sh; let lo = select(0u, L << (32u - sh), sh != 0u);
  return array<u32, 16>(prm[P_TAIL + 0u] | select(0u, hi, gw == 0u) | select(0u, lo, gw + 1u == 0u),
    prm[P_TAIL + 1u] | select(0u, hi, gw == 1u) | select(0u, lo, gw + 1u == 1u),
    prm[P_TAIL + 2u] | select(0u, hi, gw == 2u) | select(0u, lo, gw + 1u == 2u),
    prm[P_TAIL + 3u] | select(0u, hi, gw == 3u) | select(0u, lo, gw + 1u == 3u),
    prm[P_TAIL + 4u] | select(0u, hi, gw == 4u) | select(0u, lo, gw + 1u == 4u),
    prm[P_TAIL + 5u] | select(0u, hi, gw == 5u) | select(0u, lo, gw + 1u == 5u),
    prm[P_TAIL + 6u] | select(0u, hi, gw == 6u) | select(0u, lo, gw + 1u == 6u),
    prm[P_TAIL + 7u] | select(0u, hi, gw == 7u) | select(0u, lo, gw + 1u == 7u),
    prm[P_TAIL + 8u] | select(0u, hi, gw == 8u) | select(0u, lo, gw + 1u == 8u),
    prm[P_TAIL + 9u] | select(0u, hi, gw == 9u) | select(0u, lo, gw + 1u == 9u),
    prm[P_TAIL + 10u] | select(0u, hi, gw == 10u) | select(0u, lo, gw + 1u == 10u),
    prm[P_TAIL + 11u] | select(0u, hi, gw == 11u) | select(0u, lo, gw + 1u == 11u),
    prm[P_TAIL + 12u] | select(0u, hi, gw == 12u) | select(0u, lo, gw + 1u == 12u),
    prm[P_TAIL + 13u] | select(0u, hi, gw == 13u) | select(0u, lo, gw + 1u == 13u),
    prm[P_TAIL + 14u] | select(0u, hi, gw == 14u) | select(0u, lo, gw + 1u == 14u),
    prm[P_TAIL + 15u] | select(0u, hi, gw == 15u) | select(0u, lo, gw + 1u == 15u));
}

fn tailBlock01(L: u32) -> array<u32, 16> {
  let gw = prm[P_LOCK + 0u] >> 2u; let sh = 8u * (prm[P_LOCK + 0u] & 3u);
  let hi = L >> sh; let lo = select(0u, L << (32u - sh), sh != 0u);
  return array<u32, 16>(prm[P_TAIL + 16u] | select(0u, hi, gw == 16u) | select(0u, lo, gw + 1u == 16u),
    prm[P_TAIL + 17u] | select(0u, hi, gw == 17u) | select(0u, lo, gw + 1u == 17u),
    prm[P_TAIL + 18u] | select(0u, hi, gw == 18u) | select(0u, lo, gw + 1u == 18u),
    prm[P_TAIL + 19u] | select(0u, hi, gw == 19u) | select(0u, lo, gw + 1u == 19u),
    prm[P_TAIL + 20u] | select(0u, hi, gw == 20u) | select(0u, lo, gw + 1u == 20u),
    prm[P_TAIL + 21u] | select(0u, hi, gw == 21u) | select(0u, lo, gw + 1u == 21u),
    prm[P_TAIL + 22u] | select(0u, hi, gw == 22u) | select(0u, lo, gw + 1u == 22u),
    prm[P_TAIL + 23u] | select(0u, hi, gw == 23u) | select(0u, lo, gw + 1u == 23u),
    prm[P_TAIL + 24u] | select(0u, hi, gw == 24u) | select(0u, lo, gw + 1u == 24u),
    prm[P_TAIL + 25u] | select(0u, hi, gw == 25u) | select(0u, lo, gw + 1u == 25u),
    prm[P_TAIL + 26u] | select(0u, hi, gw == 26u) | select(0u, lo, gw + 1u == 26u),
    prm[P_TAIL + 27u] | select(0u, hi, gw == 27u) | select(0u, lo, gw + 1u == 27u),
    prm[P_TAIL + 28u] | select(0u, hi, gw == 28u) | select(0u, lo, gw + 1u == 28u),
    prm[P_TAIL + 29u] | select(0u, hi, gw == 29u) | select(0u, lo, gw + 1u == 29u),
    prm[P_TAIL + 30u] | select(0u, hi, gw == 30u) | select(0u, lo, gw + 1u == 30u),
    prm[P_TAIL + 31u] | select(0u, hi, gw == 31u) | select(0u, lo, gw + 1u == 31u));
}

fn tailBlock10(L: u32) -> array<u32, 16> {
  let gw = prm[P_LOCK + 1u] >> 2u; let sh = 8u * (prm[P_LOCK + 1u] & 3u);
  let hi = L >> sh; let lo = select(0u, L << (32u - sh), sh != 0u);
  return array<u32, 16>(prm[P_TAIL + 32u] | select(0u, hi, gw == 0u) | select(0u, lo, gw + 1u == 0u),
    prm[P_TAIL + 33u] | select(0u, hi, gw == 1u) | select(0u, lo, gw + 1u == 1u),
    prm[P_TAIL + 34u] | select(0u, hi, gw == 2u) | select(0u, lo, gw + 1u == 2u),
    prm[P_TAIL + 35u] | select(0u, hi, gw == 3u) | select(0u, lo, gw + 1u == 3u),
    prm[P_TAIL + 36u] | select(0u, hi, gw == 4u) | select(0u, lo, gw + 1u == 4u),
    prm[P_TAIL + 37u] | select(0u, hi, gw == 5u) | select(0u, lo, gw + 1u == 5u),
    prm[P_TAIL + 38u] | select(0u, hi, gw == 6u) | select(0u, lo, gw + 1u == 6u),
    prm[P_TAIL + 39u] | select(0u, hi, gw == 7u) | select(0u, lo, gw + 1u == 7u),
    prm[P_TAIL + 40u] | select(0u, hi, gw == 8u) | select(0u, lo, gw + 1u == 8u),
    prm[P_TAIL + 41u] | select(0u, hi, gw == 9u) | select(0u, lo, gw + 1u == 9u),
    prm[P_TAIL + 42u] | select(0u, hi, gw == 10u) | select(0u, lo, gw + 1u == 10u),
    prm[P_TAIL + 43u] | select(0u, hi, gw == 11u) | select(0u, lo, gw + 1u == 11u),
    prm[P_TAIL + 44u] | select(0u, hi, gw == 12u) | select(0u, lo, gw + 1u == 12u),
    prm[P_TAIL + 45u] | select(0u, hi, gw == 13u) | select(0u, lo, gw + 1u == 13u),
    prm[P_TAIL + 46u] | select(0u, hi, gw == 14u) | select(0u, lo, gw + 1u == 14u),
    prm[P_TAIL + 47u] | select(0u, hi, gw == 15u) | select(0u, lo, gw + 1u == 15u));
}

fn tailBlock11(L: u32) -> array<u32, 16> {
  let gw = prm[P_LOCK + 1u] >> 2u; let sh = 8u * (prm[P_LOCK + 1u] & 3u);
  let hi = L >> sh; let lo = select(0u, L << (32u - sh), sh != 0u);
  return array<u32, 16>(prm[P_TAIL + 48u] | select(0u, hi, gw == 16u) | select(0u, lo, gw + 1u == 16u),
    prm[P_TAIL + 49u] | select(0u, hi, gw == 17u) | select(0u, lo, gw + 1u == 17u),
    prm[P_TAIL + 50u] | select(0u, hi, gw == 18u) | select(0u, lo, gw + 1u == 18u),
    prm[P_TAIL + 51u] | select(0u, hi, gw == 19u) | select(0u, lo, gw + 1u == 19u),
    prm[P_TAIL + 52u] | select(0u, hi, gw == 20u) | select(0u, lo, gw + 1u == 20u),
    prm[P_TAIL + 53u] | select(0u, hi, gw == 21u) | select(0u, lo, gw + 1u == 21u),
    prm[P_TAIL + 54u] | select(0u, hi, gw == 22u) | select(0u, lo, gw + 1u == 22u),
    prm[P_TAIL + 55u] | select(0u, hi, gw == 23u) | select(0u, lo, gw + 1u == 23u),
    prm[P_TAIL + 56u] | select(0u, hi, gw == 24u) | select(0u, lo, gw + 1u == 24u),
    prm[P_TAIL + 57u] | select(0u, hi, gw == 25u) | select(0u, lo, gw + 1u == 25u),
    prm[P_TAIL + 58u] | select(0u, hi, gw == 26u) | select(0u, lo, gw + 1u == 26u),
    prm[P_TAIL + 59u] | select(0u, hi, gw == 27u) | select(0u, lo, gw + 1u == 27u),
    prm[P_TAIL + 60u] | select(0u, hi, gw == 28u) | select(0u, lo, gw + 1u == 28u),
    prm[P_TAIL + 61u] | select(0u, hi, gw == 29u) | select(0u, lo, gw + 1u == 29u),
    prm[P_TAIL + 62u] | select(0u, hi, gw == 30u) | select(0u, lo, gw + 1u == 30u),
    prm[P_TAIL + 63u] | select(0u, hi, gw == 31u) | select(0u, lo, gw + 1u == 31u));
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
fn digest0(L: u32) -> U {
  var st = comp(loadU(P_MID), tailBlock00(L));
  if (prm[P_BLOCKS] == 2u) { st = comp(st, tailBlock01(L)); }
  return finish(st);
}
fn digest1(L: u32) -> U {
  var st = comp(loadU(P_MID + 8u), tailBlock10(L));
  if (prm[P_BLOCKS + 1u] == 2u) { st = comp(st, tailBlock11(L)); }
  return finish(st);
}
fn quick(z0: U, z1: U) -> bool {
  let t = z0[0] - z1[0];
  let b = (t + t) >> 12u;
  return (bmp[b >> 5u] & (1u << (b & 31u))) != 0u;
}
fn bswap(x: u32) -> u32 { return (x << 24u) | ((x & 0xff00u) << 8u) | ((x >> 8u) & 0xff00u) | (x >> 24u); }

@compute @workgroup_size(128)
fn search(@builtin(global_invocation_id) gid: vec3<u32>) {
  for (var t = 0u; t < PER; t++) {
    let i = gid.x * PER + t;
    if (i >= prm[P_COUNT]) { return; }
    let L = bswap(500000000u + prm[P_BASE] + i);
    let z1 = digest0(L);
    let z0 = digest1(L);
    if (prm[P_MODE] == 1u && i < 16u) { for (var k = 0u; k < 8u; k++) { dbg[i * 16u + k] = z1[k]; dbg[i * 16u + 8u + k] = z0[k]; } }
    if (quick(z0, z1) && predicate(z0, z1)) {
      let s = atomicAdd(&outb[0], 1u);
      if (s < 4095u) { atomicStore(&outb[1u + s], prm[P_BASE] + i); }
    }
  }
}
