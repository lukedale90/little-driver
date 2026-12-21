import * as THREE from 'three';
import './style.css';
import { CONFIG } from './config.js';
import { Track } from './track.js';
import { World } from './world.js';
import { MissionWorld } from './mission.js';
import { MissionPlay } from './missionplay.js';
import { Train } from './train.js';
import { Cab, NOTCHES, nearestNotch } from './cab.js';
import { SteamTrain, STEAM_EYE } from './steam.js';
import { SteamCab } from './steamCab.js';
import { Env } from './env.js';
import { Sound } from './audio.js';
import { clamp, lerp, smoothstep, damp } from './util.js';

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

// Two separate worlds: the little loop (with its engine shed yard), and the London mission,
// which is only built when it's first needed.
const loopRoot = new THREE.Group();
scene.add(loopRoot);
const loopTrack = new Track();
const loopWorld = new World(loopRoot, loopTrack);
let world = loopWorld;
let track = loopTrack;
let missionWorld = null;
let missionRoot = null;
let mission = null;
const inLoop = () => world === loopWorld;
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

// The yard's track network is shared by both trains.
const yard = loopWorld.yard;
const firstStation = loopWorld.stations[0];
const startS = Number(params.get('s')) || firstStation.stopS;
// Start at the first station, in the engine shed with the coaches waiting in the coach park,
// or at Grantham for the London mission.
let startAt = params.get('start') || save.start;
if (!['station', 'shed', 'mission'].includes(startAt)) startAt = 'station';
function placeTrain(t) {
  if (startAt === 'mission' && missionWorld) t.reset(Number(params.get('s')) || missionWorld.stations[0].stopS);
  else if (startAt === 'shed') yard.shedStart(t);
  else t.reset(startS);
}
for (const t of [electric, steam]) {
  t.train.setNetwork(yard.net);
  placeTrain(t.train);
}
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
  // In the engine shed yard.
  water: 0.2, // how full the tender is (steam only; it never runs out)
  waterFilled: false,
  coupling: false, // creeping up to the coaches to hook on
  fetch: startAt === 'shed', // off to fetch the coaches (shows the way to them)
  hooked: false, // just hooked up to the coaches in the yard
  aligning: false, // creeping up to line the tender up with the water tower
  backView: 'outside', // where to go back to after the water tower or turntable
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
  placeTrain(train);
  train.setTailLights(true);
  audio.setMode(trainType);
  document.body.classList.toggle('steam', isSteam());
  $('oc-horn').textContent = isSteam() ? '💨' : '📯';
  $('train-emoji').textContent = isSteam() ? '🚂' : '🚆';
  $('mb-loco').textContent = isSteam() ? '🚂' : '🚆';
  for (const b of document.querySelectorAll('.train-pick')) b.classList.toggle('selected', b.dataset.type === trainType);
  save.train = trainType;
  writeSave();
  setView(game.view);
}

// ---------- Stations ----------
// Stations only count with the coaches on, on the main line.
function stationHere() {
  if (!train.coupled || !train.onMain) return null;
  return world.stations.find((st) => st.trainAtPlatform(train)) || null;
}

// The next station the way the engine is facing (it can be turned round in the yard).
function nextStation() {
  const dir = train.mainDir;
  if (!track.closed) {
    // Along the mission's line: the next stop ahead, or the last one once they've all gone by.
    const list = dir > 0 ? world.stations : [...world.stations].reverse();
    let i = list.findIndex((st) => (st.stopFor(dir) - train.front) * dir > -40);
    if (i < 0) i = list.length - 1;
    const st = list[i];
    const d = (st.stopFor(dir) - train.front) * dir;
    const from = i > 0 ? list[i - 1].stopFor(dir) : dir > 0 ? 0 : track.length;
    const seg = Math.abs(st.stopFor(dir) - from) || 1;
    return { st, d, progress: clamp(1 - d / seg, 0, 1) };
  }
  let best = null;
  for (const st of world.stations) {
    let d = track.wrap((st.stopFor(dir) - train.front) * dir);
    if (d > track.length - 40) d -= track.length; // just overshot it
    if (!best || d < best.d) best = { st, d };
  }
  const order = dir > 0 ? world.stations : [...world.stations].reverse();
  const prev = order[(order.indexOf(best.st) - 1 + order.length) % order.length];
  const seg = track.wrap((best.st.stopFor(dir) - prev.stopFor(dir)) * dir) || track.length;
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
  if (!train.coupled) {
    say('Hook up the coaches first 🔗');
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
  train.setDoors(true, st.side * train.mainDir);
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
      showDirection();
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
  if (train.mainDir < 0 || !train.onMain) return -1; // the boards face trains going the usual way
  for (let i = 0; i < world.whistleBoards.length; i++) {
    const d = track.delta(world.whistleBoards[i], train.front);
    if (d > -120 && d < 260) return i; // board coming up, or passed it recently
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
  const mg = inLoop() ? null : mission.guidance(moving);
  if (mg && mg.hint === 'emergency') return mg;
  if (game.doorsBusy) return { msg: 'Doors closing… 🚪', hint: null };
  if (game.doorsOpen) {
    // The end of the line: everyone gets off.
    if (here && here.opts.terminus) return { msg: here.state === 'boarding' ? 'Everyone off! Thank you for travelling 👋' : 'You made it to London! 🏁', hint: null };
    if (here && here.state === 'boarding') return { msg: 'Passengers getting on 🧑', hint: null };
    return { msg: 'All aboard! Close the doors 🚪', hint: 'doors' };
  }
  if (game.messageTimer > 0) return { msg: game.message, hint: null };
  const yg = inLoop() ? yardGuidance(moving) : mg;
  if (yg) return yg;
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
    const dw = track.delta(train.front, world.whistleBoards[w]);
    if (dw > -200 && dw < 120) return steamy ? { msg: 'Blow the whistle! 🚂', hint: 'whistle' } : { msg: 'Toot the horn! 📯', hint: 'horn' };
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
  if (!train.coupled && train.onMain) return { msg: 'Your coaches are waiting in the yard 🔗', hint: null };
  return { msg: '', hint: null };
}

// ---------- The engine shed yard ----------
// What the yard buttons can do right now (worked out every frame).
const acts = { points: null, unhook: false, hook: false, water: null, turn: false };

// The tender's water filler, compared with the water tower: off = metres still to go.
function waterSpot() {
  if (!isSteam()) return null;
  const f = train.locate(train.cars[1], -3.2);
  if (!f || f.con !== train.engine || f.path !== yard.shedRoad) return null;
  return { off: yard.towerS - f.s, d: f.d };
}

function onTurntable() {
  return !train.coupled && train.engine.route.onlyOn(yard.bridge) && !train.rake.route.touches(yard.bridge);
}

// The turntable can also be turned with nothing on it, from an engine waiting close by.
function besideTurntable() {
  const r = train.engine.route;
  return !train.coupled && !r.touches(yard.bridge) && !train.rake.route.touches(yard.bridge) && yard.nearTurntable(r);
}

// Which way the coaches are from the engine, following the points as they're set.
function coachesWhere() {
  if (train.coupled) return null;
  let best = null;
  for (const [way, e] of [
    ['ahead', train.frontEnd()],
    ['back', train.rearEnd()],
  ]) {
    const d = train.rake.route.hitDistance(yard.net.walk(e.path, e.s, e.dir, 600, false));
    if (d < Infinity && (!best || d < best.d)) best = { way, d };
  }
  return best;
}

// The control that makes the train go: the lever, or the regulator (after the brake is off).
function goHint() {
  if (!isSteam()) return 'lever';
  return cab.drive().brake > 0 ? 'brake' : 'regulator';
}

// Main line points go back to the main line once the train has gone through them.
function springPoints() {
  for (const j of yard.net.junctions) {
    if (!j.springBack) continue;
    const busy = train.pointsLocked(j);
    if (j.wasBusy && !busy && j.state === 'branch') j.state = 'main';
    j.wasBusy = busy;
  }
}

function updateActs() {
  const still = train.speed < 0.05 && !game.coupling && !game.aligning;
  const special = SPECIAL.includes(game.view);
  const p = special ? null : train.pointsAhead(game.forward ? 1 : -1);
  acts.points = p && p.at < 250 ? p : null;
  acts.unhook = still && !special && train.coupled && !game.doorsOpen && !game.doorsBusy && !train.engine.route.touches(track);
  acts.hook = still && !special && !train.coupled && train.rakeGap() < train.gap + 4;
  const w = still && !special ? waterSpot() : null;
  acts.water = w && Math.abs(w.off) < 9 ? w : null;
  acts.turn = still && !special && (onTurntable() || besideTurntable());
  // Once the turntable has been used, stop suggesting it until the engine has driven off.
  if (!train.engine.route.touches(yard.bridge)) ttState.used = false;
  if (train.coupled) game.fetch = false;
  // Just hooked up in the yard: the way out is engine first.
  if (game.hooked && (!train.coupled || train.onMain || (train.speed > 0.3 && game.forward))) game.hooked = false;
}

function yardGuidance(moving) {
  if (game.view === 'water') {
    if (game.water >= 1) return { msg: 'The tank is full! Tap ✅', hint: 'wp-done' };
    if (!yard.spoutOver) return { msg: 'Swing the spout over the tender ↔️', hint: 'wp-swing' };
    return { msg: 'Hold the pump to fill up 💪', hint: 'wp-pump' };
  }
  if (game.view === 'turntable') {
    if (ttState.turned && yard.lineup()) return { msg: 'Engine turned round! Tap ✅', hint: 'tt-done' };
    if (!train.engine.route.touches(yard.bridge)) {
      return yard.lineup() ? { msg: `Lined up with ${yard.lineup().name}! Tap ✅`, hint: 'tt-done' } : { msg: 'Hold ↺ or ↻ to line it up', hint: null };
    }
    if (game.fetch && yard.lineup() && yard.lineup().path === yard.shedRoad) return { msg: 'Lined up with the Shed road! Tap ✅', hint: 'tt-done' };
    return { msg: game.fetch ? 'Hold ↺ or ↻ to line up with the Shed road' : 'Hold ↺ or ↻ to turn the engine', hint: null };
  }
  if (game.coupling) return { msg: 'Hooking up the coaches… 🔗', hint: null };
  if (game.aligning) return { msg: 'Lining up with the water tower… 💧', hint: null };
  if (acts.water && game.water < 1) return { msg: 'Fill up with water! 💧', hint: 'act-water' };
  // In a shed: out on to the turntable (if it's lined up with this shed).
  const stall = !train.coupled && !moving ? yard.stallOf(train.engine.route) : null;
  if (stall) {
    const lined = yard.lineup() && yard.lineup().path === stall.path;
    if (!lined) return { msg: 'Line the turntable up with the shed 🔄', hint: 'act-turn' };
    const outwards = train.frontEnd().dir < 0; // the turntable is at the start of the shed road
    if (outwards === game.forward) return { msg: 'Drive out on to the turntable 🔄', hint: goHint() };
    return { msg: game.forward ? 'Set the arrow to go backwards ⬇️' : 'Set the arrow to go forwards ⬆️', hint: 'reverser' };
  }
  if (acts.turn && onTurntable() && !ttState.used) {
    return { msg: game.fetch ? 'Turn the turntable to the shed road 🔄' : 'Turn the engine round! 🔄', hint: 'act-turn' };
  }
  if (acts.hook) return { msg: 'Hook up the coaches 🔗', hint: 'act-hook' };
  if (train.coupled && train.speed < 0.05 && train.engine.route.touches(yard.bridge)) {
    return { msg: 'Leave the coaches behind to use the turntable 🔗', hint: null };
  }
  if (!train.coupled && train.speed < 0.05 && train.engine.route.touches(yard.bridge) && !train.engine.route.onlyOn(yard.bridge)) {
    return { msg: 'Drive right on to the turntable', hint: null };
  }
  // Coming up to the water tower.
  const w = waterSpot();
  if (w && moving && game.water < 1 && Math.abs(w.off) < 40) return { msg: 'Stop at the water tower 💧', hint: null };
  // Coming up to the coaches board.
  if (train.coupled && moving) {
    const f = train.frontEnd();
    if (f.path === yard.road && f.dir > 0) {
      const d = yard.coachStopS - f.s;
      if (d > -8 && d < 70) return { msg: d > 4 ? 'Stop by the COACH PARK board 🛑' : 'Stop here to leave the coaches 🛑', hint: null };
    }
  }
  if (game.hooked && !moving && !game.forward) return { msg: 'Set the arrow to go forwards ⬆️', hint: 'reverser' };
  if (acts.unhook && !game.hooked) {
    const f = train.frontEnd();
    if (f.path === yard.road && f.dir > 0 && Math.abs(yard.coachStopS - f.s) < 12) return { msg: 'Unhook the coaches here? 🔗', hint: 'act-unhook' };
  }
  // Coaches on, but the points ahead lead back to the turntable.
  const p = acts.points;
  if (train.coupled && p && p.at < 80 && p.j.branch === yard.shedRoad && p.j.state === 'branch') {
    return { msg: 'Set the points for the Main line ⬆️', hint: 'act-points' };
  }
  // Off to fetch the coaches: show the way.
  if (game.fetch && !train.coupled) {
    const c = coachesWhere();
    if (c && moving && c.d < 40 && train.speed > 2.5) return { msg: 'Gently on to the coaches… 🔗', hint: null };
    if (c && !moving) {
      const backwards = c.way === 'back';
      if (backwards === game.forward) return { msg: backwards ? 'Set the arrow to go backwards ⬇️' : 'Set the arrow to go forwards ⬆️', hint: 'reverser' };
      return { msg: backwards ? 'Back up to your coaches ⬇️' : 'Drive on to your coaches 🔗', hint: goHint() };
    }
  }
  return null;
}

// The points button: shows (and changes) the next set of points ahead.
function pointsLabel(j) {
  const branch = j.state === 'branch';
  return { ico: branch ? (j.side > 0 ? '↗️' : '↖️') : '⬆️', lbl: branch ? j.branchName : j.mainName };
}

function togglePoints() {
  const p = acts.points;
  if (!p) return;
  const j = p.j;
  if (train.pointsLocked(j)) {
    say("Can't change them under a train! 🚂", 2);
    audio.buzz();
    return;
  }
  j.state = j.state === 'branch' ? 'main' : 'branch';
  audio.points();
  flash('act-points');
  say(`Points set for ${pointsLabel(j).lbl} ${pointsLabel(j).ico}`, 2);
}

function flash(id) {
  const b = $(id);
  b.classList.remove('flash');
  void b.offsetWidth;
  b.classList.add('flash');
}

let actsShown = '';
function drawActs(g) {
  const p = acts.points;
  const key = [
    p ? `${p.j.id}:${p.j.state}:${train.pointsLocked(p.j)}` : '-',
    acts.unhook,
    acts.hook,
    !!acts.water,
    acts.turn,
    g.hint,
  ].join('|');
  if (key === actsShown) return;
  actsShown = key;
  const show = (id, on) => $(id).classList.toggle('show', !!on);
  show('act-points', p);
  if (p) {
    const l = pointsLabel(p.j);
    const b = $('act-points');
    b.querySelector('.ico').textContent = l.ico;
    b.querySelector('.lbl').textContent = l.lbl;
    b.classList.toggle('branch', p.j.state === 'branch');
    b.classList.toggle('locked', train.pointsLocked(p.j));
  }
  show('act-unhook', acts.unhook);
  show('act-hook', acts.hook);
  show('act-water', acts.water);
  show('act-turn', acts.turn);
  for (const id of ['act-points', 'act-unhook', 'act-hook', 'act-water', 'act-turn', 'wp-swing', 'wp-pump', 'wp-done', 'tt-done']) $(id).classList.toggle('hint', g.hint === id);
}

function showDirection() {
  const dir = $('oc-dir');
  dir.classList.toggle('fwd', game.forward);
  dir.classList.toggle('bwd', !game.forward);
}

// The outside view's own buttons: show the switch and doors as they are, and pulse the one the hint means.
const OC_HINTS = { reverser: 'oc-dir', doors: 'oc-doors', horn: 'oc-horn', whistle: 'oc-horn', lever: 'oc-power', regulator: 'oc-power', brake: 'oc-power' };
let ocShown = '';
function drawOutsideControls(g) {
  showPower();
  const key = `${game.forward}|${game.doorsOpen}|${g.hint}`;
  if (key === ocShown) return;
  ocShown = key;
  showDirection();
  $('oc-doors').classList.toggle('open', game.doorsOpen);
  for (const id of ['oc-dir', 'oc-doors', 'oc-horn', 'oc-power']) $(id).classList.toggle('hint', OC_HINTS[g.hint] === id);
}

// Put the slider's knob where the cab's levers are (they can be moved in the cab too).
let powerShown = null;
function showPower() {
  const i = NOTCHES.indexOf(nearestNotch(cab.lever));
  if (i === powerShown) return;
  powerShown = i;
  const bar = $('oc-power');
  bar.querySelector('.knob').style.setProperty('--p', i / (NOTCHES.length - 1));
  bar.setAttribute('aria-valuenow', NOTCHES[i]);
}

function unhook() {
  if (!acts.unhook) return;
  if (train.uncouple()) {
    audio.couple();
    say('Coaches unhooked! 🔗', 2.2);
    if (train.viewCar) updateOutsideCamera(0, true);
  }
}

function hookUp() {
  if (!acts.hook) return;
  game.coupling = true;
}

// Creep the last little bit to the coaches or the water tower, then do the job.
function creep(dt) {
  if (game.coupling) {
    if (train.rakeGap() > train.gap + 5) game.coupling = false;
    else if (train.creepToRake(dt)) {
      game.coupling = false;
      if (train.couple()) {
        audio.couple();
        game.hooked = true;
        say('Hooked up! All together again 🔗', 2.5);
      }
    }
  }
  if (game.aligning) {
    const w = waterSpot();
    if (!w) game.aligning = false;
    else {
      const step = Math.sign(w.off) * Math.min(Math.abs(w.off), 2.2 * dt);
      const moved = train.moveEngine(step * w.d * train.lead.o);
      if (Math.abs(w.off) < 0.01 || moved === 0) {
        game.aligning = false;
        openWater();
      }
    }
  }
}

// ---- Water tower ----
const waterState = { pumping: false, flow: 0 };
function openWater() {
  if (!SPECIAL.includes(game.view)) game.backView = game.view;
  waterState.pumping = false;
  yard.spoutTarget = 0;
  setView('water');
}
function swingSpout() {
  yard.spoutTarget = yard.spoutTarget > 0.5 ? 0 : 1;
  audio.clunk();
  flash('wp-swing');
}
function leaveSpecial() {
  waterState.pumping = false;
  ttState.spin = 0;
  yard.spoutTarget = 0;
  if (game.view === 'turntable' && !yard.lineup()) yard.snap(Math.PI);
}
function closeSpecial() {
  if (game.view === 'turntable') ttState.used = true;
  leaveSpecial();
  setView(game.backView || 'outside');
}

function updateWater(dt) {
  const inView = game.view === 'water';
  const pumping = inView && waterState.pumping;
  if (pumping) yard.pumpPhase += dt * 7;
  waterState.flow = damp(waterState.flow, pumping ? 1 : 0, 6, dt);
  const filler = isSteam() ? train.fillerPos() : null;
  const into = yard.spoutOver && filler && yard.fillerLinedUp(filler);
  yard.pour(dt, waterState.flow, yard.spoutOver ? (into ? filler.y : 0.6) : 0.05);
  if (pumping && waterState.flow > 0.4) {
    if (into && game.water < 1) {
      game.water = Math.min(1, game.water + dt * 0.1);
      if (game.water >= 1) {
        waterState.pumping = false;
        game.waterFilled = true;
        $('wp-pump').classList.remove('held');
        say('Tank full! 💧', 2);
        award();
      }
    } else if (!yard.spoutOver && game.messageTimer <= 0) say('Oops! Swing the spout over the tender ↔️', 2);
  }
  if (inView) {
    $('gauge').querySelector('.fill').style.height = `${Math.round(game.water * 100)}%`;
    $('gauge').classList.toggle('full', game.water >= 1);
  }
  // A full tank stays full until the engine goes back out on the main line, ready for next time.
  if (game.waterFilled && train.onMain) {
    game.waterFilled = false;
    game.water = 0.2;
  }
}

// ---- Turntable ----
const ttState = { spin: 0, start: null, turned: false, used: false };
function openTurntable() {
  if (!SPECIAL.includes(game.view)) game.backView = game.view;
  ttState.spin = 0;
  ttState.turned = false;
  ttState.start = new THREE.Vector3(0, 0, 1).applyQuaternion(train.cars[0].group.quaternion);
  setView('turntable');
}
yard.onLocked = () => {
  audio.clunk();
  const tr = yard.lineup();
  if (!tr || game.view !== 'turntable') return;
  const now = new THREE.Vector3(0, 0, 1).applyQuaternion(train.cars[0].group.quaternion);
  if (!ttState.turned && ttState.start && now.dot(ttState.start) < -0.8) {
    ttState.turned = true;
    say('Engine turned round! 🔄', 2.5);
    award();
  } else say(`Lined up with ${tr.name} ✅`, 2);
};
let ttShown = '';
function updateTurntable(dt) {
  const inView = game.view === 'turntable';
  if (inView && ttState.spin) yard.spin(ttState.spin * 0.45 * dt);
  const motor = inView && ttState.spin ? 1 : yard.ttTarget !== null ? 0.6 : 0;
  audio.setYard(waterState.flow * (yard.spoutOver ? 1 : 0.7), motor);
  if (!inView) return;
  const tr = yard.lineup();
  const text = tr ? `${tr.name} ✅` : ttState.spin || yard.ttTarget !== null ? 'Turning…' : 'Not lined up';
  if (text !== ttShown) {
    ttShown = text;
    $('tt-status').textContent = text;
    $('tt-status').classList.toggle('lined', !!tr);
  }
}

function spinStart(dir) {
  if (game.view !== 'turntable') return;
  ttState.spin = dir;
  yard.ttTarget = null;
}
function spinEnd() {
  if (!ttState.spin) return;
  ttState.spin = 0;
  yard.snap(0.4);
}

// Close-up cameras.
const yardLook = new THREE.Vector3();
function updateYardCamera(dt, instant = false) {
  const c = game.view === 'water' ? yard.waterCamera() : yard.turntableCamera();
  const k = instant ? 1 : 1 - Math.exp(-dt * 3);
  outsideCam.position.lerp(c.pos, k);
  yardLook.lerp(c.look, k);
  outsideCam.lookAt(yardLook);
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
const SPECIAL = ['water', 'turntable']; // close-ups in the yard
// 'cut' is the mission's little cut scenes: the camera is somewhere else and the buttons are hidden.
const VIEW_ICON = { cab: '🚂', outside: '🎥', wheels: '⚙️' };
const orbit = { yaw: 0.9, pitch: 0.32, dist: 34, drag: null };

function nextView() {
  const list = VIEWS[trainType];
  return list[(list.indexOf(game.view) + 1) % list.length];
}

function setView(v) {
  if (!VIEWS[trainType].includes(v) && !SPECIAL.includes(v) && v !== 'cut') v = 'outside';
  game.view = v;
  const inCab = v === 'cab';
  const special = SPECIAL.includes(v);
  for (const t of [electric, steam]) {
    t.train.cars[0].body.visible = !(inCab && t.train === train);
    t.cab.rig.visible = inCab && t.train === train;
  }
  document.body.classList.toggle('outside', !inCab && !special);
  document.body.classList.toggle('special', special);
  document.body.classList.toggle('v-water', v === 'water');
  document.body.classList.toggle('v-turntable', v === 'turntable');
  document.body.classList.toggle('v-cut', v === 'cut');
  if (special) {
    yardLook.copy(yard.ttCentre);
    updateYardCamera(0, true);
  }
  $('btn-view').textContent = VIEW_ICON[nextView()];
  if (v === 'outside') updateOutsideCamera(0, true);
  if (v === 'wheels') updateWheelCamera();
  updateLookButton();
}

let shedLook = 0;
function updateOutsideCamera(dt, instant = false) {
  const mid = train.cars[train.coupled ? train.viewCar : 0].group;
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(mid.quaternion);
  const heading = Math.atan2(fwd.x, fwd.z);
  const yaw = heading + orbit.yaw;
  const target = mid.position.clone().setY(2.5);
  // Look down into the shed (its roof comes off) while the engine is inside.
  const inShed = inLoop() && yard.stalls.some((st) => train.engine.route.touches(st.path) && !train.engine.route.touches(yard.bridge)) ? 1 : 0;
  shedLook = instant ? inShed : damp(shedLook, inShed, 1.5, dt);
  const pitch = lerp(orbit.pitch, Math.max(orbit.pitch, 0.85), shedLook);
  const off = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(orbit.dist);
  const want = target.clone().add(off);
  const ground = world.height(want.x, want.z) + 1.5;
  if (want.y < ground) want.y = ground;
  if (instant) outsideCam.position.copy(want);
  else outsideCam.position.lerp(want, 1 - Math.exp(-dt * 4));
  outsideCam.lookAt(target);
}

// Beside the driving wheels, on the side away from any platform.
function updateWheelCamera() {
  const loco = train.cars[0].group;
  const centre = train.front - 8 * train.mainDir;
  let side = -1; // right-hand side
  for (const st of world.stations) {
    const d = track.delta(st.s0, centre);
    if (d > -80 && d < st.length + 80) side = st.side * train.mainDir === 1 ? 1 : -1;
  }
  // On the mission's double track, stay on the left (the other line is on the right).
  if (!inLoop()) side = 1;
  const lat = lerp(4.4, 2.6, world.tunnelNear(centre + 7));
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
let pumpPointer = null;
const ray = new THREE.Raycaster();
function yardHit(e) {
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), outsideCam);
  const hits = ray.intersectObjects([yard.spoutHit, yard.pumpHit], false);
  if (!hits.length) return null;
  return hits[0].object === yard.spoutHit ? 'spout' : 'pump';
}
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
  } else if (game.view === 'water') {
    // Tap the spout to swing it; press the pump handle to pump.
    const hit = yardHit(e);
    if (hit === 'spout') swingSpout();
    else if (hit === 'pump' && game.water < 1) {
      waterState.pumping = true;
      pumpPointer = e.pointerId;
      el.setPointerCapture?.(e.pointerId);
    }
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
  if (e.pointerId === pumpPointer) {
    waterState.pumping = false;
    pumpPointer = null;
  }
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
  if (!game.started || game.view === 'cut') return;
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
  else if (e.code === 'KeyE') pressEmergency();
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
tap('act-points', togglePoints);
tap('act-unhook', unhook);
tap('act-hook', hookUp);
tap('act-water', () => {
  if (!acts.water) return;
  audio.click();
  if (Math.abs(acts.water.off) < 0.01) openWater();
  else game.aligning = true;
});
tap('act-turn', () => {
  if (!acts.turn) return;
  audio.click();
  openTurntable();
});
tap('wp-swing', swingSpout);
tap('wp-done', () => {
  audio.click();
  closeSpecial();
});
tap('tt-done', () => {
  audio.click();
  closeSpecial();
});
// Buttons that work for as long as they're held down.
function holdButton(id, down, upFn) {
  const b = $(id);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.resume();
    try {
      b.setPointerCapture(e.pointerId);
    } catch {
      /* not a real pointer */
    }
    b.classList.add('held');
    down();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    b.addEventListener(ev, () => {
      b.classList.remove('held');
      upFn();
    });
  }
}
holdButton(
  'wp-pump',
  () => {
    if (game.water >= 1) {
      say('The tank is full already! 💧', 2);
      return;
    }
    waterState.pumping = true;
  },
  () => (waterState.pumping = false),
);
holdButton('tt-left', () => spinStart(-1), spinEnd);
holdButton('tt-right', () => spinStart(1), spinEnd);
tap('oc-up', () => {
  cab.stepLever(1);
  showPower();
});
tap('oc-down', () => {
  cab.stepLever(-1);
  showPower();
});
tap('oc-dir', () => handleAction('reverser'));

// The power slider: the same eight positions as the levers in the cab, evenly spaced,
// from full brake at the bottom to full power at the top. Drag it, or tap where you want it.
const powerBar = $('oc-power');
for (let i = 0; i < NOTCHES.length; i++) {
  const t = document.createElement('span');
  t.className = NOTCHES[i] === 0 ? 'tick zero' : 'tick';
  t.style.setProperty('--p', i / (NOTCHES.length - 1));
  powerBar.appendChild(t);
}
let powerDrag = null;
function powerAt(y) {
  const r = powerBar.getBoundingClientRect();
  const pad = 3 + 5 + 24; // border, gap and half the knob
  const p = clamp((r.bottom - pad - y) / (r.height - 2 * pad), 0, 1);
  return NOTCHES[Math.round(p * (NOTCHES.length - 1))];
}
function setPower(v) {
  cab.setPower(v);
  showPower();
}
powerBar.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.resume();
  try {
    powerBar.setPointerCapture(e.pointerId);
  } catch {
    /* not a real pointer */
  }
  powerDrag = e.pointerId;
  setPower(powerAt(e.clientY));
});
powerBar.addEventListener('pointermove', (e) => {
  if (e.pointerId === powerDrag) setPower(powerAt(e.clientY));
});
for (const ev of ['pointerup', 'pointercancel']) {
  powerBar.addEventListener(ev, (e) => {
    if (e.pointerId === powerDrag) powerDrag = null;
  });
}
tap('oc-doors', () => handleAction('doors', true));
tap('btn-emergency', () => pressEmergency());
tap('md-again', () => {
  audio.click();
  resetJourney();
  setView(game.view === 'cut' ? 'cab' : game.view);
  speak('Off we go to London!');
});
tap('md-menu', () => {
  audio.click();
  openMenu();
});
tap('oc-announce', () => handleAction('announce', true));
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
    waterState.pumping = false;
    ttState.spin = 0;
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
// Where to start: at the station, in the engine shed, or on the London mission.
let building = false;
for (const b of document.querySelectorAll('.start-pick')) {
  b.classList.toggle('selected', b.dataset.at === startAt);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (game.started || b.dataset.at === startAt || building) return;
    const go = () => {
      startAt = b.dataset.at;
      save.start = startAt;
      writeSave();
      for (const x of document.querySelectorAll('.start-pick')) x.classList.toggle('selected', x.dataset.at === startAt);
      useWorld(startAt === 'mission' ? 'mission' : 'loop');
      resetJourney();
      updateOutsideCamera(0, true);
    };
    if (b.dataset.at === 'mission' && !missionWorld) {
      // Building the line to London takes a moment: show that something's happening.
      building = true;
      $('go').disabled = true;
      $('go').textContent = '🚧 Building the line…';
      requestAnimationFrame(() =>
        setTimeout(() => {
          go();
          building = false;
          $('go').disabled = false;
        }, 0),
      );
    } else go();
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
  const hello = inLoop() ? `Welcome aboard${who}!` : `Welcome aboard${who}! This train is going to London King's Cross.`;
  speak(first ? hello : 'Off we go!');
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
  resumeView = SPECIAL.includes(game.view) ? game.backView : game.view;
  leaveSpecial();
  game.coupling = false;
  game.aligning = false;
  audio.setYard(0, 0);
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
  // After finishing the mission, the menu starts it afresh.
  if (mission && !inLoop() && mission.done) resetJourney();
  document.body.classList.remove('mission-done');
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
    t.train.scriptV = null;
    t.cab.resetControls();
  }
  for (const st of world.stations) st.reset();
  // Points back to the main line and the turntable lined up with the shed road.
  for (const j of yard.net.junctions) j.state = 'main';
  yard.resetTurntable();
  for (const t of [electric, steam]) placeTrain(t.train);
  Object.assign(game, {
    onboard: 0,
    forward: true,
    fireDoor: false,
    pressure: 0.85,
    needCoal: false,
    coalDone: false,
    safety: 0,
    power: 0,
    greeted: false,
    water: 0.2,
    waterFilled: false,
    coupling: false,
    aligning: false,
    fetch: startAt === 'shed',
    hooked: false,
  });
  game.honked.clear();
  if (!inLoop()) {
    mission.reset();
    missionWorld.northbound.reset();
    if (game.view === 'cut') setView('cab');
  }
  document.body.classList.remove('mission-done');
  resumeView = 'cab';
  $('go').textContent = "▶\u00a0 Let's go!";
}

// ---------- The London mission ----------
function buildMission() {
  if (missionWorld) return;
  missionRoot = new THREE.Group();
  missionRoot.visible = false;
  scene.add(missionRoot);
  missionWorld = new MissionWorld(missionRoot);
  mission = new MissionPlay(missionWorld, {
    game,
    audio,
    train: () => train,
    cab: () => cab,
    view: () => game.view,
    setView: (v) => setView(v),
    say,
    speak,
    award,
    caption: setCaption,
    showEmergency: (on) => document.body.classList.toggle('emergency', on),
    complete: missionComplete,
  });
  mission.forced = params.get('scenario');
  mission.reset();
  // Where Peterborough is on the progress bar.
  const [a, pb, kx] = missionWorld.stations.map((st) => st.stopS);
  $('mb-pip').style.left = `${((pb - a) / (kx - a)) * 100}%`;
}

// Switch between the little loop and the London mission.
function useWorld(which) {
  if (which === 'mission') buildMission();
  world = which === 'mission' ? missionWorld : loopWorld;
  track = world.track;
  loopRoot.visible = inLoop();
  if (missionRoot) missionRoot.visible = !inLoop();
  for (const t of [electric, steam]) t.train.setNetwork(inLoop() ? yard.net : world.net, track);
  document.body.classList.toggle('mission', !inLoop());
  if (inLoop()) {
    document.body.classList.remove('emergency', 'mission-done');
    audio.setPassing(0);
    audio.setTractor(0);
  }
}

function pressEmergency() {
  if (!mission || inLoop() || mission.state !== 'prompt') return;
  mission.press();
}

function setCaption(text) {
  const c = $('cut-caption');
  c.textContent = text || '';
  c.classList.toggle('show', !!text);
}

const fmtTime = (secs) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;

// Arrived at King's Cross!
function missionComplete(secs) {
  if (!game.doorsOpen) toggleDoors();
  game.stars += 3;
  save.stars = game.stars;
  const best = save.missionBest;
  const isBest = !best || secs < best;
  if (isBest) save.missionBest = secs;
  writeSave();
  updateStars();
  audio.fanfare();
  const el = $('celebrate');
  el.querySelector('.txt').textContent = 'London! 🏁';
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  setTimeout(() => (el.querySelector('.txt').textContent = 'Well done!'), 2600);
  speak("Welcome to London King's Cross! Mission complete. Well done, driver!", 3200);
  $('md-time').textContent = fmtTime(secs);
  $('md-best').textContent = isBest ? '🏆 Best time!' : `Best: ${fmtTime(best)}`;
  setTimeout(() => {
    if (mission.done && !inLoop() && game.started) document.body.classList.add('mission-done');
  }, 2600);
}

let barTimer = 0;
function drawMissionBar(dt) {
  barTimer -= dt;
  if (barTimer > 0) return;
  barTimer = 0.25;
  const p = mission.progress() * 100;
  $('mb-loco').style.left = `${p}%`;
  $('mb-fill').style.width = `${p}%`;
  $('mb-time').textContent = fmtTime(mission.time);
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
  let power = steamy ? updateSteam(dt, d.power) : d.power;
  let brake = d.brake;
  // Hold the train still at the water tower and on the turntable, and while creeping.
  const held = SPECIAL.includes(game.view) || game.coupling || game.aligning;
  if (held) {
    power = 0;
    brake = 1;
  }
  game.power = power;
  game.messageTimer -= dt;

  prevV = train.v;
  if (steamy) train.gearTarget = game.forward ? 1 : -1;
  creep(dt);
  if (!inLoop()) mission.update(dt);
  // The mission's first cut scene stops the clock for the train while it shows what's ahead.
  if (inLoop() || !mission.freeze) train.update(dt, power, brake, game.forward ? 1 : -1, !game.doorsOpen && !game.doorsBusy);
  const accel = (train.v - prevV) / Math.max(dt, 1e-4);
  if (game.doorsOpen && !game.doorsBusy && train.speed > 0.5) closeDoors();
  if (train.bump > 0) {
    // Ran into the buffers or the coaches.
    if (train.bump > 0.4) audio.bump(train.bump / 5);
    if (train.bump > 2.5) say('Bump! Gently does it 😮', 2);
    train.bump = 0;
  }
  if (inLoop()) {
    yard.update(dt, lerp(1, 0.3, env.night));
    updateWater(dt);
    updateTurntable(dt);
    springPoints();
    updateActs();
  } else {
    Object.assign(acts, { points: null, unhook: false, hook: false, water: null, turn: false });
    drawMissionBar(dt);
  }

  const ahead = train.front - 2 * train.mainDir;
  const tunnel = game.view === 'cab' ? world.tunnelFactor(ahead) : 0;
  const inTunnel = world.tunnelFactor(ahead);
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
    curvature: train.curvature(),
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
  drawActs(g);
  drawOutsideControls(g);
  dmiTimer -= dt;
  if (dmiTimer <= 0) {
    dmiTimer = 0.15;
    drawDMI(next, here, g);
  }
  return tunnel;
}

function updateTrainFx(dt) {
  if (!isSteam()) return;
  const dark = world.tunnelFactor(train.front - 10 * train.mainDir);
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
  if (!game.started && inLoop()) yard.update(dt, lerp(1, 0.3, env.night));
  updateLookButton();

  const inCab = game.started && game.view === 'cab';
  const cam = inCab ? cab.camera : outsideCam;
  if (inLoop()) yard.showRoofs(inCab ? null : yard.stalls.find((st) => train.engine.route.touches(st.path)));
  if (game.view === 'cut' && game.started && mission) mission.cutCamera(outsideCam);
  else if (game.view === 'wheels' && game.started) updateWheelCamera();
  else if (SPECIAL.includes(game.view) && game.started) updateYardCamera(dt);
  else if (!inCab) updateOutsideCamera(dt);
  cam.updateMatrixWorld();
  cam.getWorldPosition(game.cameraPos);
  const focus = inCab || !train.coupled ? train.cars[0].group.position : train.cars[train.viewCar].group.position;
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
if (startAt === 'mission') useWorld('mission');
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
  get world() {
    return world;
  },
  get track() {
    return track;
  },
  get mission() {
    return mission;
  },
  loopWorld,
  useWorld,
  yard,
  acts,
  env,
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
