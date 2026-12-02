/**
 * Registri Bank Materi Bahasa Indonesia, Validator Ketat, Diagram SVG Lokal, & Renderer KaTeX
 * - Bahasa Indonesia sebagai satu-satunya materi pembelajaran.
 * - Setiap peserta Mabar di Lentera Kuis mendapat urutan soal & opsi yang unik (berdasarkan seed pribadi).
 */
window.LenteraContent = (function () {
  var SUBJECTS = [
    { id: "indonesia", name: "Bahasa Indonesia", group: "utama" }
  ];

  // PRNG Mulberry32 untuk pengacakan deterministik
  function hashStr(str) {
    var s = String(str || Date.now());
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createRng(seed) {
    var a = hashStr(seed);
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    var out = (arr || []).slice();
    var r = rng || Math.random;
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  /**
   * Validasi ketat 1 butir soal (baik dari model AI maupun bank lokal).
   * Wajib: penjelasan tidak kosong, opsi tidak kembar, tepat 1 jawaban benar.
   */
  function validateItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    var prompt = String(raw.prompt || "").trim();
    var explanation = String(raw.explanation || "").trim();
    if (!prompt || !explanation) return null;

    var type = String(raw.type || "mcq").toLowerCase();
    var difficulty = String(raw.difficulty || "sedang").toLowerCase();
    if (["mudah", "sedang", "sulit"].indexOf(difficulty) === -1) difficulty = "sedang";

    if (type === "mcq" || type === "tf" || type === "chain" || type === "diagram") {
      if (!Array.isArray(raw.options) || raw.options.length < 2) return null;
      var cleanedOpts = raw.options.map(function (o) { return String(o || "").trim(); }).filter(Boolean);
      if (cleanedOpts.length !== raw.options.length) return null;

      // Tolak opsi kembar
      var seen = {};
      for (var i = 0; i < cleanedOpts.length; i++) {
        var key = cleanedOpts[i].toLowerCase();
        if (seen[key]) return null;
        seen[key] = true;
      }

      var ans = Number(raw.answer);
      if (!Number.isInteger(ans) || ans < 0 || ans >= cleanedOpts.length) return null;

      return {
        type: type,
        difficulty: difficulty,
        topic: String(raw.topic || ""),
        diagramId: raw.diagramId || "",
        prompt: prompt,
        options: cleanedOpts,
        answer: ans,
        explanation: explanation
      };
    }

    if (type === "arrange") {
      if (!Array.isArray(raw.steps) || raw.steps.length < 3) return null;
      var steps = raw.steps.map(function (s) { return String(s || "").trim(); }).filter(Boolean);
      if (steps.length < 3) return null;
      return {
        type: "arrange",
        difficulty: difficulty,
        topic: String(raw.topic || ""),
        prompt: prompt,
        steps: steps,
        explanation: explanation
      };
    }

    if (type === "guess") {
      var answerText = String(raw.answerText || "").trim();
      if (!answerText) return null;
      return {
        type: "guess",
        difficulty: difficulty,
        topic: String(raw.topic || ""),
        prompt: prompt,
        answerText: answerText,
        hint: String(raw.hint || "").trim(),
        explanation: explanation
      };
    }

    if (type === "match") {
      if (!Array.isArray(raw.pairs) || raw.pairs.length < 3) return null;
      var validPairs = raw.pairs.filter(function (p) {
        return Array.isArray(p) && p.length === 2 && String(p[0] || "").trim() && String(p[1] || "").trim();
      }).map(function (p) {
        return [String(p[0]).trim(), String(p[1]).trim()];
      });
      if (validPairs.length < 3) return null;
      return {
        type: "match",
        difficulty: difficulty,
        topic: String(raw.topic || ""),
        prompt: prompt,
        pairs: validPairs.slice(0, 3),
        explanation: explanation
      };
    }

    return null;
  }

  function shuffleItemOptions(item, rng) {
    if (!item.options || item.type === "tf") return Object.assign({}, item);
    var tagged = item.options.map(function (text, idx) {
      return { text: text, isAns: idx === item.answer };
    });
    var mixed = shuffle(tagged, rng);
    var newAns = 0;
    var newOpts = mixed.map(function (entry, i) {
      if (entry.isAns) newAns = i;
      return entry.text;
    });
    return Object.assign({}, item, { options: newOpts, answer: newAns });
  }

  function getBankItems(subjectId) {
    var banks = window.LenteraContentBanks || {};
    var bank = banks.indonesia;
    if (!bank || !Array.isArray(bank.items)) return [];
    return bank.items.map(function (item) {
      return validateItem(Object.assign({ topic: bank.name || "Bahasa Indonesia" }, item));
    }).filter(Boolean);
  }

  /**
   * Membangun daftar soal unik per pemain (anti-contek).
   * - Untuk Lentera Kuis: bisa menghasilkan hingga 100 soal (10 stage x 10 soal).
   * - Menggabungkan soal AI dan bank lokal Bahasa Indonesia tanpa memasukkan prompt duplikat.
   */
  function buildPlayerQuestionSet(opts) {
    var subjectId = "indonesia";
    var totalNeeded = Math.max(3, Math.min(100, Number(opts.totalCount) || 30));
    var difficulty = opts.difficulty || "sedang";
    var seed = String(opts.playerSeed || (Date.now() + "-" + Math.random()));
    var rng = createRng(seed);
    var onlyMcq = Boolean(opts.onlyMcq);

    var pool = [];
    var seenPrompts = Object.create(null);

    function addUniqueQuestion(raw) {
      var valid = validateItem(raw);
      if (!valid) return;
      var promptKey = valid.prompt.toLowerCase().replace(/\s+/g, " ").trim();
      if (!promptKey || seenPrompts[promptKey]) return;
      seenPrompts[promptKey] = true;
      pool.push(valid);
    }

    // 1. Masukkan soal dari generator AI (jika tersedia & valid)
    var hasAiItems = Array.isArray(opts.aiItems) && opts.aiItems.length > 0;
    if (hasAiItems) opts.aiItems.forEach(addUniqueQuestion);

    // 2. Bank lokal hanya dipakai bila pengguna eksplisit memilih soal cadangan (useLocalFallback)
    //    atau tidak ada soal AI yang dikirim. Soal AI tidak pernah dicampur diam-diam dengan bank statis.
    if (opts.useLocalFallback === true || !hasAiItems) {
      var localItems = getBankItems(subjectId);
      if (difficulty === "mudah") {
        localItems.sort(function (a, b) {
          var r = { mudah: 0, sedang: 1, sulit: 2 };
          return (r[a.difficulty] || 1) - (r[b.difficulty] || 1);
        });
      } else if (difficulty === "sulit") {
        localItems.sort(function (a, b) {
          var r = { sulit: 0, sedang: 1, mudah: 2 };
          return (r[a.difficulty] || 1) - (r[b.difficulty] || 1);
        });
      }
      shuffle(localItems, rng).forEach(addUniqueQuestion);
    }

    if (onlyMcq) {
      pool = pool.filter(function (q) {
        return q.type === "mcq" || q.type === "tf" || q.type === "chain" || q.type === "diagram";
      });
    }

    if (pool.length < totalNeeded) {
      throw new Error(hasAiItems && opts.useLocalFallback !== true
        ? ("Soal AI valid berjumlah " + pool.length + ", sedangkan dibutuhkan " + totalNeeded + ".")
        : ("Bank soal Bahasa Indonesia hanya menyediakan " + pool.length + " soal unik, sedangkan dibutuhkan " + totalNeeded + "."));
    }

    // Acak final dengan seed unik pemain + acak urutan opsi A/B/C/D tanpa pengulangan.
    return shuffle(pool, rng).slice(0, totalNeeded).map(function (item) {
      return shuffleItemOptions(item, rng);
    });
  }

  function getSubjectName() {
    return "Bahasa Indonesia";
  }

  /**
   * Render teks berisi rumus KaTeX ($...$ / $$...$$) dan kode inline (`...`) ke elemen DOM secara aman.
   * Fallback otomatis ke teks biasa yang rapi bila KaTeX CDN belum termuat.
   */
  function formatMathReadable(expr) {
    var s = String(expr || "").trim();
    for (var k = 0; k < 3; k++) {
      s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
    }
    s = s.replace(/\\lim_\{([^{}]+)\}/g, "lim ($1)");
    s = s.replace(/\\int_\{([^{}]+)\}\^\{([^{}]+)\}/g, "\u222b[$1..$2]");
    s = s.replace(/\\text\{([^{}]+)\}/g, "$1");
    s = s.replace(/\{,\}/g, ",").replace(/\\,/g, " ");
    var map = [
      [/\\leftrightarrow/g, "\u2194"], [/\\Rightarrow/g, "\u21d2"], [/\\to/g, "\u2192"],
      [/\\equiv/g, "\u2261"], [/\\land/g, "\u2227"], [/\\lor/g, "\u2228"],
      [/\\neg/g, "\u00ac"], [/\\cdot/g, "\u00b7"], [/\\times/g, "\u00d7"],
      [/\\pm/g, "\u00b1"], [/\\infty/g, "\u221e"], [/\\Omega/g, "\u03a9"],
      [/\\Delta/g, "\u0394"], [/\\tau/g, "\u03c4"], [/\\alpha/g, "\u03b1"],
      [/\\theta/g, "\u03b8"], [/\\rho/g, "\u03c1"], [/\\int/g, "\u222b"],
      [/\\(sin|cos|tan|ln|log)/g, "$1"], [/\^\\circ/g, "\u00b0"],
      [/\^2/g, "\u00b2"], [/\^3/g, "\u00b3"], [/\^4/g, "\u2074"],
      [/_\{([^{}]+)\}/g, "_$1"], [/\^\{([^{}]+)\}/g, "^$1"]
    ];
    for (var i = 0; i < map.length; i++) s = s.replace(map[i][0], map[i][1]);
    return s.replace(/\s+/g, " ").trim();
  }

  function sanitizeQuizText(rawText) {
    return String(rawText || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\s->\s/g, " \u2192 ")
      .trim();
  }

  function renderRichText(targetEl, rawText) {
    if (!targetEl) return;
    targetEl.textContent = "";
    var text = sanitizeQuizText(rawText);
    var tokenRegex = /(\$\$[^$]+\$\$|\$[^$\n]+\$|`[^`]+`)/g;
    var lastIdx = 0;
    var match;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIdx) {
        targetEl.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
      }
      var tok = match[0];
      if (tok.startsWith("`") && tok.endsWith("`")) {
        var code = document.createElement("code");
        code.textContent = tok.slice(1, -1);
        targetEl.appendChild(code);
      } else {
        var isDisplay = tok.startsWith("$$");
        var expr = isDisplay ? tok.slice(2, -2).trim() : tok.slice(1, -1).trim();
        var span = document.createElement("span");
        if (window.katex && typeof window.katex.render === "function") {
          try {
            window.katex.render(expr, span, { throwOnError: false, displayMode: isDisplay });
          } catch (e) {
            span.textContent = formatMathReadable(expr);
          }
        } else {
          span.textContent = formatMathReadable(expr);
        }
        targetEl.appendChild(span);
      }
      lastIdx = tokenRegex.lastIndex;
    }

    if (lastIdx < text.length) {
      targetEl.appendChild(document.createTextNode(text.slice(lastIdx)));
    }
  }

  /**
   * Diagram SVG vektor lokal yang tajam untuk soal Tebak Gambar.
   */
  function buildDiagramSvg(diagramId) {
    var wrap = document.createElement("div");
    wrap.className = "question-diagram-box";

    var svgs = {
      "indo-paragraph":
        '<svg viewBox="0 0 280 110" width="280" height="110" role="img" aria-label="Diagram struktur paragraf">' +
        '<rect x="20" y="10" width="240" height="28" rx="6" fill="var(--primary-soft)" stroke="var(--primary)" stroke-width="2"/>' +
        '<text x="140" y="28" text-anchor="middle" fill="var(--primary)" font-size="12" font-weight="600">Kalimat Utama (Gagasan Pokok)</text>' +
        '<rect x="36" y="48" width="208" height="22" rx="5" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>' +
        '<text x="140" y="63" text-anchor="middle" fill="var(--text-secondary)" font-size="11">Kalimat Penjelas 1</text>' +
        '<rect x="36" y="78" width="208" height="22" rx="5" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>' +
        '<text x="140" y="93" text-anchor="middle" fill="var(--text-secondary)" font-size="11">Kalimat Penjelas 2</text></svg>',

    };

    wrap.innerHTML = svgs[diagramId] || "";
    return wrap;
  }

  return {
    createRng: createRng,
    shuffle: shuffle,
    validateItem: validateItem,
    getBankItems: getBankItems,
    buildPlayerQuestionSet: buildPlayerQuestionSet,
    getSubjectName: getSubjectName,
    renderRichText: renderRichText,
    buildDiagramSvg: buildDiagramSvg
  };
})();
