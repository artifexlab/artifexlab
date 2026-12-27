// GRAVITAS — math & rng utilities
(function () {
  const G = (window.GVT = window.GVT || {});
  const M = (G.math = {});

  M.TAU = Math.PI * 2;
  M.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  M.lerp = (a, b, t) => a + (b - a) * t;
  M.dampf = (cur, target, rate, dt) => M.lerp(target, cur, Math.exp(-rate * dt));
  M.len = (x, y) => Math.hypot(x, y);
  M.dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  M.easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  M.easeOutBack = (t) => {
    const c = 1.70158;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  };
  M.smooth01 = (t) => (t = M.clamp(t, 0, 1)) * t * (3 - 2 * t);

  // seedable rng (mulberry32)
  let _state = (Math.random() * 0xffffffff) >>> 0;
  M.srand = (seed) => {
    _state = seed >>> 0;
  };
  M.rand = () => {
    _state |= 0;
    _state = (_state + 0x6d2b79f5) | 0;
    let t = Math.imul(_state ^ (_state >>> 15), 1 | _state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  M.range = (a, b) => a + (b - a) * M.rand();
  M.irange = (a, b) => Math.floor(M.range(a, b + 0.999));
  M.pick = (arr) => arr[Math.min(arr.length - 1, (M.rand() * arr.length) | 0)];
  M.chance = (p) => M.rand() < p;

  // smooth 1D noise for camera shake (sum of incommensurate sines)
  M.noise1 = (t) =>
    (Math.sin(t * 7.13) * 0.5 + Math.sin(t * 17.7 + 1.3) * 0.3 + Math.sin(t * 31.9 + 4.1) * 0.2);

  M.fmt = (n) => Math.round(n).toLocaleString('pt-BR');
})();
