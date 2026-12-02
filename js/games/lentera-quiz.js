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
      "@keyframes lqPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.18)}}",
      "@keyframes lqPop{0%{transform:scale(1)}45%{transform:scale(1.035)}100%{transform:scale(1)}}",
      "@keyframes lqShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(3px)}}",
      "@keyframes lqAuto{from{width:0}to{width:100%}}",
      ".lquiz-timer-urgent{color:#d64545 !important;display:inline-block;animation:lqPulse .6s ease-in-out infinite}",
      ".lquiz-card .option-btn.correct{animation:lqPop .38s ease-out}",
      ".lquiz-card .option-btn.wrong{animation:lqShake .38s ease-out}",

      /* HUD ringkas */
      ".lquiz-hud{display:flex;gap:6px;margin-bottom:var(--space-2)}",
      ".lquiz-chip{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:5px 4px;text-align:center;line-height:1.15}",
      ".lquiz-chip-l{font-size:.625rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--text-secondary)}",
      ".lquiz-chip-v{font-size:.9375rem;font-variant-numeric:tabular-nums;white-space:nowrap}",
      ".lquiz-chip.lquiz-chip-combo{background:var(--primary-soft);border-color:var(--primary)}",

      /* Kotak soal */
      ".lquiz-qbox{padding:var(--space-3) var(--space-4);margin:var(--space-3) 0;border-radius:var(--radius-sm);background:var(--bg);border:1px solid var(--border);display:flex;flex-direction:column;gap:var(--space-2)}",
      ".lquiz-qbox .quiz-question{margin:0;font-size:1.125rem;line-height:1.55}",

      /* Opsi A-D responsif */
      ".lquiz-card .quiz-options{grid-template-columns:1fr}",
      "@media (min-width:640px){.lquiz-card .quiz-options{grid-template-columns:repeat(2,minmax(0,1fr))}}",

      /* Umpan balik auto-advance */
      ".lquiz-card .quiz-feedback.lquiz-fb-ok{border-color:var(--success);background:var(--success-soft)}",
      ".lquiz-card .quiz-feedback.lquiz-fb-bad{border-color:var(--danger);background:var(--danger-soft)}",
      ".lquiz-card .quiz-feedback{position:relative;overflow:hidden;margin-top:var(--space-3);padding:var(--space-3) var(--space-4)}",
      ".lquiz-card .quiz-feedback p{margin:var(--space-1) 0 var(--space-2)}",
      ".lquiz-autobar{position:absolute;left:0;bottom:0;height:3px;width:0;background:var(--primary);animation:lqAuto " + ADVANCE_DELAY_MS + "ms linear forwards}",
      ".lquiz-fb-ok .lquiz-autobar{background:var(--success)}",
      ".lquiz-fb-bad .lquiz-autobar{background:var(--danger)}",

      /* Bar aksi */
      ".lquiz-actions{display:grid;grid-template-columns:auto repeat(3,minmax(0,1fr));gap:var(--space-2);align-items:stretch;margin-top:var(--space-3);padding-top:var(--space-3);border-top:1px dashed var(--border-strong)}",
      ".lquiz-hero{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:56px}",
      ".lquiz-hero canvas{display:block;width:34px;height:50px}",
      ".lquiz-hero-fallback{width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.9375rem}",
      ".lquiz-energy{font-size:.6875rem;font-weight:700;color:var(--text-secondary);white-space:nowrap}",
      ".lquiz-act{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:52px;padding:6px 4px;border-radius:var(--radius-sm);border:1.5px solid var(--border-strong);background:var(--bg);color:var(--text);font:inherit;font-weight:700;font-size:.8125rem;cursor:pointer;transition:border-color .15s ease,background .15s ease,transform .1s ease}",
      ".lquiz-act svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
      ".lquiz-act small{font-size:.6875rem;font-weight:600;color:var(--text-secondary)}",
      ".lquiz-act:disabled{opacity:.5;cursor:default}",
      ".lquiz-act.lquiz-ready:not(:disabled){border-color:var(--primary);background:var(--primary-soft)}",
      ".lquiz-act.lquiz-ready:not(:disabled):active{transform:scale(.97)}",
      ".lquiz-act.lquiz-on{border-color:var(--success);background:var(--success-soft)}",
      "@media (max-width:420px){.lquiz-actions{grid-template-columns:repeat(3,minmax(0,1fr))}.lquiz-hero{grid-column:1 / -1;flex-direction:row;justify-content:center;gap:var(--space-2)}}",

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
      "@media (prefers-reduced-motion:reduce){.lquiz-timer-urgent,.lquiz-card .option-btn.correct,.lquiz-card .option-btn.wrong,.lquiz-autobar{animation:none}.lquiz-autobar{width:100%}.lquiz-fx-stage{display:none}}"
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
    var questions = CONTENT.buildPlayerQuestionSet({
      subject: cfg.subject || "indonesia",
      fallbackSubject: cfg.fallbackSubject || "indonesia",
      totalCount: totalQuestions,
      difficulty: cfg.difficulty || "sedang",
      playerSeed: playerSeed,
      aiItems: cfg.aiItems || []
    });
    if (cfg.subject === "chat" && questions.length > 0 && questions.length < totalQuestions) {
      totalQuestions = questions.length;
      qPerStage = questions.length;
      stageCount = 1;
    }

    var state = "playing"; // playing | feedback | powerup | stage-break | paused | ended
    var isTransitioning = false; // pengunci: true sejak jawaban dievaluasi sampai soal berikutnya tampil
    var transitionToken = 0; // membatalkan timeout lama bila sudah lompat lebih dulu
    var feedbackAt = 0;
    var index = 0;
    var score = 0;
    var streak = 0;
    var bestStreak = 0;
    var correctCount = 0;
    var wrongCount = 0;
    var timeLeft = 22;
    var timerId = null;
    var autoNextTimer = null;
    var alertTimer = null;
    var fxTimer = null;
    var attackAttrTimer = null;

    // Ekonomi koin
    var coinsFromCorrect = 0; // akumulasi desimal (10 x pengali), dibulatkan saat selesai
    var levelsDone = 0;

    // Status Tempur Mabar
    var energy = 0; // Energi Aksi: +1 tiap 3 jawaban benar beruntun
    var hasSecretShield = false;
    var ultiCharge = 0; // 0..3
    var immuneUntil = 0;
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

    // HUD ringkas
    function makeChip(label) {
      var c = document.createElement("span");
      c.className = "hud-pill lquiz-chip";
      var l = document.createElement("small");
      l.className = "lquiz-chip-l";
      l.textContent = label;
      var v = document.createElement("strong");
      v.className = "lquiz-chip-v";
      c.appendChild(l);
      c.appendChild(v);
      return { el: c, val: v };
    }
    var hudRow = document.createElement("div");
    hudRow.className = "lquiz-hud";
    var chipLevel = makeChip("Level");
    var chipQ = makeChip("Soal");
    var chipTime = makeChip("Waktu");
    chipTime.val.classList.add("lquiz-timer-val");
    var chipScore = makeChip("Skor");
    var chipCombo = makeChip("Kombo");
    chipCombo.el.classList.add("lquiz-chip-combo", "hidden");
    [chipLevel, chipQ, chipTime, chipScore, chipCombo].forEach(function (c) { hudRow.appendChild(c.el); });
    var timerBadge = chipTime.val;

    var progTrack = document.createElement("div");
    progTrack.className = "progress-track";
    var progFill = document.createElement("div");
    progFill.className = "progress-fill";
    progTrack.appendChild(progFill);

    var typeBadge = document.createElement("span");
    typeBadge.className = "quiz-category-tag";
    typeBadge.style.marginTop = "var(--space-3)";
    typeBadge.style.marginBottom = "0";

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

    // Bar aksi: ikon karakter + Serang / Perisai / Ulti
    var actionBar = document.createElement("div");
    actionBar.className = "lquiz-actions";
    var heroBox = document.createElement("div");
    heroBox.className = "lquiz-hero";
    var heroCanvas = document.createElement("canvas");
    var energyEl = document.createElement("span");
    energyEl.className = "lquiz-energy";
    heroBox.appendChild(heroCanvas);
    heroBox.appendChild(energyEl);

    function makeActionBtn(iconSvg, label) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "lquiz-act";
      var ic = document.createElement("span");
      ic.innerHTML = iconSvg; // konstanta internal
      ic.style.display = "inline-flex";
      var t = document.createElement("span");
      t.textContent = label;
      var sub = document.createElement("small");
      b.appendChild(ic);
      b.appendChild(t);
      b.appendChild(sub);
      return { el: b, sub: sub };
    }
    var atkAct = makeActionBtn(ICON_ATTACK, "Serang");
    var shdAct = makeActionBtn(ICON_SHIELD, "Perisai");
    var ultAct = makeActionBtn(ICON_ULTI, "Ulti");
    actionBar.appendChild(heroBox);
    actionBar.appendChild(atkAct.el);
    actionBar.appendChild(shdAct.el);
    actionBar.appendChild(ultAct.el);

    qCard.appendChild(hudRow);
    qCard.appendChild(progTrack);
    qCard.appendChild(typeBadge);
    qCard.appendChild(qBox);
    qCard.appendChild(interactiveSlot);
    qCard.appendChild(fbBox);
    qCard.appendChild(actionBar);

    // Panel pilih target (Serang / Ulti)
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

    // Ikon karakter aktif pada bar aksi (sprite proyek; fallback inisial)
    function drawHero() {
      try {
        var dpr = Math.min(3, window.devicePixelRatio || 1);
        heroCanvas.width = Math.round(34 * dpr);
        heroCanvas.height = Math.round(50 * dpr);
        var ctx = heroCanvas.getContext("2d");
        if (!ctx || !window.LenteraSprite || typeof window.LenteraSprite.drawCharacter !== "function") throw new Error("no sprite");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, 34, 50);
        window.LenteraSprite.drawCharacter(ctx, { x: 2, y: 0, w: 30, h: 46, animState: "idle", phase: 0, facing: 1, character: charInfo });
      } catch (e) {
        if (heroCanvas.parentNode === heroBox) {
          var fb = document.createElement("span");
          fb.className = "lquiz-hero-fallback";
          fb.style.background = charInfo.primary;
          fb.style.color = charInfo.accent;
          fb.textContent = String(charInfo.name || "?").charAt(0).toUpperCase();
          heroBox.replaceChild(fb, heroCanvas);
        }
      }
    }
    drawHero();
    // Lembar sprite dimuat asinkron; gambar ulang sesaat setelah mount
    var heroRedraw1 = setTimeout(function () { if (heroCanvas.parentNode === heroBox) drawHero(); }, 500);
    var heroRedraw2 = setTimeout(function () { if (heroCanvas.parentNode === heroBox) drawHero(); }, 1600);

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
    }

    function showAlert(msg, isDanger) {
      alertBar.textContent = msg;
      alertBar.classList.remove("hidden", "alert-danger", "alert-ok");
      alertBar.classList.add(isDanger ? "alert-danger" : "alert-ok");
      if (alertTimer) clearTimeout(alertTimer);
      alertTimer = setTimeout(function () { alertBar.classList.add("hidden"); }, 3600);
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
      atkAct.el.disabled = !(live && hasEnergy);
      shdAct.el.disabled = !(live && hasEnergy && !hasSecretShield);
      ultAct.el.disabled = !(live && (ultiCharge >= MAX_ENERGY || (hasEnergy && ultiCharge < MAX_ENERGY)));
      atkAct.el.classList.toggle("lquiz-ready", live && hasEnergy);
      shdAct.el.classList.toggle("lquiz-ready", live && hasEnergy && !hasSecretShield);
      shdAct.el.classList.toggle("lquiz-on", hasSecretShield);
      ultAct.el.classList.toggle("lquiz-ready", live && (ultiCharge >= MAX_ENERGY || hasEnergy));
      if (!isMabar) {
        atkAct.sub.textContent = "Mabar";
        shdAct.sub.textContent = "Mabar";
        ultAct.sub.textContent = "Mabar";
        energyEl.textContent = "Mode Mabar";
        return;
      }
      atkAct.sub.textContent = hasEnergy ? "Siap" : "Butuh energi";
      shdAct.sub.textContent = hasSecretShield ? "Aktif" : (hasEnergy ? "Siap" : "Butuh energi");
      ultAct.sub.textContent = ultiCharge >= MAX_ENERGY ? "Lepas!" : (ultiCharge + " / " + MAX_ENERGY);
      energyEl.textContent = "Energi: " + energy;
      atkAct.el.title = "Ambil 10% poin lawan (maks 150). Butuh 1 energi.";
      shdAct.el.title = "Tahan satu serangan lawan secara tersembunyi. Butuh 1 energi.";
      ultAct.el.title = "Isi 1 energi ke Ulti; di 3/3 lepaskan Ulti yang menembus perisai.";
    }

    function pushHud() {
      var st = currentStageNum();
      var inStageIdx = Math.min((index % qPerStage) + 1, qPerStage);
      chipLevel.val.textContent = st + "/" + stageCount;
      chipQ.val.textContent = inStageIdx + "/" + qPerStage;
      chipTime.val.textContent = timeLeft + " dtk";
      chipScore.val.textContent = String(score);
      chipCombo.el.classList.toggle("hidden", !(streak > 1));
      chipCombo.val.textContent = "x" + streak;
      if (cfg.onHudUpdate) {
        cfg.onHudUpdate({
          progress: "Level " + st + "/" + stageCount + " | Soal " + inStageIdx + "/" + qPerStage,
          score: score,
          lives: null,
          combo: streak,
          timer: timeLeft + " dtk"
        });
      }
      refreshActions();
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
    }

    // === Menerima Serangan / Ulti dari Pemain Lain via RTDB ===
    function handleIncomingEvent(ev) {
      if (!ev || state === "ended") return;
      var now = Date.now();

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
        CORE.Sound.correct();
        showAlert((ev.isUlti ? "ULTI" : "Serangan") + " sukses ke " + (ev.fromName || "target") + "! +" + gained + " poin.", false);
        pushHud();
        syncScore(true);
      }
    }

    if (isMabar && cfg.uid) {
      unsubEvents = FB.subscribeQuizEvents(cfg.roomCode, cfg.uid, handleIncomingEvent);
    }

    // === Panel Pilih Target Serang / Ulti ===
    // onDone(sent): sent=true bila serangan benar-benar dikirim (sumber daya dipakai), false bila dibatalkan.
    function openTargetPicker(isUlti, onDone) {
      var rivals = (typeof cfg.getOpponents === "function" ? cfg.getOpponents() : [])
        .filter(function (p) { return p.uid !== cfg.uid && !p.kicked; })
        .sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); })
        .slice(0, 8);

      powerOverlay.textContent = "";
      var h = document.createElement("h4");
      h.textContent = isUlti ? "Pilih target Ulti" : "Pilih target serangan";
      powerOverlay.appendChild(h);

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

      var list = document.createElement("div");
      list.className = "lquiz-target-list";
      var picked = false;
      rivals.forEach(function (rv) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-btn";
        var nm = document.createElement("strong");
        nm.style.flex = "1";
        nm.textContent = rv.name || "Pemain";
        var sc = document.createElement("span");
        sc.textContent = String(rv.score || 0) + " poin";
        btn.appendChild(nm);
        btn.appendChild(sc);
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
      cancel.style.marginTop = "var(--space-2)";
      cancel.textContent = "Batal";
      cancel.addEventListener("click", function () {
        if (picked) return;
        picked = true;
        onDone(false);
      });
      powerOverlay.appendChild(cancel);
    }

    // Pemilihan target: waktu soal dibekukan, soal disembunyikan sementara.
    function beginTargetPick(isUlti) {
      if (!canAnswer() || !isMabar) return;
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

    atkAct.el.addEventListener("click", function () {
      if (!canAnswer() || !isMabar || energy < 1) return;
      CORE.Sound.unlock();
      beginTargetPick(false);
    });

    shdAct.el.addEventListener("click", function () {
      if (!canAnswer() || !isMabar || energy < 1 || hasSecretShield) return;
      CORE.Sound.unlock();
      energy -= 1;
      hasSecretShield = true;
      syncShieldAttr();
      CORE.Sound.shield();
      playSkillFx("shield");
      showAlert("Perisai Rahasia diaktifkan!", false);
      refreshActions();
    });

    ultAct.el.addEventListener("click", function () {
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
        timerBadge.classList.toggle("lquiz-timer-urgent", timeLeft <= 5 && timeLeft > 0);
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
      timerBadge.classList.remove("lquiz-timer-urgent");
      var q = questions[index];
      var stageIdx = index % qPerStage;
      progFill.style.width = Math.round((stageIdx / qPerStage) * 100) + "%";
      typeBadge.textContent = (TYPE_LABELS[q.type] || "Kuis") + (q.topic ? (" | " + q.topic) : "");
      fbBox.classList.add("hidden");
      fbBox.classList.remove("lquiz-fb-ok", "lquiz-fb-bad");
      if (fbBar.parentNode) fbBar.parentNode.removeChild(fbBar);

      diagramSlot.textContent = "";
      if (q.type === "diagram" && q.diagramId) {
        diagramSlot.appendChild(CONTENT.buildDiagramSvg(q.diagramId));
      }

      CONTENT.renderRichText(promptEl, q.prompt);
      renderInteractive(q);

      timeLeft = getTimerSeconds(q.type, cfg.difficulty);
      pushHud();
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
      timerBadge.classList.remove("lquiz-timer-urgent");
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
        CORE.Sound.correct();
        titleText = "Benar +" + gain + " poin" + (streak >= 3 ? (" | Beruntun x" + streak) : "") + " | Koin sesi " + coinsNow();
        if (isMabar && streak > 0 && streak % 3 === 0 && index + 1 < questions.length && energy < MAX_ENERGY * 2) {
          energy += 1;
          showAlert("Energi Aksi +1. Gunakan Serang, Perisai, atau Ulti di bar bawah.", false);
        }
      } else {
        wrongCount += 1;
        streak = 0;
        CORE.Sound.wrong();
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
    document.addEventListener("keydown", onQuizKey);

    renderQuestion();

    return {
      getProtectedContainer: function () { return qCard; },
      applyPenalty: applyPenalty,
      togglePause: function () {
        if (state === "playing" && !isTransitioning) { state = "paused"; return true; }
        if (state === "paused") { state = "playing"; return false; }
        return false;
      },
      destroy: function () {
        state = "ended";
        isTransitioning = true;
        transitionToken += 1;
        clearTimers();
        [alertTimer, fxTimer, attackAttrTimer, heroRedraw1, heroRedraw2].forEach(function (t) { if (t) clearTimeout(t); });
        document.removeEventListener("keydown", onQuizKey);
        if (unsubEvents) { unsubEvents(); unsubEvents = null; }
      }
    };
  }

  return { create: create };
})();
