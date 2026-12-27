// GRAVITAS — game core: state machine, physics, waves, upgrades, HUD, main loop
(function () {
  const G = window.GVT;
  const M = G.math;
  const T = G.ET;
  const DEFS = G.EDEFS;
  const SHAPE = G.SHAPE;
  const Ent = G.Ent;
  const A = G.Audio;
  const R = G.Renderer;

  const Q = Object.fromEntries(new URLSearchParams(location.search));
  const AUTO = !!Q.autotest;
  if (AUTO) M.srand(parseInt(Q.seed, 10) || 1234);

  window.onerror = (msg, src, line) => {
    console.error('PAGEERROR ' + msg + ' @ ' + src + ':' + line);
  };

  const WORLD = { hw: 1300, hh: 750 };
  const VIEW_H = 1280;

  const TUNE = {
    shipAcc: 3400, shipDamp: 4.2, shipR: 13,
    tractorR: 430, tractorP: 2000, swirl: 0.16,
    energyMax: 100, drain: 28, regen: 42, regenDelay: 0.45,
    novaR: 400, novaJ: 1050, novaCd: 7.5, novaDmg: 9,
    impactThr: 150, impactK: 0.09, wallThr: 340, wallK: 0.06,
    comboWindow: 2.6, iframes: 1.6,
    bhPull: 2.4e7, bhSoft: 900, bhLife: 11,
  };

  const UPGRADES = [
    { id: 'amp',      name: 'CAMPO AMPLO',            icon: '◎', desc: 'Raio do trator de gravidade +30%', max: 4 },
    { id: 'forca',    name: 'FORÇA G',                icon: '✛', desc: 'Potência do trator +30%', max: 4 },
    { id: 'sobre',    name: 'SOBRECARGA',             icon: '✦', desc: '+1 carga de nova', max: 2 },
    { id: 'nucleo',   name: 'NÚCLEO DENSO',           icon: '⬢', desc: '+1 escudo máximo e restaura todos', max: 2 },
    { id: 'reator',   name: 'REATOR',                 icon: '↯', desc: 'Regeneração de energia +50%', max: 3 },
    { id: 'critica',  name: 'MASSA CRÍTICA',          icon: '☄', desc: 'Inimigos explodem ao morrer, causando dano em área', max: 3 },
    { id: 'micro',    name: 'SINGULARIDADE INSTÁVEL', icon: '●', desc: 'A nova deixa um micro buraco negro no cursor', max: 1 },
    { id: 'dilat',    name: 'DILATAÇÃO',              icon: '∿', desc: 'A nova desacelera o tempo por 2.5s', max: 1 },
    { id: 'fantasma', name: 'FANTASMA',               icon: '◌', desc: 'Invulnerabilidade após dano +80%', max: 2 },
    { id: 'capac',    name: 'CAPACITORES',            icon: '⧗', desc: 'Nova recarrega 40% mais rápido', max: 2 },
  ];

  // ---------- boot ----------
  const el = (id) => document.getElementById(id);
  const cvs = el('glc');
  const ui = el('ui');
  const uictx = ui.getContext('2d');

  const gl = G.initGL(cvs);
  if (!gl) {
    el('nogl').classList.remove('hidden');
    el('menus').classList.add('hidden');
    return;
  }
  R.init(gl, cvs, WORLD);
  G.Particles.init(gl);
  const dust = new G.Particles.System(12288, 0, WORLD.hw, WORLD.hh);
  const sparks = new G.Particles.System(32768, 1, WORLD.hw + 400, WORLD.hh + 400);
  console.log('BOOT ok float=' + G.floatOK);

  let dpr = 1, cssW = 100, cssH = 100;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cssW = window.innerWidth;
    cssH = window.innerHeight;
    cvs.width = Math.max(2, Math.round(cssW * dpr));
    cvs.height = Math.max(2, Math.round(cssH * dpr));
    cvs.style.width = cssW + 'px';
    cvs.style.height = cssH + 'px';
    ui.width = cvs.width;
    ui.height = cvs.height;
    ui.style.width = cssW + 'px';
    ui.style.height = cssH + 'px';
    R.resize(cvs.width, cvs.height);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------- state ----------
  const ST = { MENU: 0, PLAYING: 1, UPGRADE: 2, PAUSE: 3, DYING: 4, OVER: 5 };
  const S = {
    state: ST.MENU,
    score: 0, hi: 0, shields: 3, maxShields: 3,
    wave: 0, kills: 0, combo: 0, comboT: 0, maxCombo: 0, elapsed: 0, runTime: 0,
    energy: TUNE.energyMax, regenWait: 0, sputter: false,
    nova: { charges: 2, max: 2, cd: 0 },
    upgrades: {},
    timeScale: 1, tsTarget: 1, slowT: 0, hitStop: 0,
    trauma: 0, flash: 0, aber: 0, lowLerp: 0,
    cam: { x: 0, y: 0 }, camR: { x: 0, y: 0 },
    ship: { x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, inv: 0, thrust: 0 },
    bhs: [], pulses: [], rings: [], texts: [],
    banner: null, dying: 0, upgT: 0, wdtFrame: 0,
    graceShields: 0,
    tut: { active: false, step: 0, hold: 0, doneT: 0 },
    dir: { budget: 0, packT: 0, tele: [], astT: 0, bhAt: -1, clearT: -1, titanWave: false, waveT: 0 },
    bot: { t: 0, novaT: 0 },
  };
  try { S.hi = parseInt(localStorage.getItem('gravitas_hi') || '0', 10) || 0; } catch (e) {}

  const upgCount = (id) => S.upgrades[id] || 0;
  const tractorR = () => TUNE.tractorR * Math.pow(1.3, upgCount('amp'));
  const tractorP = () => TUNE.tractorP * Math.pow(1.3, upgCount('forca'));
  const novaCdCur = () => TUNE.novaCd * Math.pow(1 / 1.4, upgCount('capac'));
  const regenCur = () => TUNE.regen * Math.pow(1.5, upgCount('reator'));
  // Fase 1 onboarding ramp: enemy speed/aggression reaches the normal curve at wave 5.
  const earlyDiff = () => [0.42, 0.58, 0.74, 0.88][S.wave - 1] || 1;
  const TUT_STEPS = [
    ['SEGURE O MOUSE', 'ligue o trator de gravidade no cursor'],
    ['PUXE UM ASTEROIDE', 'traga a rocha de cobre para perto do cursor'],
    ['ARREMESSE', 'solte ou balance a rocha contra o inimigo'],
    ['USE A NOVA', 'aperte ESPAÇO para afastar tudo ao redor'],
  ];
  function tutAdvance(to) {
    if (!S.tut.active || S.tut.step >= to) return;
    S.tut.step = to;
    S.tut.hold = 0;
    if (to >= TUT_STEPS.length) {
      S.tut.active = false;
      S.tut.doneT = 2.6;
      addText(S.ship.x, S.ship.y - 70, 'CAMPO LIBERADO — BOA CAÇADA', '#7dffca', 18, 2.2);
    }
  }

  // ---------- input ----------
  const keys = {};
  const mouse = { sx: cssW / 2, sy: cssH / 3, wx: 0, wy: 0, down: false };
  let audioStarted = false;

  function maybeAudio() {
    if (audioStarted || AUTO) return;
    audioStarted = true;
    A.init();
    A.setIntensity(0.12);
  }

  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys[e.code] = true;
    maybeAudio();
    if (e.code === 'Space') fireNova();
    if (e.code === 'KeyM') { A.setMuted(!(A.muted)); }
    if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
    if (e.code === 'Enter' && S.state === ST.MENU) startGame();
    if (e.code === 'KeyR' && S.state === ST.OVER) startGame();
    if (S.state === ST.UPGRADE && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
      chooseUpgrade(parseInt(e.code.slice(-1), 10) - 1);
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('mousemove', (e) => { mouse.sx = e.clientX; mouse.sy = e.clientY; });
  window.addEventListener('mousedown', (e) => {
    maybeAudio();
    if (e.button === 0) mouse.down = true;
    if (e.button === 2) fireNova();
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) mouse.down = false; });
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('blur', () => { if (S.state === ST.PLAYING) togglePause(true); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && S.state === ST.PLAYING) togglePause(true);
  });

  el('menu-start').addEventListener('click', () => startGame());
  el('btn-restart').addEventListener('click', () => startGame());
  el('btn-resume').addEventListener('click', () => togglePause());

  // ---------- camera / projection ----------
  const viewH = () => Math.min(VIEW_H, ((WORLD.hw * 2 - 60) * cssH) / cssW);
  const scCss = () => cssH / viewH();
  function w2s(wx, wy) {
    const s = scCss();
    return [ (wx - S.camR.x) * s + cssW / 2, (wy - S.camR.y) * s + cssH / 2 ];
  }
  function updateCursorWorld() {
    const s = scCss();
    mouse.wx = M.clamp(S.camR.x + (mouse.sx - cssW / 2) / s, -WORLD.hw, WORLD.hw);
    mouse.wy = M.clamp(S.camR.y + (mouse.sy - cssH / 2) / s, -WORLD.hh, WORLD.hh);
  }

  // ---------- menus ----------
  function showMenu(name) {
    for (const k of ['start', 'over', 'upg', 'pause']) {
      el('menu-' + k).classList.toggle('hidden', k !== name);
    }
    document.body.classList.toggle('ingame', !name);
  }

  function togglePause(force) {
    if (S.state === ST.PLAYING || force === true) {
      if (S.state !== ST.PLAYING) return;
      S.state = ST.PAUSE;
      showMenu('pause');
      A.suspend();
    } else if (S.state === ST.PAUSE) {
      S.state = ST.PLAYING;
      showMenu(null);
      A.resume();
    }
  }

  // ---------- effects ----------
  function addText(wx, wy, str, col, size, life) {
    if (S.texts.length > 24) S.texts.shift();
    S.texts.push({ x: wx, y: wy, str, col: col || '#cfefff', size: size || 15, t: 0, life: life || 1.1 });
  }
  function addRing(x, y, r0, vr, life, col) {
    if (S.rings.length > 30) S.rings.shift();
    S.rings.push({ x, y, r: r0, vr, t: 0, life, col: col || [0.4, 0.9, 1.0] });
  }
  function banner(str, sub) {
    S.banner = { str, sub: sub || '', t: 0, life: 2.4 };
  }
  function burst(x, y, opts) { sparks.burst(x, y, opts); }

  // ---------- game flow ----------
  function menuWorld() {
    Ent.reset();
    S.bhs.length = 0;
    for (let i = 0; i < 7; i++) {
      const a = Ent.alloc(T.AST, M.range(-WORLD.hw * 0.8, WORLD.hw * 0.8), M.range(-WORLD.hh * 0.8, WORLD.hh * 0.8));
      if (a) { a.vx = M.range(-30, 30); a.vy = M.range(-30, 30); }
    }
  }

  function startGame() {
    maybeAudio();
    A.setSlow(0);
    A.resume();
    Ent.reset();
    Object.assign(S, {
      state: ST.PLAYING, score: 0, shields: 3, maxShields: 3, wave: 0,
      kills: 0, combo: 0, comboT: 0, maxCombo: 0, elapsed: 0, runTime: 0,
      energy: TUNE.energyMax, regenWait: 0, sputter: false,
      timeScale: 1, tsTarget: 1, slowT: 0, hitStop: 0,
      trauma: 0, flash: 0, aber: 0, dying: 0,
    });
    S.nova = { charges: 2, max: 2, cd: 0 };
    S.upgrades = {};
    S.bhs.length = 0; S.pulses.length = 0; S.rings.length = 0; S.texts.length = 0;
    S.ship = { x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, inv: 1.2, thrust: 0 };
    S.cam = { x: 0, y: 0 };
    S.bot = { t: 0, novaT: 0 };
    S._bhForced = false;
    S._upgForced = false;
    // Temporary training shields for waves 1-2 (consumed before real shields).
    S.graceShields = 3;
    S.tut = { active: !Q.wave, step: 0, hold: 0, doneT: 0 };
    if (Q.wave) S.wave = Math.max(0, (parseInt(Q.wave, 10) || 1) - 1);
    // A visible ring of copper asteroids: ammunition the new player can see at once.
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * M.TAU + M.range(-0.16, 0.16);
      const rad = M.range(310, 540);
      const a = Ent.alloc(T.AST, Math.cos(ang) * rad, Math.sin(ang) * rad * 0.72);
      if (a) {
        a.vx = -Math.sin(ang) * M.range(8, 30);
        a.vy = Math.cos(ang) * M.range(8, 30);
      }
    }
    showMenu(null);
    nextWave();
  }

  function nextWave() {
    S.wave++;
    const n = S.wave;
    const d = S.dir;
    d.waveT = 0;
    // Onboarding budgets: wave 1 is six slow, fragile chasers trickled over ~a minute.
    d.budget = [12, 12, 26, 38][n - 1] || (10 + 6 * n + Math.floor(0.5 * n * n));
    d.packT = n === 1 ? 2.4 : 1.2;
    if (n === 2) S.graceShields = Math.max(S.graceShields, 2);
    if (n === 3 && S.graceShields > 0) {
      S.graceShields = 0;
      addText(S.ship.x, S.ship.y - 70, 'ESCUDOS DE TREINO DESLIGADOS', '#ffd76b', 16, 2.2);
    }
    d.tele.length = 0;
    d.astT = 0;
    d.clearT = -1;
    d.titanWave = n % 8 === 0;
    d.bhAt = (n >= 4 && n % 3 === 1) ? S.elapsed + M.range(6, 16) : -1;
    if (d.titanWave) {
      d.budget = Math.floor(d.budget * 0.35);
      const p = edgePos(700);
      d.tele.push({ x: p[0], y: p[1], type: T.TITAN, t: 1.7, big: true });
      banner('ONDA ' + n, 'UM TITÃ SE APROXIMA');
      A.riser(1.6);
    } else {
      banner('ONDA ' + n, n === 1 ? 'você não atira — você dobra o espaço-tempo' : n === 2 ? 'o campo aperta, devagar' : '');
    }
    A.setIntensity(Math.min(1, 0.16 + n * 0.065));
  }

  function edgePos(minD) {
    for (let i = 0; i < 14; i++) {
      const side = M.irange(0, 3);
      let x, y;
      const m = 120;
      if (side === 0) { x = -WORLD.hw + m; y = M.range(-WORLD.hh + m, WORLD.hh - m); }
      else if (side === 1) { x = WORLD.hw - m; y = M.range(-WORLD.hh + m, WORLD.hh - m); }
      else if (side === 2) { y = -WORLD.hh + m; x = M.range(-WORLD.hw + m, WORLD.hw - m); }
      else { y = WORLD.hh - m; x = M.range(-WORLD.hw + m, WORLD.hw - m); }
      if (M.dist(x, y, S.ship.x, S.ship.y) > minD) return [x, y];
    }
    return [WORLD.hw - 200, 0];
  }

  function pickType() {
    const n = S.wave;
    const pool = [[T.CHASER, 10]];
    if (n >= 3) pool.push([T.SPLITTER, 6]);
    if (n >= 4) pool.push([T.SPEEDER, 7]);
    if (n >= 5) pool.push([T.HEAVY, 4]);
    let tot = 0;
    for (const p of pool) tot += p[1];
    let r = M.rand() * tot;
    for (const p of pool) { r -= p[1]; if (r <= 0) return p[0]; }
    return T.CHASER;
  }

  function directorStep(h) {
    const d = S.dir;
    d.waveT += h;
    if (Q.bh && !S._bhForced && S.elapsed > 5) {
      S._bhForced = true;
      spawnBH(S.ship.x + 280, S.ship.y - 60, false);
    }
    if (Q.forceupg && !S._upgForced && S.elapsed > 3) {
      S._upgForced = true;
      openUpgrades();
      return;
    }
    // spawn packs — early waves trickle in far away, with long telegraphs
    const tutHold = S.wave === 1 && S.tut.active && S.tut.step < 2 && d.waveT < 16;
    if (d.budget > 0 && !tutHold) {
      d.packT -= h;
      if (d.packT <= 0) {
        const interval = [8.6, 5.0, 4.2, 3.4][S.wave - 1] || Math.max(1.05, 2.5 - 0.08 * S.wave);
        d.packT = interval * M.range(0.88, 1.12);
        const cap = [2, 5, 8, 11][S.wave - 1] || Math.min(14 + 2 * S.wave, 42);
        if (Ent.countEnemies() < cap) {
          const kMax = [1, 1, 2, 3][S.wave - 1] || Math.min(6, 1 + Math.floor(S.wave * 0.55) + M.irange(0, 1));
          const k = S.wave <= 2 ? 1 : Math.max(1, kMax - M.irange(0, 1));
          const minD = [780, 680, 580, 520][S.wave - 1] || 480;
          const teleT = [1.7, 1.4, 1.2, 1.05][S.wave - 1] || 0.95;
          for (let i = 0; i < k && d.budget > 0; i++) {
            const ty = pickType();
            const cost = DEFS[ty].cost;
            if (cost > d.budget && i > 0) break;
            d.budget -= cost;
            const p = edgePos(minD);
            d.tele.push({ x: p[0] + M.range(-60, 60), y: p[1] + M.range(-60, 60), type: ty, t: teleT });
          }
        }
      }
    }
    // telegraphs -> spawns
    for (let i = d.tele.length - 1; i >= 0; i--) {
      const tg = d.tele[i];
      tg.t -= h;
      if (tg.t <= 0) {
        d.tele.splice(i, 1);
        if (tg.bh) { spawnBH(tg.x, tg.y, false); continue; }
        const e = Ent.alloc(tg.type, tg.x, tg.y);
        if (e) {
          // Early enemies are fragile: the first kills should feel earned, not laborious.
          const hpF = [0.62, 0.78, 0.90, 0.96][S.wave - 1] || 1;
          e.hp = e.maxhp = Math.max(1, Math.round(e.maxhp * hpF));
          const dl = Math.hypot(e.x, e.y) || 1;
          e.vx = (-e.x / dl) * 70;
          e.vy = (-e.y / dl) * 70;
          burst(e.x, e.y, { n: 20, spd: 260, life: 0.5, hue: DEFS[tg.type].hue, size: 3 });
        }
      }
    }
    // asteroid maintenance
    d.astT -= h;
    if (d.astT <= 0) {
      d.astT = 1.6;
      const want = [8, 7, 6, 6][S.wave - 1] || (5 + Math.min(5, S.wave >> 1));
      if (Ent.count(T.AST) < want) {
        const p = edgePos(500);
        const a = Ent.alloc(T.AST, p[0], p[1]);
        if (a) { a.vx = M.range(-50, 50); a.vy = M.range(-50, 50); }
      }
    }
    // black hole event
    if (d.bhAt > 0 && S.elapsed >= d.bhAt) {
      d.bhAt = -1;
      let hasBig = false;
      for (const b of S.bhs) if (!b.micro) hasBig = true;
      if (!hasBig) {
        const p = edgePos(600);
        const px = p[0] * 0.6, py = p[1] * 0.6;
        d.tele.push({ x: px, y: py, bh: true, t: 2.0, big: true });
        banner('SINGULARIDADE DETECTADA', 'alimente-a. não a toque.');
        A.riser(2.0);
      }
    }
    // wave clear (wave 1 waits for the tutorial, with a generous timeout)
    const tutBlocking = S.wave === 1 && S.tut.active && d.waveT < 85;
    if (d.budget <= 0 && d.tele.length === 0 && Ent.countEnemies() === 0 && !tutBlocking) {
      if (d.clearT < 0) {
        d.clearT = 1.3;
        const bonus = 200 * S.wave;
        S.score += bonus;
        addText(S.ship.x, S.ship.y - 60, 'ONDA LIMPA  +' + M.fmt(bonus), '#7dffca', 20, 1.6);
        A.waveClear();
      } else {
        d.clearT -= h;
        if (d.clearT <= 0) openUpgrades();
      }
    }
  }

  // ---------- upgrades ----------
  let pendingUpg = [];
  function openUpgrades() {
    const avail = UPGRADES.filter((u) => upgCount(u.id) < u.max);
    if (!avail.length) { S.score += 1000; nextWave(); return; }
    pendingUpg = [];
    const bag = avail.slice();
    while (pendingUpg.length < 3 && bag.length) {
      const i = (M.rand() * bag.length) | 0;
      pendingUpg.push(bag.splice(i, 1)[0]);
    }
    const c = el('cards');
    c.innerHTML = '';
    pendingUpg.forEach((u, i) => {
      const cnt = upgCount(u.id);
      const div = document.createElement('div');
      div.className = 'card';
      div.innerHTML =
        '<div class="ckey">' + (i + 1) + '</div>' +
        '<div class="cicon">' + u.icon + '</div>' +
        '<h3>' + u.name + '</h3><p>' + u.desc + '</p>' +
        '<div class="clvl">' + '◆'.repeat(cnt) + '◇'.repeat(u.max - cnt) + '</div>';
      div.addEventListener('click', () => chooseUpgrade(i));
      c.appendChild(div);
    });
    S.state = ST.UPGRADE;
    S.upgT = 0;
    showMenu('upg');
  }

  function chooseUpgrade(i) {
    if (S.state !== ST.UPGRADE || !pendingUpg[i]) return;
    const u = pendingUpg[i];
    S.upgrades[u.id] = upgCount(u.id) + 1;
    if (u.id === 'nucleo') { S.maxShields++; S.shields = S.maxShields; }
    if (u.id === 'sobre') { S.nova.max++; S.nova.charges++; }
    A.uiPick();
    showMenu(null);
    S.state = ST.PLAYING;
    nextWave();
  }

  // ---------- tutorial (fase 1 onboarding) ----------
  function tutorialStep(h) {
    if (S.tut.doneT > 0) S.tut.doneT -= h;
    if (!S.tut.active || S.state !== ST.PLAYING) return;
    const step = S.tut.step;
    if (step === 0) {
      if (S.tractorOn) {
        S.tut.hold += h;
        if (S.tut.hold >= 0.6) tutAdvance(1);
      }
    } else if (step === 1 || step === 2) {
      let pulled = false, thrown = false;
      for (const e of Ent.list) {
        if (!e.alive || (e.type !== T.AST && e.type !== T.FRAG)) continue;
        const dd = M.dist(e.x, e.y, mouse.wx, mouse.wy);
        const sp = Math.hypot(e.vx, e.vy);
        if (dd < 340 && sp > 110) pulled = true;
        if (dd < 210) pulled = true;
        if (sp > 380) thrown = true;
        if (!mouse.down && sp > 300) thrown = true;
      }
      if (step === 1 && pulled) tutAdvance(2);
      else if (step === 2 && thrown) tutAdvance(3);
    }
  }

  // ---------- combat ----------
  function damage(e, dmg, ix, iy) {
    if (!e.alive || e.type === T.PICKUP) return;
    e.hp -= dmg * DEFS[e.type].armor;
    e.flash = 1;
    if (e.hp <= 0) kill(e, ix, iy, false);
  }

  function kill(e, ix, iy, eaten) {
    if (!e.alive || e.dying) return;
    e.dying = true; // reentrancy guard for chain explosions
    const d = DEFS[e.type];
    const isE = Ent.isEnemy(e);
    // score & combo
    if (S.state === ST.PLAYING || S.state === ST.DYING) {
      S.combo++;
      S.comboT = TUNE.comboWindow;
      S.maxCombo = Math.max(S.maxCombo, S.combo);
      const mult = 1 + S.combo * 0.08;
      const pts = Math.round(d.score * mult * (eaten ? 1.5 : 1));
      S.score += pts;
      if (isE || e.type === T.AST) {
        addText(e.x, e.y - e.r - 8, '+' + M.fmt(pts), eaten ? '#ffb26b' : '#bfe9ff', eaten ? 16 : 13, 0.9);
        if (S.combo % 10 === 0) addText(e.x, e.y - e.r - 34, 'COMBO ×' + S.combo, '#ffd76b', 21, 1.3);
      }
      if (isE) {
        S.kills++; A.kill(S.combo);
        if (S.tut.active && S.tut.step <= 2) tutAdvance(3); // a kill proves the throw
      }
    }
    // fx
    const big = e.type === T.TITAN ? 3 : e.type === T.HEAVY ? 1.8 : 1;
    if (eaten) {
      burst(ix, iy, { n: 30, spd: -420, life: 0.5, hue: d.hue, size: 3.2, spread: e.r * 2 });
    } else {
      burst(e.x, e.y, { n: Math.round(36 * big), spd: 380 * big, life: 0.6, hue: d.hue, size: 3.6, vx: e.vx * 0.3, vy: e.vy * 0.3 });
      addRing(e.x, e.y, e.r, 500 * big, 0.4, d.col);
      S.trauma = Math.min(1, S.trauma + (e.type === T.TITAN ? 0.7 : e.type === T.HEAVY ? 0.3 : 0.07));
      if (e.type === T.TITAN || e.type === T.HEAVY) { S.hitStop = Math.max(S.hitStop, 0.05); S.flash = Math.max(S.flash, 0.18); }
      A.impact(Math.min(1, 0.3 * big));
    }
    // deaths with consequences
    if (e.type === T.SPLITTER) {
      for (let i = 0; i < 3; i++) {
        const c = Ent.alloc(T.SMALL, e.x + M.range(-14, 14), e.y + M.range(-14, 14));
        if (c) {
          const a = M.range(0, M.TAU);
          c.vx = e.vx * 0.4 + Math.cos(a) * 240;
          c.vy = e.vy * 0.4 + Math.sin(a) * 240;
        }
      }
    }
    if (e.type === T.AST) {
      for (let i = 0; i < 3; i++) {
        const c = Ent.alloc(T.FRAG, e.x + M.range(-10, 10), e.y + M.range(-10, 10));
        if (c) {
          const a = M.range(0, M.TAU);
          c.vx = e.vx * 0.6 + Math.cos(a) * 190;
          c.vy = e.vy * 0.6 + Math.sin(a) * 190;
        }
      }
    }
    if (e.type === T.HEAVY && M.chance(0.22)) dropPickup(e.x, e.y);
    if (e.type === T.TITAN) { dropPickup(e.x - 30, e.y); dropPickup(e.x + 30, e.y); }
    // massa crítica: chain explosion
    const mc = upgCount('critica');
    if (mc > 0 && isE && !eaten) {
      const rad = 120 + 50 * mc;
      addRing(e.x, e.y, 20, 700, 0.35, [1, 0.6, 0.25]);
      burst(e.x, e.y, { n: 24, spd: 500, life: 0.4, hue: 0.08, size: 3 });
      for (const o of Ent.list) {
        if (!o.alive || o === e || !Ent.isEnemy(o)) continue;
        const dd = M.dist(o.x, o.y, e.x, e.y);
        if (dd < rad) damage(o, 12 * mc, o.x, o.y);
      }
    }
    Ent.release(e);
  }

  function dropPickup(x, y) {
    const p = Ent.alloc(T.PICKUP, x, y);
    if (p) { p.life = 11; p.vx = M.range(-60, 60); p.vy = M.range(-60, 60); }
  }

  function playerHit(src) {
    if (S.ship.inv > 0 || S.state !== ST.PLAYING || Q.god) return;
    const grace = S.graceShields > 0;
    if (grace) {
      S.graceShields--;
      addText(S.ship.x, S.ship.y - 56, 'ESCUDO DE TREINO', '#bffcff', 15, 1.1);
    } else S.shields--;
    const earlyInv = S.wave <= 2 ? 2.6 : TUNE.iframes;
    S.ship.inv = earlyInv * (1 + 0.8 * upgCount('fantasma'));
    S.trauma = Math.min(1, S.trauma + 0.6);
    S.flash = Math.max(S.flash, 0.32);
    S.aber = 0.014;
    S.hitStop = Math.max(S.hitStop, 0.09);
    A.shieldHit();
    addRing(S.ship.x, S.ship.y, 24, 900, 0.45, grace ? [0.55, 0.95, 1] : [1, 0.3, 0.35]);
    burst(S.ship.x, S.ship.y, { n: 60, spd: 520, life: 0.5, hue: 0.55, size: 3.5 });
    // emergency repulse
    for (const o of Ent.list) {
      if (!o.alive || !Ent.isEnemy(o)) continue;
      const dd = M.dist(o.x, o.y, S.ship.x, S.ship.y);
      if (dd < 300) {
        const k = 620 * (1 - dd / 300);
        o.vx += ((o.x - S.ship.x) / (dd || 1)) * k;
        o.vy += ((o.y - S.ship.y) / (dd || 1)) * k;
        damage(o, 4, o.x, o.y);
      }
    }
    if (src && src.alive) damage(src, 10, src.x, src.y);
    if (S.shields < 0) startDeath();
  }

  function startDeath() {
    S.state = ST.DYING;
    S.dying = 1.7;
    S.tsTarget = 0.22;
    A.setSlow(0.9);
    A.tractorSet(0, 0);
    S.flash = 0.5;
    S.trauma = 1;
    for (let i = 0; i < 3; i++) {
      burst(S.ship.x, S.ship.y, { n: 160, spd: 700 + i * 300, life: 1.1, hue: i === 1 ? 0.08 : 0.55, size: 4.5 });
    }
    addRing(S.ship.x, S.ship.y, 20, 1200, 0.8, [0.5, 0.9, 1]);
    A.gameover();
  }

  function gameOver() {
    S.state = ST.OVER;
    S.tsTarget = 0.35;
    A.setSlow(0.4);
    A.setIntensity(0.07);
    const nh = S.score > S.hi;
    if (nh) {
      S.hi = S.score;
      try { localStorage.setItem('gravitas_hi', String(S.hi)); } catch (e) {}
    }
    el('st-new').classList.toggle('hidden', !nh);
    el('st-score').textContent = M.fmt(S.score);
    el('st-hi').textContent = M.fmt(S.hi);
    el('st-wave').textContent = S.wave;
    el('st-kills').textContent = M.fmt(S.kills);
    el('st-combo').textContent = '×' + S.maxCombo;
    const mm = Math.floor(S.runTime / 60), ss = Math.floor(S.runTime % 60);
    el('st-time').textContent = mm + ':' + String(ss).padStart(2, '0');
    showMenu('over');
  }

  // ---------- nova & black holes ----------
  function fireNova() {
    if (S.state !== ST.PLAYING || S.nova.charges <= 0) return;
    S.nova.charges--;
    if (S.nova.cd <= 0) S.nova.cd = novaCdCur();
    const R0 = TUNE.novaR, sx = S.ship.x, sy = S.ship.y;
    for (const e of Ent.list) {
      if (!e.alive) continue;
      const dd = M.dist(e.x, e.y, sx, sy);
      if (dd < R0) {
        const nx = (e.x - sx) / (dd || 1), ny = (e.y - sy) / (dd || 1);
        const imp = TUNE.novaJ * Math.pow(1 - dd / R0, 1.4) * DEFS[e.type].grav;
        e.vx += nx * imp;
        e.vy += ny * imp;
        if (dd < R0 * 0.4) damage(e, TUNE.novaDmg, e.x, e.y);
        if (e.type === T.SPEEDER) { e.st = 0; e.cd = 2; }
      }
    }
    addRing(sx, sy, 26, 1500, 0.5, [0.55, 0.95, 1]);
    addRing(sx, sy, 20, 900, 0.7, [0.3, 0.6, 1]);
    burst(sx, sy, { n: 200, spd: 880, life: 0.55, hue: 0.55, size: 4 });
    S.pulses.push({ x: sx, y: sy, t: 0.18, max: 0.18 });
    S.flash = Math.max(S.flash, 0.4);
    S.trauma = Math.min(1, S.trauma + 0.45);
    S.hitStop = Math.max(S.hitStop, 0.055);
    S.aber = Math.max(S.aber, 0.01);
    A.nova();
    if (S.tut.active && S.tut.step === 3) tutAdvance(4);
    if (upgCount('micro')) spawnBH(mouse.wx, mouse.wy, true);
    if (upgCount('dilat')) { S.slowT = 2.5; S.tsTarget = 0.45; A.setSlow(0.75); }
  }

  function spawnBH(x, y, micro) {
    S.bhs.push({ x, y, rs: micro ? 10 : 17, rs0: micro ? 10 : 17, eaten: 0, life: micro ? 2.6 : TUNE.bhLife, t: 0, micro, seed: M.range(0, 100) });
    addRing(x, y, micro ? 60 : 160, -180, 0.8, [1, 0.6, 0.3]);
    if (!micro) { S.trauma = Math.min(1, S.trauma + 0.4); S.flash = Math.max(S.flash, 0.25); }
  }

  function bhStep(h) {
    for (let i = S.bhs.length - 1; i >= 0; i--) {
      const b = S.bhs[i];
      b.t += h;
      b.life -= h;
      b.rs = Math.min(46, b.rs0 + b.eaten * 1.15);
      const pull = (b.micro ? 8e6 : TUNE.bhPull * (0.6 + b.rs / 40));
      for (const e of Ent.list) {
        if (!e.alive) continue;
        const dx = b.x - e.x, dy = b.y - e.y;
        const d2 = dx * dx + dy * dy;
        const dd = Math.sqrt(d2) || 1;
        const a = Math.min(4200, pull / (d2 + TUNE.bhSoft)) * DEFS[e.type].grav;
        e.vx += (dx / dd) * a * h;
        e.vy += (dy / dd) * a * h;
        if (dd < b.rs + e.r * 0.35 && e.type !== T.PICKUP) {
          b.eaten += e.mass;
          kill(e, b.x, b.y, true);
        }
      }
      // pull on ship
      if (S.state === ST.PLAYING) {
        const dx = b.x - S.ship.x, dy = b.y - S.ship.y;
        const d2 = dx * dx + dy * dy;
        const dd = Math.sqrt(d2) || 1;
        const a = Math.min(3000, pull / (d2 + TUNE.bhSoft)) * 0.55;
        S.ship.vx += (dx / dd) * a * h;
        S.ship.vy += (dy / dd) * a * h;
        if (dd < b.rs + TUNE.shipR) {
          playerHit(null);
          const k = 900;
          S.ship.vx = (-dx / dd) * k;
          S.ship.vy = (-dy / dd) * k;
        }
      }
      if (b.life <= 0) {
        S.bhs.splice(i, 1);
        if (!b.micro) {
          // collapse shockwave
          for (const e of Ent.list) {
            if (!e.alive) continue;
            const dd = M.dist(e.x, e.y, b.x, b.y);
            if (dd < 720) {
              const k = 1400 * (1 - dd / 720) * DEFS[e.type].grav;
              e.vx += ((e.x - b.x) / (dd || 1)) * k;
              e.vy += ((e.y - b.y) / (dd || 1)) * k;
              if (dd < 400 && Ent.isEnemy(e)) damage(e, 26, e.x, e.y);
            }
          }
          const ds = M.dist(S.ship.x, S.ship.y, b.x, b.y);
          if (ds < 720 && S.state === ST.PLAYING) {
            const k = 1000 * (1 - ds / 720);
            S.ship.vx += ((S.ship.x - b.x) / (ds || 1)) * k;
            S.ship.vy += ((S.ship.y - b.y) / (ds || 1)) * k;
          }
          addRing(b.x, b.y, 30, 1800, 0.8, [1, 0.7, 0.4]);
          addRing(b.x, b.y, 20, 1100, 1.1, [0.6, 0.7, 1]);
          burst(b.x, b.y, { n: 300, spd: 1000, life: 0.8, hue: 0.08, size: 4.5 });
          S.flash = Math.max(S.flash, 0.5);
          S.trauma = 1;
          S.hitStop = Math.max(S.hitStop, 0.07);
          A.collapse();
        } else {
          burst(b.x, b.y, { n: 60, spd: 500, life: 0.4, hue: 0.6, size: 3 });
          addRing(b.x, b.y, 20, 700, 0.4, [0.6, 0.7, 1]);
        }
      }
    }
    // rumble level
    let lvl = 0;
    for (const b of S.bhs) {
      if (b.micro) continue;
      const dd = M.dist(b.x, b.y, S.ship.x, S.ship.y);
      lvl = Math.max(lvl, (1 - Math.min(1, dd / 1000)) * Math.min(1, b.rs / 24));
    }
    A.bhSet(lvl);
  }

  // ---------- physics step ----------
  function tractorStep(h) {
    const playing = S.state === ST.PLAYING;
    const inMenu = S.state === ST.MENU;
    let active = mouse.down && (playing || inMenu) && !S.sputter;
    if (playing) {
      if (active) {
        S.energy -= TUNE.drain * h;
        S.regenWait = TUNE.regenDelay;
        if (S.energy <= 0) { S.energy = 0; S.sputter = true; active = false; }
      } else {
        S.regenWait -= h;
        if (S.regenWait <= 0) S.energy = Math.min(TUNE.energyMax, S.energy + regenCur() * h);
        if (S.sputter && S.energy > 18) S.sputter = false;
      }
    }
    S.tractorOn = active;
    if (!active) { S.tractorLoad = 0; return; }
    const Rr = tractorR(), P = tractorP();
    const tx = mouse.wx, ty = mouse.wy;
    let load = 0;
    for (const e of Ent.list) {
      if (!e.alive || e.type === T.PICKUP) continue;
      const dx = tx - e.x, dy = ty - e.y;
      const dd = Math.hypot(dx, dy);
      if (dd > Rr) continue;
      const nx = dx / (dd || 1), ny = dy / (dd || 1);
      const fall = M.smooth01(1 - dd / Rr);
      const a = P * fall * DEFS[e.type].grav;
      e.vx += (nx * a - ny * a * TUNE.swirl) * h;
      e.vy += (ny * a + nx * a * TUNE.swirl) * h;
      if (dd < 120) {
        const vr = e.vx * nx + e.vy * ny;
        if (vr > 0) {
          const k = Math.min(1, 3.2 * h);
          e.vx -= nx * vr * k;
          e.vy -= ny * vr * k;
        }
      }
      load += e.mass;
      if (M.chance(0.02)) burst(e.x, e.y, { n: 1, spd: 60, life: 0.3, hue: 0.52, size: 2 });
    }
    S.tractorLoad = Math.min(1, load / 18);
  }

  function shipStep(h) {
    const sh = S.ship;
    if (sh.inv > 0) sh.inv -= h;
    let ax = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    let ay = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
    if (AUTO && S.state === ST.PLAYING) {
      const b = S.bot;
      const tx = Math.cos(b.t * 0.5) * 500, ty = Math.sin(b.t * 0.5) * 300;
      ax = M.clamp((tx - sh.x) / 120, -1, 1);
      ay = M.clamp((ty - sh.y) / 120, -1, 1);
    }
    const al = Math.hypot(ax, ay);
    if (al > 0) {
      ax /= al; ay /= al;
      sh.vx += ax * TUNE.shipAcc * h;
      sh.vy += ay * TUNE.shipAcc * h;
      sh.thrust = 1;
      if (M.chance(0.9)) {
        burst(sh.x - ax * 20, sh.y - ay * 20, {
          n: 3, spd: 150, life: 0.55, hue: 0.55, size: 3.6,
          ang: Math.atan2(-ay, -ax), cone: 0.7, vx: sh.vx * 0.3, vy: sh.vy * 0.3,
        });
      }
    } else sh.thrust = 0;
    const dmp = Math.exp(-h * TUNE.shipDamp);
    sh.vx *= dmp;
    sh.vy *= dmp;
    sh.x += sh.vx * h;
    sh.y += sh.vy * h;
    // walls
    const r = TUNE.shipR;
    if (sh.x < -WORLD.hw + r) { sh.x = -WORLD.hw + r; sh.vx *= -0.45; }
    if (sh.x > WORLD.hw - r) { sh.x = WORLD.hw - r; sh.vx *= -0.45; }
    if (sh.y < -WORLD.hh + r) { sh.y = -WORLD.hh + r; sh.vy *= -0.45; }
    if (sh.y > WORLD.hh - r) { sh.y = WORLD.hh - r; sh.vy *= -0.45; }
    const sp = Math.hypot(sh.vx, sh.vy);
    if (sp > 50) sh.angle = Math.atan2(sh.vy, sh.vx);
    // persistent wake so the eye can track the ship through the deformed grid
    if (sp > 90 && M.chance(0.85)) {
      burst(sh.x - (sh.vx / sp) * 18, sh.y - (sh.vy / sp) * 18, {
        n: 2, spd: 36, life: 0.7, hue: 0.54, size: 3.2,
        vx: -sh.vx * 0.12, vy: -sh.vy * 0.12,
      });
    }
  }

  function wallsFor(e) {
    let hitv = 0, hx = e.x, hy = e.y;
    if (e.x < -WORLD.hw + e.r) { e.x = -WORLD.hw + e.r; if (e.vx < 0) { hitv = -e.vx; e.vx *= -0.62; hx = -WORLD.hw; } }
    if (e.x > WORLD.hw - e.r) { e.x = WORLD.hw - e.r; if (e.vx > 0) { hitv = e.vx; e.vx *= -0.62; hx = WORLD.hw; } }
    if (e.y < -WORLD.hh + e.r) { e.y = -WORLD.hh + e.r; if (e.vy < 0) { hitv = Math.max(hitv, -e.vy); e.vy *= -0.62; hy = -WORLD.hh; } }
    if (e.y > WORLD.hh - e.r) { e.y = WORLD.hh - e.r; if (e.vy > 0) { hitv = Math.max(hitv, e.vy); e.vy *= -0.62; hy = WORLD.hh; } }
    if (hitv > TUNE.wallThr) {
      burst(hx, hy, { n: 14, spd: 300, life: 0.4, hue: 0.58, size: 3 });
      addRing(hx, hy, 14, 400, 0.3, [0.5, 0.8, 1]);
      A.impact(Math.min(1, hitv / 1200));
      damage(e, (hitv - TUNE.wallThr) * TUNE.wallK * DEFS[e.type].armor * 2, hx, hy);
    }
  }

  function collisions() {
    const arr = [];
    for (const e of Ent.list) if (e.alive && e.type !== T.PICKUP) arr.push(e);
    for (let i = 0; i < arr.length; i++) {
      const a = arr[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < arr.length; j++) {
        const b = arr[j];
        if (!b.alive || !a.alive) break;
        if (!b.alive) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const rr = a.r + b.r;
        if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const dd = Math.sqrt(d2);
        const nx = dx / dd, ny = dy / dd;
        const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        const overlap = rr - dd;
        const tm = a.mass + b.mass;
        a.x -= nx * overlap * (b.mass / tm);
        a.y -= ny * overlap * (b.mass / tm);
        b.x += nx * overlap * (a.mass / tm);
        b.y += ny * overlap * (a.mass / tm);
        if (rv < 0) {
          const rest = 0.85;
          const imp = (-(1 + rest) * rv) / (1 / a.mass + 1 / b.mass);
          a.vx -= (nx * imp) / a.mass;
          a.vy -= (ny * imp) / a.mass;
          b.vx += (nx * imp) / b.mass;
          b.vy += (ny * imp) / b.mass;
          const closing = -rv;
          if (closing > TUNE.impactThr) {
            const cx = a.x + nx * a.r, cy = a.y + ny * a.r;
            const base = (closing - TUNE.impactThr) * TUNE.impactK;
            const ee = Ent.isEnemy(a) && Ent.isEnemy(b) ? 0.75 : 1;
            const dmgA = base * Math.pow(b.mass, 0.55) * DEFS[b.type].dmgMul * ee;
            const dmgB = base * Math.pow(a.mass, 0.55) * DEFS[a.type].dmgMul * ee;
            if (a.fxCd <= 0 || b.fxCd <= 0) {
              a.fxCd = b.fxCd = 0.14;
              burst(cx, cy, { n: Math.min(20, 4 + closing * 0.015), spd: 220 + closing * 0.25, life: 0.32, hue: 0.13, size: 2.6 });
              A.impact(Math.min(1, closing / 950));
            }
            damage(a, dmgA, cx, cy);
            damage(b, dmgB, cx, cy);
          }
        }
      }
    }
  }

  function entitiesStep(h) {
    const ctx = {
      ship: S.ship,
      time: S.elapsed,
      diff: earlyDiff(),
      spawnMinion(t) {
        for (let i = 0; i < 2; i++) {
          const c = Ent.alloc(T.CHASER, t.x + M.range(-70, 70), t.y + M.range(-70, 70));
          if (c) burst(c.x, c.y, { n: 10, spd: 200, life: 0.4, hue: 0.95, size: 2.5 });
        }
      },
    };
    const playing = S.state === ST.PLAYING || S.state === ST.DYING;
    for (const e of Ent.list) {
      if (!e.alive) continue;
      if (e.fxCd > 0) e.fxCd -= h;
      if (Ent.isEnemy(e) || e.type === T.PICKUP) {
        if (playing) Ent.steer(e, h, ctx);
      } else {
        e.angle += e.spin * 0.5 * h;
      }
      e.x += e.vx * h;
      e.y += e.vy * h;
      wallsFor(e);
      if (!e.alive) continue;
      // ship interactions
      if (S.state === ST.PLAYING) {
        const dd = M.dist(e.x, e.y, S.ship.x, S.ship.y);
        if (e.type === T.PICKUP) {
          if (dd < e.r + TUNE.shipR + 6) {
            if (S.shields < S.maxShields) { S.shields++; addText(e.x, e.y - 20, 'ESCUDO +1', '#5cffb0', 17, 1.2); }
            else { S.score += 250; addText(e.x, e.y - 20, '+250', '#5cffb0', 14, 1); }
            A.pickup();
            Ent.release(e);
            continue;
          }
          if (e.life <= 0) { Ent.release(e); continue; }
        } else if (DEFS[e.type].contact && dd < e.r + TUNE.shipR) {
          playerHit(e);
        }
      }
      // enemy motion trail
      if (Ent.isEnemy(e) && M.chance(0.10)) {
        burst(e.x, e.y, { n: 1, spd: 20, life: 0.3, hue: DEFS[e.type].hue, size: 2 });
      }
    }
  }

  function step(h) {
    S.elapsed += h;
    // screen fx decay in world time (freezes on pause, lingers through hit-stop)
    S.trauma = Math.max(0, S.trauma - h * 1.5);
    S.flash *= Math.exp(-h * 7);
    S.aber = Math.max(0.0016, S.aber * Math.exp(-h * 4));
    if (S.state === ST.PLAYING) {
      S.runTime += h;
      directorStep(h);
      if (AUTO) botStep(h);
    }
    if (S.state === ST.PLAYING || S.state === ST.DYING) {
      if (S.state === ST.PLAYING) shipStep(h);
      // nova recharge
      if (S.nova.charges < S.nova.max) {
        S.nova.cd -= h;
        if (S.nova.cd <= 0) {
          S.nova.charges++;
          if (S.nova.charges < S.nova.max) S.nova.cd = novaCdCur();
          addText(S.ship.x, S.ship.y + 34, 'NOVA PRONTA', '#8fd8ff', 12, 0.8);
        }
      }
      // combo decay
      if (S.comboT > 0) {
        S.comboT -= h;
        if (S.comboT <= 0) S.combo = 0;
      }
    }
    tractorStep(h);
    tutorialStep(h);
    entitiesStep(h);
    collisions();
    bhStep(h);
    // pulses/rings/texts
    for (let i = S.pulses.length - 1; i >= 0; i--) {
      S.pulses[i].t -= h;
      if (S.pulses[i].t <= 0) S.pulses.splice(i, 1);
    }
    for (let i = S.rings.length - 1; i >= 0; i--) {
      const r = S.rings[i];
      r.t += h;
      r.r += r.vr * h;
      if (r.t > r.life) S.rings.splice(i, 1);
    }
    for (let i = S.texts.length - 1; i >= 0; i--) {
      const tx = S.texts[i];
      tx.t += h;
      tx.y -= 26 * h;
      if (tx.t > tx.life) S.texts.splice(i, 1);
    }
    if (S.state === ST.DYING) {
      S.dying -= h;
      if (S.dying <= 0) gameOver();
    }
  }

  function botStep(h) {
    const b = S.bot;
    b.t += h;
    b.novaT -= h;
    // Cursor orbits the ship; minimal aim assist (validation only): bias the
    // orbit toward the nearest enemy, like a human aiming the tractor.
    let tx = S.ship.x, ty = S.ship.y, td = 900;
    for (const e of Ent.list) {
      if (!e.alive || !Ent.isEnemy(e)) continue;
      const dd = M.dist(e.x, e.y, S.ship.x, S.ship.y);
      if (dd < td) { td = dd; tx = e.x; ty = e.y; }
    }
    const orbitR = td < 900 ? 110 : 300;
    mouse.wx = tx + Math.cos(b.t * 1.15) * orbitR;
    mouse.wy = ty + Math.sin(b.t * 1.15) * orbitR;
    mouse.down = Math.sin(b.t * 1.6) > -0.35;
    // Minimal bot adjustment for validation: perform the tutorial nova step.
    if (S.tut.active && S.tut.step === 3 && S.nova.charges > 0 && b.novaT <= 0) {
      fireNova();
      b.novaT = 3;
    }
    if (b.novaT <= 0 && S.nova.charges > 0) {
      let near = 0;
      for (const e of Ent.list) {
        if (e.alive && Ent.isEnemy(e) && M.dist(e.x, e.y, S.ship.x, S.ship.y) < 420) near++;
      }
      if (near >= 3) { fireNova(); b.novaT = 3; }
    }
  }

  // ---------- render ----------
  const massArr = new Float32Array(64);
  const bhArr = new Float32Array(16);
  let pLast = 0;

  function buildMasses() {
    let n = 0;
    const put = (x, y, s, soft) => {
      if (n >= 16) return;
      const o = n * 4;
      massArr[o] = x; massArr[o + 1] = y; massArr[o + 2] = s; massArr[o + 3] = soft;
      n++;
    };
    for (const b of S.bhs) put(b.x, b.y, (b.micro ? 1.4e6 : 3.4e6) * (0.5 + b.rs / 30), 1500);
    for (const p of S.pulses) put(p.x, p.y, -2.8e6 * (p.t / p.max), 9000);
    if (S.tractorOn) put(mouse.wx, mouse.wy, 6.5e5 * Math.pow(1.15, upgCount('forca')), 2600);
    if (S.state === ST.PLAYING || S.state === ST.DYING) put(S.ship.x, S.ship.y, 7e4, 3000);
    for (const e of Ent.list) {
      if (!e.alive) continue;
      if (e.type === T.TITAN) put(e.x, e.y, 5e5, 4000);
      else if (e.type === T.HEAVY) put(e.x, e.y, 1.5e5, 3500);
    }
    return n;
  }

  function render(t, dt) {
    const vh = viewH();
    const aspect = cssW / cssH;
    const vw = vh * aspect;
    // camera follows ship (or drifts on menu)
    let tx = 0, ty = 0;
    if (S.state === ST.MENU) {
      tx = Math.cos(t * 0.05) * 140;
      ty = Math.sin(t * 0.04) * 90;
    } else {
      tx = S.ship.x + (mouse.wx - S.ship.x) * 0.22;
      ty = S.ship.y + (mouse.wy - S.ship.y) * 0.22;
    }
    const mx = Math.max(0, WORLD.hw - vw / 2 + 40);
    const my = Math.max(0, WORLD.hh - vh / 2 + 40);
    S.cam.x = M.dampf(S.cam.x, M.clamp(tx, -mx, mx), 5, dt);
    S.cam.y = M.dampf(S.cam.y, M.clamp(ty, -my, my), 5, dt);
    const shake = S.trauma * S.trauma * 26;
    S.camR.x = S.cam.x + M.noise1(t * 13) * shake;
    S.camR.y = S.cam.y + M.noise1(t * 11 + 50) * shake;
    updateCursorWorld();

    const camScale = new Float32Array([S.camR.x, S.camR.y, 2 / vw, -2 / vh]);
    const pxU = cvs.height / vh;

    // particles advance by simulated time elapsed since last presented frame
    let pd = S.elapsed - pLast;
    if (pd < 0) pd = 0;
    pLast = S.elapsed;
    pd = Math.min(pd, 0.8);
    const nMass = buildMasses();
    const sub = Math.max(1, Math.ceil(pd / (1 / 40)));
    for (let i = 0; i < sub; i++) {
      dust.update(pd / sub, massArr, nMass, t);
      sparks.update(pd / sub, massArr, nMass, t);
    }

    R.begin();
    const add = R.add, alpha = R.alpha;

    // telegraphs
    for (const tg of S.dir.tele) {
      const pu = 0.5 + 0.5 * Math.sin(t * 20);
      const sc = (tg.big ? 90 : 46) * (0.4 + tg.t * 0.7);
      R.inst(add, tg.x, tg.y, sc, 0, 1, 0.25, 0.35, 1, SHAPE.RING, 0.8, 0, 0.5 + 0.4 * pu);
      R.inst(add, tg.x, tg.y, sc * 0.5, 0, 1, 0.3, 0.35, 0.8, SHAPE.GLOW, 0, 0, 0.6);
    }

    // entities
    for (const e of Ent.list) {
      if (!e.alive) continue;
      const d = DEFS[e.type];
      let cr = d.col[0], cg = d.col[1], cb = d.col[2];
      const vScale = { [T.CHASER]: 1.62, [T.SPEEDER]: 1.55, [T.SPLITTER]: 1.5, [T.SMALL]: 1.75,
        [T.HEAVY]: 1.45, [T.TITAN]: 1.35, [T.AST]: 1.55, [T.FRAG]: 1.65, [T.PICKUP]: 1.45 }[e.type] || 1.35;
      let sc = e.r * vScale * e.scaleMul;
      if (e.type === T.HEAVY || e.type === T.TITAN) {
        const hpf = e.hp / e.maxhp;
        cr *= 0.5 + 0.5 * hpf + 0.5 * (1 - hpf);
        cg *= 0.4 + 0.6 * hpf;
        cb *= 0.4 + 0.6 * hpf;
      }
      R.inst(add, e.x, e.y, sc, e.angle, cr, cg, cb, d.glow, d.shape, Math.min(1, e.flash), e.seed, 1);
      if (e.type === T.TITAN) {
        R.inst(add, e.x, e.y, sc * 0.55, -e.angle * 1.5, 1, 0.5, 0.55, 0.8, SHAPE.HEX, 0, e.seed, 0.7);
        R.inst(add, e.x, e.y, sc * 2.2, 0, 1, 0.2, 0.3, 0.5, SHAPE.GLOW, 0, 0, 0.5);
      }
      if (e.type === T.PICKUP) {
        R.inst(add, e.x, e.y, sc * 2.6, 0, 0.25, 1, 0.6, 1, SHAPE.GLOW, 0, 0, 0.8);
      }
      if (e.type === T.SPEEDER && e.st === 1) {
        R.inst(add, e.x, e.y, sc * 2.4, e.angle, 1, 0.8, 0.3, 0.6, SHAPE.GLOW, 0, 0, 0.5);
      }
    }

    // ship
    if (S.state === ST.PLAYING || S.state === ST.PAUSE || S.state === ST.UPGRADE) {
      const sh = S.ship;
      const blink = sh.inv > 0 ? (Math.sin(t * 34) > 0 ? 1 : 0.45) : 1;
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);
      R.inst(add, sh.x, sh.y, 46, 0, 0.15, 0.70, 1, 1.0, SHAPE.GLOW, 0, 0, 0.30 * blink);
      R.inst(add, sh.x, sh.y, 38 + pulse * 6, 0, 0.35, 0.90, 1, 1.0, SHAPE.RING, 0.90, 0, (0.34 + pulse * 0.24) * blink);
      R.inst(add, sh.x, sh.y, 28, sh.angle, 0.30, 0.92, 1, 1.9, SHAPE.TRI, 0, 0, blink);
      R.inst(add, sh.x, sh.y, 13, sh.angle, 0.75, 0.98, 1, 1.8, SHAPE.TRI, 0, 0, blink);
      const shf = S.shields / Math.max(1, S.maxShields);
      R.inst(add, sh.x, sh.y, 34, t * 0.8, 0.3 + 0.7 * (1 - shf), 0.5 + 0.4 * shf, 1, 0.9, SHAPE.RING, 0.85, 0, 0.30 + 0.12 * Math.sin(t * 3));
    }

    // tractor field + cursor
    if (S.tractorOn) {
      R.inst(add, mouse.wx, mouse.wy, tractorR(), t * 0.4, 0.35, 0.8, 1, 0.5, SHAPE.RING, 0.92, 0, 0.10);
      R.inst(add, mouse.wx, mouse.wy, 34, 0, 0.4, 0.85, 1, 1.2, SHAPE.GLOW, 0, 0, 0.8);
    }

    // shock rings
    for (const r of S.rings) {
      const lf = 1 - r.t / r.life;
      R.inst(add, r.x, r.y, Math.max(4, r.r), 0, r.col[0], r.col[1], r.col[2], 1, SHAPE.RING, 0.9, 0, lf * lf * 0.9);
    }

    // black holes
    let nbh = 0;
    for (const b of S.bhs) {
      R.inst(add, b.x, b.y, b.rs * 7, 0, 1, 0.45, 0.18, 0.8, SHAPE.GLOW, 0, 0, 0.5);
      R.inst(alpha, b.x, b.y, b.rs * 1.62, t * (b.micro ? 3 : 1.2), 0, 0, 0, 1, SHAPE.CORE, 0, b.seed + t, 1);
      // accretion spiral sparks
      if (S.wdtFrame > 0 && M.chance(0.7)) {
        const an = M.range(0, M.TAU);
        const rr = b.rs * M.range(2.2, 3.4);
        burst(b.x + Math.cos(an) * rr, b.y + Math.sin(an) * rr, {
          n: 2, spd: rr * 2.4, life: 0.6, hue: 0.09, size: 2.6,
          ang: an + Math.PI * 0.62, cone: 0.3,
        });
      }
      if (nbh < 4) {
        const cx = (b.x - S.camR.x) * camScale[2] * 0.5 + 0.5;
        const cy = (b.y - S.camR.y) * camScale[3] * 0.5 + 0.5;
        const o = nbh * 4;
        bhArr[o] = cx;
        bhArr[o + 1] = cy;
        bhArr[o + 2] = (b.rs * 2.4) / vh;
        bhArr[o + 3] = b.micro ? 0.55 : Math.min(1, 0.5 + b.rs / 40);
        nbh++;
      }
    }

    const lowT = (S.state === ST.PLAYING || S.state === ST.DYING) && S.shields <= 0 ? 1 : (S.shields === 1 ? 0.4 : 0);
    S.lowLerp = M.dampf(S.lowLerp, lowT, 5, dt);

    R.render({
      time: t,
      camX: S.camR.x, camY: S.camR.y,
      camScale, pxU,
      hue: 0.52 + S.wave * 0.021,
      energy: Math.min(1, S.wave * 0.08),
      gridAlpha: S.state === ST.MENU ? 0.8 : 1,
      masses: massArr, nMass,
      dust, sparks,
      aber: S.aber, flash: S.flash, low: S.lowLerp,
      expo: 1.06,
      bh: bhArr, nbh,
    });
  }

  // ---------- HUD ----------
  function drawHUD(t) {
    const c = uictx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssW, cssH);
    const inGame = S.state === ST.PLAYING || S.state === ST.DYING || S.state === ST.UPGRADE || S.state === ST.PAUSE;

    // arena border
    {
      const [x0, y0] = w2s(-WORLD.hw, -WORLD.hh);
      const [x1, y1] = w2s(WORLD.hw, WORLD.hh);
      c.strokeStyle = 'rgba(90,160,255,0.20)';
      c.lineWidth = 2;
      c.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }

    // world-anchored floating texts
    for (const tx of S.texts) {
      const lf = 1 - tx.t / tx.life;
      const [sx, sy] = w2s(tx.x, tx.y);
      c.globalAlpha = Math.min(1, lf * 2);
      c.fillStyle = tx.col;
      c.font = '700 ' + tx.size + 'px Rajdhani, sans-serif';
      c.textAlign = 'center';
      c.fillText(tx.str, sx, sy);
    }
    c.globalAlpha = 1;

    if (inGame) {
      const pad = 18;
      const panel = (x, y, w, h) => {
        c.fillStyle = 'rgba(4,10,24,0.55)';
        c.strokeStyle = 'rgba(110,200,255,0.28)';
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(x, y, w, h, 10);
        c.fill();
        c.stroke();
      };
      panel(10, 10, 238, 166);
      panel(10, cssH - 76, 300, 66);
      panel(cssW - 176, cssH - 76, 166, 66);
      // score
      c.textAlign = 'left';
      c.fillStyle = '#dff4ff';
      c.font = '700 34px Orbitron, Rajdhani, sans-serif';
      c.shadowColor = 'rgba(90,220,255,0.8)';
      c.shadowBlur = 14;
      c.fillText(M.fmt(S.score), pad, 46);
      c.shadowBlur = 0;
      c.font = '600 13px Rajdhani, sans-serif';
      c.fillStyle = 'rgba(160,200,235,0.75)';
      c.fillText('RECORDE ' + M.fmt(S.hi), pad, 66);
      // combo
      if (S.combo > 1) {
        const mult = (1 + S.combo * 0.08).toFixed(2);
        c.fillStyle = '#ffd76b';
        c.font = '700 22px Orbitron, sans-serif';
        c.fillText('×' + mult, pad, 96);
        c.fillStyle = 'rgba(255,215,107,0.25)';
        c.fillRect(pad, 104, 110, 4);
        c.fillStyle = '#ffd76b';
        c.fillRect(pad, 104, (110 * S.comboT) / TUNE.comboWindow, 4);
        c.font = '600 12px Rajdhani, sans-serif';
        c.fillStyle = 'rgba(255,215,107,0.8)';
        c.fillText(S.combo + ' CORRENTE', pad + 78, 98);
      }
      // shields
      c.textAlign = 'left';
      c.font = '700 12px Rajdhani, sans-serif';
      c.fillStyle = 'rgba(170,220,250,0.9)';
      c.fillText('ESCUDOS', pad, 126);
      for (let i = 0; i < S.maxShields; i++) {
        const x = pad + 15 + i * 38, y = 150;
        const on = i < S.shields;
        c.save();
        c.translate(x, y);
        c.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * M.TAU - Math.PI / 2;
          const rr = 14;
          k === 0 ? c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr) : c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        c.closePath();
        if (on) {
          const pulse = S.shields === 1 ? 0.6 + 0.4 * Math.sin(t * 7) : 1;
          c.fillStyle = S.shields === 1 ? 'rgba(255,80,90,' + 0.8 * pulse + ')' : 'rgba(80,230,255,0.85)';
          c.fill();
          c.shadowColor = S.shields === 1 ? 'rgba(255,60,80,1)' : 'rgba(80,230,255,1)';
          c.shadowBlur = 10;
          c.fill();
          c.shadowBlur = 0;
        } else {
          c.strokeStyle = 'rgba(120,160,200,0.4)';
          c.lineWidth = 1.5;
          c.stroke();
        }
        c.restore();
      }
      if (S.graceShields > 0) {
        const gx = pad + 15 + S.maxShields * 38 + 8;
        c.font = '700 11px Rajdhani, sans-serif';
        c.fillStyle = 'rgba(191,252,255,0.95)';
        c.fillText('TREINO', gx - 12, 126);
        for (let i = 0; i < S.graceShields; i++) {
          c.save();
          c.translate(gx + i * 24, 150);
          c.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * M.TAU - Math.PI / 2;
            k === 0 ? c.moveTo(Math.cos(a) * 9, Math.sin(a) * 9) : c.lineTo(Math.cos(a) * 9, Math.sin(a) * 9);
          }
          c.closePath();
          c.fillStyle = 'rgba(220,255,255,0.92)';
          c.shadowColor = 'rgba(160,240,255,1)';
          c.shadowBlur = 9;
          c.fill();
          c.restore();
        }
      }
      // wave (top-right)
      c.textAlign = 'right';
      c.fillStyle = '#dff4ff';
      c.font = '700 24px Orbitron, sans-serif';
      c.fillText('ONDA ' + S.wave, cssW - pad, 42);
      const rem = Ent.countEnemies() + S.dir.tele.length + Math.max(0, Math.ceil(S.dir.budget / 2.6));
      c.font = '600 13px Rajdhani, sans-serif';
      c.fillStyle = 'rgba(160,200,235,0.75)';
      c.fillText(S.dir.budget > 0 || Ent.countEnemies() > 0 ? '~' + rem + ' hostis' : 'limpando…', cssW - pad, 62);
      // energy bar (bottom-left)
      const ew = 262, ex = pad, ey = cssH - 36;
      c.textAlign = 'left';
      c.font = '700 14px Rajdhani, sans-serif';
      c.fillStyle = S.sputter ? 'rgba(255,110,110,0.98)' : 'rgba(180,230,255,0.95)';
      c.fillText('ENERGIA DO TRATOR' + (S.sputter ? ' — SOBRECARREGADO' : ''), ex, ey - 10);
      c.fillStyle = 'rgba(90,150,210,0.30)';
      c.fillRect(ex, ey, ew, 13);
      const ef = S.energy / TUNE.energyMax;
      c.fillStyle = S.sputter ? '#ff5a5a' : (ef < 0.25 ? '#ffb84d' : '#59d8ff');
      c.fillRect(ex, ey, ew * ef, 13);
      c.strokeStyle = 'rgba(180,235,255,0.65)';
      c.lineWidth = 1;
      c.strokeRect(ex, ey, ew, 13);
      for (let i = 1; i < 4; i++) {
        c.beginPath();
        c.moveTo(ex + (ew * i) / 4, ey);
        c.lineTo(ex + (ew * i) / 4, ey + 13);
        c.stroke();
      }
      c.textAlign = 'right';
      c.font = '700 15px Rajdhani, sans-serif';
      c.fillStyle = '#eaf7ff';
      c.fillText(Math.round(ef * 100) + '%', ex + ew, ey - 10);
      // nova charges (bottom-right)
      c.textAlign = 'right';
      c.fillStyle = 'rgba(140,200,240,0.8)';
      c.font = '700 14px Rajdhani, sans-serif';
      c.fillStyle = 'rgba(180,230,255,0.95)';
      c.fillText('NOVA — ESPAÇO', cssW - pad, cssH - 46);
      for (let i = 0; i < S.nova.max; i++) {
        const x = cssW - pad - 13 - (S.nova.max - 1 - i) * 34, y = cssH - 24;
        c.save();
        c.translate(x, y);
        c.rotate(Math.PI / 4);
        if (i < S.nova.charges) {
          c.fillStyle = '#8fd8ff';
          c.shadowColor = 'rgba(120,220,255,1)';
          c.shadowBlur = 8;
          c.fillRect(-9, -9, 18, 18);
        } else {
          c.strokeStyle = 'rgba(120,170,220,0.5)';
          c.lineWidth = 1.5;
          c.strokeRect(-9, -9, 18, 18);
          if (i === S.nova.charges) {
            const f = 1 - S.nova.cd / novaCdCur();
            c.fillStyle = 'rgba(120,200,255,0.4)';
            c.fillRect(-9, 9 - 18 * f, 18, 18 * f);
          }
        }
        c.restore();
      }
      // titan hp bar
      for (const e of Ent.list) {
        if (e.alive && e.type === T.TITAN) {
          const bw = cssW * 0.36;
          c.textAlign = 'center';
          c.fillStyle = 'rgba(255,110,130,0.9)';
          c.font = '700 13px Orbitron, sans-serif';
          c.fillText('T I T Ã', cssW / 2, 30);
          c.fillStyle = 'rgba(255,80,100,0.2)';
          c.fillRect(cssW / 2 - bw / 2, 38, bw, 5);
          c.fillStyle = '#ff5064';
          c.fillRect(cssW / 2 - bw / 2, 38, bw * (e.hp / e.maxhp), 5);
          break;
        }
      }
      // tutorial card (fase 1): one action at a time, target highlighted in-world
      if (S.state === ST.PLAYING && (S.tut.active || S.tut.doneT > 0)) {
        if (S.tut.active && S.tut.step >= 1 && S.tut.step <= 2) {
          let target = null, td = 1e9;
          const anyEnemy = Ent.countEnemies() > 0;
          for (const e of Ent.list) {
            if (!e.alive) continue;
            const wanted = (S.tut.step === 2 && anyEnemy)
              ? Ent.isEnemy(e)
              : (e.type === T.AST || e.type === T.FRAG);
            if (!wanted) continue;
            const dd = M.dist(e.x, e.y, S.ship.x, S.ship.y);
            if (dd < td) { td = dd; target = e; }
          }
          if (target) {
            const [tx, ty] = w2s(target.x, target.y);
            const rr = (target.r * 2.1 + 10 + Math.sin(t * 5) * 4) * scCss();
            c.strokeStyle = Ent.isEnemy(target) ? 'rgba(255,90,120,0.95)' : 'rgba(255,190,90,0.98)';
            c.lineWidth = 2.5;
            c.setLineDash([8, 6]);
            c.beginPath();
            c.arc(tx, ty, rr, t * 1.5, t * 1.5 + M.TAU);
            c.stroke();
            c.setLineDash([]);
            c.textAlign = 'center';
            c.font = '700 12px Rajdhani, sans-serif';
            c.fillStyle = Ent.isEnemy(target) ? '#ffb3c2' : '#ffd9a0';
            c.fillText(Ent.isEnemy(target) ? 'INIMIGO' : 'ASTEROIDE — SUA MUNIÇÃO', tx, ty - rr - 8);
          }
        }
        const tw = Math.min(560, cssW - 40), th = 68;
        const tx0 = (cssW - tw) / 2, ty0 = cssH - th - 18;
        panel(tx0, ty0, tw, th);
        c.textAlign = 'center';
        if (S.tut.active) {
          const [title, sub] = TUT_STEPS[S.tut.step];
          c.font = '800 21px Orbitron, Rajdhani, sans-serif';
          c.fillStyle = '#eaf7ff';
          c.shadowColor = 'rgba(90,220,255,0.85)';
          c.shadowBlur = 12;
          c.fillText(title, cssW / 2, ty0 + 29);
          c.shadowBlur = 0;
          c.font = '600 15px Rajdhani, sans-serif';
          c.fillStyle = 'rgba(190,225,250,0.92)';
          c.fillText(sub, cssW / 2, ty0 + 51);
          for (let i = 0; i < TUT_STEPS.length; i++) {
            c.beginPath();
            c.arc(cssW / 2 - 33 + i * 22, ty0 + th - 9, 4, 0, M.TAU);
            c.fillStyle = i < S.tut.step ? '#7dffca' : i === S.tut.step ? '#59d8ff' : 'rgba(140,180,220,0.35)';
            c.fill();
          }
        } else {
          c.font = '800 20px Orbitron, Rajdhani, sans-serif';
          c.fillStyle = '#7dffca';
          c.fillText('CAMPO LIBERADO', cssW / 2, ty0 + 32);
          c.font = '600 15px Rajdhani, sans-serif';
          c.fillStyle = 'rgba(190,225,250,0.92)';
          c.fillText('puxe, arremesse, sobreviva', cssW / 2, ty0 + 54);
        }
      }
      // offscreen indicators
      drawIndicators(c);
    }

    // reticle
    if (S.state === ST.PLAYING || S.state === ST.MENU) {
      const rx = mouse.sx, ry = mouse.sy;
      c.save();
      c.translate(rx, ry);
      c.strokeStyle = S.sputter ? 'rgba(255,90,90,0.9)' : 'rgba(140,230,255,0.9)';
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(0, 0, 9, 0, M.TAU);
      c.stroke();
      c.rotate(t * 1.2);
      for (let i = 0; i < 4; i++) {
        c.rotate(Math.PI / 2);
        c.beginPath();
        c.moveTo(13, 0);
        c.lineTo(18, 0);
        c.stroke();
      }
      c.restore();
      if (S.state === ST.PLAYING) {
        c.beginPath();
        c.strokeStyle = 'rgba(120,220,255,0.55)';
        c.lineWidth = 2.5;
        c.arc(rx, ry, 14, -Math.PI / 2, -Math.PI / 2 + M.TAU * (S.energy / TUNE.energyMax));
        c.stroke();
      }
    }

    // wave banner
    if (S.banner) {
      const b = S.banner;
      const lf = b.t / b.life;
      if (lf < 1) {
        const inA = M.clamp(b.t / 0.28, 0, 1);
        const outA = M.clamp((b.life - b.t) / 0.5, 0, 1);
        const sc = 0.86 + 0.14 * M.easeOutBack(inA);
        c.save();
        c.translate(cssW / 2, cssH * 0.30);
        c.scale(sc, sc);
        c.globalAlpha = Math.min(inA, outA);
        c.textAlign = 'center';
        c.fillStyle = '#eaf7ff';
        c.font = '800 46px Orbitron, sans-serif';
        c.shadowColor = 'rgba(100,220,255,0.9)';
        c.shadowBlur = 26;
        c.fillText(b.str, 0, 0);
        c.shadowBlur = 0;
        if (b.sub) {
          c.font = '600 17px Rajdhani, sans-serif';
          c.fillStyle = 'rgba(180,220,250,0.9)';
          c.fillText(b.sub, 0, 30);
        }
        c.restore();
        c.globalAlpha = 1;
      }
    }

    if (AUTO) {
      c.textAlign = 'left';
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.font = '12px monospace';
      c.fillText('AUTOTEST t=' + S.elapsed.toFixed(1) + ' st=' + S.state + ' score=' + S.score, 8, cssH - 8);
    }
  }

  function drawIndicators(c) {
    const margin = 26;
    let count = 0;
    for (const e of Ent.list) {
      if (count > 14) break;
      if (!e.alive) continue;
      if (!Ent.isEnemy(e) && e.type !== T.PICKUP) continue;
      const [sx, sy] = w2s(e.x, e.y);
      if (sx > -20 && sx < cssW + 20 && sy > -20 && sy < cssH + 20) continue;
      const cx = M.clamp(sx, margin, cssW - margin);
      const cy = M.clamp(sy, margin, cssH - margin);
      const ang = Math.atan2(sy - cy, sx - cx);
      const d = DEFS[e.type];
      c.save();
      c.translate(cx, cy);
      c.rotate(ang);
      c.globalAlpha = 0.65;
      c.fillStyle = 'rgb(' + ((d.col[0] * 255) | 0) + ',' + ((d.col[1] * 255) | 0) + ',' + ((d.col[2] * 255) | 0) + ')';
      c.beginPath();
      c.moveTo(9, 0);
      c.lineTo(-5, 5);
      c.lineTo(-5, -5);
      c.closePath();
      c.fill();
      c.restore();
      count++;
    }
    for (const b of S.bhs) {
      const [sx, sy] = w2s(b.x, b.y);
      if (sx > 0 && sx < cssW && sy > 0 && sy < cssH) continue;
      const cx = M.clamp(sx, margin, cssW - margin);
      const cy = M.clamp(sy, margin, cssH - margin);
      c.globalAlpha = 0.8;
      c.strokeStyle = '#ffab5e';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(cx, cy, 8, 0, M.TAU);
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  // ---------- main loop ----------
  let last = 0, fpsAcc = 0, fpsN = 0, fps = 60, logT = 0, frameIdx = 0;
  let acc = 0;
  const FIXED = 1 / 120;

  function frame(tms) {
    frameIdx++;
    // headless virtual time doesn't drive rAF; autotest self-schedules via timers
    if (AUTO) setTimeout(() => frame(performance.now()), 7);
    else requestAnimationFrame(frame);
    const t = tms / 1000;
    if (!last) last = t;
    let dt = Math.min(t - last, 1 / 20);
    last = t;
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

    S.timeScale = M.dampf(S.timeScale, S.tsTarget, 8, dt);
    let wdt = dt * S.timeScale * (AUTO ? 3 : 1);
    if (S.hitStop > 0) { S.hitStop -= dt; wdt *= 0.06; }
    S.wdtFrame = 0;

    const maxSteps = AUTO ? 32 : 8;
    const simulate = S.state === ST.PLAYING || S.state === ST.DYING || S.state === ST.OVER || S.state === ST.MENU;
    if (simulate) {
      S.wdtFrame = wdt;
      acc += wdt;
      let steps = 0;
      while (acc >= FIXED && steps < maxSteps) {
        step(FIXED);
        acc -= FIXED;
        steps++;
      }
      if (steps === maxSteps) acc = 0;
    }
    // banner and slow-mo age in real time
    if (S.banner) {
      S.banner.t += dt;
      if (S.banner.t > S.banner.life) S.banner = null;
    }
    if (S.slowT > 0) {
      S.slowT -= dt;
      if (S.slowT <= 0 && S.state === ST.PLAYING) { S.tsTarget = 1; A.setSlow(0); }
    }
    if (S.state === ST.UPGRADE) S.upgT += dt;
    if (AUTO && !Q.upg && S.state === ST.UPGRADE && S.upgT > 0.6) chooseUpgrade(0);

    // audio frame hooks
    A.tractorSet(S.tractorOn ? 1 : 0, S.tractorLoad || 0);
    A.lowHp = S.state === ST.PLAYING && S.shields <= 1 && S.shields < S.maxShields;

    // autotest presents via a separate rAF loop (compositor needs BeginFrames)
    if (!AUTO) {
      render(t, dt);
      drawHUD(t);
    }

    if (AUTO) {
      logT += dt;
      if (logT > 1) {
        logT = 0;
        console.log('HEALTH ' + JSON.stringify({
          t: +S.elapsed.toFixed(1), rt: +S.runTime.toFixed(1), st: S.state, fps: Math.round(fps),
          sc: S.score, wv: S.wave, en: Ent.countEnemies(), sh: S.shields,
          gr: S.graceShields, tut: S.tut.active ? S.tut.step : 4, kills: S.kills,
          bh: S.bhs.length,
        }));
      }
    }
  }

  // ---------- go ----------
  el('hi-menu').textContent = M.fmt(S.hi);
  menuWorld();
  showMenu('start');
  if (AUTO) {
    setTimeout(() => startGame(), 250);
    const present = (tms) => {
      render(tms / 1000, 1 / 60);
      drawHUD(tms / 1000);
      requestAnimationFrame(present);
    };
    requestAnimationFrame(present);
  }
  requestAnimationFrame(frame);
})();
