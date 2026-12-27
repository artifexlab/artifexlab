// GRAVITAS — WebGL2 renderer: scene passes + HDR bloom + lensing composite
(function () {
  const G = (window.GVT = window.GVT || {});
  const MAXINST = 700;

  const R = (G.Renderer = {
    init(gl, canvas, world) {
      this.gl = gl;
      this.canvas = canvas;
      this.world = world;

      this.pNebula = G.program(gl, G.SH_FS_VS, G.SH_NEBULA_FS, 'nebula');
      this.pGrid = G.program(gl, G.SH_GRID_VS, G.SH_GRID_FS, 'grid');
      this.pEnt = G.program(gl, G.SH_ENT_VS, G.SH_ENT_FS, 'entity');
      this.pBright = G.program(gl, G.SH_FS_VS, G.SH_BRIGHT_FS, 'bright');
      this.pBlur = G.program(gl, G.SH_FS_VS, G.SH_BLUR_FS, 'blur');
      this.pComp = G.program(gl, G.SH_FS_VS, G.SH_COMP_FS, 'composite');

      this.fsVAO = gl.createVertexArray();

      // spacetime grid geometry (static line segments)
      const step = 52, m = 180;
      const x0 = -world.hw - m, x1 = world.hw + m;
      const y0 = -world.hh - m, y1 = world.hh + m;
      const verts = [];
      for (let y = y0; y <= y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          verts.push(x, y, x + step, y);
        }
      }
      for (let x = x0; x <= x1; x += step) {
        for (let y = y0; y < y1; y += step) {
          verts.push(x, y, x, y + step);
        }
      }
      this.gridCount = verts.length / 2;
      const gbuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      this.gridVAO = gl.createVertexArray();
      gl.bindVertexArray(this.gridVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

      // instanced entity quad
      const qbuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, qbuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.instBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      gl.bufferData(gl.ARRAY_BUFFER, MAXINST * 48, gl.DYNAMIC_DRAW);
      this.entVAO = gl.createVertexArray();
      gl.bindVertexArray(this.entVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, qbuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(1 + i);
        gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, 48, i * 16);
        gl.vertexAttribDivisor(1 + i, 1);
      }
      gl.bindVertexArray(null);

      this.add = { arr: new Float32Array(MAXINST * 12), n: 0 };
      this.alpha = { arr: new Float32Array(MAXINST * 12), n: 0 };
    },

    resize(w, h) {
      const gl = this.gl;
      for (const t of ['tScene', 'tH1', 'tH2', 'tQ1', 'tQ2']) G.deleteTarget(gl, this[t]);
      this.tScene = G.makeTarget(gl, w, h);
      const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
      const qw = Math.max(2, w >> 2), qh = Math.max(2, h >> 2);
      this.tH1 = G.makeTarget(gl, hw, hh);
      this.tH2 = G.makeTarget(gl, hw, hh);
      this.tQ1 = G.makeTarget(gl, qw, qh);
      this.tQ2 = G.makeTarget(gl, qw, qh);
      this.w = w;
      this.h = h;
    },

    begin() {
      this.add.n = 0;
      this.alpha.n = 0;
    },

    inst(batch, x, y, s, ang, r, g, b, glow, shape, param, seed, alpha) {
      if (batch.n >= MAXINST) return;
      const a = batch.arr, o = batch.n * 12;
      a[o] = x; a[o + 1] = y; a[o + 2] = s; a[o + 3] = ang;
      a[o + 4] = r; a[o + 5] = g; a[o + 6] = b; a[o + 7] = glow;
      a[o + 8] = shape; a[o + 9] = param; a[o + 10] = seed; a[o + 11] = alpha;
      batch.n++;
    },

    _drawBatch(batch, camScale, pxU) {
      if (!batch.n) return;
      const gl = this.gl, P = this.pEnt;
      gl.useProgram(P.p);
      gl.uniform4fv(P.u.uCamScale, camScale);
      gl.uniform1f(P.u.uPxU, pxU);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.arr, 0, batch.n * 12);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindVertexArray(this.entVAO);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.n);
      gl.bindVertexArray(null);
    },

    _post(prog, target, setup) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
      gl.viewport(0, 0, target ? target.w : this.w, target ? target.h : this.h);
      gl.useProgram(prog.p);
      setup(prog.u);
      gl.bindVertexArray(this.fsVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    _bindTex(unit, tex) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    },

    // f: frame packet from game
    render(f) {
      const gl = this.gl;

      // ---- scene pass (HDR) ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.tScene.fb);
      gl.viewport(0, 0, this.w, this.h);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // nebula
      {
        const P = this.pNebula;
        gl.useProgram(P.p);
        gl.uniform2f(P.u.uRes, this.w, this.h);
        gl.uniform1f(P.u.uTime, f.time);
        gl.uniform2f(P.u.uCam, f.camX, f.camY);
        gl.uniform1f(P.u.uHue, f.hue);
        gl.uniform1f(P.u.uEnergy, f.energy);
        gl.bindVertexArray(this.fsVAO);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);

      // spacetime grid
      {
        const P = this.pGrid;
        gl.useProgram(P.p);
        gl.uniform4fv(P.u.uCamScale, f.camScale);
        gl.uniform4fv(P.u.uMasses, f.masses);
        gl.uniform1i(P.u.uNum, f.nMass);
        gl.uniform3f(P.u.uColor, 0.10, 0.16, 0.30);
        gl.uniform1f(P.u.uAlpha, f.gridAlpha);
        gl.bindVertexArray(this.gridVAO);
        gl.drawArrays(gl.LINES, 0, this.gridCount);
        gl.bindVertexArray(null);
      }

      // dust, additive entities, sparks
      f.dust.draw(f.camScale, f.pxU);
      this._drawBatch(this.add, f.camScale, f.pxU);
      f.sparks.draw(f.camScale, f.pxU);

      // alpha-blended overlays (black hole cores)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this._drawBatch(this.alpha, f.camScale, f.pxU);
      gl.disable(gl.BLEND);

      // ---- post chain ----
      const thr = G.floatOK ? 1.0 : 0.55;
      const knee = G.floatOK ? 0.7 : 0.3;

      this._post(this.pBright, this.tH1, (u) => {
        this._bindTex(0, this.tScene.tex);
        gl.uniform1i(u.uT, 0);
        gl.uniform2f(u.uRes, this.tH1.w, this.tH1.h);
        gl.uniform1f(u.uThr, thr);
        gl.uniform1f(u.uKnee, knee);
      });
      this._post(this.pBlur, this.tH2, (u) => {
        this._bindTex(0, this.tH1.tex);
        gl.uniform1i(u.uT, 0);
        gl.uniform2f(u.uRes, this.tH2.w, this.tH2.h);
        gl.uniform2f(u.uDir, 1, 0);
      });
      this._post(this.pBlur, this.tH1, (u) => {
        this._bindTex(0, this.tH2.tex);
        gl.uniform1i(u.uT, 0);
        gl.uniform2f(u.uRes, this.tH1.w, this.tH1.h);
        gl.uniform2f(u.uDir, 0, 1);
      });
      this._post(this.pBlur, this.tQ1, (u) => {
        this._bindTex(0, this.tH1.tex);
        gl.uniform1i(u.uT, 0);
        gl.uniform2f(u.uRes, this.tQ1.w, this.tQ1.h);
        gl.uniform2f(u.uDir, 1, 0);
      });
      this._post(this.pBlur, this.tQ2, (u) => {
        this._bindTex(0, this.tQ1.tex);
        gl.uniform1i(u.uT, 0);
        gl.uniform2f(u.uRes, this.tQ2.w, this.tQ2.h);
        gl.uniform2f(u.uDir, 0, 1);
      });

      this._post(this.pComp, null, (u) => {
        this._bindTex(0, this.tScene.tex);
        this._bindTex(1, this.tH1.tex);
        this._bindTex(2, this.tQ2.tex);
        gl.uniform1i(u.uScene, 0);
        gl.uniform1i(u.uB1, 1);
        gl.uniform1i(u.uB2, 2);
        gl.uniform2f(u.uRes, this.w, this.h);
        gl.uniform1f(u.uTime, f.time);
        gl.uniform1f(u.uAber, f.aber);
        gl.uniform1f(u.uFlash, f.flash);
        gl.uniform1f(u.uLow, f.low);
        gl.uniform1f(u.uExpo, f.expo);
        gl.uniform4fv(u.uBH, f.bh);
        gl.uniform1i(u.uNBH, f.nbh);
      });
      gl.bindVertexArray(null);
    },
  });
})();
