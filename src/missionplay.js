import { clamp } from './util.js';
import { SCENARIOS, makeScenarios } from './scenario.js';

// Runs the London mission: the trip from Grantham, the emergency stop just after
// Peterborough (with its little cut scenes), and arriving at King's Cross.
//
// ctx gives it what it needs from the rest of the game:
//   game, audio, train(), cab(), view(), setView(v), say(text, s), speak(text, ms), award(),
//   caption(text), showEmergency(on), complete(seconds)

const plain = (text) => text.replace(/[^\p{L}\p{N}\s.,!?'’-]/gu, '').trim();

export class MissionPlay {
  constructor(world, ctx) {
    this.world = world;
    this.ctx = ctx;
    this.scenes = makeScenarios(world);
    this.kx = world.stations[world.stations.length - 1];
    this.forced = null; // a scenario chosen for testing, e.g. ?scenario=sheep
    this.reset();
  }

  get train() {
    return this.ctx.train();
  }

  // Back to the start: a new random emergency is waiting up the line.
  reset() {
    const pick = this.forced && SCENARIOS.includes(this.forced) ? this.forced : SCENARIOS[Math.floor(Math.random() * SCENARIOS.length)];
    for (const sc of Object.values(this.scenes)) {
      sc.setup();
      sc.hide(this.ctx.audio);
    }
    this.scene = this.scenes[pick];
    this.state = 'run'; // run → preview → prompt → stopping → resolve → cleared → passed
    this.tau = 0;
    this.time = 0;
    this.done = false;
    this.still = 0;
    this.freeze = false;
    this.backView = 'cab';
    this.world.noSpawn = false;
    this.world.emergencyCrossing.stuck = false;
    this.ctx.showEmergency(false);
    this.ctx.caption(null);
    if (this.train) this.train.scriptV = null;
  }

  // The camera's view in a cut scene.
  get inCut() {
    return this.state === 'preview' || this.state === 'stopping' || this.state === 'resolve';
  }
  shot() {
    const sc = this.scene;
    if (this.state === 'preview') return sc.previewShot(this.tau);
    if (this.state === 'stopping') return sc.stopShot(this.tau);
    return sc.resolveShot(this.tau);
  }
  cutCamera(cam) {
    const s = this.shot();
    cam.position.copy(s.pos);
    cam.lookAt(s.look);
  }

  enterCut(caption) {
    const v = this.ctx.view();
    if (v !== 'cut') this.backView = v === 'water' || v === 'turntable' ? 'outside' : v;
    this.ctx.setView('cut');
    this.ctx.caption(caption);
  }
  leaveCut() {
    this.ctx.caption(null);
    this.ctx.setView(this.backView);
  }

  // 1. A glimpse of the trouble ahead, then back to the train.
  startPreview() {
    const sc = this.scene;
    this.state = 'preview';
    this.tau = 0;
    this.freeze = true;
    sc.setup();
    sc.show();
    this.enterCut(sc.captions.preview);
    this.ctx.audio.announceChime();
    this.ctx.speak(plain(sc.captions.preview), 400);
  }
  endPreview() {
    this.freeze = false;
    this.scene.hide(this.ctx.audio);
    this.leaveCut();
    this.state = 'prompt';
    this.ctx.showEmergency(true);
    this.ctx.speak('Emergency! Press the big red stop button!');
  }

  // 2. The emergency stop button: stop just in time.
  press() {
    if (this.state !== 'prompt') return;
    const tr = this.train;
    const sc = this.scene;
    this.ctx.showEmergency(false);
    this.ctx.audio.emergencyBrake();
    // Pick up the train a little way back and bring it smoothly to a stand short of the trouble.
    this.v0 = clamp(tr.speed, 10, 30);
    this.T = clamp(110 / this.v0, 3.4, 5.5);
    this.start = sc.stopS - (this.v0 * this.T) / 2;
    tr.reset(this.start);
    tr.scriptV = this.v0;
    this.ctx.cab().setPower(-1); // full brake, ready for afterwards
    this.state = 'stopping';
    this.tau = 0;
    sc.setup();
    sc.show();
    this.enterCut('Emergency stop! 🛑');
  }

  // 3. The trouble gets sorted out, and off we go again.
  clear() {
    const tr = this.train;
    tr.scriptV = null;
    tr.v = 0;
    this.ctx.cab().setPower(-1);
    this.state = 'cleared';
    this.leaveCut();
    this.ctx.award();
    this.ctx.say('The line is clear! Off you go ✅', 4);
    this.ctx.speak('The line is clear. Well done for stopping the train!', 600);
  }

  update(dt) {
    const tr = this.train;
    const sc = this.scene;
    const audio = this.ctx.audio;
    const game = this.ctx.game;
    if (!this.done) this.time += dt;
    switch (this.state) {
      case 'run':
        if (tr.front > sc.stopS - 640 && tr.front < sc.stopS - 120 && game.forward && tr.speed > 1) this.startPreview();
        else if (tr.front > sc.obstacleS - 50) this.state = 'passed'; // crept by without it starting
        break;
      case 'preview':
        this.tau += dt;
        sc.preview(this.tau, dt, audio);
        if (this.tau > 4.8) this.endPreview();
        break;
      case 'prompt':
        // Ignored it? Then nothing happens and the train carries on.
        if (tr.front > sc.obstacleS - 50) {
          this.state = 'passed';
          this.ctx.showEmergency(false);
        }
        break;
      case 'stopping': {
        this.tau += dt;
        sc.stopping(this.tau, dt, audio);
        const k = Math.min(1, this.tau / this.T);
        const want = this.start + this.v0 * this.T * (k - (k * k) / 2);
        tr.scriptV = k < 1 ? Math.max(0, (want - tr.front) / Math.max(dt, 1e-3)) : 0;
        if (this.tau > this.T + 0.9) {
          this.state = 'resolve';
          this.tau = 0;
          this.ctx.caption(sc.captions.resolve);
          this.ctx.speak(plain(sc.captions.resolve));
        }
        break;
      }
      case 'resolve':
        this.tau += dt;
        tr.scriptV = 0;
        if (sc.resolve(this.tau, dt, audio)) this.clear();
        break;
      case 'cleared':
        sc.after(dt, audio);
        if (tr.front > sc.obstacleS + 400) {
          sc.hide(audio);
          this.state = 'passed';
        }
        break;
    }
    // Keep the other line quiet from a little before the emergency until it's over.
    this.world.noSpawn = ['run', 'preview', 'prompt', 'stopping', 'resolve'].includes(this.state) && tr.front > sc.stopS - 2300;

    // Mission complete: stopped at the platform in London.
    if (!this.done && tr.speed < 0.05 && tr.coupled && this.kx.trainAtPlatform(tr)) {
      this.still += dt;
      if (this.still > 0.5) {
        this.done = true;
        this.ctx.complete(this.time);
      }
    } else this.still = 0;
  }

  // What the driver should do (or null to let the usual guidance decide).
  guidance(moving) {
    const game = this.ctx.game;
    if (this.state === 'prompt') return { msg: 'Emergency! Press the red STOP button! 🛑', hint: 'emergency' };
    if (this.done) return { msg: "You made it to London! 🏁", hint: null };
    if (!moving && !game.forward) return { msg: 'London is this way! Set the arrow forwards ⬆️', hint: 'reverser' };
    const tr = this.train;
    if (game.forward && moving && tr.front > this.kx.s0 - 10 && tr.front < this.kx.stopS - 3) return { msg: 'Gently does it… stop by the buffers 🛑', hint: null };
    return null;
  }

  // How far along the way we are, 0..1.
  progress() {
    const a = this.world.stations[0].stopS;
    return clamp((this.train.front - a) / (this.kx.stopS - a), 0, 1);
  }
}
