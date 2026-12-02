// The Quiet Mirror — real-time "signs of depression" face filter.
// Everything runs in the browser: MediaPipe Face Landmarker finds the face,
// a single WebGL2 shader warps the features and shifts the colour.

const MP_VERSION = '0.10.14';
const MP_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_CDN = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const MAX_FACES = 3;
const MAX_P = 64;   // warp control points
const MAX_E = 24;   // colour-mask ellipses
const STORE_KEY = 'quiet-mirror-settings-v1';

// ---------------------------------------------------------------- settings
const DEFAULTS = {
  mode: 'split',          // split | full | breathe
  strength: 1.0,          // 1 = designed amount; up to 1.6 for viewing from a distance
  zoom: 1.25,
  reveal: true,           // ease the effect in when a new visitor arrives
  revealSeconds: 4,
  period: 12,             // seconds per in/out cycle in "breathe" mode
  autoFrame: true,
  text: true,
  mirror: true,
  camera: '',
  labelA: 'You',
  labelB: 'You, with depression',
  headline: '',
  caption: '',
  help: '',
};
const SAVED_KEYS = ['mode', 'strength', 'zoom', 'reveal', 'autoFrame', 'text', 'mirror', 'camera'];

const cfg = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
  for (const k of SAVED_KEYS) if (k in saved) cfg[k] = saved[k];
} catch { /* storage unavailable */ }

const params = new URLSearchParams(location.search);
for (const [k, v] of params) {
  if (!(k in DEFAULTS)) continue;
  const t = typeof DEFAULTS[k];
  cfg[k] = t === 'number' ? Number(v) : t === 'boolean' ? !/^(0|false|no|off)$/i.test(v) : v;
}
const testSource = params.get('src'); // ?src=image-or-video.url for testing without a camera
if (testSource && !params.has('mirror')) cfg.mirror = false;

function save() {
  try {
    const out = {};
    for (const k of SAVED_KEYS) out[k] = cfg[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(out));
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- DOM
const $ = (id) => document.getElementById(id);
const canvas = $('view');
const video = $('video');
const statusEl = $('status');

if (cfg.headline) $('headline').textContent = cfg.headline;
if (cfg.caption) $('caption').textContent = cfg.caption;
if (cfg.help) $('help').textContent = cfg.help;
$('label-a').textContent = cfg.labelA;
$('label-b').textContent = cfg.labelB;

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('error', isError);
}

// ---------------------------------------------------------------- WebGL
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });

const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
#define MAX_P ${MAX_P}
#define MAX_E ${MAX_E}

uniform sampler2D u_tex;
uniform vec2  u_video;    // source size in px
uniform vec4  u_vp;       // viewport x, y, w, h (device px)
uniform float u_scale;    // screen px per video px
uniform vec2  u_focus;    // video px shown at viewport centre
uniform float u_mirror;
uniform float u_s;        // effect strength

uniform int   u_np;
uniform vec4  u_pt[MAX_P];  // x, y, dx, dy   (video px)
uniform float u_pr[MAX_P];  // radius        (video px)

uniform int   u_ne;
uniform vec4  u_ea[MAX_E];  // cx, cy, rx, ry
uniform vec4  u_eb[MAX_E];  // axis cos, axis sin, type, -

out vec4 o;

float ellQ(vec2 p, vec4 a, vec4 b) {
  vec2 d = p - a.xy;
  vec2 r = vec2(dot(d, b.xy), dot(d, vec2(-b.y, b.x)));
  return length(r / a.zw);
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 fc = gl_FragCoord.xy - u_vp.xy;
  vec2 sp = vec2(fc.x, u_vp.w - fc.y);               // top-left origin
  vec2 off = (sp - 0.5 * u_vp.zw) / u_scale;
  if (u_mirror > 0.5) off.x = -off.x;
  vec2 px = u_focus + off;                            // video px for this pixel

  // ---- geometry: sum of gaussian displacements (backward mapping)
  vec2 src = px;
  if (u_s > 0.0) {
    vec2 disp = vec2(0.0);
    for (int i = 0; i < MAX_P; i++) {
      if (i >= u_np) break;
      vec4 p = u_pt[i];
      vec2 d = px - p.xy;
      float r = u_pr[i];
      disp += p.zw * exp(-dot(d, d) / (r * r));
    }
    src = px - disp * u_s;
  }

  vec2 uv = src / u_video;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { o = vec4(0.05, 0.055, 0.06, 1.0); return; }
  vec3 c = texture(u_tex, uv).rgb;

  // ---- colour
  if (u_s > 0.0) {
    float face = 0.0, under = 0.0, lips = 0.0, sock = 0.0, rim = 0.0;
    for (int i = 0; i < MAX_E; i++) {
      if (i >= u_ne) break;
      vec4 a = u_ea[i];
      vec4 b = u_eb[i];
      float q = ellQ(src, a, b);
      int t = int(b.z + 0.5);
      if (t == 0)      face  = max(face,  1.0 - smoothstep(0.45, 1.05, q));
      else if (t == 1) under = max(under, 1.0 - smoothstep(0.0, 1.0, q));
      else if (t == 2) lips  = max(lips,  1.0 - smoothstep(0.55, 1.0, q));
      else if (t == 3) sock  = max(sock,  1.0 - smoothstep(0.15, 1.0, q));
      else             rim   = max(rim,   1.0 - smoothstep(0.25, 1.0, q));
    }
    float s = clamp(u_s, 0.0, 2.0);

    // the whole picture loses a little life
    float L = luma(c);
    c = mix(c, vec3(L), 0.10 * s);

    // pallor: less flush, slightly sallow and flat
    vec3 sallow = vec3(L) * vec3(1.04, 1.01, 0.95);
    c = mix(c, sallow, clamp(0.24 * s * face, 0.0, 1.0));
    c = mix(c, c * 0.96 + 0.02, clamp(0.35 * s * face, 0.0, 1.0));

    // hollow, shadowed eyes
    c *= mix(vec3(1.0), vec3(0.93, 0.91, 0.93), clamp(sock * s, 0.0, 1.0));
    c *= mix(vec3(1.0), vec3(0.85, 0.79, 0.80), clamp(under * s, 0.0, 1.0));
    c = mix(c, c * vec3(1.05, 0.92, 0.93), clamp(rim * s * 0.5, 0.0, 1.0));

    // lips lose colour
    float Lc = luma(c);
    c = mix(c, vec3(Lc) * vec3(1.06, 0.99, 0.98) + 0.015, clamp(lips * s * 0.22, 0.0, 1.0));

    // slightly heavier light
    vec2 v = sp / u_vp.zw - 0.5;
    c *= 1.0 - min(s, 1.0) * 0.22 * smoothstep(0.3, 0.85, length(v));
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function compile(type, srcText) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, srcText);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

let prog, U;
function initGL() {
  prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  U = {};
  for (const n of ['u_tex', 'u_video', 'u_vp', 'u_scale', 'u_focus', 'u_mirror', 'u_s', 'u_np', 'u_pt', 'u_pr', 'u_ne', 'u_ea', 'u_eb']) {
    U[n] = gl.getUniformLocation(prog, n);
  }
  gl.bindVertexArray(gl.createVertexArray());
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(U.u_tex, 0);
}

// ---------------------------------------------------------------- face geometry
// Each warp: landmark indices, move "up the face", move "toward the midline", radius.
// All amounts are fractions of the face height (forehead → chin).
const WARPS = [
  [[107, 336], 0.020, 0.004, 0.055],  // inner brows lift (the "grief" brow)
  [[55, 285], 0.016, 0.004, 0.045],
  [[105, 334], 0.004, 0.000, 0.040],
  [[70, 300], -0.011, 0.000, 0.050],  // outer brows drop
  [[46, 276], -0.010, 0.000, 0.045],
  [[159, 386], -0.0075, 0.000, 0.028], // upper eyelids droop
  [[61, 291], -0.017, 0.004, 0.045],  // mouth corners turn down
  [[17], 0.005, 0.000, 0.050],        // chin pushes lower lip up slightly
  [[234, 454], 0.000, 0.012, 0.100],  // face a little narrower / gaunt
  [[132, 361], 0.000, 0.010, 0.080],
];
const EYES = [[33, 133, 159, 145], [263, 362, 386, 374]]; // outer, inner, upper lid, lower lid

const ptBuf = new Float32Array(MAX_P * 4);
const prBuf = new Float32Array(MAX_P);
const eaBuf = new Float32Array(MAX_E * 4);
const ebBuf = new Float32Array(MAX_E * 4);
let np = 0, ne = 0;

function addPoint(p, d, r) {
  if (np >= MAX_P) return;
  ptBuf.set([p[0], p[1], d[0], d[1]], np * 4);
  prBuf[np++] = Math.max(r, 1);
}
function addEll(c, rx, ry, axis, type) {
  if (ne >= MAX_E) return;
  eaBuf.set([c[0], c[1], Math.max(rx, 1), Math.max(ry, 1)], ne * 4);
  ebBuf.set([axis[0], axis[1], type, 0], ne * 4);
  ne++;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const along = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function faceFrame(f) {
  const P = (i) => [f[2 * i], f[2 * i + 1]];
  const top = P(10), chin = P(152);
  const faceH = dist(top, chin) || 1;
  const up = [(top[0] - chin[0]) / faceH, (top[1] - chin[1]) / faceH];
  const side = [-up[1], up[0]];
  return { P, top, chin, faceH, up, side, centre: mid(top, chin) };
}

function buildUniforms() {
  np = 0; ne = 0;
  for (const f of faces) {
    const { P, faceH, up, side, centre } = faceFrame(f);
    for (const [idxs, du, din, r] of WARPS) {
      for (const i of idxs) {
        const p = P(i);
        const sideOfMid = (p[0] - centre[0]) * side[0] + (p[1] - centre[1]) * side[1];
        const inward = sideOfMid > 0 ? -1 : 1;
        const d = [
          (up[0] * du + side[0] * din * inward) * faceH,
          (up[1] * du + side[1] * din * inward) * faceH,
        ];
        addPoint(p, d, r * faceH);
      }
    }
    // colour masks
    addEll(centre, dist(P(234), P(454)) * 0.52, faceH * 0.53, side, 0);
    for (const [o, i, ul, ll] of EYES) {
      const eyeW = dist(P(o), P(i));
      const lower = P(ll), upper = P(ul);
      addEll(along(lower, up, -0.34 * eyeW), 0.64 * eyeW, 0.34 * eyeW, side, 1);
      addEll(along(upper, up, 0.22 * eyeW), 0.64 * eyeW, 0.30 * eyeW, side, 3);
      addEll(along(lower, up, -0.04 * eyeW), 0.48 * eyeW, 0.09 * eyeW, side, 4);
    }
    addEll(mid(P(13), P(14)), dist(P(61), P(291)) * 0.6, dist(P(0), P(17)) * 0.65, side, 2);
  }
  gl.uniform1i(U.u_np, np);
  gl.uniform4fv(U.u_pt, ptBuf);
  gl.uniform1fv(U.u_pr, prBuf);
  gl.uniform1i(U.u_ne, ne);
  gl.uniform4fv(U.u_ea, eaBuf);
  gl.uniform4fv(U.u_eb, ebBuf);
}

// ---------------------------------------------------------------- tracking
let landmarker = null;
let faces = [];          // Float32Array(478*2) per face, video px, smoothed
let lastFaceAt = -1e9;
let faceArrivedAt = -1e9;

function updateFaces(list, W, H) {
  const next = list.slice(0, MAX_FACES).map((lm) => {
    const a = new Float32Array(lm.length * 2);
    for (let i = 0; i < lm.length; i++) { a[2 * i] = lm[i].x * W; a[2 * i + 1] = lm[i].y * H; }
    return a;
  });
  // temporal smoothing, matched to the nearest previous face (nose tip = landmark 1)
  for (const n of next) {
    let best = null, bestD = Infinity;
    for (const p of faces) {
      const d = Math.hypot(n[2] - p[2], n[3] - p[3]);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!best || best.length !== n.length) continue;
    const faceH = Math.hypot(n[20] - n[304], n[21] - n[305]) || 1; // 10 ↔ 152
    if (bestD > faceH * 0.5) continue;
    const a = Math.min(1, 0.35 + (bestD / faceH) * 10); // follow fast motion, calm small jitter
    for (let i = 0; i < n.length; i++) n[i] = best[i] + (n[i] - best[i]) * a;
  }
  faces = next;
}

async function urlExists(url) {
  try { return (await fetch(url, { method: 'HEAD' })).ok; } catch { return false; }
}

async function loadLandmarker() {
  // Use ./vendor/ if it has been populated (offline exhibition use), otherwise the CDN.
  const local = await urlExists('vendor/face_landmarker.task');
  const base = local ? new URL('vendor', location.href).href : MP_CDN;
  const { FaceLandmarker, FilesetResolver } = await import(`${base}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(local ? base : `${MP_CDN}/wasm`);
  const modelAssetPath = local ? `${base}/face_landmarker.task` : MODEL_CDN;
  const make = (delegate) => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath, delegate },
    runningMode: 'VIDEO',
    numFaces: MAX_FACES,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try { return await make('GPU'); } catch (e) { console.warn('GPU delegate failed, using CPU', e); return make('CPU'); }
}

// ---------------------------------------------------------------- source (camera or test file)
const source = { el: null, isVideo: true, w: 0, h: 0 };

async function startCamera() {
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: cfg.camera ? { ...base, deviceId: { exact: cfg.camera } } : base,
    });
  } catch (e) {
    if (!cfg.camera) throw e;
    cfg.camera = '';
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: base });
  }
  if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
  video.srcObject = stream;
  await video.play();
  Object.assign(source, { el: video, isVideo: true });
  populateCameras();
}

async function startTestSource(url) {
  if (/\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(url)) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    Object.assign(source, { el: img, isVideo: false });
  } else {
    video.src = url;
    video.loop = true;
    await video.play();
    Object.assign(source, { el: video, isVideo: true });
  }
}

function sourceSize() {
  const el = source.el;
  if (!el) return [0, 0];
  return source.isVideo ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight];
}

// ---------------------------------------------------------------- render loop
let lastVideoTime = -1;
let uploadedStill = false;
let stillDetected = false;
let lastNow = performance.now();
let reveal = 0;               // 0..1 progress of the reveal
const focus = [0, 0];
let focusInit = false;
let dpr = 1;

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

const ease = (t) => t * t * (3 - 2 * t);

function currentLayout() {
  if (cfg.mode !== 'split') return 'full';
  return canvas.width >= canvas.height ? 'split-h' : 'split-v';
}

function panels(layout) {
  const W = canvas.width, H = canvas.height;
  const gap = Math.round(4 * dpr);
  if (layout === 'split-h') {
    const w = Math.floor((W - gap) / 2);
    return [{ vp: [0, 0, w, H], fx: false }, { vp: [W - w, 0, w, H], fx: true }];
  }
  if (layout === 'split-v') {
    const h = Math.floor((H - gap) / 2);
    return [{ vp: [0, H - h, W, h], fx: false }, { vp: [0, 0, W, h], fx: true }];
  }
  return [{ vp: [0, 0, W, H], fx: true }];
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  const [W, H] = sourceSize();
  if (!W || !H) return;

  // new frame → upload + detect
  let fresh = false;
  if (source.isVideo) {
    if (source.el.readyState >= 2 && source.el.currentTime !== lastVideoTime) { lastVideoTime = source.el.currentTime; fresh = true; }
  } else if (!uploadedStill) { uploadedStill = true; fresh = true; }

  if (fresh) {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source.el);
  }
  // a still test image is detected once, as soon as the model is ready
  const detectStill = !source.isVideo && landmarker && !stillDetected;
  if ((fresh || detectStill) && landmarker) {
    if (!source.isVideo) stillDetected = true;
    {
      try {
        const res = landmarker.detectForVideo(source.el, now);
        updateFaces(res.faceLandmarks || [], W, H);
      } catch (e) { console.warn(e); }
    }
  }

  const hasFace = faces.length > 0;
  if (hasFace) {
    if (now - lastFaceAt > 1500) faceArrivedAt = now;
    lastFaceAt = now;
  }
  const away = (now - lastFaceAt) / 1000;
  if (hasFace) reveal = Math.min(1, reveal + dt / Math.max(0.1, cfg.revealSeconds));
  else if (away > 1.5) reveal = Math.max(0, reveal - dt / 1.2);

  let s = cfg.strength * (cfg.reveal ? ease(reveal) : 1);
  if (cfg.mode === 'breathe') {
    const t = (now - faceArrivedAt) / 1000;
    s = cfg.strength * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / Math.max(2, cfg.period))) * (hasFace || away < 1.5 ? 1 : 0);
  }

  $('hint').hidden = !(landmarker && away > 2.5);
  $('label-b').style.opacity = cfg.mode === 'split' ? 1 : Math.min(1, s / Math.max(0.01, cfg.strength) * 1.2);

  // auto-framing target
  let target = [W / 2, H / 2];
  if (cfg.autoFrame && hasFace) {
    const { centre, up, faceH } = faceFrame(faces[0]);
    target = along(centre, up, -0.2 * faceH); // keep the face above the text band
  }
  if (!focusInit) { focus[0] = target[0]; focus[1] = target[1]; focusInit = true; }
  const k = 1 - Math.exp(-dt * 3);
  focus[0] += (target[0] - focus[0]) * k;
  focus[1] += (target[1] - focus[1]) * k;

  resize();
  const layout = currentLayout();
  document.body.className = `layout-${layout}` + (cfg.text ? '' : ' no-text') + (document.body.classList.contains('idle') ? ' idle' : '');

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.05, 0.055, 0.06, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  buildUniforms();
  gl.uniform2f(U.u_video, W, H);
  gl.uniform1f(U.u_mirror, cfg.mirror ? 1 : 0);

  for (const p of panels(layout)) {
    const [x, y, w, h] = p.vp;
    const scale = Math.max(w / W, h / H) * Math.max(1, cfg.zoom);
    const ex = w / (2 * scale), ey = h / (2 * scale);
    const fx = ex >= W / 2 ? W / 2 : Math.min(W - ex, Math.max(ex, focus[0]));
    const fy = ey >= H / 2 ? H / 2 : Math.min(H - ey, Math.max(ey, focus[1]));
    gl.viewport(x, y, w, h);
    gl.uniform4f(U.u_vp, x, y, w, h);
    gl.uniform1f(U.u_scale, scale);
    gl.uniform2f(U.u_focus, fx, fy);
    gl.uniform1f(U.u_s, p.fx ? s : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// ---------------------------------------------------------------- settings UI
const ui = {
  mode: $('set-mode'), strength: $('set-strength'), zoom: $('set-zoom'), reveal: $('set-reveal'),
  autoFrame: $('set-autoframe'), text: $('set-text'), mirror: $('set-mirror'), camera: $('set-camera'),
};

function syncUI() {
  ui.mode.value = cfg.mode;
  ui.strength.value = cfg.strength;
  ui.zoom.value = cfg.zoom;
  ui.reveal.checked = cfg.reveal;
  ui.autoFrame.checked = cfg.autoFrame;
  ui.text.checked = cfg.text;
  ui.mirror.checked = cfg.mirror;
  ui.camera.value = cfg.camera;
  $('out-strength').textContent = `${Math.round(cfg.strength * 100)}%`;
  $('dial-strength').value = cfg.strength;
  $('dial-out').textContent = `${Math.round(cfg.strength * 100)}%`;
  $('out-zoom').textContent = `${Number(cfg.zoom).toFixed(2)}×`;
}

function set(key, value) { cfg[key] = value; save(); syncUI(); }

ui.mode.addEventListener('change', () => set('mode', ui.mode.value));
ui.strength.addEventListener('input', () => set('strength', Number(ui.strength.value)));
$('dial-strength').addEventListener('input', (e) => set('strength', Number(e.target.value)));
ui.zoom.addEventListener('input', () => set('zoom', Number(ui.zoom.value)));
ui.reveal.addEventListener('change', () => set('reveal', ui.reveal.checked));
ui.autoFrame.addEventListener('change', () => set('autoFrame', ui.autoFrame.checked));
ui.text.addEventListener('change', () => set('text', ui.text.checked));
ui.mirror.addEventListener('change', () => set('mirror', ui.mirror.checked));
ui.camera.addEventListener('change', async () => {
  set('camera', ui.camera.value);
  if (!testSource) { try { await startCamera(); } catch (e) { console.warn(e); } }
});

async function populateCameras() {
  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    ui.camera.innerHTML = '<option value="">Default</option>';
    devices.forEach((d, i) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Camera ${i + 1}`;
      ui.camera.appendChild(opt);
    });
    ui.camera.value = cfg.camera;
  } catch { /* ignore */ }
}

const settings = $('settings');
const toggleSettings = (show = settings.hidden) => { settings.hidden = !show; };
$('gear').addEventListener('click', () => toggleSettings());
$('btn-close').addEventListener('click', () => toggleSettings(false));
$('btn-reset').addEventListener('click', () => {
  for (const k of SAVED_KEYS) if (k !== 'camera') cfg[k] = DEFAULTS[k];
  save(); syncUI(); reveal = 0;
});
const toggleFullscreen = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
};
$('btn-full').addEventListener('click', toggleFullscreen);

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('select, input')) return;
  const k = e.key.toLowerCase();
  if (k === '1') set('mode', 'split');
  else if (k === '2') set('mode', 'full');
  else if (k === '3') set('mode', 'breathe');
  else if (k === 'arrowup') set('strength', Math.min(1.6, +(cfg.strength + 0.1).toFixed(2)));
  else if (k === 'arrowdown') set('strength', Math.max(0, +(cfg.strength - 0.1).toFixed(2)));
  else if (k === 'h') set('text', !cfg.text);
  else if (k === 'f') toggleFullscreen();
  else if (k === 's') toggleSettings();
  else if (k === 'r') reveal = 0;
  else if (k === 'escape') toggleSettings(false);
  else return;
  e.preventDefault();
});

// hide cursor + gear when idle (kiosk)
let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (settings.hidden) document.body.classList.add('idle'); }, 3000);
}
['mousemove', 'pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, wake, { passive: true }));

// keep the screen awake at the stand
let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* ignore */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

// ---------------------------------------------------------------- boot
let started = false;
async function start() {
  if (started) return;
  started = true;
  const btn = $('start-btn');
  btn.disabled = true;
  try {
    setStatus('Starting camera…');
    if (testSource) await startTestSource(testSource);
    else await startCamera();
    setStatus('Loading face tracking…');
    landmarker = await loadLandmarker();
    $('start').classList.add('gone');
    keepAwake();
    wake();
  } catch (e) {
    console.error(e);
    started = false;
    btn.disabled = false;
    const msg = e && e.name === 'NotAllowedError'
      ? 'Camera access was blocked. Allow the camera in your browser settings and try again.'
      : e && e.name === 'NotFoundError'
        ? 'No camera found.'
        : `Something went wrong: ${e.message || e}`;
    setStatus(msg, true);
  }
}

(function boot() {
  syncUI();
  if (!gl) { setStatus('This browser does not support WebGL2. Try a recent Chrome, Edge, Safari or Firefox.', true); $('start-btn').disabled = true; return; }
  try { initGL(); } catch (e) { console.error(e); setStatus(`Graphics error: ${e.message}`, true); return; }
  if (!window.isSecureContext && !testSource) setStatus('The camera needs HTTPS (GitHub Pages) or localhost.', true);
  $('start-btn').addEventListener('click', start);
  requestAnimationFrame(frame);

  // Skip the start screen when camera permission was already granted (kiosk restarts).
  if (testSource || params.has('autostart')) { start(); return; }
  navigator.permissions?.query({ name: 'camera' })
    .then((p) => { if (p.state === 'granted') start(); })
    .catch(() => {});
})();
