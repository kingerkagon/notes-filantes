// Rendu réaliste d'une main vue de dessus (WebGL).
//
// La main est un relief : chaque phalange est un cône arrondi, fondu dans les suivants. Pour chaque pixel on
// calcule la hauteur de la peau, son orientation, puis la lumière. Une seule passe, sans texture ni modèle 3D.
// Unité : la largeur d'une touche blanche (env. 23 mm). x va du pouce vers l'auriculaire, y vers le poignet.

const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }';

const FRAG = `
precision highp float;
uniform vec4 J[20];   // 5 doigts x 4 points (base, 2 articulations, bout) : x, y, hauteur, rayon
uniform vec4 P[14];   // paume : 7 segments (2 points chacun)
uniform vec4 view;    // origine (x, y), unités par pixel, hauteur du canvas en pixels
uniform float side;   // 1 = main droite, -1 = main gauche
uniform vec3 skin;
uniform vec3 blood;   // teinte des zones irriguées (articulations, bouts des doigts)
uniform vec3 rim;     // couleur de la main dans l'appli

// Segment : x = distance signée à la silhouette, y = hauteur
vec2 seg(vec2 p, vec4 a, vec4 b) {
  vec2 ab = b.xy - a.xy;
  float t = clamp(dot(p - a.xy, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
  float r = mix(a.w, b.w, t);
  float d = length(p - a.xy - ab * t);
  float q = d / r;
  float round_ = q < 0.8 ? sqrt(1.0 - q * q) : 0.6 - (q - 0.8) * 1.3333; // sphère, prolongée en pente
  return vec2(d - r, mix(a.z, b.z, t) + min(r, 0.46) * round_);
}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
vec2 join(vec2 a, vec2 b, float k, float kh) { return vec2(smin(a.x, b.x, k), -smin(-a.y, -b.y, kh)); }

vec2 palm(vec2 p) {
  vec2 h = seg(p, P[0], P[1]);
  for (int i = 1; i < 7; i++) h = join(h, seg(p, P[i * 2], P[i * 2 + 1]), 0.5, 0.42);
  return h;
}
vec2 finger(vec2 p, int f) {
  vec2 h = vec2(9.0, -9.0);
  for (int i = 0; i < 5; i++) {
    if (i != f) continue;
    h = seg(p, J[i * 4], J[i * 4 + 1]);
    h = join(h, seg(p, J[i * 4 + 1], J[i * 4 + 2]), 0.06, 0.1);
    h = join(h, seg(p, J[i * 4 + 2], J[i * 4 + 3]), 0.06, 0.1);
  }
  return h;
}
// Main entière. info : x = doigt le plus haut (-1 = paume), y = distance au doigt voisin
vec2 hand(vec2 p, out vec2 info) {
  vec2 pal = palm(p);
  vec2 best = pal;
  float bestF = -9.0;
  float second = 9.0;
  float own = 9.0;
  info = vec2(-1.0, 9.0);
  for (int f = 0; f < 5; f++) {
    vec2 fi = finger(p, f);
    vec2 h = join(pal, fi, 0.5, 0.55);
    best.x = min(best.x, h.x);
    if (fi.x < 0.02 && h.y > bestF) {
      if (own < second) second = own;
      own = fi.x;
      bestF = h.y;
      info.x = float(f);
    } else second = min(second, fi.x);
    best.y = max(best.y, h.y);
  }
  info.y = mix(9.0, second, smoothstep(-0.25, 0.12, pal.x)); // sur le dos de la main, plus de creux entre les doigts
  return best;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, view.w - gl_FragCoord.y);
  vec2 p = view.xy + px * view.z;
  p.x *= side;
  vec2 info, tmp;
  vec2 h = hand(p, info);
  float aa = view.z * 0.9;
  float cover = 1.0 - smoothstep(-aa, aa, h.x);

  // Ombre portée sur les touches (lumière en haut à gauche de l'écran) et fin liseré de couleur
  vec2 sp = p - vec2(0.24 * side, 0.12);
  float sd = hand(sp, tmp).x;
  float shade = (1.0 - smoothstep(-0.3, 0.34, sd)) * 0.5;
  float halo = (1.0 - smoothstep(0.0, 0.16, h.x)) * 0.55;
  vec3 under = mix(vec3(0.03, 0.02, 0.03), rim, halo);
  float underA = max(shade, halo);
  if (cover < 0.004) { gl_FragColor = vec4(under * underA, underA); return; }

  // Orientation de la peau
  float e = max(view.z, 0.018);
  float hx = hand(p + vec2(e, 0.0), tmp).y - hand(p - vec2(e, 0.0), tmp).y;
  float hy = hand(p + vec2(0.0, e), tmp).y - hand(p - vec2(0.0, e), tmp).y;
  vec3 n = normalize(vec3(-hx * side, -hy, 2.0 * e * 1.15));

  vec3 col = skin;
  float gloss = 0.16;
  float red = 0.0;
  float crease = 0.0;
  float nail = 0.0;
  float nailEdge = 0.0;
  float lunula = 0.0;
  for (int f = 0; f < 5; f++) {
    vec4 a = J[f * 4], b = J[f * 4 + 1], c = J[f * 4 + 2], d = J[f * 4 + 3];
    float mine = abs(info.x - float(f)) < 0.5 ? 1.0 : 0.0;
    // Articulations : peau plus rouge et petits plis en travers
    red += (exp(-dot(p - a.xy, p - a.xy) * 5.0) * 0.55);
    red += mine * (exp(-dot(p - b.xy, p - b.xy) * 9.0) * 0.8 + exp(-dot(p - c.xy, p - c.xy) * 12.0) * 0.5 + exp(-dot(p - d.xy, p - d.xy) * 7.0) * 0.7);
    vec2 u1 = normalize(c.xy - a.xy);
    float s1 = dot(p - b.xy, u1);
    float w1 = dot(p - b.xy, vec2(-u1.y, u1.x)) / b.w;
    crease += mine * exp(-s1 * s1 * 60.0) * (1.0 - smoothstep(0.35, 0.85, abs(w1))) * (0.5 + 0.5 * cos((s1 + w1 * w1 * 0.05) * 58.0));
    vec2 u = normalize(d.xy - c.xy);
    float s2 = dot(p - c.xy, u);
    float w2 = dot(p - c.xy, vec2(-u.y, u.x)) / c.w;
    crease += mine * 0.7 * exp(-s2 * s2 * 160.0) * (1.0 - smoothstep(0.3, 0.8, abs(w2))) * (0.5 + 0.5 * cos(s2 * 75.0));
    // Ongle : rectangle arrondi au bout du doigt (le pouce repose sur le côté, son ongle est décalé)
    float off = f == 0 ? 0.16 : 0.0;
    vec2 q = vec2(dot(p - d.xy, vec2(-u.y, u.x)) - off * d.w, dot(p - d.xy, u) - d.w * 0.22) / d.w;
    vec2 half_ = f == 0 ? vec2(0.62, 0.62) : vec2(0.58, 0.60);
    vec2 k = abs(q) - half_ + 0.38;
    float nd = length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - 0.38;
    float na = view.z / d.w;
    nail = max(nail, mine * (1.0 - smoothstep(-na, na, nd)));
    nailEdge = max(nailEdge, mine * (1.0 - smoothstep(0.0, 0.09 + na, abs(nd))));
    lunula = max(lunula, mine * (1.0 - smoothstep(0.2, 0.3, length(q - vec2(0.0, -half_.y - 0.02)))));
    lunula = max(lunula, mine * 0.8 * smoothstep(half_.y - 0.13, half_.y - 0.07, q.y));
  }
  col = mix(col, blood, clamp(red, 0.0, 1.0) * 0.3);
  // Légères irrégularités de la peau
  float grain = sin(p.x * 9.0 + sin(p.y * 7.0) * 1.7) * sin(p.y * 8.0 + sin(p.x * 6.0));
  col *= 1.0 + grain * 0.012;
  col *= 1.0 - clamp(crease, 0.0, 1.0) * 0.17;
  vec3 nailCol = mix(mix(skin, vec3(1.0, 0.80, 0.77), 0.55), vec3(1.0, 0.95, 0.91), lunula * 0.55);
  col = mix(col, nailCol, nail * 0.85);
  col *= 1.0 - nailEdge * 0.16;
  gloss = mix(gloss, 0.5, nail);

  // Lumière principale douce, lumière du ciel, et rougeur de la peau à la limite de l'ombre
  vec3 L = normalize(vec3(-0.45, -0.5, 0.95));
  float nl = dot(n, L);
  vec3 wrap = clamp((nl + vec3(0.42, 0.26, 0.20)) / vec3(1.42, 1.26, 1.20), 0.0, 1.0);
  vec3 light = wrap * vec3(1.02, 0.98, 0.93) + (0.5 + 0.5 * n.z) * vec3(0.16, 0.17, 0.20);
  // Creux entre les doigts et bord inférieur : moins de lumière
  float ao = mix(0.6, 1.0, smoothstep(-0.02, 0.2, info.y)) * mix(0.72, 1.0, smoothstep(0.0, 0.2, -h.x));
  ao *= mix(0.82, 1.0, smoothstep(0.35, 1.0, h.y));
  col *= light * ao;
  float sp1 = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), mix(18.0, 60.0, nail));
  col += sp1 * gloss * vec3(1.0, 0.97, 0.93) * ao;

  float al = cover + underA * (1.0 - cover);
  gl_FragColor = vec4(col * cover + under * underA * (1.0 - cover), al);
}`;

export const SKINS = {
  light: { label: 'Claire', skin: [0.94, 0.76, 0.65], blood: [0.9, 0.52, 0.45] },
  golden: { label: 'Dorée', skin: [0.86, 0.65, 0.5], blood: [0.79, 0.45, 0.36] },
  olive: { label: 'Mate', skin: [0.72, 0.51, 0.37], blood: [0.64, 0.36, 0.27] },
  brown: { label: 'Brune', skin: [0.52, 0.34, 0.24], blood: [0.44, 0.24, 0.17] },
  dark: { label: 'Foncée', skin: [0.35, 0.22, 0.16], blood: [0.3, 0.16, 0.12] },
};

let ctx3d; // undefined = pas encore essayé, null = indisponible

function setup() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('Mains :', gl.getShaderInfoLog(s));
      return null;
    }
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, 'a');
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
  const u = {};
  for (const name of ['J', 'P', 'view', 'side', 'skin', 'blood', 'rim']) u[name] = gl.getUniformLocation(prog, name);
  // Contexte perdu (appli en arrière-plan) : on repart de zéro à l'image suivante
  canvas.addEventListener('webglcontextlost', () => (ctx3d = undefined));
  return { canvas, gl, u, keys: {} };
}

/**
 * Dessine une main et renvoie le canvas (à recopier), ou null si WebGL manque.
 * box : { x, y, w, h } en unités (x déjà dans le sens de l'écran) ; scale : pixels par unité
 */
const layers = {};
export function renderHand(hand, { joints, palm, box, scale, skin, rim }) {
  if (ctx3d === undefined) ctx3d = setup();
  if (!ctx3d) return null;
  const { canvas, gl, u } = ctx3d;
  const w = Math.ceil(box.w * scale);
  const h = Math.ceil(box.h * scale);
  const layer = (layers[hand] ||= { canvas: document.createElement('canvas'), key: '' });
  // Main immobile : l'image précédente suffit
  const key = [w, h, scale, skin, rim, box.x, box.y, ...joints, ...palm].map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join();
  if (layer.key === key) return layer.canvas;
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  const s = SKINS[skin] || SKINS.golden;
  gl.viewport(0, canvas.height - h, w, h);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, canvas.height - h, w, h);
  gl.uniform4fv(u.J, joints);
  gl.uniform4fv(u.P, palm);
  gl.uniform4f(u.view, box.x, box.y, 1 / scale, canvas.height);
  gl.uniform1f(u.side, hand === 'L' ? -1 : 1);
  gl.uniform3fv(u.skin, s.skin);
  gl.uniform3fv(u.blood, s.blood);
  gl.uniform3fv(u.rim, rim);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (gl.isContextLost()) return null;
  layer.canvas.width = w;
  layer.canvas.height = h;
  layer.canvas.getContext('2d').drawImage(canvas, 0, 0, w, h, 0, 0, w, h);
  layer.key = key;
  return layer.canvas;
}
