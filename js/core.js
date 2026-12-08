/* ============================================================
   core.js — 순수 로직: 주파수/음계/비트 계산, 프리셋, 패턴, 저장
   브라우저와 테스트(QuickJS/V8) 양쪽에서 동작하도록 DOM 미사용
   ============================================================ */
(function (global) {
  'use strict';

  var VERSION = '1.1.0';

  var MIN_SLIDER_FREQ = 20;
  var MAX_SLIDER_FREQ = 2000;
  var MIN_FREQ = 20;
  var MAX_FREQ = 20000;

  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  var SCALES = {
    pentatonic: { name: '펜타토닉', degrees: [0, 2, 4, 7, 9] },
    major: { name: '메이저', degrees: [0, 2, 4, 5, 7, 9, 11] },
    minor: { name: '마이너', degrees: [0, 2, 3, 5, 7, 8, 10] },
    lydian: { name: '리디안', degrees: [0, 2, 4, 6, 7, 9, 11] }
  };

  /* 비트 차이 → 뇌파 대역. max 는 미포함 상한 */
  var BANDS = [
    { key: 'same', name: '동일 주파수', short: '순음', desc: '좌우가 같은 소리 · 비트 없이 하나의 톤으로 들립니다', max: 0.05 },
    { key: 'delta', name: '델타파', short: '델타', desc: '깊은 잠과 회복 · 0.5–4 Hz', max: 4 },
    { key: 'theta', name: '세타파', short: '세타', desc: '명상과 몽상 · 4–8 Hz', max: 8 },
    { key: 'alpha', name: '알파파', short: '알파', desc: '집중과 이완의 경계 · 공부와 작업에 알맞은 비트', max: 13 },
    { key: 'beta', name: '베타파', short: '베타', desc: '각성과 활동 · 13–30 Hz', max: 30 },
    { key: 'gamma', name: '감마파', short: '감마', desc: '고집중과 인지 · 30 Hz 이상', max: Infinity }
  ];

  var DRUM_INSTRUMENTS = [
    { key: 'kick', name: '킥' },
    { key: 'snare', name: '스네어' },
    { key: 'hat', name: '하이햇' },
    { key: 'rim', name: '림' }
  ];

  /* 16스텝 패턴. 값은 벨로시티(0~1) */
  var DRUM_PATTERNS = {
    ambient: {
      name: '앰비언트', bpm: 58, swing: 0.06,
      kick:  [0.72, 0, 0, 0,  0, 0, 0, 0,  0.5, 0, 0, 0,   0, 0, 0, 0],
      snare: [0, 0, 0, 0,     0, 0, 0, 0,  0, 0, 0, 0,     0, 0, 0, 0],
      hat:   [0.16, 0, 0, 0.09, 0, 0, 0.13, 0, 0.1, 0, 0, 0.08, 0, 0, 0.18, 0],
      rim:   [0, 0, 0, 0,     0, 0, 0, 0.1, 0, 0, 0, 0,    0, 0, 0.09, 0]
    },
    lofi: {
      name: '로파이', bpm: 76, swing: 0.14,
      kick:  [0.85, 0, 0, 0,   0, 0, 0.45, 0,  0.72, 0, 0, 0.38, 0, 0, 0, 0],
      snare: [0, 0, 0, 0,      0.62, 0, 0, 0,  0, 0, 0, 0,      0.68, 0, 0, 0.2],
      hat:   [0.2, 0, 0.09, 0, 0.2, 0, 0.1, 0.08, 0.2, 0, 0.09, 0, 0.2, 0, 0.1, 0.14],
      rim:   [0, 0, 0, 0,      0, 0, 0.16, 0, 0, 0, 0, 0,      0, 0.2, 0, 0]
    },
    four: {
      name: '4/4', bpm: 120, swing: 0,
      kick:  [1, 0, 0, 0,      1, 0, 0, 0,      1, 0, 0, 0,      1, 0, 0, 0],
      snare: [0, 0, 0, 0,      0.7, 0, 0, 0,    0, 0, 0, 0,      0.7, 0, 0, 0],
      hat:   [0, 0, 0.5, 0,    0, 0, 0.5, 0,    0, 0, 0.5, 0,    0, 0, 0.5, 0.22],
      rim:   [0, 0, 0, 0,      0, 0, 0, 0,      0, 0, 0, 0,      0, 0, 0, 0]
    },
    house: {
      name: '하우스', bpm: 124, swing: 0,
      kick:  [1, 0, 0, 0,      1, 0, 0, 0,      1, 0, 0, 0,      1, 0, 0, 0],
      snare: [0, 0, 0, 0,      0.72, 0, 0, 0.14, 0, 0, 0, 0,     0.72, 0, 0, 0.1],
      hat:   [0, 0, 0.4, 0,    0.15, 0, 0.5, 0,  0, 0, 0.4, 0,    0.15, 0, 0.5, 0.25],
      rim:   [0, 0, 0, 0,      0, 0, 0, 0.22,    0, 0, 0, 0,      0, 0, 0.18, 0]
    },
    off: {
      name: '끄기', bpm: 76, swing: 0,
      kick:  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      rim:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    }
  };

  /* 악기 묶음: UI에서 이 순서대로 묶어 보여 준다 */
  var INSTRUMENT_GROUPS = [
    { key: 'healing', name: '기본·명상', sub: '피아노 · 패드 · 싱잉볼' },
    { key: 'gugak', name: '국악', sub: '징 · 장구 · 가야금' },
    { key: 'orchestral', name: '관현악·어쿠스틱', sub: '바이올린 · 첼로 · 색소폰' }
  ];

  /* 기본으로 켜 두는 세 악기 */
  var BASIC_INSTRUMENTS = ['piano', 'bell', 'pad'];

  /*
    악기 정의
      group   : INSTRUMENT_GROUPS.key
      weight  : 랜덤 연주에서 뽑힐 상대 비중
      range   : [낮은 midi, 높은 midi]
      sustain : 소리가 길게 이어져 겹치면 뭉개지는 악기(패드·오르간)
  */
  var INSTRUMENTS = [
    /* 기본 · 명상 */
    { key: 'piano', name: '피아노', emoji: '🎹', group: 'healing', weight: 1.0, range: [55, 88], hint: '맑은 어쿠스틱 피아노' },
    { key: 'bell', name: '벨·마림바', emoji: '🔔', group: 'healing', weight: 0.85, range: [64, 93], hint: '은은하게 번지는 종소리' },
    { key: 'pad', name: '따뜻한 패드', emoji: '☁️', group: 'healing', weight: 0.40, range: [48, 72], sustain: true, hint: '길게 깔리는 따뜻한 화음' },
    { key: 'bass', name: '딥 베이스', emoji: '🌊', group: 'healing', weight: 0.50, range: [36, 52], hint: '낮게 받쳐 주는 저음' },
    { key: 'pluck', name: '신스 플럭', emoji: '✨', group: 'healing', weight: 0.70, range: [60, 91], hint: '통통 튀는 신스 소리' },
    { key: 'singing_bowl', name: '싱잉볼', emoji: '🕉️', group: 'healing', weight: 0.34, range: [45, 76], hint: '금속이 길게 맥동하는 명상 종' },
    { key: 'handpan', name: '핸드팬', emoji: '🛸', group: 'healing', weight: 0.48, range: [55, 84], hint: '철제 타격의 따뜻한 공명' },

    /* 국악 */
    { key: 'jing', name: '징', emoji: '🎐', group: 'gugak', weight: 0.16, range: [33, 52], hint: '깊게 울리는 큰 놋쇠 징' },
    { key: 'janggu', name: '장구', emoji: '🥁', group: 'gugak', weight: 0.34, range: [40, 57], hint: '북편과 채편이 번갈아' },
    { key: 'buk', name: '북', emoji: '🪘', group: 'gugak', weight: 0.22, range: [31, 48], hint: '낮고 묵직한 북소리' },
    { key: 'kkwaenggwari', name: '꽹과리', emoji: '⚡', group: 'gugak', weight: 0.18, range: [72, 96], hint: '쨍하고 맺히는 꽹과리' },
    { key: 'gayageum', name: '가야금', emoji: '🪕', group: 'gugak', weight: 0.58, range: [55, 84], hint: '농현이 살아 있는 명주 줄' },
    { key: 'daegeum', name: '대금', emoji: '🎋', group: 'gugak', weight: 0.38, range: [64, 89], hint: '바람 섞인 대나무 피리' },

    /* 관현악 · 어쿠스틱 */
    { key: 'violin', name: '바이올린', emoji: '🎻', group: 'orchestral', weight: 0.50, range: [67, 96], hint: '활로 켜는 맑은 현' },
    { key: 'cello', name: '첼로', emoji: '🎼', group: 'orchestral', weight: 0.42, range: [36, 67], hint: '낮고 따뜻한 활소리' },
    { key: 'saxophone', name: '색소폰', emoji: '🎷', group: 'orchestral', weight: 0.40, range: [46, 77], hint: '숨결 섞인 관악기' },
    { key: 'flute', name: '플루트', emoji: '🎶', group: 'orchestral', weight: 0.36, range: [72, 100], hint: '가볍게 떠가는 목관' },
    { key: 'harp', name: '하프', emoji: '🎵', group: 'orchestral', weight: 0.52, range: [55, 91], hint: '반짝이는 현의 여운' },
    { key: 'guitar', name: '어쿠스틱 기타', emoji: '🎸', group: 'orchestral', weight: 0.55, range: [52, 84], hint: '줄과 몸통이 울리는 소리' },
    { key: 'organ', name: '파이프 오르간', emoji: '🎹', group: 'orchestral', weight: 0.26, range: [48, 84], sustain: true, hint: '드로바가 겹쳐 쌓이는 오르간' }
  ];

  function instrumentByKey(key) {
    for (var i = 0; i < INSTRUMENTS.length; i++) {
      if (INSTRUMENTS[i].key === key) return INSTRUMENTS[i];
    }
    return null;
  }

  function instrumentsInGroup(groupKey) {
    var out = [];
    for (var i = 0; i < INSTRUMENTS.length; i++) {
      if (INSTRUMENTS[i].group === groupKey) out.push(INSTRUMENTS[i]);
    }
    return out;
  }

  /* 코드 진행: root = C 기준 반음, type = M/m */
  var PROGRESSIONS = {
    amFcg: { name: 'Am → F → C → G', chords: [{ root: 9, type: 'm' }, { root: 5, type: 'M' }, { root: 0, type: 'M' }, { root: 7, type: 'M' }] },
    cGamF: { name: 'C → G → Am → F', chords: [{ root: 0, type: 'M' }, { root: 7, type: 'M' }, { root: 9, type: 'm' }, { root: 5, type: 'M' }] },
    dmBbFC: { name: 'Dm → B♭ → F → C', chords: [{ root: 2, type: 'm' }, { root: 10, type: 'M' }, { root: 5, type: 'M' }, { root: 0, type: 'M' }] },
    amOnly: { name: 'Am 고정', chords: [{ root: 9, type: 'm' }] }
  };

  /* ---------- 기본 state ---------- */
  function instrumentDefaults(preset) {
    var out = {};
    for (var i = 0; i < INSTRUMENTS.length; i++) out[INSTRUMENTS[i].key] = false;
    if (preset) {
      for (var k in preset) if (preset.hasOwnProperty(k)) out[k] = !!preset[k];
    }
    return out;
  }

  function cloneSteps(patternKey) {
    var p = DRUM_PATTERNS[patternKey] || DRUM_PATTERNS.lofi;
    var out = {};
    for (var i = 0; i < DRUM_INSTRUMENTS.length; i++) {
      var k = DRUM_INSTRUMENTS[i].key;
      out[k] = p[k].slice();
    }
    return out;
  }

  function defaultState() {
    return {
      mode: 'ambient',
      playing: false,
      master: 0.85,
      osc: {
        on: true, l: 200, r: 210, sync: false, wave: 'sine',
        volL: 0.7, volR: 0.7
      },
      piano: {
        vol: 0.8, octave: 4, arp: false, prog: 'amFcg', pattern: 'up',
        rate: 8, arpVol: 0.65
      },
      drums: {
        pattern: 'lofi', bpm: 76, vol: 0.6, steps: cloneSteps('lofi')
      },
      random: {
        on: true, mode: 'scale', scale: 'pentatonic', density: 45, vol: 0.6,
        instruments: instrumentDefaults({ piano: true, bell: true, pad: true })
      },
      timer: 0,
      presetId: 'alpha-focus',
      presetName: '집중 알파'
    };
  }

  /* ---------- 수치 유틸 ---------- */
  function clamp(v, lo, hi) {
    if (typeof v !== 'number' || isNaN(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function round1(v) { return Math.round(v * 10) / 10; }

  function beatOf(l, r) { return Math.abs((r || 0) - (l || 0)); }

  function carrierOf(l, r) { return ((l || 0) + (r || 0)) / 2; }

  function bandFor(beat) {
    var b = Math.abs(beat || 0);
    for (var i = 0; i < BANDS.length; i++) {
      if (b < BANDS[i].max || (i === BANDS.length - 1)) return BANDS[i];
    }
    return BANDS[BANDS.length - 1];
  }

  function midiToFreq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  function freqToMidi(freq) {
    if (!freq || freq <= 0) return 0;
    return 69 + 12 * Math.log(freq / 440) / Math.LN2;
  }

  function noteName(midi) {
    var m = Math.round(midi);
    var pc = ((m % 12) + 12) % 12;
    return NOTE_NAMES[pc] + (Math.floor(m / 12) - 1);
  }

  function isBlackKey(midi) {
    var pc = ((Math.round(midi) % 12) + 12) % 12;
    return [1, 3, 6, 8, 10].indexOf(pc) !== -1;
  }

  /* 로그 슬라이더(0~1000) ↔ 20~2000Hz */
  function sliderToFreq(pos) {
    var p = clamp(pos, 0, 1000) / 1000;
    return MIN_SLIDER_FREQ * Math.pow(MAX_SLIDER_FREQ / MIN_SLIDER_FREQ, p);
  }

  function freqToSlider(freq) {
    var f = clamp(freq, MIN_SLIDER_FREQ, MAX_SLIDER_FREQ);
    return Math.round(1000 * Math.log(f / MIN_SLIDER_FREQ) / Math.log(MAX_SLIDER_FREQ / MIN_SLIDER_FREQ));
  }

  function parseFreq(raw, fallback) {
    var s = String(raw == null ? '' : raw).replace(/[,\s]/g, '').replace('Hz', '').replace('hz', '');
    var n = parseFloat(s);
    if (!isFinite(n)) return fallback;
    return clamp(n, MIN_FREQ, MAX_FREQ);
  }

  function fmtHz(f) {
    if (!isFinite(f)) return '0.0';
    if (f >= 1000) return String(Math.round(f));
    return round1(f).toFixed(1);
  }

  function fmtInput(f) {
    var r = round1(clamp(f, MIN_FREQ, MAX_FREQ));
    return String(r);
  }

  function sixteenthSeconds(bpm) {
    return 60 / clamp(bpm, 20, 300) / 4;
  }

  function swingOffset(step, bpm, swing) {
    var s = clamp(swing || 0, 0, 0.5);
    if (step % 2 === 1) return sixteenthSeconds(bpm) * s;
    return 0;
  }

  /* ---------- 음계 ---------- */
  function scaleNotes(rootMidi, scaleKey, lowMidi, highMidi) {
    var sc = SCALES[scaleKey] || SCALES.pentatonic;
    var root = Math.round(rootMidi || 60);
    var out = [];
    // root를 0~11로 정규화해서 low..high 범위에 맞는 옥타브부터 생성
    var pc = ((root % 12) + 12) % 12;
    var baseOct = Math.floor((lowMidi - pc) / 12) - 1;
    for (var oct = baseOct; oct < baseOct + 12; oct++) {
      for (var i = 0; i < sc.degrees.length; i++) {
        var m = (oct + 1) * 12 + pc + sc.degrees[i];
        if (m >= lowMidi && m <= highMidi) out.push(m);
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function pickScaleNote(rootMidi, scaleKey, lowMidi, highMidi, rnd) {
    var notes = scaleNotes(rootMidi, scaleKey, lowMidi, highMidi);
    if (!notes.length) return Math.round((lowMidi + highMidi) / 2);
    var r = (rnd || Math.random)();
    return notes[Math.min(notes.length - 1, Math.floor(r * notes.length))];
  }

  function pickChromaticNote(lowMidi, highMidi, rnd) {
    var lo = Math.round(lowMidi), hi = Math.round(highMidi);
    var r = (rnd || Math.random)();
    return lo + Math.floor(r * (hi - lo + 1));
  }

  /* 진행 하나의 코드 음(3화음 + 7음)을 옥타브 확장해 반환 */
  function chordNotes(progKey, baseMidi) {
    var prog = PROGRESSIONS[progKey] || PROGRESSIONS.amFcg;
    var chord = prog.chords[0];
    var intervals = chord.type === 'm' ? [0, 3, 7, 10] : [0, 4, 7, 11];
    var root = Math.round(baseMidi) + chord.root;
    var out = [];
    for (var i = 0; i < intervals.length; i++) out.push(root + intervals[i]);
    return out;
  }

  function progressionLength(progKey) {
    var prog = PROGRESSIONS[progKey] || PROGRESSIONS.amFcg;
    return prog.chords.length;
  }

  function chordFor(progKey, index, baseMidi) {
    var prog = PROGRESSIONS[progKey] || PROGRESSIONS.amFcg;
    var chord = prog.chords[index % prog.chords.length];
    var intervals = chord.type === 'm' ? [0, 3, 7, 10] : [0, 4, 7, 11];
    var root = Math.round(baseMidi) + chord.root;
    var notes = [];
    for (var i = 0; i < intervals.length; i++) notes.push(root + intervals[i]);
    return { root: root, notes: notes, type: chord.type };
  }

  function arpPatternOrder(count) {
    var out = [];
    for (var i = 0; i < count; i++) out.push(i);
    return out;
  }

  /* ---------- 랜덤 엔진 보조 ---------- */
  function densityToRate(v) {
    var t = clamp(v, 0, 100) / 100;
    return 0.1 + Math.pow(t, 1.7) * 2.6; // 초당 음 수
  }

  function densityLabel(v) {
    if (v < 18) return '드문드문';
    if (v < 38) return '여유';
    if (v < 62) return '보통';
    if (v < 84) return '활발';
    return '빽빽';
  }

  function pickWeighted(list, rnd) {
    // list: [{key, weight}]
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += list[i].weight;
    if (total <= 0) return list.length ? list[0].key : null;
    var r = (rnd || Math.random)() * total;
    for (i = 0; i < list.length; i++) {
      r -= list[i].weight;
      if (r <= 0) return list[i].key;
    }
    return list[list.length - 1].key;
  }

  /* ---------- 프리셋 (명상·집중) ---------- */
  var AMBIENT_PRESETS = [
    {
      id: 'delta-sleep', emoji: '🌙', name: '수면 델타', sub: '2.0 Hz · 깊은 잠',
      sceneSub: '2.0 Hz 델타 비트 · 낮게 깔리는 패드와 느린 벨',
      osc: { l: 110, r: 112, sync: false, wave: 'sine', volL: 0.5, volR: 0.5 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 14, vol: 0.45, instruments: { piano: false, bell: true, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'ambient', bpm: 56, vol: 0.28 },
      master: 0.78, timer: 60
    },
    {
      id: 'theta-meditation', emoji: '🧘', name: '명상 세타', sub: '6.0 Hz · 깊은 호흡',
      sceneSub: '6.0 Hz 세타 비트 · 은은한 벨과 따뜻한 패드',
      osc: { l: 136.1, r: 142.1, sync: false, wave: 'sine', volL: 0.5, volR: 0.5 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 30, vol: 0.5, instruments: { piano: true, bell: true, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'ambient', bpm: 58, vol: 0.18 },
      master: 0.8, timer: 30
    },
    {
      id: 'alpha-focus', emoji: '🎯', name: '집중 알파', sub: '10.0 Hz · 몰입과 작업',
      sceneSub: '10.0 Hz 알파파 · 랜덤 피아노와 로파이 그루브',
      osc: { l: 200, r: 210, sync: false, wave: 'sine', volL: 0.6, volR: 0.6 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 52, vol: 0.6, instruments: { piano: true, bell: true, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'lofi', bpm: 76, vol: 0.45 },
      master: 0.85, timer: 60
    },
    {
      id: 'beta-alert', emoji: '⚡', name: '각성 베타', sub: '18.0 Hz · 맑은 머리',
      sceneSub: '18.0 Hz 베타파 · 또렷한 플럭과 가벼운 비트',
      osc: { l: 240, r: 258, sync: false, wave: 'sine', volL: 0.45, volR: 0.45 },
      random: { on: true, mode: 'scale', scale: 'major', density: 64, vol: 0.5, instruments: { piano: true, bell: false, pad: false, bass: false, pluck: true } },
      drums: { pattern: 'four', bpm: 112, vol: 0.3 },
      master: 0.82, timer: 30
    },
    {
      id: 'gamma-40', emoji: '🧠', name: '감마 40', sub: '40.0 Hz · 고집중',
      sceneSub: '40.0 Hz 감마 비트 · 짧고 맑은 종소리',
      osc: { l: 200, r: 240, sync: false, wave: 'sine', volL: 0.4, volR: 0.4 },
      random: { on: true, mode: 'scale', scale: 'lydian', density: 46, vol: 0.45, instruments: { piano: false, bell: true, pad: true, bass: false, pluck: true } },
      drums: { pattern: 'off', bpm: 90, vol: 0.3 },
      master: 0.8, timer: 30
    },
    {
      id: 'tone-432', emoji: '🎵', name: '432 Hz 순음', sub: '같은 주파수 · 자연의 음',
      sceneSub: '432 Hz 순음 · 좌우가 같은 톤, 은은한 패드',
      osc: { l: 432, r: 432, sync: true, wave: 'sine', volL: 0.55, volR: 0.55 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 22, vol: 0.4, instruments: { piano: true, bell: false, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'off', bpm: 70, vol: 0.3 },
      master: 0.82, timer: 30
    },
    {
      id: 'tone-528', emoji: '💗', name: '528 Hz 사랑', sub: '같은 주파수 · 회복의 음',
      sceneSub: '528 Hz 순음 · 맑은 벨과 긴 여운',
      osc: { l: 528, r: 528, sync: true, wave: 'sine', volL: 0.5, volR: 0.5 },
      random: { on: true, mode: 'scale', scale: 'major', density: 24, vol: 0.42, instruments: { piano: false, bell: true, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'off', bpm: 72, vol: 0.3 },
      master: 0.82, timer: 30
    },
    {
      id: 'forest-dawn', emoji: '🌲', name: '숲의 새벽', sub: '6.0 Hz · 새소리 같은 벨',
      sceneSub: '6.0 Hz 세타 비트 · 마림바 같은 랜덤 벨과 새벽 패드',
      osc: { l: 174, r: 180, sync: false, wave: 'sine', volL: 0.35, volR: 0.35 },
      random: { on: true, mode: 'scale', scale: 'lydian', density: 58, vol: 0.55, instruments: { piano: false, bell: true, pad: true, bass: false, pluck: false } },
      drums: { pattern: 'off', bpm: 66, vol: 0.3 },
      master: 0.8, timer: 15
    },
    {
      id: 'singing-bowl', emoji: '🕉️', name: '싱잉볼 명상', sub: '6.0 Hz · 싱잉볼과 핸드팬',
      sceneSub: '6.0 Hz 세타 비트 · 깊게 맥동하는 싱잉볼과 핸드팬',
      osc: { l: 136.1, r: 142.1, sync: false, wave: 'sine', volL: 0.4, volR: 0.4 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 16, vol: 0.55, instruments: { singing_bowl: true, handpan: true, pad: true } },
      drums: { pattern: 'ambient', bpm: 50, vol: 0.12 },
      master: 0.8, timer: 30
    },
    {
      id: 'gugak-pungnyu', emoji: '🎋', name: '국악 풍류', sub: '10.0 Hz · 가야금·대금·장구',
      sceneSub: '10.0 Hz 알파파 · 가야금 농현과 대금, 장구 장단',
      osc: { l: 196, r: 206, sync: false, wave: 'sine', volL: 0.4, volR: 0.4 },
      random: { on: true, mode: 'scale', scale: 'pentatonic', density: 40, vol: 0.55, instruments: { gayageum: true, daegeum: true, janggu: true, buk: true } },
      drums: { pattern: 'ambient', bpm: 66, vol: 0.16 },
      master: 0.82, timer: 30
    }
  ];

  function presetById(id) {
    for (var i = 0; i < AMBIENT_PRESETS.length; i++) {
      if (AMBIENT_PRESETS[i].id === id) return AMBIENT_PRESETS[i];
    }
    return null;
  }

  /* ---------- 저장소 ---------- */
  var STORE_KEYS = { state: 'freqstudio.state.v1', presets: 'freqstudio.presets.v1', hint: 'freqstudio.hint.v1' };

  function hasStorage() {
    try {
      return typeof global.localStorage !== 'undefined' && global.localStorage !== null;
    } catch (e) { return false; }
  }

  function loadJSON(key, fallback) {
    if (!hasStorage()) return fallback;
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) { return fallback; }
  }

  function saveJSON(key, value) {
    if (!hasStorage()) return false;
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) { return false; }
  }

  function removeKey(key) {
    if (!hasStorage()) return false;
    try { global.localStorage.removeItem(key); return true; } catch (e) { return false; }
  }

  /* 저장된 state를 기본값 위에 안전하게 병합 */
  function mergeState(base, saved) {
    if (!saved || typeof saved !== 'object') return base;
    var out = base;
    var i;
    if (saved.mode === 'ambient' || saved.mode === 'studio') out.mode = saved.mode;
    if (typeof saved.master === 'number') out.master = clamp(saved.master, 0, 1);
    if (typeof saved.timer === 'number') out.timer = saved.timer === 15 || saved.timer === 30 || saved.timer === 60 ? saved.timer : 0;
    if (typeof saved.presetId === 'string') out.presetId = saved.presetId;
    if (typeof saved.presetName === 'string') out.presetName = saved.presetName;

    if (saved.osc) {
      var o = saved.osc;
      var lv = parseFloat(o.l), rv = parseFloat(o.r);
      if (isFinite(lv)) out.osc.l = clamp(lv, MIN_FREQ, MAX_FREQ);
      if (isFinite(rv)) out.osc.r = clamp(rv, MIN_FREQ, MAX_FREQ);
      out.osc.sync = !!o.sync;
      if (out.osc.sync) out.osc.r = out.osc.l;
      if (['sine', 'triangle', 'square', 'sawtooth'].indexOf(o.wave) !== -1) out.osc.wave = o.wave;
      if (isFinite(parseFloat(o.volL))) out.osc.volL = clamp(parseFloat(o.volL), 0, 1);
      if (isFinite(parseFloat(o.volR))) out.osc.volR = clamp(parseFloat(o.volR), 0, 1);
      out.osc.on = o.on !== false;
    }
    if (saved.piano) {
      var p = saved.piano;
      if (isFinite(parseFloat(p.vol))) out.piano.vol = clamp(parseFloat(p.vol), 0, 1);
      if (isFinite(parseFloat(p.arpVol))) out.piano.arpVol = clamp(parseFloat(p.arpVol), 0, 1);
      if (isFinite(parseFloat(p.octave))) out.piano.octave = clamp(Math.round(parseFloat(p.octave)), 2, 6);
      out.piano.arp = !!p.arp;
      if (PROGRESSIONS[p.prog]) out.piano.prog = p.prog;
      if (['up', 'down', 'updown', 'random'].indexOf(p.pattern) !== -1) out.piano.pattern = p.pattern;
      if ([3, 4, 8, 16].indexOf(p.rate) !== -1) out.piano.rate = p.rate;
    }
    if (saved.drums) {
      var d = saved.drums;
      if (DRUM_PATTERNS[d.pattern]) out.drums.pattern = d.pattern;
      if (isFinite(parseFloat(d.bpm))) out.drums.bpm = clamp(Math.round(parseFloat(d.bpm)), 50, 160);
      if (isFinite(parseFloat(d.vol))) out.drums.vol = clamp(parseFloat(d.vol), 0, 1);
      if (d.steps && typeof d.steps === 'object') {
        for (var s = 0; s < DRUM_INSTRUMENTS.length; s++) {
          var key = DRUM_INSTRUMENTS[s].key;
          if (Array.isArray(d.steps[key]) && d.steps[key].length === 16) {
            out.drums.steps[key] = d.steps[key].map(function (v) { return clamp(v, 0, 1); });
          }
        }
      }
    }
    if (saved.random) {
      var r = saved.random;
      out.random.on = r.on !== false;
      out.random.mode = r.mode === 'random' ? 'random' : 'scale';
      if (SCALES[r.scale]) out.random.scale = r.scale;
      if (isFinite(parseFloat(r.density))) out.random.density = clamp(parseFloat(r.density), 0, 100);
      if (isFinite(parseFloat(r.vol))) out.random.vol = clamp(parseFloat(r.vol), 0, 1);
      if (r.instruments) {
        for (var n = 0; n < INSTRUMENTS.length; n++) {
          var ik = INSTRUMENTS[n].key;
          if (typeof r.instruments[ik] === 'boolean') out.random.instruments[ik] = r.instruments[ik];
        }
      }
    }
    return out;
  }

  /* 프리셋 카드 적용: 프리셋 + 기본 state 병합 */
  function applyPresetToState(state, preset) {
    if (!preset) return state;
    state.osc.l = clamp(preset.osc.l, MIN_FREQ, MAX_FREQ);
    state.osc.r = clamp(preset.osc.r, MIN_FREQ, MAX_FREQ);
    state.osc.sync = !!preset.osc.sync;
    state.osc.wave = preset.osc.wave;
    state.osc.volL = preset.osc.volL;
    state.osc.volR = preset.osc.volR;
    state.osc.on = true;

    state.random.on = !!preset.random.on;
    state.random.mode = preset.random.mode;
    state.random.scale = preset.random.scale;
    state.random.density = preset.random.density;
    state.random.vol = preset.random.vol;
    state.random.instruments = instrumentDefaults(preset.random.instruments);

    state.drums.pattern = preset.drums.pattern;
    state.drums.bpm = preset.drums.bpm;
    state.drums.vol = preset.drums.vol;
    state.drums.steps = cloneSteps(preset.drums.pattern);

    state.master = preset.master;
    state.timer = preset.timer || 0;
    state.presetId = preset.id;
    state.presetName = preset.name;
    return state;
  }

  function snapshot(state) {
    return {
      osc: {
        on: state.osc.on, l: state.osc.l, r: state.osc.r, sync: state.osc.sync,
        wave: state.osc.wave, volL: state.osc.volL, volR: state.osc.volR
      },
      piano: {
        vol: state.piano.vol, octave: state.piano.octave, arp: state.piano.arp,
        prog: state.piano.prog, pattern: state.piano.pattern, rate: state.piano.rate,
        arpVol: state.piano.arpVol
      },
      drums: {
        pattern: state.drums.pattern, bpm: state.drums.bpm, vol: state.drums.vol,
        steps: {
          kick: state.drums.steps.kick.slice(),
          snare: state.drums.steps.snare.slice(),
          hat: state.drums.steps.hat.slice(),
          rim: state.drums.steps.rim.slice()
        }
      },
      random: {
        on: state.random.on, mode: state.random.mode, scale: state.random.scale,
        density: state.random.density, vol: state.random.vol,
        instruments: instrumentDefaults(state.random.instruments)
      },
      master: state.master
    };
  }

  global.FreqCore = {
    VERSION: VERSION,
    MIN_FREQ: MIN_FREQ, MAX_FREQ: MAX_FREQ,
    MIN_SLIDER_FREQ: MIN_SLIDER_FREQ, MAX_SLIDER_FREQ: MAX_SLIDER_FREQ,
    NOTE_NAMES: NOTE_NAMES,
    SCALES: SCALES,
    BANDS: BANDS,
    DRUM_INSTRUMENTS: DRUM_INSTRUMENTS,
    DRUM_PATTERNS: DRUM_PATTERNS,
    INSTRUMENTS: INSTRUMENTS,
    INSTRUMENT_GROUPS: INSTRUMENT_GROUPS,
    BASIC_INSTRUMENTS: BASIC_INSTRUMENTS,
    instrumentByKey: instrumentByKey,
    instrumentsInGroup: instrumentsInGroup,
    PROGRESSIONS: PROGRESSIONS,
    AMBIENT_PRESETS: AMBIENT_PRESETS,
    STORE_KEYS: STORE_KEYS,
    clamp: clamp,
    round1: round1,
    beatOf: beatOf,
    carrierOf: carrierOf,
    bandFor: bandFor,
    midiToFreq: midiToFreq,
    freqToMidi: freqToMidi,
    noteName: noteName,
    isBlackKey: isBlackKey,
    sliderToFreq: sliderToFreq,
    freqToSlider: freqToSlider,
    parseFreq: parseFreq,
    fmtHz: fmtHz,
    fmtInput: fmtInput,
    sixteenthSeconds: sixteenthSeconds,
    swingOffset: swingOffset,
    scaleNotes: scaleNotes,
    pickScaleNote: pickScaleNote,
    pickChromaticNote: pickChromaticNote,
    chordNotes: chordNotes,
    chordFor: chordFor,
    progressionLength: progressionLength,
    arpPatternOrder: arpPatternOrder,
    densityToRate: densityToRate,
    densityLabel: densityLabel,
    pickWeighted: pickWeighted,
    presetById: presetById,
    defaultState: defaultState,
    cloneSteps: cloneSteps,
    instrumentDefaults: instrumentDefaults,
    mergeState: mergeState,
    applyPresetToState: applyPresetToState,
    snapshot: snapshot,
    loadJSON: loadJSON,
    saveJSON: saveJSON,
    removeKey: removeKey,
    hasStorage: hasStorage
  };
})(typeof window !== 'undefined' ? window : this);
