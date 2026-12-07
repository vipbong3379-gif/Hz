/* ============================================================
   osc.js — 좌/우 독립 주파수 (바이노럴) 오실레이터
   ============================================================ */
(function (global) {
  'use strict';
  var Core = global.FreqCore;

  var state = {
    on: false, l: 200, r: 210, sync: false, wave: 'sine', volL: 0.7, volR: 0.7
  };
  var nodes = null;
  var LEVEL = 0.42;

  function clampFreq(v) { return Core.clamp(v, Core.MIN_FREQ, Core.MAX_FREQ); }

  function build() {
    var ctx = global.FreqAudio.ensure();
    if (!ctx || nodes) return nodes;

    var oscL = ctx.createOscillator();
    var oscR = ctx.createOscillator();
    var gainL = ctx.createGain();
    var gainR = ctx.createGain();
    var panL = ctx.createStereoPanner();
    var panR = ctx.createStereoPanner();

    oscL.type = state.wave;
    oscR.type = state.wave;
    oscL.frequency.value = state.l;
    oscR.frequency.value = state.r;

    panL.pan.value = -1;   // 왼쪽 고정
    panR.pan.value = 1;    // 오른쪽 고정

    gainL.gain.value = 0.0001;
    gainR.gain.value = 0.0001;

    oscL.connect(gainL);
    gainL.connect(panL);
    panL.connect(global.FreqAudio.bus);

    oscR.connect(gainR);
    gainR.connect(panR);
    panR.connect(global.FreqAudio.bus);

    oscL.start();
    oscR.start();

    nodes = { oscL: oscL, oscR: oscR, gainL: gainL, gainR: gainR, panL: panL, panR: panR };
    // 부드러운 페이드 인
    var t = ctx.currentTime;
    gainL.gain.setTargetAtTime(state.volL * LEVEL, t, 0.08);
    gainR.gain.setTargetAtTime(state.volR * LEVEL, t, 0.08);
    return nodes;
  }

  function start() {
    if (!global.FreqAudio.ensure()) return false;
    build();
    state.on = true;
    return !!nodes;
  }

  function stop(immediate) {
    state.on = false;
    if (!nodes) return;
    var ctx = global.FreqAudio.context;
    var n = nodes;
    nodes = null;
    var t = ctx ? ctx.currentTime : 0;
    var dur = immediate ? 0.03 : 0.16;
    try {
      n.gainL.gain.cancelScheduledValues(t);
      n.gainR.gain.cancelScheduledValues(t);
      n.gainL.gain.setTargetAtTime(0.0001, t, dur / 3);
      n.gainR.gain.setTargetAtTime(0.0001, t, dur / 3);
      n.oscL.stop(t + dur);
      n.oscR.stop(t + dur);
    } catch (e) {
      try { n.oscL.stop(); n.oscR.stop(); } catch (e2) { /* 이미 정지 */ }
    }
  }

  function setFrequencies(l, r) {
    state.l = clampFreq(l);
    state.r = state.sync ? state.l : clampFreq(r);
    if (!nodes) return;
    var ctx = global.FreqAudio.context;
    var now = ctx.currentTime;
    try {
      nodes.oscL.frequency.setTargetAtTime(state.l, now, 0.02);
      nodes.oscR.frequency.setTargetAtTime(state.r, now, 0.02);
    } catch (e) {
      nodes.oscL.frequency.value = state.l;
      nodes.oscR.frequency.value = state.r;
    }
  }

  function setSync(on) {
    state.sync = !!on;
    if (state.sync) {
      setFrequencies(state.l, state.l);
    }
  }

  function setWave(wave) {
    if (['sine', 'triangle', 'square', 'sawtooth'].indexOf(wave) === -1) return;
    state.wave = wave;
    if (!nodes) return;
    try {
      nodes.oscL.type = wave;
      nodes.oscR.type = wave;
    } catch (e) { /* 무시 */ }
  }

  function setVolumes(lv, rv) {
    state.volL = Core.clamp(lv, 0, 1);
    state.volR = Core.clamp(rv, 0, 1);
    if (!nodes) return;
    var ctx = global.FreqAudio.context;
    var now = ctx.currentTime;
    try {
      nodes.gainL.gain.setTargetAtTime(state.volL * LEVEL, now, 0.03);
      nodes.gainR.gain.setTargetAtTime(state.volR * LEVEL, now, 0.03);
    } catch (e) { /* 무시 */ }
  }

  function applyState(s) {
    state.l = clampFreq(s.l);
    state.sync = !!s.sync;
    state.r = state.sync ? state.l : clampFreq(s.r);
    state.volL = Core.clamp(s.volL, 0, 1);
    state.volR = Core.clamp(s.volR, 0, 1);
    setWave(s.wave);
    if (nodes) {
      setFrequencies(state.l, state.r);
      setVolumes(state.volL, state.volR);
    }
  }

  function isOn() { return state.on && !!nodes; }

  function getState() {
    return {
      on: state.on, l: state.l, r: state.r, sync: state.sync,
      wave: state.wave, volL: state.volL, volR: state.volR,
      beat: Core.beatOf(state.l, state.r)
    };
  }

  global.FreqOsc = {
    start: start,
    stop: stop,
    setFrequencies: setFrequencies,
    setSync: setSync,
    setWave: setWave,
    setVolumes: setVolumes,
    applyState: applyState,
    isOn: isOn,
    getState: getState
  };
})(typeof window !== 'undefined' ? window : this);
