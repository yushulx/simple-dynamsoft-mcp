// Seeded randomness shared by every generator.
//
// A seed must reproduce the same test case: the same payloads, the same
// placements and the same degradation values. Pixel output is not promised
// byte-identical (JPEG and resampling differ between codecs), the *test case*
// is — so a benchmark run can be replayed from its annotations.

/* FNV-1a over the seed text, so a memorable seed ("monday") works as well as
   a number. */
export function hashSeed(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/* mulberry32 — small, fast, and identical in every JS engine. */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* One stream per sample, derived from the base seed and the sample index, so
   changing the sample count never changes sample 0. */
export function sampleSeed(baseSeed, index) {
  return (baseSeed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
}

export function randRange(rng, min, max) {
  if (max <= min) return min;
  return min + rng() * (max - min);
}

export function randInt(rng, min, max) {
  return Math.round(randRange(rng, min, max));
}

export function pad(value, width) {
  let out = String(value);
  while (out.length < width) out = `0${out}`;
  return out;
}

export function digits(rng, n) {
  let out = "";
  for (let i = 0; i < n; i++) out += String(Math.floor(rng() * 10));
  return out;
}

export function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

export function round2(value) {
  return Math.round(value * 100) / 100;
}
