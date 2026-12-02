/**
 * Modul Ruang Mabar, Pemilihan Tim Mandiri, Moderator, & Koleksi Karakter \u2014 Lentera ID
 */
window.LenteraMabar = (function () {
  var CFG = window.LENTERA_CONFIG;
  var FB = window.FirebaseBridge;
  var AUTH_STORE = window.LenteraAuthStorage;
  var ANTICHEAT = window.LenteraAntiCheat;

  var currentUser = null;
  var roster = AUTH_STORE.getLocalRoster();
  var activeRoomCode = null;
  var activeRoomData = null;
  var activePlayers = [];
  var isHost = false;
  var unsubRoom = null;
  var hasLaunchedGame = false;
  var roomStartBusy = false;
  var cleanupScheduled = false;
  var cleanupTimer = null;
  var cleanupAttempts = 0;
  var finishTransitionBusy = false;
  var roomSession = 0;        // naik setiap state room di-reset; dipakai membatalkan async yang sudah usang
  var localClosing = false;   // true saat host sendiri sedang membubarkan/membatalkan room
  var kickBusy = {};
  var stopPresence = null;
  var stopHostWatch = null;
  var confirmResolve = null;
  var modActiveFilter = "all";
  var warnCooldownMap = {};
  var MABAR_ROOM_KEY = "lenteraid_mabar_active_room_v1";
  var MABAR_PROGRESS_KEY = "lenteraid_mabar_progress_v1";
  var heartbeatTimer = null;
  var healthWatchTimer = null;
  var hadRoomParticipants = false;
  var lastProgressSig = "";
  var lastProgressStamp = Date.now();
  var autoClosingRoom = false;

  var PLAYER_STALE_MS = (FB && FB.PLAYER_STALE_MS) || 45000;
  var ROOM_STALL_MS = (FB && FB.ROOM_STALL_MS) || 3600000;
  var WAITING_STALE_MS = (FB && FB.WAITING_STALE_MS) || 1800000;

  function toTs(val) {
    return (window.LenteraUtils && window.LenteraUtils.toMillis) ? window.LenteraUtils.toMillis(val) : (Number(val) || 0);
  }

  function isPlayerHeartbeatActive(player, nowMs) {
    if (!player || player.kicked || player.finished) return false;
    var now = nowMs || Date.now();
    var seen = toTs(player.lastSeenAt) || toTs(player.updatedAt);
    if (!seen) {
      var created = toTs(activeRoomData && (activeRoomData.createdAt || activeRoomData.updatedAt));
      return created > 0 && (now - created) <= PLAYER_STALE_MS;
    }
    return (now - seen) <= PLAYER_STALE_MS;
  }

  function countActivePlayersNow(nowMs) {
    return (activePlayers || []).filter(function (p) { return isPlayerHeartbeatActive(p, nowMs); }).length;
  }

  function startRoomMonitors() {
    stopRoomMonitors();
    lastProgressStamp = Date.now();
    lastProgressSig = "";
    hadRoomParticipants = activePlayers.some(function (p) { return !p.kicked; });
    if (activeRoomCode && currentUser && typeof FB.pingPlayerHeartbeat === "function") {
      FB.pingPlayerHeartbeat(activeRoomCode, currentUser.uid);
    }
    heartbeatTimer = setInterval(function () {
      if (!activeRoomCode || !currentUser) return;
      if (typeof FB.pingPlayerHeartbeat === "function") {
        FB.pingPlayerHeartbeat(activeRoomCode, currentUser.uid);
      }
    }, 18000);
    healthWatchTimer = setInterval(function () {
      evaluateAndEnforceRoomHealth();
    }, 15000);
  }

  function stopRoomMonitors() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (healthWatchTimer) { clearInterval(healthWatchTimer); healthWatchTimer = null; }
  }

  function evaluateAndEnforceRoomHealth() {
    if (!activeRoomCode || !activeRoomData || autoClosingRoom || localClosing) return;
    var now = Date.now();
    var status = String(activeRoomData.status || "waiting");
    if (status === "finished" || status === "closed") return;

    var sig = (activePlayers || []).map(function (p) {
      return [p.uid, p.score || 0, p.stage || 1, p.missionsDone || 0, p.finished ? 1 : 0].join(":");
    }).join("|");
    if (sig && sig !== lastProgressSig) {
      lastProgressSig = sig;
      lastProgressStamp = now;
    }

    var nonKicked = (activePlayers || []).filter(function (p) { return !p.kicked; });
    if (nonKicked.length > 0) hadRoomParticipants = true;

    var activeUnfinished = nonKicked.filter(function (p) { return isPlayerHeartbeatActive(p, now); });
    var created = toTs(activeRoomData.createdAt);
    var updated = toTs(activeRoomData.updatedAt);
    var started = toTs(activeRoomData.startedAt);
    var roomProg = toTs(activeRoomData.lastProgressAt);
    var refProg = Math.max(roomProg, started, updated, created, lastProgressStamp);

    var closeReason = "";
    if (refProg > 0 && (now - refProg) >= ROOM_STALL_MS) {
      closeReason = "1 jam tanpa progres";
    } else if (status === "waiting" && Math.max(updated, created, roomProg) > 0 && (now - Math.max(updated, created, roomProg)) >= WAITING_STALE_MS) {
      closeReason = "Menunggu lebih dari 30 menit";
    } else if ((status === "playing" || status === "preparing") && activeUnfinished.length === 0) {
      if (nonKicked.length === 0 || nonKicked.every(function (p) { return !isPlayerHeartbeatActive(p, now); })) {
        closeReason = "0 pemain aktif";
      }
    } else if (status === "waiting" && hadRoomParticipants && activeUnfinished.length === 0) {
      if (activeRoomData.hostMode !== "moderator" || !isHost) {
        closeReason = "0 pemain aktif di ruang tunggu";
      }
    }

    if (!closeReason) return;
    autoClosingRoom = true;
    var closingCode = activeRoomCode;
    Promise.resolve(typeof FB.closeAndCleanupRoom === "function" ? FB.closeAndCleanupRoom(closingCode, closeReason) : null)
      .finally(function () {
        if (activeRoomCode !== closingCode) return;
        resetRoomState();
        var msg = "Ruang " + closingCode + " ditutup otomatis (" + closeReason + ").";
        if (typeof callbacks.onRoomClosed === "function") callbacks.onRoomClosed(msg);
        else if (callbacks.onNotify) callbacks.onNotify(msg, "info");
      });
  }

  function saveActiveRoomPersist(code) {
    if (!code || !currentUser || !currentUser.uid) return;
    var payload = JSON.stringify({ uid: currentUser.uid, roomCode: code, savedAt: Date.now() });
    try { sessionStorage.setItem(MABAR_ROOM_KEY, payload); } catch (e) {}
    try { localStorage.setItem(MABAR_ROOM_KEY, payload); } catch (e) {}
  }

  function loadActiveRoomPersist(uid) {
    if (!uid) return null;
    try {
      var raw = sessionStorage.getItem(MABAR_ROOM_KEY) || localStorage.getItem(MABAR_ROOM_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || data.uid !== uid || !data.roomCode) return null;
      if (Date.now() - (Number(data.savedAt) || 0) > 6 * 3600 * 1000) return null;
      return data;
    } catch (e) { return null; }
  }

  function clearActiveRoomPersist() {
    try { sessionStorage.removeItem(MABAR_ROOM_KEY); } catch (e) {}
    try { localStorage.removeItem(MABAR_ROOM_KEY); } catch (e) {}
    try { sessionStorage.removeItem(MABAR_PROGRESS_KEY); } catch (e) {}
    try { localStorage.removeItem(MABAR_PROGRESS_KEY); } catch (e) {}
  }

  function saveLocalProgress(snap) {
    if (!snap || !snap.isMabar || !snap.roomCode || !snap.uid) return;
    var payload = JSON.stringify(Object.assign({}, snap, { questions: undefined, savedAt: Date.now() }));
    try { sessionStorage.setItem(MABAR_PROGRESS_KEY, payload); } catch (e) {}
    try { localStorage.setItem(MABAR_PROGRESS_KEY, payload); } catch (e) {}
  }

  function readLocalProgress(roomCode, uid, seed) {
    if (!roomCode || !uid) return null;
    try {
      var raw = sessionStorage.getItem(MABAR_PROGRESS_KEY) || localStorage.getItem(MABAR_PROGRESS_KEY);
      if (!raw) return null;
      var snap = JSON.parse(raw);
      if (!snap || snap.roomCode !== roomCode || snap.uid !== uid) return null;
      if (seed && snap.seed && snap.seed !== seed) return null;
      if (Date.now() - (Number(snap.savedAt) || 0) > 6 * 3600 * 1000) return null;
      return snap;
    } catch (e) { return null; }
  }

  var callbacks = {
    onStartSharedGame: null,
    onOpenModeratorView: null,
    onShowRoomResults: null,
    onGenerateQuestions: null,
    onKicked: null,
    onRoomClosed: null,
    onLeftRoom: null,
    onNotify: null,
    getGameSetupParams: null
  };

  var elUsernameInput, elCoinsBadge, elCharGrid;
  var elRoomCodeInput, elBtnJoin, elLobbyActive, elRoomCodeBadge, elPlayerCountBadge;
  var elLobbyMaxWrap, elLobbyMaxInput, elBtnUpdateMax;
  var elLobbyPlayersList, elHostStartBtn, elLeaveRoomBtn, elCopyCodeBtn, elLobbyStatusText;
  var elLiveLeaderboardPanel, elLiveLeaderboardList, elResultLeaderboardWrap, elResultLeaderboardList;
  var elModTableBody, elModLiveTbody;
  var elPreparing;
  var elHostControls, elCancelRoomBtn, elDisbandRoomBtn;
  var elConfirmModal, elConfirmTitle, elConfirmMessage, elConfirmOk, elConfirmCancel;

  function getLimitMax() { return (CFG && CFG.MAX_PLAYERS_LIMIT) || 50; }

  function getCharById(id) {
    return (CFG.CHARACTERS || []).find(function (c) { return c.id === id; }) || CFG.CHARACTERS[0];
  }

  function getCurrentCharacter() {
    var sel = AUTH_STORE.getSelectedCharacter();
    var unlocked = roster.unlockedCharacters || ["pocong"];
    if (unlocked.indexOf(sel) === -1 && getCharById(sel).price > 0) {
      sel = "pocong";
      AUTH_STORE.setSelectedCharacter("pocong");
    }
    return getCharById(sel);
  }

  function getPlayerUsername() {
    var saved = AUTH_STORE.getMabarUsername();
    if (saved) return saved.slice(0, 24);
    if (currentUser && currentUser.name) return String(currentUser.name).trim().slice(0, 24);
    return "Pemain";
  }

  function updatePlayerName(newName) {
    var clean = String(newName || "").trim().slice(0, 24);
    if (!clean) return;
    AUTH_STORE.setMabarUsername(clean);
    if (currentUser) currentUser.name = clean;
    if (activeRoomCode && currentUser) pushPlayerUpdate({ name: clean }, true).catch(function (writeError) {
      if (callbacks.onNotify) callbacks.onNotify("Gagal menyimpan nama pemain: " + writeError.message, "error");
    });
  }

  function generateRoomCode() {
    var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var code = "LNT";
    for (var i = 0; i < 4; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
    return code;
  }

  // === Sistem Koleksi Karakter (Unlock dengan Koin Lentera) ===
  function syncRosterFromUser(user) {
    if (!user) return;
    var cloudChars = Array.isArray(user.unlockedCharacters) && user.unlockedCharacters.length
      ? user.unlockedCharacters.slice()
      : ["pocong"];
    if (cloudChars.indexOf("pocong") === -1) cloudChars.unshift("pocong");
    if (cloudChars.indexOf("evmus") === -1) cloudChars.unshift("evmus");

    roster = {
      coins: Math.max(Number(user.coins || 0), Number(roster.coins || 0)),
      unlockedCharacters: cloudChars
    };
    AUTH_STORE.saveLocalRoster(roster);
    renderCharacterGrid();
  }

  function addCoins(amount) {
    var gain = Math.max(0, Math.floor(Number(amount) || 0));
    if (!gain) return;
    roster.coins = Math.min(50000, (Number(roster.coins) || 0) + gain);
    AUTH_STORE.saveLocalRoster(roster);
    renderCharacterGrid();
    if (currentUser && currentUser.uid) {
      FB.updateUserProgress(currentUser.uid, {
        coins: roster.coins,
        unlockedCharacters: roster.unlockedCharacters
      });
    }
  }

  function openHeroSkillModal(ch) {
    var modal = document.getElementById("hero-skill-modal");
    if (!modal || !ch) return;
    var av = document.getElementById("hero-skill-avatar");
    var title = document.getElementById("hero-skill-title");
    var badge = document.getElementById("hero-skill-badge");
    var sName = document.getElementById("hero-skill-name");
    var sDesc = document.getElementById("hero-skill-desc");
    if (av) {
      av.src = ch.avatar || "";
      av.alt = ch.name || "";
      av.style.display = ch.avatar ? "block" : "none";
    }
    if (title) title.textContent = ch.name || "Karakter";
    if (badge) badge.textContent = ch.price === 0 ? "Gratis" : (ch.price + " Koin Lentera");
    if (sName) sName.textContent = ch.skillName || "-";
    if (sDesc) sDesc.textContent = ch.skillDesc || "-";
    modal.classList.remove("hidden");
  }

  function closeHeroSkillModal() {
    var modal = document.getElementById("hero-skill-modal");
    if (modal) modal.classList.add("hidden");
  }

  function renderCharacterGrid() {
    if (elCoinsBadge) elCoinsBadge.textContent = "Koin Lentera: " + (Number(roster.coins) || 0);
    if (!elCharGrid) return;

    var selectedId = getCurrentCharacter().id;
    elCharGrid.textContent = "";

    (CFG.CHARACTERS || []).forEach(function (ch) {
      var unlocked = ch.price === 0 || (roster.unlockedCharacters || []).indexOf(ch.id) !== -1;
      var active = ch.id === selectedId && unlocked;

      var tile = document.createElement("div");
      tile.className = "char-tile" + (active ? " active" : "") + (!unlocked ? " locked" : "");

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "char-tile-main";
      btn.setAttribute("aria-pressed", active ? "true" : "false");

      if (ch.avatar) {
        var thumb = document.createElement("img");
        thumb.className = "char-pixel-thumb";
        thumb.src = ch.avatar;
        thumb.alt = ch.name;
        thumb.onerror = function () { thumb.style.display = "none"; };
        btn.appendChild(thumb);
      } else {
        var sw = document.createElement("span");
        sw.className = "skin-swatch";
        sw.style.backgroundColor = ch.primary;
        sw.style.borderColor = ch.accent;
        btn.appendChild(sw);
      }

      var infoCol = document.createElement("div");
      infoCol.className = "char-tile-info";
      var nm = document.createElement("strong");
      nm.textContent = ch.name;
      var statusTag = document.createElement("span");
      statusTag.className = "char-price-tag";
      statusTag.textContent = active ? "Dipakai" : (unlocked ? "Terbuka" : (ch.price + " koin"));
      infoCol.appendChild(nm);
      infoCol.appendChild(statusTag);
      btn.appendChild(infoCol);

      var infoBtn = document.createElement("button");
      infoBtn.type = "button";
      infoBtn.className = "char-info-btn";
      infoBtn.setAttribute("aria-label", "Info skill " + ch.name);
      infoBtn.title = "Info skill " + ch.name;
      infoBtn.textContent = "?";
      infoBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openHeroSkillModal(ch);
      });

      tile.appendChild(btn);
      tile.appendChild(infoBtn);

      btn.addEventListener("click", function () {
        if (!unlocked) {
          if (roster.coins < ch.price) {
            if (callbacks.onNotify) callbacks.onNotify("Koin belum cukup. Dibutuhkan " + ch.price + " koin untuk membuka " + ch.name + ".", "info");
            return;
          }
          roster.coins -= ch.price;
          roster.unlockedCharacters.push(ch.id);
          AUTH_STORE.saveLocalRoster(roster);
          if (currentUser && currentUser.uid) {
            FB.updateUserProgress(currentUser.uid, {
              coins: roster.coins,
              unlockedCharacters: roster.unlockedCharacters
            });
          }
          if (callbacks.onNotify) callbacks.onNotify("Karakter " + ch.name + " berhasil dibuka.", "success");
        }
        AUTH_STORE.setSelectedCharacter(ch.id);
        renderCharacterGrid();
        if (activeRoomCode && currentUser) pushPlayerUpdate({ characterId: ch.id }, true).catch(function (writeError) {
          if (callbacks.onNotify) callbacks.onNotify("Gagal menyimpan karakter pemain: " + writeError.message, "error");
        });
      });

      elCharGrid.appendChild(tile);
    });
  }

  function getFinishedTimestamp(player) {
    var value = player && player.finishedAt;
    if (value && typeof value.toMillis === "function") return value.toMillis();
    if (value && typeof value.toDate === "function") return value.toDate().getTime();
    var numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : Number.POSITIVE_INFINITY;
  }

  function sortPlayers(list) {
    return (list || []).filter(function (player) { return !player.kicked; }).slice().sort(function (a, b) {
      var scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (scoreDiff) return scoreDiff;
      var timeA = getFinishedTimestamp(a);
      var timeB = getFinishedTimestamp(b);
      if (timeA !== timeB) return timeA - timeB;
      return String(a.uid || "").localeCompare(String(b.uid || ""));
    });
  }

  function syncModPauseButton() {
    var btn = document.getElementById("btn-mod-toggle-pause");
    if (!btn) return;
    var isPlaying = Boolean(activeRoomData && activeRoomData.status === "playing");
    var isPaused = Boolean(activeRoomData && activeRoomData.paused);
    btn.classList.toggle("hidden", !isHost || !isPlaying);
    btn.classList.toggle("is-resuming", isPaused);
    btn.textContent = isPaused ? "Lanjutkan Semua" : "Jeda Semua";
  }

  function renderLeaderboardInto(container, playersList, limit, rankOffset) {
    if (!container) return;
    var sorted = sortPlayers(playersList);
    if (limit) sorted = sorted.slice(0, limit);
    container.textContent = "";
    if (!sorted.length) {
      var empty = document.createElement("li");
      empty.className = "lb-empty";
      empty.textContent = "Belum ada pemain di ruang ini.";
      container.appendChild(empty);
      return;
    }

    sorted.forEach(function (p, idx) {
      var ch = getCharById(p.characterId);
      var isMe = currentUser && p.uid === currentUser.uid;

      var li = document.createElement("li");
      li.className = "lb-item" + (isMe ? " lb-me" : "");

      var rank = document.createElement("span");
      rank.className = "lb-rank";
      rank.textContent = String((Number(rankOffset) || 0) + idx + 1);

      var dot;
      if (ch.avatar) {
        dot = document.createElement("img");
        dot.className = "lb-char-thumb";
        dot.src = ch.avatar;
        dot.alt = ch.name;
        dot.title = ch.name;
      } else {
        dot = document.createElement("span");
        dot.className = "lb-skin-dot";
        dot.style.backgroundColor = ch.primary;
        dot.style.borderColor = ch.accent;
        dot.title = ch.name;
      }

      var nameEl = document.createElement("span");
      nameEl.className = "lb-name";
      var suffix = " \u2022 " + ch.name;
      if (p.teamName) suffix += " [" + p.teamName + "]";
      if (activeRoomData && p.uid === activeRoomData.hostUid) suffix += " \u2022 Host";
      suffix += p.finished ? " \u2022 Selesai" : (activeRoomData && activeRoomData.status === "playing" ? " \u2022 Bermain" : (activeRoomData && activeRoomData.status === "preparing" ? " \u2022 Persiapan" : " \u2022 Menunggu"));
      nameEl.textContent = (p.name || "Pemain") + (isMe ? " \u2022 Kamu" : "") + suffix;

      var scoreEl = document.createElement("strong");
      scoreEl.className = "lb-score";
      scoreEl.textContent = String(Number(p.score) || 0);

      li.appendChild(rank);
      li.appendChild(dot);
      li.appendChild(nameEl);
      li.appendChild(scoreEl);
      container.appendChild(li);
    });
  }

  // Dialog konfirmasi singkat (memakai modal #room-confirm-modal; jatuh ke window.confirm bila tidak ada).
  function closeConfirm(result) {
    if (elConfirmModal) elConfirmModal.classList.add("hidden");
    var resolver = confirmResolve;
    confirmResolve = null;
    if (resolver) resolver(Boolean(result));
  }

  function askConfirm(message, title, okLabel) {
    if (!elConfirmModal || !elConfirmOk || !elConfirmCancel) {
      return Promise.resolve(typeof window.confirm === "function" ? window.confirm(message) : true);
    }
    if (confirmResolve) closeConfirm(false);
    if (elConfirmTitle) elConfirmTitle.textContent = title || "Konfirmasi";
    if (elConfirmMessage) elConfirmMessage.textContent = message || "";
    elConfirmOk.textContent = okLabel || "Ya";
    elConfirmModal.classList.remove("hidden");
    try { elConfirmCancel.focus(); } catch (e) { /* abaikan */ }
    return new Promise(function (resolve) { confirmResolve = resolve; });
  }

  function countOtherParticipants() {
    return activePlayers.filter(function (player) {
      return !player.kicked && currentUser && player.uid !== currentUser.uid;
    }).length;
  }

  function updateModeratorMetrics(activeList) {
    var totalStages = Math.max(3, Number(activeRoomData && activeRoomData.stageCount) || 3);
    var roomMax = Number((activeRoomData && activeRoomData.maxPlayers) || activeList.length || 2);
    var total = activeList.length;
    var safeCount = 0;
    var watchCount = 0;
    var suspectCount = 0;
    var playingCount = 0;
    var finishedCount = 0;
    var progressSum = 0;
    var stageSum = 0;

    activeList.forEach(function (player) {
      var st = ANTICHEAT.classify(player.cheatCount, player.awaySeconds);
      if (st.level === "suspect") suspectCount += 1;
      else if (st.level === "watch") watchCount += 1;
      else safeCount += 1;

      if (player.finished) {
        finishedCount += 1;
        progressSum += 100;
        stageSum += totalStages;
      } else {
        playingCount += 1;
        var stNum = Math.max(1, Math.min(totalStages, Number(player.stage) || 1));
        stageSum += stNum;
        progressSum += Math.round(((stNum - 1) / totalStages) * 100);
      }
    });

    var flaggedCount = watchCount + suspectCount;
    var avgPct = total > 0 ? Math.round(progressSum / total) : 0;
    var avgStage = total > 0 ? (stageSum / total).toFixed(1) : "1.0";

    var elActive = document.getElementById("mod-metric-active");
    var elActiveSub = document.getElementById("mod-metric-active-sub");
    var elIntegrity = document.getElementById("mod-metric-integrity");
    var elIntegritySub = document.getElementById("mod-metric-integrity-sub");
    var elProg = document.getElementById("mod-metric-progress");
    var elProgSub = document.getElementById("mod-metric-progress-sub");

    if (elActive) elActive.textContent = total + " / " + roomMax;
    if (elActiveSub) elActiveSub.textContent = total ? (playingCount + " bermain \u00b7 " + finishedCount + " selesai") : "Menunggu peserta";
    if (elIntegrity) elIntegrity.textContent = safeCount + " Aman \u00b7 " + flaggedCount + " Pantau";
    if (elIntegritySub) elIntegritySub.textContent = suspectCount > 0 ? (suspectCount + " terindikasi curang") : (flaggedCount > 0 ? (watchCount + " perlu pantauan") : "Semua terpantau aman");
    if (elProg) elProg.textContent = avgPct + "%";
    if (elProgSub) elProgSub.textContent = "Rata-rata Stage " + avgStage + " / " + totalStages;

    var counts = { all: total, playing: playingCount, flagged: flaggedCount, finished: finishedCount };
    Object.keys(counts).forEach(function (k) {
      var badge = document.querySelector('[data-mod-count="' + k + '"]');
      if (badge) badge.textContent = String(counts[k]);
    });
  }

  function matchesModFilter(player, filterKey) {
    if (filterKey === "all") return true;
    if (filterKey === "playing") return !player.finished;
    if (filterKey === "finished") return Boolean(player.finished);
    if (filterKey === "flagged") {
      var st = ANTICHEAT.classify(player.cheatCount, player.awaySeconds);
      return st.level === "watch" || st.level === "suspect";
    }
    return true;
  }

  function renderModeratorTableInto(container, useFilter) {
    if (!container || !isHost) return;
    container.textContent = "";
    var active = sortPlayers(activePlayers);
    if (useFilter) updateModeratorMetrics(active);

    var filtered = useFilter ? active.filter(function (p) { return matchesModFilter(p, modActiveFilter); }) : active;
    if (!filtered.length) {
      var empty = document.createElement("p");
      empty.className = "step-note mod-empty-note";
      empty.textContent = active.length ? "Tidak ada peserta pada filter ini." : "Menunggu peserta masuk ruang...";
      container.appendChild(empty);
      return;
    }

    var totalStages = Math.max(3, Number(activeRoomData && activeRoomData.stageCount) || 3);
    var isPlayingRoom = Boolean(activeRoomData && activeRoomData.status === "playing");

    filtered.forEach(function (player) {
      var status = ANTICHEAT.classify(player.cheatCount, player.awaySeconds);
      var character = getCharById(player.characterId);
      var stageNum = Math.max(1, Math.min(totalStages, Number(player.stage) || 1));
      var pct = player.finished ? 100 : Math.max(8, Math.round((stageNum / totalStages) * 100));

      var card = document.createElement("article");
      card.className = "moderator-player-card mod-card-" + status.level;

      // Baris utama: Avatar + Info + Skor
      var topRow = document.createElement("div");
      topRow.className = "moderator-player-head";

      var identity = document.createElement("div");
      identity.className = "mod-player-identity";

      var avWrap = document.createElement("span");
      avWrap.className = "mod-player-avatar";
      if (character && character.avatar) {
        var img = document.createElement("img");
        img.src = character.avatar;
        img.alt = character.name || "";
        img.onerror = function () { avWrap.textContent = String(player.name || "P").charAt(0).toUpperCase(); };
        avWrap.appendChild(img);
      } else {
        avWrap.style.backgroundColor = (character && character.primary) || "var(--surface-2)";
        avWrap.textContent = String(player.name || "P").charAt(0).toUpperCase();
      }

      var nameCol = document.createElement("div");
      nameCol.className = "mod-player-title-col";
      var name = document.createElement("strong");
      name.className = "moderator-player-name";
      name.textContent = player.name || "Pemain";
      var subMeta = document.createElement("span");
      subMeta.className = "mod-player-char";
      var playerState = player.finished ? "Selesai" : (isPlayingRoom ? "Bermain" : (activeRoomData && activeRoomData.status === "preparing" ? "Persiapan" : "Menunggu"));
      var subParts = [character ? character.name : "Karakter"];
      if (player.teamName) subParts.push(player.teamName);
      if (activeRoomData && player.uid === activeRoomData.hostUid) subParts.push("Host");
      subParts.push(playerState);
      subMeta.textContent = subParts.join(" \u00b7 ");
      nameCol.appendChild(name);
      nameCol.appendChild(subMeta);

      identity.appendChild(avWrap);
      identity.appendChild(nameCol);

      var scoreChip = document.createElement("strong");
      scoreChip.className = "mod-score-pill tabular-nums";
      scoreChip.textContent = (Number(player.score) || 0) + " poin";

      topRow.appendChild(identity);
      topRow.appendChild(scoreChip);

      // Baris progres stage
      var progRow = document.createElement("div");
      progRow.className = "mod-progress-row";
      var progLabel = document.createElement("span");
      progLabel.className = "mod-progress-label tabular-nums";
      progLabel.textContent = player.finished ? ("Selesai (" + totalStages + "/" + totalStages + ")") : ("Stage " + stageNum + "/" + totalStages);
      var progTrack = document.createElement("div");
      progTrack.className = "mod-progress-track";
      var progFill = document.createElement("div");
      progFill.className = "mod-progress-fill" + (player.finished ? " is-done" : "");
      progFill.style.width = pct + "%";
      progTrack.appendChild(progFill);
      progRow.appendChild(progLabel);
      progRow.appendChild(progTrack);

      // Baris status & aksi cepat moderasi
      var footRow = document.createElement("div");
      footRow.className = "moderator-player-status-row";

      var badge = document.createElement("span");
      badge.className = "badge moderator-player-status tabular-nums " + (status.level === "suspect" ? "badge-blocked" : (status.level === "watch" ? "badge-anomaly" : "badge-ok"));
      badge.textContent = status.label + " \u00b7 " + (Number(player.cheatCount) || 0) + "x \u00b7 " + (Number(player.awaySeconds) || 0) + " dtk";
      footRow.appendChild(badge);

      var canModerate = isHost && currentUser && player.uid && player.uid !== currentUser.uid &&
        !(activeRoomData && (player.uid === activeRoomData.hostUid || activeRoomData.status === "finished"));
      if (canModerate) {
        var actions = document.createElement("div");
        actions.className = "moderator-player-actions";

        if (isPlayingRoom && !player.finished && typeof FB.sendQuizEvent === "function") {
          var warnBtn = document.createElement("button");
          warnBtn.type = "button";
          warnBtn.className = "btn btn-outline btn-sm mod-warn-btn";
          warnBtn.setAttribute("data-warn-uid", player.uid);
          warnBtn.setAttribute("data-warn-name", player.name || "Pemain");
          warnBtn.textContent = "Peringatkan";
          actions.appendChild(warnBtn);
        }

        var kickBtn = document.createElement("button");
        kickBtn.type = "button";
        kickBtn.className = "btn btn-danger-outline btn-sm moderator-kick-btn";
        kickBtn.setAttribute("data-kick-uid", player.uid);
        kickBtn.setAttribute("data-kick-name", player.name || "Pemain");
        kickBtn.setAttribute("aria-label", "Keluarkan " + (player.name || "Pemain") + " dari ruangan");
        kickBtn.textContent = "Keluarkan";
        if (kickBusy[player.uid]) kickBtn.disabled = true;
        actions.appendChild(kickBtn);
        footRow.appendChild(actions);
      }

      card.appendChild(topRow);
      card.appendChild(progRow);
      card.appendChild(footRow);
      container.appendChild(card);
    });
  }

  function renderLobbyUI() {
    if (!elLobbyActive) return;
    var inRoom = Boolean(activeRoomCode);
    elLobbyActive.classList.toggle("hidden", !inRoom);

    if (!inRoom) {
      if (elLiveLeaderboardPanel) elLiveLeaderboardPanel.classList.add("hidden");
      if (elResultLeaderboardWrap) elResultLeaderboardWrap.classList.add("hidden");
      var podiumEl = document.getElementById("result-podium");
      if (podiumEl) podiumEl.textContent = "";
      if (elResultLeaderboardList) elResultLeaderboardList.textContent = "";
      return;
    }

    var roomMax = Number((activeRoomData && activeRoomData.maxPlayers) || 2);
    var curActive = activePlayers.filter(function (p) { return !p.kicked; });

    if (elRoomCodeBadge) elRoomCodeBadge.textContent = activeRoomCode;
    if (elPlayerCountBadge) elPlayerCountBadge.textContent = curActive.length + " / " + roomMax + " pemain";
    elHostStartBtn.classList.toggle("hidden", !isHost);
    if (elLeaveRoomBtn) elLeaveRoomBtn.classList.toggle("hidden", isHost);
    if (elHostControls) elHostControls.classList.toggle("hidden", !isHost);
    if (elCancelRoomBtn) {
      var preGame = !activeRoomData || activeRoomData.status === "waiting" || activeRoomData.status === "preparing";
      elCancelRoomBtn.classList.toggle("hidden", !preGame);
    }

    var modWrap = document.getElementById("lobby-moderator-wrap");
    if (modWrap) modWrap.classList.toggle("hidden", !isHost);

    if (elLobbyMaxWrap && elLobbyMaxInput) {
      var canResize = isHost && (!activeRoomData || activeRoomData.status === "waiting");
      elLobbyMaxWrap.classList.toggle("hidden", !canResize);
      if (canResize) {
        elLobbyMaxInput.min = String(Math.max(2, curActive.length));
        elLobbyMaxInput.max = String(getLimitMax());
        if (document.activeElement !== elLobbyMaxInput) elLobbyMaxInput.value = String(roomMax);
      }
    }

    var gMeta = window.LenteraGameCore.getGameMeta(activeRoomData && activeRoomData.gameType);
    var sName = window.LenteraContent.getSubjectName(activeRoomData && activeRoomData.subject);
    var stCount = (activeRoomData && activeRoomData.stageCount) || 3;
    var hostModeLabel = (activeRoomData && activeRoomData.hostMode === "moderator") ? "Moderator Pengawas" : "Host & Pemain";

    elLobbyStatusText.textContent = isHost
      ? hostModeLabel + " \u2022 " + gMeta.name + " \u2022 " + sName + " \u2022 " + stCount + " Stage"
      : gMeta.name + " \u2022 " + sName + " \u2022 " + stCount + " Stage \u2022 Menunggu Host";

    renderLeaderboardInto(elLobbyPlayersList, curActive, roomMax);
    renderModeratorTableInto(elModTableBody, false);
    renderModeratorTableInto(elModLiveTbody, true);

    if (elLiveLeaderboardPanel) {
      elLiveLeaderboardPanel.classList.remove("hidden");
      renderLeaderboardInto(elLiveLeaderboardList, curActive, 15);
    }
    if (elResultLeaderboardWrap && !elResultLeaderboardWrap.classList.contains("hidden")) {
      showResultLeaderboard();
    }
  }
  
  function scheduleFinishedRoomCleanup(delayMs) {
    if (cleanupTimer) clearTimeout(cleanupTimer);
    cleanupTimer = setTimeout(async function () {
      try {
        await FB.cleanupFinishedRoom(activeRoomCode);
      } catch (cleanupError) {
        cleanupAttempts += 1;
        if (cleanupAttempts <= 1 && activeRoomCode && activeRoomData && activeRoomData.status === "finished") {
          if (callbacks.onNotify) callbacks.onNotify("Pembersihan ruang gagal sementara. Sistem akan mencoba sekali lagi: " + (cleanupError.message || "kesalahan Firebase"), "error");
          scheduleFinishedRoomCleanup(5000);
          return;
        }
        cleanupScheduled = false;
        if (callbacks.onNotify) callbacks.onNotify("Pembersihan ruang gagal setelah percobaan ulang: " + (cleanupError.message || "kesalahan Firebase"), "error");
      }
    }, delayMs);
  }

  function handleRoomUpdate(room) {
    if (!room) {
      if (localClosing) return; // host sendiri yang menutup; alurnya ditangani disbandMabarRoom
      var prevStatus = activeRoomData && activeRoomData.status;
      var wasHost = isHost;
      resetRoomState();
      if (prevStatus === "finished" || wasHost) {
        if (callbacks.onNotify) callbacks.onNotify("Ruang Arena Game telah ditutup.", "info");
        return;
      }
      var closedMsg = prevStatus === "playing" ? "Room telah dibubarkan oleh moderator." : "Room dibatalkan oleh moderator.";
      if (typeof callbacks.onRoomClosed === "function") callbacks.onRoomClosed(closedMsg);
      else if (callbacks.onNotify) callbacks.onNotify(closedMsg, "info");
      return;
    }
    if (room.subject !== "indonesia") {
      if (callbacks.onNotify) callbacks.onNotify("Room ini tidak menggunakan subject Bahasa Indonesia yang didukung.", "error");
      return;
    }
    var wasWaiting = activeRoomData && activeRoomData.status === "waiting";
    activeRoomData = room;
    isHost = Boolean(currentUser && room.hostUid === currentUser.uid);
    if (elPreparing) elPreparing.classList.toggle("hidden", room.status !== "preparing");
    syncModPauseButton();
    renderLobbyUI();

    if (room.status === "playing" && hasLaunchedGame && !isHost) {
      if (typeof callbacks.onRoomPauseChanged === "function") {
        callbacks.onRoomPauseChanged(Boolean(room.paused));
      }
    }

    if (room.status === "playing" && !hasLaunchedGame) {
      var expected = Number(room.stageCount || 0) * Number(room.questionsPerStage || 0);
      var prepared = Array.isArray(room.missionData) ? room.missionData : [];
      var valid = expected > 0 && prepared.length === expected && prepared.every(function (item) { return window.LenteraContent.validateItem(item); });
      if (!valid) {
        if (callbacks.onNotify) callbacks.onNotify("Data soal ruang belum lengkap atau tidak valid. Permainan tidak dibuka.", "error");
        return;
      }
      hasLaunchedGame = true;
      if (isHost && room.hostMode === "moderator") {
        if (typeof callbacks.onOpenModeratorView === "function") callbacks.onOpenModeratorView(room);
        return;
      }
      var myDoc = activePlayers.find(function (player) { return currentUser && player.uid === currentUser.uid; });
      if (!myDoc) {
        hasLaunchedGame = false;
        return;
      }
      if (typeof callbacks.onStartSharedGame === "function") {
        var roomSeed = room.seed || room.code;
        var savedProg = currentUser ? readLocalProgress(activeRoomCode, currentUser.uid, roomSeed) : null;
        callbacks.onStartSharedGame({
          gameType: room.gameType || "lentera-quiz",
          subject: "indonesia",
          difficulty: room.difficulty || "sedang",
          stageCount: Number(room.stageCount) || 3,
          questionsPerStage: Number(room.questionsPerStage) || 10,
          seed: roomSeed,
          aiItems: prepared,
          useLocalFallback: false,
          resumeState: savedProg,
          character: getCurrentCharacter(),
          playerName: getPlayerUsername(),
          roomCode: activeRoomCode,
          isMabar: true,
          paused: Boolean(room.paused),
          teamId: myDoc.teamId || "solo",
          teamName: myDoc.teamName || "Individu"
        });
      }
    } else if (room.status === "waiting" && !wasWaiting) {
      hasLaunchedGame = false;
    } else if (room.status === "finished") {
      finishTransitionBusy = false;
      if (elPreparing) elPreparing.classList.add("hidden");
      showResultLeaderboard();
      if (callbacks.onShowRoomResults) callbacks.onShowRoomResults(room);
      if (isHost && !cleanupScheduled) {
        cleanupScheduled = true;
        cleanupAttempts = 0;
        scheduleFinishedRoomCleanup(12000);
      }
    }
  }

  function handlePlayersUpdate(list) {
    activePlayers = list || [];
    if (currentUser) {
      var me = activePlayers.find(function (player) { return player.uid === currentUser.uid; });
      if (me && me.kicked) {
        resetRoomState();
        if (callbacks.onKicked) callbacks.onKicked();
        return;
      }
    }
    renderLobbyUI();
    if (activeRoomData && activeRoomData.status === "playing" && !hasLaunchedGame) {
      handleRoomUpdate(activeRoomData);
      return;
    }
    if (isHost && activeRoomData && activeRoomData.status === "playing" && !finishTransitionBusy) {
      var participants = activePlayers.filter(function (player) { return !player.kicked; });
      if (participants.length > 0 && participants.every(function (player) { return player.finished === true; })) {
        finishTransitionBusy = true;
        FB.updateRoomState(activeRoomCode, { status: "finished", finishedAt: Date.now() }).then(function () {
          if (activeRoomData) activeRoomData.status = "finished";
        }).catch(function (finishError) {
          finishTransitionBusy = false;
          if (callbacks.onNotify) callbacks.onNotify("Gagal menyelesaikan room: " + (finishError.message || "kesalahan Firebase"), "error");
        });
      }
    }
    evaluateAndEnforceRoomHealth();
  }

  async function createMabarRoom(setupOverride) {
    if (!currentUser || !FB.isReady()) {
      if (callbacks.onNotify) callbacks.onNotify("Masuk dengan Google diperlukan untuk membuat ruang.", "error");
      return false;
    }
    if (activeRoomCode) {
      if (callbacks.onNotify) callbacks.onNotify("Kamu masih berada di ruang " + activeRoomCode + ". Keluar dari ruang itu dulu sebelum membuat ruang baru.", "info");
      return false;
    }
    var setup = setupOverride || (typeof callbacks.getGameSetupParams === "function" ? callbacks.getGameSetupParams() : {});
    var gameType = "lentera-quiz";
    var teamMode = setup.teamMode === "duo" ? "duo" : (setup.teamMode === "squad" ? "squad" : "");
    var teamSize = teamMode === "duo" ? 2 : (teamMode === "squad" ? 4 : 0);
    var teamCount = 0;
    var maxPlayers = Math.max(2, Math.min(getLimitMax(), Math.floor(Number(setup.maxPlayers) || 2)));
    var username = getPlayerUsername();
    var hostPlayer = { uid: currentUser.uid, name: username, characterId: getCurrentCharacter().id };
    cleanupSubscription();
    hasLaunchedGame = false;
    cleanupScheduled = false;
    for (var attempt = 0; attempt < 5; attempt++) {
      var candidate = generateRoomCode();
      var roomData = {
        hostMode: setup.hostMode || "play",
        gameType: gameType,
        subject: "indonesia",
        difficulty: setup.difficulty || "sedang",
        stageCount: Math.max(3, Math.min(10, Math.floor(Number(setup.stageCount) || 3))),
        questionsPerStage: Math.max(1, Math.min(10, Math.floor(Number(setup.questionsPerStage) || 10))),
        status: "waiting",
        maxPlayers: maxPlayers,
        seed: "",
        missionData: null,
        teamMode: teamMode,
        teamCount: teamCount,
        teamSize: teamSize
      };
      try {
        await FB.createRoom(candidate, roomData, hostPlayer);
        activeRoomCode = candidate;
        isHost = true;
        saveActiveRoomPersist(candidate);
        activeRoomData = Object.assign({}, roomData, { code: candidate, hostUid: currentUser.uid });
        stopPresence = FB.startRoomPresence(candidate, currentUser.uid);
        startRoomMonitors();
        unsubRoom = FB.subscribeRoom(candidate, handleRoomUpdate, handlePlayersUpdate, function (error) {
          if (callbacks.onNotify) callbacks.onNotify("Sinkronisasi ruang gagal: " + error.message, "error");
        });
        renderLobbyUI();
        if (callbacks.onNotify) callbacks.onNotify("Ruang Arena Game " + candidate + " dibuat.", "success");
        return true;
      } catch (error) {
        if (error && error.code === "room-exists") continue;
        var message = String((error && error.message) || "Gagal membuat ruang.");
        if (/permission/i.test(message)) message = "Firestore menolak pembuatan room. Periksa kecocokan dokumen awal dengan Security Rules yang aktif.";
        if (callbacks.onNotify) callbacks.onNotify(message, "error");
        return false;
      }
    }
    return false;
  }

  async function joinMabarRoom() {
    if (!currentUser || !FB.isReady()) {
      if (callbacks.onNotify) callbacks.onNotify("Masuk dengan Google diperlukan untuk bergabung ke ruang.", "error");
      return;
    }
    if (activeRoomCode) {
      if (callbacks.onNotify) callbacks.onNotify("Kamu masih berada di ruang " + activeRoomCode + ". Keluar dari ruang itu dulu sebelum bergabung ke ruang lain.", "info");
      return;
    }
    var username = getPlayerUsername();
    var code = (elRoomCodeInput.value || "").trim().toUpperCase();
    if (code.length < 4) {
      if (callbacks.onNotify) callbacks.onNotify("Masukkan kode ruang yang valid.", "error");
      return;
    }

    cleanupSubscription();
    isHost = false;
    hasLaunchedGame = false;

    try {
      var cloudRoom = await FB.joinRoom(code, {
        uid: currentUser.uid,
        name: username,
        characterId: getCurrentCharacter().id
      });
      activeRoomCode = code;
      isHost = cloudRoom.hostUid === currentUser.uid;
      saveActiveRoomPersist(code);
      stopPresence = FB.startRoomPresence(code, currentUser.uid);
      startRoomMonitors();
      unsubRoom = FB.subscribeRoom(code, handleRoomUpdate, handlePlayersUpdate);
      if (!isHost) stopHostWatch = FB.watchHostPresence(code, cloudRoom.hostUid, function () { handleHostDisconnected(code); });
      if (callbacks.onNotify) callbacks.onNotify("Berhasil bergabung ke ruang " + code + ".", "success");
    } catch (err) {
      var em2 = String((err && err.message) || ""); if (/permission/i.test(em2)) em2 = "Izin Firestore belum aktif di proyek lentera-id. Salin isi berkas firestore.rules ke Firebase Console -> Firestore -> Rules lalu Publish."; if (callbacks.onNotify) callbacks.onNotify(em2 || "Kode ruang tidak ditemukan.", "error");
    }
  }

  async function handleUpdateMaxPlayers() {
    if (!isHost || !activeRoomCode || !elLobbyMaxInput) return;
    var parsed = Number(elLobbyMaxInput.value.trim());
    var minAllowed = Math.max(2, activePlayers.length);
    var maxAllowed = getLimitMax();

    if (!Number.isInteger(parsed) || parsed < minAllowed || parsed > maxAllowed) {
      elLobbyMaxInput.value = String(Math.max(minAllowed, Math.min(maxAllowed, Math.round(parsed || minAllowed))));
      if (callbacks.onNotify) callbacks.onNotify("Batas pemain harus antara " + minAllowed + " dan " + maxAllowed + ".", "error");
      return;
    }

    try {
      await FB.updateRoomMaxPlayers(activeRoomCode, parsed);
      if (callbacks.onNotify) callbacks.onNotify("Batas pemain diubah menjadi " + parsed + ".", "success");
    } catch (err) {
      if (callbacks.onNotify) callbacks.onNotify(err.message || "Gagal mengubah batas pemain.", "error");
    }
  }

  async function hostStartMabar() {
    if (!isHost || !activeRoomCode || roomStartBusy) return;
    var room = activeRoomData || {};
    if (room.status !== "waiting" && room.status !== "preparing") {
      if (callbacks.onNotify) callbacks.onNotify("Room tidak berada pada status yang dapat dimulai.", "error");
      return;
    }
    var activeList = activePlayers.filter(function (player) { return !player.kicked; });
    if (!activeList.length) {
      if (callbacks.onNotify) callbacks.onNotify("Minimal harus ada satu peserta di dalam ruang.", "info");
      return;
    }
    var setup = typeof callbacks.getGameSetupParams === "function" ? callbacks.getGameSetupParams() : {};
    var stageCount = Math.max(3, Math.min(10, Number(room.stageCount || setup.stageCount) || 3));
    var questionsPerStage = Math.max(1, Math.min(10, Number(room.questionsPerStage || setup.questionsPerStage) || 10));
    var totalQuestions = stageCount * questionsPerStage;
    roomStartBusy = true;
    var startSession = roomSession;
    if (elHostStartBtn) { elHostStartBtn.disabled = true; elHostStartBtn.textContent = "Menyiapkan permainan..."; }
    if (elPreparing) { elPreparing.classList.remove("hidden"); elPreparing.textContent = "AI sedang menyiapkan soal..."; }
    try {
      if (activeRoomData.status === "waiting") {
        await FB.updateRoomState(activeRoomCode, { status: "preparing" });
        activeRoomData.status = "preparing";
      }
      await generateAndStartRoom(false);
    } catch (error) {
      if (startSession !== roomSession) return; // room sudah dibatalkan/dibubarkan: abaikan
      if (elPreparing) elPreparing.textContent = "Persiapan soal belum berhasil. Coba lagi atau gunakan bank soal lokal.";
      if (callbacks.onNotify) callbacks.onNotify("Gagal menyiapkan soal: " + (error.message || "kesalahan generator"), "error");
      if (callbacks.onQuestionRecovery) callbacks.onQuestionRecovery({
        retry: async function () {
          if (roomStartBusy) return false;
          roomStartBusy = true;
          try { await generateAndStartRoom(false); return true; }
          finally { roomStartBusy = false; }
        },
        fallback: async function () {
          if (roomStartBusy) return false;
          roomStartBusy = true;
          try { await generateAndStartRoom(true); return true; }
          finally { roomStartBusy = false; }
        }
      });
    } finally {
      if (startSession === roomSession) {
        roomStartBusy = false;
        if (elHostStartBtn) { elHostStartBtn.disabled = false; elHostStartBtn.textContent = "Coba mulai lagi"; }
      } else if (elHostStartBtn) {
        elHostStartBtn.disabled = false;
        elHostStartBtn.textContent = "Mulai Bermain";
      }
    }

    async function generateAndStartRoom(useFallback) {
      var aiItems;
      if (useFallback) {
        var localPool = window.LenteraContent.getBankItems("indonesia");
        if (localPool.length < totalQuestions) throw new Error("Bank soal lokal hanya memiliki " + localPool.length + " soal valid, sedangkan dibutuhkan " + totalQuestions + ". Soal cadangan tidak dapat digunakan tanpa pengulangan.");
        aiItems = window.LenteraContent.shuffle(localPool, window.LenteraContent.createRng("room-fallback-" + activeRoomCode + "-" + Date.now())).slice(0, totalQuestions);
      } else {
        if (typeof callbacks.onGenerateQuestions !== "function") throw new Error("Generator soal AI belum tersedia.");
        var generated = await callbacks.onGenerateQuestions({ subject: "indonesia", difficulty: room.difficulty || setup.difficulty || "sedang", count: totalQuestions, onlyMcq: false, seed: activeRoomCode });
        aiItems = generated && Array.isArray(generated.items) ? generated.items : [];
      }
      if (!Array.isArray(aiItems) || aiItems.length !== totalQuestions) throw new Error("Soal belum lengkap: " + (aiItems && aiItems.length || 0) + "/" + totalQuestions + ".");
      var seenPrompts = Object.create(null);
      aiItems = aiItems.map(function (item) {
        var valid = window.LenteraContent.validateItem(item);
        if (!valid) throw new Error("Ada soal dengan struktur tidak valid.");
        var key = valid.prompt.toLowerCase().replace(/\s+/g, " ").trim();
        if (seenPrompts[key]) throw new Error("Terdapat soal duplikat. Silakan coba generate ulang.");
        seenPrompts[key] = true;
        return valid;
      });
      if (startSession !== roomSession || !activeRoomCode) return; // room ditutup selagi soal disiapkan
      var seed = activeRoomCode + "-" + Date.now();
      await FB.updateRoomState(activeRoomCode, { missionData: aiItems, seed: seed });
      await FB.updateRoomState(activeRoomCode, { status: "playing", startedAt: Date.now() });
      if (elPreparing) elPreparing.classList.add("hidden");
      if (callbacks.onQuestionRecovery) callbacks.onQuestionRecovery(null);
    }
  }

  function pushPlayerUpdate(patch, forceImmediate) {
    if (!activeRoomCode || !currentUser) return Promise.reject(new Error("Tidak ada room atau pengguna aktif."));
    return FB.updatePlayerDoc(activeRoomCode, currentUser.uid, patch, forceImmediate);
  }


  function resetRoomState() {
    roomSession += 1;
    cleanupSubscription();
    stopRoomMonitors();
    hadRoomParticipants = false;
    autoClosingRoom = false;
    if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = null; }
    cleanupScheduled = false;
    cleanupAttempts = 0;
    finishTransitionBusy = false;
    roomStartBusy = false;
    localClosing = false;
    kickBusy = {};
    if (confirmResolve) closeConfirm(false);
    if (elPreparing) elPreparing.classList.add("hidden");
    if (elHostStartBtn) { elHostStartBtn.disabled = false; elHostStartBtn.textContent = "Mulai Bermain"; }
    if (callbacks.onQuestionRecovery) callbacks.onQuestionRecovery(null);
    activeRoomCode = null;
    activeRoomData = null;
    activePlayers = [];
    isHost = false;
    hasLaunchedGame = false;
    modActiveFilter = "all";
    warnCooldownMap = {};
    clearActiveRoomPersist();
    var modTabsEl = document.getElementById("mod-filter-tabs");
    if (modTabsEl) {
      Array.prototype.forEach.call(modTabsEl.querySelectorAll("[data-mod-filter]"), function (t) {
        var isAll = t.getAttribute("data-mod-filter") === "all";
        t.classList.toggle("active", isAll);
        t.setAttribute("aria-selected", isAll ? "true" : "false");
      });
    }
    renderLobbyUI();
  }

  function notifyError(error, fallback) {
    var message = String((error && error.message) || fallback || "Terjadi kesalahan.");
    if (/permission/i.test(message)) message = "Izin Firestore menolak aksi ini. Pastikan firestore.rules terbaru sudah dipublikasikan.";
    if (callbacks.onNotify) callbacks.onNotify(message, "error");
  }

  // Moderator/host mengeluarkan pemain lain (dipanggil lewat event delegation pada daftar moderator).
  async function kickPlayer(targetUid, targetName) {
    if (!isHost || !activeRoomCode || !currentUser) {
      if (callbacks.onNotify) callbacks.onNotify("Hanya moderator/pembuat ruang yang dapat mengeluarkan pemain.", "error");
      return false;
    }
    if (!targetUid || targetUid === currentUser.uid) {
      if (callbacks.onNotify) callbacks.onNotify("Kamu tidak dapat mengeluarkan dirimu sendiri.", "error");
      return false;
    }
    if (activeRoomData && targetUid === activeRoomData.hostUid) return false;
    if (activeRoomData && activeRoomData.status === "finished") return false;
    if (kickBusy[targetUid]) return false;
    var code = activeRoomCode;
    var session = roomSession;
    var displayName = targetName || "Pemain";
    var ok = await askConfirm("Keluarkan \"" + displayName + "\" dari ruangan? Pemain ini tidak dapat bergabung kembali ke ruang ini.", "Keluarkan pemain", "Keluarkan");
    if (!ok || session !== roomSession || activeRoomCode !== code) return false;
    kickBusy[targetUid] = true;
    renderLobbyUI();
    try {
      await FB.kickPlayer(code, targetUid);
      if (session === roomSession && callbacks.onNotify) callbacks.onNotify(displayName + " dikeluarkan dari ruangan.", "success");
      return true;
    } catch (err) {
      notifyError(err, "Gagal mengeluarkan pemain.");
      return false;
    } finally {
      if (session === roomSession) { delete kickBusy[targetUid]; renderLobbyUI(); }
    }
  }

  // Host: batalkan (sebelum game) atau bubarkan (kapan pun) room. Semua pemain otomatis dikembalikan ke menu.
  async function disbandMabarRoom(opts) {
    opts = opts || {};
    if (!isHost || !activeRoomCode || !currentUser) {
      if (callbacks.onNotify) callbacks.onNotify("Hanya moderator/pembuat ruang yang dapat membubarkan room.", "error");
      return false;
    }
    if (localClosing) return false;
    var code = activeRoomCode;
    var session = roomSession;
    var others = countOtherParticipants();
    if (!opts.skipConfirm && (opts.cancelMode ? others > 0 : true)) {
      var message = opts.cancelMode
        ? "Batalkan room ini? " + others + " pemain yang sudah masuk akan dikembalikan ke menu Arena Games."
        : "Bubarkan room ini? Permainan dihentikan dan semua pemain dikembalikan ke menu Arena Games.";
      var ok = await askConfirm(message, opts.cancelMode ? "Batalkan Room" : "Bubarkan Room", opts.cancelMode ? "Batalkan Room" : "Bubarkan Room");
      if (!ok || session !== roomSession || activeRoomCode !== code) return false;
    }
    localClosing = true; // cegah listener lokal menganggap ini penutupan oleh pihak lain
    try {
      await FB.disbandRoom(code);
    } catch (err) {
      if (session === roomSession) localClosing = false;
      notifyError(err, "Gagal membubarkan room.");
      return false;
    }
    if (session !== roomSession) return true;
    resetRoomState();
    if (callbacks.onLeftRoom) callbacks.onLeftRoom();
    if (callbacks.onNotify) callbacks.onNotify(opts.cancelMode ? "Room dibatalkan." : "Room dibubarkan. Semua pemain dikembalikan ke menu.", "success");
    return true;
  }

  // Pemain/host keluar dari ruangan lalu kembali ke menu Arena Games (lobby maupun saat bermain).
  async function leaveRoomToArena() {
    if (!activeRoomCode || !currentUser) {
      if (callbacks.onLeftRoom) callbacks.onLeftRoom();
      return true;
    }
    if (isHost) {
      var finishedRoom = Boolean(activeRoomData && activeRoomData.status === "finished");
      return disbandMabarRoom({ skipConfirm: finishedRoom || countOtherParticipants() === 0 });
    }
    var code = activeRoomCode;
    var uid = currentUser.uid;
    var session = roomSession;
    if (activeRoomData && activeRoomData.status === "playing" && hasLaunchedGame) {
      var ok = await askConfirm("Keluar dari ruangan? Progresmu di room ini akan hilang, sedangkan permainan tetap berlanjut untuk pemain lain.", "Keluar Ruangan", "Keluar");
      if (!ok) return false;
      if (session !== roomSession || activeRoomCode !== code) return true; // sudah berubah (di-kick/dibubarkan) saat dialog terbuka
    }
    // Matikan listener & timer lokal lebih dulu agar tidak ada trigger ganda (mis. game terbuka ulang).
    resetRoomState();
    if (callbacks.onLeftRoom) callbacks.onLeftRoom();
    try {
      await FB.leaveRoom(code, uid);
      if (callbacks.onNotify) callbacks.onNotify("Kamu keluar dari ruangan.", "info");
    } catch (err) {
      notifyError(err, "Gagal memperbarui data ruang saat keluar.");
    }
    return true;
  }

  // Kompatibilitas (dipakai saat logout): non-host keluar; host hanya boleh menutup bila tidak ada peserta lain.
  async function leaveMabarRoom() {
    if (activeRoomCode && currentUser) {
      var code = activeRoomCode;
      if (isHost) {
        if (countOtherParticipants() > 0) throw new Error("Bubarkan room dulu sebelum keluar, karena masih ada peserta di dalam ruang.");
        localClosing = true;
        try { await FB.disbandRoom(code); }
        catch (err) { localClosing = false; throw err; }
      } else {
        await FB.leaveRoom(code, currentUser.uid);
      }
    }
    resetRoomState();
  }

  // Moderator terputus mendadak (tab/browser ditutup): pemain keluar aman dan kembali ke menu.
  function handleHostDisconnected(code) {
    if (isHost || !currentUser || activeRoomCode !== code) return;
    if (activeRoomData && activeRoomData.status === "finished") return;
    var uid = currentUser.uid;
    resetRoomState();
    FB.leaveRoom(code, uid).catch(function () {});
    var msg = "Moderator terputus dari ruangan. Room ditutup dan kamu dikembalikan ke menu.";
    if (typeof callbacks.onRoomClosed === "function") callbacks.onRoomClosed(msg);
    else if (callbacks.onNotify) callbacks.onNotify(msg, "info");
  }

  function cleanupSubscription() {
    stopRoomMonitors();
    if (stopPresence) { stopPresence(); stopPresence = null; }
    if (stopHostWatch) { stopHostWatch(); stopHostWatch = null; }
    if (unsubRoom) { unsubRoom(); unsubRoom = null; }
  }

  function showResultLeaderboard() {
    if (!elResultLeaderboardWrap) return;
    var sorted = sortPlayers(activePlayers);
    if (activeRoomCode && sorted.length > 0) {
      elResultLeaderboardWrap.classList.remove("hidden");
      var title = document.getElementById("result-leaderboard-title");
      if (title) title.textContent = activeRoomData && activeRoomData.status === "finished" ? "Peringkat Akhir" : "Peringkat Sementara";
      var podium = document.getElementById("result-podium");
      if (podium) {
        podium.textContent = "";
        var podiumOrder = [
          { player: sorted[1], rank: 2, medal: "#2" },
          { player: sorted[0], rank: 1, medal: "#1" },
          { player: sorted[2], rank: 3, medal: "#3" }
        ];
        podiumOrder.forEach(function (entry) {
          var player = entry.player;
          if (!player) return;
          var card = document.createElement("div");
          card.className = "podium-place podium-rank-" + entry.rank;
          var medal = document.createElement("span");
          medal.className = "podium-medal";
          medal.textContent = entry.medal;
          var name = document.createElement("strong");
          name.textContent = player.name || "Pemain";
          var character = document.createElement("span");
          character.textContent = getCharById(player.characterId).name;
          var score = document.createElement("span");
          score.textContent = (Number(player.score) || 0) + " poin";
          card.appendChild(medal); card.appendChild(name); card.appendChild(character); card.appendChild(score);
          podium.appendChild(card);
        });
      }
      var remaining = sorted.slice(3);
      elResultLeaderboardList.classList.toggle("hidden", remaining.length === 0);
      renderLeaderboardInto(elResultLeaderboardList, remaining, remaining.length, 3);
    } else if (!(activeRoomData && activeRoomData.status === "finished" && elResultLeaderboardWrap && !elResultLeaderboardWrap.classList.contains("hidden"))) {
      elResultLeaderboardWrap.classList.add("hidden");
    }
  }


  function setUser(user) {
    currentUser = user;
    syncRosterFromUser(user);
    if (elUsernameInput && !elUsernameInput.value) {
      var saved = AUTH_STORE.getMabarUsername();
      elUsernameInput.value = saved || (user && user.name ? String(user.name).split(" ")[0] : "Pemain");
    }
  }

  function init(opts) {
    callbacks = Object.assign(callbacks, opts || {});

    elUsernameInput = null;
    elCoinsBadge = document.getElementById("user-coins-badge");
    elCharGrid = document.getElementById("character-selector-grid");
    elRoomCodeInput = document.getElementById("mabar-code-input");
    elBtnJoin = document.getElementById("btn-join-room");
    elLobbyActive = document.getElementById("mabar-active-lobby");
    elRoomCodeBadge = document.getElementById("mabar-room-code");
    elPlayerCountBadge = document.getElementById("mabar-player-count");
    elLobbyMaxWrap = document.getElementById("lobby-max-players-wrap");
    elLobbyMaxInput = document.getElementById("lobby-max-players-input");
    elBtnUpdateMax = document.getElementById("btn-update-max-players");
    elLobbyPlayersList = document.getElementById("mabar-players-list");
    elHostStartBtn = document.getElementById("btn-host-start-mabar");
    elLeaveRoomBtn = document.getElementById("btn-leave-room");
    elCopyCodeBtn = document.getElementById("btn-copy-room-code");
    elLobbyStatusText = document.getElementById("mabar-status-text");
    elLiveLeaderboardPanel = document.getElementById("live-leaderboard-panel");
    elLiveLeaderboardList = document.getElementById("live-leaderboard-list");
    elResultLeaderboardWrap = document.getElementById("result-leaderboard-wrap");
    elResultLeaderboardList = document.getElementById("result-leaderboard-list");
    elModTableBody = document.getElementById("moderator-lobby-tbody");
    elModLiveTbody = document.getElementById("moderator-live-tbody");
    elPreparing = document.getElementById("mabar-preparing");
    elHostControls = document.getElementById("host-room-controls");
    elCancelRoomBtn = document.getElementById("btn-cancel-room");
    elDisbandRoomBtn = document.getElementById("btn-disband-room");
    elConfirmModal = document.getElementById("room-confirm-modal");
    elConfirmTitle = document.getElementById("room-confirm-title");
    elConfirmMessage = document.getElementById("room-confirm-message");
    elConfirmOk = document.getElementById("btn-room-confirm-ok");
    elConfirmCancel = document.getElementById("btn-room-confirm-cancel");

    if (elConfirmOk) elConfirmOk.addEventListener("click", function () { closeConfirm(true); });
    if (elConfirmCancel) elConfirmCancel.addEventListener("click", function () { closeConfirm(false); });
    if (elConfirmModal) {
      elConfirmModal.addEventListener("click", function (e) { if (e.target === elConfirmModal) closeConfirm(false); });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && confirmResolve) closeConfirm(false);
      });
    }

    // Event delegation: kartu moderator dirender ulang setiap snapshot, jadi klik ditangkap di wadahnya.
    function onModeratorListClick(e) {
      var target = e.target;
      var warnBtn = target && target.closest ? target.closest("[data-warn-uid]") : null;
      if (warnBtn && !warnBtn.disabled) {
        e.preventDefault();
        var wUid = warnBtn.getAttribute("data-warn-uid");
        var wName = warnBtn.getAttribute("data-warn-name") || "Pemain";
        var now = Date.now();
        if (warnCooldownMap[wUid] && now - warnCooldownMap[wUid] < 8000) {
          if (callbacks.onNotify) callbacks.onNotify("Peringatan baru saja dikirim ke " + wName + ".", "info");
          return;
        }
        warnCooldownMap[wUid] = now;
        if (activeRoomCode && typeof FB.sendQuizEvent === "function") {
          FB.sendQuizEvent(activeRoomCode, wUid, {
            type: "mod-warn",
            fromUid: currentUser ? currentUser.uid : "",
            message: "Peringatan Moderator: tetap fokus di layar kuis."
          });
          if (callbacks.onNotify) callbacks.onNotify("Peringatan dikirim ke " + wName + ".", "info");
        }
        return;
      }
      var btn = target && target.closest ? target.closest("[data-kick-uid]") : null;
      if (!btn || btn.disabled) return;
      e.preventDefault();
      kickPlayer(btn.getAttribute("data-kick-uid"), btn.getAttribute("data-kick-name"));
    }
    if (elModTableBody) elModTableBody.addEventListener("click", onModeratorListClick);
    if (elModLiveTbody) elModLiveTbody.addEventListener("click", onModeratorListClick);

    var modPauseBtn = document.getElementById("btn-mod-toggle-pause");
    if (modPauseBtn) {
      modPauseBtn.addEventListener("click", async function () {
        if (!isHost || !activeRoomCode || !activeRoomData || activeRoomData.status !== "playing") return;
        var nextPaused = !Boolean(activeRoomData.paused);
        modPauseBtn.disabled = true;
        try {
          await FB.updateRoomState(activeRoomCode, { paused: nextPaused });
          if (activeRoomData) activeRoomData.paused = nextPaused;
          syncModPauseButton();
          if (typeof callbacks.onRoomPauseChanged === "function" && activeRoomData.hostMode !== "moderator") {
            callbacks.onRoomPauseChanged(nextPaused);
          }
          if (callbacks.onNotify) callbacks.onNotify(nextPaused ? "Permainan semua peserta dijeda." : "Permainan semua peserta dilanjutkan.", "info");
        } catch (err) {
          notifyError(err, "Gagal mengubah status jeda ruang.");
        } finally {
          modPauseBtn.disabled = false;
        }
      });
    }

    var modTabs = document.getElementById("mod-filter-tabs");
    if (modTabs) {
      modTabs.addEventListener("click", function (e) {
        var tab = e.target && e.target.closest ? e.target.closest("[data-mod-filter]") : null;
        if (!tab) return;
        modActiveFilter = tab.getAttribute("data-mod-filter") || "all";
        Array.prototype.forEach.call(modTabs.querySelectorAll("[data-mod-filter]"), function (t) {
          var on = t === tab;
          t.classList.toggle("active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
        });
        renderModeratorTableInto(elModLiveTbody, true);
      });
    }

    if (elCancelRoomBtn) elCancelRoomBtn.addEventListener("click", function () { disbandMabarRoom({ cancelMode: true }); });
    if (elDisbandRoomBtn) elDisbandRoomBtn.addEventListener("click", function () { disbandMabarRoom(); });

    if (elUsernameInput) {
      elUsernameInput.value = AUTH_STORE.getMabarUsername() || "";
      elUsernameInput.addEventListener("change", function () {
        var name = getPlayerUsername();
        if (activeRoomCode && currentUser) pushPlayerUpdate({ name: name }, true).catch(function (writeError) {
          if (callbacks.onNotify) callbacks.onNotify("Gagal menyimpan nama pemain: " + writeError.message, "error");
        });
      });
    }

    renderCharacterGrid();

    if (elBtnJoin) elBtnJoin.addEventListener("click", joinMabarRoom);
    if (elBtnUpdateMax) elBtnUpdateMax.addEventListener("click", handleUpdateMaxPlayers);
    if (elHostStartBtn) elHostStartBtn.addEventListener("click", hostStartMabar);
    if (elLeaveRoomBtn) elLeaveRoomBtn.addEventListener("click", function () {
      leaveRoomToArena().catch(function (leaveError) {
        if (callbacks.onNotify) callbacks.onNotify((leaveError && leaveError.message) || "Gagal keluar dari ruang.", "error");
      });
    });
    var skillModal = document.getElementById("hero-skill-modal");
    var btnCloseSkill = document.getElementById("btn-close-hero-skill");
    var btnOkSkill = document.getElementById("btn-ok-hero-skill");
    if (btnCloseSkill) btnCloseSkill.addEventListener("click", closeHeroSkillModal);
    if (btnOkSkill) btnOkSkill.addEventListener("click", closeHeroSkillModal);
    if (skillModal) {
      skillModal.addEventListener("click", function (e) {
        if (e.target === skillModal) closeHeroSkillModal();
      });
    }

    if (elCopyCodeBtn) {
      elCopyCodeBtn.addEventListener("click", function () {
        if (!activeRoomCode) return;
        if (!navigator.clipboard) { if (callbacks.onNotify) callbacks.onNotify("Fitur salin tidak tersedia di browser ini.", "error"); return; }
        navigator.clipboard.writeText(activeRoomCode).then(function () {
          if (callbacks.onNotify) callbacks.onNotify("Kode ruang " + activeRoomCode + " disalin.", "success");
        }).catch(function (copyError) {
          if (callbacks.onNotify) callbacks.onNotify("Gagal menyalin kode: " + copyError.message, "error");
        });
      });
    }

    var closingHandled = false;
    function onTabClosingLeave() {
      if (closingHandled) return;
      closingHandled = true;
      stopRoomMonitors();
      if (!activeRoomCode || !currentUser) return;
      if (typeof FB.sendBeaconLeave === "function") {
        FB.sendBeaconLeave(activeRoomCode, currentUser.uid, isHost);
      }
      if (countOtherParticipants() === 0 && typeof FB.closeAndCleanupRoom === "function") {
        FB.closeAndCleanupRoom(activeRoomCode, "tab-closed");
      }
    }
    window.addEventListener("pageshow", function () { closingHandled = false; });
    window.addEventListener("pagehide", onTabClosingLeave);
    window.addEventListener("beforeunload", onTabClosingLeave);
  }

  async function tryResumeActiveRoom(user) {
    var targetUser = user || currentUser;
    if (!targetUser || !targetUser.uid || activeRoomCode || !FB.isReady() || typeof FB.resumeRoomSession !== "function") {
      return false;
    }
    var saved = loadActiveRoomPersist(targetUser.uid);
    if (!saved || !saved.roomCode) return false;
    currentUser = targetUser;
    var resumed = await FB.resumeRoomSession(saved.roomCode, targetUser.uid);
    if (!resumed || !resumed.room) {
      clearActiveRoomPersist();
      return false;
    }
    cleanupSubscription();
    activeRoomCode = saved.roomCode;
    isHost = Boolean(resumed.isHost);
    hasLaunchedGame = false;
    activeRoomData = Object.assign({}, resumed.room, { code: saved.roomCode });
    stopPresence = FB.startRoomPresence(saved.roomCode, targetUser.uid);
    startRoomMonitors();
    unsubRoom = FB.subscribeRoom(saved.roomCode, handleRoomUpdate, handlePlayersUpdate, function (err) {
      if (callbacks.onNotify) callbacks.onNotify("Sinkronisasi ruang gagal: " + err.message, "error");
    });
    if (!isHost) {
      stopHostWatch = FB.watchHostPresence(saved.roomCode, resumed.room.hostUid, function () {
        handleHostDisconnected(saved.roomCode);
      });
    }
    renderLobbyUI();
    handleRoomUpdate(activeRoomData);
    return true;
  }

  function sweepStaleRooms(force) {
    if (!FB || typeof FB.sweepStaleRooms !== "function") return Promise.resolve({ swept: 0 });
    return FB.sweepStaleRooms({ force: Boolean(force) });
  }

  return {
    init: init,
    setUser: setUser,
    addCoins: addCoins,
    createMabarRoom: createMabarRoom,
    getCurrentCharacter: getCurrentCharacter,
    getPlayerUsername: getPlayerUsername,
    updatePlayerName: updatePlayerName,
    pushPlayerUpdate: pushPlayerUpdate,
    saveLocalProgress: saveLocalProgress,
    tryResumeActiveRoom: tryResumeActiveRoom,
    sweepStaleRooms: sweepStaleRooms,
    isPlayerHeartbeatActive: isPlayerHeartbeatActive,
    countActivePlayersNow: countActivePlayersNow,
    evaluateAndEnforceRoomHealth: evaluateAndEnforceRoomHealth,
    getActivePlayers: function () { return activePlayers.slice(); },
    showResultLeaderboard: showResultLeaderboard,
    resetLaunchFlag: function () { hasLaunchedGame = false; },
    isInRoom: function () { return Boolean(activeRoomCode); },
    leaveMabarRoom: leaveMabarRoom,
    leaveRoomToArena: leaveRoomToArena,
    disbandMabarRoom: disbandMabarRoom,
    kickPlayer: kickPlayer,
    isHost: function () { return Boolean(activeRoomCode && isHost); }
  };
})();
