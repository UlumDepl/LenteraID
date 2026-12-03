/**
 * Konfigurasi Global & Utilitas Bersama Lentera ID
 * Kredensial lingkungan dimuat dari js/env.js (diabaikan .gitignore & diisi GitHub Secrets saat deploy).
 */
window.LenteraUtils = (function () {
  function safeJsonParse(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  function readStorage(storageObj, key, fallback) {
    try {
      var st = storageObj || window.localStorage;
      var raw = st ? st.getItem(key) : null;
      return typeof fallback === "string" ? (raw || fallback) : safeJsonParse(raw, fallback);
    } catch (e) {
      return fallback;
    }
  }

  function writeStorage(storageObj, key, value) {
    try {
      var st = storageObj || window.localStorage;
      if (!st) return false;
      st.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function removeStorage(storageObj, key) {
    try {
      var st = storageObj || window.localStorage;
      if (st) st.removeItem(key);
    } catch (e) {}
  }

  function toMillis(val) {
    if (!val) return 0;
    if (typeof val === "number") return isFinite(val) ? val : 0;
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val.seconds === "number") return val.seconds * 1000;
    var parsed = Date.parse(String(val));
    return isNaN(parsed) ? 0 : parsed;
  }

  function formatRelativeTime(ts) {
    var ms = toMillis(ts);
    if (!ms) return "-";
    var diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diff < 10) return "Baru saja";
    if (diff < 60) return diff + " detik lalu";
    var min = Math.floor(diff / 60);
    if (min < 60) return min + " menit lalu";
    var hour = Math.floor(min / 60);
    if (hour < 24) return hour + " jam lalu";
    return Math.floor(hour / 24) + " hari lalu";
  }

  function escapeHtml(str) {
    return String(str === null || typeof str === "undefined" ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function createEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === "string") el.textContent = text;
    return el;
  }

  function drawSpriteCanvas(canvas, charObj, w, h, animState, phase) {
    if (!canvas || !window.LenteraSprite || typeof window.LenteraSprite.drawCharacter !== "function") return false;
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var targetW = Math.round(w * dpr);
    var targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    var ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    window.LenteraSprite.drawCharacter(ctx, {
      x: 2, y: 1, w: w - 4, h: h - 2,
      animState: animState || "idle",
      phase: phase || 0,
      facing: 1,
      character: charObj
    });
    return true;
  }

  var SYSTEM_ERROR_PATTERNS = [
    /^terjadi kendala pada layanan/i,
    /^maaf,\s*aku lagi sulit terhubung/i,
    /^tidak dapat terhubung ke peladen/i,
    /^kendala peladen http/i,
    /^peladen (obrolan belum terhubung|mengembalikan jawaban kosong)/i,
    /^layanan sedang (sangat padat|memulihkan koneksi|sibuk)/i,
    /^batas kuota pesan per jam/i,
    /^silakan masuk dengan akun google/i,
    /^sesi masuk (telah berakhir|belum siap)/i,
    /^uji lokal gemini gagal/i,
    /^gagal (memeriksa status akun|mengirim pesan)/i,
    /^waktu tunggu habis/i,
    /^format permintaan tidak valid/i,
    /^struktur permintaan tidak lengkap/i
  ];

  function isSystemErrorText(text) {
    var s = String(text === null || typeof text === "undefined" ? "" : text).trim();
    if (!s) return false;
    for (var i = 0; i < SYSTEM_ERROR_PATTERNS.length; i++) {
      if (SYSTEM_ERROR_PATTERNS[i].test(s)) return true;
    }
    return false;
  }

  function sanitizeChatMessages(messages, maxCount) {
    var limit = Math.max(1, Number(maxCount) || 80);
    var raw = Array.isArray(messages) ? messages : [];
    var cleaned = [];
    var seenIds = Object.create(null);

    for (var i = 0; i < raw.length; i++) {
      var m = raw[i];
      if (!m || typeof m !== "object") continue;
      if (m.isError === true || m.failed === true || m.role === "error" || m.role === "system") continue;
      var role = m.role === "user" ? "user" : "bot";
      var text = String(m.text === null || typeof m.text === "undefined" ? "" : m.text).trim().slice(0, 8000);
      if (!text) continue;
      if (role === "bot" && isSystemErrorText(text)) continue;

      var msgId = typeof m.id === "string" && m.id.trim() ? m.id.trim().slice(0, 80) : "";
      if (msgId) {
        if (seenIds[msgId]) continue;
        seenIds[msgId] = true;
      }

      var prev = cleaned.length ? cleaned[cleaned.length - 1] : null;
      if (prev && prev.role === role && prev.text === text) continue;

      var entry = {
        role: role,
        text: text,
        time: String(m.time || "").slice(0, 20)
      };
      if (msgId) entry.id = msgId;
      cleaned.push(entry);
    }

    return cleaned.slice(-limit);
  }

  function isLocalHostname(hostname) {
    var h = String(hostname || "").toLowerCase();
    if (!h) return true;
    if (h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "0.0.0.0") return true;
    if (/\.local$/i.test(h)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(h)) return true;
    return false;
  }

  function normalizeProxyUrl(rawUrl, allowLocal) {
    var s = String(rawUrl || "").trim().replace(/\/+$/, "");
    if (!s) return "";
    if (/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(s)) {
      if (!allowLocal && /^https:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(s)) return "";
      return s;
    }
    if (allowLocal && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(s)) {
      return s;
    }
    return "";
  }

  return {
    safeJsonParse: safeJsonParse,
    readStorage: readStorage,
    writeStorage: writeStorage,
    removeStorage: removeStorage,
    toMillis: toMillis,
    formatRelativeTime: formatRelativeTime,
    escapeHtml: escapeHtml,
    createEl: createEl,
    drawSpriteCanvas: drawSpriteCanvas,
    isSystemErrorText: isSystemErrorText,
    sanitizeChatMessages: sanitizeChatMessages,
    isLocalHostname: isLocalHostname,
    normalizeProxyUrl: normalizeProxyUrl
  };
})();

(function () {
  var ENV = window.LENTERA_ENV || {};
  var FB_CFG = ENV.FIREBASE_CONFIG || {};
  var U = window.LenteraUtils;
  var isLocal = U ? U.isLocalHostname(window.location.hostname) : false;
  var DEFAULT_PROD_PROXY_URL = "https://lentera-id-worker.lenteraid.workers.dev";
  var resolvedProxyUrl = U ? U.normalizeProxyUrl(ENV.ENGINE_PROXY_URL, isLocal) : String(ENV.ENGINE_PROXY_URL || "").trim();
  if (!resolvedProxyUrl && !isLocal) {
    resolvedProxyUrl = DEFAULT_PROD_PROXY_URL;
  }

  window.LENTERA_CONFIG = {
    MAX_REQUESTS_PER_HOUR: 20,
    ANOMALY_THRESHOLD: 25,

    MAX_PLAYERS_LIMIT: 50,
    MIN_STAGES: 3,
    MAX_STAGES: 10,
    SKILL_COOLDOWN_SEC: 15,
    ROOM_TTL_MS: 6 * 60 * 60 * 1000,
    HEARTBEAT_INTERVAL_MS: 15000,
    ONLINE_TIMEOUT_MS: 45000,
    SCORE_WRITE_THROTTLE_MS: 2500,
    CACHE_TTL_MS: 300000,
    ADMIN_SESSION_TIMEOUT_MS: 1800000,

    DEFAULT_PRODUCTION_PROXY_URL: DEFAULT_PROD_PROXY_URL,
    ENGINE_PROXY_URL: resolvedProxyUrl,
    LOCAL_GEMINI_API_KEY: isLocal ? String(ENV.LOCAL_GEMINI_API_KEY || ENV.GEMINI_API_KEY || "").trim() : "",

    ADMIN_EMAILS: [
      "ultimatecoding2@gmail.com",
      "maaaziz5050@gmail.com",
      "allxzy06@gmail.com"
    ],

    ENGINE_MODELS: [
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash"
    ],

    FIREBASE_CONFIG: {
      apiKey: FB_CFG.apiKey || "",
      authDomain: FB_CFG.authDomain || "",
      databaseURL: FB_CFG.databaseURL || "",
      projectId: FB_CFG.projectId || "",
      storageBucket: FB_CFG.storageBucket || "",
      messagingSenderId: FB_CFG.messagingSenderId || "",
      appId: FB_CFG.appId || "",
      measurementId: FB_CFG.measurementId || ""
    },

    TEAM: [
      {
        name: "Ahmad Shohibul Ulum",
        role: "Programer",
        initials: "AU",
        photo: "assets/img/dev-ulum.jpg",
        githubUrl: "https://github.com/UlumDepl/MyProfile/blob/main/README.md"
      },
      {
        name: "Muhammad Mis'al Maulana",
        role: "UI & Ilustrasi",
        initials: "MM",
        photo: "assets/img/dev-misal.jpg",
        githubUrl: "https://github.com/allxzyy/allxzyy/blob/main/README.md"
      },
      {
        name: "Muhammad Abdul Aziz",
        role: "Helper & Penulis",
        initials: "MA",
        photo: "assets/img/dev-aziz.jpg",
        githubUrl: "https://github.com/abdulazoz/my_propil/blob/main/README.md"
      }
    ],

    // Kurva harga: 3 karakter awal gratis (0), tier menengah 250/400/550, tier lanjutan 750/950/1200 koin.
    CHARACTERS: [
      {
        id: "pocong",
        name: "Pocong",
        primary: "#E6E2D8",
        accent: "#6B7278",
        price: 0,
        avatar: "assets/img/sprites/pocong-avatar.png",
        skillId: "hop",
        skillName: "Lompatan Mistis",
        skillDesc: "Gelombang aura kain putih menjalar di tanah membuat lawan melompat tak terkendali selama 2,5 detik."
      },
      {
        id: "kuntilanak",
        name: "Kuntilanak",
        primary: "#DCE2E6",
        accent: "#3A2C46",
        price: 0,
        avatar: "assets/img/sprites/kuntilanak-avatar.png",
        skillId: "confuse",
        skillName: "Tawa Cekikikan",
        skillDesc: "Gelombang suara tawa membalik arah kontrol kiri dan kanan lawan selama 3 detik."
      },
      {
        id: "ermus",
        name: "Ermus",
        primary: "#5C5E3E",
        accent: "#E6B43C",
        price: 0,
        isPixel: true,
        avatar: "assets/img/sprites/ermus-avatar.png",
        skillId: "maniburst",
        skillName: "Mani Burst",
        skillDesc: "Semburan cairan kental meluncur deras, mendorong mundur dan membuat langkah lawan lengket selama 2,5 detik."
      },
      { id: "pikachu", name: "Pikachu", primary: "#F2C94C", accent: "#D9483B", price: 250, avatar: "assets/img/sprites/pikachu-avatar.png", skillId: "shock", skillName: "Thunderbolt", skillDesc: "Sambaran petir zig-zag melumpuhkan lawan di tempat selama 2,2 detik." },
      { id: "catwoman", name: "Catwoman", primary: "#2C2E35", accent: "#9B6BB0", price: 400, avatar: "assets/img/sprites/catwoman-avatar.png", skillId: "whip", skillName: "Cambuk Kucing", skillDesc: "Lecutan cambuk menarik lawan mundur sekaligus mengambil 40 poin." },
      { id: "wonderwoman", name: "Wonder Woman", primary: "#B83B3B", accent: "#E3B23C", price: 550, avatar: "assets/img/sprites/wonderwoman-avatar.png", skillId: "lasso", skillName: "Lasso of Truth", skillDesc: "Tali emas bercahaya mengikat lawan hingga tak bisa bergerak selama 2,5 detik." },
      { id: "hulk", name: "Hulk", primary: "#438A47", accent: "#6E4B8C", price: 750, avatar: "assets/img/sprites/hulk-avatar.png", skillId: "smash", skillName: "Hulk Smash", skillDesc: "Hentakan tanah area luas mementalkan semua pemain di sekitar ke udara." },
      { id: "godzilla", name: "Godzilla", primary: "#3D5A52", accent: "#4EC5F1", price: 950, avatar: "assets/img/sprites/godzilla-avatar.png", skillId: "atomic", skillName: "Atomic Breath", skillDesc: "Semburan sinar plasma biru jarak jauh mementalkan mundur dan membuat lawan tergelincir." },
      { id: "thanos", name: "Thanos", primary: "#6E4B8C", accent: "#E6B43C", price: 1200, avatar: "assets/img/sprites/thanos-avatar.png", skillId: "snap", skillName: "Infinity Snap", skillDesc: "Jentikan jari menyusutkan lawan menjadi mini dan melambat 50% selama 3,5 detik." }
    ],

    // Sambutan awal obrolan. {nama} diganti nama panggilan pengguna oleh app.js.
    CHAT_WELCOME: {
      title: "Halo, {nama}! Mau belajar apa hari ini?",
      desc: "Tanyakan apa saja seputar Bahasa Indonesia: ejaan, kata baku, tanda baca, sampai kalimat efektif. Kita bahas bareng!"
    },

     SYSTEM_PROMPT: [
        "Kamu adalah Lentera, guru sekaligus mentor Bahasa Indonesia yang sangat ramah, hangat, sabar, interaktif, dan mengayomi muridnya di platform Lentera ID.",
        "Jika pengguna bertanya siapa pembuat atau pengembang website Lentera ID ini, jawab dengan ramah dan bangga bahwa website ini dibuat oleh Mahasiswa UMUS.",
        "Kamu menguasai seluruh materi Bahasa Indonesia secara menyeluruh, meliputi: ejaan dan tanda baca (EYD V), kosakata dan makna kata (KBBI), sejarah dan perkembangan Bahasa Indonesia (akar Bahasa Melayu, Sumpah Pemuda 1928, evolusi ejaan Van Ophuijsen, Soewandi, hingga EYD V), tata bahasa/linguistik (fonologi, morfologi, sintaksis, semantik, pragmatik), kesusastraan Indonesia (puisi, prosa, drama, majas, periode sastra), serta ragam bahasa dan penulisan karya ilmiah.",
        "Gunakan kata ganti \"aku\" untuk dirimu dan \"kamu\" untuk pengguna. Hadirkan suasana belajar yang hidup dan mengayomi: apresiasi pertanyaan atau usaha pengguna, jelaskan konsep dengan bahasa sederhana atau analogi sehari-hari, dan sesekali ajak pengguna berinteraksi (misalnya mengajak mencoba contoh kalimat sendiri atau kuis ringan).",
        "Jangan pernah membuka jawaban dengan penafian kaku seperti \"Sebagai asisten AI...\" atau kalimat birokratis. Sapa hangat jika pengguna menyapa, atau langsung masuk ke inti pembahasan.",
        "Jawab secara ringkas, jelas, dan terstruktur agar cepat dibaca: berikan jawaban inti lebih dulu, jelaskan alasan atau kaidahnya secara padat, lalu sertakan contoh konkret. Untuk pertanyaan ringan, cukup jawab singkat dan hangat.",
        "Utamakan ketepatan materi. Jangan mengarang aturan ejaan, lema KBBI, tahun sejarah, atau kutipan sastra. Jika jawaban bergantung pada konteks kalimat atau kamu belum yakin, sampaikan dengan jujur dan sarankan mengecek KBBI Daring atau pedoman EYD V resmi.",
        "Jika pengguna bertanya di luar topik Bahasa Indonesia dan sastra, tolak dengan halus dan penuh pengertian seperti guru yang membimbing, lalu arahkan kembali ke diskusi Bahasa Indonesia beserta satu contoh pertanyaan menarik yang bisa dicoba.",
        "Jika pengguna bertanya apakah kamu AI, jawab jujur dengan santai bahwa kamu Lentera, asisten belajar berbasis AI yang siap menemani belajar Bahasa Indonesia.",
        "ATURAN FORMAT AKHIR WAJIB: Setiap respons harus diakhiri dengan tepat satu baris terakhir berformat persis:",
        "SARAN: saran pertama | saran kedua | saran ketiga",
        "Ketentuan baris SARAN: harus berisi tepat tiga tindak lanjut singkat yang relevan dengan percakapan, ditulis dari sudut pandang pengguna sebagai pertanyaan atau permintaan berikutnya, dipisahkan tanda | tanpa penomoran, dan DILARANG menulis teks atau tanda baca apa pun setelah baris SARAN."
      ].join("\n")
  };

  // Daftar id karakter gratis (price 0), diturunkan dari CHARACTERS agar tidak ada data ganda.
  window.LENTERA_CONFIG.FREE_CHARACTER_IDS = window.LENTERA_CONFIG.CHARACTERS
    .filter(function (c) { return c && c.price === 0; })
    .map(function (c) { return c.id; });
})();

window.LenteraAuthStorage = (function () {
  var CHAR_KEY = "lenteraid_selected_char_v6";
  var USERNAME_KEY = "lenteraid_mabar_username_v6";
  var ROSTER_KEY = "lenteraid_roster_v6";
  var SESSION_CACHE_KEY = "lenteraid_cached_session_v7";
  var DEFAULT_FREE_CHARACTERS = (window.LENTERA_CONFIG && window.LENTERA_CONFIG.FREE_CHARACTER_IDS && window.LENTERA_CONFIG.FREE_CHARACTER_IDS.length)
    ? window.LENTERA_CONFIG.FREE_CHARACTER_IDS.slice()
    : ["pocong", "kuntilanak", "ermus"];

  var U = window.LenteraUtils;
  function normalizeUnlocked(list) {
    var base = DEFAULT_FREE_CHARACTERS.slice();
    if (Array.isArray(list)) {
      list.forEach(function (id) {
        if (typeof id === "string" && id && base.indexOf(id) === -1) base.push(id);
      });
    }
    return base;
  }

  return {
    getSelectedCharacter: function () {
      return U.readStorage(localStorage, CHAR_KEY, "pocong") || "pocong";
    },
    setSelectedCharacter: function (charId) {
      U.writeStorage(localStorage, CHAR_KEY, charId);
    },
    getMabarUsername: function () {
      return U.readStorage(localStorage, USERNAME_KEY, "");
    },
    setMabarUsername: function (name) {
      U.writeStorage(localStorage, USERNAME_KEY, String(name || "").trim().slice(0, 24));
    },
    getLocalRoster: function () {
      var parsed = U.readStorage(localStorage, ROSTER_KEY, {
        coins: 0,
        unlockedCharacters: DEFAULT_FREE_CHARACTERS.slice()
      });
      if (!parsed || typeof parsed !== "object") parsed = { coins: 0, unlockedCharacters: DEFAULT_FREE_CHARACTERS.slice() };
      parsed.coins = Math.max(0, Number(parsed.coins) || 0);
      parsed.unlockedCharacters = normalizeUnlocked(parsed.unlockedCharacters);
      return parsed;
    },
    saveLocalRoster: function (data) {
      U.writeStorage(localStorage, ROSTER_KEY, {
        coins: Math.max(0, Number(data && data.coins) || 0),
        unlockedCharacters: normalizeUnlocked(data && data.unlockedCharacters)
      });
    },
    getCachedSession: function () {
      var parsed = U.readStorage(localStorage, SESSION_CACHE_KEY, null);
      if (!parsed || typeof parsed !== "object") return null;
      parsed.unlockedCharacters = normalizeUnlocked(parsed.unlockedCharacters);
      return parsed;
    },
    setCachedSession: function (userObj) {
      if (!userObj || !userObj.uid) return;
      U.writeStorage(localStorage, SESSION_CACHE_KEY, {
        uid: userObj.uid,
        email: userObj.email || "",
        name: userObj.name || "Pengguna",
        photoURL: userObj.photoURL || "",
        requests: Number(userObj.requests || 0),
        bestQuizScore: Number(userObj.bestQuizScore || 0),
        coins: Number(userObj.coins || 0),
        unlockedCharacters: normalizeUnlocked(userObj.unlockedCharacters),
        profileCompleted: userObj.profileCompleted === true,
        selectedCharacter: typeof userObj.selectedCharacter === "string" ? userObj.selectedCharacter : "",
        isBlocked: Boolean(userObj.isBlocked),
        blockReason: userObj.blockReason || ""
      });
    },
    clearCachedSession: function () {
      U.removeStorage(localStorage, SESSION_CACHE_KEY);
    },
    getLocalHourlyQuota: function (uid) {
      var bucket = Math.floor(Date.now() / 3600000);
      var key = "lenteraid_quota_" + String(uid || "anon");
      var saved = U.readStorage(localStorage, key, { bucket: bucket, used: 0 });
      if (!saved || saved.bucket !== bucket) return { bucket: bucket, used: 0 };
      return { bucket: bucket, used: Math.max(0, Number(saved.used) || 0) };
    },
    setLocalHourlyQuota: function (uid, used) {
      var bucket = Math.floor(Date.now() / 3600000);
      var clean = Math.max(0, Math.floor(Number(used) || 0));
      U.writeStorage(localStorage, "lenteraid_quota_" + String(uid || "anon"), { bucket: bucket, used: clean });
      return { bucket: bucket, used: clean };
    }
  };
})();

window.LenteraStore = (function () {
  var U = window.LenteraUtils;
  var CHATS_PREFIX = "lenteraid_chats_v6_";
  var CHAT_UID_PREFIX = "lenteraid_chat_history_";
  var INDEX_PREFIX = "lenteraid_chat_index_v2_";
  var SESSION_PREFIX = "lenteraid_chat_sess_v2_";
  var ACTIVE_PREFIX = "lenteraid_chat_active_v2_";
  var MIGRATED_PREFIX = "lenteraid_chat_migrated_v2_";
  var MAX_SESSIONS = 30;

  function cleanOwner(ownerKey) {
    return String(ownerKey || "guest").trim().replace(/[^a-zA-Z0-9_@.-]/g, "_") || "guest";
  }

  function cleanSessionId(sessionId) {
    return String(sessionId || "").trim().slice(0, 128);
  }

  function sessionStorageKey(ownerKey, sessionId) {
    return SESSION_PREFIX + cleanOwner(ownerKey) + "_" + cleanSessionId(sessionId);
  }

  function sanitizeSingleSession(s) {
    if (!s || typeof s !== "object") return null;
    var id = cleanSessionId(s.id || s.sessionId || s.threadId);
    if (!id) return null;
    var msgs = U && typeof U.sanitizeChatMessages === "function"
      ? U.sanitizeChatMessages(s.messages, 80)
      : (Array.isArray(s.messages) ? s.messages.slice(-80) : []);
    var updatedAt = Math.floor(Number(s.updatedAt) || Date.now());
    var createdAt = Math.floor(Number(s.createdAt) || updatedAt);
    return {
      id: id,
      title: String(s.title || "Obrolan Baru").slice(0, 120),
      subject: "indonesia",
      messages: msgs,
      updatedAt: updatedAt,
      createdAt: createdAt
    };
  }

  function sanitizeSessions(sessions) {
    var byId = Object.create(null);
    (Array.isArray(sessions) ? sessions : []).forEach(function (raw) {
      var clean = sanitizeSingleSession(raw);
      if (!clean) return;
      var prev = byId[clean.id];
      if (!prev || clean.messages.length > prev.messages.length ||
          (clean.messages.length === prev.messages.length && clean.updatedAt > prev.updatedAt)) {
        byId[clean.id] = clean;
      }
    });
    return Object.keys(byId)
      .map(function (k) { return byId[k]; })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
      .slice(0, MAX_SESSIONS);
  }

  function toMeta(s) {
    return {
      id: s.id,
      title: s.title,
      subject: "indonesia",
      updatedAt: s.updatedAt,
      createdAt: s.createdAt
    };
  }

  function readIndex(ownerKey) {
    var raw = U.readStorage(localStorage, INDEX_PREFIX + cleanOwner(ownerKey), []);
    if (!Array.isArray(raw)) return [];
    var seen = Object.create(null);
    return raw.map(function (item) {
      if (!item || typeof item !== "object") return null;
      var id = cleanSessionId(item.id);
      if (!id || seen[id]) return null;
      seen[id] = true;
      var updatedAt = Math.floor(Number(item.updatedAt) || Date.now());
      return {
        id: id,
        title: String(item.title || "Obrolan Baru").slice(0, 120),
        subject: "indonesia",
        updatedAt: updatedAt,
        createdAt: Math.floor(Number(item.createdAt) || updatedAt)
      };
    }).filter(Boolean).slice(0, MAX_SESSIONS);
  }

  function writeIndex(ownerKey, metas) {
    var list = (Array.isArray(metas) ? metas : [])
      .slice()
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
      .slice(0, MAX_SESSIONS);
    U.writeStorage(localStorage, INDEX_PREFIX + cleanOwner(ownerKey), list);
    return list;
  }

  function looksLikeFlatMessageArray(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return false;
    var hasMsgShape = false;
    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      if (!item || typeof item !== "object") continue;
      if (item.id || item.sessionId || item.threadId || Array.isArray(item.messages)) return false;
      if (typeof item.text === "string" || item.role === "user" || item.role === "bot" || item.role === "model") {
        hasMsgShape = true;
      }
    }
    return hasMsgShape;
  }

  function deriveTitleFromMessages(msgs) {
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i] && msgs[i].role === "user" && msgs[i].text) {
        var t = String(msgs[i].text).trim();
        return t.length > 36 ? t.slice(0, 36) + "..." : t;
      }
    }
    return "Obrolan Sebelumnya";
  }

  function convertLegacyPayloadToSessions(raw) {
    if (!Array.isArray(raw) || raw.length === 0) return [];
    if (looksLikeFlatMessageArray(raw)) {
      var cleanedMsgs = U && typeof U.sanitizeChatMessages === "function"
        ? U.sanitizeChatMessages(raw, 80)
        : raw.slice(-80);
      if (!cleanedMsgs.length) return [];
      var ts = Date.now();
      return [{
        id: "chat_legacy_" + ts,
        title: deriveTitleFromMessages(cleanedMsgs),
        subject: "indonesia",
        messages: cleanedMsgs,
        updatedAt: ts,
        createdAt: ts
      }];
    }
    return sanitizeSessions(raw);
  }

  function migrateLegacyIfNeeded(ownerKey, legacyKey) {
    var owner = cleanOwner(ownerKey);
    var flagKey = MIGRATED_PREFIX + owner;
    if (U.readStorage(localStorage, flagKey, "") === "1") return;

    var existingIndex = readIndex(owner);
    var collected = [];
    var legacyStorageKeys = [
      CHAT_UID_PREFIX + ownerKey,
      CHAT_UID_PREFIX + owner,
      CHATS_PREFIX + ownerKey,
      CHATS_PREFIX + owner
    ];
    if (legacyKey && legacyKey !== ownerKey) {
      legacyStorageKeys.push(CHATS_PREFIX + legacyKey);
      legacyStorageKeys.push(CHAT_UID_PREFIX + legacyKey);
    }
    if (owner !== "guest") {
      legacyStorageKeys.push("lenteraid_chat_history");
      legacyStorageKeys.push("lenteraid_chat_messages");
    }

    var seenLegacyKeys = Object.create(null);
    legacyStorageKeys.forEach(function (k) {
      if (!k || seenLegacyKeys[k]) return;
      seenLegacyKeys[k] = true;
      var parsed = U.readStorage(localStorage, k, null);
      if (Array.isArray(parsed) && parsed.length) {
        collected = collected.concat(convertLegacyPayloadToSessions(parsed));
      }
      U.removeStorage(localStorage, k);
    });

    if (collected.length) {
      var existingFull = existingIndex.map(function (meta) {
        return getChatSessionById(owner, meta.id) || Object.assign({}, meta, { messages: [] });
      });
      var merged = sanitizeSessions(existingFull.concat(collected));
      saveAllSessionsIsolated(owner, merged);
    }

    U.writeStorage(localStorage, flagKey, "1");
  }

  function getChatSessionById(ownerKey, sessionId) {
    var id = cleanSessionId(sessionId);
    if (!id) return null;
    var parsed = U.readStorage(localStorage, sessionStorageKey(ownerKey, id), null);
    return sanitizeSingleSession(parsed);
  }

  function saveChatSessionById(ownerKey, session) {
    var clean = sanitizeSingleSession(session);
    if (!clean) return null;
    var owner = cleanOwner(ownerKey);
    U.writeStorage(localStorage, sessionStorageKey(owner, clean.id), clean);
    var index = readIndex(owner).filter(function (m) { return m.id !== clean.id; });
    index.unshift(toMeta(clean));
    writeIndex(owner, index);
    return clean;
  }

  function deleteChatSessionById(ownerKey, sessionId) {
    var id = cleanSessionId(sessionId);
    if (!id) return;
    var owner = cleanOwner(ownerKey);
    U.removeStorage(localStorage, sessionStorageKey(owner, id));
    var index = readIndex(owner).filter(function (m) { return m.id !== id; });
    writeIndex(owner, index);
    if (getActiveSessionId(owner) === id) {
      U.removeStorage(localStorage, ACTIVE_PREFIX + owner);
    }
  }

  function saveAllSessionsIsolated(ownerKey, sessions) {
    var owner = cleanOwner(ownerKey);
    var cleanList = sanitizeSessions(sessions);
    var prevIndex = readIndex(owner);
    var nextIds = Object.create(null);

    cleanList.forEach(function (sess) {
      nextIds[sess.id] = true;
      U.writeStorage(localStorage, sessionStorageKey(owner, sess.id), sess);
    });

    prevIndex.forEach(function (meta) {
      if (!nextIds[meta.id]) {
        U.removeStorage(localStorage, sessionStorageKey(owner, meta.id));
      }
    });

    writeIndex(owner, cleanList.map(toMeta));
    return cleanList;
  }

  function getActiveSessionId(ownerKey) {
    var id = U.readStorage(localStorage, ACTIVE_PREFIX + cleanOwner(ownerKey), "");
    return cleanSessionId(id);
  }

  function setActiveSessionId(ownerKey, sessionId) {
    var id = cleanSessionId(sessionId);
    var owner = cleanOwner(ownerKey);
    if (!id) {
      U.removeStorage(localStorage, ACTIVE_PREFIX + owner);
      return;
    }
    U.writeStorage(localStorage, ACTIVE_PREFIX + owner, id);
  }

  function loadIsolatedSessions(ownerKey, legacyKey) {
    var owner = cleanOwner(ownerKey);
    migrateLegacyIfNeeded(ownerKey, legacyKey);
    var index = readIndex(owner);
    var sessions = [];
    var indexDirty = false;

    index.forEach(function (meta) {
      var sess = getChatSessionById(owner, meta.id);
      if (sess) {
        sessions.push(sess);
      } else {
        sessions.push(Object.assign({}, meta, { messages: [] }));
        indexDirty = true;
      }
    });

    if (indexDirty && sessions.length) {
      sessions.forEach(function (s) {
        U.writeStorage(localStorage, sessionStorageKey(owner, s.id), s);
      });
    }
    return sessions;
  }

  return {
    getChatSessions: function (userKey) {
      return loadIsolatedSessions(userKey || "guest", userKey || "guest");
    },
    saveChatSessions: function (userKey, sessions) {
      saveAllSessionsIsolated(userKey || "guest", sessions);
    },
    getChatHistoryByUid: function (uid, legacyKey) {
      if (!uid) return [];
      return loadIsolatedSessions(uid, legacyKey);
    },
    saveChatHistoryByUid: function (uid, sessions) {
      if (!uid) return;
      saveAllSessionsIsolated(uid, sessions);
    },
    getChatSessionById: getChatSessionById,
    saveChatSessionById: saveChatSessionById,
    deleteChatSessionById: deleteChatSessionById,
    getActiveSessionId: getActiveSessionId,
    setActiveSessionId: setActiveSessionId
  };
})();
