/* ============================================================
   drums.js — 합성 드럼(킥/스네어/하이햇/림) + 16스텝 시퀀서
   노이즈 버퍼와 피치 엔벨로프만 사용 · 오디오 파일 없음
   ============================================================ */
(function (global) {
  'use strict';
  var Core = global.FreqCore;

  var volume = 0.6;
  var bus = null;
  var stepListener = null;

  var seq = {
    on: false, timer: null, nextTime: 0, step: 0,
    bpm: 76, swing: 0.14, pattern: 'lofi',
    steps: Core.cloneSteps('lofi')
  };

  function ensureBus() {
    var ctx = global.FreqAudio.ensure();
    if (!ctx) return null;
    if (!bus) {
      bus = ctx.createGain();
      bus.gain.value = volume;
      bus.connect(global.FreqAudio.bus);
    }
    return bus;
  }

  function setVolume(v) {
    volume = Core.clamp(v, 0, 1);
    if (bus) {
      try { bus.gain.setTargetAtTime(volume, global.FreqAudio.context.currentTime, 0.03); }
      catch (e) { bus.gain.value = volume; }
    }
  }

  /* ---------- 악기 ---------- */
  function kick(when, vel) {
    var ctx = ensureBus() && global.FreqAudio.context;
    if (!ctx) return;
    var t = when || ctx.currentTime;
    var v = Core.clamp(vel == null ? 1 : vel, 0.02, 1);

    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    try {
      osc.frequency.setValueAtTime(165, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.075);
      osc.frequency.exponentialRampToValueAtTime(41, t + 0.3);
    } catch (e) { osc.frequency.value = 60; }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.9 * v, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    osc.connect(gain);
    gain.connect(bus);
    osc.start(t);
    osc.stop(t + 0.45);

    // 비트 클릭
    try {
      var nb = global.FreqAudio.noise(0.05);
      var n = ctx.createBufferSource();
      n.buffer = nb;
      var hp = ctx.createBiquadFilter();
      hp.type = 'lowpass';
      hp.frequency.value = 320;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.25 * v, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      n.connect(hp); hp.connect(ng); ng.connect(bus);
      n.start(t); n.stop(t + 0.05);
    } catch (e) { /* 무시 */ }
  }

  function snare(when, vel) {
    var ctx = ensureBus() && global.FreqAudio.context;
    if (!ctx) return;
    var t = when || ctx.currentTime;
    var v = Core.clamp(vel == null ? 0.8 : vel, 0.02, 1);

    var nb = global.FreqAudio.noise(0.4);
    if (nb) {
      var src = ctx.createBufferSource();
      src.buffer = nb;
      var hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 900;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1900;
      bp.Q.value = 0.7;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.exponentialRampToValueAtTime(0.42 * v, t + 0.004);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      src.connect(hp); hp.connect(bp); bp.connect(ng); ng.connect(bus);
      var rev = global.FreqAudio.sendTo(ng, 'reverb', 0.12);
      try { if (rev) global.setTimeout(function () { try { rev.disconnect(); } catch (e) { } }, 800); } catch (e) { }
      src.start(t); src.stop(t + 0.4);
    }

    // 몸통
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, t);
    try { osc.frequency.exponentialRampToValueAtTime(150, t + 0.09); } catch (e) { }
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.32 * v, t + 0.005);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    osc.connect(og); og.connect(bus);
    osc.start(t); osc.stop(t + 0.15);
  }

  function hat(when, vel, open) {
    var ctx = ensureBus() && global.FreqAudio.context;
    if (!ctx) return;
    var t = when || ctx.currentTime;
    var v = Core.clamp(vel == null ? 0.4 : vel, 0.02, 1);
    var nb = global.FreqAudio.noise(0.5);
    if (!nb) return;
    var src = ctx.createBufferSource();
    src.buffer = nb;
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6800;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 9500;
    bp.Q.value = 0.6;
    var g = ctx.createGain();
    var dec = open ? 0.26 : 0.045;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3 * v, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    src.connect(hp); hp.connect(bp); bp.connect(g); g.connect(bus);
    src.start(t); src.stop(t + dec + 0.05);
  }

  function rim(when, vel) {
    var ctx = ensureBus() && global.FreqAudio.context;
    if (!ctx) return;
    var t = when || ctx.currentTime;
    var v = Core.clamp(vel == null ? 0.5 : vel, 0.02, 1);

    var osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(420, t);
    try { osc.frequency.exponentialRampToValueAtTime(240, t + 0.03); } catch (e) { }
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 2.4;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * v, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
    osc.connect(bp); bp.connect(g); g.connect(bus);
    var rev = global.FreqAudio.sendTo(g, 'reverb', 0.2);
    try { if (rev) global.setTimeout(function () { try { rev.disconnect(); } catch (e) { } }, 900); } catch (e) { }
    osc.start(t); osc.stop(t + 0.09);
  }

  var PLAYERS = { kick: kick, snare: snare, hat: hat, rim: rim };

  function trigger(name, vel, when) {
    var fn = PLAYERS[name];
    if (!fn) return;
    if (!ensureBus()) return;
    fn(when, vel);
  }

  /* ---------- 시퀀서 ---------- */
  function stepInterval() {
    return Core.sixteenthSeconds(seq.bpm);
  }

  function scheduleStep(index, time) {
    var keys = ['kick', 'snare', 'hat', 'rim'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var vel = seq.steps[k][index];
      if (vel > 0) PLAYERS[k](time, vel);
    }
    if (seq.steps.rim[index] > 0 && index % 8 === 7) hat(time, 0.18);
    if (stepListener) {
      try { stepListener(index, time); } catch (e) { /* 무시 */ }
    }
  }

  function tick() {
    var ctx = global.FreqAudio.context;
    if (!ctx || !seq.on) return;
    var horizon = ctx.currentTime + 0.14;
    var guard = 0;
    while (seq.nextTime < horizon && guard < 20) {
      if (seq.nextTime < ctx.currentTime - 0.05) seq.nextTime = ctx.currentTime + 0.03;
      var idx = seq.step % 16;
      var time = seq.nextTime + Core.swingOffset(idx, seq.bpm, seq.swing);
      scheduleStep(idx, time);
      seq.step = (seq.step + 1) % 16;
      seq.nextTime += stepInterval();
      guard++;
    }
  }

  function start() {
    if (!ensureBus()) return false;
    if (seq.on) return true;
    seq.on = true;
    seq.step = 0;
    seq.nextTime = global.FreqAudio.now() + 0.08;
    tick();
    seq.timer = global.setInterval(tick, 25);
    return true;
  }

  function stop() {
    seq.on = false;
    if (seq.timer) {
      global.clearInterval(seq.timer);
      seq.timer = null;
    }
  }

  function setBpm(bpm) {
    seq.bpm = Core.clamp(Math.round(bpm), 50, 160);
  }

  function setPattern(key) {
    var p = Core.DRUM_PATTERNS[key];
    if (!p) return;
    seq.pattern = key;
    seq.steps = Core.cloneSteps(key);
    seq.bpm = p.bpm;
    seq.swing = typeof p.swing === 'number' ? p.swing : 0;
  }

  function setSteps(steps) {
    if (!steps) return;
    var keys = ['kick', 'snare', 'hat', 'rim'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (Array.isArray(steps[k]) && steps[k].length === 16) {
        seq.steps[k] = steps[k].map(function (v) { return Core.clamp(v, 0, 1); });
      }
    }
  }

  function toggleStep(name, index, on) {
    if (!seq.steps[name] || index < 0 || index > 15) return;
    var wasOn = seq.steps[name][index] > 0;
    var turnOn = typeof on === 'boolean' ? on : !wasOn;
    seq.steps[name][index] = turnOn ? 0.85 : 0;
    if (turnOn) trigger(name, 0.85);
    return turnOn;
  }

  function getState() {
    return {
      on: seq.on, bpm: seq.bpm, pattern: seq.pattern, swing: seq.swing,
      steps: {
        kick: seq.steps.kick.slice(), snare: seq.steps.snare.slice(),
        hat: seq.steps.hat.slice(), rim: seq.steps.rim.slice()
      }
    };
  }

  function setStepListener(fn) { stepListener = fn; }

  global.FreqDrums = {
    trigger: trigger,
    start: start,
    stop: stop,
    setVolume: setVolume,
    setBpm: setBpm,
    setPattern: setPattern,
    setSteps: setSteps,
    toggleStep: toggleStep,
    getState: getState,
    setStepListener: setStepListener,
    isOn: function () { return seq.on; }
  };
})(typeof window !== 'undefined' ? window : this);
