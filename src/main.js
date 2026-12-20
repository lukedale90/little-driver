import * as THREE from 'three';
import './style.css';
import { CONFIG } from './config.js';
import { Track } from './track.js';
import { World } from './world.js';
import { Train } from './train.js';
import { Cab } from './cab.js';
import { SteamTrain, STEAM_EYE } from './steam.js';
import { SteamCab } from './steamCab.js';
import { Env } from './env.js';
import { Sound } from './audio.js';
import { clamp, lerp, smoothstep } from './util.js';

const params = new URLSearchParams(location.search);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const $ = (id) => document.getElementById(id);

// ---------- Save data ----------
const SAVE_KEY = 'little-driver';
function loadSave() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
  } catch {
    return {};
  }
}
const save = loadSave();
function writeSave() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* private mode */
  }
}

// ---------- Renderer and scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const outsideCam = new THREE.PerspectiveCamera(50, 1, 0.5, 2400);
scene.add(outsideCam);

const track = new Track();
const world = new World(scene, track);
const env = new Env(scene, renderer);
const audio = new Sound();

let colourIndex = clamp(save.colour ?? 0, 0, CONFIG.trainColours.length - 1);
const accent = CONFIG.trainColours[colourIndex].hex;

// Two trains to choose from. Only the chosen one is in the scene.
const electric = { train: new Train(scene, track, accent), cab: new Cab(new THREE.PerspectiveCamera(58, 1, 0.1, 2400), accent) };
electric.train.cars[0].group.add(electric.cab.rig);
electric.cab.rig.position.set(0, 3.3, 8.0);
electric.cab.rig.rotation.y = Math.PI;

const steam = { train: new SteamTrain(scene, track, accent), cab: new SteamCab(new THREE.PerspectiveCamera(62, 1, 0.05, 2400), accent) };
steam.train.cars[0].group.add(steam.cab.rig);
steam.cab.rig.position.copy(STEAM_EYE);
steam.cab.rig.rotation.y = Math.PI;
steam.cab.onSparks = (p) => steam.train.sparks(p);

const firstStation = world.stations[0];
const startS = Number(params.get('s')) || firstStation.stopS;
let trainType = params.get('train') || save.train || 'electric';
if (trainType !== 'steam') trainType = 'electric';
let train = electric.train;
let cab = electric.cab;

// ---------- Game state ----------
const game = {
  started: false,
  view: 'outside',
  onboard: 0,
  stars: save.stars || 0,
  forward: true,
  doorsOpen: false,
  doorsBusy: false,
  doorStation: null,
  headlights: false,
  wipers: false,
  cabLight: false,
  night: false,
  weather: 'clear',
  message: '',
  messageTimer: 0,
  greeted: false,
  honked: new Set(),
  audio,
  cameraPos: new THREE.Vector3(),
  // Steam engine only.
  fireDoor: false,
  pressure: 0.85,
  needCoal: false,
  coalDone: false,
  safety: 0,
  whistling: false,
  power: 0,
};
game.onBoardingDone = () => {};
game.onPassenger = () => audio.click();

const isSteam = () => trainType === 'steam';

function say(text, seconds = 2.5) {
  game.message = text;
  game.messageTimer = seconds;
}

// ---------- Speech ----------
let voice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === 'en-GB') || voices.find((v) => v.lang.startsWith('en')) || null;
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => (voice = pickVoice());
function speak(text, delayMs = 0) {
  if (!('speechSynthesis' in window)) return;
  const go = () => {
    const u = new SpeechSynthesisUtterance(text);
    voice = voice || pickVoice();
    if (voice) u.voice = voice;
    u.rate = 0.95;
    u.pitch = 1.05;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  };
  if (delayMs) setTimeout(go, delayMs);
  else go();
}

// ---------- Choosing a train ----------
function setTrainType(type) {
  trainType = type === 'steam' ? 'steam' : 'electric';
  const chosen = isSteam() ? steam : electric;
  const other = isSteam() ? electric : steam;
  other.train.setActive(false);
  chosen.train.setActive(true);
  train = chosen.train;
  cab = chosen.cab;
  train.s = startS;
  train.v = 0;
  train.place();
  train.setTailLights(true);
  audio.setMode(trainType);
  document.body.classList.toggle('steam', isSteam());
  $('oc-horn').textContent = isSteam() ? '💨' : '📯';
  $('train-emoji').textContent = isSteam() ? '🚂' : '🚆';
  for (const b of document.querySelectorAll('.train-pick')) b.classList.toggle('selected', b.dataset.type === trainType);
  save.train = trainType;
  writeSave();
  setView(game.view);
}

// ---------- Stations ----------
function stationHere() {
  return world.stations.find((st) => st.trainAtPlatform(train)) || null;
}

function nextStation() {
  let best = null;
  for (const st of world.stations) {
    let d = track.wrap(st.stopS - train.front);
    if (d > track.length - 40) d -= track.length; // just overshot it
    if (!best || d < best.d) best = { st, d };
  }
  const order = world.stations;
  const prev = order[(order.indexOf(best.st) - 1 + order.length) % order.length];
  const seg = track.wrap(best.st.stopS - prev.stopS) || track.length;
  return { ...best, progress: clamp(1 - best.d / seg, 0, 1) };
}

// ---------- Actions ----------
function toggleDoors() {
  if (game.doorsBusy) return;
  if (game.doorsOpen) {
    closeDoors();
    return;
  }
  if (train.speed > 0.3) {
    say('Stop the train first! ✋');
    audio.buzz();
    return;
  }
  const st = stationHere();
  if (!st) {
    say('Doors open at stations 🚉');
    audio.buzz();
    return;
  }
  game.doorsOpen = true;
  game.doorStation = st;
  train.setDoors(true, st.side);
  if (isSteam()) audio.clunk();
  else {
    audio.pssh();
    audio.doorChime();
  }
  speak(`This is ${st.name}. Mind the gap!`, 1300);
  if (st.state === 'idle') st.startBoarding(train, game);
}

let doorGen = 0; // bumped to cancel a door closing that's in progress
function closeDoors() {
  if (!game.doorsOpen || game.doorsBusy) return;
  game.doorsBusy = true;
  const gen = ++doorGen;
  if (isSteam()) {
    audio.guardWhistle();
    speak('All aboard!');
  } else audio.beeps(3);
  setTimeout(() => {
    if (gen !== doorGen) return;
    train.setDoors(false);
    if (isSteam()) audio.clunk();
    else audio.pssh();
    game.doorsOpen = false;
    game.doorsBusy = false;
    const st = game.doorStation;
    game.doorStation = null;
    if (st && st.finishBoarding()) award();
  }, 1000);
}

function award() {
  game.stars++;
  save.stars = game.stars;
  writeSave();
  audio.jingle();
  say('Well done! ⭐', 3);
  const el = $('celebrate');
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  updateStars();
}

function announce() {
  audio.announceChime();
  const st = stationHere();
  let text;
  if (st && train.speed < 0.5) {
    text = `This is ${st.name}.` + (game.doorsOpen ? ' Mind the gap!' : '');
  } else {
    const n = nextStation();
    text = `The next station is ${n.st.name}.`;
  }
  if (!game.greeted) {
    game.greeted = true;
    const who = CONFIG.driverName ? `Driver ${CONFIG.driverName}` : 'your driver';
    text = `Hello everyone, this is ${who} speaking. ` + text;
  }
  speak(text, 1000);
}

function hornPos() {
  return train.cars[0].group.position;
}

function shovelCoal() {
  if (!game.fireDoor) {
    say('Open the firebox door first! 🔥');
    audio.buzz();
    return;
  }
  if (!cab.startShovel()) return;
  audio.shovel();
  game.pressure += 0.16;
  if (game.pressure > 1) {
    game.pressure = 1;
    game.safety = 2.5; // boiler is full: the safety valve lets off steam
  }
}

function handleAction(name, value, extra) {
  switch (name) {
    case 'lever':
      audio.clunk();
      if (extra && value >= 0) audio.pssh(); // brakes released
      if (value > 0 && game.doorsOpen) {
        say('Doors closing!');
        closeDoors();
      }
      break;
    case 'regulator':
      audio.clunk();
      if (value > 0 && train.speed < 2) audio.cocks();
      if (value > 0 && game.doorsOpen) {
        say('Doors closing!');
        closeDoors();
      }
      break;
    case 'brake':
      audio.clunk();
      if (value === 0) audio.pssh();
      break;
    case 'horn':
      if (value) {
        audio.hornOn();
        world.horn(hornPos());
        markHonk();
      } else audio.hornOff();
      break;
    case 'whistle':
      game.whistling = !!value;
      if (value) {
        audio.whistleOn();
        world.horn(hornPos());
        markHonk();
      } else audio.whistleOff();
      break;
    case 'bell':
      if (!value) break;
      if (isSteam()) {
        audio.steamBell();
        train.ringBell();
      } else audio.bell();
      break;
    case 'announce':
      if (value) announce();
      break;
    case 'doors':
      if (value) toggleDoors();
      break;
    case 'headlights':
      game.headlights = !game.headlights;
      audio.click();
      break;
    case 'wipers':
      game.wipers = !game.wipers;
      audio.click();
      break;
    case 'cablight':
      game.cabLight = !game.cabLight;
      audio.click();
      break;
    case 'reverser':
      game.forward = !game.forward;
      audio.clunk();
      say(game.forward ? 'Forwards ⬆️' : 'Backwards ⬇️', 1.5);
      break;
    case 'firebox':
      game.fireDoor = !game.fireDoor;
      audio.fireDoor();
      break;
    case 'shovel':
      shovelCoal();
      break;
  }
}
electric.cab.onAction = handleAction;
steam.cab.onAction = handleAction;

// The horn on the electric train, the whistle on the steam engine.
const hornName = () => (isSteam() ? 'whistle' : 'horn');

function whistleAhead() {
  for (let i = 0; i < world.whistleBoards.length; i++) {
    const d = track.wrap(train.front - world.whistleBoards[i]);
    if (d < 260) return i; // passed the board recently
    if (d > track.length - 120) return i; // board coming up
  }
  return -1;
}
function markHonk() {
  const i = whistleAhead();
  if (i >= 0) game.honked.add(i);
}

// ---------- Guidance: what should the little driver do next? ----------
function guidance(next, here) {
  const moving = train.speed > 0.3;
  const steamy = isSteam();
  const d = cab.drive();
  if (game.doorsBusy) return { msg: 'Doors closing… 🚪', hint: null };
  if (game.doorsOpen) {
    if (here && here.state === 'boarding') return { msg: 'Passengers getting on 🧑', hint: null };
    return { msg: 'All aboard! Close the doors 🚪', hint: 'doors' };
  }
  if (game.messageTimer > 0) return { msg: game.message, hint: null };
  if (here && !moving && here.state === 'idle' && here.people.some((p) => p.state === 'wait')) return { msg: 'Open the doors 🚪', hint: 'doors' };
  if (here && moving && here.state === 'idle' && game.forward) {
    if (!steamy) return { msg: 'Stop here! Pull the lever ⬇️', hint: 'lever' };
    if (d.power > 0) return { msg: 'Stop here! Close the regulator', hint: 'regulator' };
    return { msg: 'Stop here! Pull the brake 🛑', hint: 'brake' };
  }
  if (steamy && game.needCoal) {
    if (!game.fireDoor) return { msg: 'Steam is low! Open the firebox 🔥', hint: 'firebox' };
    return { msg: 'Shovel in some coal! 🔥', hint: 'shovel' };
  }
  if (steamy && game.coalDone && game.fireDoor) return { msg: 'Lovely fire! Close the door 🔥', hint: 'firebox' };
  if (env.night > 0.5 && !game.headlights) return { msg: "It's dark! Lights on 🔦", hint: 'headlights' };
  if (!steamy && env.rain > 0.5 && !game.wipers) return { msg: "It's raining! Wipers on 🌧️", hint: 'wipers' };
  const w = whistleAhead();
  if (w >= 0 && game.forward && moving && !game.honked.has(w)) {
    const dw = track.wrap(world.whistleBoards[w] - train.front);
    if (dw < 120 || dw > track.length - 200) return steamy ? { msg: 'Blow the whistle! 🚂', hint: 'whistle' } : { msg: 'Toot the horn! 📯', hint: 'horn' };
  }
  if (w < 0) game.honked.clear();
  if (game.forward && next.d > 0 && next.d < 380 && train.speed > 12) {
    const hint = !steamy ? 'lever' : d.power > 0 ? 'regulator' : 'brake';
    return { msg: `Slow down for ${next.st.name}`, hint };
  }
  if (game.forward && next.d > 0 && next.d < 380 && moving) return { msg: `Nearly at ${next.st.name}! 🚉`, hint: null };
  const done = here && here.state === 'done';
  if (!moving && steamy && (d.power <= 0 || d.brake > 0)) {
    if (d.brake > 0) return { msg: done ? 'Green signal! Brake off' : 'Let the brake off', hint: 'brake' };
    return { msg: done ? 'Green signal! Open the regulator 💨' : 'Open the regulator to go! 💨', hint: 'regulator' };
  }
  if (!moving && !steamy && cab.lever <= 0) {
    if (done) return { msg: 'Green signal! Off we go ⬆️', hint: 'lever' };
    return { msg: 'Push the lever up to go! ⬆️', hint: 'lever' };
  }
  if (!game.forward) return { msg: 'Going backwards ⬇️', hint: null };
  return { msg: '', hint: null };
}

// ---------- HUD ----------
function updateStars() {
  $('stars-count').textContent = game.stars;
}
updateStars();

let lastBanner = '';
function setBanner(text) {
  if (text === lastBanner) return;
  lastBanner = text;
  const b = $('banner');
  b.textContent = text;
  b.classList.toggle('show', !!text);
}

let dmiTimer = 0;
function drawDMI(next, here, g) {
  if (!cab.drawDMI) return;
  let station = next.st.name;
  let distance = '';
  if (here && train.speed < 0.3) {
    station = here.name;
  } else if (next.d >= 0) {
    distance = next.d > 1000 ? `${(next.d / 1000).toFixed(1)} km` : `${Math.round(next.d / 10) * 10} m`;
  } else {
    distance = 'passed';
  }
  cab.drawDMI({
    station,
    distance,
    atStation: !!here,
    progress: here ? 1 : next.progress,
    progressColour: next.d < 380 ? '#f1c40f' : '#2ecc71',
    kmh: Math.round(train.speed * 3.6),
    onboard: game.onboard,
    stars: game.stars,
    message: g.msg,
    messageBg: g.hint ? '#f1c40f' : '#8fd3ff',
  });
}

let lookAway = false;
function updateLookButton() {
  const away = game.started && game.view === 'cab' && cab.look.away;
  if (away !== lookAway) {
    lookAway = away;
    document.body.classList.toggle('lookaway', away);
  }
}

// ---------- Views ----------
// Cab, circling outside, and (steam only) a close-up of the wheels and rods.
const VIEWS = { electric: ['cab', 'outside'], steam: ['cab', 'outside', 'wheels'] };
const VIEW_ICON = { cab: '🚂', outside: '🎥', wheels: '⚙️' };
const orbit = { yaw: 0.9, pitch: 0.32, dist: 34, drag: null };

function nextView() {
  const list = VIEWS[trainType];
  return list[(list.indexOf(game.view) + 1) % list.length];
}

function setView(v) {
  if (!VIEWS[trainType].includes(v)) v = 'outside';
  game.view = v;
  const inCab = v === 'cab';
  for (const t of [electric, steam]) {
    t.train.cars[0].body.visible = !(inCab && t.train === train);
    t.cab.rig.visible = inCab && t.train === train;
  }
  document.body.classList.toggle('outside', !inCab);
  $('btn-view').textContent = VIEW_ICON[nextView()];
  if (v === 'outside') updateOutsideCamera(0, true);
  if (v === 'wheels') updateWheelCamera();
  updateLookButton();
}

function updateOutsideCamera(dt, instant = false) {
  const mid = train.cars[train.viewCar].group;
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(mid.quaternion);
  const heading = Math.atan2(fwd.x, fwd.z);
  const yaw = heading + orbit.yaw;
  const target = mid.position.clone().setY(2.5);
  const off = new THREE.Vector3(Math.sin(yaw) * Math.cos(orbit.pitch), Math.sin(orbit.pitch), Math.cos(yaw) * Math.cos(orbit.pitch)).multiplyScalar(orbit.dist);
  const want = target.clone().add(off);
  const ground = world.height(want.x, want.z) + 1.5;
  if (want.y < ground) want.y = ground;
  if (instant) outsideCam.position.copy(want);
  else outsideCam.position.lerp(want, 1 - Math.exp(-dt * 4));
  outsideCam.lookAt(target);
}

// How close to the tunnel (1 = inside or nearly), so the wheel camera can tuck in.
function nearTunnel(s) {
  const { s0, s1 } = world.layout.tunnel;
  if (track.wrap(s - s0) < s1 - s0) return 1;
  const d = Math.min(track.wrap(s0 - s), track.wrap(s - s1));
  return 1 - smoothstep(20, 50, d);
}

// Beside the driving wheels, on the side away from any platform.
function updateWheelCamera() {
  const loco = train.cars[0].group;
  const centre = train.carCentre(0);
  let side = -1; // right-hand side
  for (const st of world.stations) {
    let d = track.wrap(centre - st.s0);
    if (d > track.length / 2) d -= track.length;
    if (d > -80 && d < st.length + 80) side = st.side === 1 ? 1 : -1;
  }
  const lat = lerp(4.4, 2.6, nearTunnel(centre + 7));
  loco.updateMatrixWorld();
  outsideCam.position.copy(loco.localToWorld(new THREE.Vector3(side * lat, 1.9, 7.2)));
  outsideCam.lookAt(loco.localToWorld(new THREE.Vector3(0, 1.45, 0.3)));
}

// ---------- Input ----------
const el = renderer.domElement;
// Fingers down in the outside view, for turning (one finger) and pinch zoom (two).
const pointers = new Map();
let pinch = null;
const ZOOM_MIN = 12;
const ZOOM_MAX = 90;
function pointerSpan() {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function startOrbitDrag(id) {
  const p = pointers.get(id);
  orbit.drag = { id, x: p.x, y: p.y, yaw: orbit.yaw, pitch: orbit.pitch };
}
let lastEmptyTap = { t: 0, x: 0, y: 0 };
el.addEventListener('contextmenu', (e) => e.preventDefault());
el.addEventListener('pointerdown', (e) => {
  audio.resume();
  if (!game.started) return;
  if (game.view === 'cab') {
    if (cab.pointerDown(e, innerWidth, innerHeight)) {
      el.setPointerCapture?.(e.pointerId);
      return;
    }
    // Not on a control: drag to look around. Double-tap to look straight ahead again.
    const now = e.timeStamp;
    if (now - lastEmptyTap.t < 350 && Math.hypot(e.clientX - lastEmptyTap.x, e.clientY - lastEmptyTap.y) < 40) {
      cab.look.recentre();
      lastEmptyTap.t = 0;
      return;
    }
    lastEmptyTap = { t: now, x: e.clientX, y: e.clientY };
    cab.look.start(e);
    el.setPointerCapture?.(e.pointerId);
  } else if (game.view === 'outside') {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture?.(e.pointerId);
    if (pointers.size === 2) {
      // Two fingers: pinch to zoom instead of turning.
      orbit.drag = null;
      pinch = { span: pointerSpan(), dist: orbit.dist };
    } else if (pointers.size === 1) startOrbitDrag(e.pointerId);
  }
});
el.addEventListener('pointermove', (e) => {
  if (game.view === 'cab') {
    if (!cab.pointerMove(e, innerWidth, innerHeight)) cab.look.move(e, innerWidth, innerHeight);
  } else if (pointers.has(e.pointerId)) {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) orbit.dist = clamp((pinch.dist * pinch.span) / Math.max(20, pointerSpan()), ZOOM_MIN, ZOOM_MAX);
  }
  if (game.view !== 'cab' && orbit.drag && orbit.drag.id === e.pointerId) {
    orbit.yaw = orbit.drag.yaw - ((e.clientX - orbit.drag.x) / innerWidth) * 4;
    orbit.pitch = clamp(orbit.drag.pitch + ((e.clientY - orbit.drag.y) / innerHeight) * 2, 0.05, 1.2);
  }
});
const up = (e) => {
  cab.pointerUp(e, innerWidth, innerHeight);
  cab.look.end(e);
  if (orbit.drag && orbit.drag.id === e.pointerId) orbit.drag = null;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  // Lifting one finger of a pinch carries on turning with the other, without a jump.
  if (pointers.size === 1 && !orbit.drag && game.view === 'outside') startOrbitDrag(pointers.keys().next().value);
};
el.addEventListener('pointerup', up);
el.addEventListener('pointercancel', up);
el.addEventListener(
  'wheel',
  (e) => {
    if (game.view === 'outside') orbit.dist = clamp(orbit.dist + e.deltaY * 0.03, ZOOM_MIN, ZOOM_MAX);
  },
  { passive: true },
);

// Keyboard, handy for grown-ups testing on a laptop.
const keyMap = () => ({ KeyB: 'bell', KeyA: 'announce', KeyD: 'doors', Space: hornName() });
addEventListener('keydown', (e) => {
  if (!game.started) return;
  if (e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  const map = keyMap();
  if (e.code === 'ArrowUp' || e.code === 'KeyW') cab.stepLever(1);
  else if (e.code === 'ArrowDown' || e.code === 'KeyS') cab.stepLever(-1);
  else if (e.code === 'ArrowLeft') cab.look.yaw = clamp(cab.look.yaw + 0.35, -cab.look.yawMax, cab.look.yawMax);
  else if (e.code === 'ArrowRight') cab.look.yaw = clamp(cab.look.yaw - 0.35, -cab.look.yawMax, cab.look.yawMax);
  else if (map[e.code]) {
    const c = cab.controls[map[e.code]];
    if (c) c.pressed = true;
    handleAction(map[e.code], true);
  } else if (e.code === 'KeyH') handleAction('headlights');
  else if (e.code === 'KeyJ') handleAction('wipers');
  else if (e.code === 'KeyL') handleAction('cablight');
  else if (e.code === 'KeyR') handleAction('reverser');
  else if (e.code === 'KeyF' && isSteam()) handleAction('firebox');
  else if (e.code === 'KeyC' && isSteam()) handleAction('shovel');
  else if (e.code === 'KeyQ') cab.look.recentre();
  else if (e.code === 'KeyV') $('btn-view').dispatchEvent(new Event('pointerdown'));
  else if (e.code === 'KeyN') $('btn-time').dispatchEvent(new Event('pointerdown'));
  else if (e.code === 'KeyK') $('btn-weather').dispatchEvent(new Event('pointerdown'));
});
addEventListener('keyup', (e) => {
  const map = keyMap();
  if (map[e.code]) {
    const c = cab.controls[map[e.code]];
    if (c) c.pressed = false;
    handleAction(map[e.code], false);
  }
});

// On-screen buttons.
const tap = (id, fn) =>
  $(id).addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.resume();
    fn(e);
  });
tap('btn-look', () => {
  audio.click();
  cab.look.recentre();
});
tap('btn-view', () => {
  audio.click();
  setView(nextView());
});
tap('btn-time', () => {
  game.night = !game.night;
  env.setNight(game.night);
  audio.click();
  $('btn-time').textContent = game.night ? '☀️' : '🌙';
});
const WEATHER = ['clear', 'rain', 'snow'];
const WEATHER_ICON = { clear: '🌧️', rain: '❄️', snow: '🌤️' }; // shows what comes next
function setWeather(w) {
  game.weather = w;
  env.setWeather(w);
  $('btn-weather').textContent = WEATHER_ICON[w];
}
tap('btn-weather', () => {
  audio.click();
  setWeather(WEATHER[(WEATHER.indexOf(game.weather) + 1) % WEATHER.length]);
});
if (document.fullscreenEnabled) {
  tap('btn-full', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
} else $('btn-full').remove();
tap('oc-up', () => cab.stepLever(1));
tap('oc-down', () => cab.stepLever(-1));
$('oc-bell').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  handleAction('bell', true);
  // Give the button a little wiggle each time it's pressed.
  const b = $('oc-bell');
  b.classList.remove('ring');
  void b.offsetWidth;
  b.classList.add('ring');
});
$('oc-horn').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  handleAction(hornName(), true);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('oc-horn').addEventListener(ev, () => handleAction(hornName(), false));

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.hornOff();
    audio.whistleOff();
    game.whistling = false;
    audio.suspend();
  } else if (game.started) audio.resume();
});

// ---------- Start screen ----------
const swatches = $('swatches');
CONFIG.trainColours.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'swatch' + (i === colourIndex ? ' selected' : '');
  b.style.background = '#' + new THREE.Color(c.hex).getHexString();
  b.setAttribute('aria-label', c.name);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    colourIndex = i;
    save.colour = i;
    writeSave();
    for (const t of [electric, steam]) {
      t.train.setAccent(c.hex);
      t.cab.setAccent(c.hex);
    }
    for (const s of swatches.children) s.classList.remove('selected');
    b.classList.add('selected');
  });
  swatches.appendChild(b);
});
for (const b of document.querySelectorAll('.train-pick')) {
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (game.started || b.dataset.type === trainType) return;
    setTrainType(b.dataset.type);
    if (game.played) resetJourney();
  });
}
$('title').textContent = CONFIG.title;

function start() {
  if (game.started) return;
  const first = !game.played;
  game.started = true;
  game.played = true;
  audio.init();
  audio.setMode(trainType);
  audio.resume();
  $('start').classList.add('hidden');
  document.body.classList.add('playing');
  setView(first ? params.get('view') || 'cab' : resumeView);
  // Unlock speech on iOS by speaking during the tap.
  const who = CONFIG.driverName ? `, Driver ${CONFIG.driverName}` : '';
  speak(first ? `Welcome aboard${who}!` : 'Off we go!');
  if (isTouch && document.documentElement.requestFullscreen) {
    document.documentElement
      .requestFullscreen()
      .then(() => screen.orientation?.lock?.('landscape'))
      .catch(() => {});
  }
  navigator.wakeLock?.request?.('screen').catch(() => {});
}
$('go').addEventListener('click', start);

// The 🏠 button: pause and go back to the start screen to pick a different train or colour.
let resumeView = 'cab';
function openMenu() {
  if (!game.started) return;
  resumeView = game.view;
  game.started = false;
  audio.hornOff();
  audio.whistleOff();
  game.whistling = false;
  // Quiet behind the menu (after the button's click has played).
  setTimeout(() => !game.started && audio.suspend(), 200);
  window.speechSynthesis?.cancel();
  cab.look.recentre();
  orbit.drag = null;
  pointers.clear();
  pinch = null;
  setView('outside');
  document.body.classList.remove('playing', 'lookaway');
  $('go').textContent = '▶\u00a0 Keep going!';
  $('start').classList.remove('hidden');
}
$('btn-menu').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.click();
  openMenu();
});

// After switching train from the menu, start again at the first station with fresh passengers.
// Stars are kept.
function resetJourney() {
  doorGen++;
  game.doorsOpen = false;
  game.doorsBusy = false;
  game.doorStation = null;
  for (const t of [electric, steam]) {
    t.train.setDoors(false);
    t.cab.resetControls();
  }
  for (const st of world.stations) st.reset();
  Object.assign(game, { onboard: 0, forward: true, fireDoor: false, pressure: 0.85, needCoal: false, coalDone: false, safety: 0, power: 0, greeted: false });
  game.honked.clear();
  resumeView = 'cab';
  $('go').textContent = "▶\u00a0 Let's go!";
}

// ---------- Main loop ----------
const clock = { last: performance.now(), time: 0 };
let prevV = 0;

// Steam pressure: used up by driving, topped up by shovelling coal.
function updateSteam(dt, regulator) {
  const use = regulator * (0.002 + 0.004 * Math.min(1, train.speed / 15));
  game.pressure = clamp(game.pressure - use * dt + (regulator === 0 ? 0.003 * dt : 0), 0, 1);
  if (game.pressure < 0.3) game.needCoal = true;
  if (game.needCoal && game.pressure >= 0.75) {
    game.needCoal = false;
    game.coalDone = true;
  }
  if (!game.fireDoor) game.coalDone = false;
  game.safety = Math.max(0, game.safety - dt);
  // Low steam makes the engine weaker, but it never stops altogether.
  return regulator * (0.45 + 0.55 * smoothstep(0.08, 0.5, game.pressure));
}

function step(dt) {
  const steamy = isSteam();
  const d = cab.drive();
  const power = steamy ? updateSteam(dt, d.power) : d.power;
  const brake = d.brake;
  game.power = power;
  game.messageTimer -= dt;

  prevV = train.v;
  if (steamy) train.gearTarget = game.forward ? 1 : -1;
  train.update(dt, power, brake, game.forward ? 1 : -1, !game.doorsOpen && !game.doorsBusy);
  const accel = (train.v - prevV) / Math.max(dt, 1e-4);
  if (game.doorsOpen && !game.doorsBusy && train.speed > 0.5) closeDoors();

  const tunnel = game.view === 'cab' ? world.tunnelFactor(train.front - 2) : 0;
  const inTunnel = world.tunnelFactor(train.front - 2);
  const joint = audio.update(dt, {
    speed: train.speed,
    power: game.doorsOpen ? 0 : power,
    brake,
    tunnel: inTunnel,
    odometer: train.odometer,
    fire: steamy ? cab.fireOpen : 0,
    safety: steamy && game.safety > 0 ? 1 : 0,
  });
  if (steamy && train.chuffEvents) audio.chuff(power, train.speed);

  cab.setStates(game);
  cab.update(dt, {
    speed: train.speed,
    curvature: track.curvature(train.front - 8),
    accel,
    joint,
    rain: env.rain * (1 - inTunnel),
    pressure: game.pressure,
    wheel: train.travel / 0.8,
    power,
  });

  world.update(dt, clock.time, train, game);

  const next = nextStation();
  const here = stationHere();
  const g = guidance(next, here);
  cab.setHint(g.hint);
  setBanner(g.msg);
  dmiTimer -= dt;
  if (dmiTimer <= 0) {
    dmiTimer = 0.15;
    drawDMI(next, here, g);
  }
  return tunnel;
}

function updateTrainFx(dt) {
  if (!isSteam()) return;
  const dark = world.tunnelFactor(train.front - 10);
  train.updateFx(dt, {
    power: game.started ? game.power : 0,
    whistle: game.whistling,
    light: lerp(1, 0.3, env.night) * (1 - 0.85 * dark),
    safety: game.safety > 0,
    cocks: game.started && train.speed < 3 && game.power > 0,
  });
  train.setNight(env.night);
}

function frame(now) {
  const dt = Math.min(0.05, (now - clock.last) / 1000);
  clock.last = now;
  clock.time += dt;

  let tunnel = 0;
  if (game.started) tunnel = step(dt);
  else {
    // Gentle fly-around behind the start screen.
    orbit.yaw += dt * 0.12;
    world.update(dt, clock.time, train, game);
  }
  updateTrainFx(dt);
  updateLookButton();

  const inCab = game.started && game.view === 'cab';
  const cam = inCab ? cab.camera : outsideCam;
  if (game.view === 'wheels' && game.started) updateWheelCamera();
  else if (!inCab) updateOutsideCamera(dt);
  cam.updateMatrixWorld();
  cam.getWorldPosition(game.cameraPos);
  const focus = inCab ? train.cars[0].group.position : train.cars[train.viewCar].group.position;
  env.update(dt, game.cameraPos, focus, tunnel);
  world.setNight(env.night);
  train.setHeadlights(game.headlights, env.night);

  renderer.render(scene, cam);
  requestAnimationFrame(frame);
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h);
  for (const c of [electric.cab, steam.cab]) {
    c.camera.aspect = w / h;
    c.camera.updateProjectionMatrix();
    c.layout(w / h);
  }
  outsideCam.aspect = w / h;
  outsideCam.updateProjectionMatrix();
  document.body.classList.toggle('portrait', isTouch && h > w * 1.05);
}
addEventListener('resize', resize);
resize();
setTrainType(trainType);
setView('outside');
updateOutsideCamera(0, true);
drawDMI(nextStation(), stationHere(), { msg: '' });
requestAnimationFrame(frame);

// Handy switches for testing: ?autostart=1&night=1&rain=1&snow=1&view=outside&train=steam
if (params.has('night')) $('btn-time').dispatchEvent(new Event('pointerdown'));
if (params.has('rain')) setWeather('rain');
if (params.has('snow')) setWeather('snow');
if (params.has('autostart')) start();

// Run the simulation quickly without drawing (used for automated testing).
function simulate(seconds, dt = 1 / 30) {
  for (let t = 0; t < seconds; t += dt) {
    clock.time += dt;
    const tunnel = step(dt);
    cab.camera.updateMatrixWorld();
    cab.camera.getWorldPosition(game.cameraPos);
    env.update(dt, game.cameraPos, train.cars[0].group.position, tunnel);
  }
}

window.game = {
  game,
  get train() {
    return train;
  },
  get cab() {
    return cab;
  },
  get camera() {
    return cab.camera;
  },
  electric,
  steam,
  world,
  env,
  track,
  audio,
  handleAction,
  outsideCam,
  orbit,
  renderer,
  simulate,
  setView,
  setTrainType,
  setWeather,
};

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
