/**
 * Perender 9 Karakter 2.5D Orisinal Lentera ID (gaya chibi berkontur tebal)
 * Karakter: ermus, pocong, kuntilanak, pikachu, catwoman, wonderwoman, hulk, godzilla, thanos.
 * - Pose hidup: napas saat diam, ayunan tangan-kaki saat lari, peregangan saat lompat, squash saat mendarat, kedip mata.
 * - Efek status visual: shock, lasso, confuse, hop, snap, slip, sticky, hit.
 * - Jika sprite sheet PNG tersedia di assets/img/sprites/<id>.png maka sheet dipakai (perilaku lama dipertahankan).
 *
 * API lama tetap sama: drawCharacter(ctx, opts), drawGoldenKey(ctx, cx, y), drawNameplate(...).
 * opts baru (opsional): squash (0..0.3) untuk efek mendarat.
 */
window.LenteraSprite = (function () {
  var sheetCache = {};
  var FRAME_SIZE = 48;
  var STATE_ROWS = { idle: 0, run: 1, jump: 2, slip: 3, hit: 4, shock: 4, lasso: 4, sticky: 3 };
  var OUT = "#1c1a26"; // warna kontur seragam agar semua karakter terlihat satu gaya

  /* ---------- pembantu warna & bentuk (mandiri, tidak bergantung urutan muat file) ---------- */
  function hexToRgb(hex) {
    var h = String(hex || "#000").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function shade(hex, amt) {
    var c = hexToRgb(hex);
    var t = amt < 0 ? 0 : 255;
    var p = Math.abs(amt);
    function f(v) { v = Math.round(v + (t - v) * p); return (v < 16 ? "0" : "") + Math.max(0, Math.min(255, v)).toString(16); }
    return "#" + f(c[0]) + f(c[1]) + f(c[2]);
  }
  function rrPath(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function loadSpriteSheet(charId) {
    var key = charId || "pocong";
    if (sheetCache[key]) return sheetCache[key];

    var entry = { img: null, ready: false, failed: false };
    sheetCache[key] = entry;

    var img = new Image();
    img.onload = function () {
      if (img.naturalWidth >= FRAME_SIZE && img.naturalHeight >= FRAME_SIZE) {
        entry.img = img;
        entry.ready = true;
      } else {
        entry.failed = true;
      }
    };
    img.onerror = function () { entry.failed = true; };
    img.src = "assets/img/sprites/" + encodeURIComponent(key) + ".png";
    return entry;
  }

  /* ---------- primitif gambar berkontur ---------- */
  // Bola dengan gradasi cahaya dari kiri-atas dan kontur
  function ball(ctx, x, y, r, col, rx) {
    var g = ctx.createRadialGradient(x - r * 0.38, y - r * 0.45, r * 0.15, x, y, r * 1.05);
    g.addColorStop(0, shade(col, 0.32));
    g.addColorStop(0.55, col);
    g.addColorStop(1, shade(col, -0.28));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx || r, r, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }
  // Kotak membulat dengan gradasi horizontal dan kontur
  function block(ctx, x, y, w, h, r, col) {
    var g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, shade(col, 0.24));
    g.addColorStop(0.5, col);
    g.addColorStop(1, shade(col, -0.3));
    rrPath(ctx, x, y, w, h, r);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }
  function limb(ctx, x1, y1, x2, y2, w, col) {
    ctx.lineCap = "round";
    ctx.strokeStyle = OUT;
    ctx.lineWidth = w + 3;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function poly(ctx, pts, col, outline) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (var i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fill();
    if (outline !== false) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
  function eye(ctx, x, y, P, color, big) {
    if (P.hit) {
      ctx.strokeStyle = color || OUT;
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - 2.2, y - 2.2); ctx.lineTo(x + 2.2, y + 2.2);
      ctx.moveTo(x + 2.2, y - 2.2); ctx.lineTo(x - 2.2, y + 2.2);
      ctx.stroke();
      return;
    }
    if (P.blink) {
      ctx.strokeStyle = color || OUT;
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x - 2.4, y + 0.4); ctx.lineTo(x + 2.4, y + 0.4); ctx.stroke();
      return;
    }
    var rx = big ? 2.7 : 2.1, ry = big ? 3.5 : 2.8;
    ctx.fillStyle = color || OUT;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath(); ctx.arc(x + 0.7, y - 1.1, 0.95, 0, Math.PI * 2); ctx.fill();
  }
  function blush(ctx, x, y, col) {
    ctx.fillStyle = col || "rgba(255,120,120,0.45)";
    ctx.beginPath(); ctx.ellipse(x, y, 2.6, 1.7, 0, 0, Math.PI * 2); ctx.fill();
  }
  // Lengan: bahu -> tangan, mengayun saat lari / terangkat saat lompat
  function arm(ctx, sx, sy, swing, up, w, col, handCol, handR) {
    var hx = sx + swing * 0.7 + (up ? 2 : 0);
    var hy = sy + (up ? -5 : 12) - Math.abs(swing) * 0.1;
    limb(ctx, sx, sy, hx, hy, w, col);
    ball(ctx, hx, hy, handR || (w * 0.62), handCol || col);
    return { x: hx, y: hy };
  }
  function leg(ctx, hx, hy, dx, lift, w, col, bootCol, bootW) {
    var fx = hx + dx;
    var fy = -2 - lift;
    limb(ctx, hx, hy, fx, fy, w, col);
    block(ctx, fx - (bootW || w) / 2 - 0.5, fy - 1.5, (bootW || w) + 3, 5, 2.4, bootCol || col);
  }

  /* ---------- hitung pose dari status animasi ---------- */
  function makePose(animState, phase, t, hit, squash) {
    var run = animState === "run";
    var jump = animState === "jump";
    var s = Math.sin(phase), c = Math.cos(phase);
    var br = Math.sin(t * 2.6);
    var sq = squash || 0;
    return {
      run: run, jump: jump, hit: hit,
      t: t,
      bob: run ? -Math.abs(s) * 2.8 : br * 0.9,
      legA: run ? s * 7 : (jump ? 5 : 0),
      legB: run ? -s * 7 : (jump ? -3 : 0),
      liftA: run ? Math.max(0, -s) * 4.5 : (jump ? 5 : 0),
      liftB: run ? Math.max(0, s) * 4.5 : (jump ? 2 : 0),
      armA: run ? c * 8 : (jump ? 3 : br * 1.4),
      armB: run ? -c * 8 : (jump ? -3 : -br * 1.4),
      lean: run ? 0.09 : 0,
      sx: (jump ? 0.93 : 1) * (1 + sq),
      sy: (jump ? 1.09 : 1 + br * 0.012) * (1 - sq),
      blink: (t * 1000) % 3400 < 130
    };
  }

  /* ---------- KARAKTER ---------- */
  var CHARS = {};

  // 0. ERMUS: kemeja olive, rambut ikal hitam, kumis tipis
  CHARS.ermus = function (ctx, P) {
    var b = P.bob;
    arm(ctx, -7, -24 + b, P.armB, P.jump, 4.6, "#4c4e32", "#c98e6f");
    leg(ctx, -4, -11 + b, P.legA, P.liftA, 5, "#2f3340", "#f1efe8", 6);
    leg(ctx, 4, -11 + b, P.legB, P.liftB, 5, "#2f3340", "#f1efe8", 6);
    block(ctx, -9.5, -28 + b, 19, 19, 6, "#6b6d45");
    ctx.fillStyle = "#f1efe8"; // kaus dalam
    rrPath(ctx, -3, -28 + b, 7, 6, 2.5); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(-9, -15 + b, 18, 1.6);
    ball(ctx, 1, -38 + b, 11.5, "#d19a7b");
    // rambut ikal
    var hairC = "#1b1a22";
    ball(ctx, -7, -41 + b, 5.6, hairC); ball(ctx, -2, -47 + b, 6, hairC);
    ball(ctx, 5, -47 + b, 6, hairC); ball(ctx, 10, -42 + b, 4.8, hairC); ball(ctx, -9, -35 + b, 4, hairC);
    ball(ctx, 1, -38 + b, 11.5, "#d19a7b"); // wajah di depan rambut belakang
    ball(ctx, -2, -46 + b, 6.4, hairC); ball(ctx, 5, -46.5 + b, 6.2, hairC);
    ball(ctx, 10, -43 + b, 4.4, hairC); ball(ctx, -8, -42 + b, 4.6, hairC);
    eye(ctx, 4.8, -37.5 + b, P);
    eye(ctx, -1.2, -37.5 + b, P);
    ctx.fillStyle = "#34261f"; // kumis
    rrPath(ctx, 0.2, -33 + b, 9, 2.4, 1.2); ctx.fill();
    blush(ctx, 8.4, -34 + b);
    arm(ctx, 7, -24 + b, P.armA, P.jump, 4.6, "#6b6d45", "#d19a7b");
  };

  // 1. POCONG: kafan putih terikat, melompat-lompat
  CHARS.pocong = function (ctx, P) {
    var hop = P.run ? -Math.abs(Math.sin(P.t * 11)) * 7 : P.bob;
    var b = hop;
    // simpul atas
    poly(ctx, [-3, -50 + b, -9, -61 + b, -1, -55 + b, 8, -62 + b, 4, -50 + b], "#ece7da");
    // badan kapsul
    var g = ctx.createLinearGradient(-12, 0, 12, 0);
    g.addColorStop(0, "#c9c3b4"); g.addColorStop(0.35, "#ffffff"); g.addColorStop(1, "#cfc9ba");
    rrPath(ctx, -12, -51 + b, 24, 50, 12);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
    // lipatan kain
    ctx.strokeStyle = "rgba(120,112,96,0.35)"; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-5, -22 + b); ctx.quadraticCurveTo(-2, -12 + b, -5, -3 + b);
    ctx.moveTo(5, -26 + b); ctx.quadraticCurveTo(8, -14 + b, 5, -4 + b);
    ctx.stroke();
    // tali pengikat
    ctx.fillStyle = "#8f8774";
    rrPath(ctx, -11.5, -47 + b, 23, 3, 1.5); ctx.fill();
    rrPath(ctx, -12, -25 + b, 24, 3, 1.5); ctx.fill();
    rrPath(ctx, -10, -7 + b, 20, 3, 1.5); ctx.fill();
    // wajah dalam bukaan kain
    ctx.fillStyle = "#cdbf9f";
    ctx.beginPath(); ctx.ellipse(3, -36 + b, 7, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(28,26,38,0.8)"; ctx.lineWidth = 1.3; ctx.stroke();
    eye(ctx, 5.6, -37 + b, P, "#2a1d1d", true);
    eye(ctx, 0.6, -37 + b, P, "#2a1d1d", true);
    ctx.fillStyle = "rgba(60,40,40,0.55)";
    ctx.beginPath(); ctx.ellipse(3.2, -30.5 + b, 1.8, 1.1, 0, 0, Math.PI * 2); ctx.fill();
  };

  // 2. KUNTILANAK: gaun putih melayang, rambut panjang hitam
  CHARS.kuntilanak = function (ctx, P) {
    var f = Math.sin(P.t * 2.4) * 3 - 5;
    var sway = Math.sin(P.t * 3) * 2;
    // rambut belakang panjang
    ctx.fillStyle = "#14151b";
    ctx.beginPath();
    ctx.moveTo(-10, -48 + f);
    ctx.quadraticCurveTo(-18 + sway, -28 + f, -13 + sway * 1.4, -4 + f);
    ctx.lineTo(-3, -9 + f);
    ctx.lineTo(8, -40 + f);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
    // gaun
    var g = ctx.createLinearGradient(-12, -34 + f, 12, 0 + f);
    g.addColorStop(0, "#ffffff"); g.addColorStop(1, "#b9c7d6");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-7, -30 + f);
    ctx.lineTo(7, -30 + f);
    ctx.quadraticCurveTo(13, -14 + f, 15, -2 + f + Math.sin(P.t * 5) * 1.2);
    for (var i = 0; i < 5; i++) {
      var px = 15 - i * 7.5;
      ctx.quadraticCurveTo(px - 3.7, -9 + f + (i % 2) * 3, px - 7.5, -2 + f + Math.sin(P.t * 5 + i) * 1.6);
    }
    ctx.quadraticCurveTo(-13, -14 + f, -7, -30 + f);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.stroke();
    // lengan menjulur
    limb(ctx, 5, -27 + f, 14 + Math.sin(P.t * 4) * 2, -22 + f, 3.6, "#e9eef3");
    limb(ctx, -5, -27 + f, -11 + P.armB * 0.2, -20 + f, 3.6, "#e9eef3");
    // kepala pucat
    ball(ctx, 1, -39 + f, 10.5, "#eef2f6");
    // poni rambut menutup sebagian wajah
    ctx.fillStyle = "#14151b";
    ctx.beginPath();
    ctx.moveTo(-10, -39 + f);
    ctx.quadraticCurveTo(-9, -51 + f, 2, -50 + f);
    ctx.quadraticCurveTo(12, -50 + f, 11, -39 + f);
    ctx.quadraticCurveTo(5, -43 + f, 2, -36 + f);
    ctx.quadraticCurveTo(-3, -43 + f, -10, -39 + f);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
    eye(ctx, 5.4, -37 + f, P, "#c4262e", true);
    ctx.fillStyle = "rgba(190,40,50,0.55)";
    ctx.beginPath(); ctx.ellipse(3.4, -31.5 + f, 2, 1.1, 0, 0, Math.PI * 2); ctx.fill();
  };

  // 3. PIKACHU: tikus listrik kuning
  CHARS.pikachu = function (ctx, P) {
    var b = P.bob;
    // ekor zig-zag
    poly(ctx, [-6, -16 + b, -14, -20 + b, -12, -25 + b, -21, -31 + b, -19, -37 + b, -27, -44 + b, -15, -40 + b, -16, -33 + b, -8, -28 + b, -9, -22 + b, -3, -19 + b], "#f4c93b");
    poly(ctx, [-6, -16 + b, -9, -17.5 + b, -8, -21 + b, -3, -19 + b], "#8a5a2b");
    leg(ctx, -4, -9 + b, P.legA * 0.6, P.liftA, 5.5, "#e3b127", "#e3b127", 7);
    leg(ctx, 5, -9 + b, P.legB * 0.6, P.liftB, 5.5, "#e3b127", "#e3b127", 7);
    ball(ctx, 0, -17 + b, 10, "#f4c93b", 11);
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.beginPath(); ctx.ellipse(2.5, -15 + b, 5, 6, 0, 0, Math.PI * 2); ctx.fill();
    // telinga
    poly(ctx, [-8, -41 + b, -15, -59 + b, -2, -45 + b], "#f4c93b");
    poly(ctx, [-13.2, -54 + b, -15, -59 + b, -8.5, -52.5 + b], "#1d1b22");
    poly(ctx, [3, -45 + b, 11, -62 + b, 12, -43 + b], "#f4c93b");
    poly(ctx, [9.4, -57 + b, 11, -62 + b, 11.6, -54 + b], "#1d1b22");
    arm(ctx, -8, -20 + b, P.armB * 0.8, P.jump, 3.4, "#f4c93b", "#f4c93b", 2.6);
    ball(ctx, 0, -33 + b, 12, "#f6d04a", 12.5);
    eye(ctx, 5.2, -35 + b, P, OUT, true);
    eye(ctx, -2.6, -35 + b, P, OUT, true);
    ctx.fillStyle = "#e0453a"; // pipi listrik
    ctx.beginPath(); ctx.arc(9, -30 + b, 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.arc(-7, -30 + b, 3, 0, Math.PI * 2); ctx.fillStyle = "#e0453a"; ctx.fill(); ctx.stroke();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.2; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(1.5, -30.5 + b); ctx.quadraticCurveTo(3, -28.5 + b, 4.6, -30.5 + b); ctx.stroke();
    arm(ctx, 8, -20 + b, P.armA * 0.8, P.jump, 3.4, "#f4c93b", "#f4c93b", 2.6);
  };

  // 4. CATWOMAN: kostum hitam, telinga kucing, visor ungu
  CHARS.catwoman = function (ctx, P) {
    var b = P.bob;
    // cambuk melingkar di pinggang
    ctx.strokeStyle = "#7a4a96"; ctx.lineWidth = 2.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(-11, -16 + b, 5.5, 0.5, Math.PI * 1.6); ctx.stroke();
    arm(ctx, -7, -24 + b, P.armB, P.jump, 4, "#2a2c35", "#2a2c35");
    leg(ctx, -4, -11 + b, P.legA, P.liftA, 4.8, "#2a2c35", "#15161c", 6);
    leg(ctx, 4, -11 + b, P.legB, P.liftB, 4.8, "#2a2c35", "#15161c", 6);
    block(ctx, -8.5, -28 + b, 17, 18, 6, "#34373f");
    ctx.fillStyle = "#b07ad0"; // sabuk
    ctx.fillRect(-8.5, -17 + b, 17, 3);
    ctx.fillStyle = "#e5c15a"; ctx.fillRect(-1.5, -17.2 + b, 3, 3.4);
    // telinga
    poly(ctx, [-9, -46 + b, -10, -59 + b, -1, -50 + b], "#23252d");
    poly(ctx, [3, -50 + b, 11, -59 + b, 10, -46 + b], "#23252d");
    poly(ctx, [-8.2, -49 + b, -8.6, -55 + b, -3.6, -50.4 + b], "#b07ad0", false);
    ball(ctx, 1, -38 + b, 11.5, "#2a2c35");
    // wajah terbuka (kulit) bagian bawah
    ctx.fillStyle = "#e9c3a6";
    ctx.beginPath(); ctx.ellipse(3, -33.5 + b, 7.4, 6.4, 0, 0, Math.PI); ctx.fill();
    // visor ungu
    rrPath(ctx, -5.5, -41 + b, 17, 5.6, 2.8);
    ctx.fillStyle = "#c084fc"; ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    rrPath(ctx, -3, -40.2 + b, 8, 1.6, 0.8); ctx.fill();
    ctx.fillStyle = "#b9404d"; // bibir
    ctx.fillRect(2.2, -31 + b, 4, 1.4);
    arm(ctx, 7, -24 + b, P.armA, P.jump, 4, "#34373f", "#34373f");
  };

  // 5. WONDER WOMAN: tiara emas, zirah merah, rok biru
  CHARS.wonderwoman = function (ctx, P) {
    var b = P.bob;
    ball(ctx, -5, -37 + b, 10.5, "#231b1b"); // rambut belakang
    arm(ctx, -7, -24 + b, P.armB, P.jump, 4, "#f0cfb0", "#f0cfb0");
    leg(ctx, -4, -11 + b, P.legA, P.liftA, 4.6, "#f0cfb0", "#b83232", 6);
    leg(ctx, 4, -11 + b, P.legB, P.liftB, 4.6, "#f0cfb0", "#b83232", 6);
    // rok biru berbintang
    poly(ctx, [-10, -17 + b, 10, -17 + b, 11.5, -9 + b, -11.5, -9 + b], "#2a4d9a");
    ctx.fillStyle = "#fff";
    [[-6, -12], [0, -14], [6, -11.5]].forEach(function (p) { ctx.fillRect(p[0], p[1] + b, 1.6, 1.6); });
    // zirah merah
    block(ctx, -9, -28 + b, 18, 12, 5, "#c23636");
    ctx.fillStyle = "#e6b43c"; // sabuk & lambang
    ctx.fillRect(-9.5, -17.5 + b, 19, 3);
    poly(ctx, [-4, -26 + b, 4, -26 + b, 3, -22 + b, 0, -20.5 + b, -3, -22 + b], "#e6b43c", false);
    // laso emas
    ctx.strokeStyle = "#ffd964"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(-11, -15 + b, 4.4, 0, Math.PI * 2); ctx.stroke();
    ball(ctx, 1, -38 + b, 11.2, "#f3d3b6");
    // poni rambut + tiara
    ctx.fillStyle = "#231b1b";
    ctx.beginPath();
    ctx.moveTo(-10, -38 + b); ctx.quadraticCurveTo(-10, -50 + b, 1, -50 + b);
    ctx.quadraticCurveTo(12, -50 + b, 11, -38 + b);
    ctx.quadraticCurveTo(8, -45 + b, 1, -44 + b);
    ctx.quadraticCurveTo(-6, -44 + b, -10, -38 + b);
    ctx.closePath(); ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
    poly(ctx, [-6, -45 + b, 1, -51 + b, 8, -45 + b, 6, -44 + b, 1, -47 + b, -4, -44 + b], "#f0c040");
    ctx.fillStyle = "#e0453a"; ctx.fillRect(0, -49 + b, 2, 2);
    eye(ctx, 5.4, -37 + b, P);
    eye(ctx, -1.2, -37 + b, P);
    ctx.fillStyle = "#c94a58"; ctx.fillRect(2.4, -31.2 + b, 3.6, 1.3);
    var h = arm(ctx, 7, -24 + b, P.armA, P.jump, 4, "#f0cfb0", "#f0cfb0");
    ctx.fillStyle = "#d6dde6"; // gelang perak
    ctx.fillRect(h.x - 2.6, h.y - 4.5, 5.2, 3);
  };

  // 6. HULK: raksasa hijau, celana ungu
  CHARS.hulk = function (ctx, P) {
    var b = P.bob;
    arm(ctx, -12, -26 + b, P.armB, P.jump, 8, "#4a9a48", "#5fae52", 5.4);
    leg(ctx, -6, -12 + b, P.legA * 0.9, P.liftA, 8, "#4a9a48", "#4a9a48", 9);
    leg(ctx, 6, -12 + b, P.legB * 0.9, P.liftB, 8, "#4a9a48", "#4a9a48", 9);
    block(ctx, -13.5, -33 + b, 27, 24, 9, "#5fae52");
    ctx.strokeStyle = "rgba(20,60,25,0.4)"; ctx.lineWidth = 1.3; // otot dada
    ctx.beginPath(); ctx.moveTo(0, -30 + b); ctx.lineTo(0, -21 + b);
    ctx.moveTo(-9, -22 + b); ctx.quadraticCurveTo(-4, -18 + b, 0, -21 + b);
    ctx.moveTo(9, -22 + b); ctx.quadraticCurveTo(4, -18 + b, 0, -21 + b); ctx.stroke();
    block(ctx, -13, -15 + b, 26, 9, 3, "#6e4b8c");
    poly(ctx, [-13, -6 + b, -9, -2 + b, -5, -6 + b], "#6e4b8c", false);
    ball(ctx, 1, -42 + b, 10.5, "#68b85b");
    // rambut hitam jabrik
    poly(ctx, [-10, -46 + b, -9, -56 + b, -3, -50 + b, 1, -58 + b, 5, -50 + b, 10, -55 + b, 11, -45 + b, 6, -48 + b, -4, -48 + b], "#16171c");
    ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.lineCap = "round"; // alis marah
    ctx.beginPath(); ctx.moveTo(1, -45 + b); ctx.lineTo(7.4, -43 + b); ctx.moveTo(-1.4, -43.5 + b); ctx.lineTo(-6, -45 + b); ctx.stroke();
    eye(ctx, 5, -41 + b, P);
    eye(ctx, -1.8, -41 + b, P);
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0.5, -35 + b); ctx.lineTo(6, -35.5 + b); ctx.stroke();
    arm(ctx, 12, -26 + b, P.armA, P.jump, 8, "#5fae52", "#68b85b", 5.8);
  };

  // 7. GODZILLA: kaiju hijau tua, sirip plasma biru
  CHARS.godzilla = function (ctx, P) {
    var b = P.bob;
    var tail = Math.sin(P.t * 3.2) * 3;
    // ekor tebal
    ctx.fillStyle = "#2f4d45";
    ctx.beginPath();
    ctx.moveTo(-8, -14 + b); ctx.quadraticCurveTo(-22, -10 + tail, -31, -4 + tail * 1.5);
    ctx.quadraticCurveTo(-20, -20 + tail, -9, -26 + b);
    ctx.closePath(); ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.7; ctx.stroke();
    // sirip punggung
    var glow = 0.65 + Math.sin(P.t * 4) * 0.2;
    [[-10, -44], [-13, -35], [-14, -26], [-12, -18]].forEach(function (p, i) {
      poly(ctx, [p[0] + 3, p[1] + b, p[0] - 7, p[1] + 3 + b, p[0] + 3, p[1] + 10 + b], i === 0 ? "#7fd8f2" : "#5ec2e6");
    });
    ctx.globalAlpha = glow; ctx.fillStyle = "#c9f2ff";
    ctx.fillRect(-14, -34 + b, 3, 2); ctx.fillRect(-15, -25 + b, 3, 2);
    ctx.globalAlpha = 1;
    leg(ctx, -5, -12 + b, P.legA * 0.8, P.liftA, 7.4, "#2f4d45", "#243b35", 9);
    leg(ctx, 6, -12 + b, P.legB * 0.8, P.liftB, 7.4, "#2f4d45", "#243b35", 9);
    block(ctx, -12, -34 + b, 25, 25, 9, "#3d6158");
    ctx.fillStyle = "#6f9a8c"; // perut
    ctx.beginPath(); ctx.ellipse(4.5, -21 + b, 5.6, 9, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(20,40,34,0.35)"; ctx.lineWidth = 1;
    for (var i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(0, -27 + i * 5 + b); ctx.lineTo(9, -27 + i * 5 + b); ctx.stroke(); }
    // lengan kecil
    arm(ctx, 8, -26 + b, P.armA * 0.6, P.jump, 3.4, "#3d6158", "#3d6158", 2.8);
    // kepala + moncong
    block(ctx, -9, -50 + b, 24, 17, 7, "#436a60");
    block(ctx, 4, -45 + b, 14, 10, 4, "#4b7569");
    ctx.fillStyle = "#f4f1e6"; // gigi
    for (var t2 = 0; t2 < 4; t2++) poly(ctx, [6 + t2 * 3, -36.5 + b, 7.5 + t2 * 3, -33.5 + b, 9 + t2 * 3, -36.5 + b], "#f4f1e6", false);
    ctx.fillStyle = "#1c1a26"; ctx.fillRect(15, -42 + b, 1.6, 1.6);
    eye(ctx, 2, -43 + b, P, "#f2c94c", true);
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-1.5, -47 + b); ctx.lineTo(5, -45.5 + b); ctx.stroke();
  };

  // 8. THANOS: ungu kekar, zirah emas-biru, sarung tangan permata
  CHARS.thanos = function (ctx, P) {
    var b = P.bob;
    arm(ctx, -12, -26 + b, P.armB, P.jump, 7, "#7d5aa3", "#8d6bb0", 4.6);
    leg(ctx, -5.5, -12 + b, P.legA * 0.9, P.liftA, 7, "#2d3a6a", "#e3b23c", 8.5);
    leg(ctx, 5.5, -12 + b, P.legB * 0.9, P.liftB, 7, "#2d3a6a", "#e3b23c", 8.5);
    block(ctx, -13, -33 + b, 26, 23, 8, "#2e3a68");
    ctx.fillStyle = "#e3b23c";
    rrPath(ctx, -13, -33 + b, 26, 6, 3); ctx.fill();
    ctx.fillRect(-13, -17 + b, 26, 4);
    ctx.fillStyle = "#5ec2e6"; ctx.beginPath(); ctx.arc(0, -22 + b, 2.2, 0, Math.PI * 2); ctx.fill();
    ball(ctx, 1, -43 + b, 10.8, "#8d6bb0");
    // helm emas
    ctx.fillStyle = "#e3b23c";
    ctx.beginPath(); ctx.arc(1, -45 + b, 11, Math.PI * 1.02, Math.PI * 1.98); ctx.lineTo(10, -44 + b); ctx.lineTo(-8, -44 + b); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
    poly(ctx, [-5, -54 + b, 1, -62 + b, 7, -54 + b], "#f0c850");
    ctx.strokeStyle = "rgba(40,20,60,0.5)"; ctx.lineWidth = 1.2; // garis dagu
    ctx.beginPath(); ctx.moveTo(-3, -36 + b); ctx.lineTo(1, -33.6 + b); ctx.lineTo(7, -36 + b); ctx.stroke();
    eye(ctx, 5, -41 + b, P);
    eye(ctx, -2, -41 + b, P);
    var h = arm(ctx, 12, -26 + b, P.armA, P.jump, 7, "#8d6bb0", "#f0be3a", 5.6);
    var gems = ["#5ec2e6", "#e04438", "#56c288", "#a855f7", "#ffe047", "#f2994a"];
    for (var g = 0; g < 6; g++) {
      ctx.fillStyle = gems[g];
      ctx.beginPath(); ctx.arc(h.x - 2.6 + (g % 3) * 2.6, h.y - 2.2 + Math.floor(g / 3) * 3.2, 1.05, 0, Math.PI * 2); ctx.fill();
    }
  };

  /* ---------- Gambar karakter utama ---------- */
  function drawCharacter(ctx, opts) {
    var x = opts.x || 0;
    var y = opts.y || 0;
    var w = opts.w || 34;
    var h = opts.h || 50;
    var animState = opts.animState || "idle";
    var phase = opts.phase || 0;
    var facing = opts.facing === -1 ? -1 : 1;
    var charObj = opts.character || { id: "pocong", primary: "#E6E2D8", accent: "#6B7278" };
    var charId = charObj.id || "pocong";
    var cx = x + w / 2;
    var now = performance.now();
    var tsec = now / 1000;

    var sheet = loadSpriteSheet(charId);
    ctx.save();

    // Bayangan lantai lembut
    var air = animState === "jump" ? 0.62 : 1;
    var shG = ctx.createRadialGradient(cx, y + h - 1, 1, cx, y + h - 1, w * 0.62 * air);
    shG.addColorStop(0, "rgba(14, 16, 24, 0.34)");
    shG.addColorStop(1, "rgba(14, 16, 24, 0)");
    ctx.fillStyle = shG;
    ctx.beginPath();
    ctx.ellipse(cx, y + h - 1, w * 0.62 * air, 5 * air, 0, 0, Math.PI * 2);
    ctx.fill();

    var isHit = animState === "hit";

    if (sheet.ready && sheet.img) {
      var row = STATE_ROWS[animState] || 0;
      var cols = Math.max(1, Math.floor(sheet.img.naturalWidth / FRAME_SIZE));
      var col = Math.floor(phase * 2) % cols;
      var drawW = charObj.isPixel ? Math.round(w * 1.48) : w;
      var drawH = charObj.isPixel ? Math.round(h * 1.12) : h;
      ctx.imageSmoothingEnabled = false;
      ctx.translate(cx, y + h);
      ctx.scale(facing, 1);
      if (animState === "hit" && Math.floor(now / 65) % 2 === 0) ctx.globalAlpha = 0.58;
      ctx.drawImage(sheet.img, col * FRAME_SIZE, row * FRAME_SIZE, FRAME_SIZE, FRAME_SIZE, -drawW / 2, -drawH, drawW, drawH);
    } else {
      if (animState === "hit" && Math.floor(now / 65) % 2 === 0) ctx.globalAlpha = 0.55;
      var P = makePose(animState, phase, tsec, isHit, opts.squash || 0);
      ctx.translate(cx, y + h);
      ctx.scale(facing * P.sx, P.sy);
      ctx.rotate(P.lean);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      var fn = CHARS[charId] || CHARS.ermus;
      fn(ctx, P);
    }
    ctx.restore();
  }

  return {
    drawCharacter: drawCharacter
  };
})();
