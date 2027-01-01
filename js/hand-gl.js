// Rendu 3D des mains (WebGL, sans bibliothèque) : modèle articulé, ombres douces, peau mate.

import { makeRig, solveHand, BONES, WRIST, FOREARM, KEY } from './hand-pose.js';
import { tr } from './i18n.js';

export const SKINS = {
  light: { label: tr('Claire'), skin: [0.9, 0.72, 0.62], blood: [0.86, 0.5, 0.44] },
  golden: { label: tr('Dorée'), skin: [0.8, 0.625, 0.52], blood: [0.74, 0.45, 0.39] },
  olive: { label: tr('Mate'), skin: [0.68, 0.48, 0.36], blood: [0.6, 0.34, 0.26] },
  brown: { label: tr('Brune'), skin: [0.48, 0.315, 0.23], blood: [0.42, 0.23, 0.17] },
  dark: { label: tr('Foncée'), skin: [0.32, 0.205, 0.155], blood: [0.3, 0.16, 0.12] },
};

const SLEEVE = [0.215, 0.225, 0.27]; // pull gris foncé

const SKINNING = `
attribute vec3 pos; attribute vec3 nor; attribute vec4 ids; attribute vec4 wei;
uniform vec4 B[78];
uniform float mirror;
vec4 row(int r) {
  return B[int(ids.x) * 3 + r] * wei.x + B[int(ids.y) * 3 + r] * wei.y + B[int(ids.z) * 3 + r] * wei.z + B[int(ids.w) * 3 + r] * wei.w;
}
vec3 world(out vec3 n) {
  vec4 a = row(0), b = row(1), c = row(2);
  vec4 p = vec4(pos, 1.0);
  n = vec3(dot(a.xyz, nor), dot(b.xyz, nor), dot(c.xyz, nor));
  n.x *= mirror;
  return vec3(dot(a, p) * mirror, dot(b, p), dot(c, p));
}`;

// Vue de dessus, à peine inclinée vers le pianiste
const VERT = `${SKINNING}
uniform vec4 frame;   // centre x, y ; échelle x, y
uniform vec4 lightX, lightY, lightZ;
varying vec3 vPos, vNor, vRest, vLight;
varying float vCloth;
void main() {
  vec3 n;
  vec3 p = world(n);
  vPos = p; vNor = n; vRest = pos;
  vCloth = ids.x > 24.5 ? 1.0 : 0.0; // la manche ; la peau du poignet n'a jamais l'avant-bras en premier
  vLight = vec3(dot(lightX, vec4(p, 1.0)), dot(lightY, vec4(p, 1.0)), dot(lightZ, vec4(p, 1.0)));
  gl_Position = vec4((p.x - frame.x) * frame.z, (p.y + p.z * 0.14 - frame.y) * frame.w, -p.z * 4.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec3 vPos, vNor, vRest, vLight;
varying float vCloth;
uniform vec3 skin, blood, cloth;
uniform float mirror;
uniform sampler2D shadowMap;
uniform vec4 N1[5];   // ongles : bout du doigt, demi-largeur
uniform vec3 N2[5];   // direction du doigt
uniform vec3 N3[5];   // dos du doigt
uniform sampler2D skinMap; // relief et rougeurs, voir BAKE_FRAG
float unpack(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
float lit(vec2 uv, float z) { return step(z, unpack(texture2D(shadowMap, uv)) + 0.012); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec3 n = normalize(vNor);
  // Ombres douces des doigts les uns sur les autres
  vec2 uv = vLight.xy * 0.5 + 0.5;
  float z = vLight.z * 0.5 + 0.5;
  float a = hash(gl_FragCoord.xy) * 6.283;
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    float r = sqrt((float(i) + 0.5) / 8.0) * 0.022;
    float t = a * 0.35 + float(i) * 2.4;
    s += lit(uv + vec2(cos(t), sin(t)) * r, z);
  }
  s /= 8.0;

  vec4 map = texture2D(skinMap, (vRest.xy - vec2(-0.08, -0.09)) / 0.24);
  if (vCloth < 0.5) {
    vec2 g = map.xy * 2.0 - 1.0;
    g.x *= mirror;
    n = normalize(n - vec3(g, 0.0) * smoothstep(0.1, 0.6, n.z));
  }

  vec3 L = normalize(vec3(-0.35, 0.45, 0.85));
  vec3 col;
  float gloss = 0.07;
  float power = 14.0;
  if (vCloth > 0.5) {
    float knit = noise(vRest.xy * vec2(1500.0, 700.0)) * 0.5 + noise(vRest.xy * 180.0) * 0.5;
    col = cloth * (0.82 + knit * 0.3);
    gloss = 0.0;
  } else {
    col = mix(skin, blood, map.z * 0.6) * (0.94 + 0.12 * map.w);
    for (int i = 0; i < 5; i++) {
      vec3 d = vRest - N1[i].xyz;
      float al = dot(d, N2[i]);
      float ac = dot(d, cross(N2[i], N3[i]));
      float up = dot(d, N3[i]);
      if (abs(al) < 0.016 && abs(ac) < 0.011 && up > 0.0) {
        float w = N1[i].w;
        vec2 q = abs(vec2(ac, al - w * 0.15)) - vec2(w, w * 1.25) + w * 0.62;
        float nd = (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0)) / w - 0.62;
        float nail = 1.0 - smoothstep(-0.07, 0.07, nd);
        vec3 nc = mix(mix(skin, blood, 0.22), vec3(1.0, 0.9, 0.86), 0.3);
        nc = mix(nc, vec3(0.97, 0.93, 0.89) * (0.35 + 0.65 * skin.r), smoothstep(0.98, 1.1, (al - w * 0.15) / w));
        col = mix(col, nc, nail * 0.8);
        col *= 1.0 - 0.17 * (1.0 - smoothstep(0.0, 0.13, abs(nd)));
        gloss = mix(gloss, 0.2, nail);
        power = mix(power, 40.0, nail);
      }
    }
  }
  float nl = dot(n, L);
  // La peau laisse passer un peu de lumière rouge à la limite de l'ombre
  vec3 soft = vCloth > 0.5 ? vec3(0.12) : vec3(0.38, 0.22, 0.17);
  vec3 diff = clamp((nl + soft) / (1.0 + soft), 0.0, 1.0);
  vec3 shadow = vCloth > 0.5 ? vec3(mix(0.35, 1.0, s)) : mix(vec3(0.42, 0.31, 0.29), vec3(1.0), s);
  vec3 sky = mix(vec3(0.2, 0.17, 0.16), vec3(0.33, 0.34, 0.37), n.z * 0.5 + 0.5) * mix(0.72, 1.0, s);
  // Peau plus sombre près des touches (lumière bloquée par la main)
  sky *= mix(0.6, 1.0, smoothstep(-0.004, 0.028, vPos.z));
  vec3 c = col * (diff * shadow * 0.86 + sky);
  c += pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), power) * gloss * s;
  gl_FragColor = vec4(c, 1.0);
}`;

// Détails de la peau, calculés une fois dans la pose de repos : pente du relief (rg), rougeurs (b), grain (a)
const BAKE_VERT = 'attribute vec2 pos; varying vec2 p; void main() { p = (pos * 0.5 + 0.5) * 0.24 + vec2(-0.08, -0.09); gl_Position = vec4(pos, 0.0, 1.0); }';
const BAKE_FRAG = `
precision highp float;
varying vec2 p;
uniform vec4 K[14];   // articulations : position, rayon
uniform vec4 T[4];    // tendons : départ (poignet) et arrivée (jointure)
uniform vec4 C[9];    // plis : position, sens du doigt
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Relief fin du dos de la main (en mètres) : tendons, creux entre les jointures, plis des articulations
float relief(vec2 p) {
  float h = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 ab = T[i].zw - T[i].xy;
    float t = clamp(dot(p - T[i].xy, ab) / dot(ab, ab), 0.0, 1.0);
    float d = length(p - T[i].xy - ab * t);
    h += 0.00075 * exp(-d * d / 0.0000085) * smoothstep(0.15, 0.6, t);
    d = length(p - T[i].zw);
    h += 0.0022 * exp(-d * d / 0.00005);
  }
  for (int i = 0; i < 9; i++) {
    vec2 d = p - C[i].xy;
    float al = dot(d, C[i].zw);
    float ac = dot(d, vec2(-C[i].w, C[i].z));
    float m = exp(-al * al / 0.000012 - ac * ac / 0.00003);
    h += m * 0.00026 * cos(al * 3400.0 + ac * ac * 9000.0);
  }
  h += (noise(p * 900.0) - 0.5) * 0.00006;
  return h;
}
void main() {
  float e = 0.0003;
  vec2 g = vec2(relief(p + vec2(e, 0.0)) - relief(p - vec2(e, 0.0)), relief(p + vec2(0.0, e)) - relief(p - vec2(0.0, e))) / (2.0 * e);
  float red = 0.0;
  for (int i = 0; i < 14; i++) {
    vec2 d = p - K[i].xy;
    red += exp(-dot(d, d) / (K[i].w * K[i].w));
  }
  float blot = noise(p * 130.0) * 0.6 + noise(p * 320.0) * 0.4;
  gl_FragColor = vec4(g * 0.5 + 0.5, clamp((red * 0.3 + (blot - 0.5) * 0.2) / 0.6, 0.0, 1.0), noise(p * 1400.0));
}`;

// Profondeur vue de la lumière
const DEPTH_VERT = `${SKINNING}
uniform vec4 lightX, lightY, lightZ;
varying float d;
void main() {
  vec3 n;
  vec4 p = vec4(world(n), 1.0);
  gl_Position = vec4(dot(lightX, p), dot(lightY, p), dot(lightZ, p), 1.0);
  d = gl_Position.z * 0.5 + 0.5;
}`;
const DEPTH_FRAG = `
precision highp float;
varying float d;
void main() {
  vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0));
  gl_FragColor = e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}`;

// Ombre portée sur les touches : la main aplatie sur le clavier, depuis plusieurs points d'une grande lampe
const CAST_VERT = `${SKINNING}
uniform vec4 frame;
uniform vec3 lamp;    // direction x, y ; rang du passage
void main() {
  vec3 n;
  vec3 p = world(n);
  p.xy += lamp.xy * max(p.z + 0.004, 0.0);
  gl_Position = vec4((p.x - frame.x) * frame.z, (p.y - frame.y) * frame.w, 0.9 - lamp.z * 0.01, 1.0);
}`;
const CAST_FRAG = 'precision mediump float; uniform float dark; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, dark); }';

const S = (v) => [-v[2], -v[1], -v[0]]; // repère du modèle → vue de dessus

// Lecture du modèle (.glb)
function readModel(buffer) {
  const view = new DataView(buffer);
  const size = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)));
  const bin = 20 + size + 8;
  const read = (i) => {
    const a = json.accessors[i];
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
    const T = { 5121: Uint8Array, 5123: Uint16Array, 5126: Float32Array }[a.componentType];
    const start = bin + (json.bufferViews[a.bufferView].byteOffset || 0) + (a.byteOffset || 0);
    return new T(buffer.slice(start, start + a.count * n * T.BYTES_PER_ELEMENT));
  };
  const prim = json.meshes[0].primitives[0];
  const at = prim.attributes;
  return {
    pos: read(at.POSITION),
    nor: read(at.NORMAL),
    ids: read(at.JOINTS_0),
    wei: read(at.WEIGHTS_0),
    idx: read(prim.indices),
    rest: json.skins[0].joints.map((j) => S(json.nodes[j].translation)),
  };
}

// Géométrie : la main, puis une manche autour de l'avant-bras
function buildMesh(m) {
  const pos = [];
  const nor = [];
  const ids = [...m.ids];
  const wei = [...m.wei];
  for (let i = 0; i < m.pos.length; i += 3) {
    pos.push(...S(m.pos.subarray(i, i + 3)));
    nor.push(...S(m.nor.subarray(i, i + 3)));
  }
  const idx = [...m.idx];
  const first = pos.length / 3;
  const w = m.rest[WRIST];
  // La peau du poignet suit progressivement l'avant-bras, pour rester dans la manche quand il se plie
  for (let i = 0; i < first; i++) {
    let t = Math.max(0, Math.min(1, (w[1] + 0.012 - pos[i * 3 + 1]) / 0.022));
    t = t * t * (3 - 2 * t);
    if (!t) continue;
    let slot = 1;
    for (const k of [2, 3]) if (wei[i * 4 + k] < wei[i * 4 + slot]) slot = k;
    wei[i * 4 + slot] = 0;
    const rest = wei[i * 4] + wei[i * 4 + 1] + wei[i * 4 + 2] + wei[i * 4 + 3] || 1;
    for (let k = 0; k < 4; k++) wei[i * 4 + k] *= (1 - t) / rest;
    ids[i * 4 + slot] = FOREARM;
    wei[i * 4 + slot] = t;
  }
  const SEG = 28;
  // Le long du bras : recul depuis le poignet, demi-largeur, demi-épaisseur (ourlet rentré au début)
  const rings = [[-0.007, 0.029, 0.021], [-0.0045, 0.0355, 0.0285], [-0.007, 0.0378, 0.031], [-0.016, 0.0378, 0.031], [-0.02, 0.0366, 0.0302], [-0.04, 0.0375, 0.031], [-0.08, 0.041, 0.034], [-0.14, 0.046, 0.038], [-0.3, 0.054, 0.046]];
  rings.forEach(([y, rx, rz], r) => {
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      pos.push(w[0] + Math.cos(a) * rx, w[1] + y, w[2] - 0.002 + Math.sin(a) * rz);
      const n = [Math.cos(a) / rx, r < 1 ? 60 : r === 1 ? 25 : 0, Math.sin(a) / rz];
      const l = Math.hypot(...n);
      nor.push(n[0] / l, n[1] / l, n[2] / l);
      ids.push(FOREARM, 0, 0, 0);
      wei.push(1, 0, 0, 0);
      if (r) {
        const a0 = first + (r - 1) * SEG + k;
        const a1 = first + (r - 1) * SEG + ((k + 1) % SEG);
        idx.push(a0, a1, a0 + SEG, a1, a1 + SEG, a0 + SEG);
      }
    }
  });
  return { pos, nor, ids, wei, idx };
}

let engine; // undefined = pas encore créé, null = indisponible
let model = null;
let loading = null;

export const handRig = () => model?.rig;
export const handFailed = () => engine === null; // 3D indisponible sur cet appareil
export function loadHands() {
  loading ||= fetch('models/main.glb')
    .then((r) => {
      if (!r.ok) throw new Error(`modèle introuvable (${r.status})`);
      return r.arrayBuffer();
    })
    .then((b) => {
      const m = readModel(b);
      model = { mesh: buildMesh(m), rig: makeRig(m.rest) };
    })
    .catch((e) => {
      console.warn('Mains :', e.message);
      engine = null;
    });
  return loading;
}

function program(gl, vert, frag) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  ['pos', 'nor', 'ids', 'wei'].forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

const MAP = 512;
function createEngine() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true });
  if (!gl) return null;
  const { mesh, rig } = model;
  const main = program(gl, VERT, FRAG);
  const depth = program(gl, DEPTH_VERT, DEPTH_FRAG);
  const cast = program(gl, CAST_VERT, CAST_FRAG);
  [[mesh.pos, 3], [mesh.nor, 3], [mesh.ids, 4], [mesh.wei, 4]].forEach(([data, n], i) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.idx), gl.STATIC_DRAW);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, MAP, MAP, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const rb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, MAP, MAP);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);

  // Ongles et articulations, dans la pose de repos
  gl.useProgram(main.p);
  const n1 = [];
  const n2 = [];
  const n3 = [];
  const k = [];
  const tendons = [];
  const creases = [];
  const w0 = rig.wrist;
  const widths = [0, 0.0066, 0.0053, 0.0056, 0.0053, 0.0044];
  for (let f = 1; f <= 5; f++) {
    const fg = rig.fingers[f];
    const d = fg.t.map((v, i) => v - fg.c[i]);
    const l = Math.hypot(...d);
    const dir = d.map((v) => v / l);
    const up0 = fg.back || [0, 0, 1];
    const c = up0.map((v, i) => v - dir[i] * (up0[0] * dir[0] + up0[1] * dir[1] + up0[2] * dir[2]));
    const cl = Math.hypot(...c);
    n1.push(...fg.t, widths[f]);
    n2.push(...dir);
    n3.push(...c.map((v) => v / cl));
    k.push(...fg.b, 0.011, ...fg.c, 0.008);
    creases.push(fg.c[0], fg.c[1], dir[0], dir[1]);
    if (f > 1) creases.push(fg.b[0], fg.b[1], dir[0], dir[1]);
    if (f > 1) tendons.push(w0[0] + (3.5 - f) * 0.004, w0[1] + 0.01, fg.a[0], fg.a[1]);
    if (f > 1) k.push(fg.a[0], fg.a[1], fg.a[2] + 0.01, 0.013);
  }
  gl.uniform4fv(main.u.N1, n1);
  gl.uniform3fv(main.u.N2, n2);
  gl.uniform3fv(main.u.N3, n3);
  gl.uniform1i(main.u.skinMap, 1);
  gl.uniform1i(main.u.shadowMap, 0);
  bakeSkin(gl, k, tendons, creases);
  canvas.addEventListener('webglcontextlost', () => (engine = undefined)); // recréé à l'image suivante
  return { canvas, gl, main, depth, cast, fbo, count: mesh.idx.length };
}

function bakeSkin(gl, K, T, C) {
  const size = 1024;
  const bake = program(gl, BAKE_VERT, BAKE_FRAG);
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.useProgram(bake.p);
  gl.uniform4fv(bake.u.K, K);
  gl.uniform4fv(bake.u.T, T);
  gl.uniform4fv(bake.u.C, C);
  const saved = gl.getVertexAttrib(0, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  for (const i of [1, 2, 3]) gl.disableVertexAttribArray(i);
  gl.viewport(0, 0, size, size);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  for (const i of [1, 2, 3]) gl.enableVertexAttribArray(i);
  gl.bindBuffer(gl.ARRAY_BUFFER, saved);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.activeTexture(gl.TEXTURE0);
}

// Matrice de la lumière, cadrée sur la main
function lightRows(c) {
  const L = [-0.35, 0.45, 0.85].map((v) => v / Math.hypot(0.35, 0.45, 0.85));
  const X = [L[2], 0, -L[0]].map((v) => v / Math.hypot(L[2], L[0]));
  const Y = [L[1] * X[2] - L[2] * X[1], L[2] * X[0] - L[0] * X[2], L[0] * X[1] - L[1] * X[0]];
  const r = 0.16;
  const line = (v, s) => [v[0] * s, v[1] * s, v[2] * s, -(v[0] * c[0] + v[1] * c[1] + v[2] * c[2]) * s];
  return [line(X, 1 / r), line(Y, 1 / r), line(L, -1 / 0.2)];
}

/**
 * Dessine une main. tips : bouts des doigts en mètres (x depuis la gauche de l'écran, y vers le haut depuis le bas
 * du clavier), bodyX : place du corps, box : { x, y, w, h } en mètres (y = bas), scale : pixels par mètre.
 * free, pose : voir solveHand (pose est donnée dans le repère de la main gauche : x inversé pour la droite). Renvoie { canvas, tips (bouts des doigts obtenus) }, null si la 3D est indisponible, ou undefined si le modèle n'est pas encore chargé.
 */
const layers = {};

// Qualité : baissée d'un cran quand l'appareil ne suit pas (finesse de l'image, nombre de passages de l'ombre)
const QUALITY = [{ res: 1, passes: 7 }, { res: 0.75, passes: 5 }, { res: 0.5, passes: 3 }];
const pace = { level: 0, last: 0, slow: 0, count: 0 };
function measurePace() {
  const now = performance.now();
  const dt = now - pace.last;
  pace.last = now;
  if (dt < 2 || dt > 250) return; // deuxième main de la même image, ou reprise après une pause
  pace.count++;
  if (dt > 27) pace.slow++;
  if (pace.count >= 60) {
    if (pace.slow > 36 && pace.level < QUALITY.length - 1) pace.level++;
    pace.count = pace.slow = 0;
  }
}
export function renderHand(hand, { tips, free, black, pose: palm, other, bodyX, box, scale, skin }) {
  if (engine === null) return null;
  if (!model) {
    loadHands();
    return undefined;
  }
  if (!engine) {
    try {
      engine = createEngine();
    } catch (e) {
      console.warn('Mains :', e.message);
      engine = null;
    }
    if (!engine) return null;
  }
  scale *= QUALITY[pace.level].res;
  const w = Math.max(1, Math.ceil(box.w * scale));
  const h = Math.max(1, Math.ceil(box.h * scale));
  const layer = (layers[hand] ||= { canvas: document.createElement('canvas'), key: '' });
  // Main immobile : l'image précédente suffit
  const key = `${w},${h},${skin},${box.x.toFixed(4)},${box.y.toFixed(4)},${[...tips.slice(1).flat(), ...free.slice(1), palm.x, palm.y, palm.yaw, palm.z, palm.armYaw, palm.roll, ...(palm.calm ? palm.calm.slice(1).flat() : []), ...(other ? [other.edge, other.mid, other.k] : [])].map((v) => v.toFixed(4))}`;
  if (layer.key === key) return layer;

  measurePace();
  const mirror = hand === 'R' ? -1 : 1;
  const flip = (t) => [t[0] * mirror, t[1], t[2]];
  const pose = solveHand(model.rig, tips.map((t) => t && flip(t)), free, bodyX * mirror, { black, pose: palm, other: other && { edge: other.edge * mirror, mid: other.mid * mirror, k: other.k } });
  const { canvas, gl, main, depth, cast, fbo, count } = engine;
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  const bones = new Float32Array(pose.bones.flat());
  const centre = flip([(pose.wrist[0] + tips[3][0] * mirror) / 2, (pose.wrist[1] + tips[3][1]) / 2, 0.02]);
  const light = lightRows(centre);
  const frame = [box.x + box.w / 2, box.y + box.h / 2, 2 / box.w, 2 / box.h];
  const use = (prog) => {
    gl.useProgram(prog.p);
    gl.uniform4fv(prog.u.B, bones);
    gl.uniform1f(prog.u.mirror, mirror);
    if (prog.u.frame) gl.uniform4fv(prog.u.frame, frame);
    if (prog.u.lightX) ['lightX', 'lightY', 'lightZ'].forEach((n, i) => gl.uniform4fv(prog.u[n], light[i]));
  };
  const draw = () => gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);

  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.viewport(0, 0, MAP, MAP);
  gl.clearColor(1, 1, 1, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  use(depth);
  draw();

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, canvas.height - h, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const { passes } = QUALITY[pace.level];
  use(cast);
  gl.uniform1f(cast.u.dark, 0.84 / passes);
  for (let i = 0; i < passes; i++) {
    const r = Math.sqrt((i + 0.5) / passes) * 0.42;
    gl.uniform3f(cast.u.lamp, 0.41 + Math.cos(i * 2.4) * r, -0.3 + Math.sin(i * 2.4) * r, i);
    draw();
  }
  gl.disable(gl.BLEND);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  use(main);
  const s = SKINS[skin] || SKINS.golden;
  gl.uniform3fv(main.u.skin, s.skin);
  gl.uniform3fv(main.u.blood, s.blood);
  gl.uniform3fv(main.u.cloth, SLEEVE);
  draw();
  if (gl.isContextLost()) return undefined;

  layer.canvas.width = w;
  layer.canvas.height = h;
  layer.canvas.getContext('2d').drawImage(canvas, 0, 0, w, h, 0, 0, w, h);
  layer.key = key;
  layer.tips = pose.tips.map((t) => t && flip(t));
  return layer;
}
