/* ============================================================
   piano.js — 가산합성 피아노 + 자동 아르페지오/코드 루프
   외부 샘플 없이 하모닉 + 타격 노이즈 + 필터 엔벨로프로 합성
   ============================================================ */
(function (global) {
  'use strict';
  var Core = global.FreqCore;

  var volume = 0.8;
  var bus = null;
  var voices = [];
  var MAX_VOICES = 16;
  var noteListener = null;

  var arp = {
    on: false, timer: null, nextTime: 0, index: 0, chordIndex: 0,
    tempo: 76, rate: 8, prog: 'amFcg', pattern: 'up', volume: 0.65, baseMidi: 48
  };

  var PARTIALS = [
    { ratio: 1, gain: 1.0, detune: 0 },
    { ratio: 2.003, gain: 0.34, detune: 2.2 },
    { ratio: 3.008, gain: 0.15, detune: -3.1 },
    { ratio: 4.017, gain: 0.085, detune: 3.6 },
    { ratio: 5.03, gain: 0.05, detune: -4.8 },
    { ratio: 6.048, gain: 0.028, detune: 5.4 },
    { ratio: 7.07, gain: 0.016, detune: -6.2 }
  ];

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
      var ctx = global.FreqAudio.context;
      try { bus.gain.setTargetAtTime(volume, ctx.currentTime, 0.04); }
      catch (e) { bus.gain.value = volume; }
    }
  }

  function killVoice(v, fast) {
    if (!v || v.dead) return;
    finalize(v, fast ? 0.04 : 0.25);
  }

  function finalize(v, fade) {
    if (!v || v.dead) return;
    v.dead = true;
    var ctx = global.FreqAudio.context;
    if (!ctx) return;
    var t = ctx.currentTime;
    var f = fade || 0.12;
    try {
      v.out.gain.cancelScheduledValues(t);
      v.out.gain.setTargetAtTime(0.0001, t, f / 3);
    } catch (e) { /* 무시 */ }
    for (var i = 0; i < v.oscs.length; i++) {
      try { v.oscs[i].stop(t + f + 0.03); } catch (e) { /* 이미 정지 */ }
    }
    try { if (v.rev) v.rev.gain.setTargetAtTime(0.0001, t, f / 3); } catch (e) { /* 무시 */ }
    try { if (v.dly) v.dly.gain.setTargetAtTime(0.0001, t, f / 3); } catch (e) { /* 무시 */ }
    if (v.cleanup) global.clearTimeout(v.cleanup);
    v.cleanup = global.setTimeout(function () {
      var idx = voices.indexOf(v);
      if (idx !== -1) voices.splice(idx, 1);
      try { v.out.disconnect(); } catch (e) { /* 무시 */ }
      try { v.filter.disconnect(); } catch (e) { /* 무시 */ }
      try { if (v.rev) v.rev.disconnect(); } catch (e) { /* 무시 */ }
      try { if (v.dly) v.dly.disconnect(); } catch (e) { /* 무시 */ }
    }, (f + 0.25) * 1000);
  }

  /* 실제 피아노 한 음. when(초)에 예약 재생, velocity 0~1, level 배수 */
  function play(midi, when, velocity, level) {
    var ctx = ensureBus() && global.FreqAudio.context;
    if (!ctx) return null;
    var vel = Core.clamp(velocity == null ? 0.75 : velocity, 0.02, 1);
    var lvl = level == null ? 1 : level;
    var freq = Core.midiToFreq(midi);
    var t0 = Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
    var dur = Core.clamp(4.2 - (midi - 24) * 0.045, 0.85, 4.2);

    if (voices.length >= MAX_VOICES) {
      killVoice(voices[0], true);
    }

    var out = ctx.createGain();
    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    var peak = Math.max(0.0003, vel * 0.34 * lvl);

    // 밝은 어택 → 따뜻한 감쇠
    var openFreq = Math.min(11000, 1800 + freq * 5.5 + vel * 1500);
    var closeFreq = Math.max(560, freq * 2.1);
    try {
      filter.frequency.setValueAtTime(openFreq, t0);
      filter.frequency.exponentialRampToValueAtTime(closeFreq, t0 + Math.min(dur * 0.8, 1.6));
    } catch (e) { filter.frequency.value = closeFreq; }

    out.gain.setValueAtTime(0.0001, t0);
    out.gain.exponentialRampToValueAtTime(peak, t0 + 0.006);
    out.gain.exponentialRampToValueAtTime(Math.max(0.00025, peak * 0.28), t0 + dur * 0.32);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    filter.connect(out);
    out.connect(bus);

    var rev = global.FreqAudio.sendTo(filter, 'reverb', 0.16 * lvl);
    var dly = global.FreqAudio.sendTo(filter, 'delay', 0.05 * lvl);

    var voice = { oscs: [], out: out, filter: filter, rev: rev, dly: dly, midi: midi, dead: false, start: t0 };

    for (var i = 0; i < PARTIALS.length; i++) {
      var p = PARTIALS[i];
      var g = ctx.createGain();
      // 배음이 높을수록 더 빨리 사라진다
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * p.gain * 1.4), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * (1 - i * 0.07));
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * p.ratio;
      if (osc.detune) osc.detune.value = p.detune;
      osc.connect(g);
      g.connect(filter);
      try { osc.start(t0); } catch (e) { /* 무시 */ }
      try { osc.stop(t0 + dur + 0.05); } catch (e) { /* 무시 */ }
      voice.oscs.push(osc);
    }

    // 해머 노이즈 (짧은 타격감)
    try {
      var noiseBuf = global.FreqAudio.noise(0.08);
      if (noiseBuf) {
        var src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        var bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2600;
        bp.Q.value = 0.9;
        var ng = ctx.createGain();
        ng.gain.setValueAtTime(Math.max(0.0002, 0.035 * vel * lvl), t0);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.055);
        src.connect(bp); bp.connect(ng); ng.connect(filter);
        src.start(t0);
        src.stop(t0 + 0.08);
      }
    } catch (e) { /* 무시 */ }

    voices.push(voice);
    voice.cleanup = global.setTimeout(function () {
      var idx = voices.indexOf(voice);
      if (idx !== -1) voices.splice(idx, 1);
      try { voice.out.disconnect(); } catch (e) { /* 무시 */ }
      try { voice.filter.disconnect(); } catch (e) { /* 무시 */ }
      try { if (voice.rev) voice.rev.disconnect(); } catch (e) { /* 무시 */ }
      try { if (voice.dly) voice.dly.disconnect(); } catch (e) { /* 무시 */ }
    }, (dur + 0.4) * 1000);

    if (noteListener) {
      try { noteListener({ midi: midi, name: Core.noteName(midi), source: 'piano' }); } catch (e) { /* 무시 */ }
    }
    return voice;
  }

  /* ---------- 아르페지오 ---------- */
  function setArpConfig(cfg) {
    if (!cfg) return;
    if (typeof cfg.tempo === 'number') arp.tempo = Core.clamp(cfg.tempo, 40, 200);
    if ([3, 4, 8, 16].indexOf(cfg.rate) !== -1) arp.rate = cfg.rate;
    if (Core.PROGRESSIONS[cfg.prog]) arp.prog = cfg.prog;
    if (['up', 'down', 'updown', 'random'].indexOf(cfg.pattern) !== -1) arp.pattern = cfg.pattern;
    if (typeof cfg.volume === 'number') arp.volume = Core.clamp(cfg.volume, 0, 1);
  }

  function stepDuration() {
    return 60 / arp.tempo / arp.rate;
  }

  function chordForStep() {
    var len = Core.progressionLength(arp.prog);
    var idx = Math.floor(arp.index / 8) % len;
    return Core.chordFor(arp.prog, idx, arp.baseMidi);
  }

  function noteForIndex(chord, i) {
    var pool = chord.notes.concat([chord.notes[0] + 12, chord.notes[1] + 12, chord.notes[2] + 12, chord.notes[3] + 12]);
    var n = pool.length;
    var idx;
    if (arp.pattern === 'down') idx = (n - 1 - (i % n));
    else if (arp.pattern === 'updown') {
      var cycle = n * 2 - 2;
      var k = i % cycle;
      idx = k < n ? k : cycle - k;
    } else if (arp.pattern === 'random') idx = Math.floor(Math.random() * n);
    else idx = i % n;
    return pool[Math.max(0, Math.min(n - 1, idx))];
  }

  function scheduleArpNote(time, stepIndex) {
    var chord = chordForStep();
    var midi = noteForIndex(chord, stepIndex);
    var vel = 0.5 + Math.random() * 0.22;
    play(midi, time, vel, arp.volume * 0.95);
    if (stepIndex % 8 === 0) {
      // 마디 첫 박에 낮은 근음
      play(chord.root - 12, time, 0.36, arp.volume * 0.9);
    }
  }

  function arpTick() {
    var ctx = global.FreqAudio.context;
    if (!ctx || !arp.on) return;
    var horizon = ctx.currentTime + 0.16;
    var guard = 0;
    while (arp.nextTime < horizon && guard < 24) {
      if (arp.nextTime < ctx.currentTime - 0.05) arp.nextTime = ctx.currentTime + 0.02;
      scheduleArpNote(arp.nextTime, arp.index);
      arp.index++;
      arp.nextTime += stepDuration();
      guard++;
    }
  }

  function startArp() {
    if (!ensureBus()) return false;
    if (arp.on) return true;
    arp.on = true;
    arp.nextTime = global.FreqAudio.now() + 0.06;
    arp.index = 0;
    arpTick();
    arp.timer = global.setInterval(arpTick, 25);
    return true;
  }

  function stopArp() {
    arp.on = false;
    if (arp.timer) {
      global.clearInterval(arp.timer);
      arp.timer = null;
    }
  }

  function isArpOn() { return arp.on; }

  function stopAll() {
    stopArp();
    for (var i = 0; i < voices.length; i++) finalize(voices[i], 0.12);
    voices = [];
  }

  function setNoteListener(fn) { noteListener = fn; }

  global.FreqPiano = {
    setVolume: setVolume,
    getVolume: function () { return volume; },
    play: play,
    setArpConfig: setArpConfig,
    startArp: startArp,
    stopArp: stopArp,
    isArpOn: isArpOn,
    stopAll: stopAll,
    setNoteListener: setNoteListener,
    getArpState: function () {
      return { on: arp.on, rate: arp.rate, prog: arp.prog, pattern: arp.pattern, volume: arp.volume, tempo: arp.tempo };
    }
  };
})(typeof window !== 'undefined' ? window : this);
