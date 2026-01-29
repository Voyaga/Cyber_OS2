// Filename: src/core/entropy.js
// Placement: new file

export function createEntropy(seed = Math.random()) {
  let x = Math.floor(seed * 1e9) | 0;

  return {
    chance(p) {
      // xorshift
      x ^= x << 13;
      x ^= x >> 17;
      x ^= x << 5;
      const r = (x >>> 0) / 0xffffffff;
      return r < p;
    }
  };
}
