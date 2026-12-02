/**
 * Perender 9 Karakter Ekspresif & Siap Tempur Lentera ID
 * Karakter: ermus, pocong, kuntilanak, pikachu, catwoman, wonderwoman, hulk, godzilla, thanos.
 * - Proporsi heroik/tempur tegas (kecuali Pikachu yang mempertahankan proporsi chibi menggemaskan).
 * - Kuda-kuda siap duel, lengan/kepalan siaga, lipatan kain & zirah tajam, rim highlight, dan bayangan pijakan solid.
 * - Ekspresi wajah tajam penuh karakter (alis menukik, sorot mata berbinar) dan penskalaan presisi ke kotak (w, h).
 *
 * Kontrak API tetap dipertahankan: window.LenteraSprite.drawCharacter(ctx, opts).
 */
window.LenteraSprite = (function () {
  var OUT = "#181822";
  var CANON_H = 64;

  /* ---------- Utilitas warna & kurva ---------- */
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
    function f(v) {
      v = Math.round(v + (t - v) * p);
      return (v < 16 ? "0" : "") + Math.max(0, Math.min(255, v)).toString(16);
    }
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

  /* ---------- Primitif gambar bersudut tegas & rim highlight ---------- */
  function poly(ctx, pts, fill, lw, rimColor) {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (var i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (rimColor) {
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1] + 0.6);
      for (var j = 2; j < Math.min(pts.length, 6); j += 2) ctx.lineTo(pts[j], pts[j + 1] + 0.6);
      ctx.stroke();
      ctx.restore();
    }
    if (lw !== 0) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = lw || 1.5;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }

  function gradPoly(ctx, pts, col, x1, y1, x2, y2, lw, rim) {
    var g = ctx.createLinearGradient(x1, y1, x2, y2);
    g.addColorStop(0, shade(col, 0.26));
    g.addColorStop(0.52, col);
    g.addColorStop(1, shade(col, -0.3));
    poly(ctx, pts, g, lw, rim ? shade(col, 0.48) : null);
  }

  function sphere(ctx, x, y, rx, ry, col, lw) {
    var r = Math.max(rx, ry);
    var g = ctx.createRadialGradient(x - rx * 0.35, y - ry * 0.42, r * 0.1, x, y, r * 1.1);
    g.addColorStop(0, shade(col, 0.32));
    g.addColorStop(0.55, col);
    g.addColorStop(1, shade(col, -0.28));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    if (lw !== 0) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = lw || 1.5;
      ctx.stroke();
    }
  }

  // Kepala dengan rahang tegas (tidak bulat polos)
  function sculptedHead(ctx, cx, cy, w, h, col) {
    var hw = w / 2;
    var g = ctx.createLinearGradient(cx - hw, cy - h * 0.6, cx + hw, cy + h * 0.4);
    g.addColorStop(0, shade(col, 0.28));
    g.addColorStop(0.55, col);
    g.addColorStop(1, shade(col, -0.24));
    ctx.beginPath();
    ctx.moveTo(cx - hw * 0.92, cy - h * 0.32);
    ctx.quadraticCurveTo(cx - hw * 0.96, cy - h * 0.88, cx, cy - h * 0.9);
    ctx.quadraticCurveTo(cx + hw * 0.96, cy - h * 0.88, cx + hw * 0.92, cy - h * 0.28);
    ctx.lineTo(cx + hw * 0.78, cy + h * 0.14);
    ctx.lineTo(cx + hw * 0.22, cy + h * 0.36);
    ctx.lineTo(cx - hw * 0.52, cy + h * 0.24);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.55;
    ctx.stroke();
  }

  // Lengan bertekuk dengan siku & kepalan siap bertempur
  function battleArm(ctx, sx, sy, ex, ey, hx, hy, w, sleeveCol, handCol, fistR, cuffCol) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = OUT;
    ctx.lineWidth = w + 2.8;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.strokeStyle = sleeveCol;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    // Rim highlight di lengan atas
    ctx.strokeStyle = shade(sleeveCol, 0.36);
    ctx.lineWidth = Math.max(1, w * 0.28);
    ctx.beginPath();
    ctx.moveTo(sx - 0.5, sy - 0.6);
    ctx.lineTo(ex - 0.5, ey - 0.6);
    ctx.stroke();

    if (cuffCol) {
      var mx = (ex + hx) * 0.5;
      var my = (ey + hy) * 0.5;
      ctx.strokeStyle = OUT;
      ctx.lineWidth = w + 1.4;
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.strokeStyle = cuffCol;
      ctx.lineWidth = w - 0.2;
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(hx, hy); ctx.stroke();
    }

    // Kepalan tangan bertarung
    var r = fistR || Math.max(2.6, w * 0.65);
    sphere(ctx, hx, hy, r * 1.06, r * 0.94, handCol || sleeveCol, 1.4);
    ctx.strokeStyle = shade(handCol || sleeveCol, -0.45);
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(hx - r * 0.45, hy + r * 0.1);
    ctx.lineTo(hx + r * 0.45, hy + r * 0.1);
    ctx.stroke();
  }

  // Kaki kuda-kuda dengan lutut & sepatu tempur
  function battleLeg(ctx, hx, hy, kx, ky, fx, fy, w, legCol, bootCol, bootLen) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = OUT;
    ctx.lineWidth = w + 2.8;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(kx, ky);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    ctx.strokeStyle = legCol;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(kx, ky);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    // Sepatu bot tempur runcing ke depan
    var bw = bootLen || (w + 3.8);
    poly(ctx, [
      fx - w * 0.48, fy - 3.2,
      fx + w * 0.52, fy - 3.2,
      fx + bw * 0.72, fy + 0.5,
      fx + bw * 0.65, fy + 2.2,
      fx - w * 0.55, fy + 2.2
    ], bootCol || shade(legCol, -0.35), 1.4, shade(bootCol || legCol, 0.35));
  }

  // Mata tajam ekspresif + alis menukik siap tempur
  function fierceEye(ctx, x, y, P, irisCol, browDir, big) {
    if (P.hit) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.7;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - 2.1, y - 2.1); ctx.lineTo(x + 2.1, y + 2.1);
      ctx.moveTo(x + 2.1, y - 2.1); ctx.lineTo(x - 2.1, y + 2.1);
      ctx.stroke();
      return;
    }
    if (P.blink) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.7;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - 2.4, y + 0.3);
      ctx.lineTo(x + 2.4, y + 0.3);
      ctx.stroke();
      return;
    }
    var rx = big ? 2.4 : 2.0;
    var ry = big ? 2.5 : 2.0;
    // Sklera putih tajam
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    // Iris bercahaya
    ctx.fillStyle = irisCol || "#1d2230";
    ctx.beginPath();
    ctx.arc(x + 0.45, y, rx * 0.62, 0, Math.PI * 2);
    ctx.fill();
    // Kilau tajam
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x + 0.85, y - 0.75, 0.72, 0, Math.PI * 2);
    ctx.fill();
    // Alis menukik (browDir: -1 untuk mata kiri, +1 untuk mata kanan menghadap ke dalam hidung)
    if (browDir !== 0) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.85;
      ctx.lineCap = "round";
      ctx.beginPath();
      if (browDir < 0) {
        ctx.moveTo(x - 2.6, y - 3.6);
        ctx.lineTo(x + 2.1, y - 2.1);
      } else {
        ctx.moveTo(x - 2.1, y - 2.1);
        ctx.lineTo(x + 2.8, y - 3.6);
      }
      ctx.stroke();
    }
  }

  // Mata imut chibi khusus Pikachu
  function cuteEye(ctx, x, y, P) {
    if (P.hit) { fierceEye(ctx, x, y, P, OUT, 0); return; }
    if (P.blink) {
      ctx.strokeStyle = OUT;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(x - 2.3, y); ctx.quadraticCurveTo(x, y - 1.6, x + 2.3, y);
      ctx.stroke();
      return;
    }
    ctx.fillStyle = "#181822";
    ctx.beginPath();
    ctx.ellipse(x, y, 2.5, 2.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x + 0.7, y - 1.0, 1.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - 0.6, y + 0.9, 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  /* ---------- Hitung pose animasi tempur organik berlapis ---------- */
  function makePose(animState, phase, t, hit, squash) {
    var run = animState === "run";
    var jump = animState === "jump";
    var skill = animState === "skill" || animState === "attack";
    var s = Math.sin(phase);
    var c = Math.cos(phase);
    // Napas dada bertingkat (kurva halus non-mekanis) + ayunan lengan & kain pada fase berbeda
    var brChest = Math.sin(t * 2.55) * 0.85 + Math.sin(t * 5.1 + 0.65) * 0.18;
    var armWave = Math.sin(t * 2.15 + 1.05);
    var clothWave = Math.sin(t * 3.15 + 2.1);
    var sq = squash || 0;
    var tMs = t * 1000;
    var blinkPrimary = (tMs % 3900) < 115;
    var blinkDouble = (tMs % 11700) > 4050 && (tMs % 11700) < 4165;
    var antDip = skill ? -Math.sin(Math.min(Math.PI, phase)) * 1.8 : 0;
    var impactSq = hit ? -0.065 : (skill ? Math.sin(phase) * 0.045 : sq);
    return {
      run: run,
      jump: jump,
      skill: skill,
      hit: hit,
      t: t,
      br: brChest,
      clothWave: clothWave,
      bob: run ? -Math.abs(s) * 2.65 : (brChest * 0.92 + antDip),
      stride: run ? s * 6.5 : (jump ? 4.2 : (skill ? 1.8 : 0)),
      liftA: run ? Math.max(0, -s) * 4.1 : (jump ? 4.2 : 0),
      liftB: run ? Math.max(0, s) * 4.1 : (jump ? 2.1 : 0),
      guard: run ? c * 4.5 : (armWave * 1.45 + (skill ? -3.2 : 0)),
      lean: run ? 0.1 : (hit ? -0.07 : (skill ? 0.08 : (0.018 + Math.sin(t * 1.6 + 0.4) * 0.012))),
      sx: (jump ? 0.94 : 1) * (1 + impactSq + brChest * 0.008),
      sy: (jump ? 1.08 : 1 + brChest * 0.015) * (1 - impactSq),
      blink: blinkPrimary || blinkDouble
    };
  }

  /* ===================================================================== */
  /* 9 KARAKTER EKSPRESIF & SIAP TEMPUR                                     */
  /* ===================================================================== */
  var CHARS = {};

  // 1. ERMUS: Kuda-kuda petarung tangguh, kemeja olive berkerah tajam, selempang emas diagonal, kepalan siaga
  CHARS.ermus = function (ctx, P) {
    var b = P.bob;
    // Lengan belakang siap bertahan
    battleArm(ctx, -8, -28 + b, -13, -21 + b - P.guard * 0.5, -6, -18 + b - P.guard * 0.6, 4.3, "#494c30", "#c98e6d", 3.1, "#3b3d26");
    // Kuda-kuda kaki melebar mantap
    battleLeg(ctx, -4.5, -13 + b, -8.5 - P.stride * 0.4, -7 - P.liftA * 0.5, -9 - P.stride, -2 - P.liftA, 4.8, "#292e3b", "#1e222c", 6.2);
    battleLeg(ctx, 4.5, -13 + b, 8 + P.stride * 0.4, -7 - P.liftB * 0.5, 9 + P.stride, -2 - P.liftB, 4.8, "#333949", "#e9e6dc", 6.8);

    // Torso bahu bidang + kemeja olive + lipatan baju
    gradPoly(ctx, [
      -11.5, -31 + b,
      11.5, -31 + b,
      8.5, -12 + b,
      -8.5, -12 + b
    ], "#6b6e44", -11, -31 + b, 11, -12 + b, 1.55, true);

    // Kaus dalam putih kerah V
    poly(ctx, [-3.5, -31 + b, 4.5, -31 + b, 1.2, -23.5 + b], "#f2efe7", 1.1);
    // Selempang emas khas duel diagonal
    gradPoly(ctx, [
      -10.5, -30.5 + b,
      -6.2, -31 + b,
      9.2, -14.5 + b,
      6.5, -12 + b
    ], "#e6b43c", -10, -30 + b, 9, -12 + b, 1.3, true);
    // Sabuk taktis & gesper
    poly(ctx, [-8.6, -15 + b, 8.6, -15 + b, 8.2, -12 + b, -8.2, -12 + b], "#2d2a26", 1.2);
    poly(ctx, [-2, -15.3 + b, 2.8, -15.3 + b, 2.8, -11.8 + b, -2, -11.8 + b], "#e6b43c", 1.1);

    // Rambut belakang & leher
    poly(ctx, [-3, -34 + b, 3.5, -34 + b, 3, -30 + b, -3, -30 + b], "#bd8464", 1.2);
    sphere(ctx, -6, -42 + b, 6.2, 6.2, "#191922", 1.4);

    // Kepala dengan rahang tegas
    sculptedHead(ctx, 1.5, -39.5 + b, 18.5, 16.5, "#d79e7e");
    // Rambut ikal bertumpuk ber-highlight
    var hair = "#1a1a24";
    sphere(ctx, -4.5, -47 + b, 5.8, 5.2, hair, 1.4);
    sphere(ctx, 2.5, -48.5 + b, 6.2, 5.2, hair, 1.4);
    sphere(ctx, 8.6, -45 + b, 4.6, 4.4, hair, 1.4);
    sphere(ctx, -8.5, -41 + b, 4.4, 4.8, hair, 1.4);
    // Rim highlight rambut
    ctx.strokeStyle = "#484862";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(2, -48.5 + b, 4.5, Math.PI * 1.1, Math.PI * 1.65);
    ctx.stroke();

    // Tatapan fokus siap duel & kumis tegas
    fierceEye(ctx, 5.8, -39.5 + b, P, "#24303c", 1);
    fierceEye(ctx, -0.5, -39.5 + b, P, "#24303c", -1);
    poly(ctx, [-0.5, -35.2 + b, 8.2, -35 + b, 7.2, -33.2 + b, 0.2, -33.2 + b], "#2e221b", 0);
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(1.5, -31.8 + b); ctx.lineTo(5.6, -32.2 + b); ctx.stroke();

    // Lengan depan mengarah siap duel
    battleArm(ctx, 9, -27.5 + b, 13.5, -21 + b + P.guard * 0.5, 16.5, -26 + b + P.guard * 0.4, 4.4, "#6b6e44", "#d79e7e", 3.3, "#494c30");
  };

  // 2. POCONG: Kain kafan berlayer dinamis, tali pocong tegas, aura mistis halus, sorot mata tajam
  CHARS.pocong = function (ctx, P) {
    var hop = P.run ? -Math.abs(Math.sin(P.t * 10.5)) * 7 : P.bob - 1.5;
    var b = hop;
    // Aura mistis halus di sekitar kain
    ctx.save();
    ctx.globalAlpha = 0.22 + Math.sin(P.t * 4) * 0.08;
    ctx.strokeStyle = "#95a7b8";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-14, -14 + b); ctx.quadraticCurveTo(-18, -28 + b, -12, -42 + b);
    ctx.moveTo(14, -12 + b); ctx.quadraticCurveTo(18, -26 + b, 13, -40 + b);
    ctx.stroke();
    ctx.restore();

    // Simpul atas berkibar tegas
    gradPoly(ctx, [
      -3.5, -51 + b,
      -10.5, -62 + b,
      -1.5, -56.5 + b,
      9.5, -63 + b,
      4.5, -51 + b
    ], "#ebe6d8", -10, -63 + b, 9, -51 + b, 1.5, true);

    // Siluet tubuh kain kafan (bahu tegas meruncing ke ujung kaki)
    gradPoly(ctx, [
      -8, -51 + b,
      8, -51 + b,
      13.5, -33 + b,
      11.5, -16 + b,
      7.5, -2 + b,
      -7.5, -2 + b,
      -11.5, -16 + b,
      -13.5, -33 + b
    ], "#f2efe6", -13, -51 + b, 13, -2 + b, 1.65, true);

    // Lipatan kain diagonal berlapis
    ctx.strokeStyle = "#a39b87";
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(-11, -34 + b); ctx.quadraticCurveTo(-1, -28 + b, 10.5, -21 + b);
    ctx.moveTo(-10, -18 + b); ctx.quadraticCurveTo(0, -13 + b, 8.5, -8 + b);
    ctx.moveTo(8.5, -34 + b); ctx.quadraticCurveTo(-1, -27 + b, -9, -22 + b);
    ctx.stroke();

    // Tiga ikatan tali pocong tegas + ujung simpul
    [[-9.5, -48.5, 9.5], [-12, -25.5, 12], [-8.8, -7.5, 8.8]].forEach(function (t, idx) {
      poly(ctx, [t[0], t[1] + b, t[2], t[1] + b, t[2] - 0.3, t[1] + 3.2 + b, t[0] + 0.3, t[1] + 3.2 + b], "#7b7260", 1.25);
      // Ujung simpul tali berkibar di sisi kiri
      poly(ctx, [t[0] - 0.5, t[1] + 1.5 + b, t[0] - 4.5, t[1] - 0.5 + b + (idx % 2), t[0] - 3.5, t[1] + 3.8 + b], "#968c77", 1.1);
    });

    // Bukaan kain wajah berbayang + sorot mata penuh determinasi
    poly(ctx, [
      -4.5, -44.5 + b,
      8, -44.5 + b,
      9.8, -36 + b,
      6.5, -28.5 + b,
      -2.5, -29 + b,
      -5.8, -36.5 + b
    ], "#383431", 1.45);
    poly(ctx, [
      -3.2, -43 + b,
      6.6, -43 + b,
      8.2, -36.5 + b,
      5.2, -30.5 + b,
      -1.5, -30.8 + b,
      -4.2, -36.8 + b
    ], "#b8ad92", 0);

    fierceEye(ctx, 5.4, -37.2 + b, P, "#d97724", 1);
    fierceEye(ctx, -0.4, -37.2 + b, P, "#d97724", -1);
    ctx.strokeStyle = "#2b241f";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0.8, -32.2 + b);
    ctx.lineTo(4.6, -32.6 + b);
    ctx.stroke();
  };

  // 3. KUNTILANAK: Gaun melayang berlapis, rambut panjang dramatis, cakar siaga, mata merah tajam
  CHARS.kuntilanak = function (ctx, P) {
    var f = Math.sin(P.t * 2.8) * 2.5 - 3.5;
    var sway = Math.sin(P.t * 3.4) * 2.5;

    // Aura mistis violet lembut
    ctx.save();
    ctx.globalAlpha = 0.24 + Math.sin(P.t * 3.5) * 0.08;
    ctx.strokeStyle = "#8a75ab";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, -25 + f, 16, Math.PI * 0.7, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();

    // Rambut belakang terurai dramatis
    gradPoly(ctx, [
      -9.5, -47 + f,
      9.5, -47 + f,
      13 - sway * 0.4, -22 + f,
      10 - sway, -5 + f,
      1, -11 + f,
      -7 - sway * 0.8, -3 + f,
      -15 + sway, -18 + f,
      -14 + sway * 0.5, -35 + f
    ], "#171722", -12, -47 + f, 12, -5 + f, 1.5, false);

    // Lengan kiri cakar siaga
    battleArm(ctx, -7, -29 + f, -12, -23 + f, -15, -28 + f - P.guard * 0.4, 3.4, "#dce3eb", "#eef2f6", 2.4);

    // Gaun berlapis berlipat tajam & kelim tercabik
    gradPoly(ctx, [
      -7.5, -31 + f,
      7.5, -31 + f,
      10, -19 + f,
      14.5, -3 + f + sway * 0.3,
      8.5, -7 + f,
      3.5, -1.5 + f,
      -1.5, -7.5 + f,
      -7, -2 + f,
      -13.5, -5 + f - sway * 0.3,
      -9.5, -19 + f
    ], "#eef3f8", -12, -31 + f, 12, -2 + f, 1.55, true);

    // Selempang pinggang & lipatan kain gaun
    poly(ctx, [-8.2, -21 + f, 8.2, -21 + f, 8.8, -18.5 + f, -8.8, -18.5 + f], "#4b3b60", 1.1);
    ctx.strokeStyle = "#8b9bad";
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(-4, -18 + f); ctx.lineTo(-6.5, -5 + f);
    ctx.moveTo(3, -18 + f); ctx.lineTo(5.5, -4 + f);
    ctx.stroke();

    // Kepala pucat berbingkai poni rambut dramatis
    sculptedHead(ctx, 1, -39.5 + f, 17, 15.5, "#eef3f7");
    poly(ctx, [
      -10.2, -39 + f,
      -9.5, -50 + f,
      1.5, -51.5 + f,
      11.5, -49 + f,
      11.2, -36 + f,
      7.5, -42 + f,
      2.5, -36.5 + f,
      -1.5, -43.5 + f,
      -6.5, -35 + f
    ], "#171722", 1.35, "#3a3a52");

    fierceEye(ctx, 5.6, -38.8 + f, P, "#c82333", 1);
    fierceEye(ctx, -1.2, -38.8 + f, P, "#c82333", -1);
    ctx.strokeStyle = "#5c2530";
    ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(0.8, -33.2 + f); ctx.lineTo(5.2, -33.5 + f); ctx.stroke();

    // Tangan kanan menjulur cakar tajam
    battleArm(ctx, 7.5, -28.5 + f, 13, -24 + f, 17.5, -27.5 + f + P.guard * 0.4, 3.5, "#f2f6fa", "#eef2f6", 2.5);
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(18.5, -28.5 + f); ctx.lineTo(21, -29.5 + f);
    ctx.moveTo(18.8, -26.8 + f); ctx.lineTo(21.4, -27.2 + f);
    ctx.stroke();
  };

  // 4. PIKACHU (Pengecualian Khusus): Tetap imut chibi, pipi merah, telinga ekspresif, percikan listrik lucu
  CHARS.pikachu = function (ctx, P) {
    var b = P.bob;
    // Ekor petir dengan pangkal cokelat
    gradPoly(ctx, [
      -5, -14 + b, -13, -18 + b, -11, -24 + b, -20, -29 + b,
      -18, -35 + b, -26, -42 + b, -14, -39 + b, -15, -32 + b,
      -7, -27 + b, -8, -20 + b, -2, -17 + b
    ], "#f6cf3f", -26, -42 + b, -2, -14 + b, 1.45, true);
    poly(ctx, [-5, -14 + b, -9, -16 + b, -7.8, -20 + b, -2.5, -17 + b], "#8f5928", 1.1);

    // Kaki chibi mungil
    battleLeg(ctx, -4, -9 + b, -5, -5, -5.5 - P.stride * 0.35, -2 - P.liftA * 0.7, 4.6, "#eab92a", "#eab92a", 5.2);
    battleLeg(ctx, 5, -9 + b, 5.5, -5, 6 + P.stride * 0.35, -2 - P.liftB * 0.7, 4.6, "#f4c838", "#f4c838", 5.4);

    // Badan chibi bulat padat & hangat
    sphere(ctx, 0.5, -17.5 + b, 10.5, 9.8, "#f5cc3b", 1.5);
    ctx.fillStyle = "rgba(255,255,255,0.34)";
    ctx.beginPath(); ctx.ellipse(2.8, -16 + b, 5.2, 6, 0, 0, Math.PI * 2); ctx.fill();

    // Tangan chibi kiri
    battleArm(ctx, -8.5, -21 + b, -11, -18 + b, -13, -21 + b - P.guard * 0.5, 3.2, "#f4c838", "#f6d24b", 2.4);

    // Telinga runcing ekspresif berujung hitam
    poly(ctx, [-7, -40 + b, -16.5, -57 + b, -1.5, -44 + b], "#f6cf3f", 1.45);
    poly(ctx, [-13.5, -52 + b, -16.5, -57 + b, -8.2, -50.5 + b], "#1b1a22", 1.1);
    poly(ctx, [3.5, -44 + b, 12.5, -59 + b, 11.5, -41 + b], "#f6cf3f", 1.45);
    poly(ctx, [9.8, -54.5 + b, 12.5, -59 + b, 11.9, -51 + b], "#1b1a22", 1.1);

    // Kepala chibi menggemaskan
    sphere(ctx, 0.5, -33 + b, 12.4, 11.4, "#f7d44c", 1.55);
    cuteEye(ctx, 5.4, -34.8 + b, P);
    cuteEye(ctx, -2.6, -34.8 + b, P);
    // Hidung mungil & senyum ceria
    ctx.fillStyle = OUT;
    ctx.beginPath(); ctx.arc(1.8, -32.2 + b, 1.0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 1.25; ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-0.5, -29.8 + b);
    ctx.quadraticCurveTo(1.8, -27.2 + b, 4.3, -29.8 + b);
    ctx.stroke();

    // Pipi merah listrik + percikan listrik kecil lucu
    sphere(ctx, 9.2, -29.5 + b, 2.9, 2.7, "#e2473b", 1.0);
    sphere(ctx, -6.8, -29.5 + b, 2.9, 2.7, "#e2473b", 1.0);
    var sparkAlpha = 0.65 + Math.sin(P.t * 9) * 0.35;
    ctx.save();
    ctx.globalAlpha = sparkAlpha;
    ctx.strokeStyle = "#fff3a1";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(13, -32 + b); ctx.lineTo(15.5, -34 + b); ctx.lineTo(14.5, -31 + b);
    ctx.moveTo(-11, -33 + b); ctx.lineTo(-13.5, -35 + b);
    ctx.stroke();
    ctx.restore();

    // Tangan kanan bersemangat
    battleArm(ctx, 9, -20.5 + b, 12, -17.5 + b, 14, -22.5 + b + P.guard * 0.5, 3.2, "#f6cf3f", "#f7d44c", 2.4);
  };

  // 5. CATWOMAN: Kostum taktis ramping bersudut, topeng telinga kucing, visor ungu, cakar baja tajam
  CHARS.catwoman = function (ctx, P) {
    var b = P.bob;
    // Cambuk ungu melingkar di pinggang
    ctx.strokeStyle = "#7b4c9c";
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(-10.5, -15 + b, 5.2, 0.4, Math.PI * 1.65); ctx.stroke();

    battleArm(ctx, -7.5, -28 + b, -12, -21 + b, -5, -18 + b - P.guard * 0.5, 3.6, "#252730", "#2f323d", 2.7, "#1a1b22");
    battleLeg(ctx, -4, -12 + b, -7.5 - P.stride * 0.4, -6.5, -8 - P.stride, -2 - P.liftA, 4.4, "#24262f", "#14151b", 6.2);
    battleLeg(ctx, 4, -12 + b, 7.5 + P.stride * 0.4, -6.5, 8.5 + P.stride, -2 - P.liftB, 4.4, "#2f323d", "#14151b", 6.5);

    // Torso ramping bersudut dengan jahitan & sabuk ungu
    gradPoly(ctx, [-9.5, -31 + b, 9.5, -31 + b, 7, -12 + b, -7, -12 + b], "#30333e", -9, -31 + b, 9, -12 + b, 1.5, true);
    ctx.strokeStyle = "#565b6e"; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(0, -30 + b); ctx.lineTo(0, -16 + b); ctx.stroke();
    poly(ctx, [-7.4, -16 + b, 7.4, -16 + b, 7, -13 + b, -7, -13 + b], "#a36cc4", 1.1);
    poly(ctx, [-1.8, -16.4 + b, 2.2, -16.4 + b, 2.2, -12.8 + b, -1.8, -12.8 + b], "#e4be55", 1.0);

    // Telinga topeng kucing tajam
    poly(ctx, [-9.5, -45 + b, -11, -59 + b, -1.5, -49 + b], "#22242c", 1.45, "#555a6e");
    poly(ctx, [2.5, -49 + b, 11.5, -59 + b, 10, -45 + b], "#22242c", 1.45, "#555a6e");
    poly(ctx, [-8.8, -48 + b, -9.4, -54.5 + b, -3.8, -49.5 + b], "#a36cc4", 0);

    // Kepala & rahang bawah terbuka
    sculptedHead(ctx, 1, -39 + b, 17, 15.5, "#262832");
    poly(ctx, [-5.5, -37 + b, 8.2, -37 + b, 6.5, -32.2 + b, 1.5, -30.5 + b, -3.8, -32.5 + b], "#ebc5a8", 1.2);
    // Visor ungu tajam berkilau
    gradPoly(ctx, [-6.5, -42.5 + b, 9.5, -42.5 + b, 8.8, -37.2 + b, -5.2, -37.2 + b], "#b574f2", -6, -42 + b, 9, -37 + b, 1.3, true);
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-3.5, -41 + b); ctx.lineTo(3.5, -41 + b); ctx.stroke();
    // Senyum percaya diri
    ctx.strokeStyle = "#9d3544"; ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(0.8, -33.6 + b); ctx.quadraticCurveTo(3.5, -32.8 + b, 5.5, -34.2 + b); ctx.stroke();

    // Tangan kanan ber-cakar logam tajam
    battleArm(ctx, 8, -27.5 + b, 13, -21 + b, 16, -26 + b + P.guard * 0.5, 3.6, "#30333e", "#22242c", 2.8);
    ctx.strokeStyle = "#e2e8f0"; ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(17.5, -27.5 + b); ctx.lineTo(21, -29.5 + b);
    ctx.moveTo(18, -25.8 + b); ctx.lineTo(21.6, -26.8 + b);
    ctx.moveTo(17.6, -24.2 + b); ctx.lineTo(21, -24.5 + b);
    ctx.stroke();
  };

  // 6. WONDER WOMAN: Zirah merah elang emas, rok biru berbintang, tiara emas, gelang perak pelindung
  CHARS.wonderwoman = function (ctx, P) {
    var b = P.bob;
    // Rambut belakang mengembang
    sphere(ctx, -4.5, -38 + b, 9.8, 11.2, "#1f181a", 1.4);
    // Lasso emas di pinggang
    ctx.strokeStyle = "#f2ca52"; ctx.lineWidth = 2.0;
    ctx.beginPath(); ctx.arc(-9.5, -15 + b, 4.4, 0, Math.PI * 2); ctx.stroke();

    battleArm(ctx, -7.5, -28 + b, -12.5, -21.5 + b, -6, -19 + b - P.guard * 0.4, 3.6, "#efc9a9", "#efc9a9", 2.7, "#cfd8e3");
    battleLeg(ctx, -4, -12 + b, -7 - P.stride * 0.4, -6.5, -7.5 - P.stride, -2 - P.liftA, 4.3, "#efc9a9", "#b32f32", 6.2);
    battleLeg(ctx, 4, -12 + b, 7 + P.stride * 0.4, -6.5, 8 + P.stride, -2 - P.liftB, 4.3, "#efc9a9", "#b32f32", 6.5);

    // Rok biru bertingkat berbintang
    gradPoly(ctx, [-8.5, -18 + b, 8.5, -18 + b, 11.5, -9 + b, -11.5, -9 + b], "#244794", -10, -18 + b, 10, -9 + b, 1.45, true);
    ctx.fillStyle = "#ffffff";
    [[-6, -12.5], [0, -14.2], [5.5, -12]].forEach(function (st) {
      ctx.fillRect(st[0], st[1] + b, 1.6, 1.6);
    });

    // Zirah merah heroik + lambang elang emas
    gradPoly(ctx, [-9.5, -30.5 + b, 9.5, -30.5 + b, 7.5, -17.5 + b, -7.5, -17.5 + b], "#c03235", -9, -30 + b, 9, -17 + b, 1.5, true);
    poly(ctx, [-5.5, -28.5 + b, 5.5, -28.5 + b, 3.5, -24 + b, 0, -22 + b, -3.5, -24 + b], "#ecc046", 1.1);
    poly(ctx, [-8, -19 + b, 8, -19 + b, 7.6, -16.5 + b, -7.6, -16.5 + b], "#ecc046", 1.1);

    // Kepala & rambut + tiara emas berbintang
    sculptedHead(ctx, 1, -39 + b, 17, 15.5, "#f2cfb0");
    poly(ctx, [
      -9.5, -40 + b, -9.2, -50 + b, 1, -51 + b, 10.5, -49.5 + b, 10.2, -40 + b,
      6.5, -45 + b, 0.5, -44.5 + b, -5.5, -44.5 + b
    ], "#1f181a", 1.35);
    poly(ctx, [-6.5, -45.5 + b, 1, -52 + b, 8.5, -45.5 + b, 6.2, -44 + b, 1, -47 + b, -4.2, -44 + b], "#f2c64b", 1.2);
    ctx.fillStyle = "#d93a3a"; ctx.fillRect(0.2, -49.5 + b, 1.8, 1.8);

    fierceEye(ctx, 5.6, -38.5 + b, P, "#24578a", 1);
    fierceEye(ctx, -1.0, -38.5 + b, P, "#24578a", -1);
    ctx.strokeStyle = "#b53f4b"; ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(1.2, -33 + b); ctx.lineTo(5.0, -33.2 + b); ctx.stroke();

    // Lengan depan dengan gelang perak pelindung berkilau
    battleArm(ctx, 8, -27.5 + b, 13, -21 + b, 15.5, -26.5 + b + P.guard * 0.4, 3.7, "#f2cfb0", "#f2cfb0", 2.8, "#dce4ed");
  };

  // 7. HULK: Otot bahu raksasa V-taper, rahang garang, celana ungu robek, kepalan smash besar
  CHARS.hulk = function (ctx, P) {
    var b = P.bob;
    battleArm(ctx, -13, -31 + b, -18, -22 + b, -12, -16 + b - P.guard * 0.5, 6.8, "#4b9648", "#5ca854", 4.6);
    battleLeg(ctx, -6, -13 + b, -10 - P.stride * 0.35, -7, -10.5 - P.stride * 0.85, -2 - P.liftA, 7.2, "#4b9648", "#41863f", 7.2);
    battleLeg(ctx, 6, -13 + b, 9.5 + P.stride * 0.35, -7, 10.5 + P.stride * 0.85, -2 - P.liftB, 7.2, "#5ca854", "#4b9648", 7.6);

    // Torso V-taper masif berotot
    gradPoly(ctx, [
      -15.5, -35 + b,
      15.5, -35 + b,
      11.5, -13 + b,
      -11.5, -13 + b
    ], "#5fb056", -15, -35 + b, 15, -13 + b, 1.65, true);
    // Deltoid bahu menonjol
    sphere(ctx, -13, -31 + b, 5.2, 4.8, "#59a850", 1.3);
    sphere(ctx, 13, -31 + b, 5.2, 4.8, "#67ba5d", 1.3);
    // Garis otot dada & perut
    ctx.strokeStyle = "rgba(18,58,22,0.48)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -33 + b); ctx.lineTo(0, -19 + b);
    ctx.moveTo(-10, -24 + b); ctx.quadraticCurveTo(-4, -20.5 + b, 0, -23.5 + b);
    ctx.moveTo(10, -24 + b); ctx.quadraticCurveTo(4, -20.5 + b, 0, -23.5 + b);
    ctx.stroke();

    // Celana ungu robek bergerigi
    poly(ctx, [
      -11.8, -16 + b, 11.8, -16 + b,
      12.5, -8.5 + b, 7.5, -10.5 + b, 2, -8 + b, -3, -10.5 + b, -8.5, -7.8 + b, -12.5, -9.5 + b
    ], "#6b478a", 1.45);

    // Kepala rahang kotak garang + rambut jabrik
    gradPoly(ctx, [
      -9, -49 + b, 9, -49 + b, 10, -37 + b, 6.5, -33 + b, -5.5, -33 + b, -9.5, -37 + b
    ], "#67ba5d", -9, -49 + b, 10, -33 + b, 1.6, true);
    poly(ctx, [
      -10.2, -47 + b, -9.2, -57 + b, -3.5, -51.5 + b, 0.5, -59 + b,
      5, -51 + b, 10.2, -56 + b, 10.8, -46.5 + b, 5, -49 + b, -4.5, -49 + b
    ], "#16171e", 1.45);

    fierceEye(ctx, 5.5, -42.5 + b, P, "#1d5c2b", 1);
    fierceEye(ctx, -1.8, -42.5 + b, P, "#1d5c2b", -1);
    // Rahang mengatup geram
    poly(ctx, [-1, -37.2 + b, 6.8, -37.5 + b, 5.8, -35.4 + b, -0.2, -35.4 + b], "#f2f4ee", 1.15);

    // Kepalan smash kanan raksasa di depan
    battleArm(ctx, 13, -30.5 + b, 18.5, -23 + b, 19.5, -29 + b + P.guard * 0.5, 7.0, "#67ba5d", "#6fc464", 5.2);
  };

  // 8. GODZILLA: Kaiju tegap berlapis sisik, duri punggung biru menyala, moncong bertaring tajam
  CHARS.godzilla = function (ctx, P) {
    var b = P.bob;
    var tail = Math.sin(P.t * 3.2) * 3;
    // Ekor kaiju berat
    gradPoly(ctx, [
      -7, -16 + b, -19, -12 + tail * 0.6, -32, -5 + tail * 1.4, -21, -20 + tail * 0.8, -9, -27 + b
    ], "#2f4d44", -32, -20 + b, -7, -10 + b, 1.55, false);

    // Duri punggung bergerigi menyala biru plasma
    var pulse = 0.72 + Math.sin(P.t * 4.5) * 0.25;
    [[-8, -48], [-12, -39], [-14, -29], [-13, -20]].forEach(function (sp, idx) {
      var tip = idx === 0 ? "#8ce3ff" : "#5cc4ea";
      poly(ctx, [sp[0] + 3, sp[1] + b, sp[0] - 8.5, sp[1] + 2.5 + b, sp[0] + 2.5, sp[1] + 9 + b], tip, 1.3);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = "#d9f7ff";
      ctx.beginPath(); ctx.arc(sp[0] - 3, sp[1] + 4 + b, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });

    battleLeg(ctx, -5, -13 + b, -7 - P.stride * 0.35, -7, -7.5 - P.stride * 0.8, -2 - P.liftA, 6.4, "#2f4d44", "#243b34", 7.4);
    battleLeg(ctx, 5.5, -13 + b, 8 + P.stride * 0.35, -7, 9 + P.stride * 0.8, -2 - P.liftB, 6.4, "#3b5f54", "#243b34", 7.8);

    // Torso kaiju berpelat perut
    gradPoly(ctx, [-11.5, -35 + b, 10.5, -34 + b, 12, -13 + b, -10.5, -13 + b], "#3b5f54", -11, -35 + b, 12, -13 + b, 1.6, true);
    poly(ctx, [-1, -31 + b, 8.5, -30 + b, 9.5, -14 + b, -1, -14 + b], "#6e988a", 1.15);
    ctx.strokeStyle = "rgba(18,38,32,0.42)"; ctx.lineWidth = 1.1;
    for (var s = 0; s < 4; s++) {
      ctx.beginPath(); ctx.moveTo(0, -27 + s * 3.8 + b); ctx.lineTo(8.5, -27 + s * 3.8 + b); ctx.stroke();
    }

    // Kepala & moncong tajam + taring putih
    gradPoly(ctx, [
      -9, -51 + b, 6.5, -51 + b, 17, -45 + b, 16.5, -39 + b, 2, -39 + b, 14, -36.5 + b, 12, -34 + b, -8.5, -35 + b
    ], "#426a5e", -9, -51 + b, 17, -34 + b, 1.55, true);
    // Taring tajam
    for (var f = 0; f < 3; f++) {
      poly(ctx, [5.5 + f * 3.2, -39.2 + b, 7 + f * 3.2, -36 + b, 8.6 + f * 3.2, -39.2 + b], "#f7f4eb", 0.8);
    }
    fierceEye(ctx, 2.5, -45.5 + b, P, "#f2c138", 1);
    ctx.fillStyle = OUT; ctx.fillRect(14.5, -44 + b, 1.5, 1.5);

    // Lengan cakar siaga
    battleArm(ctx, 7.5, -28 + b, 12, -24 + b, 15.5, -26.5 + b + P.guard * 0.4, 3.6, "#426a5e", "#3b5f54", 2.5);
  };

  // 9. THANOS: Zirah bahu emas-biru megah, helm bersayap emas, sarung tangan Infinity berpermata
  CHARS.thanos = function (ctx, P) {
    var b = P.bob;
    battleArm(ctx, -13, -30 + b, -17, -22 + b, -11, -17 + b - P.guard * 0.4, 6.2, "#79579e", "#8b68b0", 4.2, "#d8a836");
    battleLeg(ctx, -5.5, -13 + b, -8.5 - P.stride * 0.35, -7, -9 - P.stride * 0.85, -2 - P.liftA, 6.4, "#283563", "#dfb038", 7.2);
    battleLeg(ctx, 5.5, -13 + b, 8.5 + P.stride * 0.35, -7, 9.5 + P.stride * 0.85, -2 - P.liftB, 6.4, "#303f75", "#dfb038", 7.6);

    // Torso zirah biru-emas + pauldron bahu bersudut tajam
    gradPoly(ctx, [-13.5, -34 + b, 13.5, -34 + b, 10, -13 + b, -10, -13 + b], "#2d3b6d", -13, -34 + b, 13, -13 + b, 1.6, true);
    // Pauldron bahu emas megah
    gradPoly(ctx, [-17, -34 + b, -7.5, -35 + b, -8.5, -28 + b, -15.5, -27.5 + b], "#e5b63d", -17, -35 + b, -8, -27 + b, 1.45, true);
    gradPoly(ctx, [7.5, -35 + b, 17, -34 + b, 15.5, -27.5 + b, 8.5, -28 + b], "#e5b63d", 7, -35 + b, 17, -27 + b, 1.45, true);
    // Trim emas dada & sabuk
    poly(ctx, [-8, -32 + b, 8, -32 + b, 5.5, -26 + b, -5.5, -26 + b], "#e5b63d", 1.2);
    poly(ctx, [-10.2, -16.5 + b, 10.2, -16.5 + b, 9.8, -13 + b, -9.8, -13 + b], "#e5b63d", 1.2);
    ctx.fillStyle = "#5ec2e6"; ctx.beginPath(); ctx.arc(0, -22 + b, 2.2, 0, Math.PI * 2); ctx.fill();

    // Kepala & rahang berlekuk khas + helm emas
    sculptedHead(ctx, 1, -42.5 + b, 18.5, 16.5, "#8c68b0");
    // Lekuk dagu Thanos
    ctx.strokeStyle = "rgba(42,20,64,0.55)"; ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(-1, -37.2 + b); ctx.lineTo(-0.5, -34.2 + b);
    ctx.moveTo(1.5, -37 + b); ctx.lineTo(1.5, -34 + b);
    ctx.moveTo(4, -37.2 + b); ctx.lineTo(3.5, -34.2 + b);
    ctx.stroke();

    // Helm emas ber-pelindung pipi & jambul
    gradPoly(ctx, [
      -9.5, -42 + b, -9, -52 + b, 1, -55 + b, 10.5, -52 + b, 10.2, -41.5 + b,
      7.2, -44.5 + b, 1, -46.5 + b, -6, -44.5 + b
    ], "#e6b73e", -9, -55 + b, 10, -41 + b, 1.45, true);
    poly(ctx, [-3.5, -53 + b, 1, -62 + b, 5.5, -53 + b], "#f2ca52", 1.35);

    fierceEye(ctx, 5.5, -42 + b, P, "#5ec2e6", 1);
    fierceEye(ctx, -1.5, -42 + b, P, "#5ec2e6", -1);

    // Sarung Tangan Infinity (Infinity Gauntlet) bertabur 6 permata
    battleArm(ctx, 13, -30 + b, 17.5, -22.5 + b, 19, -29 + b + P.guard * 0.5, 6.4, "#8b68b0", "#f0be3a", 4.8, "#d8a836");
    var gems = ["#4cc3f0", "#e2453b", "#4bc785", "#a855f7", "#ffe047", "#f2994a"];
    for (var g = 0; g < 6; g++) {
      ctx.fillStyle = gems[g];
      ctx.beginPath();
      ctx.arc(19 - 2.3 + (g % 3) * 2.3, -29 + b + P.guard * 0.5 - 1.6 + Math.floor(g / 3) * 2.8, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  /* ---------- API Publik: drawCharacter(ctx, opts) ---------- */
  function drawCharacter(ctx, opts) {
    if (!ctx) return;
    opts = opts || {};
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

    var scaleFactor = Math.max(0.45, Math.min(2.4, h / CANON_H));
    var footY = y + h - Math.max(2, scaleFactor * 2.5);

    ctx.save();

    // Bayangan pijakan solid 2-lapis
    var air = animState === "jump" ? 0.62 : 1;
    var rx = Math.max(8, w * 0.44) * air;
    var ry = Math.max(2.5, 4.5 * scaleFactor) * air;
    ctx.fillStyle = "rgba(14, 18, 26, 0.22)";
    ctx.beginPath();
    ctx.ellipse(cx, footY + 1, rx * 1.18, ry * 1.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(14, 18, 26, 0.36)";
    ctx.beginPath();
    ctx.ellipse(cx, footY + 0.5, rx * 0.78, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();

    var isHit = animState === "hit";
    if (isHit && Math.floor(now / 65) % 2 === 0) ctx.globalAlpha = 0.56;

    var P = makePose(animState, phase, tsec, isHit, opts.squash || 0);
    ctx.translate(cx, footY);
    ctx.scale(facing * P.sx * scaleFactor, P.sy * scaleFactor);
    ctx.rotate(P.lean);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    var fn = CHARS[charId] || CHARS.ermus;
    fn(ctx, P);

    ctx.restore();
  }

  return {
    drawCharacter: drawCharacter
  };
})();
