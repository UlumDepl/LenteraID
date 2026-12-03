/**
 * Bridge Firebase Lentera ID (Auth Google persisten, Firestore, & Realtime Database)
 * - Persistence LOCAL aktif otomatis sejak awal agar sesi tidak keluar sendiri.
 * - Tidak memaksa prompt select_account saat login standar sehingga Google tidak berulang kali meminta verifikasi kode Gmail.
 * - Mendukung fallback signInWithRedirect jika popup diblokir browser ponsel.
 * - Onboarding profil: status profileCompleted, nama panggilan (displayName), dan karakter awal (selectedCharacter).
 */
window.FirebaseBridge = (function () {
  var initialized = false;
  var auth = null;
  var db = null;
  var rtdb = null;
  var initError = null;
  var lastScorePushMap = {};
  var lastRoomProgressPushMap = {};
  var lastSweepAt = 0;
  var cachedIdToken = "";

  var PLAYER_STALE_MS = 45000;
  var WAITING_STALE_MS = 1800000;
  var ROOM_STALL_MS = 3600000;
  var EMPTY_ROOM_GRACE_MS = 60000;

  function toMillis(val) {
    return (window.LenteraUtils && window.LenteraUtils.toMillis) ? window.LenteraUtils.toMillis(val) : (Number(val) || 0);
  }

  function isRoomStale(room, nowMs) {
    if (!room || typeof room !== "object") return false;
    var now = nowMs || Date.now();
    var status = String(room.status || "waiting");
    if (status === "finished" || status === "closed") return true;
    var exp = toMillis(room.expiresAt);
    if (exp > 0 && exp < now) return true;
    var created = toMillis(room.createdAt);
    var updated = toMillis(room.updatedAt);
    var started = toMillis(room.startedAt);
    var prog = toMillis(room.lastProgressAt);
    var latestActivity = Math.max(prog, started, updated, created);
    if (latestActivity === 0) return true;
    if (Number(room.playerCount || 0) <= 0 && (now - latestActivity) >= EMPTY_ROOM_GRACE_MS) return true;
    if (status === "waiting" && (now - latestActivity) >= WAITING_STALE_MS) return true;
    var progressBase = prog || started || updated || created;
    if ((now - progressBase) >= ROOM_STALL_MS) return true;
    return false;
  }

  function init() {
    if (initialized) return true;
    try {
      if (typeof firebase === "undefined") {
        initError = "SDK Firebase belum termuat.";
        return false;
      }
      var fbCfg = window.LENTERA_CONFIG && window.LENTERA_CONFIG.FIREBASE_CONFIG;
      if (!fbCfg || !fbCfg.apiKey || !fbCfg.projectId) {
        initError = "Konfigurasi Firebase belum dimuat. Pastikan js/env.js atau GitHub Secrets sudah terisi.";
        return false;
      }
      if (!firebase.apps.length) {
        firebase.initializeApp(fbCfg);
      }
      auth = firebase.auth();
      db = firebase.firestore();
      auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function () {});
      auth.getRedirectResult().catch(function () {});

      if (typeof firebase.database === "function") {
        try { rtdb = firebase.database(); } catch (e) { rtdb = null; }
      }
      initialized = true;
      return true;
    } catch (err) {
      initError = err.message || String(err);
      return false;
    }
  }

  function isReady() { return init(); }
  function isRtdbReady() { return init() && Boolean(rtdb); }
  function getInitError() { return initError; }

  function getMaxPlayersLimit() {
    return (window.LENTERA_CONFIG && window.LENTERA_CONFIG.MAX_PLAYERS_LIMIT) || 50;
  }

  function buildRoomExpiresAt() {
    var ttlMs = (window.LENTERA_CONFIG && window.LENTERA_CONFIG.ROOM_TTL_MS) || (6 * 60 * 60 * 1000);
    return firebase.firestore.Timestamp.fromDate(new Date(Date.now() + ttlMs));
  }

  function getFreeCharacterIds() {
    var cfg = window.LENTERA_CONFIG;
    if (cfg && Array.isArray(cfg.FREE_CHARACTER_IDS) && cfg.FREE_CHARACTER_IDS.length) {
      return cfg.FREE_CHARACTER_IDS.slice();
    }
    return ["pocong", "kuntilanak", "ermus"];
  }

  function getAllCharacterIds() {
    var cfg = window.LENTERA_CONFIG;
    var all = (cfg && Array.isArray(cfg.CHARACTERS)) ? cfg.CHARACTERS.map(function (c) { return c.id; }) : [];
    return all.length ? all : getFreeCharacterIds();
  }

  function normalizeDisplayName(value) {
    return String(value === null || typeof value === "undefined" ? "" : value).replace(/\s+/g, " ").trim();
  }

  function mergeDefaultFreeCharacters(list) {
    var result = getFreeCharacterIds();
    if (Array.isArray(list)) {
      list.forEach(function (id) {
        if (typeof id === "string" && id && result.indexOf(id) === -1) result.push(id);
      });
    }
    return result;
  }

  async function loginWithGoogle(remember, forceAccountPicker) {
    if (!init()) throw new Error(initError || "Layanan masuk belum siap.");
    var persistence = remember === false
      ? firebase.auth.Auth.Persistence.SESSION
      : firebase.auth.Auth.Persistence.LOCAL;
    await auth.setPersistence(persistence);

    var provider = new firebase.auth.GoogleAuthProvider();
    if (forceAccountPicker) {
      provider.setCustomParameters({ prompt: "select_account" });
    }

    try {
      var result = await auth.signInWithPopup(provider);
      var user = result.user;
      await ensureUserDoc(user);
      return user;
    } catch (err) {
      if (err && (err.code === "auth/popup-blocked" || err.code === "auth/operation-not-supported-in-this-environment")) {
        await auth.signInWithRedirect(provider);
        return null;
      }
      throw err;
    }
  }

  async function logout() {
    if (!init()) return;
    await auth.signOut();
  }

  function onAuthChanged(callback) {
    if (!init()) return function () {};
    return auth.onAuthStateChanged(function (fbUser) {
      if (fbUser && typeof fbUser.getIdToken === "function") {
        fbUser.getIdToken().then(function (tok) { cachedIdToken = tok || ""; }).catch(function () {});
      } else {
        cachedIdToken = "";
      }
      callback(fbUser);
    });
  }

  async function getIdToken(forceRefresh) {
    if (!init() || !auth.currentUser || typeof auth.currentUser.getIdToken !== "function") return "";
    try {
      var tok = await auth.currentUser.getIdToken(Boolean(forceRefresh));
      cachedIdToken = tok || "";
      return cachedIdToken;
    }
    catch (e) { return ""; }
  }

  async function checkIsAdmin(email) {
    if (!email) return false;
    var normalized = String(email).trim().toLowerCase();
    var list = (window.LENTERA_CONFIG && Array.isArray(window.LENTERA_CONFIG.ADMIN_EMAILS))
      ? window.LENTERA_CONFIG.ADMIN_EMAILS
      : [];
    if (list.some(function (e) { return String(e || "").trim().toLowerCase() === normalized; })) {
      return true;
    }
    if (!init()) return false;
    try {
      var snap = await db.collection("admins").doc(normalized).get();
      return Boolean(snap.exists);
    } catch (err) {
      return false;
    }
  }

  async function ensureUserDoc(fbUser) {
    var now = Date.now();
    var fallback = {
      uid: fbUser.uid,
      email: fbUser.email || "",
      name: fbUser.displayName || "Pengguna",
      photoURL: fbUser.photoURL || "",
      requests: 0,
      bestQuizScore: 0,
      coins: 0,
      unlockedCharacters: getFreeCharacterIds(),
      displayName: fbUser.displayName || "Pengguna",
      selectedCharacter: "pocong",
      profileCompleted: false,
      isBlocked: false,
      blockReason: "",
      isOnline: true,
      lastActiveAt: now,
      currentActivity: "Aktif di Lentera"
    };
    try {
      var ref = db.collection("users").doc(fbUser.uid);
      var snap = await ref.get();
      if (!snap.exists) {
        await ref.set(Object.assign({}, fallback, {
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }));
        return fallback;
      }
      var existing = snap.data() || {};
      var mergedCharacters = mergeDefaultFreeCharacters(existing.unlockedCharacters);
      if (!existing.isBlocked) {
        await ref.update({
          name: existing.displayName || existing.name || fbUser.displayName || "Pengguna",
          photoURL: fbUser.photoURL || existing.photoURL || "",
          isOnline: true,
          lastActiveAt: now,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
      return Object.assign({}, fallback, existing, {
        uid: fbUser.uid,
        name: existing.displayName || existing.name || fbUser.displayName || "Pengguna",
        profileCompleted: existing.profileCompleted === true,
        selectedCharacter: typeof existing.selectedCharacter === "string" && existing.selectedCharacter ? existing.selectedCharacter : "pocong",
        unlockedCharacters: mergedCharacters,
        isOnline: true,
        lastActiveAt: now
      });
    } catch (err) {
      fallback._firestoreWarning = err.code || err.message;
      return fallback;
    }
  }

  // === Onboarding Profil (login pertama kali) ===
  // Pengguna dianggap baru bila dokumennya belum bertanda profileCompleted === true.
  // Jika Firestore gagal dibaca (mode cadangan), onboarding ditunda agar tidak gagal menyimpan.
  function needsProfileOnboarding(userData) {
    if (!userData || !userData.uid) return false;
    if (userData._firestoreWarning) return false;
    return userData.profileCompleted !== true;
  }

  function describeProfileSaveError(err) {
    var code = err && err.code ? String(err.code) : "";
    if (code === "permission-denied") return "Profil belum bisa disimpan karena akunmu sedang dibatasi. Hubungi admin bila ini keliru.";
    if (code === "unavailable" || code === "deadline-exceeded") return "Koneksi sedang kurang stabil. Coba simpan lagi sebentar lagi ya.";
    return (err && err.message) ? err.message : "Profil belum bisa disimpan. Coba lagi sebentar ya.";
  }

  async function completeOnboardingProfile(uid, profile) {
    if (!init() || !uid) throw new Error("Layanan penyimpanan belum siap. Coba lagi sebentar ya.");
    if (!auth.currentUser || auth.currentUser.uid !== uid) throw new Error("Sesi masukmu belum siap. Muat ulang halaman, lalu coba lagi.");

    var name = normalizeDisplayName(profile && profile.displayName);
    if (name.length < 2 || name.length > 24) throw new Error("Nama panggilan harus 2 sampai 24 karakter.");

    var charId = String(profile && profile.selectedCharacter || "");
    if (getFreeCharacterIds().indexOf(charId) === -1) throw new Error("Pilih salah satu karakter awal yang tersedia.");

    var saved = {
      displayName: name,
      name: name,
      selectedCharacter: charId,
      profileCompleted: true
    };
    try {
      await db.collection("users").doc(uid).update(Object.assign({}, saved, {
        unlockedCharacters: getFreeCharacterIds(),
        lastActiveAt: Date.now(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }));
    } catch (err) {
      var wrapped = new Error(describeProfileSaveError(err));
      wrapped.code = err && err.code;
      throw wrapped;
    }
    return saved;
  }

  async function setUserPresence(uid, isOnline, activity) {
    if (!init() || !uid) return;
    try {
      var payload = {
        isOnline: Boolean(isOnline),
        lastActiveAt: Date.now(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      if (activity) payload.currentActivity = activity;
      await db.collection("users").doc(uid).update(payload);
    } catch (e) {}
  }

  function subscribeUserDoc(uid, callback) {
    if (!init() || !uid) return function () {};
    try {
      return db.collection("users").doc(uid).onSnapshot(
        function (snap) {
          if (snap.exists) {
            var data = snap.data() || {};
            data.unlockedCharacters = mergeDefaultFreeCharacters(data.unlockedCharacters);
            callback(Object.assign({ uid: uid }, data));
          }
        },
        function () {}
      );
    } catch (e) { return function () {}; }
  }

  async function updateUserProgress(uid, patch) {
    if (!init() || !uid || !patch) return;
    var clean = {
      lastActiveAt: Date.now(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (typeof patch.bestQuizScore === "number") {
      clean.bestQuizScore = Math.max(0, Math.min(100000, Math.floor(patch.bestQuizScore)));
    }
    if (typeof patch.coins === "number") {
      clean.coins = Math.max(0, Math.min(50000, Math.floor(patch.coins)));
    }
    if (Array.isArray(patch.unlockedCharacters)) {
      clean.unlockedCharacters = mergeDefaultFreeCharacters(patch.unlockedCharacters).slice(0, 20);
    }
    if (typeof patch.name === "string" && patch.name.trim()) {
      clean.name = normalizeDisplayName(patch.name).slice(0, 24);
      clean.displayName = clean.name;
    }
    if (typeof patch.selectedCharacter === "string" && getAllCharacterIds().indexOf(patch.selectedCharacter) !== -1) {
      clean.selectedCharacter = patch.selectedCharacter;
    }
    if (typeof patch.requests === "number") {
      clean.requests = Math.max(0, Math.min(40, Math.floor(patch.requests)));
    }
    if (typeof patch.quotaHourBucket === "number") {
      clean.quotaHourBucket = Math.floor(patch.quotaHourBucket);
    }
    try {
      await db.collection("users").doc(uid).update(clean);
    } catch (e) {}
  }

  // === Ruang Mabar Firestore ===
  async function createRoom(roomCode, roomData, hostPlayer) {
    if (!init()) throw new Error("Layanan awan tidak tersedia.");
    if (!auth.currentUser || !hostPlayer || auth.currentUser.uid !== hostPlayer.uid) {
      throw new Error("Host hanya dapat membuat ruang untuk akun yang sedang masuk.");
    }
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var limitMax = getMaxPlayersLimit();
    var maxPlayers = Math.max(2, Math.min(limitMax, Math.floor(Number(roomData.maxPlayers) || 2)));
    var stageCount = Math.max(3, Math.min(10, Math.floor(Number(roomData.stageCount) || 3)));
    var now = Date.now();
    var roomCreate = {
      code: roomCode,
      hostUid: hostPlayer.uid,
      hostName: String(hostPlayer.name || "Host").trim().slice(0, 24),
      maxPlayers: maxPlayers,
      stageCount: stageCount,
      playerCount: roomData.hostMode === "moderator" ? 0 : 1,
      status: "waiting",
      paused: false,
      createdAt: now,
      updatedAt: now,
      lastProgressAt: now,
      expiresAt: buildRoomExpiresAt(),
      gameType: "lentera-quiz",
      difficulty: ["mudah", "sedang", "sulit"].indexOf(roomData.difficulty) !== -1 ? roomData.difficulty : "sedang",
      subject: "indonesia",
      questionsPerStage: Math.max(1, Math.min(10, Math.floor(Number(roomData.questionsPerStage) || 10))),
      hostMode: roomData.hostMode === "moderator" ? "moderator" : "play",
      missionData: null,
      seed: "",
      teamMode: roomData.teamMode === "duo" ? "duo" : (roomData.teamMode === "squad" ? "squad" : ""),
      teamCount: Math.max(0, Math.min(6, Math.floor(Number(roomData.teamCount) || 0))),
      teamSize: Math.max(0, Math.min(4, Math.floor(Number(roomData.teamSize) || 0)))
    };
    await db.runTransaction(async function (tx) {
      var existing = await tx.get(roomRef);
      if (existing.exists) {
        var dupErr = new Error("ROOM_EXISTS");
        dupErr.code = "room-exists";
        throw dupErr;
      }
      tx.set(roomRef, roomCreate);
      if (roomCreate.hostMode !== "moderator") {
        var playerRef = roomRef.collection("players").doc(hostPlayer.uid);
        tx.set(playerRef, {
          uid: hostPlayer.uid,
          name: String(hostPlayer.name || "Pemain").trim().slice(0, 20),
          characterId: String(hostPlayer.characterId || "pocong"),
          teamId: "",
          teamName: "",
          score: 0,
          stage: 1,
          missionsDone: 0,
          finished: false,
          cheatCount: 0,
          awaySeconds: 0,
          lastSeenAt: now,
          updatedAt: now,
          kicked: false,
          penaltyPoints: 0
        });
      }
    });
    return roomCode;
  }

  async function joinRoom(roomCode, playerObj) {
    if (!init()) throw new Error("Layanan awan tidak tersedia.");
    if (!auth.currentUser || !playerObj || auth.currentUser.uid !== playerObj.uid) {
      throw new Error("Pemain hanya dapat bergabung menggunakan dokumennya sendiri.");
    }
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var playerRef = roomRef.collection("players").doc(playerObj.uid);
    var initialPlayersSnap = await roomRef.collection("players").get();
    return await db.runTransaction(async function (tx) {
      var roomSnap = await tx.get(roomRef);
      if (!roomSnap.exists) throw new Error("Kode ruang tidak ditemukan.");
      var room = roomSnap.data();
      if (room.subject !== "indonesia") throw new Error("Ruang ini tidak menggunakan materi Bahasa Indonesia yang didukung.");
      if (room.status !== "waiting") throw new Error("Permainan sudah dipersiapkan atau dimulai.");
      var playerSnap = await tx.get(playerRef);
      if (playerSnap.exists && playerSnap.data().kicked) throw new Error("Anda telah dikeluarkan dari ruang ini.");
      var now = Date.now();
      var activeCount = initialPlayersSnap.docs.filter(function (doc) {
        var d = doc.data ? doc.data() : {};
        return doc.id !== playerObj.uid && !d.kicked;
      }).length + (playerSnap.exists ? 1 : 0);
      if (!playerSnap.exists && activeCount >= Number(room.maxPlayers || 2)) {
        throw new Error("Ruang sudah penuh: " + activeCount + " / " + room.maxPlayers + " pemain.");
      }
      if (playerSnap.exists) {
        tx.update(playerRef, {
          name: String(playerObj.name || "Pemain").trim().slice(0, 20),
          characterId: String(playerObj.characterId || "pocong"),
          lastSeenAt: now,
          updatedAt: now
        });
      } else {
        tx.set(playerRef, {
          uid: playerObj.uid,
          name: String(playerObj.name || "Pemain").trim().slice(0, 20),
          characterId: String(playerObj.characterId || "pocong"),
          teamId: "",
          teamName: "",
          score: 0,
          stage: 1,
          missionsDone: 0,
          finished: false,
          cheatCount: 0,
          awaySeconds: 0,
          lastSeenAt: now,
          updatedAt: now,
          kicked: false,
          penaltyPoints: 0
        });
      }
      var nextPlayerCount = activeCount + (playerSnap.exists ? 0 : 1);
      tx.update(roomRef, {
        playerCount: Math.min(Number(room.maxPlayers || 2), nextPlayerCount),
        updatedAt: now,
        lastProgressAt: now,
        expiresAt: buildRoomExpiresAt()
      });
      return Object.assign({}, room, { playerCount: nextPlayerCount });
    });
  }

  async function updateRoomMaxPlayers(roomCode, nextMax) {
    if (!init() || !roomCode) throw new Error("Ruang tidak tersedia.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var target = Math.floor(Number(nextMax));
    var playersSnapshot = await roomRef.collection("players").get();
    await db.runTransaction(async function (tx) {
      var snap = await tx.get(roomRef);
      if (!snap.exists) throw new Error("Ruang tidak ditemukan.");
      var room = snap.data();
      if (!auth.currentUser || room.hostUid !== auth.currentUser.uid) throw new Error("Hanya host yang dapat mengubah batas pemain.");
      if (room.status !== "waiting") throw new Error("Batas pemain hanya bisa diubah sebelum permainan dimulai.");
      var currentCount = playersSnapshot.size;
      if (!Number.isInteger(target) || target < Math.max(2, currentCount) || target > getMaxPlayersLimit()) {
        throw new Error("Batas pemain harus antara " + Math.max(2, currentCount) + " sampai " + getMaxPlayersLimit() + ".");
      }
      tx.update(roomRef, { maxPlayers: target });
    });
  }

  async function updateRoomState(roomCode, patch) {
    if (!init() || !roomCode || !patch || typeof patch !== "object") throw new Error("Pembaruan ruang tidak valid.");
    var allowed = ["status", "paused", "gameType", "difficulty", "subject", "stageCount", "questionsPerStage", "hostMode", "missionData", "seed", "maxPlayers", "playerCount", "startedAt", "finishedAt", "updatedAt", "expiresAt", "lastProgressAt", "closedReason", "teamMode", "teamCount", "teamSize", "topicRequest"];
    var keys = Object.keys(patch);
    if (keys.some(function (key) { return allowed.indexOf(key) === -1; })) throw new Error("Pembaruan memuat field room yang tidak diizinkan.");
    if (patch.status && ["waiting", "preparing", "playing", "finished", "closed"].indexOf(patch.status) === -1) throw new Error("Status room tidak valid.");
    if (Object.prototype.hasOwnProperty.call(patch, "subject") && patch.subject !== "indonesia") throw new Error("Subject room dikunci ke Bahasa Indonesia.");
    if (Object.prototype.hasOwnProperty.call(patch, "gameType") && patch.gameType !== "lentera-quiz") throw new Error("Jenis permainan room tidak valid.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var snap = await roomRef.get();
    if (!snap.exists) throw new Error("Ruang tidak ditemukan.");
    var currentRoom = snap.data();
    if (!auth.currentUser || currentRoom.hostUid !== auth.currentUser.uid) throw new Error("Hanya host yang dapat memperbarui konfigurasi room.");
    if (patch.status === "preparing" && currentRoom.status !== "waiting" && currentRoom.status !== "preparing") throw new Error("Transisi ke preparing hanya boleh dari waiting.");
    if (patch.status === "playing") {
      if (currentRoom.status !== "preparing") throw new Error("Permainan hanya dapat dimulai dari status preparing.");
      var prepared = Array.isArray(currentRoom.missionData) ? currentRoom.missionData : [];
      var expected = Number(currentRoom.stageCount || 0) * Number(currentRoom.questionsPerStage || 0);
      if (!expected || prepared.length !== expected || prepared.some(function (item) { return !window.LenteraContent || !window.LenteraContent.validateItem(item); })) {
        throw new Error("missionData belum lengkap dan valid; status playing ditolak.");
      }
    }
    if ((patch.status === "finished" || patch.status === "closed") && currentRoom.status === "waiting" && !patch.closedReason) {
      throw new Error("Status finished hanya boleh ditetapkan setelah permainan berlangsung.");
    }
    if (Object.prototype.hasOwnProperty.call(patch, "missionData")) {
      if (currentRoom.status !== "preparing" || !Array.isArray(patch.missionData)) throw new Error("missionData hanya dapat disimpan sebagai array saat preparing.");
      var expectedCount = Number(currentRoom.stageCount || 0) * Number(currentRoom.questionsPerStage || 0);
      if (patch.missionData.length !== expectedCount || patch.missionData.some(function (item) { return !window.LenteraContent || !window.LenteraContent.validateItem(item); })) throw new Error("missionData harus berisi tepat " + expectedCount + " soal dengan struktur valid.");
    }
    var now = Date.now();
    var finalPatch = Object.assign({ updatedAt: now }, patch);
    if (Object.prototype.hasOwnProperty.call(patch, "paused")) {
      finalPatch.paused = Boolean(patch.paused);
      finalPatch.lastProgressAt = now;
    }
    if (patch.status === "preparing" || patch.status === "playing") {
      finalPatch.lastProgressAt = now;
      finalPatch.expiresAt = buildRoomExpiresAt();
    }
    await roomRef.update(finalPatch);
  }

  async function updatePlayerDoc(roomCode, uid, patch, forceImmediate) {
    if (!init() || !roomCode || !uid || !patch) throw new Error("Pembaruan pemain tidak valid.");
    if (!auth.currentUser || auth.currentUser.uid !== uid) throw new Error("Pemain hanya boleh memperbarui dokumennya sendiri.");
    var allowed = ["name", "characterId", "teamId", "teamName", "score", "stage", "missionsDone", "finished", "cheatCount", "awaySeconds", "updatedAt", "finishedAt", "lastSeenAt"];
    var keys = Object.keys(patch);
    if (keys.some(function (key) { return allowed.indexOf(key) === -1; })) throw new Error("Pembaruan memuat field pemain yang tidak diizinkan.");
    var ref = db.collection("mabar_rooms").doc(roomCode).collection("players").doc(uid);
    if ((Object.prototype.hasOwnProperty.call(patch, "teamId") || Object.prototype.hasOwnProperty.call(patch, "teamName"))) {
      var roomSnap = await db.collection("mabar_rooms").doc(roomCode).get();
      if (!roomSnap.exists || roomSnap.data().status !== "waiting") throw new Error("Tim hanya dapat dipilih saat ruang masih menunggu.");
    }
    var throttleMs = (window.LENTERA_CONFIG && window.LENTERA_CONFIG.SCORE_WRITE_THROTTLE_MS) || 2500;
    var key = roomCode + ":" + uid;
    var now = Date.now();
    if (!forceImmediate && lastScorePushMap[key] && (now - lastScorePushMap[key] < throttleMs)) return { skipped: true };
    lastScorePushMap[key] = now;
    var teamOnlyUpdate = keys.length > 0 && keys.every(function (field) { return field === "teamId" || field === "teamName"; });
    var clean = {};
    if (!teamOnlyUpdate || Object.prototype.hasOwnProperty.call(patch, "updatedAt")) {
      clean.updatedAt = typeof patch.updatedAt === "number" ? patch.updatedAt : now;
      clean.lastSeenAt = typeof patch.lastSeenAt === "number" ? patch.lastSeenAt : now;
    }
    var hasProgressChange = false;
    if (typeof patch.score !== "undefined") { clean.score = Math.max(0, Math.min(100000, Math.floor(Number(patch.score) || 0))); hasProgressChange = true; }
    if (typeof patch.stage !== "undefined") { clean.stage = Math.max(1, Math.min(10, Math.floor(Number(patch.stage) || 1))); hasProgressChange = true; }
    if (typeof patch.missionsDone !== "undefined") { clean.missionsDone = Math.max(0, Math.min(200, Math.floor(Number(patch.missionsDone) || 0))); hasProgressChange = true; }
    if (typeof patch.finished !== "undefined") { clean.finished = Boolean(patch.finished); hasProgressChange = true; }
    if (typeof patch.name !== "undefined") clean.name = String(patch.name).trim().slice(0, 20);
    if (typeof patch.characterId !== "undefined") clean.characterId = String(patch.characterId);
    if (typeof patch.teamId !== "undefined") clean.teamId = String(patch.teamId);
    if (typeof patch.teamName !== "undefined") clean.teamName = String(patch.teamName);
    if (typeof patch.cheatCount !== "undefined") clean.cheatCount = Math.max(0, Math.floor(Number(patch.cheatCount) || 0));
    if (typeof patch.awaySeconds !== "undefined") clean.awaySeconds = Math.max(0, Math.floor(Number(patch.awaySeconds) || 0));
    if (typeof patch.finishedAt !== "undefined") clean.finishedAt = Math.max(0, Number(patch.finishedAt) || now);
    if (typeof patch.lastSeenAt !== "undefined") clean.lastSeenAt = Math.max(0, Number(patch.lastSeenAt) || now);
    try {
      await ref.update(clean);
      lastScorePushMap[key] = Date.now();
      if (hasProgressChange) touchRoomProgress(roomCode).catch(function () {});
      return { saved: true };
    } catch (writeError) {
      delete lastScorePushMap[key];
      throw writeError;
    }
  }

  async function pingPlayerHeartbeat(roomCode, uid) {
    if (!init() || !roomCode || !uid || !auth.currentUser || auth.currentUser.uid !== uid) return false;
    var now = Date.now();
    try {
      await db.collection("mabar_rooms").doc(roomCode).collection("players").doc(uid).update({
        lastSeenAt: now,
        updatedAt: now
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function touchRoomProgress(roomCode, forceImmediate) {
    if (!init() || !roomCode || !auth.currentUser) return false;
    var now = Date.now();
    if (!forceImmediate && lastRoomProgressPushMap[roomCode] && (now - lastRoomProgressPushMap[roomCode] < 10000)) {
      return false;
    }
    lastRoomProgressPushMap[roomCode] = now;
    try {
      await db.collection("mabar_rooms").doc(roomCode).update({
        lastProgressAt: now,
        updatedAt: now,
        expiresAt: buildRoomExpiresAt()
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function leaveRoom(roomCode, uid) {
    if (!init() || !roomCode || !uid) return;
    if (!auth.currentUser || auth.currentUser.uid !== uid) throw new Error("Pemain hanya dapat keluar dari dokumennya sendiri.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var playerRef = roomRef.collection("players").doc(uid);
    var roomPreview = await roomRef.get();
    if (!roomPreview.exists) return; // ruang sudah dibubarkan/dibatalkan: tidak ada yang perlu dihapus
    var isRoomHost = roomPreview.data().hostUid === uid;
    if (!isRoomHost) {
      // Pemain biasa: cukup hapus dokumennya sendiri dan perbarui jumlah pemain / tutup bila kosong.
      var mySnap = await playerRef.get();
      if (mySnap.exists && mySnap.data().kicked !== true) await playerRef.delete();
      try {
        var remSnap = await roomRef.collection("players").get();
        var activeLeft = remSnap.docs.filter(function (d) {
          var p = d.data ? d.data() : {};
          return !p.kicked && !p.finished;
        });
        if (activeLeft.length === 0 && roomPreview.data().hostMode !== "moderator") {
          await closeAndCleanupRoom(roomCode, "0 pemain aktif");
        } else {
          await roomRef.update({
            playerCount: Math.max(0, remSnap.docs.filter(function (d) { return !(d.data && d.data().kicked); }).length),
            updatedAt: Date.now()
          });
        }
      } catch (e) {}
      return;
    }
    var playersSnapshot = await roomRef.collection("players").get();
    await db.runTransaction(async function (tx) {
      var roomSnap = await tx.get(roomRef);
      if (!roomSnap.exists) return;
      var room = roomSnap.data();
      if (room.status === "finished") throw new Error("Hasil akhir sedang ditampilkan. Tunggu proses pembersihan ruang selesai.");
      var playerSnap = await tx.get(playerRef);
      if (room.status !== "waiting") throw new Error("Host tidak dapat menutup room saat preparing atau playing. Gunakan Bubarkan Room.");
      var remainingAfterLeave = playersSnapshot.size - (playerSnap.exists ? 1 : 0);
      if (remainingAfterLeave > 0) throw new Error("Host tidak dapat keluar sebelum seluruh peserta meninggalkan ruang. Gunakan Bubarkan Room.");
      if (playerSnap.exists) tx.delete(playerRef);
      tx.delete(roomRef);
    });
  }

  // Moderator/host mengeluarkan pemain. Dokumen pemain ditandai kicked:true (bukan dihapus)
  // sehingga: (1) layar pemain target langsung tahu lewat listener, (2) ia tidak bisa join lagi.
  async function kickPlayer(roomCode, targetUid) {
    if (!init() || !roomCode || !targetUid) throw new Error("Data pemain yang akan dikeluarkan tidak valid.");
    if (!auth.currentUser) throw new Error("Masuk dengan Google diperlukan.");
    if (auth.currentUser.uid === targetUid) throw new Error("Kamu tidak dapat mengeluarkan dirimu sendiri.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var roomSnap = await roomRef.get();
    if (!roomSnap.exists) throw new Error("Ruang tidak ditemukan.");
    var room = roomSnap.data();
    if (room.hostUid !== auth.currentUser.uid) throw new Error("Hanya moderator/pembuat ruang yang dapat mengeluarkan pemain.");
    if (room.hostUid === targetUid) throw new Error("Pembuat ruang tidak dapat dikeluarkan.");
    if (room.status === "finished") throw new Error("Permainan sudah selesai.");
    var playerRef = roomRef.collection("players").doc(targetUid);
    var playerSnap = await playerRef.get();
    if (!playerSnap.exists) throw new Error("Pemain sudah tidak berada di ruang ini.");
    await playerRef.update({ kicked: true, updatedAt: Date.now() });
    return true;
  }

  // Bubarkan/batalkan room: semua dokumen pemain + dokumen room dihapus dalam SATU batch atomik.
  // Pemain lain mendeteksi dokumen room hilang lewat listener dan otomatis kembali ke menu.
  async function disbandRoom(roomCode) {
    if (!init() || !roomCode) throw new Error("Kode room tidak valid.");
    if (!auth.currentUser) throw new Error("Masuk dengan Google diperlukan.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var roomSnap = await roomRef.get();
    if (!roomSnap.exists) return { alreadyRemoved: true };
    if (roomSnap.data().hostUid !== auth.currentUser.uid) throw new Error("Hanya moderator/pembuat ruang yang dapat membubarkan room.");
    var playersSnap = await roomRef.collection("players").get();
    var batch = db.batch();
    playersSnap.docs.forEach(function (doc) { batch.delete(doc.ref); });
    batch.delete(roomRef);
    await batch.commit();
    return { deletedPlayers: playersSnap.size, deletedRoom: true };
  }

  async function cleanupFinishedRoom(roomCode) {
    if (!init() || !roomCode) throw new Error("Kode room tidak valid untuk cleanup.");
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var roomSnap = await roomRef.get();
    if (!roomSnap.exists) return { alreadyRemoved: true };
    var room = roomSnap.data();
    var isOwner = Boolean(auth.currentUser && room.hostUid === auth.currentUser.uid);
    if (!isOwner && !isRoomStale(room, Date.now())) throw new Error("Hanya host atau pembersihan ruang usang yang diizinkan.");
    if (room.status !== "finished" && room.status !== "closed" && !isRoomStale(room, Date.now())) {
      throw new Error("Cleanup hanya diizinkan untuk room selesai atau macet.");
    }
    var playersSnap = await roomRef.collection("players").get();
    var batch = db.batch();
    playersSnap.docs.forEach(function (doc) { batch.delete(doc.ref); });
    if (playersSnap.size) await batch.commit();
    await roomRef.delete();
    return { deletedPlayers: playersSnap.size, deletedRoom: true };
  }

  async function closeAndCleanupRoom(roomCode, reason) {
    if (!init() || !roomCode || !auth.currentUser) return { skipped: true };
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var now = Date.now();
    try {
      var snap = await roomRef.get();
      if (!snap.exists) return { alreadyRemoved: true };
      try {
        await roomRef.update({
          status: "closed",
          finishedAt: now,
          updatedAt: now,
          closedReason: String(reason || "auto-closed").slice(0, 80)
        });
      } catch (e) {}
      var pSnap = await roomRef.collection("players").get();
      var batch = db.batch();
      pSnap.docs.forEach(function (d) { batch.delete(d.ref); });
      batch.delete(roomRef);
      await batch.commit();
      return { closed: true, deletedPlayers: pSnap.size };
    } catch (err) {
      return { closed: false, error: err && err.message };
    }
  }

  async function sweepStaleRooms(opts) {
    opts = opts || {};
    if (!init() || !auth.currentUser) return { swept: 0, skipped: true };
    var now = Date.now();
    if (!opts.force && (now - lastSweepAt < 45000)) return { swept: 0, throttled: true };
    lastSweepAt = now;
    var swept = 0;
    try {
      var roomsSnap = await db.collection("mabar_rooms").get();
      if (roomsSnap.empty) return { swept: 0 };
      for (var i = 0; i < roomsSnap.docs.length; i++) {
        var d = roomsSnap.docs[i];
        var rm = d.data() || {};
        var stale = isRoomStale(rm, now);
        if (!stale && (opts.checkPlayers !== false)) {
          try {
            var pSnap = await d.ref.collection("players").get();
            var activeUnfinished = pSnap.docs.filter(function (pd) {
              var p = pd.data ? pd.data() : {};
              if (p.kicked || p.finished) return false;
              var seen = toMillis(p.lastSeenAt) || toMillis(p.updatedAt);
              return seen > 0 && (now - seen) <= PLAYER_STALE_MS;
            });
            var age = now - (toMillis(rm.createdAt) || toMillis(rm.updatedAt));
            if (activeUnfinished.length === 0 && (rm.status === "playing" || rm.status === "preparing" || age >= EMPTY_ROOM_GRACE_MS)) {
              stale = true;
            }
          } catch (e) {}
        }
        if (stale) {
          var res = await closeAndCleanupRoom(d.id, "auto-sweep");
          if (res && (res.closed || res.alreadyRemoved)) swept += 1;
        }
      }
    } catch (e) {}
    return { swept: swept };
  }

  function sendBeaconLeave(roomCode, uid, isRoomHost) {
    if (!roomCode || !uid) return;
    try {
      if (rtdb) {
        rtdb.ref("rooms_presence/" + roomCode + "/" + uid).remove().catch(function () {});
      }
      var fbCfg = (window.LENTERA_CONFIG && window.LENTERA_CONFIG.FIREBASE_CONFIG) || {};
      if (fbCfg.databaseURL && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        var rtUrl = fbCfg.databaseURL.replace(/\/+$/, "") + "/rooms_presence/" + encodeURIComponent(roomCode) + "/" + encodeURIComponent(uid) + ".json?x-http-method-override=DELETE";
        if (cachedIdToken) rtUrl += "&auth=" + encodeURIComponent(cachedIdToken);
        navigator.sendBeacon(rtUrl, new Blob([""], { type: "text/plain" }));
      }
      if (fbCfg.projectId && cachedIdToken && typeof fetch === "function" && !isRoomHost) {
        var fsUrl = "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(fbCfg.projectId) +
          "/databases/(default)/documents/mabar_rooms/" + encodeURIComponent(roomCode) + "/players/" + encodeURIComponent(uid);
        fetch(fsUrl, {
          method: "DELETE",
          keepalive: true,
          headers: { "Authorization": "Bearer " + cachedIdToken }
        }).catch(function () {});
      }
    } catch (e) {}
  }

  function subscribeRoom(roomCode, onRoom, onPlayers, onError) {
    if (!init()) return function () {};
    var roomRef = db.collection("mabar_rooms").doc(roomCode);
    var u1 = roomRef.onSnapshot(
      function (snap) {
        if (snap.exists) { if (onRoom) onRoom(snap.data()); }
        else { if (onRoom) onRoom(null); }
      },
      function (err) { if (onError) onError(err); }
    );
    var u2 = roomRef.collection("players").onSnapshot(
      function (snap) {
        var list = snap.docs.map(function (d) { return Object.assign({ uid: d.id }, d.data()); });
        if (onPlayers) onPlayers(list);
      },
      function (err) { if (onError) onError(err); }
    );
    return function () { u1(); u2(); };
  }

  // === Realtime Database (RTDB) ===
  async function sendQuizEvent(roomCode, targetUid, eventObj) {
    if (!isRtdbReady() || !roomCode || !targetUid) return false;
    try {
      var ref = rtdb.ref("quiz_events/" + roomCode + "/" + targetUid).push();
      await ref.set(Object.assign({}, eventObj, { createdAt: Date.now() }));
      return true;
    } catch (e) { return false; }
  }

  function subscribeQuizEvents(roomCode, uid, onEvent) {
    if (!isRtdbReady() || !roomCode || !uid) return function () {};
    var ref = rtdb.ref("quiz_events/" + roomCode + "/" + uid);
    var handler = function (snap) {
      var val = snap.val();
      if (val && typeof onEvent === "function") {
        onEvent(val, snap.key);
        snap.ref.remove().catch(function () {});
      }
    };
    ref.on("child_added", handler);
    return function () { ref.off("child_added", handler); };
  }

  // === Presence Mabar (RTDB onDisconnect) ===
  // Host menulis node presence yang otomatis dihapus server saat tab/browser mendadak tertutup.
  // Pemain memantau node host; bila hilang melebihi masa tenggang, pemain keluar dengan aman.
  var PRESENCE_GRACE_MS = 15000;

  function startRoomPresence(roomCode, uid) {
    if (!isRtdbReady() || !roomCode || !uid) return function () {};
    var ref = rtdb.ref("mabar_presence/" + roomCode + "/" + uid);
    var connRef = rtdb.ref(".info/connected");
    var stopped = false;
    var onConn = function (snap) {
      if (stopped || snap.val() !== true) return;
      ref.onDisconnect().remove().then(function () {
        if (!stopped) return ref.set({ online: true, ts: firebase.database.ServerValue.TIMESTAMP });
      }).catch(function () {});
    };
    connRef.on("value", onConn);
    return function () {
      if (stopped) return;
      stopped = true;
      connRef.off("value", onConn);
      ref.onDisconnect().cancel().catch(function () {});
      ref.remove().catch(function () {});
    };
  }

  function watchHostPresence(roomCode, hostUid, onHostGone) {
    if (!isRtdbReady() || !roomCode || !hostUid || typeof onHostGone !== "function") return function () {};
    var ref = rtdb.ref("mabar_presence/" + roomCode + "/" + hostUid);
    var connRef = rtdb.ref(".info/connected");
    var seenOnline = false, hostOnline = false, connected = true, fired = false, stopped = false, timer = null;
    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    function evaluate() {
      if (stopped || fired) return;
      if (hostOnline) { seenOnline = true; clearTimer(); return; }
      // Hanya bertindak bila host pernah terlihat online dan koneksi pemain sendiri sehat.
      if (seenOnline && connected && !timer) {
        timer = setTimeout(function () {
          timer = null;
          if (stopped || fired || hostOnline || !connected) return;
          fired = true;
          onHostGone();
        }, PRESENCE_GRACE_MS);
      }
    }
    var onHost = function (snap) { var v = snap.val(); hostOnline = Boolean(v && v.online === true); evaluate(); };
    var onConn = function (snap) { connected = snap.val() === true; if (!connected) clearTimer(); else evaluate(); };
    ref.on("value", onHost, function () {});
    connRef.on("value", onConn);
    return function () {
      stopped = true;
      clearTimer();
      ref.off("value", onHost);
      connRef.off("value", onConn);
    };
  }

  // === Admin Helpers ===
  function subscribeAllUsers(onData, onError) {
    if (!init()) {
      if (onError) onError(new Error("Firebase belum siap."));
      return function () {};
    }
    try {
      return db.collection("users").onSnapshot(
        function (snap) {
          onData(snap.docs.map(function (d) { return Object.assign({ uid: d.id }, d.data()); }));
        },
        function (err) { if (onError) onError(err); }
      );
    } catch (err) {
      if (onError) onError(err);
      return function () {};
    }
  }

  function subscribeActiveRooms(onData, onError) {
    if (!init()) return function () {};
    try {
      return db.collection("mabar_rooms").onSnapshot(
        function (snap) {
          onData(snap.docs.map(function (d) { return Object.assign({ code: d.id }, d.data()); }));
        },
        function (err) { if (onError) onError(err); }
      );
    } catch (e) { return function () {}; }
  }

  function subscribeAdminLogs(onData, onError) {
    if (!init()) return function () {};
    try {
      return db.collection("admin_logs").orderBy("createdAt", "desc").limit(50).onSnapshot(
        function (snap) {
          onData(snap.docs.map(function (d) { return d.data(); }));
        },
        function (err) { if (onError) onError(err); }
      );
    } catch (e) { return function () {}; }
  }

  async function setUserBlock(uid, isBlocked, reason) {
    if (!init()) throw new Error("Firebase belum siap.");
    await db.collection("users").doc(uid).update({
      isBlocked: Boolean(isBlocked),
      blockReason: isBlocked ? (reason || "Diblokir oleh administrator") : "",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  }

  async function resetQuota(uid) {
    if (!init()) throw new Error("Firebase belum siap.");
    await db.collection("users").doc(uid).update({
      requests: 0,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  }

  // === Riwayat Obrolan Persisten per UID & SessionId (users/{uid}/chat_sessions/{sessionId}) ===
  function normalizeChatSessionDoc(uid, session) {
    if (!session || typeof session !== "object" || !session.id) return null;
    var U = window.LenteraUtils;
    var msgs = (U && typeof U.sanitizeChatMessages === "function")
      ? U.sanitizeChatMessages(session.messages, 80)
      : (Array.isArray(session.messages) ? session.messages.slice(-80).map(function (m) {
          return {
            role: m && m.role === "user" ? "user" : "bot",
            text: String((m && m.text) || "").slice(0, 8000),
            time: String((m && m.time) || "").slice(0, 20)
          };
        }) : []);
    var updatedAt = Math.floor(Number(session.updatedAt) || Date.now());
    var doc = {
      uid: uid,
      id: String(session.id).slice(0, 128),
      title: String(session.title || "Obrolan Baru").slice(0, 120),
      subject: "indonesia",
      messages: msgs,
      updatedAt: updatedAt
    };
    if (typeof session.createdAt === "number" && isFinite(session.createdAt) && session.createdAt >= 0) {
      doc.createdAt = Math.floor(session.createdAt);
    } else if (session.createdAt && typeof session.createdAt.toMillis === "function") {
      doc.createdAt = session.createdAt;
    } else {
      doc.createdAt = updatedAt;
    }
    return doc;
  }

  async function loadChatHistory(uid) {
    if (!init() || !uid || !auth.currentUser || auth.currentUser.uid !== uid) return [];
    var sessionsMap = Object.create(null);

    try {
      var snap = await db.collection("users").doc(uid).collection("chat_sessions")
        .orderBy("updatedAt", "desc")
        .limit(30)
        .get();
      snap.docs.forEach(function (d) {
        var data = d.data() || {};
        var normalized = normalizeChatSessionDoc(uid, Object.assign({}, data, { id: data.id || d.id }));
        if (normalized) sessionsMap[normalized.id] = normalized;
      });
    } catch (e) {
      console.warn("[LenteraFirebase] Gagal memuat chat_sessions:", e && (e.code || e.message));
    }

    // Migrasi satu kali dari koleksi lama chat_history -> chat_sessions tanpa menghapus data valid pengguna
    try {
      var legacySnap = await db.collection("users").doc(uid).collection("chat_history")
        .orderBy("updatedAt", "desc")
        .limit(30)
        .get();
      if (!legacySnap.empty) {
        for (var i = 0; i < legacySnap.docs.length; i++) {
          var ld = legacySnap.docs[i];
          var ldata = ld.data() || {};
          var migrated = normalizeChatSessionDoc(uid, Object.assign({}, ldata, { id: ldata.id || ld.id }));
          if (!migrated || !migrated.messages.length) continue;
          if (!sessionsMap[migrated.id]) {
            sessionsMap[migrated.id] = migrated;
            var savedOk = await saveChatSession(uid, migrated);
            if (savedOk) {
              ld.ref.delete().catch(function () {});
            }
          }
        }
      }
    } catch (legacyErr) {
      // Abaikan bila tidak ada izin/dokumen lama
    }

    return Object.keys(sessionsMap)
      .map(function (k) { return sessionsMap[k]; })
      .sort(function (a, b) { return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0); })
      .slice(0, 30);
  }

  async function saveChatSession(uid, session) {
    if (!init() || !uid || !auth.currentUser || auth.currentUser.uid !== uid) return false;
    var docData = normalizeChatSessionDoc(uid, session);
    if (!docData) return false;
    try {
      var ref = db.collection("users").doc(uid).collection("chat_sessions").doc(docData.id);
      await ref.set(docData);
      return true;
    } catch (e) {
      console.warn("[LenteraFirebase] Gagal menyimpan sesi chat ke chat_sessions:", e && (e.code || e.message));
      return false;
    }
  }

  async function deleteChatSession(uid, sessionId) {
    if (!init() || !uid || !sessionId || !auth.currentUser || auth.currentUser.uid !== uid) return false;
    var cleanId = String(sessionId).slice(0, 128);
    var ok = false;
    try {
      await db.collection("users").doc(uid).collection("chat_sessions").doc(cleanId).delete();
      ok = true;
    } catch (e) {
      console.warn("[LenteraFirebase] Gagal menghapus sesi dari chat_sessions:", e && (e.code || e.message));
    }
    try {
      await db.collection("users").doc(uid).collection("chat_history").doc(String(sessionId).slice(0, 80)).delete();
    } catch (e2) {}
    return ok;
  }

  async function resumeRoomSession(roomCode, uid) {
    if (!init() || !roomCode || !uid || !auth.currentUser || auth.currentUser.uid !== uid) return null;
    try {
      var roomRef = db.collection("mabar_rooms").doc(roomCode);
      var roomSnap = await roomRef.get();
      if (!roomSnap.exists) return null;
      var room = roomSnap.data();
      if (!room || room.status === "finished") return null;
      var playerSnap = await roomRef.collection("players").doc(uid).get();
      var isRoomHost = room.hostUid === uid;
      if (!isRoomHost) {
        if (!playerSnap.exists || playerSnap.data().kicked === true) return null;
      }
      return {
        room: room,
        isHost: isRoomHost,
        playerDoc: playerSnap.exists ? playerSnap.data() : null
      };
    } catch (e) {
      return null;
    }
  }

  async function clearAdminLogs() {
    if (!init()) throw new Error("Firebase belum siap.");
    if (!auth.currentUser) throw new Error("Sesi admin tidak aktif.");
    var snap = await db.collection("admin_logs").get();
    if (snap.empty) return { deleted: 0 };
    var docs = snap.docs;
    var total = 0;
    for (var i = 0; i < docs.length; i += 400) {
      var batch = db.batch();
      var chunk = docs.slice(i, i + 400);
      chunk.forEach(function (d) { batch.delete(d.ref); });
      await batch.commit();
      total += chunk.length;
    }
    return { deleted: total };
  }

  async function addAdminLog(message) {
    if (!init()) return;
    try {
      await db.collection("admin_logs").add({
        message: message,
        time: new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit", minute: "2-digit", second: "2-digit"
        }),
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    } catch (e) {}
  }

  return {
    isReady: isReady,
    loginWithGoogle: loginWithGoogle,
    logout: logout,
    onAuthChanged: onAuthChanged,
    getIdToken: getIdToken,
    checkIsAdmin: checkIsAdmin,
    ensureUserDoc: ensureUserDoc,
    completeOnboardingProfile: completeOnboardingProfile,
    setUserPresence: setUserPresence,
    subscribeUserDoc: subscribeUserDoc,
    updateUserProgress: updateUserProgress,
    createRoom: createRoom,
    joinRoom: joinRoom,
    updateRoomMaxPlayers: updateRoomMaxPlayers,
    updateRoomState: updateRoomState,
    updatePlayerDoc: updatePlayerDoc,
    leaveRoom: leaveRoom,
    kickPlayer: kickPlayer,
    disbandRoom: disbandRoom,
    cleanupFinishedRoom: cleanupFinishedRoom,
    closeAndCleanupRoom: closeAndCleanupRoom,
    sweepStaleRooms: sweepStaleRooms,
    pingPlayerHeartbeat: pingPlayerHeartbeat,
    touchRoomProgress: touchRoomProgress,
    sendBeaconLeave: sendBeaconLeave,
    isRoomStale: isRoomStale,
    PLAYER_STALE_MS: PLAYER_STALE_MS,
    ROOM_STALL_MS: ROOM_STALL_MS,
    WAITING_STALE_MS: WAITING_STALE_MS,
    subscribeRoom: subscribeRoom,
    startRoomPresence: startRoomPresence,
    watchHostPresence: watchHostPresence,
    sendQuizEvent: sendQuizEvent,
    subscribeQuizEvents: subscribeQuizEvents,
    subscribeAllUsers: subscribeAllUsers,
    subscribeActiveRooms: subscribeActiveRooms,
    subscribeAdminLogs: subscribeAdminLogs,
    setUserBlock: setUserBlock,
    resetQuota: resetQuota,
    addAdminLog: addAdminLog,
    clearAdminLogs: clearAdminLogs,
    loadChatHistory: loadChatHistory,
    saveChatSession: saveChatSession,
    deleteChatSession: deleteChatSession,
    resumeRoomSession: resumeRoomSession
  };
})();
