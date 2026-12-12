/*
 * Физика VR — маленькая песочница на WebXR + cannon-es.
 *
 * Плоский режим: WASD + мышь, ЛКМ — мяч, E — захват, R — сброс, T — ящик, P — коллайдеры.
 * VR: стик — ходьба, поворот — правый стик, grip — захват, trigger — мяч,
 *     A/X — уронить ящик, B/Y — сброс. Прицельтесь в красную кнопку и нажмите trigger.
 */

import * as THREE from './vendor/three.module.js';
import * as CANNON from './vendor/cannon-es.js';

/* ================================================================== */
/*  Параметры                                                          */
/* ================================================================== */

const HALF_ROOM = 6;
const EYE_HEIGHT = 1.62;
const CRATE_SIZE = 0.42;
const CRATE_COUNT = 6;
const BALL_RADIUS = 0.115;
const MAX_EXTRAS = 22;
const GRAVITY = 9.82;
const ACCENT = 0x4ff0c1;
const ACCENT_CSS = '#4ff0c1';
const CRATE_COLORS = [0x39d2b6, 0x4aa3ff, 0xffc857, 0xff7a8a, 0xb98cff, 0x6ee7ff];
const BALL_COLORS = [0x4ff0c1, 0xffd166, 0xff6b8a, 0x7aa2ff, 0xc792ff, 0x8affd4];

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ================================================================== */
/*  Рендерер, сцена, камера                                            */
/* ================================================================== */

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = makeBackgroundTexture();
scene.fog = new THREE.Fog(0x081321, 15, 30);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.05, 60);
camera.position.set(0, EYE_HEIGHT, 0);
camera.rotation.order = 'YXZ';

const player = new THREE.Group();
player.add(camera);
scene.add(player);

const xrCamera = renderer.xr.getCamera();

/* ================================================================== */
/*  Свет                                                               */
/* ================================================================== */

scene.add(new THREE.HemisphereLight(0x9fd8ff, 0x0a1020, 1.15));
scene.add(new THREE.AmbientLight(0x7f9db5, 0.45));

const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(4, 8, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -8;
sun.shadow.camera.right = 8;
sun.shadow.camera.top = 8;
sun.shadow.camera.bottom = -8;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 25;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);

const cyanLight = new THREE.PointLight(0x36e6c0, 18, 16, 2);
cyanLight.position.set(-4, 3.2, -4);
scene.add(cyanLight);

const warmLight = new THREE.PointLight(0xff8a5c, 14, 14, 2);
warmLight.position.set(4.2, 2.4, 2.6);
scene.add(warmLight);

/* ================================================================== */
/*  Физический мир                                                     */
/* ================================================================== */

const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -GRAVITY, 0) });
world.broadphase = new CANNON.SAPBroadphase(world);
world.allowSleep = true;
world.solver.iterations = 12;
world.defaultContactMaterial.friction = 0.4;
world.defaultContactMaterial.restitution = 0.12;

const matGround = new CANNON.Material('ground');
const matBox = new CANNON.Material('box');
const matBall = new CANNON.Material('ball');

world.addContactMaterial(new CANNON.ContactMaterial(matGround, matBox, { friction: 0.55, restitution: 0.1 }));
world.addContactMaterial(new CANNON.ContactMaterial(matGround, matBall, { friction: 0.3, restitution: 0.72 }));
world.addContactMaterial(new CANNON.ContactMaterial(matBox, matBall, { friction: 0.35, restitution: 0.45 }));
world.addContactMaterial(new CANNON.ContactMaterial(matBox, matBox, { friction: 0.5, restitution: 0.06 }));
world.addContactMaterial(new CANNON.ContactMaterial(matBall, matBall, { friction: 0.2, restitution: 0.65 }));

/* ================================================================== */
/*  Состояние                                                          */
/* ================================================================== */

const entities = [];      // все динамические объекты (ящики, мячи)
const crates = [];        // шесть «зачётных» ящиков
const grabbables = [];    // meshes, которые можно взять
const extras = [];        // добавленные игроком объекты (удаляются при сбросе)
const resetTargets = [];  // то, во что можно прицелиться, чтобы сбросить сцену
const hands = [];         // «руки»: VR-контроллеры + виртуальная рука мыши

let score = 0;
let complete = false;
let pendingReset = false;
let lastResetAt = 0;
let debugPhysics = false;
let stepMs = 0;
let elapsed = 0;
let fps = 0;
let frames = 0;
let lastStatsTime = performance.now();
let hoverTime = 0;

let pointerLocked = false;
let yaw = 0;
let pitch = 0;
const keys = new Set();

/* ================================================================== */
/*  Материалы и геометрия                                              */
/* ================================================================== */

const staticMat = new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.78, metalness: 0.35 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x111a28, roughness: 0.9, metalness: 0.15 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x8fa3b5, roughness: 0.32, metalness: 0.9 });
const glowMat = new THREE.MeshBasicMaterial({ color: 0x36e6c0, toneMapped: false });
const trimMat = new THREE.MeshBasicMaterial({ color: 0x2fd6b2, transparent: true, opacity: 0.32, toneMapped: false });

const crateGeo = new THREE.BoxGeometry(CRATE_SIZE, CRATE_SIZE, CRATE_SIZE);
const crateEdgeGeo = new THREE.EdgesGeometry(crateGeo);
const crateShape = new CANNON.Box(new CANNON.Vec3(CRATE_SIZE / 2, CRATE_SIZE / 2, CRATE_SIZE / 2));
const ballGeo = new THREE.SphereGeometry(1, 22, 16);
const ballShape = new CANNON.Sphere(BALL_RADIUS);
const crateWireGeo = new THREE.EdgesGeometry(crateGeo);
const ballWireGeo = new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 14, 10));
const wireMat = new THREE.LineBasicMaterial({
  color: 0x7dffe5, transparent: true, opacity: 0.85, depthTest: false,
});
const raycaster = new THREE.Raycaster();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpUp = new CANNON.Vec3();
const UP = new CANNON.Vec3(0, 1, 0);

/* ================================================================== */
/*  Звук                                                               */
/* ================================================================== */

let actx = null;
let lastThudAt = 0;

function ensureAudio() {
  try {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume();
  } catch { /* аудио не критично */ }
}

function thud(strength = 0.5, freq = 110) {
  if (!actx || actx.state !== 'running') return;
  const now = actx.currentTime;
  if (now - lastThudAt < 0.045) return;
  lastThudAt = now;

  const osc = actx.createOscillator();
  const gain = actx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(52, now + 0.13);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.03 + strength * 0.22, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
  osc.connect(gain).connect(actx.destination);
  osc.start(now);
  osc.stop(now + 0.2);
}

function playWin() {
  if (!actx || actx.state !== 'running') return;
  const now = actx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    const t = now + i * 0.1;
    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(gain).connect(actx.destination);
    osc.start(t);
    osc.stop(t + 0.34);
  });
}

function attachCollisionSound(body) {
  body.addEventListener('collide', (event) => {
    const impact = Math.abs(event.contact.getImpactVelocityAlongNormal());
    if (impact < 1.3) return;
    thud(clamp(impact / 9, 0.15, 0.85), 82 + Math.random() * 55);
  });
}

/* ================================================================== */
/*  Вспомогательные функции                                            */
/* ================================================================== */

function captureInitial(body) {
  return {
    pos: new CANNON.Vec3(body.position.x, body.position.y, body.position.z),
    quat: new CANNON.Quaternion(
      body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w,
    ),
  };
}

function registerEntity(mesh, body, opts = {}) {
  const {
    grabbable = false,
    crate = false,
    spawned = false,
    initial = null,
    wire = null,
  } = opts;

  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  world.addBody(body);

  const entity = { mesh, body, grabbable, crate, spawned, initial, dead: false, wire: null };
  mesh.userData.entity = entity;

  if (grabbable) grabbables.push(mesh);
  if (crate) crates.push(entity);

  if (wire) {
    const geometry = wire === 'box' ? crateWireGeo : ballWireGeo;
    const line = new THREE.LineSegments(geometry, wireMat);
    line.visible = debugPhysics;
    line.renderOrder = 999;
    mesh.add(line);
    entity.wire = line;
  }

  entities.push(entity);
  return entity;
}

function removeEntity(entity) {
  if (!entity || entity.dead) return;
  entity.dead = true;

  scene.remove(entity.mesh);
  world.removeBody(entity.body);

  const ei = entities.indexOf(entity);
  if (ei >= 0) entities.splice(ei, 1);
  const gi = grabbables.indexOf(entity.mesh);
  if (gi >= 0) grabbables.splice(gi, 1);
  const xi = extras.indexOf(entity);
  if (xi >= 0) extras.splice(xi, 1);

  for (const hand of hands) {
    if (hand.held === entity) hand.held = null;
  }

  if (entity.spawned) {
    entity.mesh.material?.dispose?.();
  }
}

function trimExtras() {
  while (extras.length > MAX_EXTRAS) {
    removeEntity(extras[0]);
  }
}

/* ================================================================== */
/*  Постройка комнаты                                                  */
/* ================================================================== */

function makeBackgroundTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  const gradient = g.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, '#0b1d31');
  gradient.addColorStop(0.42, '#091726');
  gradient.addColorStop(0.72, '#07111d');
  gradient.addColorStop(1, '#03070d');
  g.fillStyle = gradient;
  g.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeFloorTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');

  const tiles = 4;
  const t = size / tiles;

  g.fillStyle = '#0a1322';
  g.fillRect(0, 0, size, size);

  for (let y = 0; y < tiles; y++) {
    for (let x = 0; x < tiles; x++) {
      g.fillStyle = (x + y) % 2 ? '#0c1729' : '#0a1322';
      g.fillRect(x * t, y * t, t, t);
    }
  }

  g.strokeStyle = 'rgba(79, 240, 193, 0.16)';
  g.lineWidth = 2;
  for (let i = 0; i <= tiles; i++) {
    g.beginPath(); g.moveTo(i * t, 0); g.lineTo(i * t, size); g.stroke();
    g.beginPath(); g.moveTo(0, i * t); g.lineTo(size, i * t); g.stroke();
  }

  g.strokeStyle = 'rgba(120, 220, 255, 0.10)';
  g.lineWidth = 1;
  for (let i = 0; i <= tiles * 4; i++) {
    const p = (i * t) / 4;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, size); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(size, p); g.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(12, 12);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function addStaticBox(w, h, d, x, y, z, material = staticMat, receiveShadow = true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = receiveShadow;
  scene.add(mesh);

  const body = new CANNON.Body({ mass: 0, material: matGround });
  body.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)));
  body.position.set(x, y, z);
  world.addBody(body);

  return { mesh, body };
}

// --- пол -----------------------------------------------------------

const floorMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(HALF_ROOM * 2, HALF_ROOM * 2),
  new THREE.MeshStandardMaterial({
    map: makeFloorTexture(),
    roughness: 0.92,
    metalness: 0.05,
    color: 0xbcd3dd,
  }),
);
floorMesh.rotation.x = -Math.PI / 2;
floorMesh.receiveShadow = true;
scene.add(floorMesh);

const floorBody = new CANNON.Body({ mass: 0, material: matGround });
floorBody.addShape(new CANNON.Plane());
floorBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
world.addBody(floorBody);

// страховочная плоскость: поймает то, что улетело за пределы комнаты
const catchBody = new CANNON.Body({ mass: 0, material: matGround });
catchBody.addShape(new CANNON.Plane());
catchBody.position.set(0, -2.5, 0);
catchBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
world.addBody(catchBody);

// --- стены и неоновые линии ---------------------------------------

const wallHeight = 0.85;
const wallData = [
  [HALF_ROOM * 2 + 0.6, wallHeight, 0.3, 0, wallHeight / 2, -HALF_ROOM],
  [HALF_ROOM * 2 + 0.6, wallHeight, 0.3, 0, wallHeight / 2, HALF_ROOM],
  [0.3, wallHeight, HALF_ROOM * 2 + 0.6, -HALF_ROOM, wallHeight / 2, 0],
  [0.3, wallHeight, HALF_ROOM * 2 + 0.6, HALF_ROOM, wallHeight / 2, 0],
];
for (const [w, h, d, x, y, z] of wallData) {
  addStaticBox(w, h, d, x, y, z, staticMat);
}

const trimData = [
  [HALF_ROOM * 2 + 0.6, 0.025, 0.06, 0, wallHeight + 0.01, -HALF_ROOM],
  [HALF_ROOM * 2 + 0.6, 0.025, 0.06, 0, wallHeight + 0.01, HALF_ROOM],
  [0.06, 0.025, HALF_ROOM * 2 + 0.6, -HALF_ROOM, wallHeight + 0.01, 0],
  [0.06, 0.025, HALF_ROOM * 2 + 0.6, HALF_ROOM, wallHeight + 0.01, 0],
];
for (const [w, h, d, x, y, z] of trimData) {
  const trim = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), trimMat);
  trim.position.set(x, y, z);
  scene.add(trim);
}

// тонкие светящиеся линии по краю пола
for (let i = 0; i < 4; i++) {
  const horizontal = i < 2;
  const sign = i % 2 ? 1 : -1;
  const line = new THREE.Mesh(
    new THREE.BoxGeometry(horizontal ? HALF_ROOM * 2 : 0.025, 0.012, horizontal ? 0.025 : HALF_ROOM * 2),
    new THREE.MeshBasicMaterial({ color: 0x1f6f63, toneMapped: false }),
  );
  line.position.set(horizontal ? 0 : sign * (HALF_ROOM - 0.14), 0.007, horizontal ? sign * (HALF_ROOM - 0.14) : 0);
  scene.add(line);
}

// --- стол ----------------------------------------------------------

const TABLE = { x: 2.15, z: -2.75, topY: 0.82 };
addStaticBox(1.6, 0.09, 0.95, TABLE.x, TABLE.topY - 0.045, TABLE.z, new THREE.MeshStandardMaterial({
  color: 0x2b3a4c, roughness: 0.55, metalness: 0.35,
}));
for (const dx of [-0.66, 0.66]) {
  for (const dz of [-0.36, 0.36]) {
    addStaticBox(0.075, TABLE.topY - 0.09, 0.075, TABLE.x + dx, (TABLE.topY - 0.09) / 2, TABLE.z + dz, metalMat);
  }
}
// неоновая подсветка под столешницей
const tableGlow = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.012, 0.012), glowMat);
tableGlow.position.set(TABLE.x, TABLE.topY - 0.12, TABLE.z + 0.48);
scene.add(tableGlow);

// --- пульт сброса ---------------------------------------------------

const CONSOLE = { x: -1.65, z: -2.6 };
const consoleBox = addStaticBox(0.34, 0.88, 0.34, CONSOLE.x, 0.44, CONSOLE.z, darkMat);
const consoleTop = new THREE.Mesh(
  new THREE.CylinderGeometry(0.19, 0.19, 0.03, 24),
  new THREE.MeshStandardMaterial({ color: 0x2a3a4a, metalness: 0.7, roughness: 0.3 }),
);
consoleTop.position.set(CONSOLE.x, 0.895, CONSOLE.z);
scene.add(consoleTop);

const resetButton = new THREE.Mesh(
  new THREE.CylinderGeometry(0.105, 0.115, 0.06, 28),
  new THREE.MeshStandardMaterial({
    color: 0xff5d6c, emissive: 0xff3344, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.2,
  }),
);
resetButton.position.set(CONSOLE.x, 0.94, CONSOLE.z);
resetButton.castShadow = true;
scene.add(resetButton);

const buttonRing = new THREE.Mesh(
  new THREE.TorusGeometry(0.155, 0.012, 10, 36),
  new THREE.MeshBasicMaterial({ color: 0xff7a86, transparent: true, opacity: 0.7, toneMapped: false }),
);
buttonRing.rotation.x = -Math.PI / 2;
buttonRing.position.set(CONSOLE.x, 0.902, CONSOLE.z);
scene.add(buttonRing);

// невидимая зона попадания для луча контроллера
const resetHit = new THREE.Mesh(
  new THREE.SphereGeometry(0.27, 12, 8),
  new THREE.MeshBasicMaterial({ visible: false }),
);
resetHit.position.set(CONSOLE.x, 0.96, CONSOLE.z);
scene.add(resetHit);
resetTargets.push(resetHit);

// физическое тело кнопки: мяч, попавший в неё, тоже сбрасывает сцену
const resetButtonBody = new CANNON.Body({ mass: 0, material: matGround });
resetButtonBody.addShape(new CANNON.Box(new CANNON.Vec3(0.14, 0.1, 0.14)));
resetButtonBody.position.set(CONSOLE.x, 0.96, CONSOLE.z);

function onConsoleImpact(event) {
  if (Math.abs(event.contact.getImpactVelocityAlongNormal()) > 1.2) {
    requestReset();
  }
}

resetButtonBody.addEventListener('collide', onConsoleImpact);
consoleBox.body.addEventListener('collide', onConsoleImpact);
world.addBody(resetButtonBody);

// --- вывеска со счётом ---------------------------------------------

const boardCanvas = document.createElement('canvas');
boardCanvas.width = 1024;
boardCanvas.height = 512;
const boardTexture = new THREE.CanvasTexture(boardCanvas);
boardTexture.colorSpace = THREE.SRGBColorSpace;
boardTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const boardMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(2.3, 1.15),
  new THREE.MeshBasicMaterial({ map: boardTexture, transparent: true, toneMapped: false }),
);
boardMesh.position.set(0, 2.4, -4.65);
boardMesh.rotation.x = 0.16;
scene.add(boardMesh);

// стойка вывески
const boardPole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.85, 16), metalMat);
boardPole.position.set(0, 0.925, -4.65);
scene.add(boardPole);
const boardBase = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.06, 24), darkMat);
boardBase.position.set(0, 0.03, -4.65);
scene.add(boardBase);

function roundRect(g, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + radius, y);
  g.arcTo(x + w, y, x + w, y + h, radius);
  g.arcTo(x + w, y + h, x, y + h, radius);
  g.arcTo(x, y + h, x, y, radius);
  g.arcTo(x, y, x + w, y, radius);
  g.closePath();
}

function drawBoard() {
  const g = boardCanvas.getContext('2d');
  const W = boardCanvas.width;
  const H = boardCanvas.height;

  g.clearRect(0, 0, W, H);

  roundRect(g, 6, 6, W - 12, H - 12, 44);
  g.fillStyle = 'rgba(5, 12, 22, 0.92)';
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = complete ? 'rgba(255, 209, 102, 0.92)' : 'rgba(79, 240, 193, 0.42)';
  g.stroke();

  roundRect(g, 44, 44, 12, 138, 6);
  g.fillStyle = complete ? '#ffd166' : ACCENT_CSS;
  g.fill();

  g.fillStyle = 'rgba(150, 200, 215, 0.72)';
  g.font = '600 26px "Segoe UI", Arial, sans-serif';
  g.fillText('ЛАБОРАТОРИЯ ФИЗИКИ', 82, 70);

  g.fillStyle = '#f2fbff';
  g.font = '800 168px "Segoe UI", Arial, sans-serif';
  const scoreText = String(score);
  g.fillText(scoreText, 76, 262);
  const scoreWidth = g.measureText(scoreText).width;

  g.fillStyle = 'rgba(160, 205, 220, 0.55)';
  g.font = '700 66px "Segoe UI", Arial, sans-serif';
  g.fillText(`/ ${CRATE_COUNT}`, 76 + scoreWidth + 18, 258);

  for (let i = 0; i < CRATE_COUNT; i++) {
    g.beginPath();
    g.arc(88 + i * 56, 318, 12, 0, Math.PI * 2);
    g.fillStyle = i < score ? (complete ? '#ffd166' : ACCENT_CSS) : 'rgba(255, 255, 255, 0.12)';
    g.fill();
  }

  // индикатор-мишень справа
  const cx = 812;
  const cy = 216;
  const radius = 96;
  g.lineWidth = 14;
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  g.beginPath();
  g.arc(cx, cy, radius, 0, Math.PI * 2);
  g.stroke();

  if (score > 0) {
    g.strokeStyle = complete ? '#ffd166' : ACCENT_CSS;
    g.beginPath();
    g.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / CRATE_COUNT);
    g.stroke();
  }

  g.save();
  g.translate(cx, cy);
  g.rotate(Math.PI / 8);
  g.strokeStyle = 'rgba(220, 255, 248, 0.75)';
  g.lineWidth = 5;
  g.strokeRect(-34, -34, 68, 68);
  g.strokeStyle = 'rgba(220, 255, 248, 0.25)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(-34, -34); g.lineTo(34, 34);
  g.moveTo(34, -34); g.lineTo(-34, 34);
  g.stroke();
  g.restore();

  g.fillStyle = complete ? '#ffd166' : '#dff6ff';
  g.font = '700 42px "Segoe UI", Arial, sans-serif';
  g.fillText(complete ? 'ПИРАМИДА СБИТА!' : 'СБЕЙ ВСЕ ЯЩИКИ', 82, 406);

  g.fillStyle = 'rgba(140, 180, 200, 0.7)';
  g.font = '500 29px "Segoe UI", Arial, sans-serif';
  g.fillText('grip — взять · trigger — мяч', 82, 444);
  g.fillText('B/Y — сброс · A/X — ящик', 82, 480);

  boardTexture.needsUpdate = true;
}

/* ================================================================== */
/*  Объекты сцены                                                      */
/* ================================================================== */

function makeCrateMesh(color) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.32,
    emissive: color,
    emissiveIntensity: 0.07,
  });
  const mesh = new THREE.Mesh(crateGeo, material);
  const edges = new THREE.LineSegments(
    crateEdgeGeo,
    new THREE.LineBasicMaterial({ color: 0xeafff9, transparent: true, opacity: 0.3 }),
  );
  mesh.add(edges);
  return mesh;
}

function createCrate(x, y, z, colorIndex, opts = {}) {
  const spawned = !!opts.spawned;
  const color = CRATE_COLORS[colorIndex % CRATE_COLORS.length];
  const mesh = makeCrateMesh(color);

  const body = new CANNON.Body({
    mass: 2,
    material: matBox,
    position: new CANNON.Vec3(x, y, z),
    linearDamping: 0.04,
    angularDamping: 0.18,
    allowSleep: true,
    sleepSpeedLimit: 0.18,
    sleepTimeLimit: 0.7,
  });
  body.addShape(crateShape);

  if (spawned) {
    body.quaternion.setFromEuler(
      (Math.random() - 0.5) * 0.4,
      Math.random() * Math.PI,
      (Math.random() - 0.5) * 0.4,
    );
  } else {
    body.quaternion.setFromEuler(0, (Math.random() - 0.5) * 0.03, 0);
  }

  attachCollisionSound(body);

  const entity = registerEntity(mesh, body, {
    grabbable: true,
    crate: !spawned,
    spawned,
    initial: spawned ? null : captureInitial(body),
    wire: 'box',
  });

  if (spawned) {
    extras.push(entity);
    trimExtras();
  }
  return entity;
}

function createBall(x, y, z, opts = {}) {
  const spawned = !!opts.spawned;
  const color = BALL_COLORS[Math.floor(Math.random() * BALL_COLORS.length)];

  const mesh = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({
    color,
    roughness: 0.28,
    metalness: 0.35,
    emissive: color,
    emissiveIntensity: 0.16,
  }));
  mesh.scale.setScalar(BALL_RADIUS);

  const body = new CANNON.Body({
    mass: 0.85,
    material: matBall,
    position: new CANNON.Vec3(x, y, z),
    linearDamping: 0.04,
    angularDamping: 0.08,
    allowSleep: true,
    sleepSpeedLimit: 0.16,
    sleepTimeLimit: 0.8,
  });
  body.addShape(ballShape);

  attachCollisionSound(body);

  const entity = registerEntity(mesh, body, {
    grabbable: true,
    spawned,
    initial: spawned ? null : captureInitial(body),
    wire: 'sphere',
  });
  if (spawned) {
    extras.push(entity);
    trimExtras();
  }
  return entity;
}

// --- пирамида ящиков ----------------------------------------------

const step = CRATE_SIZE + 0.008;
const baseY = CRATE_SIZE / 2 + 0.002;
const stackZ = -3.35;
const stackRows = [
  [-1, 0, 1],
  [-0.5, 0.5],
  [0],
];

let colorIndex = 0;
for (let row = 0; row < stackRows.length; row++) {
  for (const slot of stackRows[row]) {
    createCrate(slot * step, baseY + row * step, stackZ, colorIndex++);
  }
}

// --- мячи на столе --------------------------------------------------

createBall(TABLE.x - 0.32, TABLE.topY + BALL_RADIUS + 0.004, TABLE.z + 0.12);
createBall(TABLE.x, TABLE.topY + BALL_RADIUS + 0.004, TABLE.z - 0.12);
createBall(TABLE.x + 0.32, TABLE.topY + BALL_RADIUS + 0.004, TABLE.z + 0.12);

drawBoard();

/* ================================================================== */
/*  Захват предметов                                                   */
/* ================================================================== */

function startGrab(hand, origin, direction) {
  if (hand.held) return false;

  raycaster.set(origin, direction);
  raycaster.far = 3.4;
  const hits = raycaster.intersectObjects(grabbables, false);

  let entity = hits.length ? hits[0].object.userData.entity : null;

  if (!entity) {
    let best = 0.72;
    let bestEntity = null;
    for (const mesh of grabbables) {
      const candidate = mesh.userData.entity;
      if (!candidate || candidate.dead) continue;
      mesh.getWorldPosition(tmpA);
      const distance = tmpA.distanceTo(origin);
      if (distance < best) {
        best = distance;
        bestEntity = candidate;
      }
    }
    entity = bestEntity;
  }

  if (!entity || entity.dead) return false;

  const handPos = hand.getPos(tmpA);
  const offset = tmpB.set(
    entity.body.position.x - handPos.x,
    entity.body.position.y - handPos.y,
    entity.body.position.z - handPos.z,
  ).clone();

  if (offset.length() > 0.7) offset.setLength(0.7);

  hand.held = entity;
  hand.offset.copy(offset);

  entity.body.allowSleep = false;
  entity.body.wakeUp();
  entity.body.angularVelocity.set(0, 0, 0);

  return true;
}

function releaseGrab(hand) {
  if (!hand.held) return;
  const body = hand.held.body;
  body.allowSleep = true;

  const speed = body.velocity.length();
  if (speed > 12) body.velocity.scale(12 / speed, body.velocity);

  hand.held = null;
}

function updateGrabs() {
  for (const hand of hands) {
    if (!hand.held) continue;
    const entity = hand.held;
    if (!entity || entity.dead) {
      hand.held = null;
      continue;
    }

    const body = entity.body;
    const handPos = hand.getPos(tmpA);
    const target = tmpB.copy(handPos).add(hand.offset);

    let vx = (target.x - body.position.x) * 16;
    let vy = (target.y - body.position.y) * 16;
    let vz = (target.z - body.position.z) * 16;

    const maxSpeed = 9.5;
    const speed = Math.hypot(vx, vy, vz);
    if (speed > maxSpeed) {
      const k = maxSpeed / speed;
      vx *= k; vy *= k; vz *= k;
    }

    body.velocity.set(vx, vy, vz);
    body.angularVelocity.scale(0.85, body.angularVelocity);
    body.wakeUp();
  }
}

/* ================================================================== */
/*  Добавление объектов игроком                                        */
/* ================================================================== */

function spawnBall(origin, direction, speed = 10) {
  const entity = createBall(origin.x, origin.y, origin.z, { spawned: true });
  entity.body.velocity.set(
    direction.x * speed,
    direction.y * speed,
    direction.z * speed,
  );
  entity.body.angularVelocity.set(
    (Math.random() - 0.5) * 12,
    (Math.random() - 0.5) * 12,
    (Math.random() - 0.5) * 12,
  );
  return entity;
}

function shootFromCamera() {
  if (renderer.xr.isPresenting) return;
  ensureAudio();

  const origin = new THREE.Vector3();
  const direction = new THREE.Vector3();
  camera.getWorldPosition(origin);
  camera.getWorldDirection(direction);
  origin.addScaledVector(direction, 0.35);
  origin.y -= 0.06;

  spawnBall(origin, direction, 11);
}

function dropCrateInFront() {
  viewDirection(tmpDir);
  const x = clamp(player.position.x + tmpDir.x * 1.5, -5.2, 5.2);
  const z = clamp(player.position.z + tmpDir.z * 1.5, -5.2, 5.2);
  createCrate(x, 2.45, z, Math.floor(Math.random() * CRATE_COLORS.length), { spawned: true });
}

function viewDirection(out) {
  if (renderer.xr.isPresenting) return xrCamera.getWorldDirection(out);
  return camera.getWorldDirection(out);
}

/* ================================================================== */
/*  Сброс сцены / счёт                                                 */
/* ================================================================== */

function requestReset() {
  const now = performance.now();
  if (now - lastResetAt < 450) return;
  lastResetAt = now;
  pendingReset = true;
}

function resetScene(silent = false) {
  pendingReset = false;
  lastResetAt = performance.now();

  for (const hand of hands) hand.held = null;

  for (const entity of [...extras]) removeEntity(entity);

  for (const entity of entities) {
    if (!entity.initial) continue;
    const body = entity.body;
    body.position.copy(entity.initial.pos);
    body.quaternion.copy(entity.initial.quat);
    body.velocity.setZero();
    body.angularVelocity.setZero();
    body.force.setZero();
    body.torque.setZero();
    body.allowSleep = true;
    body.wakeUp();
  }

  score = 0;
  complete = false;
  drawBoard();

  if (!silent) toast('Сцена сброшена');
}

function isCrateFallen(entity) {
  if (!entity.initial) return false;
  const p = entity.body.position;
  const initial = entity.initial.pos;

  const horizontal = Math.hypot(p.x - initial.x, p.z - initial.z);
  const drop = initial.y - p.y;

  entity.body.quaternion.vmult(UP, tmpUp);
  const tilt = Math.acos(clamp(tmpUp.y, -1, 1));

  return horizontal > 0.46 || drop > 0.32 || tilt > 0.5;
}

let scoreTimer = 0;

function updateScore(dt) {
  scoreTimer -= dt;
  if (scoreTimer > 0) return;
  scoreTimer = 0.2;

  let fallen = 0;
  for (const crate of crates) {
    if (isCrateFallen(crate)) fallen++;
  }

  if (fallen !== score || (fallen === CRATE_COUNT) !== complete) {
    score = fallen;
    complete = fallen === CRATE_COUNT;
    drawBoard();
    if (complete) playWin();
  }
}

/* ================================================================== */
/*  Контроллеры VR                                                     */
/* ================================================================== */

const xrControllers = [];

function makeControllerVisual(controller) {
  const grip = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.021, 0.085, 4, 10),
    new THREE.MeshStandardMaterial({
      color: 0x16212e, roughness: 0.4, metalness: 0.6, emissive: 0x0c2b27, emissiveIntensity: 0.9,
    }),
  );
  grip.rotation.x = Math.PI / 2;
  grip.position.z = -0.02;
  controller.add(grip);

  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(0.016, 12, 8),
    new THREE.MeshBasicMaterial({ color: ACCENT, toneMapped: false }),
  );
  tip.position.z = -0.095;
  controller.add(tip);

  const lineGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -0.02),
    new THREE.Vector3(0, 0, -3.4),
  ]);
  const lineMaterial = new THREE.LineBasicMaterial({
    color: ACCENT, transparent: true, opacity: 0.45, depthTest: false,
  });
  const line = new THREE.Line(lineGeometry, lineMaterial);
  line.renderOrder = 998;
  controller.add(line);

  return line;
}

function haptic(inputSource, strength) {
  try {
    inputSource?.gamepad?.hapticActuators?.[0]?.pulse?.(strength, 40);
  } catch { /* без вибро */ }
}

function onVRSelect(event) {
  ensureAudio();
  const controller = event.target;
  const inputSource = event.data;

  const origin = controller.getWorldPosition(new THREE.Vector3());
  const quaternion = controller.getWorldQuaternion(new THREE.Quaternion());
  const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);

  raycaster.set(origin, direction);
  raycaster.far = 5;
  if (raycaster.intersectObjects(resetTargets, false).length) {
    requestReset();
    haptic(inputSource, 0.6);
    return;
  }

  spawnBall(origin.clone().addScaledVector(direction, 0.22), direction, 10);
  haptic(inputSource, 0.3);
}

function onVRGripStart(event) {
  ensureAudio();
  const controller = event.target;
  const hand = controller.userData.hand;
  if (!hand) return;

  const origin = controller.getWorldPosition(new THREE.Vector3());
  const quaternion = controller.getWorldQuaternion(new THREE.Quaternion());
  const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);

  if (startGrab(hand, origin, direction)) {
    haptic(event.data, 0.45);
  }
}

function onVRGripEnd(event) {
  const hand = event.target.userData.hand;
  if (hand) releaseGrab(hand);
}

function createVRHand(controller) {
  const hand = {
    controller,
    line: makeControllerVisual(controller),
    offset: new THREE.Vector3(),
    held: null,
    getPos(out) {
      return controller.getWorldPosition(out);
    },
  };
  hands.push(hand);
  controller.userData.hand = hand;
  return hand;
}

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  controller.visible = false;
  player.add(controller);
  controller.addEventListener('selectstart', onVRSelect);
  controller.addEventListener('squeezestart', onVRGripStart);
  controller.addEventListener('squeezeend', onVRGripEnd);
  xrControllers.push(controller);
  createVRHand(controller);
}

/* ================================================================== */
/*  Виртуальная рука для мыши                                          */
/* ================================================================== */

const desktopHand = {
  controller: null,
  line: null,
  offset: new THREE.Vector3(),
  held: null,
  getPos(out) {
    camera.getWorldPosition(out);
    camera.getWorldDirection(tmpC);
    out.addScaledVector(tmpC, 0.72);
    out.y -= 0.14;
    return out;
  },
};
hands.push(desktopHand);

/* ================================================================== */
/*  Перемещение                                                        */
/* ================================================================== */

function clampPlayer() {
  player.position.x = clamp(player.position.x, -HALF_ROOM + 0.7, HALF_ROOM - 0.7);
  player.position.z = clamp(player.position.z, -HALF_ROOM + 0.7, HALF_ROOM - 0.7);
}

function updateDesktop(dt) {
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 4.1 : 2.4;

  let mx = 0;
  let mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;

  if (mx || mz) {
    const length = Math.hypot(mx, mz);
    mx /= length;
    mz /= length;

    const heading = yaw + player.rotation.y;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const dx = -sin * mz + cos * mx;
    const dz = -cos * mz - sin * mx;

    player.position.x += dx * speed * dt;
    player.position.z += dz * speed * dt;
    clampPlayer();
  }

  camera.position.set(0, EYE_HEIGHT, 0);
  camera.rotation.set(pitch, yaw, 0);
}

const snapTurn = { availableAt: 0 };

function readThumbstick(gamepad) {
  const axes = gamepad.axes || [];
  let x = axes.length > 2 ? axes[2] : 0;
  let y = axes.length > 3 ? axes[3] : 0;

  // у части контроллеров (например, Pico) стик может быть в осях [0,1]
  if (Math.abs(x) < 0.12 && Math.abs(y) < 0.12 && axes.length >= 2) {
    const fallbackX = axes[0] || 0;
    const fallbackY = axes[1] || 0;
    if (Math.hypot(fallbackX, fallbackY) > 0.12) {
      x = fallbackX;
      y = fallbackY;
    }
  }

  return { x, y };
}

function updateXRLocomotion(dt, now) {
  const session = renderer.xr.getSession();
  if (!session) return;

  let mx = 0;
  let my = 0;
  let turn = 0;

  for (const source of session.inputSources) {
    const gamepad = source.gamepad;
    if (!gamepad) continue;
    const { x, y } = readThumbstick(gamepad);

    if (source.handedness === 'right') turn += x;
    else {
      mx += x;
      my += y;
    }
  }

  if (Math.hypot(mx, my) > 0.15) {
    const quaternion = xrCamera.getWorldQuaternion(tmpQuat);
    const euler = new THREE.Euler().setFromQuaternion(quaternion, 'YXZ');
    const sin = Math.sin(euler.y);
    const cos = Math.cos(euler.y);
    const speed = 2.2;

    const dx = -sin * -my + cos * mx;
    const dz = -cos * -my - sin * mx;

    player.position.x += dx * speed * dt;
    player.position.z += dz * speed * dt;
    clampPlayer();
  }

  if (Math.abs(turn) > 0.7 && now >= snapTurn.availableAt) {
    player.rotation.y -= Math.sign(turn) * Math.PI / 4;
    snapTurn.availableAt = now + 320;
  }
}

const xrButtonState = new WeakMap();

function pollXRButtons() {
  const session = renderer.xr.getSession();
  if (!session) return;

  for (const source of session.inputSources) {
    const gamepad = source.gamepad;
    if (!gamepad) continue;

    let state = xrButtonState.get(source);
    if (!state) {
      state = { 4: false, 5: false };
      xrButtonState.set(source, state);
    }

    const a = !!gamepad.buttons[4]?.pressed;
    const b = !!gamepad.buttons[5]?.pressed;

    if (a && !state[4]) dropCrateInFront();
    if (b && !state[5]) requestReset();

    state[4] = a;
    state[5] = b;
  }
}

/* ================================================================== */
/*  Ввод                                                               */
/* ================================================================== */

const overlay = $('overlay');
const playButton = $('play');
const vrButton = $('vr');

function showOverlay(show) {
  if (renderer.xr.isPresenting) show = false;
  overlay.classList.toggle('hidden', !show);
}

function requestPointerLock() {
  const element = renderer.domElement;
  if (element.requestPointerLock) {
    const result = element.requestPointerLock();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  }
}

playButton.addEventListener('click', () => {
  ensureAudio();
  showOverlay(false);
  requestPointerLock();
  setTimeout(() => {
    if (!pointerLocked && !renderer.xr.isPresenting) {
      toast('Зажмите мышь и ведите, чтобы осмотреться');
    }
  }, 400);
});

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === renderer.domElement;
  document.body.classList.toggle('locked', pointerLocked);

  if (pointerLocked) {
    showOverlay(false);
  } else if (!renderer.xr.isPresenting) {
    showOverlay(true);
  }
});

let dragging = false;
let dragX = 0;
let dragY = 0;
let dragMoved = 0;

renderer.domElement.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || renderer.xr.isPresenting) return;

  if (pointerLocked) {
    shootFromCamera();
    return;
  }

  dragging = true;
  dragMoved = 0;
  dragX = event.clientX;
  dragY = event.clientY;
});

window.addEventListener('mouseup', () => {
  if (!pointerLocked && !renderer.xr.isPresenting && dragging && dragMoved < 6) {
    shootFromCamera();
  }
  dragging = false;
});

document.addEventListener('mousemove', (event) => {
  if (renderer.xr.isPresenting) return;

  if (dragging && !pointerLocked) {
    const dx = event.clientX - dragX;
    const dy = event.clientY - dragY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    yaw -= dx * 0.0045;
    pitch = clamp(pitch - dy * 0.0045, -1.45, 1.45);
    dragX = event.clientX;
    dragY = event.clientY;
    return;
  }

  if (!pointerLocked) return;
  yaw -= event.movementX * 0.0022;
  pitch = clamp(pitch - event.movementY * 0.0022, -1.45, 1.45);
});

window.addEventListener('keydown', (event) => {
  keys.add(event.code);

  if (event.code === 'KeyR' && !event.repeat) requestReset();
  if (event.code === 'KeyP' && !event.repeat) toggleDebug();
  if (event.code === 'KeyT' && !event.repeat && !renderer.xr.isPresenting) dropCrateInFront();

  if (event.code === 'KeyE' && !event.repeat && !renderer.xr.isPresenting) {
    ensureAudio();
    camera.getWorldPosition(tmpB);
    camera.getWorldDirection(tmpDir);
    if (startGrab(desktopHand, tmpB, tmpDir)) {
      // захват
    }
  }
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'KeyE') releaseGrab(desktopHand);
});

window.addEventListener('blur', () => {
  keys.clear();
  releaseGrab(desktopHand);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ================================================================== */
/*  VR-сессия                                                          */
/* ================================================================== */

const headsetLike = /pico|quest|wolvic|oculus|vive|index/i.test(navigator.userAgent);

if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr')
    .then((supported) => {
      vrButton.disabled = !supported;
      vrButton.textContent = supported ? 'Войти в VR' : 'VR не найден';
      if (!supported) {
        $('vr-note').textContent = headsetLike
          ? 'Браузер не отдаёт immersive-vr. Обновите PICO Browser или откройте ссылку в Wolvic.'
          : 'Гарнитура не обнаружена. Играйте мышью — сцена и физика те же.';
      }
    })
    .catch(() => {
      vrButton.textContent = 'VR недоступен';
    });
} else {
  vrButton.textContent = 'VR не поддерживается';
  $('vr-note').textContent = headsetLike
    ? 'В этом браузере нет WebXR. Обновите PICO Browser (нужна свежая версия) или откройте ссылку в Wolvic.'
    : 'Браузер не поддерживает WebXR. Играйте мышью — сцена и физика те же.';
}

vrButton.addEventListener('click', async () => {
  if (!navigator.xr) return;
  ensureAudio();

  vrButton.disabled = true;
  const label = vrButton.textContent;
  vrButton.textContent = 'Подключение…';

  try {
    const session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
    });
    await renderer.xr.setSession(session);
  } catch (error) {
    vrButton.disabled = false;
    vrButton.textContent = label;
    toast('Не удалось войти в VR: ' + (error?.message || error));
  }
});

renderer.xr.addEventListener('sessionstart', () => {
  document.body.classList.add('xr');
  showOverlay(false);
  for (const controller of xrControllers) controller.visible = true;
  if (document.pointerLockElement) document.exitPointerLock();

  // в шлеме экономим ресурсы: тени меньшего размера
  sun.shadow.mapSize.set(1024, 1024);
  if (sun.shadow.map) {
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
});

renderer.xr.addEventListener('sessionend', () => {
  document.body.classList.remove('xr');
  for (const controller of xrControllers) controller.visible = false;
  for (const hand of hands) {
    if (hand.controller) releaseGrab(hand);
  }
  camera.position.set(0, EYE_HEIGHT, 0);
  camera.rotation.set(pitch, yaw, 0);
  showOverlay(true);

  vrButton.disabled = false;
  vrButton.textContent = 'Войти в VR';

  sun.shadow.mapSize.set(2048, 2048);
  if (sun.shadow.map) {
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
});

/* ================================================================== */
/*  Подсветка цели, спрайты, статистика                                */
/* ================================================================== */

function updateHover(now) {
  if (!renderer.xr.isPresenting) return;
  if (now - hoverTime < 60) return;
  hoverTime = now;

  for (const hand of hands) {
    if (!hand.controller) continue;

    const controller = hand.controller;
    const origin = controller.getWorldPosition(tmpA);
    const quaternion = controller.getWorldQuaternion(tmpQuat);
    const direction = tmpB.set(0, 0, -1).applyQuaternion(quaternion);

    raycaster.set(origin, direction);
    raycaster.far = 3.4;
    const grabHit = raycaster.intersectObjects(grabbables, false).length > 0;

    raycaster.far = 5;
    const resetHit = raycaster.intersectObjects(resetTargets, false).length > 0;

    const target = grabHit || resetHit;
    hand.line.material.color.setHex(resetHit ? 0xff7a86 : target ? 0xffd166 : ACCENT);
    hand.line.material.opacity = target ? 0.9 : 0.4;
  }
}

let toastTimer = 0;
function toast(message) {
  const element = $('toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 1500);
}

function toggleDebug(value = !debugPhysics) {
  debugPhysics = value;
  for (const entity of entities) {
    if (entity.wire) entity.wire.visible = debugPhysics;
  }
  toast(debugPhysics ? 'Коллайдеры включены' : 'Коллайдеры выключены');
}

function updateStats(now) {
  frames++;
  if (now - lastStatsTime < 500) return;

  fps = Math.round((frames * 1000) / (now - lastStatsTime));
  frames = 0;
  lastStatsTime = now;

  $('stats').innerHTML = `<b>${world.bodies.length}</b> тел · <b>${fps}</b> fps · <b>${stepMs.toFixed(1)}</b> мс`;
}

/* ================================================================== */
/*  Главный цикл                                                       */
/* ================================================================== */

const clock = new THREE.Clock();

renderer.setAnimationLoop((time) => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  elapsed += dt;

  if (renderer.xr.isPresenting) {
    updateXRLocomotion(dt, now);
    pollXRButtons();
  } else {
    updateDesktop(dt);
  }

  updateGrabs();

  const stepStart = performance.now();
  world.step(1 / 60, dt, 4);
  stepMs = performance.now() - stepStart;

  for (const entity of entities) {
    entity.mesh.position.copy(entity.body.position);
    entity.mesh.quaternion.copy(entity.body.quaternion);
  }

  updateScore(dt);

  if (pendingReset) resetScene();

  buttonRing.scale.setScalar(1 + Math.sin(elapsed * 3.2) * 0.07);
  buttonRing.material.opacity = 0.5 + Math.sin(elapsed * 3.2) * 0.22;

  updateHover(now);
  updateStats(now);

  renderer.render(scene, camera);
});

/* ================================================================== */
/*  Отладочный доступ (удобно для тестов)                              */
/* ================================================================== */

window.__lab = {
  THREE,
  CANNON,
  renderer,
  scene,
  world,
  player,
  camera,
  get score() { return score; },
  get complete() { return complete; },
  get bodies() { return world.bodies.length; },
  get crates() { return crates; },
  reset: () => resetScene(true),
  setDebug: (value) => toggleDebug(value),
  hideOverlay: () => showOverlay(false),
  shoot: (x, y, z, dx, dy, dz, speed = 10) => {
    const direction = new THREE.Vector3(dx, dy, dz).normalize();
    return spawnBall(new THREE.Vector3(x, y, z), direction, speed);
  },
  dropCrate: () => dropCrateInFront(),
  grab: (ox, oy, oz, dx, dy, dz) => startGrab(
    desktopHand,
    new THREE.Vector3(ox, oy, oz),
    new THREE.Vector3(dx, dy, dz).normalize(),
  ),
  release: () => releaseGrab(desktopHand),
  get held() { return !!desktopHand.held; },
  toast,
};
