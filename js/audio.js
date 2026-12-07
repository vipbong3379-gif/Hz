/* ============================================================
   audio.js — AudioContext, 마스터 체인, 리버브/딜레이, 노이즈 소스
   마스터: bus → compressor(리미터) → masterGain → destination
   ============================================================ */
(function (global) {
  'use strict';

  var Ctx = global.AudioContext || global.webkitAudioContext;

  var ctx = null;
  var bus = null;
  var compressor = null;
  var masterGain = null;
  var splitter = null;
  var analyserL = null;
  var analyserR = null;
  var reverb = null;
  var reverbReturn = null;
  var delay = null;
  var delayFeedback = null;
  var delayDamp = null;
  var delayReturn = null;
  var noiseCache = {};
  var masterValue = 0.85;
  var started = false;

  function available() { return !!Ctx; }

  function buildImpulse(seconds, decay) {
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * seconds));
    var impulse = ctx.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var data = impulse.getChannelData(ch);
      for (var i = 0; i < len; i++) {
        var t = i / len;
        // 초기 반사를 조금 넣어 공간감을 만든다
        var early = (i < rate * 0.05 && i % Math.floor(rate * 0.011) === 0) ? 0.35 : 0;
        data[i] = ((Math.random() * 2 - 1) * 0.6 + early) * Math.pow(1 - t, decay);
      }
    }
    return impulse;
  }

  function init() {
    if (ctx || !available()) return ctx;
    try {
      ctx = new Ctx({ latencyHint: 'interactive' });
    } catch (e) {
      try { ctx = new Ctx(); } catch (e2) { return null; }
    }

    bus = ctx.createGain();
    bus.gain.value = 1;

    compressor = ctx.createDynamicsCompressor();
    try {
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;
    } catch (e) { /* 구형 브라우저 */ }

    masterGain = ctx.createGain();
    masterGain.gain.value = curve(masterValue);

    splitter = ctx.createChannelSplitter(2);
    analyserL = ctx.createAnalyser();
    analyserR = ctx.createAnalyser();
    analyserL.fftSize = 2048;
    analyserR.fftSize = 2048;
    if ('smoothingTimeConstant' in analyserL) {
      analyserL.smoothingTimeConstant = 0.75;
      analyserR.smoothingTimeConstant = 0.75;
    }

    bus.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);
    masterGain.connect(splitter);
    splitter.connect(analyserL, 0, 0);
    splitter.connect(analyserR, 1, 0);

    // 리버브 (생성한 임펄스, 외부 파일 없음)
    reverb = ctx.createConvolver();
    try { reverb.buffer = buildImpulse(2.8, 2.6); } catch (e) { reverb = null; }
    reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.9;
    if (reverb) {
      reverb.connect(reverbReturn);
      reverbReturn.connect(bus);
    }

    // 딜레이 (따뜻한 테이프 느낌)
    delay = ctx.createDelay(2.0);
    delay.delayTime.value = 0.34;
    delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.3;
    delayDamp = ctx.createBiquadFilter();
    delayDamp.type = 'lowpass';
    delayDamp.frequency.value = 2200;
    delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.55;
    delay.connect(delayDamp);
    delayDamp.connect(delayFeedback);
    delayFeedback.connect(delay);
    delayDamp.connect(delayReturn);
    delayReturn.connect(bus);

    return ctx;
  }

  function curve(v) {
    var x = v < 0 ? 0 : (v > 1 ? 1 : v);
    return Math.pow(x, 1.45) * 0.95;
  }

  function ensure() {
    if (!ctx) init();
    if (!ctx) return null;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { ctx.resume(); } catch (e) { /* 무시 */ }
    }
    return ctx;
  }

  function unlock() {
    var c = ensure();
    if (!c) return false;
    // iOS: 첫 제스처에서 무음 버퍼를 재생해야 오디오가 열린다
    try {
      var b = c.createBuffer(1, 1, c.sampleRate);
      var s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch (e) { /* 무시 */ }
    started = true;
    return true;
  }

  function now() { return ctx ? ctx.currentTime : 0; }

  function state() { return ctx ? ctx.state : 'none'; }

  function setMaster(v, smooth) {
    masterValue = v < 0 ? 0 : (v > 1 ? 1 : v);
    if (!ctx || !masterGain) return;
    var target = curve(masterValue);
    var t = ctx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(t);
      masterGain.gain.setTargetAtTime(target, t, smooth === false ? 0.005 : 0.06);
    } catch (e) {
      masterGain.gain.value = target;
    }
  }

  function getMaster() { return masterValue; }

  function fadeOut(seconds, done) {
    if (!ctx || !masterGain) { if (done) done(); return; }
    var t = ctx.currentTime;
    var d = Math.max(0.2, seconds || 2);
    try {
      masterGain.gain.cancelScheduledValues(t);
      masterGain.gain.setValueAtTime(masterGain.gain.value, t);
      masterGain.gain.linearRampToValueAtTime(0.0001, t + d);
    } catch (e) { /* 무시 */ }
    if (done) {
      global.setTimeout(function () {
        done();
        setMaster(masterValue, false);
      }, d * 1000 + 80);
    }
  }

  function fadeIn(seconds) {
    if (!ctx || !masterGain) return;
    var t = ctx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(t);
      masterGain.gain.setValueAtTime(0.0001, t);
      masterGain.gain.linearRampToValueAtTime(curve(masterValue), t + Math.max(0.1, seconds || 0.6));
    } catch (e) { /* 무시 */ }
  }

  function noise(seconds) {
    var c = ensure();
    if (!c) return null;
    var dur = seconds || 1;
    var key = dur.toFixed(2);
    if (noiseCache[key]) return noiseCache[key];
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseCache[key] = buf;
    return buf;
  }

  /* kind: 'reverb' | 'delay' */
  function sendTo(node, kind, amount) {
    if (!ctx || !node) return null;
    var g = ctx.createGain();
    g.gain.value = amount;
    node.connect(g);
    if (kind === 'reverb' && reverb) g.connect(reverb);
    else if (kind === 'delay') g.connect(delay);
    return g;
  }

  function analyserPair() {
    return { l: analyserL, r: analyserR };
  }

  global.FreqAudio = {
    available: available,
    ensure: ensure,
    unlock: unlock,
    init: init,
    now: now,
    state: state,
    setMaster: setMaster,
    getMaster: getMaster,
    fadeOut: fadeOut,
    fadeIn: fadeIn,
    noise: noise,
    sendTo: sendTo,
    analyserPair: analyserPair,
    get bus() { return bus; },
    get masterGain() { return masterGain; },
    get context() { return ctx; },
    isStarted: function () { return started; }
  };
})(typeof window !== 'undefined' ? window : this);
