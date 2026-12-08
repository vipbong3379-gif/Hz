/* ============================================================
   app.js — UI 상태와 오디오 모듈 연결
   ============================================================ */
(function (global) {
  'use strict';

  var Core = global.FreqCore;
  var $ = function (id) { return document.getElementById(id); };

  function on(el, ev, fn) { if (el && el.addEventListener) el.addEventListener(ev, fn); }
  function setText(el, t) { if (el) el.textContent = t; }
  function setHidden(el, h) { if (el) el.hidden = !!h; }
  function setPressed(el, v) { if (el) el.setAttribute('aria-pressed', v ? 'true' : 'false'); }

  var state = Core.mergeState(Core.defaultState(), Core.loadJSON(Core.STORE_KEYS.state, null));
  var playing = false;
  var saveTimer = null;
  var timer = { minutes: 0, endAt: 0, tick: null, total: 0 };
  var toastTimer = null;
  var sleepToken = 0;
  var hintDismissed = Core.loadJSON(Core.STORE_KEYS.hint, false) === true;
  var keys = []; /* {midi, el} */
  var pressedKeys = {};
  var dragPointer = null;
  var instPickerOpen = false;

  /* ================= 공통 유틸 ================= */
  function toast(msg) {
    var t = $('toast');
    if (!t) return;
    setText(t, msg);
    t.classList.add('is-on');
    if (toastTimer) global.clearTimeout(toastTimer);
    toastTimer = global.setTimeout(function () { t.classList.remove('is-on'); }, 2200);
  }

  function queueSave() {
    if (saveTimer) global.clearTimeout(saveTimer);
    saveTimer = global.setTimeout(function () {
      Core.saveJSON(Core.STORE_KEYS.state, {
        mode: state.mode, master: state.master, timer: state.timer,
        presetId: state.presetId, presetName: state.presetName,
        osc: state.osc, piano: state.piano, drums: state.drums, random: state.random
      });
    }, 350);
  }

  function setRangeFill(input) {
    if (!input) return;
    var min = parseFloat(input.min || '0');
    var max = parseFloat(input.max || '100');
    var val = parseFloat(input.value);
    var pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    pct = Math.max(0, Math.min(100, pct));
    if (input.style && input.style.setProperty) input.style.setProperty('--fill', pct + '%');
  }

  function allInstrumentsOff() {
    for (var k in state.random.instruments) {
      if (state.random.instruments[k]) return false;
    }
    return true;
  }

  /* ================= 오디오 조정 ================= */
  function applyAudio() {
    if (!playing) return;
    global.FreqAudio.setMaster(state.master);

    if (state.osc.on) {
      global.FreqOsc.start();
      global.FreqOsc.applyState(state.osc);
    } else {
      global.FreqOsc.stop();
    }

    global.FreqPiano.setVolume(state.piano.vol);

    if (state.drums.pattern !== 'off') {
      var ds = global.FreqDrums.getState();
      if (ds.pattern !== state.drums.pattern) global.FreqDrums.setPattern(state.drums.pattern);
      global.FreqDrums.setVolume(state.drums.vol);
      global.FreqDrums.setBpm(state.drums.bpm);
      global.FreqDrums.setSteps(state.drums.steps);
      if (!global.FreqDrums.isOn()) global.FreqDrums.start();
    } else {
      global.FreqDrums.stop();
      clearPlayhead();
    }

    var randomWanted = state.random.on && !allInstrumentsOff();
    if (randomWanted) {
      global.FreqRandom.setConfig({
        mode: state.random.mode, scale: state.random.scale,
        density: state.random.density, vol: state.random.vol,
        instruments: state.random.instruments
      });
      if (!global.FreqRandom.isOn()) global.FreqRandom.start();
    } else {
      global.FreqRandom.stop();
    }

    if (state.piano.arp) {
      global.FreqPiano.setArpConfig({
        tempo: state.drums.bpm, rate: state.piano.rate,
        prog: state.piano.prog, pattern: state.piano.pattern,
        volume: state.piano.arpVol
      });
      if (!global.FreqPiano.isArpOn()) global.FreqPiano.startArp();
    } else {
      global.FreqPiano.stopArp();
    }
  }

  function startPlaying() {
    if (!global.FreqAudio.available()) {
      toast('이 브라우저에서는 소리를 낼 수 없어요');
      return;
    }
    sleepToken++;
    global.FreqAudio.unlock();
    playing = true;
    global.FreqAudio.setMaster(state.master, false);
    applyAudio();
    hideHint();
    renderTransport();
    if (timer.minutes > 0 && !timer.endAt) startTimer(timer.minutes, true);
  }

  function stopPlaying(silent) {
    sleepToken++;
    playing = false;
    global.FreqDrums.stop();
    global.FreqRandom.stop();
    global.FreqPiano.stopAll();
    global.FreqOsc.stop();
    clearPlayhead();
    renderTransport();
    if (!silent) renderRandomStatus();
  }

  function clearPlayhead() {
    var rows = $('seqRows');
    if (!rows || !rows.getElementsByTagName) return;
    var btns = rows.getElementsByTagName('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.remove('is-playing');
  }

  function toggleTransport() {
    if (playing) stopPlaying();
    else startPlaying();
  }

  /* ================= 렌더 ================= */
  function renderMode() {
    var isStudio = state.mode === 'studio';
    var tabA = $('tabAmbient'), tabS = $('tabStudio');
    if (tabA) { tabA.classList.toggle('is-active', !isStudio); tabA.setAttribute('aria-selected', String(!isStudio)); }
    if (tabS) { tabS.classList.toggle('is-active', isStudio); tabS.setAttribute('aria-selected', String(isStudio)); }
    var ind = $('modeIndicator');
    if (ind) ind.classList.toggle('is-studio', isStudio);
    setHidden($('panelAmbient'), isStudio);
    setHidden($('panelStudio'), !isStudio);
  }

  function renderTransport() {
    var btn = $('btnTransport');
    if (btn) {
      btn.classList.toggle('is-playing', playing);
      btn.setAttribute('aria-pressed', String(playing));
    }
    setText($('transportLabel'), playing ? '정지' : '재생');
    var scene = $('sceneCard');
    if (scene) scene.classList.toggle('is-live', playing);
    setText($('sceneStatus'), playing ? '재생 중' : '대기 중');
    setText($('ambientPlayLabel'), playing ? '일시정지' : '시작하기');
    var icon = $('ambientPlayIcon');
    if (icon) icon.innerHTML = playing
      ? '<rect x="7" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2"/>'
      : '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10-6.5a1 1 0 0 0 0-1.72l-10-6.5A1 1 0 0 0 8 5.5Z"/>';
    renderRandomStatus();
  }

  function renderScene() {
    setText($('sceneTitle'), state.presetName || '내 사운드');
  }

  function renderFreq() {
    var l = state.osc.l, r = state.osc.r;
    var beat = Core.beatOf(l, r);
    var band = Core.bandFor(beat);

    var inL = $('freqL'), inR = $('freqR');
    if (inL && document.activeElement !== inL) inL.value = Core.fmtInput(l);
    if (inR && document.activeElement !== inR) inR.value = Core.fmtInput(r);

    var sL = $('sliderL'), sR = $('sliderR');
    if (sL) { sL.value = String(Core.freqToSlider(l)); setRangeFill(sL); }
    if (sR) { sR.value = String(Core.freqToSlider(r)); setRangeFill(sR); }

    setText($('beatValue'), Core.fmtHz(beat));
    var bc = $('beatChips');
    if (bc && bc.getElementsByTagName) {
      var bchips = bc.getElementsByTagName('button');
      for (var b = 0; b < bchips.length; b++) {
        var val = parseFloat(bchips[b].getAttribute('data-beat'));
        bchips[b].classList.toggle('is-match', !state.osc.sync && Math.abs(beat - val) < 0.05);
      }
    }
    var pill = $('beatBand');
    if (pill) {
      pill.textContent = band.name;
      pill.classList.toggle('is-none', band.key === 'same');
    }
    setText($('carrierValue'), Core.fmtHz(Core.carrierOf(l, r)));
    setText($('beatDesc'), band.desc);

    setText($('ambL'), Core.fmtHz(l));
    setText($('ambR'), Core.fmtHz(r));
    setText($('ambBeat'), Core.fmtHz(beat));
    setText($('ambBand'), band.short);

    var blockR = $('freqBlockR');
    if (blockR) blockR.classList.toggle('is-locked', !!state.osc.sync);
    if (inR) inR.disabled = !!state.osc.sync;
    if (sR) sR.disabled = !!state.osc.sync;

    var st = $('sceneSub');
    if (st) {
      var bandPart = Core.fmtHz(beat) + ' Hz · ' + band.name;
      setText(st, bandPart + ' · ' + sceneLayerSummary());
    }
    // 비트 주기의 호흡 애니메이션
    var orb = $('orbWrap');
    if (orb && orb.style) {
      var sec = beat > 0.1 ? Math.min(12, Math.max(1.2, 1 / beat * 4)) : 6;
      orb.style.setProperty('--pulse', sec.toFixed(2) + 's');
    }
  }

  function sceneLayerSummary() {
    var parts = [];
    if (state.random.on) {
      var names = [];
      for (var i = 0; i < Core.INSTRUMENTS.length; i++) {
        var k = Core.INSTRUMENTS[i].key;
        if (state.random.instruments[k]) names.push(Core.INSTRUMENTS[i].name);
      }
      if (names.length === 1) parts.push(names[0]);
      else if (names.length > 1) parts.push('랜덤 악기 ' + names.length + '종');
    }
    if (state.piano.arp) parts.push('아르페지오');
    if (state.drums.pattern !== 'off') parts.push(Core.DRUM_PATTERNS[state.drums.pattern].name);
    if (!parts.length) parts.push('좌우 주파수만');
    return parts.join(' + ');
  }

  function renderSync() {
    var btn = $('syncToggle');
    setPressed(btn, state.osc.sync);
    setText($('syncText'), state.osc.sync ? '좌우 같은 주파수' : '좌우 따로 조절');
    var blockR = $('freqBlockR');
    if (blockR) blockR.classList.toggle('is-locked', !!state.osc.sync);
  }

  function renderVolumes() {
    var vl = Math.round(state.osc.volL * 100);
    var vr = Math.round(state.osc.volR * 100);
    var iL = $('volL'), iR = $('volR');
    if (iL) { iL.value = String(vl); setRangeFill(iL); }
    if (iR) { iR.value = String(vr); setRangeFill(iR); }
    setText($('volLOut'), vl + '%');
    setText($('volROut'), vr + '%');
  }

  function renderWave() {
    var group = $('waveGroup');
    if (!group || !group.getElementsByTagName) return;
    var btns = group.getElementsByTagName('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', state.osc.wave === btns[i].getAttribute('data-wave'));
    }
  }

  function renderPiano() {
    setText($('octLabel'), String(state.piano.octave));
    setPressed($('arpToggle'), !!state.piano.arp);
    setHidden($('arpPanel'), !state.piano.arp);
    var prog = $('arpProg'), pat = $('arpPattern');
    if (prog) prog.value = state.piano.prog;
    if (pat) pat.value = state.piano.pattern;
    var rateGroup = $('arpRateGroup');
    if (rateGroup && rateGroup.getElementsByTagName) {
      var btns = rateGroup.getElementsByTagName('button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('is-active', parseInt(btns[i].getAttribute('data-rate'), 10) === state.piano.rate);
      }
    }
    var vol = Math.round(state.piano.vol * 100);
    var av = Math.round(state.piano.arpVol * 100);
    var pv = $('pianoVol'), avEl = $('arpVol');
    if (pv) { pv.value = String(vol); setRangeFill(pv); }
    if (avEl) { avEl.value = String(av); setRangeFill(avEl); }
    setText($('pianoVolOut'), vol + '%');
    setText($('arpVolOut'), av + '%');
  }

  function renderDrums() {
    var chips = $('drumPatternChips');
    if (chips && chips.getElementsByTagName) {
      var btns = chips.getElementsByTagName('button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('is-on', btns[i].getAttribute('data-pattern') === state.drums.pattern);
      }
    }
    setText($('drumMeta'), Core.DRUM_PATTERNS[state.drums.pattern].name + ' · ' + state.drums.bpm + ' BPM');
    var bpmEl = $('bpm');
    if (bpmEl) { bpmEl.value = String(state.drums.bpm); setRangeFill(bpmEl); }
    setText($('bpmOut'), state.drums.bpm + ' BPM');
    var vol = Math.round(state.drums.vol * 100);
    var dv = $('drumVol');
    if (dv) { dv.value = String(vol); setRangeFill(dv); }
    setText($('drumVolOut'), vol + '%');
    updateSeqCells();
  }

  function renderRandom() {
    syncInstrumentChips($('instChips'));
    syncInstrumentChips($('ambPick'));
    setPressed($('randomToggle'), !!state.random.on);
    var modeGroup = $('randomModeGroup');
    if (modeGroup && modeGroup.getElementsByTagName) {
      var mb = modeGroup.getElementsByTagName('button');
      for (var m = 0; m < mb.length; m++) {
        mb[m].classList.toggle('is-active', mb[m].getAttribute('data-rmode') === state.random.mode);
      }
    }
    var scaleChips = $('scaleChips');
    if (scaleChips && scaleChips.getElementsByTagName) {
      var sb = scaleChips.getElementsByTagName('button');
      for (var s = 0; s < sb.length; s++) {
        sb[s].classList.toggle('is-on', sb[s].getAttribute('data-scale') === state.random.scale);
      }
    }
    setHidden($('scaleField'), state.random.mode !== 'scale');
    var d = $('density'), dv = $('ambDensity');
    if (d) { d.value = String(Math.round(state.random.density)); setRangeFill(d); }
    if (dv) { dv.value = String(Math.round(state.random.density)); setRangeFill(dv); }
    setText($('densityOut'), Core.densityLabel(state.random.density));
    setText($('ambDensityOut'), Core.densityLabel(state.random.density));
    var v = Math.round(state.random.vol * 100);
    var rv = $('randomVol');
    if (rv) { rv.value = String(v); setRangeFill(rv); }
    setText($('randomVolOut'), v + '%');
    renderRandomStatus();
  }

  function renderRandomStatus() {
    var el = $('randomStatus');
    if (el) el.classList.toggle('is-live', playing && state.random.on && !allInstrumentsOff());
    var text = '자동 연주가 꺼져 있어요';
    if (state.random.on) {
      if (allInstrumentsOff()) text = '악기를 하나 이상 선택해 주세요';
      else if (!playing) text = '재생을 누르면 연주가 시작돼요';
      else {
        var last = global.FreqRandom.getLastNote();
        text = last ? '연주 중 · ' + last.name + ' · ' + instName(last.instrument)
          : '연주 중 · ' + Core.fmtHz(Core.densityToRate(state.random.density)) + '음/초';
      }
    }
    setText($('randomStatusText'), text);
  }

  function instName(key) {
    for (var i = 0; i < Core.INSTRUMENTS.length; i++) if (Core.INSTRUMENTS[i].key === key) return Core.INSTRUMENTS[i].name;
    return key;
  }

  /* ================= 악기 고르기 (분류별 칩) ================= */
  function instChip(key, compact) {
    var inst = Core.instrumentByKey(key) || { key: key, name: key };
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip chip-inst' + (compact ? ' chip-compact' : '');
    b.setAttribute('data-inst', key);
    if (inst.hint) b.setAttribute('title', inst.hint);
    b.setAttribute('aria-pressed', 'false');
    b.textContent = inst.name;
    return b;
  }

  function buildInstrumentPicker(container, compact) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);

    var quick = document.createElement('div');
    quick.className = 'inst-quick';
    var actions = [
      { key: 'all', label: '전체 켜기' },
      { key: 'basic', label: '기본 3종' },
      { key: 'none', label: '모두 끄기' }
    ];
    for (var a = 0; a < actions.length; a++) {
      var qb = document.createElement('button');
      qb.type = 'button';
      qb.className = 'chip chip-quick';
      qb.setAttribute('data-quick', actions[a].key);
      qb.textContent = actions[a].label;
      quick.appendChild(qb);
    }
    container.appendChild(quick);

    for (var g = 0; g < Core.INSTRUMENT_GROUPS.length; g++) {
      var group = Core.INSTRUMENT_GROUPS[g];
      var list = Core.instrumentsInGroup(group.key);
      var box = document.createElement('div');
      box.className = 'inst-group';

      var head = document.createElement('button');
      head.type = 'button';
      head.className = 'inst-group-head';
      head.setAttribute('data-group', group.key);
      head.setAttribute('aria-pressed', 'false');
      head.setAttribute('aria-label', group.name + ' 악기 모두 켜기/끄기');
      var nm = document.createElement('span');
      nm.className = 'inst-group-name';
      nm.textContent = group.name;
      var cnt = document.createElement('span');
      cnt.className = 'inst-group-count';
      cnt.setAttribute('data-count', group.key);
      cnt.textContent = '0/' + list.length;
      head.appendChild(nm);
      head.appendChild(cnt);
      box.appendChild(head);

      var wrap = document.createElement('div');
      wrap.className = 'chips chips-wrap';
      for (var i = 0; i < list.length; i++) wrap.appendChild(instChip(list[i].key, compact));
      box.appendChild(wrap);
      container.appendChild(box);
    }
  }

  function syncInstrumentChips(container) {
    if (!container || !container.getElementsByTagName) return;
    var btns = container.getElementsByTagName('button');
    var counts = {};
    var i;
    for (i = 0; i < btns.length; i++) {
      var k = btns[i].getAttribute('data-inst');
      if (!k) continue;
      var on = !!state.random.instruments[k];
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      var m = Core.instrumentByKey(k);
      if (m) counts[m.group] = (counts[m.group] || 0) + (on ? 1 : 0);
    }
    for (i = 0; i < btns.length; i++) {
      var g = btns[i].getAttribute('data-group');
      if (!g) continue;
      var all = Core.instrumentsInGroup(g).length;
      var c = counts[g] || 0;
      btns[i].classList.toggle('is-all', all > 0 && c === all);
      btns[i].setAttribute('aria-pressed', all > 0 && c === all ? 'true' : 'false');
    }
    var spans = container.getElementsByTagName('span');
    for (var s = 0; s < spans.length; s++) {
      var cg = spans[s].getAttribute ? spans[s].getAttribute('data-count') : null;
      if (cg) spans[s].textContent = (counts[cg] || 0) + '/' + Core.instrumentsInGroup(cg).length;
    }
  }

  function countSelectedInstruments() {
    var n = 0;
    for (var i = 0; i < Core.INSTRUMENTS.length; i++) {
      if (state.random.instruments[Core.INSTRUMENTS[i].key]) n++;
    }
    return n;
  }

  function setAllInstruments(kind) {
    for (var i = 0; i < Core.INSTRUMENTS.length; i++) {
      var k = Core.INSTRUMENTS[i].key;
      if (kind === 'all') state.random.instruments[k] = true;
      else if (kind === 'basic') state.random.instruments[k] = Core.BASIC_INSTRUMENTS.indexOf(k) !== -1;
      else state.random.instruments[k] = false;
    }
    if (kind !== 'none') state.random.on = true;
  }

  function renderMaster() {
    var v = Math.round(state.master * 100);
    var a = $('ambMaster'), s = $('masterStudio');
    if (a) { a.value = String(v); setRangeFill(a); }
    if (s) { s.value = String(v); setRangeFill(s); }
    setText($('ambMasterOut'), v + '%');
    setText($('masterStudioOut'), v + '%');
  }

  function renderLayers() {
    var list = $('ambientLayers');
    if (!list) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    var rows = [];
    rows.push({
      key: 'osc', icon: '🎚️', name: '좌우 주파수',
      desc: state.osc.sync ? '좌우 같은 ' + Core.fmtHz(state.osc.l) + ' Hz' : 'L ' + Core.fmtHz(state.osc.l) + ' · R ' + Core.fmtHz(state.osc.r) + ' Hz',
      on: state.osc.on
    });
    rows.push({
      key: 'drums', icon: '🥁', name: '드럼',
      desc: state.drums.pattern === 'off' ? '꺼짐' : Core.DRUM_PATTERNS[state.drums.pattern].name + ' · ' + state.drums.bpm + ' BPM',
      on: state.drums.pattern !== 'off'
    });

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var li = document.createElement('li');
      li.className = 'layer-row';
      var ic = document.createElement('span');
      ic.className = 'layer-icon';
      ic.textContent = row.icon;
      var txt = document.createElement('span');
      txt.className = 'layer-text';
      var nm = document.createElement('span');
      nm.className = 'layer-name';
      nm.textContent = row.name;
      var ds = document.createElement('span');
      ds.className = 'layer-desc';
      ds.textContent = row.desc;
      txt.appendChild(nm);
      txt.appendChild(ds);
      var sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'switch';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', row.on ? 'true' : 'false');
      sw.setAttribute('data-layer', row.key);
      sw.setAttribute('aria-label', row.name + ' 켜기/끄기');
      li.appendChild(ic);
      li.appendChild(txt);
      li.appendChild(sw);
      list.appendChild(li);
    }

    var pick = $('ambPick');
    if (pick && !pick.firstChild) buildInstrumentPicker(pick, true);
    syncInstrumentChips(pick);
    setHidden(pick, !instPickerOpen);
    var toggle = $('ambInstToggle');
    if (toggle) toggle.setAttribute('aria-expanded', instPickerOpen ? 'true' : 'false');
    setText($('ambInstCount'), countSelectedInstruments() + '/' + Core.INSTRUMENTS.length);
  }

  function renderPresets() {
    var grid = $('presetGrid');
    if (!grid) return;
    while (grid.firstChild) grid.removeChild(grid.firstChild);
    for (var i = 0; i < Core.AMBIENT_PRESETS.length; i++) {
      var p = Core.AMBIENT_PRESETS[i];
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'preset-card' + (state.presetId === p.id ? ' is-active' : '');
      card.setAttribute('data-preset', p.id);
      var em = document.createElement('span');
      em.className = 'preset-emoji';
      em.textContent = p.emoji;
      var nm = document.createElement('span');
      nm.className = 'preset-name';
      nm.textContent = p.name;
      var mt = document.createElement('span');
      mt.className = 'preset-meta';
      mt.textContent = p.sub;
      card.appendChild(em);
      card.appendChild(nm);
      card.appendChild(mt);
      grid.appendChild(card);
    }
  }

  function renderTimer() {
    var chips = $('timerChips');
    if (chips && chips.getElementsByTagName) {
      var btns = chips.getElementsByTagName('button');
      for (var i = 0; i < btns.length; i++) {
        var m = parseInt(btns[i].getAttribute('data-min'), 10);
        btns[i].classList.toggle('is-on', (m || 0) === (timer.minutes || 0));
      }
    }
    var meta = $('timerMeta');
    var fill = $('timerFill');
    var sceneTimer = $('sceneTimer');

    if (timer.endAt && timer.minutes > 0) {
      var remain = Math.max(0, timer.endAt - Date.now());
      setText(meta, formatRemain(remain) + ' 남음');
      setText(sceneTimer, timer.minutes + '분 후 정지');
      setHidden(sceneTimer, false);
      if (fill) fill.style.width = Math.max(0, Math.min(100, (remain / (timer.minutes * 60000)) * 100)) + '%';
    } else {
      setText(meta, timer.minutes > 0 ? timer.minutes + '분 · 재생 시 시작' : '꺼짐');
      setHidden(sceneTimer, true);
      if (fill) fill.style.width = '0%';
    }
  }

  function formatRemain(ms) {
    var total = Math.ceil(ms / 1000);
    var m = Math.floor(total / 60);
    var s = total % 60;
    if (m <= 0) return s + '초';
    if (s === 0) return m + '분';
    return m + '분 ' + (s < 10 ? '0' + s : s) + '초';
  }

  function updateSeqCells() {
    var rows = $('seqRows');
    if (!rows || !rows.getElementsByTagName) return;
    var btns = rows.getElementsByTagName('button');
    for (var i = 0; i < btns.length; i++) {
      var inst = btns[i].getAttribute('data-inst');
      var step = parseInt(btns[i].getAttribute('data-step'), 10);
      if (!inst || isNaN(step)) continue;
      var on = state.drums.steps[inst] && state.drums.steps[inst][step] > 0;
      btns[i].classList.toggle('is-on', !!on);
    }
  }

  function renderAll() {
    renderMode();
    renderTransport();
    renderScene();
    renderFreq();
    renderSync();
    renderVolumes();
    renderWave();
    renderPiano();
    renderDrums();
    renderRandom();
    renderMaster();
    renderLayers();
    renderPresets();
    renderTimer();
  }

  /* ================= 타이머 ================= */
  function startTimer(minutes, keepState) {
    if (timer.tick) { global.clearInterval(timer.tick); timer.tick = null; }
    timer.minutes = minutes;
    timer.total = minutes * 60000;
    if (!minutes) {
      timer.endAt = 0;
      state.timer = 0;
      renderTimer();
      queueSave();
      return;
    }
    timer.endAt = Date.now() + minutes * 60000;
    state.timer = minutes;
    timer.tick = global.setInterval(function () {
      if (!timer.endAt) return;
      if (Date.now() >= timer.endAt) {
        endSleep();
      } else {
        renderTimer();
      }
    }, 500);
    renderTimer();
    queueSave();
    if (!keepState) toast(minutes + '분 뒤 소리가 멈춰요');
  }

  function endSleep() {
    if (timer.tick) { global.clearInterval(timer.tick); timer.tick = null; }
    timer.minutes = 0; timer.endAt = 0; state.timer = 0;
    renderTimer();
    if (playing) {
      var tok = ++sleepToken;
      global.FreqAudio.fadeOut(5, function () {
        if (tok !== sleepToken) return;
        stopPlaying(true);
      });
      toast('수면 타이머 · 5초 뒤 소리가 멈춰요');
    } else {
      toast('수면 타이머가 끝났어요');
    }
    queueSave();
  }

  /* ================= 프리셋 적용 ================= */
  function applyPreset(preset) {
    if (!preset) return;
    var wasMode = state.mode;
    state = Core.applyPresetToState(Core.defaultState(), preset);
    state.mode = wasMode;
    state.playing = false;
    renderAll();
    if (!playing) startPlaying(); else applyAudio();
    if (state.timer) startTimer(state.timer, true);
    else if (timer.tick) { global.clearInterval(timer.tick); timer.tick = null; timer.endAt = 0; }
    renderTimer();
    queueSave();
  }

  /* ================= 이벤트 배선 ================= */
  function bindTransport() {
    on($('btnTransport'), 'click', toggleTransport);
    on($('ambientPlay'), 'click', toggleTransport);
    on($('audioHintClose'), 'click', function () {
      hideHint();
      hintDismissed = true;
      Core.saveJSON(Core.STORE_KEYS.hint, true);
    });
  }

  function hideHint() {
    var h = $('audioHint');
    if (h) h.hidden = true;
  }

  function bindMode() {
    on($('tabAmbient'), 'click', function () { state.mode = 'ambient'; renderMode(); queueSave(); });
    on($('tabStudio'), 'click', function () { state.mode = 'studio'; renderMode(); queueSave(); });
  }

  function setFreqL(v, fromSlider) {
    var f = Core.clamp(parseFloat(v), Core.MIN_FREQ, Core.MAX_FREQ);
    if (state.osc.sync) { state.osc.l = f; state.osc.r = f; }
    else state.osc.l = f;
    global.FreqOsc.setFrequencies(state.osc.l, state.osc.r);
    renderFreq();
    queueSave();
  }

  function setFreqR(v) {
    if (state.osc.sync) return;
    state.osc.r = Core.clamp(parseFloat(v), Core.MIN_FREQ, Core.MAX_FREQ);
    global.FreqOsc.setFrequencies(state.osc.l, state.osc.r);
    renderFreq();
    queueSave();
  }

  function bindFreq() {
    var inL = $('freqL'), inR = $('freqR');
    on(inL, 'input', function () { setFreqL(Core.parseFreq(inL.value, state.osc.l)); });
    on(inL, 'change', function () { inL.value = Core.fmtInput(state.osc.l); });
    on(inL, 'blur', function () { inL.value = Core.fmtInput(state.osc.l); });
    on(inR, 'input', function () { setFreqR(Core.parseFreq(inR.value, state.osc.r)); });
    on(inR, 'change', function () { inR.value = Core.fmtInput(state.osc.r); });
    on(inR, 'blur', function () { inR.value = Core.fmtInput(state.osc.r); });

    var sL = $('sliderL'), sR = $('sliderR');
    on(sL, 'input', function () {
      var f = Core.round1(Core.sliderToFreq(parseFloat(sL.value)));
      setFreqL(f, true);
      setRangeFill(sL);
    });
    on(sR, 'input', function () {
      if (sR.disabled) return;
      var f = Core.round1(Core.sliderToFreq(parseFloat(sR.value)));
      setFreqR(f);
      setRangeFill(sR);
    });

    on($('syncToggle'), 'click', function () {
      state.osc.sync = !state.osc.sync;
      if (state.osc.sync) state.osc.r = state.osc.l;
      global.FreqOsc.setSync(state.osc.sync);
      global.FreqOsc.setFrequencies(state.osc.l, state.osc.r);
      renderFreq();
      renderSync();
      renderLayers();
      renderPresets();
      renderTransport();
      queueSave();
      toast(state.osc.sync ? '좌우를 같은 주파수로 맞췄어요' : '좌우를 따로 조절할 수 있어요');
    });

    var wave = $('waveGroup');
    on(wave, 'click', function (e) {
      var t = e.target;
      while (t && t !== wave && !(t.getAttribute && t.getAttribute('data-wave'))) t = t.parentNode;
      if (!t || t === wave) return;
      var w = t.getAttribute('data-wave');
      state.osc.wave = w;
      global.FreqOsc.setWave(w);
      renderWave();
      queueSave();
    });

    var beats = $('beatChips');
    on(beats, 'click', function (e) {
      var t = e.target;
      while (t && t !== beats && !(t.getAttribute && t.getAttribute('data-beat'))) t = t.parentNode;
      if (!t || t === beats) return;
      var diff = parseFloat(t.getAttribute('data-beat'));
      state.osc.sync = false;
      state.osc.r = Core.clamp(Core.round1(state.osc.l + diff), Core.MIN_FREQ, Core.MAX_FREQ);
      global.FreqOsc.setSync(false);
      global.FreqOsc.setFrequencies(state.osc.l, state.osc.r);
      renderFreq();
      renderSync();
      renderPresets();
      queueSave();
    });

    on($('volL'), 'input', function () {
      state.osc.volL = Core.clamp(parseFloat($('volL').value) / 100, 0, 1);
      global.FreqOsc.setVolumes(state.osc.volL, state.osc.volR);
      setText($('volLOut'), Math.round(state.osc.volL * 100) + '%');
      setRangeFill($('volL'));
      queueSave();
    });
    on($('volR'), 'input', function () {
      state.osc.volR = Core.clamp(parseFloat($('volR').value) / 100, 0, 1);
      global.FreqOsc.setVolumes(state.osc.volL, state.osc.volR);
      setText($('volROut'), Math.round(state.osc.volR * 100) + '%');
      setRangeFill($('volR'));
      queueSave();
    });
  }

  function bindMaster() {
    var a = $('ambMaster'), s = $('masterStudio');
    function upd(src) {
      state.master = Core.clamp(parseFloat(src.value) / 100, 0, 1);
      global.FreqAudio.setMaster(state.master);
      renderMaster();
      queueSave();
    }
    on(a, 'input', function () { upd(a); });
    on(s, 'input', function () { upd(s); });
  }

  function bindPresets() {
    on($('presetGrid'), 'click', function (e) {
      var t = e.target;
      while (t && t.id !== 'presetGrid' && !(t.getAttribute && t.getAttribute('data-preset'))) t = t.parentNode;
      if (!t || t.id === 'presetGrid') return;
      var id = t.getAttribute('data-preset');
      var p = Core.presetById(id);
      if (p) {
        applyPreset(p);
        if (global.navigator && global.navigator.vibrate) { try { global.navigator.vibrate(6); } catch (err) { } }
      }
    });
  }

  function bindTimer() {
    on($('timerChips'), 'click', function (e) {
      var t = e.target;
      while (t && t.id !== 'timerChips' && !(t.getAttribute && t.getAttribute('data-min'))) t = t.parentNode;
      if (!t || t.id === 'timerChips') return;
      var m = parseInt(t.getAttribute('data-min'), 10) || 0;
      startTimer(m);
    });
  }

  function bindLayers() {
    on($('ambInstToggle'), 'click', function () {
      instPickerOpen = !instPickerOpen;
      renderLayers();
    });
    on($('ambientLayers'), 'click', function (e) {
      var t = e.target;
      while (t && t.id !== 'ambientLayers' && !(t.getAttribute && t.getAttribute('data-layer'))) t = t.parentNode;
      if (!t || t.id === 'ambientLayers') return;
      var key = t.getAttribute('data-layer');
      if (key === 'osc') state.osc.on = !state.osc.on;
      else if (key === 'drums') {
        if (state.drums.pattern === 'off') {
          state.drums.pattern = 'lofi';
          state.drums.steps = Core.cloneSteps('lofi');
          state.drums.bpm = Core.DRUM_PATTERNS.lofi.bpm;
        } else {
          state.drums.pattern = 'off';
          global.FreqDrums.stop();
          clearPlayhead();
        }
      } else if (key.indexOf('inst:') === 0) {
        var k = key.slice(5);
        state.random.instruments[k] = !state.random.instruments[k];
        if (state.random.instruments[k] && !state.random.on) state.random.on = true;
      }
      renderAll();
      applyAudio();
      queueSave();
    });
  }

  function bindPiano() {
    on($('octDown'), 'click', function () {
      state.piano.octave = Core.clamp(state.piano.octave - 1, 2, 6);
      buildKeyboard();
      renderPiano();
      queueSave();
    });
    on($('octUp'), 'click', function () {
      state.piano.octave = Core.clamp(state.piano.octave + 1, 2, 6);
      buildKeyboard();
      renderPiano();
      queueSave();
    });

    on($('arpToggle'), 'click', function () {
      state.piano.arp = !state.piano.arp;
      renderPiano();
      if (state.piano.arp) {
        if (!playing) startPlaying(); else applyAudio();
        toast('아르페지오 ' + (state.piano.arp ? '시작' : '정지'));
      } else {
        global.FreqPiano.stopArp();
      }
      queueSave();
    });

    on($('arpProg'), 'change', function () {
      state.piano.prog = $('arpProg').value;
      applyAudio();
      queueSave();
    });
    on($('arpPattern'), 'change', function () {
      state.piano.pattern = $('arpPattern').value;
      applyAudio();
      queueSave();
    });
    var rateGroup = $('arpRateGroup');
    on(rateGroup, 'click', function (e) {
      var t = e.target;
      while (t && t !== rateGroup && !(t.getAttribute && t.getAttribute('data-rate'))) t = t.parentNode;
      if (!t || t === rateGroup) return;
      state.piano.rate = parseInt(t.getAttribute('data-rate'), 10);
      renderPiano();
      applyAudio();
      queueSave();
    });
    on($('pianoVol'), 'input', function () {
      state.piano.vol = Core.clamp(parseFloat($('pianoVol').value) / 100, 0, 1);
      global.FreqPiano.setVolume(state.piano.vol);
      setText($('pianoVolOut'), Math.round(state.piano.vol * 100) + '%');
      setRangeFill($('pianoVol'));
      queueSave();
    });
    on($('arpVol'), 'input', function () {
      state.piano.arpVol = Core.clamp(parseFloat($('arpVol').value) / 100, 0, 1);
      setText($('arpVolOut'), Math.round(state.piano.arpVol * 100) + '%');
      setRangeFill($('arpVol'));
      applyAudio();
      queueSave();
    });
  }

  var KEY_OFFSETS = {
    'a': 0, 'w': 1, 's': 2, 'e': 3, 'd': 4, 'f': 5, 't': 6,
    'g': 7, 'y': 8, 'h': 9, 'u': 10, 'j': 11, 'k': 12, 'o': 13, 'l': 14, 'p': 15
  };

  function bindKeyboardShortcuts() {
    if (!document.addEventListener) return;
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;
      if (e.repeat) return;
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        toggleTransport();
        return;
      }
      var ch = (e.key || '').toLowerCase();
      if (KEY_OFFSETS.hasOwnProperty(ch)) {
        var midi = 12 * (state.piano.octave + 1) + KEY_OFFSETS[ch];
        pressMidi(midi, null);
      }
    });
  }

  function bindDrums() {
    var chips = $('drumPatternChips');
    on(chips, 'click', function (e) {
      var t = e.target;
      while (t && t !== chips && !(t.getAttribute && t.getAttribute('data-pattern'))) t = t.parentNode;
      if (!t || t === chips) return;
      var key = t.getAttribute('data-pattern');
      if (!Core.DRUM_PATTERNS[key]) return;
      state.drums.pattern = key;
      state.drums.bpm = Core.DRUM_PATTERNS[key].bpm;
      state.drums.steps = Core.cloneSteps(key);
      global.FreqDrums.setPattern(key);
      global.FreqDrums.setVolume(state.drums.vol);
      if (key === 'off') { global.FreqDrums.stop(); clearPlayhead(); }
      else if (playing) { if (!global.FreqDrums.isOn()) global.FreqDrums.start(); }
      renderDrums();
      renderLayers();
      queueSave();
    });

    on($('bpm'), 'input', function () {
      state.drums.bpm = Core.clamp(Math.round(parseFloat($('bpm').value)), 50, 160);
      global.FreqDrums.setBpm(state.drums.bpm);
      setText($('bpmOut'), state.drums.bpm + ' BPM');
      setText($('drumMeta'), Core.DRUM_PATTERNS[state.drums.pattern].name + ' · ' + state.drums.bpm + ' BPM');
      setRangeFill($('bpm'));
      if (state.piano.arp) global.FreqPiano.setArpConfig({ tempo: state.drums.bpm });
      queueSave();
    });

    on($('drumVol'), 'input', function () {
      state.drums.vol = Core.clamp(parseFloat($('drumVol').value) / 100, 0, 1);
      global.FreqDrums.setVolume(state.drums.vol);
      setText($('drumVolOut'), Math.round(state.drums.vol * 100) + '%');
      setRangeFill($('drumVol'));
      queueSave();
    });

    on($('seqRows'), 'click', function (e) {
      var t = e.target;
      while (t && t.id !== 'seqRows' && !(t.getAttribute && t.getAttribute('data-step'))) t = t.parentNode;
      if (!t || t.id === 'seqRows') return;
      var inst = t.getAttribute('data-inst');
      var step = parseInt(t.getAttribute('data-step'), 10);
      if (!inst || isNaN(step)) return;
      if (state.drums.pattern === 'off') {
        state.drums.pattern = 'lofi';
        state.drums.bpm = Core.DRUM_PATTERNS.lofi.bpm;
        global.FreqDrums.setPattern('lofi');
        global.FreqDrums.setSteps(state.drums.steps);
        global.FreqDrums.setVolume(state.drums.vol);
        renderDrums();
        renderLayers();
      }
      state.drums.steps[inst][step] = state.drums.steps[inst][step] > 0 ? 0 : 0.85;
      global.FreqDrums.toggleStep(inst, step, state.drums.steps[inst][step] > 0);
      updateSeqCells();
      if (playing && !global.FreqDrums.isOn() && state.drums.pattern !== 'off') global.FreqDrums.start();
      queueSave();
    });

    global.FreqDrums.setStepListener(function (step, time) {
      var delay = Math.max(0, (time - global.FreqAudio.now()) * 1000);
      global.setTimeout(function () {
        var rows = $('seqRows');
        if (!rows || !rows.getElementsByTagName) return;
        var btns = rows.getElementsByTagName('button');
        for (var i = 0; i < btns.length; i++) {
          var st = parseInt(btns[i].getAttribute('data-step'), 10);
          btns[i].classList.toggle('is-playing', st === step);
        }
      }, delay);
    });
  }

  function bindInstrumentPicker(containerId) {
    var box = $(containerId);
    if (!box) return;
    on(box, 'click', function (e) {
      var t = e.target;
      while (t && t !== box && !(t.getAttribute && (t.getAttribute('data-inst') || t.getAttribute('data-quick') || t.getAttribute('data-group')))) t = t.parentNode;
      if (!t || t === box) return;
      var quick = t.getAttribute('data-quick');
      var group = t.getAttribute('data-group');
      var key = t.getAttribute('data-inst');
      var previewKey = null;

      if (quick) {
        setAllInstruments(quick);
        if (quick !== 'none') {
          var first = Core.BASIC_INSTRUMENTS;
          previewKey = quick === 'basic' ? first[0] : Core.INSTRUMENTS[0].key;
        }
      } else if (group) {
        var list = Core.instrumentsInGroup(group);
        var everyOn = list.length > 0;
        var i;
        for (i = 0; i < list.length; i++) {
          if (!state.random.instruments[list[i].key]) everyOn = false;
        }
        for (i = 0; i < list.length; i++) state.random.instruments[list[i].key] = !everyOn;
        if (!everyOn) {
          state.random.on = true;
          previewKey = list.length ? list[0].key : null;
        }
      } else if (key) {
        state.random.instruments[key] = !state.random.instruments[key];
        if (state.random.instruments[key]) {
          if (!state.random.on) state.random.on = true;
          previewKey = key;
        }
      }

      /* 켜는 악기는 바로 한 음 들려 준다 */
      if (previewKey && global.FreqRandom && global.FreqAudio.available()) {
        try { global.FreqRandom.preview(previewKey); } catch (err) { /* 무시 */ }
      }

      renderRandom();
      renderLayers();
      applyAudio();
      queueSave();
    });
  }

  function bindRandom() {
    setPressed($('randomToggle'), !!state.random.on);
    on($('randomToggle'), 'click', function () {
      state.random.on = !state.random.on;
      renderRandom();
      renderLayers();
      if (state.random.on && allInstrumentsOff()) {
        state.random.instruments.piano = true;
        renderRandom();
        renderLayers();
        toast('피아노를 켜고 자동 연주를 시작해요');
      }
      if (state.random.on && !playing) startPlaying();
      applyAudio();
      queueSave();
    });

    var modeGroup = $('randomModeGroup');
    on(modeGroup, 'click', function (e) {
      var t = e.target;
      while (t && t !== modeGroup && !(t.getAttribute && t.getAttribute('data-rmode'))) t = t.parentNode;
      if (!t || t === modeGroup) return;
      state.random.mode = t.getAttribute('data-rmode');
      renderRandom();
      applyAudio();
      queueSave();
    });

    var scaleChips = $('scaleChips');
    on(scaleChips, 'click', function (e) {
      var t = e.target;
      while (t && t !== scaleChips && !(t.getAttribute && t.getAttribute('data-scale'))) t = t.parentNode;
      if (!t || t === scaleChips) return;
      state.random.scale = t.getAttribute('data-scale');
      renderRandom();
      applyAudio();
      queueSave();
    });

    on($('density'), 'input', function () {
      state.random.density = Core.clamp(parseFloat($('density').value), 0, 100);
      global.FreqRandom.setConfig({ density: state.random.density });
      setText($('densityOut'), Core.densityLabel(state.random.density));
      if ($('ambDensity')) { $('ambDensity').value = String(Math.round(state.random.density)); setRangeFill($('ambDensity')); }
      setText($('ambDensityOut'), Core.densityLabel(state.random.density));
      setRangeFill($('density'));
      queueSave();
    });
    on($('ambDensity'), 'input', function () {
      state.random.density = Core.clamp(parseFloat($('ambDensity').value), 0, 100);
      global.FreqRandom.setConfig({ density: state.random.density });
      setText($('ambDensityOut'), Core.densityLabel(state.random.density));
      if ($('density')) { $('density').value = String(Math.round(state.random.density)); setRangeFill($('density')); }
      setText($('densityOut'), Core.densityLabel(state.random.density));
      setRangeFill($('ambDensity'));
      queueSave();
    });

    on($('randomVol'), 'input', function () {
      state.random.vol = Core.clamp(parseFloat($('randomVol').value) / 100, 0, 1);
      global.FreqRandom.setConfig({ vol: state.random.vol });
      setText($('randomVolOut'), Math.round(state.random.vol * 100) + '%');
      setRangeFill($('randomVol'));
      queueSave();
    });

    global.FreqRandom.setNoteListener(function (note) {
      renderRandomStatus();
      var el = findKeyElement(note.midi);
      if (el) flashKey(el, note.midi);
    });
  }

  function bindSheet() {
    on($('btnPresets'), 'click', openSheet);
    on($('sheetClose'), 'click', closeSheet);
    on($('sheetBackdrop'), 'click', closeSheet);
    on($('presetSave'), 'click', saveUserPreset);
    on($('presetName'), 'keydown', function (e) {
      if (e.key === 'Enter') saveUserPreset();
    });
    on($('presetList'), 'click', function (e) {
      var t = e.target;
      while (t && t.id !== 'presetList' && !(t.getAttribute && (t.getAttribute('data-load') || t.getAttribute('data-del')))) t = t.parentNode;
      if (!t || t.id === 'presetList') return;
      var loadId = t.getAttribute('data-load');
      var delId = t.getAttribute('data-del');
      if (loadId) loadUserPreset(loadId);
      if (delId) deleteUserPreset(delId);
    });
    if (document.addEventListener) {
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && $('presetSheet') && !$('presetSheet').hidden) closeSheet();
      });
    }
  }

  function userPresets() {
    var list = Core.loadJSON(Core.STORE_KEYS.presets, []);
    return Array.isArray(list) ? list : [];
  }

  function openSheet() {
    renderPresetList();
    var sheet = $('presetSheet');
    if (sheet) sheet.hidden = false;
    var input = $('presetName');
    if (input) { input.value = ''; if (input.focus) input.focus(); }
    setHidden($('sheetStatus'), true);
  }

  var sheetStatusTimer = null;
  function showSheetStatus(msg) {
    var el = $('sheetStatus');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (sheetStatusTimer) global.clearTimeout(sheetStatusTimer);
    sheetStatusTimer = global.setTimeout(function () { el.hidden = true; }, 2600);
  }

  function closeSheet() {
    var sheet = $('presetSheet');
    if (sheet) sheet.hidden = true;
    var opener = $('btnPresets');
    if (opener && opener.focus) opener.focus();
  }

  function renderPresetList() {
    var list = $('presetList');
    if (!list) return;
    var items = userPresets();
    while (list.firstChild) list.removeChild(list.firstChild);
    setHidden($('presetEmpty'), items.length > 0);
    for (var i = 0; i < items.length; i++) {
      (function (item) {
        var li = document.createElement('li');
        li.className = 'preset-item';
        var main = document.createElement('span');
        main.className = 'preset-item-main';
        var nm = document.createElement('span');
        nm.className = 'preset-item-name';
        nm.textContent = item.name;
        var mt = document.createElement('span');
        mt.className = 'preset-item-meta';
        mt.textContent = describeSnapshot(item.snapshot);
        main.appendChild(nm);
        main.appendChild(mt);
        var load = document.createElement('button');
        load.type = 'button';
        load.className = 'preset-load';
        load.setAttribute('data-load', item.id);
        load.textContent = '불러오기';
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'preset-del';
        del.setAttribute('data-del', item.id);
        del.setAttribute('aria-label', item.name + ' 삭제');
        del.textContent = '삭제';
        li.appendChild(main);
        li.appendChild(load);
        li.appendChild(del);
        list.appendChild(li);
      })(items[i]);
    }
  }

  function describeSnapshot(snap) {
    if (!snap || !snap.osc) return '';
    var beat = Core.beatOf(snap.osc.l, snap.osc.r);
    var band = Core.bandFor(beat);
    var bits = [Core.fmtHz(beat) + ' Hz', band.name];
    if (snap.drums && snap.drums.pattern !== 'off') bits.push(Core.DRUM_PATTERNS[snap.drums.pattern].name);
    return bits.join(' · ');
  }

  function saveUserPreset() {
    var input = $('presetName');
    var name = input ? input.value.replace(/^\s+|\s+$/g, '') : '';
    if (!name) {
      name = state.presetName || '내 사운드';
    }
    if (name.length > 24) name = name.slice(0, 24);
    var items = userPresets();
    var entry = {
      id: 'u' + Date.now().toString(36) + Math.floor(Math.random() * 900 + 100).toString(36),
      name: name,
      createdAt: new Date().toISOString(),
      snapshot: Core.snapshot(state)
    };
    items.unshift(entry);
    if (items.length > 40) items = items.slice(0, 40);
    Core.saveJSON(Core.STORE_KEYS.presets, items);
    if (input) input.value = '';
    renderPresetList();
    showSheetStatus('저장했어요 · “' + name + '”');
  }

  function loadUserPreset(id) {
    var items = userPresets();
    var found = null;
    for (var i = 0; i < items.length; i++) if (items[i].id === id) found = items[i];
    if (!found) return;
    var wasMode = state.mode;
    state = Core.mergeState(Core.defaultState(), found.snapshot);
    state.mode = wasMode;
    state.presetName = found.name;
    state.presetId = null;
    renderAll();
    if (!playing) startPlaying(); else applyAudio();
    closeSheet();
    toast('“' + found.name + '” 프리셋을 불러왔어요');
    queueSave();
  }

  function deleteUserPreset(id) {
    var items = userPresets().filter(function (x) { return x.id !== id; });
    Core.saveJSON(Core.STORE_KEYS.presets, items);
    renderPresetList();
    showSheetStatus('프리셋을 삭제했어요');
  }

  /* ================= 피아노 건반 ================= */
  function buildKeyboard() {
    var white = $('keysWhite');
    var black = $('keysBlack');
    if (!white || !black) return;
    while (white.firstChild) white.removeChild(white.firstChild);
    while (black.firstChild) black.removeChild(black.firstChild);
    keys = [];

    var start = 12 * (state.piano.octave + 1); // C(octave)
    var whiteSteps = [0, 2, 4, 5, 7, 9, 11];
    var WHITE_COUNT = 15;
    var w = 0;
    for (var o = 0; o < 2; o++) {
      for (var i = 0; i < whiteSteps.length; i++) {
        addWhite(start + o * 12 + whiteSteps[i], w);
        w++;
      }
    }
    addWhite(start + 24, w); // 마지막 C

    var blackOffsets = [{ w: 0, pc: 1 }, { w: 1, pc: 3 }, { w: 3, pc: 6 }, { w: 4, pc: 8 }, { w: 5, pc: 10 }];
    var whiteW = 100 / WHITE_COUNT;
    var blackW = whiteW * 0.62;
    for (var o2 = 0; o2 < 2; o2++) {
      for (var b = 0; b < blackOffsets.length; b++) {
        var midi = start + o2 * 12 + blackOffsets[b].pc;
        var left = (o2 * 7 + blackOffsets[b].w + 1) * whiteW - blackW / 2;
        addBlack(midi, left, blackW);
      }
    }

    function addWhite(midi, index) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-white';
      btn.setAttribute('data-midi', String(midi));
      btn.setAttribute('aria-label', Core.noteName(midi) + ' 연주');
      var label = document.createElement('span');
      label.className = 'key-label';
      var pc = ((midi % 12) + 12) % 12;
      label.textContent = pc === 0 ? Core.noteName(midi) : '';
      btn.appendChild(label);
      white.appendChild(btn);
      keys.push({ midi: midi, el: btn });
    }

    function addBlack(midi, left, width) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-black';
      btn.setAttribute('data-midi', String(midi));
      btn.setAttribute('aria-label', Core.noteName(midi) + ' 연주');
      if (btn.style) {
        btn.style.left = left + '%';
        btn.style.width = width + '%';
      }
      black.appendChild(btn);
      keys.push({ midi: midi, el: btn });
    }

    bindKeyPointer();
  }

  function findKeyElement(midi) {
    for (var i = 0; i < keys.length; i++) if (keys[i].midi === midi) return keys[i].el;
    return null;
  }

  function flashKey(el, midi) {
    if (!el || !el.classList) return;
    el.classList.add('is-down');
    global.setTimeout(function () {
      if (!pressedKeys[midi]) el.classList.remove('is-down');
    }, 180);
  }

  function pressMidi(midi, el) {
    if (!global.FreqAudio.available()) return;
    if (!playing) startPlaying();
    global.FreqPiano.play(midi, global.FreqAudio.now() + 0.005, 0.85, 1);
    pressedKeys[midi] = true;
    var target = el || findKeyElement(midi);
    if (target && target.classList) target.classList.add('is-down');
  }

  function releaseMidi(midi, el) {
    delete pressedKeys[midi];
    var target = el || findKeyElement(midi);
    if (target && target.classList) target.classList.remove('is-down');
  }

  function midiFromTarget(target) {
    if (!target) return null;
    var t = target;
    while (t && !(t.getAttribute && t.getAttribute('data-midi'))) t = t.parentNode;
    if (!t) return null;
    var m = parseInt(t.getAttribute('data-midi'), 10);
    return isNaN(m) ? null : m;
  }

  function bindKeyPointer() {
    var kb = $('keyboard');
    if (!kb) return;
    on(kb, 'pointerdown', function (e) {
      var midi = midiFromTarget(e.target);
      if (midi == null) return;
      if (kb.setPointerCapture && e.pointerId != null) { try { kb.setPointerCapture(e.pointerId); } catch (err) { } }
      releaseAllPressed();
      dragPointer = e.pointerId;
      pressMidi(midi, null);
      if (e.preventDefault) e.preventDefault();
    });
    on(kb, 'pointermove', function (e) {
      if (dragPointer == null || e.pointerId !== dragPointer) return;
      var el = document.elementFromPoint ? document.elementFromPoint(e.clientX, e.clientY) : null;
      var midi = midiFromTarget(el);
      if (midi == null) return;
      if (pressedKeys[midi]) return;
      releaseAllPressed();
      pressMidi(midi, null);
    });
    on(kb, 'pointerup', function (e) { dragPointer = null; releaseAllPressed(); });
    on(kb, 'pointercancel', function () { dragPointer = null; releaseAllPressed(); });
    on(kb, 'pointerleave', function () { dragPointer = null; releaseAllPressed(); });
  }

  function releaseAllPressed() {
    for (var k in pressedKeys) {
      if (pressedKeys.hasOwnProperty(k)) {
        var el = findKeyElement(parseInt(k, 10));
        if (el && el.classList) el.classList.remove('is-down');
      }
    }
    pressedKeys = {};
  }

  /* ================= 시퀀서 DOM ================= */
  function buildSeq() {
    var rows = $('seqRows');
    var ruler = $('seqRuler');
    if (!rows) return;
    while (rows.firstChild) rows.removeChild(rows.firstChild);
    if (ruler) {
      while (ruler.firstChild) ruler.removeChild(ruler.firstChild);
      for (var r = 0; r < 16; r++) {
        var num = document.createElement('span');
        num.textContent = String(r + 1);
        if (r % 4 === 0) num.className = 'is-accent';
        ruler.appendChild(num);
      }
    }

    for (var i = 0; i < Core.DRUM_INSTRUMENTS.length; i++) {
      var inst = Core.DRUM_INSTRUMENTS[i];
      var group = document.createElement('div');
      group.className = 'seq-group';
      group.setAttribute('data-inst', inst.key);
      var label = document.createElement('div');
      label.className = 'seq-label';
      var dot = document.createElement('span');
      dot.className = 'seq-dot';
      var nm = document.createElement('span');
      nm.textContent = inst.name;
      label.appendChild(dot);
      label.appendChild(nm);
      var row = document.createElement('div');
      row.className = 'seq-row';
      for (var s = 0; s < 16; s++) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'step' + (s % 4 === 0 ? ' is-accent' : '');
        btn.setAttribute('data-inst', inst.key);
        btn.setAttribute('data-step', String(s));
        btn.setAttribute('aria-label', inst.name + ' ' + (s + 1) + '번 스텝');
        row.appendChild(btn);
      }
      group.appendChild(label);
      group.appendChild(row);
      rows.appendChild(group);
    }
    updateSeqCells();
  }

  /* ================= 시작 ================= */
  function bindAudioUnlock() {
    if (!document.addEventListener) return;
    var handler = function () {
      if (!playing) global.FreqAudio.ensure();
      document.removeEventListener('pointerdown', handler);
    };
    document.addEventListener('pointerdown', handler);
  }

  function boot() {
    bindTransport();
    bindMode();
    bindFreq();
    bindMaster();
    bindPresets();
    bindTimer();
    bindLayers();
    bindPiano();
    bindDrums();
    bindRandom();
    bindInstrumentPicker('instChips');
    bindInstrumentPicker('ambPick');
    bindSheet();
    bindKeyboardShortcuts();
    bindAudioUnlock();

    buildKeyboard();
    buildSeq();
    buildInstrumentPicker($('instChips'), false);

    try {
      var q = (typeof location !== 'undefined' && location.search) ? location.search : '';
      var m = /[?&]mode=(ambient|studio)/.exec(q);
      if (m) state.mode = m[1];
    } catch (e) { /* 주소 파라미터 없음 */ }

    renderAll();

    if (hintDismissed) hideHint();

    global.FreqAudio.setMaster(state.master, false);
    global.FreqPiano.setVolume(state.piano.vol);

    global.FreqPiano.setNoteListener(function (note) {
      var el = findKeyElement(note.midi);
      if (el) flashKey(el, note.midi);
    });

    /* 시각화 연결 */
    if (global.FreqViz) {
      global.FreqViz.create($('scope'), {
        meterL: $('meterL'), meterR: $('meterR'), labels: true
      });
      global.FreqViz.create($('ambientScope'), { mini: true });
    }

    /* 서비스워커 */
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      var isSecure = (typeof location !== 'undefined') && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
      if (isSecure) {
        try {
          navigator.serviceWorker.register('./sw.js').catch(function () { });
        } catch (e) { /* 무시 */ }
      }
    }

    /* 창 닫기/숨김 시 상태 저장 */
    if (global.addEventListener) {
      global.addEventListener('pagehide', function () {
        Core.saveJSON(Core.STORE_KEYS.state, {
          mode: state.mode, master: state.master, timer: 0,
          presetId: state.presetId, presetName: state.presetName,
          osc: state.osc, piano: state.piano, drums: state.drums, random: state.random
        });
      });
    }

    global.FreqStudio = {
      state: function () { return state; },
      isPlaying: function () { return playing; },
      startPlaying: startPlaying,
      stopPlaying: stopPlaying,
      toggleTransport: toggleTransport,
      applyPreset: applyPreset,
      applyAudio: applyAudio,
      renderAll: renderAll,
      _setState: function (s) { state = s; },
      _timer: timer
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : this);
