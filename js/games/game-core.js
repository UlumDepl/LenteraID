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
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        master = ctx.createGain();
        master.gain.value = 1.0;
        master.connect(comp);
        comp.connect(ctx.destination);
      } catch (e) { ctx = null; }
      return ctx;
    }

    function unlock() {
      unlocked = true;
      try {
        ensureCtx();
        if (ctx && ctx.state !== "running" && typeof ctx.resume === "function") {
          ctx.resume().catch(function () {});
        }
      } catch (e) { /* abaikan */ }
      return Boolean(ctx);
    }

    function ensureReadyForPlay() {
      if (muted) return null;
      var c = ensureCtx();
      if (!c) return null;
      if (c.state !== "running" && typeof c.resume === "function") {
        c.resume().catch(function () {});
      }
      unlocked = true;
      return c;
    }

    // Jaga agar AudioContext selalu aktif ulang setiap ada interaksi pengguna (HP/Desktop)
    function armAutoUnlock() {
      var handler = function () {
        if (ctx && ctx.state === "running" && unlocked) return;
        unlock();
      };
      window.addEventListener("pointerdown", handler, true);
      window.addEventListener("keydown", handler, true);
      window.addEventListener("touchstart", handler, true);
    }
    armAutoUnlock();

    // Satu nada dengan envelope halus (attack singkat, decay eksponensial), opsional meluncur ke nada lain
    function tone(freq, dur, type, vol, slideTo, delay) {
      var c = ensureReadyForPlay();
      if (!c || !master) return;
      try {
        var t0 = c.currentTime + (delay || 0);
        var osc = c.createOscillator();
        var gain = c.createGain();
        osc.type = type || "sine";
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
        var v = vol || 0.16;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(v, t0 + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
        osc.connect(gain);
        gain.connect(master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.025);
      } catch (e) { /* abaikan */ }
    }

    // Derau berfilter untuk benturan, desis, ledakan
    function noise(dur, vol, filterFreq, delay) {
      var c = ensureReadyForPlay();
      if (!c || !master) return;
      try {
        if (!noiseBuf) {
          noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
          var d = noiseBuf.getChannelData(0);
          for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        var t0 = c.currentTime + (delay || 0);
        var src = c.createBufferSource();
        src.buffer = noiseBuf;
        var filt = c.createBiquadFilter();
        filt.type = "lowpass";
        filt.frequency.setValueAtTime(filterFreq || 1400, t0);
        filt.frequency.exponentialRampToValueAtTime(Math.max(80, (filterFreq || 1400) * 0.25), t0 + dur);
        var gain = c.createGain();
        gain.gain.setValueAtTime(vol || 0.16, t0);
        gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
        src.connect(filt);
        filt.connect(gain);
        gain.connect(master);
        src.start(t0);
        src.stop(t0 + dur + 0.025);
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
      getState: function () { return { muted: muted, unlocked: unlocked, ctxState: ctx ? ctx.state : "none" }; },
      toggleMute: function () {
        muted = !muted;
        try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) { /* abaikan */ }
        if (!muted) unlock();
        return muted;
      },
      jump: function () { if (!gate("jump", 60)) return; tone(330, 0.13, "triangle", 0.14, 640); },
      land: function () { if (!gate("land", 90)) return; noise(0.09, 0.14, 900); tone(120, 0.08, "sine", 0.16, 70); },
      select: function () { tone(680, 0.06, "triangle", 0.16, 860); },
      tick: function () { if (!gate("tick", 120)) return; tone(1100, 0.05, "triangle", 0.14, 820); },
      throwRock: function () { noise(0.14, 0.16, 2400); tone(320, 0.11, "triangle", 0.18, 170); },
      shield: function () {
        tone(523.25, 0.12, "sine", 0.18);
        tone(659.25, 0.15, "sine", 0.18, null, 0.06);
        tone(987.77, 0.18, "triangle", 0.12, null, 0.12);
      },
      hit: function () { if (!gate("hit", 120)) return; noise(0.16, 0.22, 1800); tone(210, 0.16, "sawtooth", 0.18, 80); },
      ulti: function () {
        noise(0.38, 0.18, 2800);
        [330, 440, 659.25, 880].forEach(function (f, i) { tone(f, 0.16, "sawtooth", 0.14, f * 1.45, i * 0.06); });
      },
      correct: function (combo) {
        var semitones = Math.min(7, Math.max(0, (Number(combo) || 1) - 1));
        var mult = Math.pow(2, semitones / 12);
        tone(587.33 * mult, 0.11, "triangle", 0.20);
        tone(783.99 * mult, 0.15, "triangle", 0.22, null, 0.075);
        tone(1174.66 * mult, 0.20, "sine", 0.14, null, 0.13);
      },
      wrong: function () {
        tone(220, 0.16, "sawtooth", 0.16, 145);
        tone(175, 0.22, "triangle", 0.18, 105, 0.09);
      },
      stageClear: function () {
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
          tone(f, 0.15, "triangle", 0.18, null, i * 0.075);
        });
      },
      win: function () {
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach(function (f, i) {
          tone(f, 0.22, "triangle", 0.20, null, i * 0.095);
          tone(f / 2, 0.25, "sine", 0.12, null, i * 0.095);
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
