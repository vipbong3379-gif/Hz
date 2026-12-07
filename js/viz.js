/* ============================================================
   viz.js — L/R 스테레오 오실로스코프와 레벨 미터 (canvas)
   ============================================================ */
(function (global) {
  'use strict';

  var instances = [];
  var rafId = null;
  var lastFrame = 0;

  var COLORS = {
    l: '#42E8C4',
    r: '#9B8CFF',
    lDim: 'rgba(66,232,196,0.28)',
    rDim: 'rgba(155,140,255,0.26)',
    grid: 'rgba(255,255,255,0.05)'
  };

  function create(canvas, opts) {
    if (!canvas || !canvas.getContext) return null;
    var inst = {
      canvas: canvas,
      c: canvas.getContext('2d'),
      opts: opts || {},
      w: 0, h: 0, dpr: 1,
      dataL: new Uint8Array(1024),
      dataR: new Uint8Array(1024),
      levelL: 0, levelR: 0,
      idlePhase: 0,
      active: true
    };
    resize(inst);
    instances.push(inst);
    if (!rafId) rafId = global.requestAnimationFrame(loop);

    if (typeof global.ResizeObserver !== 'undefined') {
      try {
        var ro = new global.ResizeObserver(function () { resize(inst); });
        ro.observe(canvas.parentNode || canvas);
      } catch (e) { /* 무시 */ }
    }
    return inst;
  }

  function resize(inst) {
    var canvas = inst.canvas;
    var rect;
    try { rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null; } catch (e) { rect = null; }
    var w = (rect && rect.width) || canvas.clientWidth || 320;
    var h = (rect && rect.height) || canvas.clientHeight || 100;
    inst.dpr = Math.min(global.devicePixelRatio || 1, 2.5);
    inst.w = w;
    inst.h = h;
    canvas.width = Math.round(w * inst.dpr);
    canvas.height = Math.round(h * inst.dpr);
    if (inst.c && inst.c.setTransform) inst.c.setTransform(inst.dpr, 0, 0, inst.dpr, 0, 0);
  }

  function loop(ts) {
    rafId = global.requestAnimationFrame(loop);
    if (ts && ts - lastFrame < 28) return; // ~35fps로 충분, 배터리 절약
    lastFrame = ts || 0;
    if (global.document && global.document.hidden) return;
    for (var i = 0; i < instances.length; i++) {
      var inst = instances[i];
      if (inst.canvas && inst.canvas.offsetParent === null && !inst.opts.always) {
        // 숨겨진 패널의 캔버스는 건너뛴다
        continue;
      }
      draw(inst, ts || 0);
    }
  }

  function sample(pair) {
    var l = null, r = null;
    if (!pair || !pair.l) return { l: null, r: null };
    var la = pair.l, ra = pair.r;
    var n = la.fftSize ? Math.min(la.fftSize, 1024) : 1024;
    var bl = new Uint8Array(n);
    var br = new Uint8Array(n);
    try {
      la.getByteTimeDomainData(bl);
      if (ra) ra.getByteTimeDomainData(br);
    } catch (e) { return { l: null, r: null }; }
    return { l: bl, r: br };
  }

  function rms(buf) {
    if (!buf || !buf.length) return 0;
    var sum = 0;
    for (var i = 0; i < buf.length; i += 4) {
      var v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / Math.max(1, Math.floor(buf.length / 4)));
  }

  function draw(inst, ts) {
    var c = inst.c, w = inst.w, h = inst.h;
    if (!c || !w || !h) return;
    c.clearRect(0, 0, w, h);

    var pair = global.FreqAudio ? global.FreqAudio.analyserPair() : null;
    var audioLive = !!(pair && pair.l && global.FreqAudio && global.FreqAudio.context && global.FreqAudio.state() !== 'suspended');
    var s = audioLive ? sample(pair) : { l: null, r: null };

    var levelNowL = s.l ? rms(s.l) : 0;
    var levelNowR = s.r ? rms(s.r) : 0;
    var silent = levelNowL < 0.004 && levelNowR < 0.004;

    var mini = !!inst.opts.mini;
    var baseL = mini ? h * 0.5 : h * 0.33;
    var baseR = mini ? h * 0.5 : h * 0.68;
    var amp = mini ? h * 0.34 : h * 0.24;

    if (!mini) {
      // 중앙 기준선
      c.strokeStyle = 'rgba(255,255,255,0.07)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, baseL);
      c.lineTo(w, baseL);
      c.moveTo(0, baseR);
      c.lineTo(w, baseR);
      c.stroke();

      // 라벨
      c.font = '600 9px system-ui, sans-serif';
      c.fillStyle = 'rgba(66,232,196,0.55)';
      c.fillText('L', 6, 12);
      c.fillStyle = 'rgba(155,140,255,0.55)';
      c.fillText('R', 6, h - 7);
    }

    inst.idlePhase += 0.02;

    drawWave(c, silent ? null : s.l, w, h, baseL, amp, COLORS.l, silent, inst.idlePhase, mini);
    drawWave(c, silent ? null : s.r, w, h, baseR, amp, COLORS.r, silent, inst.idlePhase + Math.PI * 0.7, mini);

    var rl = levelNowL;
    var rr = levelNowR;
    inst.levelL = inst.levelL * 0.72 + rl * 0.28;
    inst.levelR = inst.levelR * 0.72 + rr * 0.28;
    updateMeter(inst.opts.meterL, inst.levelL);
    updateMeter(inst.opts.meterR, inst.levelR);
  }

  function drawWave(c, buf, w, h, base, amp, color, idle, phase, mini) {
    c.beginPath();
    var n = buf ? buf.length : 0;
    if (!buf) {
      // 대기 상태: 잔잔한 사인파
      for (var x = 0; x <= w; x += 3) {
        var t = x / w * Math.PI * 2 * (mini ? 3 : 2.6);
        var y = base + Math.sin(t + phase) * (mini ? 8 : 4.5);
        if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
    } else {
      for (var i = 0; i < n; i++) {
        var x2 = (i / (n - 1)) * w;
        var v = (buf[i] - 128) / 128 * 1.9;
        if (v > 1) v = 1; else if (v < -1) v = -1;
        var y2 = base + v * amp;
        if (i === 0) c.moveTo(x2, y2); else c.lineTo(x2, y2);
      }
    }
    c.strokeStyle = color;
    c.globalAlpha = idle ? 0.28 : 1;
    c.lineWidth = mini ? 1.5 : 1.7;
    if (!mini && c.shadowBlur !== undefined) {
      c.shadowBlur = idle ? 0 : 8;
      c.shadowColor = color;
    }
    c.stroke();
    c.globalAlpha = 1;
    if (c.shadowBlur !== undefined) c.shadowBlur = 0;
  }

  function updateMeter(el, level) {
    if (!el || !el.style) return;
    var pct = Math.min(100, level * 260);
    el.style.width = pct.toFixed(1) + '%';
  }

  function reset() {
    for (var i = 0; i < instances.length; i++) {
      instances[i].levelL = 0;
      instances[i].levelR = 0;
    }
  }

  global.FreqViz = {
    create: create,
    resizeAll: function () {
      for (var i = 0; i < instances.length; i++) resize(instances[i]);
    },
    reset: reset
  };

  if (global.addEventListener) {
    global.addEventListener('resize', function () {
      for (var i = 0; i < instances.length; i++) resize(instances[i]);
    });
  }
})(typeof window !== 'undefined' ? window : this);
