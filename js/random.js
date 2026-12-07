/* ============================================================
   random.js — 랜덤 악기 엔진 (벨/패드/딥베이스/신스 플럭 + 피아노)
   음계 랜덤 ↔ 완전 랜덤, 밀도/볼륨 조절
   ============================================================ */
(function (global) {
  'use strict';
  var Core = global.FreqCore;

  var cfg = {
    on: false, mode: 'scale', scale: 'pentatonic', density: 45, vol: 0.6,
    instruments: { piano: true, bell: true, pad: true, bass: false, pluck: false }
  };
  var timer = null;
  var nextTime = 0;
  var padBusEnd = 0;
  var noteListener = null;
  var lastNote = null;

  var WEIGHTS = { piano: 1.0, bell: 0.85, pad: 0.42, bass: 0.55, pluck: 0.7 };
  var RANGES = {
    piano: [55, 88], bell: [64, 93], pad: [48, 72], bass: [36, 52], pluck: [60, 91]
  };

  function ensure() { return global.FreqAudio.ensure(); }

  /* ---------- 악기별 합성 ---------- */
  function bellVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
    var dur = 2.2 + Math.random() * 1.4;
    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(Math.max(0.0004, 0.22 * vel * send), t + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    var rev = global.FreqAudio.sendTo(out, 'reverb', 0.34 * send);
    var dly = global.FreqAudio.sendTo(out, 'delay', 0.16 * send);

    var ratios = [{ r: 1, g: 1, d: 0 }, { r: 2.76, g: 0.42, d: 4 }, { r: 5.4, g: 0.16, d: -6 }, { r: 8.93, g: 0.07, d: 7 }];
    for (var i = 0; i < ratios.length; i++) {
      var o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * ratios[i].r;
      if (o.detune) o.detune.value = ratios[i].d;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.22 * vel * send * ratios[i].g), t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur * (1 - i * 0.12));
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + dur + 0.05);
    }
    if (rev) global.setTimeout(function () { try { rev.disconnect(); } catch (e) { } }, (dur + 1) * 1000);
    if (dly) global.setTimeout(function () { try { dly.disconnect(); } catch (e) { } }, (dur + 1) * 1000);
  }

  function pluckVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
    var o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    try {
      f.frequency.setValueAtTime(Math.min(9000, freq * 9), t);
      f.frequency.exponentialRampToValueAtTime(Math.max(280, freq * 1.6), t + 0.28);
    } catch (e) { f.frequency.value = 1600; }
    var g = ctx.createGain();
    var dur = 0.55;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0004, 0.2 * vel * send), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(global.FreqAudio.bus);
    var plDelay = global.FreqAudio.sendTo(g, 'delay', 0.26 * send);
    var plRev = global.FreqAudio.sendTo(g, 'reverb', 0.14 * send);
    o.start(t); o.stop(t + dur + 0.05);
    global.setTimeout(function () {
      try { if (plDelay) plDelay.disconnect(); } catch (e) { }
      try { if (plRev) plRev.disconnect(); } catch (e) { }
    }, (dur + 1.2) * 1000);
  }

  function bassVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
    var o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    var o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * 2;
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    var g = ctx.createGain();
    var g2 = ctx.createGain();
    g2.gain.value = 0.18;
    var dur = 1.5;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0004, 0.3 * vel * send), t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(global.FreqAudio.bus);
    o.start(t); o.stop(t + dur + 0.05);
    o2.start(t); o2.stop(t + dur + 0.05);
  }

  function padVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
    var dur = 5.5 + Math.random() * 2;
    var out = ctx.createGain();
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.5;
    f.frequency.value = 780;
    var peak = Math.max(0.0004, 0.085 * vel * send);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(peak, t + 1.6);
    out.gain.setValueAtTime(peak, t + dur * 0.6);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    var padRev = global.FreqAudio.sendTo(out, 'reverb', 0.45 * send);
    var detunes = [-7, 0, 6.5];
    for (var i = 0; i < detunes.length; i++) {
      var o = ctx.createOscillator();
      o.type = i === 1 ? 'triangle' : 'sawtooth';
      o.frequency.value = freq;
      if (o.detune) o.detune.value = detunes[i];
      var g = ctx.createGain();
      g.gain.value = i === 1 ? 0.5 : 0.28;
      o.connect(g); g.connect(f);
      o.start(t); o.stop(t + dur + 0.05);
    }
    f.connect(out);
    padBusEnd = Math.max(padBusEnd, t + dur - 1.2);
    global.setTimeout(function () {
      try { if (padRev) padRev.disconnect(); } catch (e) { }
    }, (dur + 1.5) * 1000);
  }

  var PLAYERS = { piano: null, bell: bellVoice, pad: padVoice, bass: bassVoice, pluck: pluckVoice };

  function pickNote(inst, rnd) {
    var range = RANGES[inst] || [55, 88];
    if (cfg.mode === 'random') {
      var midi = Core.pickChromaticNote(range[0], range[1], rnd);
      return midi;
    }
    // 음계 랜덤: C 장조 계열 루트 + 선택 음계
    return Core.pickScaleNote(60, cfg.scale, range[0], range[1], rnd);
  }

  function playRandom(time) {
    var list = [];
    for (var k in cfg.instruments) {
      if (cfg.instruments[k] && WEIGHTS[k]) list.push({ key: k, weight: WEIGHTS[k] });
    }
    if (!list.length) return;
    var inst = Core.pickWeighted(list, Math.random);
    if (inst === 'pad' && global.FreqAudio.now() < padBusEnd) {
      // 패드가 아직 울리고 있으면 다른 악기로
      var alt = list.filter(function (x) { return x.key !== 'pad'; });
      if (!alt.length) return;
      inst = Core.pickWeighted(alt, Math.random);
    }
    var midi = pickNote(inst, Math.random);
    var freq = Core.midiToFreq(midi);
    var vel = 0.55 + Math.random() * 0.45;
    var send = Core.clamp(cfg.vol, 0, 1);

    if (inst === 'piano') {
      if (global.FreqPiano) global.FreqPiano.play(midi, time, vel, 0.9 * send + 0.05);
    } else if (PLAYERS[inst]) {
      PLAYERS[inst](freq, time, vel, send);
    }

    lastNote = { midi: midi, name: Core.noteName(midi), instrument: inst, at: time };
    if (noteListener) {
      try { noteListener(lastNote); } catch (e) { /* 무시 */ }
    }
  }

  function intervalSeconds() {
    var rate = Core.densityToRate(cfg.density);
    var base = 1 / rate;
    var jitter = 0.55 + Math.random() * 1.1;
    return Core.clamp(base * jitter, 0.12, 9);
  }

  function tick() {
    var ctx = global.FreqAudio.context;
    if (!ctx || !cfg.on) return;
    var horizon = ctx.currentTime + 0.18;
    var guard = 0;
    while (nextTime < horizon && guard < 12) {
      if (nextTime < ctx.currentTime - 0.1) nextTime = ctx.currentTime + 0.03;
      playRandom(nextTime);
      nextTime += intervalSeconds();
      guard++;
    }
  }

  function start() {
    if (!ensure()) return false;
    if (cfg.on) return true;
    cfg.on = true;
    nextTime = global.FreqAudio.now() + 0.25;
    tick();
    timer = global.setInterval(tick, 40);
    return true;
  }

  function stop() {
    cfg.on = false;
    if (timer) {
      global.clearInterval(timer);
      timer = null;
    }
  }

  function setConfig(next) {
    if (!next) return;
    if (typeof next.mode === 'string') cfg.mode = next.mode === 'random' ? 'random' : 'scale';
    if (Core.SCALES[next.scale]) cfg.scale = next.scale;
    if (typeof next.density === 'number') cfg.density = Core.clamp(next.density, 0, 100);
    if (typeof next.vol === 'number') cfg.vol = Core.clamp(next.vol, 0, 1);
    if (next.instruments) {
      for (var k in next.instruments) {
        if (cfg.instruments.hasOwnProperty(k)) cfg.instruments[k] = !!next.instruments[k];
      }
    }
  }

  function getState() {
    return {
      on: cfg.on, mode: cfg.mode, scale: cfg.scale, density: cfg.density, vol: cfg.vol,
      instruments: Core.instrumentDefaults(cfg.instruments),
      lastNote: lastNote
    };
  }

  function setNoteListener(fn) { noteListener = fn; }
  function getLastNote() { return lastNote; }

  global.FreqRandom = {
    start: start,
    stop: stop,
    setConfig: setConfig,
    getState: getState,
    setNoteListener: setNoteListener,
    getLastNote: getLastNote,
    isOn: function () { return cfg.on; },
    _playRandom: playRandom,
    _intervalSeconds: intervalSeconds
  };
})(typeof window !== 'undefined' ? window : this);
