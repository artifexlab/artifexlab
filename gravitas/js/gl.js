// GRAVITAS — WebGL2 plumbing: context, shaders, render targets
(function () {
  const G = (window.GVT = window.GVT || {});

  G.initGL = function (canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;
    G.floatOK = !!gl.getExtension('EXT_color_buffer_float');
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    return gl;
  };

  G.compile = function (gl, type, src, name) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      console.error(
        'SHADERERR [' + name + '] ' + log + '\n' +
          src.split('\n').map((l, i) => i + 1 + ': ' + l).join('\n')
      );
      throw new Error('shader ' + name + ': ' + log);
    }
    return s;
  };

  // returns {p, u} where u caches uniform locations by name (array suffix stripped)
  G.program = function (gl, vsSrc, fsSrc, name, tfVaryings) {
    const p = gl.createProgram();
    gl.attachShader(p, G.compile(gl, gl.VERTEX_SHADER, vsSrc, name + '.vs'));
    gl.attachShader(p, G.compile(gl, gl.FRAGMENT_SHADER, fsSrc, name + '.fs'));
    if (tfVaryings) gl.transformFeedbackVaryings(p, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('link ' + name + ': ' + gl.getProgramInfoLog(p));
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  };

  // HDR-capable render target; falls back to RGBA8 when float rendering is unavailable
  G.makeTarget = function (gl, w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const useFloat = !!G.floatOK;
    gl.texImage2D(
      gl.TEXTURE_2D, 0,
      useFloat ? gl.RGBA16F : gl.RGBA8,
      w, h, 0, gl.RGBA,
      useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { tex, fb, w, h, ok };
  };

  G.deleteTarget = function (gl, t) {
    if (!t) return;
    gl.deleteFramebuffer(t.fb);
    gl.deleteTexture(t.tex);
  };
})();
