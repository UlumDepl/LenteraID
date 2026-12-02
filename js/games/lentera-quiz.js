/**
 * Game 1: Lentera Kuis (Turnamen 1-50 Pemain Tanpa Tim, Mobile-First Vertikal)
 * - Custom 3 sampai 10 level (default 3 level x 10 soal = 30 soal).
 * - Setiap pemain memakai seed pribadi (roomCode + uid) sehingga urutan soal & opsi berbeda (anti-contek).
 * - 7 variasi mekanik: Pilihan Ganda, Benar/Salah, Sambung Kata, Susun Kata (tap), Tebak Kata, Tebak Gambar SVG, Pasangkan Cepat.
 * - Timer manusiawi per tipe soal (15 / 22 / 30 detik).
 * - Mekanik Mabar: tiap 3 jawaban benar beruntun memberi 1 Energi Aksi. Energi dipakai lewat bar aksi:
 *   Serang (10% maks 150) / Perisai Rahasia / Isi Ulti (3 energi -> jebol perisai, 20% maks 350).
 * - Kebal 25 detik setelah baru saja diserang agar peringkat 1 tidak dikeroyok.
 *
 * v3 (Tahap 3C):
 * - Kartu permainan dirapikan: HUD ringkas (Level, Soal, Timer, Skor, Kombo), kotak soal, opsi A-D responsif, bar aksi dengan ikon karakter aktif.
 * - Auto-advance: tombol "Lanjut" dihapus. Jawaban (benar/salah/waktu habis) disorot + 1 kalimat penjelasan selama 1,2 detik,
 *   lalu otomatis pindah soal. Pengunci state `isTransitioning` mencegah klik ganda, balapan timer habis, dan lompat soal.
 * - Animasi skill: overlay SVG/CSS pada panggung kuis, berbeda untuk 9 karakter (Serang, Ulti, dan Perisai).
 * - Ekonomi Koin Lentera: 10 koin x pengali kesulitan (1.0 / 1.25 / 1.5) per jawaban benar + 15 koin per level selesai
 *   + 25 koin bonus kemenangan. Hasil dikirim lewat cfg.onFinish({ coinsEarned }) ke penyimpanan saldo pemain.
 */
window.LenteraGames = window.LenteraGames || {};
window.LenteraGames["lentera-quiz"] = (function () {
  var CORE = window.LenteraGameCore;
  var CONTENT = window.LenteraContent;
  var FB = window.FirebaseBridge;

  var TYPE_LABELS = {
    mcq: "Pilihan Ganda",
    tf: "Benar atau Salah",
    chain: "Sambung Kata",
    arrange: "Susun Kata / Urutan",
    guess: "Tebak Kata",
    diagram: "Tebak Gambar",
    match: "Pasangkan Cepat"
  };

  // Ekonomi Koin Lentera
  var COIN_PER_CORRECT = 10;
  var COIN_LEVEL_BONUS = 15;
  var COIN_WIN_BONUS = 25;
  var WIN_ACCURACY = 0.6; // kemenangan = semua soal selesai dengan akurasi minimal 60%
  var DIFFICULTY_COIN_MULT = { mudah: 1.0, sedang: 1.25, sulit: 1.5 };

  // Waktu sorotan jawaban + penjelasan sebelum otomatis lanjut
  var ADVANCE_DELAY_MS = 1200;
  var LEVEL_BREAK_MS = 2800;
  var MAX_ENERGY = 3;

  var KNOWN_CHARS = ["pocong", "kuntilanak", "ermus", "pikachu", "catwoman", "wonderwoman", "hulk", "godzilla", "thanos"];

  // ---------------------------------------------------------------------------
  // Gaya tambahan bernama khusus (prefiks lquiz- / lqfx-). Tidak menimpa CSS proyek;
  // memakai variabel warna tema dari css/style.css.
  // ---------------------------------------------------------------------------
  function injectFx() {
    if (document.getElementById("lentera-quiz-fx")) return;
    var st = document.createElement("style");
    st.id = "lentera-quiz-fx";
    st.textContent = [
      "@keyframes lqPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}",
      "@keyframes lqPop{0%{transform:scale(1)}45%{transform:scale(1.025)}100%{transform:scale(1)}}",
      "@keyframes lqShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(3px)}}",
      "@keyframes lqAuto{from{width:0}to{width:100%}}",
      "@keyframes lqStrategyCount{from{width:100%}to{width:0%}}",
      ".lquiz-card .option-btn.correct{animation:lqPop .38s ease-out}",
      ".lquiz-card .option-btn.wrong{animation:lqShake .38s ease-out}",

      /* Header Kartu Soal: Topik + Timer + Progres Tipis */
      ".lquiz-qhead{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);margin-bottom:8px}",
      ".lquiz-qhead .quiz-category-tag{margin:0}",
      ".lquiz-timer-pill{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--primary);font-size:.8125rem;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background .15s ease,color .15s ease,border-color .15s ease}",
      ".lquiz-timer-pill svg{width:14px;height:14px;flex-shrink:0}",
      ".lquiz-timer-pill.lquiz-timer-warn{background:var(--warning-soft);border-color:var(--warning);color:var(--warning)}",
      ".lquiz-timer-pill.lquiz-timer-urgent{background:var(--danger-soft);border-color:var(--danger);color:var(--danger);animation:lqPulse .65s ease-in-out infinite}",
      ".lquiz-prog-track{height:4px;margin-bottom:var(--space-3)}",

      /* Kotak soal */
      ".lquiz-qbox{padding:var(--space-3) var(--space-4);margin:0 0 var(--space-3);border-radius:var(--radius-sm);background:var(--bg);border:1px solid var(--border);display:flex;flex-direction:column;gap:var(--space-2)}",
      ".lquiz-qbox .quiz-question{margin:0;font-size:clamp(1rem,0.92rem + 0.4vw,1.1875rem);line-height:1.5}",

      /* Opsi A-D responsif */
      ".lquiz-card .quiz-options{grid-template-columns:1fr;gap:8px}",
      "@media (min-width:640px){.lquiz-card .quiz-options{grid-template-columns:repeat(2,minmax(0,1fr))}}",

      /* Umpan balik auto-advance ringkas */
      ".lquiz-card .quiz-feedback.lquiz-fb-ok{border-color:var(--success);background:var(--success-soft)}",
      ".lquiz-card .quiz-feedback.lquiz-fb-bad{border-color:var(--danger);background:var(--danger-soft)}",
      ".lquiz-card .quiz-feedback{position:relative;overflow:hidden;margin-top:var(--space-3);padding:10px 14px 12px}",
      ".lquiz-card .quiz-feedback strong{display:block;font-size:.875rem}",
      ".lquiz-card .quiz-feedback p{margin:4px 0 0;font-size:.8125rem;line-height:1.45}",
      ".lquiz-autobar{position:absolute;left:0;bottom:0;height:3px;width:0;background:var(--primary);animation:lqAuto " + ADVANCE_DELAY_MS + "ms linear forwards}",
      ".lquiz-fb-ok .lquiz-autobar{background:var(--success)}",
      ".lquiz-fb-bad .lquiz-autobar{background:var(--danger)}",

      /* Bar Status Tempur Mabar (.lquiz-combat-bar) */
      ".lquiz-combat-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 12px;margin-top:var(--space-3);padding:10px 12px;border-radius:var(--radius-sm);background:var(--bg);border:1px solid var(--border)}",
      ".lquiz-hero-mini{display:flex;align-items:center;gap:8px;min-width:0}",
      ".lquiz-hero-mini canvas{display:block;width:36px;height:46px;flex-shrink:0}",
      ".lquiz-hero-fallback{width:34px;height:34px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.9375rem;flex-shrink:0}",
      ".lquiz-hero-meta{display:flex;flex-direction:column;gap:2px;min-width:0}",
      ".lquiz-energy{font-size:.75rem;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text);white-space:nowrap}",
      ".lquiz-shield-slot{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;border:1px solid var(--border-strong);background:var(--surface);font-size:.75rem;font-weight:600;color:var(--text-secondary);white-space:nowrap}",
      ".lquiz-shield-slot svg{width:14px;height:14px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
      ".lquiz-shield-slot.is-active{border-color:var(--success);background:var(--success-soft);color:var(--success)}",
      ".lquiz-ulti-wrap{display:flex;align-items:center;gap:8px;flex:1 1 180px;justify-content:flex-end;flex-wrap:wrap}",
      ".lquiz-ulti-meter{display:flex;align-items:center;gap:6px}",
      ".lquiz-ulti-label{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--text-secondary)}",
      ".lquiz-ulti-segs{display:inline-flex;align-items:center;gap:3px}",
      ".lquiz-ulti-seg{width:18px;height:8px;border-radius:3px;background:var(--surface-2);border:1px solid var(--border-strong);transition:background .2s ease,border-color .2s ease}",
      ".lquiz-ulti-seg.filled{background:var(--accent);border-color:var(--accent)}",
      ".lquiz-ulti-count{font-size:.75rem;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text)}",
      ".lquiz-combat-btns{display:inline-flex;align-items:center;gap:6px}",
      ".lquiz-btn-tactic{display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:5px 10px;border-radius:var(--radius-sm);border:1px solid var(--border-strong);background:var(--surface);color:var(--text);font:inherit;font-size:.78rem;font-weight:600;white-space:nowrap;cursor:pointer;transition:border-color .15s ease,background .15s ease}",
      ".lquiz-btn-tactic svg,.lquiz-btn-ulti svg{width:14px;height:14px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
      ".lquiz-btn-tactic:hover:not(:disabled){border-color:var(--primary);background:var(--primary-soft);color:var(--primary)}",
      ".lquiz-btn-tactic:disabled{opacity:.45;cursor:not-allowed}",
      ".lquiz-btn-ulti{display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:5px 12px;border-radius:var(--radius-sm);border:1px solid var(--accent-border,var(--accent));background:var(--accent);color:var(--accent-text);font:inherit;font-size:.78rem;font-weight:700;white-space:nowrap;cursor:pointer;transition:background .15s ease,opacity .15s ease,transform .1s ease}",
      ".lquiz-btn-ulti:hover:not(:disabled){background:var(--accent-hover)}",
      ".lquiz-btn-ulti:disabled{opacity:.45;cursor:not-allowed;background:var(--surface-2);color:var(--text-secondary);border-color:var(--border-strong)}",
      ".lquiz-btn-ulti.is-charged:not(:disabled){box-shadow:0 0 0 2px var(--accent-soft)}",

      /* Overlay Strategi 3 Kartu Taktis + Hitung Mundur 6 Detik */
      ".lquiz-strategy-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
      ".lquiz-strategy-head h4{margin:0;font-size:1rem}",
      ".lquiz-strategy-timer{display:inline-flex;align-items:center;gap:6px;font-size:.8125rem;font-weight:700;font-variant-numeric:tabular-nums;color:var(--primary)}",
      ".lquiz-countdown-track{width:100%;height:4px;border-radius:999px;background:var(--surface-2);overflow:hidden}",
      ".lquiz-countdown-fill{height:100%;width:100%;background:var(--accent);animation:lqStrategyCount 6000ms linear forwards}",
      ".lquiz-strategy-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-2)}",
      ".lquiz-strategy-card{display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:12px;border-radius:var(--radius-sm);border:1.5px solid var(--border-strong);background:var(--bg);color:var(--text);text-align:left;font:inherit;cursor:pointer;transition:border-color .15s ease,background .15s ease,transform .1s ease}",
      ".lquiz-strategy-card:hover:not(:disabled){border-color:var(--primary);background:var(--primary-soft)}",
      ".lquiz-strategy-card:disabled{opacity:.48;cursor:not-allowed}",
      ".lquiz-strategy-card.is-ulti-card{border-color:var(--accent-border,var(--accent))}",
      ".lquiz-strategy-card.is-ulti-card:hover:not(:disabled){background:var(--accent-soft);border-color:var(--accent)}",
      ".lquiz-strategy-ico{width:28px;height:28px;border-radius:7px;background:var(--surface-2);color:var(--primary);display:inline-flex;align-items:center;justify-content:center}",
      ".lquiz-strategy-card.is-ulti-card .lquiz-strategy-ico{background:var(--accent-soft);color:var(--accent)}",
      ".lquiz-strategy-ico svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
      ".lquiz-strategy-card strong{font-size:.875rem;line-height:1.2}",
      ".lquiz-strategy-card small{font-size:.75rem;line-height:1.35;color:var(--text-secondary)}",
      ".lquiz-strategy-cost{margin-top:auto;padding:2px 7px;border-radius:999px;background:var(--surface-2);font-size:.6875rem;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-secondary)}",
      "@media (max-width:560px){.lquiz-strategy-grid{grid-template-columns:1fr}.lquiz-combat-bar{padding:8px 10px}.lquiz-ulti-wrap{justify-content:space-between;flex:1 1 100%}}",

      /* Kartu Pemilih Target Ramah Jempol */
      ".lquiz-target-card{width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;min-height:52px;border-radius:var(--radius-sm);border:1.5px solid var(--border-strong);background:var(--bg);color:var(--text);font:inherit;text-align:left;cursor:pointer;transition:border-color .15s ease,background .15s ease}",
      ".lquiz-target-card:hover{border-color:var(--primary);background:var(--primary-soft)}",
      ".lquiz-target-avatar{width:32px;height:32px;border-radius:8px;border:1px solid var(--border-strong);background:var(--surface-2);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:.8125rem;flex-shrink:0;overflow:hidden}",
      ".lquiz-target-avatar img{width:100%;height:100%;object-fit:cover}",
      ".lquiz-target-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}",
      ".lquiz-target-info strong{font-size:.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".lquiz-target-info small{font-size:.75rem;color:var(--text-secondary);font-variant-numeric:tabular-nums}",
      ".lquiz-target-act{padding:4px 9px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:.75rem;font-weight:700;white-space:nowrap}",

      /* Panggung efek skill */
      ".lquiz-fx-stage{position:absolute;inset:0;z-index:6;pointer-events:none;overflow:hidden}",
      ".lquiz-fx-stage.lquiz-fx-ulti{background:radial-gradient(circle at 50% 50%,var(--fx-a,transparent) 0%,transparent 70%);background-blend-mode:screen}",
      ".lquiz-fx-svg{position:absolute;inset:0;width:100%;height:100%;filter:drop-shadow(0 0 6px var(--fx-a,transparent))}",
      ".lquiz-fx-svg *{transform-box:fill-box;transform-origin:center}",
      ".lqfx-hop{animation:lqfxHop .95s cubic-bezier(.3,.7,.4,1) both}",
      ".lqfx-rise{animation:lqfxRise 1s ease-out both}",
      ".lqfx-ring{animation:lqfxRing .95s ease-out both}",
      ".lqfx-flash{animation:lqfxFlash .8s steps(1,end) both}",
      ".lqfx-draw{stroke-dasharray:100;animation:lqfxDraw .9s ease-out both}",
      ".lqfx-sweep{animation:lqfxSweep .85s cubic-bezier(.4,0,.6,1) both}",
      ".lqfx-lasso{animation:lqfxLasso 1s ease-in-out both}",
      ".lqfx-drift{animation:lqfxDrift 1.1s ease-out both}",
      ".lqfx-blob{animation:lqfxBlob 1s ease-out both}",
      ".lqfx-dome{animation:lqfxDome 1.5s ease-out both}",
      ".lqfx-twinkle{animation:lqfxTwinkle .9s ease-in-out both}",
      ".lquiz-fx-ulti .lquiz-fx-svg *{animation-duration:1.4s}",
      "@keyframes lqfxHop{0%{transform:translateY(50px) scaleX(.5);opacity:0}30%{transform:translateY(-70px) scaleX(1);opacity:1}55%{transform:translateY(0)}75%{transform:translateY(-34px)}100%{transform:translateY(24px);opacity:0}}",
      "@keyframes lqfxRise{0%{transform:translateY(60px) scale(.6);opacity:0}25%{opacity:1}100%{transform:translateY(-130px) scale(1.1);opacity:0}}",
      "@keyframes lqfxRing{0%{transform:scale(.1);opacity:1}100%{transform:scale(2.6);opacity:0}}",
      "@keyframes lqfxFlash{0%{opacity:0}15%{opacity:1}30%{opacity:.1}45%{opacity:1}65%{opacity:.2}80%{opacity:1}100%{opacity:0}}",
      "@keyframes lqfxDraw{0%{stroke-dashoffset:100;opacity:1}55%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}}",
      "@keyframes lqfxSweep{0%{transform:translateX(-520px);opacity:0}15%{opacity:1}85%{opacity:1}100%{transform:translateX(520px);opacity:0}}",
      "@keyframes lqfxLasso{0%{transform:scale(2.3) rotate(0deg);opacity:0}30%{opacity:1}75%{transform:scale(.62) rotate(200deg);opacity:1}100%{transform:scale(.55) rotate(240deg);opacity:0}}",
      "@keyframes lqfxDrift{0%{transform:translate(0,0);opacity:0}20%{opacity:1}100%{transform:translate(var(--dx,90px),var(--dy,-60px));opacity:0}}",
      "@keyframes lqfxBlob{0%{transform:translateY(30px) scale(.2);opacity:0}40%{opacity:.95;transform:translateY(calc(var(--ty,-120px) * .6)) scale(1.1)}100%{transform:translateY(var(--ty,-120px)) scale(.8);opacity:0}}",
      "@keyframes lqfxDome{0%{transform:scale(.3);opacity:0}25%{transform:scale(1);opacity:1}75%{opacity:1}100%{transform:scale(1.04);opacity:0}}",
      "@keyframes lqfxTwinkle{0%{transform:scale(0) rotate(0deg);opacity:0}50%{transform:scale(1.2) rotate(90deg);opacity:1}100%{transform:scale(0) rotate(180deg);opacity:0}}",
      "@media (prefers-reduced-motion:reduce){.lquiz-timer-urgent,.lquiz-card .option-btn.correct,.lquiz-card .option-btn.wrong,.lquiz-autobar,.lquiz-countdown-fill{animation:none}.lquiz-autobar{width:100%}.lquiz-fx-stage{display:none}}"
    ].join("");
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------------------
  // Efek visual skill 9 karakter (SVG + CSS). viewBox 400 x 300.
  // ---------------------------------------------------------------------------
  function safeColor(c, fallback) {
    return (typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : fallback;
  }
  function attrs(o) {
    var s = "";
    for (var k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) s += " " + k + '="' + o[k] + '"'; }
    return s;
  }
  function sh(tag, o) { return "<" + tag + attrs(o) + "/>"; }
  function dl(n, extra) { return "animation-delay:" + n + "s;" + (extra || ""); }

  function attackBody(id, P, A) {
    var out = "";
    var i;
    if (id === "pocong") {
      // Kain kafan melompat bergelombang
      [[80, 0], [60, 0.12], [40, 0.24]].forEach(function (r, n) {
        out += sh("ellipse", { "class": "lqfx-hop", cx: 200 + (n - 1) * 70, cy: 232, rx: r[0], ry: 16, fill: P, stroke: A, "stroke-width": 3, style: dl(r[1]) });
      });
      out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: "M20 252 Q80 218 140 252 T260 252 T380 252", stroke: A, "stroke-width": 5, fill: "none" });
    } else if (id === "kuntilanak") {
      // Cincin kabut + gelombang tawa menyamping
      [0, 0.2, 0.4].forEach(function (d, n) {
        out += sh("circle", { "class": "lqfx-ring", cx: 200, cy: 150, r: 36, fill: "none", stroke: n % 2 ? P : A, "stroke-width": 6, style: dl(d) });
      });
      [90, 150, 210].forEach(function (y, n) {
        out += '<g transform="translate(30 ' + y + ')">' + sh("path", { "class": "lqfx-drift", d: "M0 0 q20 -20 40 0 t40 0 t40 0", stroke: n % 2 ? A : P, "stroke-width": 7, fill: "none", "stroke-linecap": "round", style: dl(n * 0.12, "--dx:190px;--dy:0px;") }) + "</g>";
      });
    } else if (id === "ermus") {
      // Semburan cairan kental menggelembung dari bawah
      for (i = 0; i < 7; i++) {
        out += sh("circle", { "class": "lqfx-blob", cx: 50 + i * 50, cy: 272, r: 20 + (i * 7) % 16, fill: i % 2 ? P : A, stroke: i % 2 ? A : P, "stroke-width": 3, style: dl(i * 0.06, "--ty:-" + (110 + (i * 37) % 90) + "px;") });
      }
      for (i = 0; i < 5; i++) {
        out += sh("rect", { "class": "lqfx-drift", x: 70 + i * 62, y: 70, width: 7, height: 26, rx: 3, fill: A, style: dl(0.2 + i * 0.08, "--dx:0px;--dy:120px;") });
      }
    } else if (id === "pikachu") {
      // Petir zig-zag
      [[0, 0], [90, 0.14]].forEach(function (b) {
        var pts = [200, -10, 170, 70, 215, 85, 160, 170, 205, 185, 150, 290].map(function (v, n) { return n % 2 === 0 ? v + b[0] - 45 : v; });
        var pts2 = pts.join(",").replace(/(-?\d+),(-?\d+),?/g, "$1,$2 ").trim();
        out += sh("polyline", { "class": "lqfx-flash", points: pts2, fill: "none", stroke: P, "stroke-width": 11, "stroke-linejoin": "round", style: dl(b[1]) });
        out += sh("polyline", { "class": "lqfx-flash", points: pts2, fill: "none", stroke: A, "stroke-width": 4, "stroke-linejoin": "round", style: dl(b[1]) });
      });
      for (i = 0; i < 6; i++) {
        out += sh("circle", { "class": "lqfx-twinkle", cx: 60 + i * 56, cy: 60 + (i * 53) % 190, r: 7, fill: i % 2 ? A : P, style: dl(0.1 + i * 0.07) });
      }
    } else if (id === "catwoman") {
      // Lecutan cambuk / cakar diagonal
      ["M50 30 Q170 120 340 275", "M20 70 Q140 150 300 285", "M95 10 Q210 100 370 240"].forEach(function (d, n) {
        out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: d, fill: "none", stroke: n % 2 ? P : A, "stroke-width": 8 - n, "stroke-linecap": "round", style: dl(n * 0.12) });
      });
      out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: "M300 40 Q250 90 210 130", fill: "none", stroke: A, "stroke-width": 4, "stroke-linecap": "round", style: dl(0.3) });
    } else if (id === "wonderwoman") {
      // Lasso emas mengetat
      out += sh("circle", { "class": "lqfx-lasso", cx: 200, cy: 150, r: 85, fill: "none", stroke: A, "stroke-width": 9, "stroke-dasharray": "18 8" });
      out += sh("circle", { "class": "lqfx-lasso", cx: 200, cy: 150, r: 62, fill: "none", stroke: P, "stroke-width": 5, style: dl(0.08) });
      out += sh("polygon", { "class": "lqfx-twinkle", points: "200,118 208,142 232,142 213,157 220,181 200,167 180,181 187,157 168,142 192,142", fill: A, stroke: P, "stroke-width": 2, style: dl(0.4) });
    } else if (id === "hulk") {
      // Hentakan tanah: gelombang kejut, retakan, serpihan
      [0, 0.14, 0.28].forEach(function (d) {
        out += sh("ellipse", { "class": "lqfx-ring", cx: 200, cy: 252, rx: 24, ry: 7, fill: "none", stroke: A, "stroke-width": 6, style: dl(d) });
      });
      ["200,258 150,215 162,188", "200,258 252,210 238,178", "200,258 198,200 214,168"].forEach(function (p, n) {
        out += sh("polyline", { "class": "lqfx-draw", pathLength: 100, points: p, fill: "none", stroke: A, "stroke-width": 6, "stroke-linejoin": "round", style: dl(0.05 * n) });
      });
      for (i = 0; i < 6; i++) {
        out += sh("rect", { "class": "lqfx-rise", x: 90 + i * 44, y: 236, width: 14, height: 14, fill: P, stroke: A, "stroke-width": 2, style: dl(0.05 * i) });
      }
    } else if (id === "godzilla") {
      // Sinar plasma menyapu horizontal
      out += sh("rect", { "class": "lqfx-sweep", x: 20, y: 122, width: 320, height: 56, rx: 28, fill: A, "fill-opacity": 0.85, stroke: P, "stroke-width": 3 });
      out += sh("rect", { "class": "lqfx-sweep", x: 40, y: 142, width: 280, height: 16, rx: 8, fill: "#ffffff", "fill-opacity": 0.92, style: dl(0.03) });
      for (i = 0; i < 4; i++) {
        out += sh("polygon", { "class": "lqfx-flash", points: (18 + i * 22) + ",292 " + (30 + i * 22) + ",250 " + (42 + i * 22) + ",292", fill: P, stroke: A, "stroke-width": 2, style: dl(i * 0.05) });
      }
    } else { // thanos
      // Jentikan: cincin infinity + debu menghilang
      var inf = "M200 150 C170 100 110 100 110 150 S170 200 200 150 S290 100 290 150 S230 200 200 150";
      out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: inf, fill: "none", stroke: A, "stroke-width": 9, "stroke-linecap": "round" });
      out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: inf, fill: "none", stroke: P, "stroke-width": 3, "stroke-linecap": "round", style: dl(0.05) });
      for (i = 0; i < 16; i++) {
        out += sh("rect", { "class": "lqfx-drift", x: 90 + (i * 23) % 210, y: 100 + (i * 41) % 110, width: 7, height: 7, fill: i % 2 ? P : A, style: dl(0.2 + i * 0.03, "--dx:" + (60 + (i * 17) % 90) + "px;--dy:-" + (30 + (i * 13) % 70) + "px;") });
      }
    }
    return out;
  }

  function shieldBody(id, P, A) {
    var out = sh("path", { "class": "lqfx-dome", d: "M50 272 A150 150 0 0 1 350 272 Z", fill: A, "fill-opacity": 0.2, stroke: P, "stroke-width": 7 });
    out += sh("path", { "class": "lqfx-dome", d: "M78 272 A122 122 0 0 1 322 272", fill: "none", stroke: A, "stroke-width": 3, "stroke-dasharray": "10 8", style: dl(0.08) });
    var i;
    if (id === "pocong") {
      ["M70 236 q30 -20 60 0 t60 0 t60 0 t60 0", "M90 206 q28 -18 56 0 t56 0 t56 0"].forEach(function (d, n) {
        out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: d, fill: "none", stroke: n ? A : P, "stroke-width": 5, "stroke-linecap": "round", style: dl(n * 0.1) });
      });
    } else if (id === "kuntilanak") {
      out += sh("path", { "class": "lqfx-twinkle", d: "M215 90 a32 32 0 1 0 0 64 a24 24 0 1 1 0 -64 z", fill: P, stroke: A, "stroke-width": 3 });
      for (i = 0; i < 3; i++) out += sh("ellipse", { "class": "lqfx-drift", cx: 110 + i * 90, cy: 250, rx: 40, ry: 9, fill: P, "fill-opacity": 0.55, style: dl(i * 0.1, "--dx:30px;--dy:-30px;") });
    } else if (id === "ermus") {
      for (i = 0; i < 6; i++) out += sh("circle", { "class": "lqfx-drift", cx: 100 + i * 40, cy: 150 + (i % 3) * 14, r: 9, fill: A, stroke: P, "stroke-width": 2, style: dl(0.1 + i * 0.07, "--dx:0px;--dy:70px;") });
    } else if (id === "pikachu") {
      for (i = 0; i < 4; i++) {
        var bx = 90 + i * 70;
        out += sh("polyline", { "class": "lqfx-flash", points: bx + ",120 " + (bx - 10) + ",150 " + (bx + 6) + ",152 " + (bx - 6) + ",186", fill: "none", stroke: i % 2 ? A : P, "stroke-width": 5, "stroke-linejoin": "round", style: dl(i * 0.08) });
      }
    } else if (id === "catwoman") {
      out += sh("polygon", { "class": "lqfx-twinkle", points: "150,120 165,70 185,112", fill: A, stroke: P, "stroke-width": 3 });
      out += sh("polygon", { "class": "lqfx-twinkle", points: "215,112 235,70 250,120", fill: A, stroke: P, "stroke-width": 3, style: dl(0.06) });
      ["M90 190 L150 200", "M90 214 L150 212", "M310 190 L250 200", "M310 214 L250 212"].forEach(function (d, n) {
        out += sh("path", { "class": "lqfx-draw", pathLength: 100, d: d, fill: "none", stroke: P, "stroke-width": 4, "stroke-linecap": "round", style: dl(0.1 + n * 0.05) });
      });
    } else if (id === "wonderwoman") {
      out += sh("circle", { "class": "lqfx-ring", cx: 120, cy: 200, r: 22, fill: "none", stroke: A, "stroke-width": 7 });
      out += sh("circle", { "class": "lqfx-ring", cx: 280, cy: 200, r: 22, fill: "none", stroke: A, "stroke-width": 7, style: dl(0.1) });
      out += sh("polygon", { "class": "lqfx-twinkle", points: "200,128 208,152 232,152 213,167 220,191 200,177 180,191 187,167 168,152 192,152", fill: P, stroke: A, "stroke-width": 2 });
    } else if (id === "hulk") {
      for (i = 0; i < 5; i++) {
        out += sh("rect", { "class": "lqfx-rise", x: 100 + (i % 3) * 66, y: 160 + Math.floor(i / 3) * 40, width: 58, height: 32, rx: 4, fill: P, "fill-opacity": 0.6, stroke: A, "stroke-width": 3, style: dl(i * 0.06) });
      }
    } else if (id === "godzilla") {
      for (i = 0; i < 3; i++) {
        for (var j = 0; j < 5 - i; j++) {
          out += sh("path", { "class": "lqfx-twinkle", d: "M" + (110 + j * 45 + i * 22) + " " + (240 - i * 34) + " q22 -26 44 0", fill: "none", stroke: i % 2 ? P : A, "stroke-width": 4, "stroke-linecap": "round", style: dl(i * 0.08 + j * 0.03) });
        }
      }
    } else { // thanos
      for (i = 0; i < 6; i++) {
        var ang = Math.PI * (0.12 + i * 0.152);
        out += sh("circle", { "class": "lqfx-twinkle", cx: Math.round(200 - Math.cos(ang) * 138), cy: Math.round(272 - Math.sin(ang) * 138), r: 11, fill: i % 2 ? P : A, stroke: "#ffffff", "stroke-width": 2, style: dl(i * 0.07) });
      }
    }
    return out;
  }

  function buildFxMarkup(id, kind, P, A) {
    var body = kind === "shield" ? shieldBody(id, P, A) : attackBody(id, P, A);
    return '<svg class="lquiz-fx-svg" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">' + body + "</svg>";
  }

  // Ikon kecil tombol aksi (statis, tanpa data pengguna)
  var ICON_ATTACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19L19 5M14 5h5v5M5 14l5 5"/></svg>';
  var ICON_SHIELD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.500-7-4.500-7-9V6z"/></svg>';
  var ICON_ULTI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L5 14h6l-1 8 8-12h-6z"/></svg>';

  function getTimerSeconds(type, difficulty) {
    var base = type === "tf" ? 15 : ((type === "arrange" || type === "guess" || type === "match") ? 30 : 22);
    if (difficulty === "mudah") return base + 6;
    if (difficulty === "sulit") return Math.max(12, base - 4);
    return base;
  }

  // Ringkas penjelasan menjadi satu kalimat pendek
  function oneSentence(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    var m = t.match(/^(.+?[.!?])(\s|$)/);
    var s = m ? m[1] : t;
    if (s.length > 170) {
      s = s.slice(0, 160);
      s = s.slice(0, s.lastIndexOf(" ") > 60 ? s.lastIndexOf(" ") : 160).replace(/[,;:\s]+$/, "") + "...";
    }
    if ((s.match(/\$/g) || []).length % 2 === 1) s = s.slice(0, s.lastIndexOf("$")).replace(/\s+$/, "");
    if ((s.match(/`/g) || []).length % 2 === 1) s = s.slice(0, s.lastIndexOf("`")).replace(/\s+$/, "");
    return s;
  }

  function resolveCharacter(cfg) {
    var list = (window.LENTERA_CONFIG && Array.isArray(window.LENTERA_CONFIG.CHARACTERS)) ? window.LENTERA_CONFIG.CHARACTERS : [];
    var ch = cfg.character && cfg.character.id ? cfg.character : null;
    var base = list.filter(function (c) { return ch && c.id === ch.id; })[0] || (ch ? null : list[0]) || null;
    var merged = {};
    [base, ch].forEach(function (src) {
      if (!src) return;
      for (var k in src) { if (Object.prototype.hasOwnProperty.call(src, k)) merged[k] = src[k]; }
    });
    if (!merged.id) merged.id = "pocong";
    merged.fxId = KNOWN_CHARS.indexOf(merged.id) !== -1 ? merged.id : "pocong";
    merged.primary = safeColor(merged.primary, "#E6E2D8");
    merged.accent = safeColor(merged.accent, "#6B7278");
    merged.name = merged.name || "Karakter";
    return merged;
  }

  function coinMultiplier(cfg) {
    var byId = DIFFICULTY_COIN_MULT[cfg.difficulty];
    if (byId) return byId;
    var m = Number(cfg.scoreMultiplier);
    return (isFinite(m) && m > 0) ? m : 1;
  }

  function create(mountEl, cfg) {
    var stageCount = Math.max(3, Math.min(10, Number(cfg.stageCount) || 3));
    var qPerStage = Math.max(5, Math.min(10, Number(cfg.questionsPerStage) || 10));
    var totalQuestions = stageCount * qPerStage;
    var isMabar = Boolean(cfg.isMabar && cfg.roomCode);
    var charInfo = resolveCharacter(cfg);
    var coinMult = coinMultiplier(cfg);

    // Seed unik per pemain agar soal antar peserta berbeda (anti-contek)
    var playerSeed = String(cfg.seed || Date.now()) + "::" + String(cfg.uid || "solo");
    var rs = (cfg.resumeState && typeof cfg.resumeState === "object") ? cfg.resumeState : null;
    var questions;
    if (rs && !isMabar && Array.isArray(rs.questions) && rs.questions.length > 0) {
      questions = rs.questions.slice();
    } else {
      questions = CONTENT.buildPlayerQuestionSet({
        subject: cfg.subject || "indonesia",
        fallbackSubject: cfg.fallbackSubject || "indonesia",
        totalCount: totalQuestions,
        difficulty: cfg.difficulty || "sedang",
        playerSeed: playerSeed,
        aiItems: cfg.aiItems || [],
        useLocalFallback: Boolean(cfg.useLocalFallback)
      });
    }
    if (cfg.subject === "chat" && questions.length > 0 && questions.length < totalQuestions) {
      totalQuestions = questions.length;
      qPerStage = questions.length;
      stageCount = 1;
    }

    var state = "playing"; // playing | feedback | powerup | stage-break | paused | ended
    var isTransitioning = false; // pengunci: true sejak jawaban dievaluasi sampai soal berikutnya tampil
    var transitionToken = 0; // membatalkan timeout lama bila sudah lompat lebih dulu
    var feedbackAt = 0;
    var index = rs ? Math.max(0, Math.min(questions.length - 1, Number(rs.currentIndex) || 0)) : 0;
    var score = rs ? Math.max(0, Number(rs.score) || 0) : 0;
    var streak = rs ? Math.max(0, Number(rs.streak) || 0) : 0;
    var bestStreak = rs ? Math.max(streak, Number(rs.bestStreak) || 0) : 0;
    var correctCount = rs ? Math.max(0, Number(rs.correctCount) || 0) : 0;
    var wrongCount = rs ? Math.max(0, Number(rs.wrongCount) || 0) : 0;
    var pendingResumeTime = (rs && Number(rs.timeLeft) > 0) ? Math.max(5, Math.floor(Number(rs.timeLeft))) : 0;
    var timeLeft = pendingResumeTime || 22;
    var timerId = null;
    var autoNextTimer = null;
    var strategyTimer = null;
    var alertTimer = null;
    var fxTimer = null;
    var attackAttrTimer = null;
    var pulseTimer = null;

    // Ekonomi koin
    var coinsFromCorrect = rs ? Math.max(0, Number(rs.coinsFromCorrect) || 0) : 0; // akumulasi desimal (10 x pengali), dibulatkan saat selesai
    var levelsDone = rs ? Math.max(0, Number(rs.levelsDone) || 0) : 0;

    // Status Tempur Mabar
    var energy = rs ? Math.max(0, Number(rs.energy) || 0) : 0; // Energi Aksi: +1 tiap 3 jawaban benar beruntun
    var hasSecretShield = rs ? Boolean(rs.hasSecretShield) : false;
    var ultiCharge = rs ? Math.max(0, Math.min(3, Number(rs.ultiCharge) || 0)) : 0; // 0..3
    var immuneUntil = rs ? (Number(rs.immuneUntil) || 0) : 0;
    var unsubEvents = null;
    var attackFxActive = false;

    // ----------------------------------------------------------------- DOM
    injectFx();
    mountEl.textContent = "";
    var root = document.createElement("div");
    root.className = "lquiz-wrap";

    // Banner notifikasi
    var alertBar = document.createElement("div");
    alertBar.className = "lquiz-alert hidden";

    // Kartu permainan utama (dilindungi anti-copy)
    var qCard = document.createElement("div");
    qCard.className = "lquiz-card no-select";
    qCard.dataset.char = charInfo.fxId;
    qCard.style.setProperty("--fx-a", charInfo.accent);

    // Header Kartu Soal: badge topik + kapsul timer + bilah progres tipis
    var qHead = document.createElement("div");
    qHead.className = "lquiz-qhead";
    var typeBadge = document.createElement("span");
    typeBadge.className = "quiz-category-tag";

    var timerBadge = document.createElement("span");
    timerBadge.className = "lquiz-timer-pill";
    timerBadge.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
    var timerTextEl = document.createElement("span");
    timerTextEl.textContent = "22 dtk";
    timerBadge.appendChild(timerTextEl);
    qHead.appendChild(typeBadge);
    qHead.appendChild(timerBadge);

    var progTrack = document.createElement("div");
    progTrack.className = "progress-track lquiz-prog-track";
    var progFill = document.createElement("div");
    progFill.className = "progress-fill";
    progTrack.appendChild(progFill);

    // Kotak pertanyaan
    var qBox = document.createElement("div");
    qBox.className = "lquiz-qbox";
    var diagramSlot = document.createElement("div");
    var promptEl = document.createElement("h3");
    promptEl.className = "quiz-question";
    qBox.appendChild(diagramSlot);
    qBox.appendChild(promptEl);

    var interactiveSlot = document.createElement("div");
    interactiveSlot.className = "lquiz-interactive";

    // Umpan balik auto-advance (tanpa tombol)
    var fbBox = document.createElement("div");
    fbBox.className = "quiz-feedback hidden";
    fbBox.setAttribute("role", "status");
    fbBox.setAttribute("aria-live", "polite");
    var fbTitle = document.createElement("strong");
    var fbDesc = document.createElement("p");
    var fbBar = document.createElement("span");
    fbBar.className = "lquiz-autobar";
    fbBox.appendChild(fbTitle);
    fbBox.appendChild(fbDesc);

    // Bar Status Tempur Mabar (.lquiz-combat-bar)
    var combatBar = document.createElement("div");
    combatBar.className = "lquiz-combat-bar";

    var heroBox = document.createElement("div");
    heroBox.className = "lquiz-hero-mini";
    var heroCanvas = document.createElement("canvas");
    var heroMeta = document.createElement("div");
    heroMeta.className = "lquiz-hero-meta";
    var energyEl = document.createElement("span");
    energyEl.className = "lquiz-energy";
    var shieldSlot = document.createElement("span");
    shieldSlot.className = "lquiz-shield-slot";
    shieldSlot.innerHTML = ICON_SHIELD;
    var shieldText = document.createElement("span");
    shieldSlot.appendChild(shieldText);
    heroMeta.appendChild(energyEl);
    heroMeta.appendChild(shieldSlot);
    heroBox.appendChild(heroCanvas);
    heroBox.appendChild(heroMeta);

    var ultiWrap = document.createElement("div");
    ultiWrap.className = "lquiz-ulti-wrap";
    var ultiMeter = document.createElement("div");
    ultiMeter.className = "lquiz-ulti-meter";
    var ultiLbl = document.createElement("span");
    ultiLbl.className = "lquiz-ulti-label";
    ultiLbl.textContent = "Ulti";
    var ultiSegsWrap = document.createElement("div");
    ultiSegsWrap.className = "lquiz-ulti-segs";
    var ultiSegs = [];
    for (var sg = 0; sg < MAX_ENERGY; sg++) {
      var seg = document.createElement("span");
      seg.className = "lquiz-ulti-seg";
      ultiSegs.push(seg);
      ultiSegsWrap.appendChild(seg);
    }
    var ultiCountEl = document.createElement("span");
    ultiCountEl.className = "lquiz-ulti-count";
    ultiMeter.appendChild(ultiLbl);
    ultiMeter.appendChild(ultiSegsWrap);
    ultiMeter.appendChild(ultiCountEl);

    var combatBtns = document.createElement("div");
    combatBtns.className = "lquiz-combat-btns";
    var strategyBtn = document.createElement("button");
    strategyBtn.type = "button";
    strategyBtn.className = "lquiz-btn-tactic";
    strategyBtn.innerHTML = ICON_ATTACK + "<span>Strategi</span>";

    var ultLaunchBtn = document.createElement("button");
    ultLaunchBtn.type = "button";
    ultLaunchBtn.className = "lquiz-btn-ulti";
    ultLaunchBtn.innerHTML = ICON_ULTI + "<span>Lepas Ulti</span>";

    combatBtns.appendChild(strategyBtn);
    combatBtns.appendChild(ultLaunchBtn);
    ultiWrap.appendChild(ultiMeter);
    ultiWrap.appendChild(combatBtns);

    combatBar.appendChild(heroBox);
    combatBar.appendChild(ultiWrap);

    qCard.appendChild(qHead);
    qCard.appendChild(progTrack);
    qCard.appendChild(qBox);
    qCard.appendChild(interactiveSlot);
    qCard.appendChild(fbBox);
    qCard.appendChild(combatBar);

    // Overlay Jeda Bersih (menutupi kartu soal saat Solo dijeda atau Mabar dijeda Moderator)
    var pauseOverlay = document.createElement("div");
    pauseOverlay.className = "lquiz-pause-overlay hidden";
    pauseOverlay.setAttribute("role", "dialog");
    pauseOverlay.setAttribute("aria-modal", "true");
    var pauseIco = document.createElement("div");
    pauseIco.className = "lquiz-pause-ico";
    pauseIco.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
    var pauseTitle = document.createElement("h4");
    pauseTitle.className = "lquiz-pause-title";
    pauseTitle.textContent = "Permainan Dijeda";
    var pauseDesc = document.createElement("p");
    pauseDesc.className = "lquiz-pause-desc";
    pauseDesc.textContent = "Timer berhenti sejenak. Klik Lanjutkan saat siap.";
    var pauseResumeBtn = document.createElement("button");
    pauseResumeBtn.type = "button";
    pauseResumeBtn.className = "btn btn-primary btn-sm lquiz-pause-resume";
    pauseResumeBtn.textContent = "Lanjutkan";
    pauseOverlay.appendChild(pauseIco);
    pauseOverlay.appendChild(pauseTitle);
    pauseOverlay.appendChild(pauseDesc);
    pauseOverlay.appendChild(pauseResumeBtn);
    qCard.appendChild(pauseOverlay);

    // Panel Overlay Strategi & Pilih Target
    var powerOverlay = document.createElement("div");
    powerOverlay.className = "lquiz-power-panel hidden";

    // Panel jeda antar level
    var stageBreakBox = document.createElement("div");
    stageBreakBox.className = "lquiz-stage-break hidden";

    root.appendChild(alertBar);
    root.appendChild(qCard);
    root.appendChild(powerOverlay);
    root.appendChild(stageBreakBox);
    mountEl.appendChild(root);

    // Ikon karakter aktif pada bar status tempur
    function drawHero() {
      var U = window.LenteraUtils;
      if (U && typeof U.drawSpriteCanvas === "function" && U.drawSpriteCanvas(heroCanvas, charInfo, 36, 46, "idle", 0)) {
        return;
      }
      if (heroCanvas.parentNode === heroBox) {
        var fb = document.createElement("span");
        fb.className = "lquiz-hero-fallback";
        fb.style.background = charInfo.primary;
        fb.style.color = charInfo.accent;
        fb.textContent = String(charInfo.name || "?").charAt(0).toUpperCase();
        heroBox.replaceChild(fb, heroCanvas);
      }
    }
    drawHero();
    var heroRedraw1 = setTimeout(function () { if (heroCanvas.parentNode === heroBox) drawHero(); }, 400);
    var heroRedraw2 = setTimeout(function () { if (heroCanvas.parentNode === heroBox) drawHero(); }, 1400);

    // ----------------------------------------------------------- Utilitas
    function currentStageNum() {
      return Math.min(stageCount, Math.floor(index / qPerStage) + 1);
    }

    function canAnswer() {
      return state === "playing" && !isTransitioning;
    }

    function clearTimers() {
      if (timerId) { clearInterval(timerId); timerId = null; }
      if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
      if (strategyTimer) { clearInterval(strategyTimer); strategyTimer = null; }
    }

    function showAlert(msg, isDanger) {
      alertBar.textContent = msg;
      alertBar.classList.remove("hidden", "alert-danger", "alert-ok");
      alertBar.classList.add(isDanger ? "alert-danger" : "alert-ok");
      if (alertTimer) clearTimeout(alertTimer);
      alertTimer = setTimeout(function () {
        alertTimer = null;
        if (state === "ended") return;
        alertBar.classList.add("hidden");
      }, 3600);
    }

    function pulseCardClass(cls, ms) {
      if (!qCard || state === "ended") return;
      if (pulseTimer) { clearTimeout(pulseTimer); pulseTimer = null; }
      qCard.classList.remove("is-entering", "is-shaking", "is-correct-glow");
      void qCard.offsetWidth;
      qCard.classList.add(cls);
      pulseTimer = setTimeout(function () {
        pulseTimer = null;
        if (qCard && state !== "ended") qCard.classList.remove(cls);
      }, ms || 420);
    }

    function coinsNow() { return Math.round(coinsFromCorrect) + levelsDone * COIN_LEVEL_BONUS; }

    // --------------------------------------------------- Efek skill karakter
    function syncShieldAttr() {
      if (hasSecretShield && !attackFxActive) qCard.dataset.shieldChar = charInfo.fxId;
      else delete qCard.dataset.shieldChar;
    }

    function playSkillFx(kind) {
      if (state === "ended") return;
      var old = qCard.querySelector(".lquiz-fx-stage");
      if (old) old.remove();
      if (fxTimer) { clearTimeout(fxTimer); fxTimer = null; }
      var stage = document.createElement("div");
      stage.className = "lquiz-fx-stage" + (kind === "ulti" ? " lquiz-fx-ulti" : "");
      stage.dataset.fxType = kind === "shield" ? "shield" : "attack";
      stage.dataset.char = charInfo.fxId;
      stage.innerHTML = buildFxMarkup(charInfo.fxId, kind === "shield" ? "shield" : "attack", charInfo.primary, charInfo.accent);
      qCard.appendChild(stage);

      if (kind !== "shield") {
        // Animasi kartu bawaan css/style.css (data-attack-char); perisai dijeda agar tidak bentrok.
        attackFxActive = true;
        syncShieldAttr();
        qCard.dataset.attackChar = charInfo.fxId;
        if (attackAttrTimer) clearTimeout(attackAttrTimer);
        attackAttrTimer = setTimeout(function () {
          attackAttrTimer = null;
          if (state === "ended" || !qCard) return;
          delete qCard.dataset.attackChar;
          attackFxActive = false;
          syncShieldAttr();
        }, 900);
      }
      fxTimer = setTimeout(function () {
        if (stage.parentNode) stage.remove();
        fxTimer = null;
      }, kind === "ulti" ? 1700 : 1300);
    }

    // ----------------------------------------------------------- HUD & aksi
    function refreshActions() {
      var live = isMabar && state === "playing" && !isTransitioning;
      var hasEnergy = energy > 0;
      for (var i = 0; i < ultiSegs.length; i++) {
        ultiSegs[i].classList.toggle("filled", i < ultiCharge);
      }
      ultiCountEl.textContent = ultiCharge + "/" + MAX_ENERGY;

      if (!isMabar) {
        energyEl.textContent = "Mode Solo";
        shieldSlot.classList.remove("is-active");
        shieldText.textContent = "Perisai: Mabar";
        strategyBtn.disabled = true;
        ultLaunchBtn.disabled = true;
        ultLaunchBtn.classList.remove("is-charged");
        ultLaunchBtn.innerHTML = ICON_ULTI + "<span>Ulti Mabar</span>";
        return;
      }

      energyEl.textContent = "Energi: " + energy;
      shieldSlot.classList.toggle("is-active", hasSecretShield);
      shieldText.textContent = hasSecretShield ? "Perisai Aktif" : "Perisai Kosong";

      strategyBtn.disabled = !(live && (hasEnergy || ultiCharge >= MAX_ENERGY));
      ultLaunchBtn.disabled = !(live && (ultiCharge >= MAX_ENERGY || hasEnergy));
      ultLaunchBtn.classList.toggle("is-charged", ultiCharge >= MAX_ENERGY);
      ultLaunchBtn.innerHTML = ICON_ULTI + "<span>" + (ultiCharge >= MAX_ENERGY ? "Lepas Ulti!" : "Isi Ulti") + "</span>";
      strategyBtn.title = "Buka pilihan Serang, Perisai, atau Ulti";
      ultLaunchBtn.title = ultiCharge >= MAX_ENERGY
        ? "Lepaskan Ulti yang menembus perisai lawan (20% maks 350)."
        : "Isi 1 energi ke bar Ulti (" + ultiCharge + "/3).";
    }

    function syncTimerPillStyle() {
      timerTextEl.textContent = timeLeft + " dtk";
      timerBadge.classList.toggle("lquiz-timer-urgent", timeLeft <= 5 && timeLeft > 0);
      timerBadge.classList.toggle("lquiz-timer-warn", timeLeft > 5 && timeLeft < 8);
    }

    function pushHud() {
      var st = currentStageNum();
      var inStageIdx = Math.min((index % qPerStage) + 1, qPerStage);
      syncTimerPillStyle();
      if (cfg.onHudUpdate) {
        cfg.onHudUpdate({
          progress: "Stg " + st + "/" + stageCount + " \u00b7 " + inStageIdx + "/" + qPerStage,
          score: score,
          lives: null,
          combo: streak,
          timer: timeLeft + " dtk"
        });
      }
      refreshActions();
    }

    function emitSnapshot() {
      if (state === "ended" || typeof cfg.onSnapshot !== "function") return;
      var nextIdx = (state === "feedback" || state === "stage-break") ? Math.min(questions.length, index + 1) : index;
      cfg.onSnapshot({
        uid: cfg.uid || "solo",
        gameType: cfg.gameType || "lentera-quiz",
        subject: cfg.subject || "indonesia",
        stageCount: stageCount,
        questionsPerStage: qPerStage,
        difficulty: cfg.difficulty || "sedang",
        timePerQuestion: cfg.timePerQuestion,
        scoreMultiplier: coinMult,
        seed: cfg.seed || "",
        roomCode: cfg.roomCode || "",
        isMabar: isMabar,
        questions: isMabar ? undefined : questions,
        currentIndex: nextIdx,
        score: score,
        streak: streak,
        bestStreak: bestStreak,
        correctCount: correctCount,
        wrongCount: wrongCount,
        timeLeft: timeLeft,
        coinsFromCorrect: coinsFromCorrect,
        levelsDone: levelsDone,
        energy: energy,
        hasSecretShield: hasSecretShield,
        ultiCharge: ultiCharge,
        immuneUntil: immuneUntil,
        character: charInfo,
        playerName: cfg.playerName || "Pemain",
        savedAt: Date.now()
      });
    }

    function syncScore(force) {
      if (cfg.onScore) {
        cfg.onScore({
          score: score,
          stage: currentStageNum(),
          missionsDone: correctCount,
          finished: state === "ended"
        }, Boolean(force));
      }
      if (force) emitSnapshot();
    }

    // === Menerima Serangan / Ulti dari Pemain Lain via RTDB ===
    function handleIncomingEvent(ev) {
      if (!ev || state === "ended") return;
      var now = Date.now();

      if (ev.type === "mod-warn") {
        showAlert(ev.message || "Peringatan Moderator: tetap fokus di layar kuis.", true);
        return;
      }

      if (ev.type === "shield-blocked") {
        showAlert("Seranganmu ke " + (ev.fromName || "lawan") + " tertahan Perisai Rahasia!", true);
        return;
      }

      if (ev.type === "attack" || ev.type === "ulti") {
        var isUlti = ev.type === "ulti";
        if (now < immuneUntil) {
          showAlert("Serangan " + (ev.fromName || "lawan") + " gagal karena masa kebal aktif.", false);
          return;
        }

        if (!isUlti && hasSecretShield) {
          hasSecretShield = false;
          syncShieldAttr();
          CORE.Sound.shield();
          playSkillFx("shield");
          showAlert("Perisai Rahasiamu menahan serangan dari " + (ev.fromName || "lawan") + "!", false);
          if (ev.fromUid) {
            FB.sendQuizEvent(cfg.roomCode, ev.fromUid, {
              type: "shield-blocked",
              fromUid: cfg.uid,
              fromName: cfg.playerName || "Pemain"
            });
          }
          refreshActions();
          return;
        }

        // Kena serangan atau Ulti (Ulti menembus perisai!)
        if (isUlti && hasSecretShield) { hasSecretShield = false; syncShieldAttr(); }
        var pct = isUlti ? 0.20 : 0.10;
        var cap = isUlti ? 350 : 150;
        var stolen = Math.min(cap, Math.max(0, Math.round(score * pct)));
        score = Math.max(0, score - stolen);
        immuneUntil = now + 25000; // Kebal 25 detik setelah kena serang

        CORE.Sound.wrong();
        pulseCardClass("is-shaking", 400);
        if (isUlti) {
          root.classList.add("lquiz-ultied");
          setTimeout(function () { root.classList.remove("lquiz-ultied"); }, 2800);
          showAlert((ev.fromName || "Lawan") + " menggunakan Ulti: -" + stolen + " poin.", true);
        } else {
          showAlert((ev.fromName || "Lawan") + " menyerangmu: -" + stolen + " poin.", true);
        }

        if (ev.fromUid && stolen > 0) {
          FB.sendQuizEvent(cfg.roomCode, ev.fromUid, {
            type: "steal-reward",
            fromUid: cfg.uid,
            fromName: cfg.playerName || "Pemain",
            points: stolen,
            isUlti: isUlti
          });
        }
        pushHud();
        syncScore(true);
        return;
      }

      if (ev.type === "steal-reward") {
        var gained = Math.max(0, Math.min(350, Number(ev.points) || 0));
        score += gained;
        CORE.Sound.correct(streak || 1);
        pulseCardClass("is-correct-glow", 480);
        showAlert((ev.isUlti ? "ULTI" : "Serangan") + " sukses ke " + (ev.fromName || "target") + "! +" + gained + " poin.", false);
        pushHud();
        syncScore(true);
      }
    }

    if (isMabar && cfg.uid) {
      unsubEvents = FB.subscribeQuizEvents(cfg.roomCode, cfg.uid, handleIncomingEvent);
    }

    // === Panel Pilih Target Serang / Ulti (Kartu Lawan Ramah Jempol) ===
    function openTargetPicker(isUlti, onDone) {
      var rivals = (typeof cfg.getOpponents === "function" ? cfg.getOpponents() : [])
        .filter(function (p) { return p.uid !== cfg.uid && !p.kicked; })
        .sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); })
        .slice(0, 8);

      powerOverlay.textContent = "";
      var head = document.createElement("div");
      head.className = "lquiz-strategy-head";
      var h = document.createElement("h4");
      h.textContent = isUlti ? "Pilih Target Ulti" : "Pilih Target Serangan";
      head.appendChild(h);
      powerOverlay.appendChild(head);

      if (!rivals.length) {
        var note = document.createElement("p");
        note.className = "step-note";
        note.textContent = "Belum ada lawan lain di ruang. Bonus +80 poin diberikan sebagai gantinya.";
        powerOverlay.appendChild(note);
        score += 80;
        syncScore(true);
        setTimeout(function () { onDone(true); }, 1200);
        return;
      }

      var charList = (window.LENTERA_CONFIG && Array.isArray(window.LENTERA_CONFIG.CHARACTERS)) ? window.LENTERA_CONFIG.CHARACTERS : [];
      var list = document.createElement("div");
      list.className = "lquiz-target-list";
      var picked = false;
      rivals.forEach(function (rv) {
        var chObj = charList.filter(function (c) { return c.id === rv.characterId; })[0];
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lquiz-target-card";

        var av = document.createElement("span");
        av.className = "lquiz-target-avatar";
        if (chObj && chObj.avatar) {
          var img = document.createElement("img");
          img.src = chObj.avatar;
          img.alt = "";
          img.onerror = function () { av.textContent = String(rv.name || "P").charAt(0).toUpperCase(); };
          av.appendChild(img);
        } else {
          av.textContent = String(rv.name || "P").charAt(0).toUpperCase();
        }

        var info = document.createElement("span");
        info.className = "lquiz-target-info";
        var nm = document.createElement("strong");
        nm.textContent = rv.name || "Pemain";
        var sc = document.createElement("small");
        sc.textContent = String(Number(rv.score) || 0) + " poin \u00b7 Stage " + (rv.stage || 1);
        info.appendChild(nm);
        info.appendChild(sc);

        var act = document.createElement("span");
        act.className = "lquiz-target-act";
        act.textContent = isUlti ? "Ulti -20%" : "Serang -10%";

        btn.appendChild(av);
        btn.appendChild(info);
        btn.appendChild(act);
        btn.addEventListener("click", function () {
          if (picked) return;
          picked = true;
          CORE.Sound.unlock();
          if (isUlti) CORE.Sound.ulti(); else CORE.Sound.throwRock();
          FB.sendQuizEvent(cfg.roomCode, rv.uid, {
            type: isUlti ? "ulti" : "attack",
            fromUid: cfg.uid,
            fromName: cfg.playerName || "Pemain"
          });
          showAlert((isUlti ? "ULTI" : "Serangan") + " dikirim ke " + (rv.name || "lawan") + "!", false);
          onDone(true);
        });
        list.appendChild(btn);
      });
      powerOverlay.appendChild(list);

      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-outline btn-sm";
      cancel.style.alignSelf = "flex-start";
      cancel.textContent = "Batal";
      cancel.addEventListener("click", function () {
        if (picked) return;
        picked = true;
        onDone(false);
      });
      powerOverlay.appendChild(cancel);
    }

    function resumeFromOverlay() {
      if (state === "ended") return;
      if (strategyTimer) { clearInterval(strategyTimer); strategyTimer = null; }
      powerOverlay.classList.add("hidden");
      qCard.classList.remove("hidden");
      state = "playing";
      pushHud();
      startQuestionTimer();
    }

    // Pemilihan target: waktu soal dibekukan, soal disembunyikan sementara.
    function beginTargetPick(isUlti) {
      if ((state !== "playing" && state !== "powerup") || !isMabar) return;
      state = "powerup";
      clearTimers();
      refreshActions();
      qCard.classList.add("hidden");
      powerOverlay.classList.remove("hidden");
      openTargetPicker(isUlti, function (sent) {
        if (state === "ended") return;
        powerOverlay.classList.add("hidden");
        qCard.classList.remove("hidden");
        state = "playing";
        if (sent) {
          if (isUlti) ultiCharge = 0; else energy = Math.max(0, energy - 1);
          playSkillFx(isUlti ? "ulti" : "attack");
        }
        pushHud();
        startQuestionTimer();
      });
    }

    // Overlay Strategi: 3 kartu taktis sejajar (Serang / Perisai / Ulti) + hitung mundur 6 detik
    function openStrategyOverlay() {
      if (!canAnswer() || !isMabar) return;
      if (energy < 1 && ultiCharge < MAX_ENERGY) return;
      state = "powerup";
      clearTimers();
      refreshActions();
      qCard.classList.add("hidden");
      powerOverlay.classList.remove("hidden");
      powerOverlay.textContent = "";

      var secLeft = 6;
      var head = document.createElement("div");
      head.className = "lquiz-strategy-head";
      var h = document.createElement("h4");
      h.textContent = "Pilih Strategi Tempur";
      var timerSpan = document.createElement("span");
      timerSpan.className = "lquiz-strategy-timer";
      timerSpan.textContent = "Otomatis tutup " + secLeft + " dtk";
      head.appendChild(h);
      head.appendChild(timerSpan);

      var track = document.createElement("div");
      track.className = "lquiz-countdown-track";
      var fill = document.createElement("div");
      fill.className = "lquiz-countdown-fill";
      track.appendChild(fill);

      var grid = document.createElement("div");
      grid.className = "lquiz-strategy-grid";

      function makeCard(iconSvg, title, desc, costLabel, disabled, isUltiCard, onClick) {
        var c = document.createElement("button");
        c.type = "button";
        c.className = "lquiz-strategy-card" + (isUltiCard ? " is-ulti-card" : "");
        c.disabled = Boolean(disabled);
        var ico = document.createElement("span");
        ico.className = "lquiz-strategy-ico";
        ico.innerHTML = iconSvg;
        var st = document.createElement("strong");
        st.textContent = title;
        var sm = document.createElement("small");
        sm.textContent = desc;
        var badge = document.createElement("span");
        badge.className = "lquiz-strategy-cost";
        badge.textContent = costLabel;
        c.appendChild(ico);
        c.appendChild(st);
        c.appendChild(sm);
        c.appendChild(badge);
        c.addEventListener("click", onClick);
        return c;
      }

      var cardAtk = makeCard(
        ICON_ATTACK,
        "Serang",
        "Ambil 10% poin lawan (maks 150)",
        energy >= 1 ? "1 Energi" : "Energi habis",
        energy < 1,
        false,
        function () {
          if (strategyTimer) { clearInterval(strategyTimer); strategyTimer = null; }
          CORE.Sound.unlock();
          beginTargetPick(false);
        }
      );

      var cardShd = makeCard(
        ICON_SHIELD,
        "Perisai",
        "Tahan 1 serangan lawan diam-diam",
        hasSecretShield ? "Sudah Aktif" : (energy >= 1 ? "1 Energi" : "Energi habis"),
        energy < 1 || hasSecretShield,
        false,
        function () {
          if (strategyTimer) { clearInterval(strategyTimer); strategyTimer = null; }
          CORE.Sound.unlock();
          energy = Math.max(0, energy - 1);
          hasSecretShield = true;
          syncShieldAttr();
          CORE.Sound.shield();
          playSkillFx("shield");
          showAlert("Perisai Rahasia diaktifkan!", false);
          resumeFromOverlay();
        }
      );

      var ultReady = ultiCharge >= MAX_ENERGY;
      var cardUlt = makeCard(
        ICON_ULTI,
        "Ulti",
        ultReady ? "Tembus perisai, ambil 20% poin (maks 350)" : "Isi 1 segmen bar energi Ulti",
        ultReady ? "SIAP LEPAS" : ("1 Energi (" + ultiCharge + "/" + MAX_ENERGY + ")"),
        !ultReady && energy < 1,
        true,
        function () {
          if (strategyTimer) { clearInterval(strategyTimer); strategyTimer = null; }
          CORE.Sound.unlock();
          if (ultiCharge >= MAX_ENERGY) {
            beginTargetPick(true);
            return;
          }
          energy = Math.max(0, energy - 1);
          ultiCharge = Math.min(MAX_ENERGY, ultiCharge + 1);
          CORE.Sound.select();
          if (ultiCharge >= MAX_ENERGY) {
            showAlert("Ulti penuh! Pilih target sekarang.", false);
            beginTargetPick(true);
          } else {
            showAlert("Energi Ulti terisi (" + ultiCharge + "/" + MAX_ENERGY + ").", false);
            resumeFromOverlay();
          }
        }
      );

      grid.appendChild(cardAtk);
      grid.appendChild(cardShd);
      grid.appendChild(cardUlt);

      var closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "btn btn-outline btn-sm";
      closeBtn.style.alignSelf = "flex-start";
      closeBtn.textContent = "Simpan Energi & Lanjut";
      closeBtn.addEventListener("click", resumeFromOverlay);

      powerOverlay.appendChild(head);
      powerOverlay.appendChild(track);
      powerOverlay.appendChild(grid);
      powerOverlay.appendChild(closeBtn);

      strategyTimer = setInterval(function () {
        if (state !== "powerup") {
          clearInterval(strategyTimer);
          strategyTimer = null;
          return;
        }
        secLeft -= 1;
        if (secLeft <= 0) {
          resumeFromOverlay();
          return;
        }
        timerSpan.textContent = "Otomatis tutup " + secLeft + " dtk";
      }, 1000);
    }

    strategyBtn.addEventListener("click", function () {
      if (!canAnswer() || !isMabar) return;
      CORE.Sound.unlock();
      openStrategyOverlay();
    });

    ultLaunchBtn.addEventListener("click", function () {
      if (!canAnswer() || !isMabar) return;
      CORE.Sound.unlock();
      if (ultiCharge >= MAX_ENERGY) {
        beginTargetPick(true);
        return;
      }
      if (energy < 1) return;
      energy -= 1;
      ultiCharge = Math.min(MAX_ENERGY, ultiCharge + 1);
      CORE.Sound.select();
      if (ultiCharge >= MAX_ENERGY) {
        showAlert("Ulti siap! Pilih target.", false);
        beginTargetPick(true);
      } else {
        showAlert("Energi Ulti bertambah (" + ultiCharge + "/" + MAX_ENERGY + ").", false);
        refreshActions();
      }
    });

    // === Render 7 Variasi Soal ===
    function renderInteractive(q) {
      interactiveSlot.textContent = "";

      // 1, 2, 3, 6: Pilihan Ganda / Benar-Salah / Sambung Kata / Tebak Gambar
      if (q.type === "mcq" || q.type === "tf" || q.type === "chain" || q.type === "diagram") {
        var optList = document.createElement("div");
        optList.className = "quiz-options";
        var letters = ["A", "B", "C", "D"];

        q.options.forEach(function (optText, idx) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "option-btn";
          var keyEl = document.createElement("span");
          keyEl.className = "option-key";
          keyEl.textContent = q.type === "tf" ? (idx === 0 ? "B" : "S") : (letters[idx] || String(idx + 1));
          var txtEl = document.createElement("span");
          CONTENT.renderRichText(txtEl, optText);

          btn.appendChild(keyEl);
          btn.appendChild(txtEl);
          btn.addEventListener("click", function () {
            if (!canAnswer()) return;
            CORE.Sound.unlock();
            CORE.Sound.select();
            var allBtns = optList.querySelectorAll(".option-btn");
            allBtns.forEach(function (b, i) {
              b.disabled = true;
              if (i === q.answer) b.classList.add("correct");
              if (i === idx && idx !== q.answer) b.classList.add("wrong");
            });
            evaluateAnswer(idx === q.answer, false);
          });
          optList.appendChild(btn);
        });
        interactiveSlot.appendChild(optList);
        return;
      }

      // 4: Susun Kata / Urutan (Tap-to-Order super ramah HP potret!)
      if (q.type === "arrange") {
        var rng = CONTENT.createRng(playerSeed + ":arr:" + index);
        var shuffled = CONTENT.shuffle(q.steps, rng);
        if (shuffled.length > 1 && shuffled.every(function (s, i) { return s === q.steps[i]; })) {
          var tmp = shuffled[0]; shuffled[0] = shuffled[1]; shuffled[1] = tmp;
        }
        var chosen = [];

        var chosenBox = document.createElement("div");
        chosenBox.className = "arrange-slots";
        var poolBox = document.createElement("div");
        poolBox.className = "arrange-pool";
        var btnRow = document.createElement("div");
        btnRow.className = "quiz-feedback-actions";
        btnRow.style.marginTop = "12px";

        var resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "btn btn-outline btn-sm";
        resetBtn.textContent = "Ulang urutan";
        var submitBtn = document.createElement("button");
        submitBtn.type = "button";
        submitBtn.className = "btn btn-primary btn-sm";
        submitBtn.textContent = "Periksa urutan";
        submitBtn.disabled = true;

        function redrawArrange() {
          chosenBox.textContent = "";
          if (!chosen.length) {
            var ph = document.createElement("span");
            ph.className = "step-note";
            ph.textContent = "Ketuk kartu di bawah ini sesuai urutan yang tepat.";
            chosenBox.appendChild(ph);
          } else {
            chosen.forEach(function (stepIdx, orderPos) {
              var chip = document.createElement("button");
              chip.type = "button";
              chip.className = "arrange-chip selected";
              CONTENT.renderRichText(chip, (orderPos + 1) + ". " + shuffled[stepIdx]);
              chip.disabled = !canAnswer();
              chip.addEventListener("click", function () {
                if (!canAnswer()) return;
                chosen.splice(orderPos, 1);
                redrawArrange();
              });
              chosenBox.appendChild(chip);
            });
          }

          poolBox.textContent = "";
          shuffled.forEach(function (stepText, sIdx) {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "arrange-chip";
            CONTENT.renderRichText(btn, stepText);
            var used = chosen.indexOf(sIdx) !== -1;
            btn.disabled = used || !canAnswer();
            btn.addEventListener("click", function () {
              if (!canAnswer() || used) return;
              CORE.Sound.unlock();
              CORE.Sound.select();
              chosen.push(sIdx);
              redrawArrange();
            });
            poolBox.appendChild(btn);
          });

          submitBtn.disabled = chosen.length !== q.steps.length || !canAnswer();
        }

        resetBtn.addEventListener("click", function () {
          if (!canAnswer()) return;
          chosen = [];
          redrawArrange();
        });

        submitBtn.addEventListener("click", function () {
          if (!canAnswer() || chosen.length !== q.steps.length) return;
          var isCorrect = chosen.every(function (sIdx, pos) {
            return shuffled[sIdx] === q.steps[pos];
          });
          submitBtn.disabled = true;
          resetBtn.disabled = true;
          evaluateAnswer(isCorrect, false);
        });

        btnRow.appendChild(resetBtn);
        btnRow.appendChild(submitBtn);
        interactiveSlot.appendChild(chosenBox);
        interactiveSlot.appendChild(poolBox);
        interactiveSlot.appendChild(btnRow);
        redrawArrange();
        return;
      }

      // 5: Tebak Kata (Isian singkat + petunjuk)
      if (q.type === "guess") {
        var hintLine = document.createElement("p");
        hintLine.className = "step-note";
        hintLine.style.marginBottom = "10px";
        hintLine.textContent = "Petunjuk: " + (q.hint || (q.answerText.length + " karakter"));

        var form = document.createElement("form");
        form.className = "short-answer-form";
        var inp = document.createElement("input");
        inp.type = "text";
        inp.className = "text-input";
        inp.placeholder = "Ketik jawabanmu...";
        inp.autocomplete = "off";
        var btn = document.createElement("button");
        btn.type = "submit";
        btn.className = "btn btn-primary";
        btn.textContent = "Jawab";

        form.appendChild(inp);
        form.appendChild(btn);
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          if (!canAnswer()) return;
          var given = inp.value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
          var target = String(q.answerText || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
          inp.disabled = true;
          btn.disabled = true;
          evaluateAnswer(Boolean(given) && given === target, false);
        });

        interactiveSlot.appendChild(hintLine);
        interactiveSlot.appendChild(form);
        setTimeout(function () { if (inp.isConnected && canAnswer()) inp.focus(); }, 50);
        return;
      }

      // 7: Pasangkan Cepat (3 pasang kiri & kanan, tap kiri lalu tap kanan)
      if (q.type === "match") {
        var rngM = CONTENT.createRng(playerSeed + ":match:" + index);
        var leftItems = q.pairs.map(function (p, i) { return { id: i, text: p[0], matched: false }; });
        var rightItems = CONTENT.shuffle(q.pairs.map(function (p, i) { return { id: i, text: p[1], matched: false }; }), rngM);
        var selLeft = -1;
        var mistakes = 0;
        var matchedTotal = 0;

        var grid = document.createElement("div");
        grid.className = "match-mini-grid";
        var colL = document.createElement("div");
        colL.className = "match-col";
        var colR = document.createElement("div");
        colR.className = "match-col";
        grid.appendChild(colL);
        grid.appendChild(colR);

        function redrawMatch() {
          colL.textContent = "";
          colR.textContent = "";

          leftItems.forEach(function (it, i) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "match-btn" + (it.matched ? " correct" : (selLeft === i ? " active" : ""));
            b.disabled = it.matched || !canAnswer();
            CONTENT.renderRichText(b, it.text);
            b.addEventListener("click", function () {
              if (!canAnswer() || it.matched) return;
              CORE.Sound.unlock();
              CORE.Sound.select();
              selLeft = i;
              redrawMatch();
            });
            colL.appendChild(b);
          });

          rightItems.forEach(function (it) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "match-btn" + (it.matched ? " correct" : "");
            b.disabled = it.matched || !canAnswer() || selLeft === -1;
            CONTENT.renderRichText(b, it.text);
            b.addEventListener("click", function () {
              if (!canAnswer() || selLeft === -1 || it.matched) return;
              if (leftItems[selLeft].id === it.id) {
                leftItems[selLeft].matched = true;
                it.matched = true;
                matchedTotal += 1;
                selLeft = -1;
                CORE.Sound.correct();
                if (matchedTotal >= leftItems.length) {
                  redrawMatch();
                  evaluateAnswer(mistakes <= 1, false);
                } else {
                  redrawMatch();
                }
              } else {
                mistakes += 1;
                selLeft = -1;
                CORE.Sound.wrong();
                b.classList.add("wrong");
                setTimeout(function () { if (b.isConnected && canAnswer()) redrawMatch(); }, 400);
              }
            });
            colR.appendChild(b);
          });
        }

        interactiveSlot.appendChild(grid);
        redrawMatch();
      }
    }

    function startQuestionTimer() {
      clearTimers();
      timerId = setInterval(function () {
        if (state !== "playing" || isTransitioning) return;
        timeLeft -= 1;
        pushHud();
        if (timeLeft > 0 && timeLeft % 2 === 0) emitSnapshot();
        if (timeLeft <= 5 && timeLeft > 0) CORE.Sound.tick();
        if (timeLeft <= 0) {
          evaluateAnswer(false, true);
        }
      }, 1000);
    }

    function renderQuestion() {
      state = "playing";
      isTransitioning = false;
      transitionToken += 1; // batalkan sisa timeout transisi sebelumnya
      timerBadge.classList.remove("lquiz-timer-urgent", "lquiz-timer-warn");
      var q = questions[index];
      var stageIdx = index % qPerStage;
      progFill.style.width = Math.round((stageIdx / qPerStage) * 100) + "%";
      typeBadge.textContent = (TYPE_LABELS[q.type] || "Kuis") + (q.topic ? (" \u00b7 " + q.topic) : "");
      fbBox.classList.add("hidden");
      fbBox.classList.remove("lquiz-fb-ok", "lquiz-fb-bad");
      if (fbBar.parentNode) fbBar.parentNode.removeChild(fbBar);

      diagramSlot.textContent = "";
      if (q.type === "diagram" && q.diagramId) {
        diagramSlot.appendChild(CONTENT.buildDiagramSvg(q.diagramId));
      }

      CONTENT.renderRichText(promptEl, q.prompt);
      renderInteractive(q);
      pulseCardClass("is-entering", 300);

      if (pendingResumeTime > 0) {
        timeLeft = pendingResumeTime;
        pendingResumeTime = 0;
      } else {
        timeLeft = getTimerSeconds(q.type, cfg.difficulty);
      }
      pushHud();
      emitSnapshot();
      startQuestionTimer();
    }

    // Mengunci semua kontrol soal dan menyorot jawaban benar (termasuk saat waktu habis)
    function lockAndReveal(q) {
      interactiveSlot.querySelectorAll("button, input").forEach(function (el) { el.disabled = true; });
      if (q.type === "mcq" || q.type === "tf" || q.type === "chain" || q.type === "diagram") {
        var opts = interactiveSlot.querySelectorAll(".option-btn");
        if (opts[q.answer]) opts[q.answer].classList.add("correct");
      }
    }

    function evaluateAnswer(isCorrect, timedOut) {
      // Pengunci tunggal: hanya evaluasi pertama yang lolos (klik ganda, timer habis bersamaan, dsb.)
      if (isTransitioning || state !== "playing") return;
      isTransitioning = true;
      state = "feedback";
      clearTimers();
      timerBadge.classList.remove("lquiz-timer-urgent", "lquiz-timer-warn");
      CORE.Sound.unlock();

      var q = questions[index];
      lockAndReveal(q);

      var titleText;
      if (isCorrect) {
        correctCount += 1;
        streak += 1;
        if (streak > bestStreak) bestStreak = streak;
        var gain = 100 + Math.min(60, timeLeft * 2) + Math.min(80, (streak - 1) * 15);
        score += gain;
        coinsFromCorrect += COIN_PER_CORRECT * coinMult;
        CORE.Sound.correct(streak);
        pulseCardClass("is-correct-glow", 480);
        titleText = "Benar +" + gain + " poin" + (streak >= 3 ? (" | Beruntun x" + streak) : "") + " | Koin sesi " + coinsNow();
        if (isMabar && streak > 0 && streak % 3 === 0 && index + 1 < questions.length && energy < MAX_ENERGY * 2) {
          energy += 1;
          showAlert("Energi Aksi +1! Ketuk Strategi di bar bawah.", false);
        }
      } else {
        wrongCount += 1;
        streak = 0;
        CORE.Sound.wrong();
        pulseCardClass("is-shaking", 400);
        if (CORE.Haptics) CORE.Haptics.vibrate(50);
        titleText = timedOut ? "Waktu habis" : "Belum tepat";
      }

      var expl = oneSentence(q.explanation);
      if (!isCorrect && q.type === "guess" && q.answerText) {
        expl = "Jawaban: " + q.answerText + (expl ? ". " + expl : ".");
      }
      fbTitle.textContent = titleText;
      CONTENT.renderRichText(fbDesc, expl);
      fbDesc.classList.toggle("hidden", !expl);
      fbBox.classList.remove("hidden", "lquiz-fb-ok", "lquiz-fb-bad");
      fbBox.classList.add(isCorrect ? "lquiz-fb-ok" : "lquiz-fb-bad");
      fbBox.appendChild(fbBar);
      // Mulai ulang animasi bar auto-lanjut
      fbBar.style.animation = "none";
      void fbBar.offsetWidth;
      fbBar.style.animation = "";
      feedbackAt = Date.now();

      pushHud();
      syncScore(true);

      var token = ++transitionToken;
      autoNextTimer = setTimeout(function () {
        if (token !== transitionToken || state !== "feedback") return;
        advanceIndex();
      }, ADVANCE_DELAY_MS);
    }

    // Lewati sisa jeda 1,2 detik (Enter); tetap lewat pengunci tunggal
    function skipFeedbackDelay() {
      if (state !== "feedback" || !isTransitioning) return;
      if (Date.now() - feedbackAt < 350) return;
      transitionToken += 1;
      if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
      advanceIndex();
    }

    function advanceIndex() {
      if (state === "ended") return;
      var prevStage = currentStageNum();
      var levelDone = ((index + 1) % qPerStage === 0) || (index + 1 >= questions.length);
      var levelBonusGiven = false;
      if (levelDone) {
        levelsDone += 1;
        levelBonusGiven = true;
      }
      index += 1;

      if (index >= questions.length) {
        finishGame();
        return;
      }

      var nextStage = currentStageNum();
      if (nextStage > prevStage) {
        showStageIntermission(prevStage, nextStage, levelBonusGiven);
      } else {
        renderQuestion();
      }
    }

    function showStageIntermission(doneStage, nextStage, bonusGiven) {
      state = "stage-break";
      isTransitioning = true;
      clearTimers();
      if (typeof CORE.Sound.stageClear === "function") CORE.Sound.stageClear();
      refreshActions();
      qCard.classList.add("hidden");
      stageBreakBox.classList.remove("hidden");
      stageBreakBox.textContent = "";

      var h = document.createElement("h3");
      h.textContent = "Level " + doneStage + " selesai";
      var p = document.createElement("p");
      p.className = "quiz-desc";
      p.textContent = "Skor sementaramu: " + score + " poin" + (bonusGiven ? (" | Bonus level +" + COIN_LEVEL_BONUS + " koin") : "") + " | Koin sesi: " + coinsNow() + ". Bersiap masuk ke Level " + nextStage + " dari " + stageCount + "...";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary btn-sm";
      btn.textContent = "Masuk Level " + nextStage;

      var token = ++transitionToken;
      function resume() {
        if (token !== transitionToken || state !== "stage-break") return;
        transitionToken += 1;
        clearTimers();
        stageBreakBox.classList.add("hidden");
        qCard.classList.remove("hidden");
        renderQuestion();
      }
      btn.addEventListener("click", resume);

      stageBreakBox.appendChild(h);
      stageBreakBox.appendChild(p);
      stageBreakBox.appendChild(btn);

      autoNextTimer = setTimeout(resume, LEVEL_BREAK_MS);
    }

    function finishGame() {
      if (state === "ended") return;
      state = "ended";
      isTransitioning = true;
      clearTimers();
      if (unsubEvents) { unsubEvents(); unsubEvents = null; }
      CORE.Sound.win();
      syncScore(true);

      var answered = correctCount + wrongCount;
      var accuracy = answered > 0 ? correctCount / answered : 0;
      var victory = accuracy >= WIN_ACCURACY;
      var coinsCorrect = Math.round(coinsFromCorrect);
      var coinsLevels = levelsDone * COIN_LEVEL_BONUS;
      var coinsWin = victory ? COIN_WIN_BONUS : 0;
      var coinsEarned = coinsCorrect + coinsLevels + coinsWin;

      if (cfg.onFinish) {
        cfg.onFinish({
          victory: victory,
          score: score,
          coinsEarned: coinsEarned,
          coinBreakdown: { correct: coinsCorrect, levels: coinsLevels, win: coinsWin, multiplier: coinMult },
          correct: correctCount,
          wrong: wrongCount,
          extraLabel: "Beruntun terbaik",
          extraValue: "x" + bestStreak
        });
      }
    }

    function applyPenalty(pts, msg) {
      score = Math.max(0, score - pts);
      showAlert(msg || ("Moderator mengurangi " + pts + " poin."), true);
      pushHud();
      syncScore(true);
    }

    // Pintasan keyboard: A-D / 1-4 memilih jawaban (B / S untuk Benar-Salah), Enter = lewati jeda sorotan
    function onQuizKey(e) {
      var tg = e.target && e.target.tagName;
      if (tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (state === "feedback" && (e.code === "Enter" || e.code === "NumpadEnter")) {
        e.preventDefault();
        skipFeedbackDelay();
        return;
      }
      if (!canAnswer()) return;
      var q = questions[index];
      if (!q || (q.type !== "mcq" && q.type !== "tf" && q.type !== "chain" && q.type !== "diagram")) return;
      var map = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3 };
      if (q.type === "tf") { map.KeyB = 0; map.KeyS = 1; } else { map.KeyA = 0; map.KeyB = 1; map.KeyC = 2; map.KeyD = 3; }
      if (!(e.code in map)) return;
      var btns = interactiveSlot.querySelectorAll(".option-btn");
      var target = btns[map[e.code]];
      if (target && !target.disabled) { e.preventDefault(); target.click(); }
    }
    function onUnloadSnapshot() { emitSnapshot(); }
    window.addEventListener("pagehide", onUnloadSnapshot);
    document.addEventListener("keydown", onQuizKey);

    var externalPaused = false;
    var pausedFromState = "playing";

    function applyPauseUI(paused, byModerator) {
      qCard.classList.toggle("is-paused", Boolean(paused));
      pauseOverlay.classList.toggle("hidden", !paused);
      if (byModerator) {
        pauseTitle.textContent = "Permainan Dijeda Moderator";
        pauseDesc.textContent = "Moderator menjeda seluruh peserta sementara. Timer akan lanjut otomatis saat Moderator menekan Lanjutkan Semua.";
        pauseResumeBtn.classList.add("hidden");
      } else {
        pauseTitle.textContent = "Permainan Dijeda";
        pauseDesc.textContent = "Timer berhenti di sisa " + timeLeft + " detik. Tekan Lanjutkan untuk kembali menjawab.";
        pauseResumeBtn.classList.remove("hidden");
      }
    }

    function pauseSolo() {
      if (isMabar || state !== "playing" || isTransitioning) return false;
      pausedFromState = "playing";
      state = "paused";
      clearTimers();
      applyPauseUI(true, false);
      emitSnapshot();
      if (typeof cfg.onPauseChange === "function") cfg.onPauseChange(true);
      return true;
    }

    function resumeSolo() {
      if (isMabar || state !== "paused" || externalPaused) return false;
      state = "playing";
      applyPauseUI(false, false);
      pushHud();
      startQuestionTimer();
      if (typeof cfg.onPauseChange === "function") cfg.onPauseChange(false);
      return false;
    }

    function setExternalPause(paused) {
      var next = Boolean(paused);
      if (state === "ended" || next === externalPaused) return;
      externalPaused = next;
      if (next) {
        pausedFromState = state === "paused" ? pausedFromState : state;
        state = "paused";
        clearTimers();
        if (!powerOverlay.classList.contains("hidden")) powerOverlay.classList.add("hidden");
        applyPauseUI(true, true);
        if (typeof cfg.onPauseChange === "function") cfg.onPauseChange(true);
      } else {
        applyPauseUI(false, false);
        if (pausedFromState === "feedback") {
          state = "feedback";
          isTransitioning = true;
          advanceIndex();
        } else if (pausedFromState === "stage-break") {
          state = "playing";
          isTransitioning = false;
          stageBreakBox.classList.add("hidden");
          qCard.classList.remove("hidden");
          renderQuestion();
        } else {
          state = "playing";
          isTransitioning = false;
          pushHud();
          startQuestionTimer();
        }
        if (typeof cfg.onPauseChange === "function") cfg.onPauseChange(false);
      }
    }

    pauseResumeBtn.addEventListener("click", function () {
      if (isMabar || state !== "paused" || externalPaused) return;
      CORE.Sound.unlock();
      CORE.Sound.select();
      resumeSolo();
    });

    if (hasSecretShield) syncShieldAttr();
    renderQuestion();
    if (cfg.paused && isMabar) {
      setExternalPause(true);
    }

    return {
      getProtectedContainer: function () { return qCard; },
      applyPenalty: applyPenalty,
      setExternalPause: setExternalPause,
      togglePause: function () {
        if (isMabar || externalPaused) return externalPaused;
        if (state === "playing" && !isTransitioning) return pauseSolo();
        if (state === "paused") return resumeSolo();
        return false;
      },
      destroy: function () {
        state = "ended";
        isTransitioning = true;
        transitionToken += 1;
        clearTimers();
        [alertTimer, fxTimer, attackAttrTimer, pulseTimer, heroRedraw1, heroRedraw2].forEach(function (t) { if (t) clearTimeout(t); });
        alertTimer = fxTimer = attackAttrTimer = pulseTimer = heroRedraw1 = heroRedraw2 = null;
        window.removeEventListener("pagehide", onUnloadSnapshot);
        document.removeEventListener("keydown", onQuizKey);
        if (unsubEvents) { unsubEvents(); unsubEvents = null; }
      }
    };
  }

  return { create: create };
})();
