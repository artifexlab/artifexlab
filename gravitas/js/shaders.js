// GRAVITAS — all GLSL sources (WebGL2 / GLSL ES 3.00)
(function () {
  const G = (window.GVT = window.GVT || {});
  const PRE = '#version 300 es\nprecision highp float;\n';

  const NOISE = `
float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 hash22(vec2 p){ float n=hash21(p); return vec2(n, hash21(p+n+17.1)); }
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  vec2 u=f*f*(3.0-2.0*f);
  float a=hash21(i), b=hash21(i+vec2(1.0,0.0)), c=hash21(i+vec2(0.0,1.0)), d=hash21(i+vec2(1.0,1.0));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);
}
float fbm(vec2 p){
  float v=0.0, a=0.5;
  mat2 R=mat2(0.8,0.6,-0.6,0.8);
  for(int i=0;i<4;i++){ v+=a*vnoise(p); p=R*p*2.03+11.3; a*=0.5; }
  return v;
}
`;

  // fullscreen big-triangle vertex shader (no attributes)
  G.SH_FS_VS = PRE + `
void main(){
  vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2));
  gl_Position = vec4(p*2.0-1.0, 0.0, 1.0);
}`;

  // ---------------- nebula background ----------------
  G.SH_NEBULA_FS = PRE + NOISE + `
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uCam;
uniform float uHue;
uniform float uEnergy;
out vec4 o;
vec3 pal(float t){ return 0.5+0.5*cos(6.28318*(t+vec3(0.0,0.33,0.67))); }
float stars(vec2 p, float density, float t){
  vec2 g=floor(p), f=fract(p);
  float h=hash21(g);
  vec2 sp=hash22(g)*0.8+0.1;
  float d=length(f-sp);
  float tw=0.55+0.45*sin(t*(1.5+h*5.0)+h*40.0);
  return smoothstep(0.10,0.0,d)*tw*step(h,density)*(0.4+0.6*hash21(g+3.7));
}
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  vec2 suv = (uv-0.5)*vec2(uRes.x/uRes.y,1.0);
  vec2 w = suv*1.35 + uCam*8e-5;
  float t = uTime*0.018;
  vec2 q = vec2(fbm(w+t), fbm(w+vec2(5.2,1.3)-t));
  float n  = fbm(w*1.8 + q*1.5);
  float n2 = fbm(w*3.4 - q*1.9 + t*2.0);
  vec3 deep = vec3(0.010,0.012,0.032);
  vec3 cA = pal(uHue)      * vec3(0.085,0.115,0.21);
  vec3 cB = pal(uHue+0.14) * vec3(0.13,0.10,0.20);
  vec3 col = deep
    + cA*smoothstep(0.32,0.98,n)*1.25
    + cB*pow(n2,3.0)*(0.55+uEnergy*0.7);
  col += vec3(0.65,0.78,1.0)*stars((suv+uCam*2.5e-4)*22.0, 0.10, uTime)*0.85;
  col += vec3(1.0,0.85,0.70)*stars((suv+uCam*5.5e-4)*40.0+7.0, 0.07, uTime)*0.45;
  float vg = smoothstep(1.35,0.30,length(suv));
  col *= mix(0.55,1.0,vg);
  o = vec4(col,1.0);
}`;

  // ---------------- spacetime grid ----------------
  G.SH_GRID_VS = PRE + `
layout(location=0) in vec2 aPos;
uniform vec4 uCamScale;    // cx, cy, sx, sy
uniform vec4 uMasses[16];  // x, y, strength, softening
uniform int uNum;
out float vGlow;
void main(){
  vec2 p = aPos;
  vec2 off = vec2(0.0);
  float glow = 0.0;
  for(int i=0;i<16;i++){
    if(i>=uNum) break;
    vec4 M = uMasses[i];
    vec2 d = M.xy - p;
    float d2 = dot(d,d) + M.w;
    float f = M.z / d2;
    off += d*inversesqrt(d2) * clamp(f,-60.0,60.0);
    glow += abs(f);
  }
  float ol = length(off);
  if(ol>54.0) off *= 54.0/ol;
  p += off;
  vGlow = min(glow*0.045, 1.7);
  gl_Position = vec4((p.x-uCamScale.x)*uCamScale.z, (p.y-uCamScale.y)*uCamScale.w, 0.0, 1.0);
}`;

  G.SH_GRID_FS = PRE + `
in float vGlow;
uniform vec3 uColor;
uniform float uAlpha;
out vec4 o;
void main(){
  o = vec4(uColor*(0.30+vGlow*1.5)*uAlpha, 1.0);
}`;

  // ---------------- GPU particles: update (transform feedback) ----------------
  G.SH_PUP_VS = PRE + NOISE + `
layout(location=0) in vec2 aPos;
layout(location=1) in vec2 aVel;
layout(location=2) in vec4 aMisc;  // life, lifeMax, hue, size
uniform float uDt, uTime, uGravK, uDrag;
uniform int uNum, uMode;           // mode 0 = dust, 1 = sparks
uniform vec2 uArena;               // half extents
uniform vec4 uMasses[16];
out vec2 vPos;
out vec2 vVel;
out vec4 vMisc;
void main(){
  vec2 p=aPos, v=aVel;
  vec4 m=aMisc;
  vec2 acc=vec2(0.0);
  for(int i=0;i<16;i++){
    if(i>=uNum) break;
    vec4 M=uMasses[i];
    vec2 d=M.xy-p;
    float d2=dot(d,d)+M.w;
    acc += d*inversesqrt(d2)*(M.z/d2);
  }
  v += acc*uGravK*uDt;
  if(uMode==0){
    float id=float(gl_VertexID);
    v += (vec2(vnoise(p*0.0045+uTime*0.05+id*0.37),
               vnoise(p*0.0045+vec2(7.7,3.1)-uTime*0.04+id*0.53))-0.5)*32.0*uDt;
    v *= exp(-uDt*0.6);
    p += v*uDt;
    if(p.x<-uArena.x) p.x+=2.0*uArena.x;
    if(p.x> uArena.x) p.x-=2.0*uArena.x;
    if(p.y<-uArena.y) p.y+=2.0*uArena.y;
    if(p.y> uArena.y) p.y-=2.0*uArena.y;
    // finite life + redistribution keeps dust from piling up in gravity wells
    m.x -= uDt;
    if(m.x<=0.0){
      vec2 hh = hash22(vec2(id*0.1237+fract(uTime)*17.7, id*0.457));
      p = (hh*2.0-1.0)*uArena;
      v = (hash22(p+id)*2.0-1.0)*14.0;
      m.x = 4.0+7.0*hash21(vec2(id,uTime));
    }
  } else {
    m.x -= uDt;
    v *= exp(-uDt*uDrag);
    p += v*uDt;
  }
  float vmax = (uMode==0) ? 720.0 : 3200.0;
  float sp=length(v);
  if(sp>vmax) v*=vmax/sp;
  vPos=p; vVel=v; vMisc=m;
  gl_Position=vec4(0.0,0.0,0.0,1.0);
  gl_PointSize=1.0;
}`;

  G.SH_PUP_FS = PRE + `
out vec4 o;
void main(){ o=vec4(0.0); }`;

  // ---------------- GPU particles: draw ----------------
  G.SH_PDRAW_VS = PRE + `
layout(location=0) in vec2 aPos;
layout(location=1) in vec2 aVel;
layout(location=2) in vec4 aMisc;
uniform vec4 uCamScale;
uniform float uPxU;
uniform int uMode;
out vec4 vCol;
vec3 hue2rgb(float h){
  h=fract(h);
  return clamp(vec3(abs(h*6.0-3.0)-1.0, 2.0-abs(h*6.0-2.0), 2.0-abs(h*6.0-4.0)),0.0,1.0);
}
void main(){
  vec3 col;
  float sz;
  if(uMode==0){
    float sp=length(aVel);
    col = vec3(0.55,0.72,1.0)*(0.028+min(sp*0.0007,0.18));
    sz = aMisc.w;
  } else {
    float lf = clamp(aMisc.x/max(aMisc.y,1e-3),0.0,1.0);
    vec3 base = hue2rgb(aMisc.z);
    col = mix(base, vec3(1.4,1.35,1.25), pow(lf,2.5))*(0.05+2.6*lf*lf);
    sz = aMisc.w*(0.35+0.65*lf);
  }
  vCol = vec4(col,1.0);
  gl_Position = vec4((aPos.x-uCamScale.x)*uCamScale.z, (aPos.y-uCamScale.y)*uCamScale.w, 0.0, 1.0);
  gl_PointSize = clamp(sz*uPxU, 1.0, 10.0);
  if(uMode==1 && aMisc.x<=0.0){ gl_Position=vec4(4.0,4.0,0.0,1.0); gl_PointSize=1.0; }
}`;

  G.SH_PDRAW_FS = PRE + `
in vec4 vCol;
out vec4 o;
void main(){
  vec2 q=gl_PointCoord-0.5;
  float a=smoothstep(0.5,0.06,length(q));
  o=vec4(vCol.rgb*a,1.0);
}`;

  // ---------------- entities (instanced SDF quads) ----------------
  // shapes: 0 tri, 1 hex, 2 diamond, 3 blob, 4 circle, 5 ring(param=radius), 6 glow, 7 shard, 8 bh-core,
  // 9 chevron, 10 spike-ball, 11 double-diamond, 12 rock (outlined, cratered), 13 chip
  G.SH_ENT_VS = PRE + `
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aA;  // x, y, scale, angle
layout(location=2) in vec4 aB;  // r, g, b, glow
layout(location=3) in vec4 aC;  // shape, param, seed, alpha
uniform vec4 uCamScale;
uniform float uPxU;
out vec2 vL;
out float vPx;
flat out vec4 vB;
flat out vec4 vC;
void main(){
  float ca=cos(aA.w), sa=sin(aA.w);
  vec2 w = aA.xy + mat2(ca,sa,-sa,ca)*(aCorner*aA.z);
  vL=aCorner; vB=aB; vC=aC;
  vPx = 1.0/max(aA.z*uPxU, 1e-3);
  gl_Position = vec4((w.x-uCamScale.x)*uCamScale.z, (w.y-uCamScale.y)*uCamScale.w, 0.0, 1.0);
}`;

  G.SH_ENT_FS = PRE + `
in vec2 vL;
in float vPx;
flat in vec4 vB;
flat in vec4 vC;
out vec4 o;
float hp(vec2 p, vec2 a, vec2 b){
  vec2 e=b-a;
  vec2 n=normalize(vec2(e.y,-e.x));
  return dot(p-a,n);
}
float sdTri(vec2 p){
  vec2 A=vec2(1.0,0.0), B=vec2(-0.82,0.66), C=vec2(-0.82,-0.66);
  return max(max(hp(p,A,B),hp(p,B,C)),hp(p,C,A));
}
float sdShard(vec2 p){
  vec2 A=vec2(1.0,0.0), B=vec2(-0.9,0.30), C=vec2(-0.9,-0.30);
  return max(max(hp(p,A,B),hp(p,B,C)),hp(p,C,A));
}
float sdHexS(vec2 p, float r){
  const vec3 k=vec3(-0.866025,0.5,0.577350);
  p=abs(p);
  p-=2.0*min(dot(k.xy,p),0.0)*k.xy;
  p-=vec2(clamp(p.x,-k.z*r,k.z*r),r);
  return length(p)*sign(p.y);
}
void main(){
  int s = int(vC.x+0.5);
  vec2 p = vL;
  float flash = vC.y;
  float alpha = vC.w;
  vec3 base = vB.rgb;
  float glow = vB.a;
  float px = max(vPx,0.002)*1.6;
  if(s==6){
    float r=dot(p,p);
    o = vec4(base*exp(-r*7.0)*glow*alpha, 0.0);
    return;
  }
  if(s==8){
    float r=length(p);
    float body = smoothstep(0.64+px,0.60-px,r);
    float rim  = exp(-abs(r-0.66)*22.0);
    vec3 rc = mix(vec3(1.0,0.45,0.16), vec3(0.55,0.75,1.0), 0.3+0.3*sin(vC.z*5.0));
    o = vec4(rc*rim*2.4*alpha, body);
    return;
  }
  float d;
  float detail = 0.0;   // inner markings: identity beyond hue
  float fillAmt = 0.30;
  if(s==0)      d = sdTri(p);
  else if(s==1){ d = sdHexS(p,0.74); detail = 1.0-smoothstep(0.0,px*2.0,abs(sdHexS(p,0.42))); }
  else if(s==2){ vec2 q=abs(p); d=(q.x+q.y)*0.7071-0.60; }
  else if(s==3){
    float a2=atan(p.y,p.x);
    float f1=4.0+floor(mod(vC.z,3.0));
    float rr=0.58+0.16*sin(a2*f1+vC.z)+0.08*sin(a2*(f1*2.0+1.0)-vC.z*2.7);
    d = length(p)-rr;
  }
  else if(s==4) d = length(p)-0.78;
  else if(s==5){ d = abs(length(p)-vC.y)-0.05; flash=0.0; }
  else if(s==7){ d = sdShard(p); detail = 1.0-smoothstep(0.0,px*2.0,abs(p.y))*step(abs(p.x),0.72); }
  else if(s==9){ // chaser: swept chevron with a bright eye
    d = sdTri(p);
    float notch = length(p-vec2(-0.95,0.0))-0.52;
    d = max(d, -notch);
    detail = smoothstep(0.20,0.10,length(p-vec2(0.28,0.0)));
  }
  else if(s==10){ // small: spiky ball, reads at tiny size
    float a2=atan(p.y,p.x);
    float rr=0.52+0.30*pow(abs(sin(a2*4.0+vC.z)),0.65);
    d = length(p)-rr;
    detail = smoothstep(0.24,0.10,length(p));
  }
  else if(s==11){ // splitter: diamond inside diamond = "it splits"
    vec2 q=abs(p);
    d=(q.x+q.y)*0.7071-0.68;
    float inner=(q.x+q.y)*0.7071-0.34;
    detail = 1.0-smoothstep(0.0,px*2.2,abs(inner));
  }
  else if(s==12){ // asteroid: solid copper rock, thick bright rim, craters
    float a2=atan(p.y,p.x);
    float f1=5.0+floor(mod(vC.z,3.0));
    float rr=0.71+0.045*sin(a2*f1+vC.z)+0.025*sin(a2*(f1*2.0+1.0)-vC.z*2.7);
    d = length(p)-rr;
    fillAmt = 0.40;
    vec2 c1=vec2(0.22*sin(vC.z*3.1),0.20*cos(vC.z*2.3));
    vec2 c2=vec2(-0.28*cos(vC.z*1.7),-0.24*sin(vC.z*2.9));
    detail = -0.30*max(1.0-smoothstep(0.0,px*2.0,abs(length(p-c1)-0.17)),
                 1.0-smoothstep(0.0,px*2.0,abs(length(p-c2)-0.12)));
  }
  else if(s==13){ // fragment: angular chip with a crack line
    float a2=atan(p.y,p.x);
    float rr=0.62+0.13*sin(a2*3.0+vC.z)+0.05*sin(a2*7.0-vC.z);
    d = length(p)-rr;
    fillAmt = 0.42;
    detail = -0.5*(1.0-smoothstep(0.0,px*2.0,abs(p.x*0.7+p.y*0.7)))*step(length(p),0.55);
  }
  else          d = length(p)-0.7;
  float edge = 1.0-smoothstep(0.0, px*2.4, abs(d));
  float fill = smoothstep(px, -0.12, d);
  float halo = exp(-max(d,0.0)*5.5);
  vec3 col = base*edge*(1.25+glow*1.05) + base*fill*fillAmt + base*halo*0.30*glow;
  col += mix(base, vec3(1.0), 0.55)*detail*fill*0.85;
  col += vec3(1.0)*flash*(edge*1.6+fill*0.8);
  o = vec4(col*alpha, 0.0);
}`;

  // ---------------- post: bright pass ----------------
  G.SH_BRIGHT_FS = PRE + `
uniform sampler2D uT;
uniform vec2 uRes;
uniform float uThr, uKnee;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  vec3 c=texture(uT,uv).rgb;
  float l=max(c.r,max(c.g,c.b));
  float w=smoothstep(uThr,uThr+uKnee,l);
  o=vec4(c*w,1.0);
}`;

  // ---------------- post: separable gaussian blur ----------------
  G.SH_BLUR_FS = PRE + `
uniform sampler2D uT;
uniform vec2 uRes;
uniform vec2 uDir;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  vec2 px=uDir/uRes;
  vec3 c = texture(uT,uv).rgb*0.227027;
  c += (texture(uT,uv+px*1.3846).rgb + texture(uT,uv-px*1.3846).rgb)*0.3162162;
  c += (texture(uT,uv+px*3.2308).rgb + texture(uT,uv-px*3.2308).rgb)*0.0702703;
  o=vec4(c,1.0);
}`;

  // ---------------- post: composite (lensing, bloom, CA, tonemap, grain) ----------------
  G.SH_COMP_FS = PRE + `
uniform sampler2D uScene, uB1, uB2;
uniform vec2 uRes;
uniform float uTime, uAber, uFlash, uLow, uExpo;
uniform vec4 uBH[4];   // uvx, uvy, rs(in aspect units), strength 0..1
uniform int uNBH;
out vec4 o;
vec3 aces(vec3 x){
  return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0);
}
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  float asp = uRes.x/uRes.y;
  vec2 suv = uv*vec2(asp,1.0);
  float hole = 0.0;
  vec3 accr = vec3(0.0);
  for(int i=0;i<4;i++){
    if(i>=uNBH) break;
    vec4 B=uBH[i];
    vec2 c = B.xy*vec2(asp,1.0);
    vec2 d = suv-c;
    float r = max(length(d),1e-4);
    float rs = B.z;
    float ang = 2.4*B.w*rs/(r+rs*0.35);
    float cs=cos(ang), sn=sin(ang);
    d = mat2(cs,sn,-sn,cs)*d;
    float pull = clamp(B.w*rs*rs/(r*r), 0.0, 0.85);
    suv = c + d*(1.0-pull);
    hole = max(hole, smoothstep(rs*1.02, rs*0.88, r));
    float ring = exp(-pow(abs(r-rs*1.30)*(9.0/max(rs,1e-3)),1.6));
    float fl = 0.75+0.25*sin(atan(d.y,d.x)*3.0 - uTime*5.0 + B.w*7.0);
    accr += (vec3(1.0,0.50,0.18)+vec3(0.1,0.3,0.9)*smoothstep(rs*1.3,rs*0.9,r))*ring*fl*1.7*B.w;
  }
  vec2 fuv = suv/vec2(asp,1.0);
  vec2 cdir = fuv-0.5;
  vec3 col;
  col.r = texture(uScene, fuv+cdir*uAber).r;
  col.g = texture(uScene, fuv).g;
  col.b = texture(uScene, fuv-cdir*uAber).b;
  col += texture(uB1,fuv).rgb*0.9 + texture(uB2,fuv).rgb*0.72;
  col = mix(col, vec3(0.0), hole);
  col += accr;
  col += uFlash*vec3(0.85,0.92,1.0);
  float ed = length(cdir);
  col += uLow*(0.45+0.4*sin(uTime*7.0))*smoothstep(0.30,0.72,ed)*vec3(0.5,0.02,0.06);
  col *= uExpo;
  col = aces(col);
  col *= 1.0 - 0.40*smoothstep(0.45,1.0,ed);
  col += (h21(gl_FragCoord.xy + fract(uTime)*371.0)-0.5)*0.022;
  o = vec4(col,1.0);
}`;
})();
