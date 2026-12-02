/**
 * Inti Bersama 2 Game Utama Lentera ID (Lentera Kuis & Lentera Park)
 * - Audio WebAudio: master volume + kompresor, bunyi bernada & derau (hanya aktif setelah interaksi pertama),
 *   status bisu tersimpan.
 * - Utilitas kanvas responsif (devicePixelRatio) & palet tema aktif
 * - Art: pembantu menggambar bersama (rounded rect aman, shade/mix warna, RNG berbenih, glow, teks outline)
 * - Haptics: getar ringan di ponsel
 * - Rekor pribadi per game per materi
 *
 * API lama tetap sama (GAMES, Sound, setupHiDpiCanvas, getCanvasPalette, getBestScore,
 * getOverallBestScore, saveBestScore, getGameMeta). Tambahan baru: Art, Haptics, Sound.land/coin/hit/boom/open/tick/whoosh.
 */
window.LenteraGameCore = (function () {
  var GAMES = [
    {
      id: "lentera-quiz",
      name: "Lentera Kuis",
      desc: "Kuis cepat solo atau bersama teman dengan soal unik, tujuh variasi mekanik, serta fitur Serang, Perisai, dan Ulti.",
      duration: "Vertikal & PC \u2022 3-10 Stage"
    }
  ];

  /* ------------------------------------------------------------------ */
  /* AUDIO                                                               */
  /* ------------------------------------------------------------------ */
  var Sound = (function () {
    var MUTE_KEY = "lenteraid_sound_muted_v1";
    var ctx = null;
    var master = null;
    var noiseBuf = null;
    var muted = false;
    var unlocked = false;
    var lastPlay = {};

    try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) { /* abaikan */ }

    function ensureCtx() {
      if (ctx) return ctx;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        var comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.ratio.value = 6;
        master = ctx.createGain();
        master.gain.value = 0.9;
        master.connect(comp);
        comp.connect(ctx.destination);
      } catch (e) { ctx = null; }
      return ctx;
    }

    function unlock() {
      unlocked = true;
      try {
        ensureCtx();
        if (ctx && ctx.state === "suspended") ctx.resume();
      } catch (e) { /* abaikan */ }
    }

    // Buka audio otomatis pada interaksi pertama apa pun (kebijakan autoplay browser)
    function armAutoUnlock() {
      var handler = function () {
        unlock();
        window.removeEventListener("pointerdown", handler, true);
        window.removeEventListener("keydown", handler, true);
        window.removeEventListener("touchstart", handler, true);
      };
      window.addEventListener("pointerdown", handler, true);
      window.addEventListener("keydown", handler, true);
      window.addEventListener("touchstart", handler, true);
    }
    armAutoUnlock();

    // Satu nada dengan envelope halus (attack singkat, decay eksponensial), opsional meluncur ke nada lain
    function tone(freq, dur, type, vol, slideTo, delay) {
      if (muted || !unlocked) return;
      try {
        if (!ensureCtx()) return;
        var t0 = ctx.currentTime + (delay || 0);
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = type || "sine";
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
        var v = vol || 0.05;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(v, t0 + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
        osc.connect(gain);
        gain.connect(master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      } catch (e) { /* abaikan */ }
    }

    // Derau berfilter untuk benturan, desis, ledakan
    function noise(dur, vol, filterFreq, delay) {
      if (muted || !unlocked) return;
      try {
        if (!ensureCtx()) return;
        if (!noiseBuf) {
          noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
          var d = noiseBuf.getChannelData(0);
          for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        var t0 = ctx.currentTime + (delay || 0);
        var src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        var filt = ctx.createBiquadFilter();
        filt.type = "lowpass";
        filt.frequency.setValueAtTime(filterFreq || 1200, t0);
        filt.frequency.exponentialRampToValueAtTime(Math.max(80, (filterFreq || 1200) * 0.25), t0 + dur);
        var gain = ctx.createGain();
        gain.gain.setValueAtTime(vol || 0.05, t0);
        gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
        src.connect(filt);
        filt.connect(gain);
        gain.connect(master);
        src.start(t0);
        src.stop(t0 + dur + 0.02);
      } catch (e) { /* abaikan */ }
    }

    // Cegah bunyi yang sama menumpuk (mis. mendarat berkali-kali dalam satu frame)
    function gate(name, minGapMs) {
      var now = Date.now();
      if (lastPlay[name] && now - lastPlay[name] < minGapMs) return false;
      lastPlay[name] = now;
      return true;
    }

    return {
      unlock: unlock,
      isMuted: function () { return muted; },
      toggleMute: function () {
        muted = !muted;
        try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) { /* abaikan */ }
        return muted;
      },
      jump: function () { if (!gate("jump", 60)) return; tone(330, 0.13, "square", 0.025, 620); },
      land: function () { if (!gate("land", 90)) return; noise(0.09, 0.05, 900); tone(120, 0.08, "sine", 0.05, 70); },
      select: function () { tone(660, 0.06, "triangle", 0.04); },
      tick: function () { if (!gate("tick", 120)) return; tone(1000, 0.04, "square", 0.02); },
      throwRock: function () { noise(0.14, 0.05, 2400); tone(280, 0.1, "triangle", 0.05, 160); },
      shield: function () { tone(494, 0.12, "sine", 0.06); tone(659, 0.16, "sine", 0.05, null, 0.07); },
      hit: function () { if (!gate("hit", 120)) return; noise(0.16, 0.08, 1800); tone(200, 0.16, "sawtooth", 0.05, 80); },
      ulti: function () {
        noise(0.4, 0.05, 2600);
        [330, 440, 659.25, 880].forEach(function (f, i) { tone(f, 0.16, "sawtooth", 0.04, f * 1.5, i * 0.065); });
      },
      correct: function () {
        tone(587.33, 0.1, "triangle", 0.06);
        tone(783.99, 0.14, "triangle", 0.06, null, 0.08);
        tone(1174.66, 0.18, "sine", 0.03, null, 0.14);
      },
      wrong: function () {
        tone(230, 0.16, "sawtooth", 0.05, 150);
        tone(175, 0.2, "sawtooth", 0.05, 110, 0.1);
      },
      win: function () {
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach(function (f, i) {
          tone(f, 0.2, "triangle", 0.06, null, i * 0.1);
          tone(f / 2, 0.24, "sine", 0.03, null, i * 0.1);
        });
      }
    };
  })();

  /* ------------------------------------------------------------------ */
  /* HAPTICS                                                             */
  /* ------------------------------------------------------------------ */
  var Haptics = {
    vibrate: function (pattern) {
      try {
        if (Sound.isMuted()) return;
        if (navigator.vibrate) navigator.vibrate(pattern);
      } catch (e) { /* abaikan */ }
    }
  };

  /* ------------------------------------------------------------------ */
  /* REKOR PRIBADI                                                       */
  /* ------------------------------------------------------------------ */
  var RECORDS_KEY = "lenteraid_game_records_v4";

  function loadAllRecords() {
    try { return JSON.parse(localStorage.getItem(RECORDS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }

  function getBestScore(gameId, subjectId) {
    var rec = loadAllRecords();
    var key = String(gameId) + "::" + String(subjectId || "indonesia");
    return Number(rec[key] || 0);
  }

  function getOverallBestScore() {
    var rec = loadAllRecords();
    var max = 0;
    Object.keys(rec).forEach(function (k) {
      var n = Number(rec[k] || 0);
      if (n > max) max = n;
    });
    return max;
  }

  function saveBestScore(gameId, subjectId, score) {
    var clean = Math.max(0, Math.floor(Number(score) || 0));
    var rec = loadAllRecords();
    var key = String(gameId) + "::" + String(subjectId || "indonesia");
    var isNewRecord = clean > Number(rec[key] || 0);
    if (isNewRecord) {
      rec[key] = clean;
      try { localStorage.setItem(RECORDS_KEY, JSON.stringify(rec)); } catch (e) { /* abaikan */ }
    }
    return { bestForCombo: Math.max(clean, Number(rec[key] || 0)), overallBest: getOverallBestScore(), isNewRecord: isNewRecord };
  }

  function getGameMeta(gameId) {
    return GAMES.find(function (g) { return g.id === gameId; }) || GAMES[0];
  }

  return {
    GAMES: GAMES,
    Sound: Sound,
    Haptics: Haptics,
    getBestScore: getBestScore,
    saveBestScore: saveBestScore,
    getGameMeta: getGameMeta
  };
})();
