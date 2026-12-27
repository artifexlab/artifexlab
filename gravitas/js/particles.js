// GRAVITAS — GPU particle systems via WebGL2 transform feedback
// layout per particle: pos.xy, vel.xy, misc(life, lifeMax, hue, size) = 8 floats
(function () {
  const G = (window.GVT = window.GVT || {});
  const M = G.math;
  const FLOATS = 8, BYTES = 32;
  let gl = null, progUpd = null, progDraw = null;

  class System {
    // mode 0 = dust (immortal, wraps arena), 1 = sparks (aging ring buffer)
    constructor(n, mode, halfW, halfH) {
      this.n = n;
      this.mode = mode;
      this.halfW = halfW;
      this.halfH = halfH;
      this.head = 0;
      this.cur = 0;
      this.tf = gl.createTransformFeedback();
      this.emitBuf = new Float32Array(512 * FLOATS);

      const data = new Float32Array(n * FLOATS);
      if (mode === 0) {
        for (let i = 0; i < n; i++) {
          const o = i * FLOATS;
          data[o + 0] = M.range(-halfW, halfW);
          data[o + 1] = M.range(-halfH, halfH);
          data[o + 2] = M.range(-8, 8);
          data[o + 3] = M.range(-8, 8);
          data[o + 4] = M.range(0.5, 8);
          data[o + 5] = 1;
          data[o + 6] = 0.58;
          data[o + 7] = M.range(1.3, 2.8);
        }
      }
      this.bufs = [];
      this.vaos = [];
      for (let k = 0; k < 2; k++) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
        this.bufs.push(b);
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, BYTES, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, BYTES, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, BYTES, 16);
        this.vaos.push(vao);
      }
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }

    update(dt, masses, nMass, time) {
      const P = progUpd;
      gl.useProgram(P.p);
      gl.uniform1f(P.u.uDt, dt);
      gl.uniform1f(P.u.uTime, time);
      gl.uniform1f(P.u.uGravK, this.mode === 0 ? 17.0 : 9.0);
      gl.uniform1f(P.u.uDrag, 1.9);
      gl.uniform1i(P.u.uNum, nMass);
      gl.uniform1i(P.u.uMode, this.mode);
      gl.uniform2f(P.u.uArena, this.halfW, this.halfH);
      gl.uniform4fv(P.u.uMasses, masses);
      const src = this.cur, dst = 1 - this.cur;
      gl.bindVertexArray(this.vaos[src]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tf);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.bufs[dst]);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, this.n);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);
      this.cur = dst;
    }

    draw(camScale, pxU) {
      const P = progDraw;
      gl.useProgram(P.p);
      gl.uniform4fv(P.u.uCamScale, camScale);
      gl.uniform1f(P.u.uPxU, pxU);
      gl.uniform1i(P.u.uMode, this.mode);
      gl.bindVertexArray(this.vaos[this.cur]);
      gl.drawArrays(gl.POINTS, 0, this.n);
      gl.bindVertexArray(null);
    }

    // sparks only. opts: n, spd, life, hue, size, spread, ang, cone, vx, vy
    burst(x, y, opts) {
      if (this.mode !== 1) return;
      const n = Math.min(opts.n | 0 || 16, 512);
      const e = this.emitBuf;
      const cone = opts.cone !== undefined ? opts.cone : M.TAU;
      const baseAng = opts.ang || 0;
      const spread = opts.spread || 4;
      for (let i = 0; i < n; i++) {
        const o = i * FLOATS;
        const ang = baseAng + (Math.random() - 0.5) * cone;
        const spd = opts.spd * (0.25 + Math.random() * 1.05);
        const life = opts.life * (0.45 + Math.random() * 0.75);
        e[o + 0] = x + (Math.random() - 0.5) * spread;
        e[o + 1] = y + (Math.random() - 0.5) * spread;
        e[o + 2] = Math.cos(ang) * spd + (opts.vx || 0);
        e[o + 3] = Math.sin(ang) * spd + (opts.vy || 0);
        e[o + 4] = life;
        e[o + 5] = life;
        e[o + 6] = (opts.hue || 0) + (Math.random() - 0.5) * 0.05;
        e[o + 7] = (opts.size || 3.5) * (0.6 + Math.random() * 0.8);
      }
      // ring-buffer write into current source buffer (read by next update)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[this.cur]);
      const N = this.n;
      if (this.head + n <= N) {
        gl.bufferSubData(gl.ARRAY_BUFFER, this.head * BYTES, e, 0, n * FLOATS);
        this.head = (this.head + n) % N;
      } else {
        const k = N - this.head;
        gl.bufferSubData(gl.ARRAY_BUFFER, this.head * BYTES, e, 0, k * FLOATS);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, e, k * FLOATS, (n - k) * FLOATS);
        this.head = n - k;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  G.Particles = {
    init(_gl) {
      gl = _gl;
      progUpd = G.program(gl, G.SH_PUP_VS, G.SH_PUP_FS, 'pupdate', ['vPos', 'vVel', 'vMisc']);
      progDraw = G.program(gl, G.SH_PDRAW_VS, G.SH_PDRAW_FS, 'pdraw');
    },
    System,
  };
})();
