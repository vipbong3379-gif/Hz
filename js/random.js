/* ============================================================
   random.js — 랜덤 악기 엔진
   피아노 + 19종 Web Audio 합성 악기(명상·국악·관현악),
   음계 랜덤 ↔ 완전 랜덤, 밀도/볼륨 조절, 목소리 수 제한
   ============================================================ */
(function (global) {
  'use strict';
  var Core = global.FreqCore;

  var cfg = {
    on: false, mode: 'scale', scale: 'pentatonic', density: 45, vol: 0.6,
    instruments: Core.instrumentDefaults({ piano: true, bell: true, pad: true })
  };
  var timer = null;
  var nextTime = 0;
  var noteListener = null;
  var lastNote = null;

  /* 한 번에 울릴 수 있는 최대 목소리 수 — 많은 악기를 켜도 CPU·클리핑을 막는다 */
  var MAX_VOICES = 12;
  var activeVoices = 0;
  var sustainUntil = {};
  var jangguFlip = 0;

  function ensure() { return global.FreqAudio.ensure(); }

  function meta(key) {
    var m = Core.instrumentByKey ? Core.instrumentByKey(key) : null;
    return m || { key: key, name: key, weight: 0.5, range: [55, 88] };
  }

  function useVoice(dur) {
    if (activeVoices >= MAX_VOICES) return false;
    activeVoices++;
    var ms = Math.max(140, Math.round((dur || 0.5) * 1000));
    global.setTimeout(function () { activeVoices = Math.max(0, activeVoices - 1); }, ms);
    return true;
  }

  function startTime(when) {
    var ctx = ensure();
    if (!ctx) return -1;
    return Math.max(when || ctx.currentTime, ctx.currentTime + 0.001);
  }

  /* ---------- 작은 도우미들 ---------- */
  function outGain(ctx, t, peak, atk, dur) {
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0003, peak), t + Math.max(0.003, atk));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(atk + 0.06, dur));
    return g;
  }

  function sendFx(node, rev, dly, dur) {
    var a = rev ? global.FreqAudio.sendTo(node, 'reverb', rev) : null;
    var b = dly ? global.FreqAudio.sendTo(node, 'delay', dly) : null;
    global.setTimeout(function () {
      try { if (a) a.disconnect(); } catch (e) { /* 무시 */ }
      try { if (b) b.disconnect(); } catch (e) { /* 무시 */ }
    }, (dur + 1.5) * 1000);
  }

  function addOsc(ctx, dest, type, freq, t, stop, detune) {
    var o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(Math.max(20, Math.min(20000, freq)), t);
    if (detune && o.detune) o.detune.value = detune;
    o.connect(dest);
    o.start(t);
    o.stop(t + stop);
    return o;
  }

  function noiseSource(ctx, dur) {
    var buf = global.FreqAudio.noise(dur);
    if (!buf) return null;
    var src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  function noiseTap(ctx, dest, t, dur, filterType, freq, q, peak) {
    var src = noiseSource(ctx, Math.max(0.3, dur + 0.1));
    if (!src) return null;
    var f = ctx.createBiquadFilter();
    f.type = filterType || 'bandpass';
    f.frequency.setValueAtTime(Math.max(40, freq), t);
    f.Q.value = q || 1;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(0.012, Math.max(0.002, dur * 0.3)));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.04);
    return g;
  }

  function vibrato(ctx, oscs, t, dur, rate, cents, delay) {
    if (!oscs.length) return;
    var lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rate, t);
    var depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(cents, t + (delay || 0) + 0.06);
    lfo.connect(depth);
    for (var i = 0; i < oscs.length; i++) {
      if (oscs[i] && oscs[i].detune) depth.connect(oscs[i].detune);
    }
    lfo.start(t);
    lfo.stop(t + dur + 0.05);
  }

  /* 배음 하나를 감쇠 엔벨로프와 함께 더한다 */
  function partial(ctx, dest, freq, ratio, t, dur, atk, gain, detuneCents, sag) {
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    var o = ctx.createOscillator();
    o.type = 'sine';
    var f = Math.max(20, Math.min(18000, freq * ratio));
    o.frequency.setValueAtTime(f, t);
    if (sag) {
      try { o.frequency.exponentialRampToValueAtTime(Math.max(20, f * sag), t + Math.min(1.6, dur * 0.4)); } catch (e) { /* 무시 */ }
    }
    if (detuneCents && o.detune) o.detune.value = detuneCents;
    o.connect(g);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  /* ---------- 악기별 합성 ---------- */

  /* 벨 · 마림바 */
  function bellVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 2.2 + Math.random() * 1.4;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.55 * vel * send, 0.006, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.34 * send, 0.16 * send, dur);

    var ratios = [{ r: 1, g: 1, d: 1 }, { r: 2.76, g: 0.42, d: 0.88 }, { r: 5.4, g: 0.16, d: 0.7 }, { r: 8.93, g: 0.07, d: 0.5 }];
    for (var i = 0; i < ratios.length; i++) {
      partial(ctx, out, freq, ratios[i].r, t, dur * ratios[i].d, 0.008, 0.22 * vel * send * ratios[i].g, (i - 1) * 4);
    }
  }

  /* 신스 플럭 */
  function pluckVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 0.55;
    if (!useVoice(dur)) return;
    var o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(freq, t);
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    try {
      f.frequency.setValueAtTime(Math.min(9000, freq * 9), t);
      f.frequency.exponentialRampToValueAtTime(Math.max(280, freq * 1.6), t + 0.28);
    } catch (e) { f.frequency.value = 1600; }
    var g = outGain(ctx, t, 0.15 * vel * send, 0.005, dur);
    o.connect(f); f.connect(g); g.connect(global.FreqAudio.bus);
    sendFx(g, 0.14 * send, 0.26 * send, dur);
    o.start(t); o.stop(t + dur + 0.05);
  }

  /* 딥 베이스 */
  function bassVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 1.5;
    if (!useVoice(dur)) return;
    var o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    var g2 = ctx.createGain();
    g2.gain.value = 0.18;
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    var g = outGain(ctx, t, 0.16 * vel * send, 0.02, dur);
    var o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(freq * 2, t);
    o.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(global.FreqAudio.bus);
    o.start(t); o.stop(t + dur + 0.05);
    o2.start(t); o2.stop(t + dur + 0.05);
  }

  /* 따뜻한 패드 */
  function padVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 5.5 + Math.random() * 2;
    if (!useVoice(dur)) return;
    var out = ctx.createGain();
    var f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.5;
    f.frequency.value = 780;
    var peak = Math.max(0.0004, 0.12 * vel * send);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(peak, t + 1.6);
    out.gain.setValueAtTime(peak, t + dur * 0.6);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.45 * send, 0, dur);
    var detunes = [-7, 0, 6.5];
    for (var i = 0; i < detunes.length; i++) {
      var o = ctx.createOscillator();
      o.type = i === 1 ? 'triangle' : 'sawtooth';
      o.frequency.setValueAtTime(freq, t);
      if (o.detune) o.detune.value = detunes[i];
      var g = ctx.createGain();
      g.gain.value = i === 1 ? 0.5 : 0.28;
      o.connect(g); g.connect(f);
      o.start(t); o.stop(t + dur + 0.05);
    }
    f.connect(out);
  }

  /* 싱잉볼 — 비화성 배음(1 · 2.756 · 5.404)과 느린 맥동 */
  function singingBowlVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 7.4 + Math.random() * 2.6;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.115 * vel * send, 0.09, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.5 * send, 0.16 * send, dur);

    var ratios = [{ r: 1, g: 1, d: 1 }, { r: 2.756, g: 0.5, d: 0.86 }, { r: 5.404, g: 0.26, d: 0.62 }, { r: 8.93, g: 0.1, d: 0.42 }];
    for (var i = 0; i < ratios.length; i++) {
      var p = ratios[i];
      var pg = ctx.createGain();
      pg.gain.setValueAtTime(0.0001, t);
      pg.gain.exponentialRampToValueAtTime(Math.max(0.0002, p.g * 0.5), t + 0.06 + i * 0.02);
      pg.gain.exponentialRampToValueAtTime(0.0001, t + dur * p.d);
      pg.connect(out);
      var beat = 0.0016 + i * 0.0011;
      addOsc(ctx, pg, 'sine', freq * p.r, t, dur + 0.1, -2);
      addOsc(ctx, pg, 'sine', freq * p.r * (1 + beat), t, dur + 0.1, 2);
    }
    partial(ctx, out, freq, 0.5, t, dur, 0.25, 0.07, 0);
  }

  /* 핸드팬 — 철제 타격 + 따뜻한 공명 */
  function handpanVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 3.6 + Math.random() * 1.2;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.55 * vel * send, 0.012, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.34 * send, 0.1 * send, dur);
    noiseTap(ctx, out, t, 0.05, 'bandpass', 1700, 1.6, 0.22 * vel * send);
    var ratios = [{ r: 1, g: 1, d: 1 }, { r: 2, g: 0.45, d: 0.8 }, { r: 2.98, g: 0.3, d: 0.62 }, { r: 4.02, g: 0.14, d: 0.46 }];
    for (var i = 0; i < ratios.length; i++) {
      partial(ctx, out, freq, ratios[i].r, t, dur * ratios[i].d, 0.01 + i * 0.004, 0.2 * vel * send * ratios[i].g, -3);
      partial(ctx, out, freq, ratios[i].r * 1.002, t, dur * ratios[i].d, 0.01 + i * 0.004, 0.1 * vel * send * ratios[i].g, 3);
    }
  }

  /* 징 — 낮게 울리는 놋쇠 공, 살짝 처지는 음높이, 긴 여운 */
  function jingVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 8.4 + Math.random() * 2.4;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.55 * vel * send, 0.02, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.55 * send, 0.2 * send, dur);
    noiseTap(ctx, out, t, 0.2, 'bandpass', 900, 0.7, 0.28 * vel * send);
    var ratios = [{ r: 0.5, g: 1, d: 1 }, { r: 1, g: 0.55, d: 0.94 }, { r: 1.51, g: 0.34, d: 0.8 }, { r: 2.09, g: 0.2, d: 0.62 }, { r: 2.95, g: 0.1, d: 0.45 }];
    for (var i = 0; i < ratios.length; i++) {
      partial(ctx, out, freq, ratios[i].r, t, dur * ratios[i].d, 0.03 + i * 0.05, 0.2 * vel * send * ratios[i].g, 0, 0.965);
    }
  }

  /* 장구 — 북편(궁편) 깊은 통울림과 채편의 짧은 타격이 번갈아 */
  function jangguVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var deep = (jangguFlip++ % 2 === 0);
    if (deep) {
      var dur = 0.9;
      if (!useVoice(dur)) return;
      var out = outGain(ctx, t, 0.2 * vel * send, 0.008, dur);
      out.connect(global.FreqAudio.bus);
      sendFx(out, 0.16 * send, 0, dur);
      var o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(Math.max(46, freq * 0.62), t);
      try { o.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.42), t + 0.24); } catch (e) { /* 무시 */ }
      o.connect(out);
      o.start(t); o.stop(t + dur + 0.05);
      noiseTap(ctx, out, t, 0.1, 'lowpass', 340, 0.8, 0.32 * vel * send);
    } else {
      var dur2 = 0.24;
      if (!useVoice(dur2)) return;
      var out2 = outGain(ctx, t, 0.13 * vel * send, 0.003, dur2);
      out2.connect(global.FreqAudio.bus);
      sendFx(out2, 0.12 * send, 0, dur2);
      noiseTap(ctx, out2, t, 0.17, 'bandpass', 2400, 1.3, 0.5 * vel * send);
      partial(ctx, out2, freq, 2.2, t, 0.06, 0.004, 0.12 * vel * send, 0);
    }
  }

  /* 북 — 낮고 묵직한 통울림 */
  function bukVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 1.9;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.2 * vel * send, 0.006, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.22 * send, 0, dur);
    var o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(Math.max(40, freq * 0.56), t);
    try { o.frequency.exponentialRampToValueAtTime(Math.max(32, freq * 0.4), t + 0.32); } catch (e) { /* 무시 */ }
    o.connect(out);
    o.start(t); o.stop(t + dur + 0.05);
    noiseTap(ctx, out, t, 0.28, 'lowpass', 260, 0.8, 0.34 * vel * send);
  }

  /* 꽹과리 — 쨍한 놋쇠 타격, 짧게 맺히는 감쇠 */
  function kkwaenggwariVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 0.55 + Math.random() * 0.3;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.62 * vel * send, 0.004, dur);
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2100, t);
    bp.Q.value = 0.75;
    bp.connect(out);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.3 * send, 0.1 * send, dur);
    var ratios = [{ r: 1, g: 1, d: 1 }, { r: 1.63, g: 0.55, d: 0.8 }, { r: 2.41, g: 0.35, d: 0.6 }, { r: 3.37, g: 0.18, d: 0.4 }];
    for (var i = 0; i < ratios.length; i++) {
      partial(ctx, bp, freq, ratios[i].r, t, dur * ratios[i].d, 0.003, 0.18 * vel * send * ratios[i].g, (i % 2 ? 4 : -4));
    }
    noiseTap(ctx, out, t, 0.05, 'highpass', 4800, 0.7, 0.3 * vel * send);
  }

  /* 가야금 — 명주 줄 뜯는 소리 + 농현(느린 비브라토) */
  function gayageumVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 3.0 + Math.random() * 0.6;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.5 * vel * send, 0.004, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.3 * send, 0.12 * send, dur);
    noiseTap(ctx, out, t, 0.035, 'bandpass', 3200, 1.2, 0.2 * vel * send);

    var main = null;
    for (var h = 1; h <= 8; h++) {
      var d = Math.max(0.18, 1 - (h - 1) * 0.1);
      var o = partial(ctx, out, freq, h, t, dur * d, 0.004, 0.22 * vel * send / Math.pow(h, 1.15), 0);
      if (h === 1) main = o;
    }
    if (main) {
      try {
        main.frequency.setValueAtTime(freq * 1.004, t);
        main.frequency.exponentialRampToValueAtTime(freq, t + 0.09);
      } catch (e) { /* 무시 */ }
      vibrato(ctx, [main], t, dur, 5.2, 10, 0.16);
    }
  }

  /* 대금 — 바람 섞인 대나무 피리 */
  function daegeumVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 1.9 + Math.random() * 0.5;
    if (!useVoice(dur)) return;
    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.15 * vel * send, t + 0.07);
    out.gain.setValueAtTime(0.15 * vel * send, t + dur * 0.62);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.32 * send, 0.14 * send, dur);

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(7600, freq * 7 + 900), t);
    lp.Q.value = 0.7;
    lp.connect(out);

    var o1 = addOsc(ctx, lp, 'triangle', freq, t, dur + 0.05, 0);
    var o2 = partial(ctx, out, freq, 2.002, t, dur, 0.07, 0.15 * vel * send * 0.22, 0);
    vibrato(ctx, [o1, o2], t, dur, 4.8, 11, 0.1);

    // 숨소리
    var src = noiseSource(ctx, Math.min(2.4, dur + 0.2));
    if (src) {
      var bf = ctx.createBiquadFilter();
      bf.type = 'bandpass';
      bf.frequency.setValueAtTime(1900, t);
      bf.Q.value = 0.7;
      var bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(0.14 * vel * send, t + 0.09);
      bg.gain.setValueAtTime(0.14 * vel * send, t + dur * 0.6);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bf); bf.connect(bg); bg.connect(out);
      src.start(t); src.stop(t + dur + 0.05);
    }
    noiseTap(ctx, out, t, 0.06, 'bandpass', 1400, 0.9, 0.18 * vel * send);
  }

  /* 활로 켜는 악기 공통 (바이올린 · 첼로 · 색소폰 · 플루트) */
  function bowedVoice(freq, when, vel, send, o) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var hold = o.hold || 0.8;
    var dur = o.atk + hold + o.rel;
    if (!useVoice(dur)) return;
    var peak = Math.max(0.0003, o.peak * vel * send);
    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(peak, t + o.atk);
    out.gain.setValueAtTime(peak, t + o.atk + hold);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, (o.rev || 0.2) * send, (o.dly || 0) * send, dur);

    var mix = ctx.createGain();
    mix.gain.value = 1;
    var node = mix;
    for (var i = 0; i < o.formants.length; i++) {
      var f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.setValueAtTime(o.formants[i].f, t);
      f.Q.value = o.formants[i].q || 1;
      f.gain.value = o.formants[i].g || 4;
      node.connect(f);
      node = f;
    }
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(o.lowpass, t);
    lp.Q.value = 0.7;
    node.connect(lp);
    lp.connect(out);

    var oscs = [];
    for (var k = 0; k < o.waves.length; k++) {
      var w = o.waves[k];
      var osc = ctx.createOscillator();
      osc.type = w.type;
      osc.frequency.setValueAtTime(freq, t);
      if (w.detune && osc.detune) osc.detune.value = w.detune;
      var g = ctx.createGain();
      g.gain.value = w.gain;
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + dur + 0.05);
      oscs.push(osc);
    }
    if (o.vibrato) vibrato(ctx, oscs, t, dur, o.vibrato.rate, o.vibrato.cents, o.vibrato.delay);
    if (o.breath) noiseTap(ctx, out, t, Math.min(0.28, o.atk + 0.06), 'bandpass', o.breath.f, 0.9, o.breath.peak * vel * send);
    if (o.air) {
      var src = noiseSource(ctx, Math.min(2.2, dur + 0.2));
      if (src) {
        var bf = ctx.createBiquadFilter();
        bf.type = 'bandpass';
        bf.frequency.setValueAtTime(o.air.f, t);
        bf.Q.value = 0.7;
        var bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, t);
        bg.gain.linearRampToValueAtTime(o.air.peak * vel * send, t + o.atk * 1.4);
        bg.gain.setValueAtTime(o.air.peak * vel * send, t + o.atk + hold);
        bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(bf); bf.connect(bg); bg.connect(out);
        src.start(t); src.stop(t + dur + 0.05);
      }
    }
  }

  function violinVoice(freq, when, vel, send) {
    bowedVoice(freq, when, vel, send, {
      peak: 0.105, atk: 0.16, hold: 0.85, rel: 0.5, lowpass: 5200, rev: 0.3, dly: 0.12,
      waves: [{ type: 'sawtooth', gain: 0.42, detune: -6 }, { type: 'sawtooth', gain: 0.32, detune: 7 }, { type: 'triangle', gain: 0.4 }],
      formants: [{ f: 950, q: 1.1, g: 5 }, { f: 2800, q: 1.3, g: 3 }],
      vibrato: { rate: 5.6, cents: 13, delay: 0.12 },
      breath: { f: 1600, peak: 0.25 }
    });
  }

  function celloVoice(freq, when, vel, send) {
    bowedVoice(freq, when, vel, send, {
      peak: 0.15, atk: 0.2, hold: 0.95, rel: 0.6, lowpass: 2600, rev: 0.28,
      waves: [{ type: 'sawtooth', gain: 0.45, detune: -5 }, { type: 'sawtooth', gain: 0.3, detune: 6 }, { type: 'triangle', gain: 0.45 }],
      formants: [{ f: 320, q: 1.0, g: 5 }, { f: 1100, q: 1.2, g: 4 }],
      vibrato: { rate: 4.7, cents: 10, delay: 0.16 },
      breath: { f: 900, peak: 0.2 }
    });
  }

  function saxophoneVoice(freq, when, vel, send) {
    bowedVoice(freq, when, vel, send, {
      peak: 0.11, atk: 0.05, hold: 0.75, rel: 0.32, lowpass: 4200, rev: 0.24, dly: 0.1,
      waves: [{ type: 'sawtooth', gain: 0.5 }, { type: 'square', gain: 0.2, detune: -4 }, { type: 'triangle', gain: 0.16 }],
      formants: [{ f: 1100, q: 1.6, g: 6 }, { f: 2400, q: 1.2, g: 4 }],
      vibrato: { rate: 5.0, cents: 9, delay: 0.1 },
      breath: { f: 1600, peak: 0.5 }
    });
  }

  function fluteVoice(freq, when, vel, send) {
    bowedVoice(freq, when, vel, send, {
      peak: 0.12, atk: 0.08, hold: 0.95, rel: 0.42, lowpass: 7600, rev: 0.36, dly: 0.14,
      waves: [{ type: 'sine', gain: 0.62 }, { type: 'triangle', gain: 0.1 }],
      formants: [{ f: 1300, q: 0.8, g: 3 }],
      vibrato: { rate: 5.0, cents: 6, delay: 0.2 },
      air: { f: 2800, peak: 0.45 }
    });
  }

  /* 하프 — 반짝이는 현의 여운 */
  function harpVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 2.6 + Math.random() * 0.6;
    if (!useVoice(dur)) return;
    var out = outGain(ctx, t, 0.65 * vel * send, 0.005, dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.42 * send, 0.2 * send, dur);
    noiseTap(ctx, out, t, 0.02, 'highpass', 3600, 0.8, 0.14 * vel * send);
    var gains = [1, 0.5, 0.3, 0.18, 0.11, 0.07];
    for (var h = 1; h <= 6; h++) {
      partial(ctx, out, freq, h, t, dur * Math.max(0.3, 1 - (h - 1) * 0.12), 0.004, 0.2 * vel * send * gains[h - 1], (h % 2 ? 2 : -2));
    }
  }

  /* 어쿠스틱 기타 — 줄과 몸통의 공명 */
  function guitarVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 1.4;
    if (!useVoice(dur)) return;
    var o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(freq, t);
    var body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.setValueAtTime(190, t);
    body.Q.value = 1.6;
    body.gain.value = 4;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(6000, freq * 8 + 800), t);
    try { lp.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.8), t + 0.45); } catch (e) { /* 무시 */ }
    lp.Q.value = 0.8;
    var g = outGain(ctx, t, 0.17 * vel * send, 0.004, dur);
    o.connect(body); body.connect(lp); lp.connect(g); g.connect(global.FreqAudio.bus);
    sendFx(g, 0.2 * send, 0.12 * send, dur);
    noiseTap(ctx, g, t, 0.02, 'highpass', 2400, 0.8, 0.22 * vel * send);
    o.start(t); o.stop(t + dur + 0.05);
  }

  /* 파이프 오르간 — 드로바 배음(16′ 8′ 4′ 2′)이 겹쳐 쌓인다 */
  function organVoice(freq, when, vel, send) {
    var ctx = ensure();
    if (!ctx) return;
    var t = startTime(when);
    if (t < 0) return;
    var dur = 1.45;
    if (!useVoice(dur)) return;
    var peak = 0.11 * vel * send;
    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(peak, t + 0.035);
    out.gain.setValueAtTime(peak, t + 0.85);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(global.FreqAudio.bus);
    sendFx(out, 0.4 * send, 0, dur);
    var bars = [{ r: 0.5, g: 0.3 }, { r: 1, g: 1 }, { r: 2, g: 0.5 }, { r: 3, g: 0.28 }, { r: 4, g: 0.18 }, { r: 6, g: 0.1 }];
    var oscs = [];
    for (var i = 0; i < bars.length; i++) {
      var o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(Math.max(20, freq * bars[i].r), t);
      if (o.detune) o.detune.value = (i % 2 ? 3 : -3);
      var g = ctx.createGain();
      g.gain.value = bars[i].g;
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + dur + 0.05);
      oscs.push(o);
    }
    vibrato(ctx, oscs, t, dur, 5.5, 3, 0.1);
  }

  var PLAYERS = {
    piano: null,
    bell: bellVoice, pad: padVoice, bass: bassVoice, pluck: pluckVoice,
    singing_bowl: singingBowlVoice, handpan: handpanVoice,
    jing: jingVoice, janggu: jangguVoice, buk: bukVoice,
    kkwaenggwari: kkwaenggwariVoice, gayageum: gayageumVoice, daegeum: daegeumVoice,
    violin: violinVoice, cello: celloVoice, saxophone: saxophoneVoice,
    flute: fluteVoice, harp: harpVoice, guitar: guitarVoice, organ: organVoice
  };

  function pickNote(inst, rnd) {
    var range = meta(inst).range || [55, 88];
    if (cfg.mode === 'random') {
      return Core.pickChromaticNote(range[0], range[1], rnd);
    }
    // 음계 랜덤: C 장조 계열 루트 + 선택 음계
    return Core.pickScaleNote(60, cfg.scale, range[0], range[1], rnd);
  }

  /* 한 악기를 한 음 연주. sustain 악기가 아직 울리고 있으면 false */
  function playInstrument(key, midi, time, vel, send) {
    if (key === 'piano') {
      if (!global.FreqPiano) return false;
      global.FreqPiano.play(midi, time, vel, 0.9 * send + 0.05);
      return true;
    }
    var fn = PLAYERS[key];
    if (!fn) return false;
    var m = meta(key);
    if (m.sustain) {
      var now = global.FreqAudio.now ? global.FreqAudio.now() : 0;
      if (now < (sustainUntil[key] || 0)) return false;
      sustainUntil[key] = now + 1.6;
    }
    fn(Core.midiToFreq(midi), time, vel, send);
    return true;
  }

  function announce(midi, inst, time) {
    lastNote = { midi: midi, name: Core.noteName(midi), instrument: inst, at: time };
    if (noteListener) {
      try { noteListener(lastNote); } catch (e) { /* 무시 */ }
    }
  }

  function playRandom(time) {
    var list = [];
    for (var k in cfg.instruments) {
      if (cfg.instruments[k] && meta(k).weight) list.push({ key: k, weight: meta(k).weight });
    }
    if (!list.length) return;
    var inst = Core.pickWeighted(list, Math.random);
    var vel = 0.55 + Math.random() * 0.45;
    var send = Core.clamp(cfg.vol, 0, 1);
    var midi = pickNote(inst, Math.random);
    if (!playInstrument(inst, midi, time, vel, send)) {
      // 이 악기를 지금 울릴 수 없으면(패드·오르간이 아직 울리는 중) 다른 악기로
      var alt = list.filter(function (x) { return x.key !== inst; });
      if (!alt.length) return;
      inst = Core.pickWeighted(alt, Math.random);
      midi = pickNote(inst, Math.random);
      if (!playInstrument(inst, midi, time, vel, send)) return;
    }
    announce(midi, inst, time);
  }

  /* 악기 하나를 지금 들어 보기 (악기 칩을 켤 때 미리듣기) */
  function preview(key, midi) {
    if (!ensure()) return false;
    var m = meta(key);
    var r = m.range || [55, 88];
    var note = typeof midi === 'number' ? midi : Math.round((r[0] + r[1]) / 2);
    var ok = playInstrument(key, note, (global.FreqAudio.now ? global.FreqAudio.now() : 0) + 0.02, 0.9, Core.clamp(cfg.vol, 0.25, 1));
    if (ok) announce(note, key, global.FreqAudio.now ? global.FreqAudio.now() : 0);
    return ok;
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

  /* 선택한 악기를 한꺼번에 바꾼다: all | basic | none | 그룹 키 */
  function setInstruments(kind) {
    var keys = [];
    var i;
    if (kind === 'basic') {
      keys = Core.BASIC_INSTRUMENTS.slice();
    } else if (kind === 'all') {
      for (i = 0; i < Core.INSTRUMENTS.length; i++) keys.push(Core.INSTRUMENTS[i].key);
    }
    for (i = 0; i < Core.INSTRUMENTS.length; i++) {
      cfg.instruments[Core.INSTRUMENTS[i].key] = keys.indexOf(Core.INSTRUMENTS[i].key) !== -1;
    }
  }

  function groupKeys(groupKey) {
    var out = [];
    for (var i = 0; i < Core.INSTRUMENTS.length; i++) {
      if (Core.INSTRUMENTS[i].group === groupKey) out.push(Core.INSTRUMENTS[i].key);
    }
    return out;
  }

  function setNoteListener(fn) { noteListener = fn; }
  function getLastNote() { return lastNote; }

  global.FreqRandom = {
    start: start,
    stop: stop,
    setConfig: setConfig,
    setInstruments: setInstruments,
    groupKeys: groupKeys,
    getState: getState,
    preview: preview,
    setNoteListener: setNoteListener,
    getLastNote: getLastNote,
    isOn: function () { return cfg.on; },
    voices: function () { return activeVoices; },
    _players: function () { return PLAYERS; },
    _playInstrument: playInstrument,
    _playRandom: playRandom,
    _reset: function () { activeVoices = 0; sustainUntil = {}; jangguFlip = 0; },
    _intervalSeconds: intervalSeconds
  };
})(typeof window !== 'undefined' ? window : this);
