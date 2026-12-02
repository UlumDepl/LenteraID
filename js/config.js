/**
 * Konfigurasi Global Lentera ID
 * Kredensial lingkungan dimuat dari js/env.js (diabaikan .gitignore & diisi GitHub Secrets saat deploy).
 */
(function () {
  var ENV = window.LENTERA_ENV || {};
  var FB_CFG = ENV.FIREBASE_CONFIG || {};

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

    ENGINE_PROXY_URL: String(ENV.ENGINE_PROXY_URL || "").trim(),
    LOCAL_GEMINI_API_KEY: String(ENV.LOCAL_GEMINI_API_KEY || ENV.GEMINI_API_KEY || "").trim(),

    ADMIN_EMAILS: [
      "ultimatecoding2@gmail.com",
      "maaaziz5050@gmail.com",
      "allxzy06@gmail.com"
    ],

    ENGINE_MODELS: [
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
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

  function safeParse(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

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
      try { return localStorage.getItem(CHAR_KEY) || "pocong"; } catch (e) { return "pocong"; }
    },
    setSelectedCharacter: function (charId) {
      try { localStorage.setItem(CHAR_KEY, charId); } catch (e) {}
    },
    getMabarUsername: function () {
      try { return localStorage.getItem(USERNAME_KEY) || ""; } catch (e) { return ""; }
    },
    setMabarUsername: function (name) {
      try { localStorage.setItem(USERNAME_KEY, String(name || "").trim().slice(0, 24)); } catch (e) {}
    },
    getLocalRoster: function () {
      var parsed = safeParse(localStorage.getItem(ROSTER_KEY), {
        coins: 0,
        unlockedCharacters: DEFAULT_FREE_CHARACTERS.slice()
      });
      parsed.coins = Math.max(0, Number(parsed.coins) || 0);
      parsed.unlockedCharacters = normalizeUnlocked(parsed.unlockedCharacters);
      return parsed;
    },
    saveLocalRoster: function (data) {
      var safeData = {
        coins: Math.max(0, Number(data && data.coins) || 0),
        unlockedCharacters: normalizeUnlocked(data && data.unlockedCharacters)
      };
      try { localStorage.setItem(ROSTER_KEY, JSON.stringify(safeData)); } catch (e) {}
    },
    getCachedSession: function () {
      var parsed = safeParse(localStorage.getItem(SESSION_CACHE_KEY), null);
      if (!parsed) return null;
      parsed.unlockedCharacters = normalizeUnlocked(parsed.unlockedCharacters);
      return parsed;
    },
    setCachedSession: function (userObj) {
      if (!userObj || !userObj.uid) return;
      try {
        localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({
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
        }));
      } catch (e) {}
    },
    clearCachedSession: function () {
      try { localStorage.removeItem(SESSION_CACHE_KEY); } catch (e) {}
    },
    getLocalHourlyQuota: function (uid) {
      var bucket = Math.floor(Date.now() / 3600000);
      var key = "lenteraid_quota_" + String(uid || "anon");
      var saved = safeParse(localStorage.getItem(key), { bucket: bucket, used: 0 });
      if (saved.bucket !== bucket) return { bucket: bucket, used: 0 };
      return { bucket: bucket, used: Math.max(0, Number(saved.used) || 0) };
    },
    setLocalHourlyQuota: function (uid, used) {
      var bucket = Math.floor(Date.now() / 3600000);
      var key = "lenteraid_quota_" + String(uid || "anon");
      try {
        localStorage.setItem(key, JSON.stringify({ bucket: bucket, used: Math.max(0, Math.floor(Number(used) || 0)) }));
      } catch (e) {}
      return { bucket: bucket, used: Math.max(0, Math.floor(Number(used) || 0)) };
    }
  };
})();

window.LenteraStore = (function () {
  var CHATS_PREFIX = "lenteraid_chats_v6_";
  function safeParse(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }
  return {
    getChatSessions: function (userKey) {
      try { return safeParse(localStorage.getItem(CHATS_PREFIX + userKey), []); } catch (e) { return []; }
    },
    saveChatSessions: function (userKey, sessions) {
      try { localStorage.setItem(CHATS_PREFIX + userKey, JSON.stringify(sessions.slice(0, 30))); } catch (e) {}
    }
  };
})();
