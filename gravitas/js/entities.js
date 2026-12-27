// GRAVITAS — entity definitions, pooling and steering behaviors
(function () {
  const G = (window.GVT = window.GVT || {});
  const M = G.math;

  const T = (G.ET = {
    CHASER: 1, SPEEDER: 2, SPLITTER: 3, SMALL: 4, HEAVY: 5, TITAN: 6,
    AST: 7, FRAG: 8, PICKUP: 9,
  });

  const SHAPE = (G.SHAPE = {
    TRI: 0, HEX: 1, DIA: 2, BLOB: 3, CIRC: 4, RING: 5, GLOW: 6, SHARD: 7, CORE: 8,
    CHEVRON: 9, SPIKE: 10, DOUBLE_DIA: 11, ROCK: 12, CHIP: 13,
  });

  // grav: multiplier for tractor/nova/bh forces. armor: incoming damage multiplier.
  // dmgMul: outgoing kinetic damage multiplier.
  const DEFS = (G.EDEFS = {
    [T.CHASER]:  { hp: 12,  r: 13, mass: 1,   acc: 950,  vmax: 265, grav: 1.0,  armor: 1.0,  score: 100,  shape: SHAPE.CHEVRON, col: [1.0, 0.16, 0.38], glow: 1.25, contact: true,  hue: 0.95, cost: 2, dmgMul: 1 },
    [T.SPEEDER]: { hp: 7,   r: 10, mass: 0.7, acc: 760,  vmax: 480, grav: 1.1,  armor: 1.0,  score: 140,  shape: SHAPE.SHARD,   col: [1.0, 0.82, 0.12], glow: 1.25, contact: true,  hue: 0.12, cost: 3, dmgMul: 1 },
    [T.SPLITTER]:{ hp: 26,  r: 19, mass: 1.6, acc: 520,  vmax: 150, grav: 0.95, armor: 0.9,  score: 220,  shape: SHAPE.DOUBLE_DIA, col: [0.58, 0.30, 1.0], glow: 1.15, contact: true,  hue: 0.75, cost: 4, dmgMul: 1 },
    [T.SMALL]:   { hp: 4,   r: 8,  mass: 0.5, acc: 1250, vmax: 345, grav: 1.2,  armor: 1.0,  score: 60,   shape: SHAPE.SPIKE,   col: [0.95, 0.42, 1.0], glow: 1.2,  contact: true,  hue: 0.78, cost: 0, dmgMul: 1 },
    [T.HEAVY]:   { hp: 160, r: 27, mass: 8,   acc: 300,  vmax: 95,  grav: 0.30, armor: 0.5,  score: 500,  shape: SHAPE.HEX,     col: [1.0, 0.30, 0.08], glow: 1.15, contact: true,  hue: 0.07, cost: 7, dmgMul: 1.4 },
    [T.TITAN]:   { hp: 700, r: 62, mass: 40,  acc: 140,  vmax: 62,  grav: 0.07, armor: 0.35, score: 5000, shape: SHAPE.HEX,   col: [1.0, 0.16, 0.30], glow: 1.3,  contact: true,  hue: 0.98, cost: 0, dmgMul: 2 },
    [T.AST]:     { hp: 60,  r: 21, mass: 3,   acc: 0,    vmax: 1e9, grav: 1.15, armor: 0.5,  score: 40,   shape: SHAPE.ROCK,    col: [0.82, 0.44, 0.20], glow: 0.5, contact: false, hue: 0.09, cost: 0, dmgMul: 2.6 },
    [T.FRAG]:    { hp: 16,  r: 9,  mass: 1,   acc: 0,    vmax: 1e9, grav: 1.2,  armor: 0.8,  score: 25,   shape: SHAPE.CHIP,    col: [0.95, 0.62, 0.28], glow: 0.55,  contact: false, hue: 0.10, cost: 0, dmgMul: 1.8 },
    [T.PICKUP]:  { hp: 1,   r: 11, mass: 0.4, acc: 0,    vmax: 1e9, grav: 0.4,  armor: 1.0,  score: 0,    shape: SHAPE.CIRC,  col: [0.25, 1.0, 0.65], glow: 1.5,  contact: false, hue: 0.40, cost: 0, dmgMul: 0 },
  });

  const CAP = 420;
  const pool = [];
  const free = [];
  for (let i = 0; i < CAP; i++) {
    pool.push({
      alive: false, type: 0, x: 0, y: 0, vx: 0, vy: 0,
      r: 10, mass: 1, hp: 1, maxhp: 1, angle: 0, spin: 0,
      seed: 0, flash: 0, st: 0, t: 0, cd: 0, life: 0, scaleMul: 1, fxCd: 0, dying: false,
    });
    free.push(i);
  }

  const Ent = (G.Ent = {
    list: pool,

    reset() {
      free.length = 0;
      for (let i = 0; i < CAP; i++) {
        pool[i].alive = false;
        free.push(i);
      }
    },

    alloc(type, x, y) {
      if (!free.length) return null;
      const e = pool[free.pop()];
      const d = DEFS[type];
      e.alive = true;
      e.type = type;
      e.x = x; e.y = y;
      e.vx = 0; e.vy = 0;
      e.r = d.r * (type === T.AST ? M.range(0.8, 1.25) : 1);
      e.mass = d.mass;
      e.hp = e.maxhp = d.hp;
      e.angle = M.range(0, M.TAU);
      e.spin = M.range(-1.6, 1.6);
      e.seed = M.range(0, 100);
      e.flash = 0;
      e.st = 0;
      e.t = M.range(0, 2);
      e.cd = M.range(1, 3);
      e.life = 10;
      e.scaleMul = 1;
      e.fxCd = 0;
      e.dying = false;
      return e;
    },

    release(e) {
      if (!e.alive) return;
      e.alive = false;
      free.push(pool.indexOf(e)); // pool objects are stable; indexOf ok at this scale
    },

    isEnemy(e) {
      return e.type >= T.CHASER && e.type <= T.TITAN;
    },

    count(type) {
      let n = 0;
      for (const e of pool) if (e.alive && e.type === type) n++;
      return n;
    },

    countEnemies() {
      let n = 0;
      for (const e of pool) if (e.alive && Ent.isEnemy(e)) n++;
      return n;
    },

    // ctx: { ship, time, diff, spawnMinion(e) } — diff is the early-game ramp (1 = normal)
    steer(e, dt, ctx) {
      const s = ctx.ship;
      const dx = s.x - e.x, dy = s.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist, ny = dy / dist;
      const d = DEFS[e.type];
      const diff = ctx.diff == null ? 1 : ctx.diff;
      const acc = d.acc * diff;
      e.flash = Math.max(0, e.flash - dt * 5);

      switch (e.type) {
        case T.CHASER: {
          e.vx += nx * acc * dt;
          e.vy += ny * acc * dt;
          e.angle = Math.atan2(e.vy, e.vx);
          break;
        }
        case T.SPEEDER: {
          if (e.st === 0) {
            // hold a ring around the player, then telegraph and lunge
            const want = 380;
            const rad = (dist - want) / want;
            e.vx += (nx * rad * 2.2 - ny * 0.85) * acc * dt;
            e.vy += (ny * rad * 2.2 + nx * 0.85) * acc * dt;
            e.cd -= dt;
            if (e.cd <= 0 && dist < 620) { e.st = 1; e.t = 0.5; }
            e.angle = Math.atan2(dy, dx);
          } else if (e.st === 1) {
            e.t -= dt;
            e.flash = 0.5 + 0.5 * Math.sin(ctx.time * 40);
            e.vx *= Math.exp(-dt * 6);
            e.vy *= Math.exp(-dt * 6);
            e.angle = Math.atan2(dy, dx);
            if (e.t <= 0) {
              const lead = M.clamp(dist / 800, 0, 0.4);
              const tx = s.x + s.vx * lead - e.x, ty = s.y + s.vy * lead - e.y;
              const tl = Math.hypot(tx, ty) || 1;
              e.vx = (tx / tl) * 820 * Math.max(0.55, diff);
              e.vy = (ty / tl) * 820 * Math.max(0.55, diff);
              e.st = 2; e.t = 0.55;
            }
          } else {
            e.t -= dt;
            e.angle = Math.atan2(e.vy, e.vx);
            if (e.t <= 0) { e.st = 0; e.cd = M.range(2.2, 3.4); }
          }
          break;
        }
        case T.SPLITTER: {
          const wob = Math.sin(ctx.time * 2.1 + e.seed) * 0.6;
          e.vx += (nx * Math.cos(wob) - ny * Math.sin(wob)) * acc * dt;
          e.vy += (ny * Math.cos(wob) + nx * Math.sin(wob)) * acc * dt;
          e.angle += e.spin * dt;
          break;
        }
        case T.SMALL: {
          const jit = Math.sin(ctx.time * 7 + e.seed * 3) * 0.8;
          e.vx += (nx * Math.cos(jit) - ny * Math.sin(jit)) * acc * dt;
          e.vy += (ny * Math.cos(jit) + nx * Math.sin(jit)) * acc * dt;
          e.angle += e.spin * 3 * dt;
          break;
        }
        case T.HEAVY: {
          e.vx += nx * acc * dt;
          e.vy += ny * acc * dt;
          e.angle += e.spin * 0.4 * dt;
          break;
        }
        case T.TITAN: {
          e.vx += nx * acc * dt;
          e.vy += ny * acc * dt;
          e.angle += 0.35 * dt;
          e.t -= dt;
          if (e.t <= 0) {
            e.t = 5.5;
            ctx.spawnMinion(e);
          }
          break;
        }
        case T.AST:
        case T.FRAG: {
          e.angle += e.spin * 0.5 * dt;
          break;
        }
        case T.PICKUP: {
          e.life -= dt;
          e.angle += dt * 2;
          e.scaleMul = 1 + 0.15 * Math.sin(ctx.time * 6 + e.seed);
          // magnet toward ship
          if (dist < 190) {
            e.vx += nx * 1400 * dt;
            e.vy += ny * 1400 * dt;
          }
          e.vx *= Math.exp(-dt * 2);
          e.vy *= Math.exp(-dt * 2);
          break;
        }
      }

      // speed clamp for powered entities
      if (d.vmax < 1e8 && e.st !== 2) {
        const sp = Math.hypot(e.vx, e.vy);
        const vmax = d.vmax * diff;
        if (sp > vmax) {
          const k = vmax / sp;
          e.vx *= k;
          e.vy *= k;
        }
      }
    },
  });
})();
