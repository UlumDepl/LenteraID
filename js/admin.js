/**
 * Controller Panel Admin Lentera ID
 * - Autentikasi khusus akun Google yang terdaftar pada koleksi Firestore admins/{email}.
 * - Membaca seluruh data pengguna, ruang Mabar aktif, dan log hanya dari Firestore.
 * - Otomatis keluar setelah 30 menit tidak ada aktivitas.
 */
(function () {
  var CFG = window.LENTERA_CONFIG;
  var FB = window.FirebaseBridge;

  var GAME_NAMES = {
    "lentera-quiz": "Lentera Kuis"
  };

  var authCheckingScreen = document.getElementById("admin-auth-checking");
  var loginScreen = document.getElementById("admin-login-screen");
  var adminShell = document.getElementById("admin-shell");
  var authError = document.getElementById("admin-auth-error");
  var adminIdentity = document.getElementById("admin-identity");
  var btnAdminGoogle = document.getElementById("btn-admin-google");
  var btnSweepRooms = document.getElementById("btn-sweep-stale-rooms");
  var btnClearLogs = document.getElementById("btn-clear-admin-logs");
  var confirmClearModal = document.getElementById("admin-confirm-modal");
  var btnCancelClearLogs = document.getElementById("btn-cancel-clear-logs");
  var btnConfirmClearLogs = document.getElementById("btn-confirm-clear-logs");

  var kpiOnlineUsers = document.getElementById("kpi-online-users");
  var kpiTotalUsers = document.getElementById("kpi-total-users");
  var kpiActiveRooms = document.getElementById("kpi-active-rooms");
  var kpiAnomaly = document.getElementById("kpi-anomaly");
  var kpiBlocked = document.getElementById("kpi-blocked");

  var searchInput = document.getElementById("search-user");
  var filterSelect = document.getElementById("filter-status");
  var tbody = document.getElementById("admin-user-tbody");
  var roomsListEl = document.getElementById("admin-rooms-list");
  var roomsCountBadge = document.getElementById("admin-rooms-count-badge");
  var logList = document.getElementById("admin-log-list");
  var logsCountBadge = document.getElementById("admin-logs-count-badge");
  var liveClockEl = document.getElementById("live-clock-wib");

  var blockModal = document.getElementById("block-modal");
  var modalTargetUser = document.getElementById("modal-target-user");
  var blockReasonInput = document.getElementById("block-reason-input");

  var unsubUsers = null;
  var unsubRooms = null;
  var unsubLogs = null;
  var liveTickTimer = null;

  var firestoreUsers = [];
  var firestoreRooms = [];
  var firestoreLogs = [];
  var pendingTarget = null;
  var lastInteractionAt = Date.now();
  var isAdminActive = false;

  function showAuthError(msg) {
    authError.textContent = msg;
    authError.classList.remove("hidden");
  }

  function clearAuthError() {
    authError.textContent = "";
    authError.classList.add("hidden");
  }

  function touchActivity() { lastInteractionAt = Date.now(); }

  function updateLiveClock() {
    if (!liveClockEl) return;
    var now = new Date();
    var dateStr = now.toLocaleDateString("id-ID", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
    var timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    liveClockEl.textContent = dateStr + " \u2022 " + timeStr + " WIB";
  }

  function isUserOnline(user) {
    if (!user || !user.isOnline) return false;
    var last = Number(user.lastActiveAt || 0);
    return last > 0 && (Date.now() - last) <= CFG.ONLINE_TIMEOUT_MS;
  }

  function formatLastSeen(ts) {
    if (!ts) return "Belum ada aktivitas";
    return (window.LenteraUtils && window.LenteraUtils.formatRelativeTime)
      ? window.LenteraUtils.formatRelativeTime(ts)
      : "-";
  }

  function classifyAccount(user) {
    if (user.isBlocked) return "blocked";
    if ((user.requests || 0) >= CFG.ANOMALY_THRESHOLD) return "anomaly";
    return "active";
  }

  function createEl(tag, className, text) {
    return (window.LenteraUtils && window.LenteraUtils.createEl)
      ? window.LenteraUtils.createEl(tag, className, text)
      : document.createElement(tag);
  }

  function renderDashboard() {
    if (!isAdminActive) return;

    var timeoutMs = CFG.ADMIN_SESSION_TIMEOUT_MS || 1800000;
    if (Date.now() - lastInteractionAt > timeoutMs) {
      forceLogoutAdmin("Sesi berakhir karena 30 menit tidak ada aktivitas. Silakan masuk kembali.");
      return;
    }

    updateLiveClock();

    var sortedUsers = firestoreUsers.slice().sort(function (a, b) {
      var onlineDiff = Number(isUserOnline(b)) - Number(isUserOnline(a));
      if (onlineDiff !== 0) return onlineDiff;
      return Number(b.lastActiveAt || 0) - Number(a.lastActiveAt || 0);
    });

    var sortedRooms = firestoreRooms.slice().sort(function (a, b) {
      return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
    });

    var queryText = searchInput.value.trim().toLowerCase();
    var statusFilter = filterSelect.value;

    kpiOnlineUsers.textContent = String(sortedUsers.filter(isUserOnline).length);
    kpiTotalUsers.textContent = String(sortedUsers.length);
    kpiActiveRooms.textContent = String(sortedRooms.length);
    kpiAnomaly.textContent = String(sortedUsers.filter(function (u) { return classifyAccount(u) === "anomaly"; }).length);
    kpiBlocked.textContent = String(sortedUsers.filter(function (u) { return Boolean(u.isBlocked); }).length);

    var filtered = sortedUsers.filter(function (u) {
      var matchesText =
        String(u.name || "").toLowerCase().includes(queryText) ||
        String(u.email || "").toLowerCase().includes(queryText);
      var accStatus = classifyAccount(u);
      var online = isUserOnline(u);
      var matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "online" && online) ||
        accStatus === statusFilter;
      return matchesText && matchesStatus;
    });

    tbody.textContent = "";
    if (filtered.length === 0) {
      var emptyRow = document.createElement("tr");
      var emptyCell = createEl("td", "", "Belum ada pengguna yang cocok.");
      emptyCell.colSpan = 6;
      emptyCell.style.textAlign = "center";
      emptyCell.style.color = "var(--text-secondary)";
      emptyCell.style.padding = "24px";
      emptyRow.appendChild(emptyCell);
      tbody.appendChild(emptyRow);
    } else {
      filtered.forEach(function (user) {
        var online = isUserOnline(user);
        var accStatus = classifyAccount(user);
        var tr = document.createElement("tr");

        var tdUser = document.createElement("td");
        tdUser.appendChild(createEl("strong", "", user.name || "Pengguna"));
        tdUser.appendChild(document.createElement("br"));
        var emailSmall = createEl("small", "", user.email || "-");
        emailSmall.style.color = "var(--text-secondary)";
        tdUser.appendChild(emailSmall);
        tr.appendChild(tdUser);

        var tdPresence = document.createElement("td");
        var pCell = createEl("div", "presence-cell");
        if (online) {
          var pBadge = createEl("span", "presence-badge presence-online");
          pBadge.appendChild(createEl("span", "pulse-dot"));
          pBadge.appendChild(document.createTextNode(" Online"));
          pCell.appendChild(pBadge);
          pCell.appendChild(createEl("span", "presence-meta", user.currentActivity || "Aktif"));
        } else {
          pCell.appendChild(createEl("span", "presence-badge presence-offline", "Offline"));
          pCell.appendChild(createEl("span", "presence-meta", formatLastSeen(user.lastActiveAt)));
        }
        tdPresence.appendChild(pCell);
        tr.appendChild(tdPresence);

        var tdReq = document.createElement("td");
        tdReq.appendChild(createEl("strong", "", String(user.requests || 0)));
        tdReq.appendChild(document.createTextNode(" / " + CFG.MAX_REQUESTS_PER_HOUR));
        tr.appendChild(tdReq);

        tr.appendChild(createEl("td", "", String(user.bestQuizScore || 0)));

        var tdStatus = document.createElement("td");
        var badgeClass = accStatus === "blocked" ? "badge badge-blocked"
          : accStatus === "anomaly" ? "badge badge-anomaly" : "badge badge-ok";
        var badgeLabel = accStatus === "blocked" ? "Diblokir"
          : accStatus === "anomaly" ? "Anomali" : "Normal";
        tdStatus.appendChild(createEl("span", badgeClass, badgeLabel));
        if (user.blockReason) tdStatus.appendChild(createEl("div", "presence-meta", user.blockReason));
        tr.appendChild(tdStatus);

        var tdAct = document.createElement("td");
        var group = createEl("div", "action-group");
        var btnToggle = createEl(
          "button",
          user.isBlocked ? "btn btn-secondary btn-sm" : "btn btn-danger btn-sm",
          user.isBlocked ? "Buka blokir" : "Blokir"
        );
        btnToggle.type = "button";
        btnToggle.dataset.action = user.isBlocked ? "unblock" : "block";
        btnToggle.dataset.uid = user.uid;
        group.appendChild(btnToggle);

        var btnReset = createEl("button", "btn btn-outline btn-sm", "Reset kuota");
        btnReset.type = "button";
        btnReset.dataset.action = "reset";
        btnReset.dataset.uid = user.uid;
        group.appendChild(btnReset);

        tdAct.appendChild(group);
        tr.appendChild(tdAct);
        tbody.appendChild(tr);
      });
    }

    if (roomsCountBadge) roomsCountBadge.textContent = String(sortedRooms.length);
    if (roomsListEl) {
      roomsListEl.textContent = "";
      if (!sortedRooms.length) {
        roomsListEl.appendChild(createEl("div", "admin-empty-state", "Belum ada ruang Arena Game aktif saat ini."));
      } else {
        sortedRooms.forEach(function (rm) {
          var row = document.createElement("article");
          row.className = "admin-room-row";
          var stale = typeof FB.isRoomStale === "function" ? FB.isRoomStale(rm, Date.now()) : false;

          var ident = createEl("div", "admin-room-ident");
          ident.appendChild(createEl("strong", "admin-room-code", rm.code || "-"));
          ident.appendChild(createEl("span", "admin-room-host", "Host: " + (rm.hostName || "-")));
          row.appendChild(ident);

          row.appendChild(createEl("div", "admin-room-meta", (GAME_NAMES[rm.gameType] || rm.gameType || "-") + " \u2022 " + (rm.stageCount || 3) + " stage"));
          row.appendChild(createEl("div", "admin-room-players tabular-nums", String(rm.playerCount || 0) + " / " + String(rm.maxPlayers || 0) + " pemain"));

          var statusWrap = createEl("div", "admin-room-status");
          var statusClass = stale ? "badge badge-stale" : (rm.paused ? "badge badge-anomaly" : (rm.status === "playing" ? "badge badge-ok" : "badge badge-anomaly"));
          var statusLabel = stale ? "Macet / Kosong" : (rm.paused ? "Dijeda" : (rm.status === "playing" ? "Sedang bermain" : "Menunggu di lobby"));
          statusWrap.appendChild(createEl("span", statusClass, statusLabel));
          row.appendChild(statusWrap);

          row.appendChild(createEl("div", "admin-room-time tabular-nums", formatLastSeen(rm.lastProgressAt || rm.updatedAt || rm.createdAt)));
          roomsListEl.appendChild(row);
        });
      }
    }
  }

  function renderLogs() {
    if (logsCountBadge) logsCountBadge.textContent = String(firestoreLogs.length);
    logList.textContent = "";
    if (btnClearLogs) btnClearLogs.disabled = firestoreLogs.length === 0;
    if (!firestoreLogs.length) {
      var liEmpty = createEl("li", "admin-empty-state log-empty", "Belum ada aktivitas admin tercatat di Firestore.");
      logList.appendChild(liEmpty);
      return;
    }
    firestoreLogs.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "admin-log-row";
      var main = createEl("div", "admin-log-main");
      main.appendChild(createEl("span", "admin-log-dot"));
      main.appendChild(createEl("span", "admin-log-msg", item.message || ""));
      li.appendChild(main);
      li.appendChild(createEl("span", "log-time tabular-nums", item.time || ""));
      logList.appendChild(li);
    });
  }

  function openClearLogsModal() {
    touchActivity();
    if (!firestoreLogs.length || !confirmClearModal) return;
    confirmClearModal.classList.remove("hidden");
  }

  function closeClearLogsModal() {
    if (confirmClearModal) confirmClearModal.classList.add("hidden");
  }

  async function confirmClearLogs() {
    touchActivity();
    if (!isAdminActive || typeof FB.clearAdminLogs !== "function") return;
    if (btnConfirmClearLogs) { btnConfirmClearLogs.disabled = true; btnConfirmClearLogs.textContent = "Membersihkan..."; }
    try {
      await FB.clearAdminLogs();
      firestoreLogs = [];
      renderLogs();
      closeClearLogsModal();
    } catch (err) {
      closeClearLogsModal();
      showAuthError("Gagal membersihkan log admin: " + (err.message || err.code));
    } finally {
      if (btnConfirmClearLogs) { btnConfirmClearLogs.disabled = false; btnConfirmClearLogs.textContent = "Ya, Bersihkan"; }
    }
  }

  function findUserByUid(uid) {
    return firestoreUsers.find(function (u) { return u.uid === uid; }) || null;
  }

  function openBlockModal(uid) {
    touchActivity();
    var user = findUserByUid(uid);
    if (!user) return;
    pendingTarget = user;
    modalTargetUser.textContent = (user.name || "Pengguna") + " \u2022 " + (user.email || "-");
    blockReasonInput.value = user.blockReason || "Aktivitas anomali / penggunaan berlebih";
    blockModal.classList.remove("hidden");
    blockReasonInput.focus();
  }

  function closeBlockModal() {
    pendingTarget = null;
    blockModal.classList.add("hidden");
  }

  async function confirmBlock() {
    touchActivity();
    if (!pendingTarget) return;
    var reason = blockReasonInput.value.trim() || "Diblokir oleh administrator";
    try {
      await FB.setUserBlock(pendingTarget.uid, true, reason);
      await FB.addAdminLog("Blokir: " + pendingTarget.email + " \u2014 " + reason);
      closeBlockModal();
    } catch (err) {
      showAuthError("Gagal memblokir akun: " + (err.message || err.code));
    }
  }

  async function unblockUser(uid) {
    touchActivity();
    var user = findUserByUid(uid);
    if (!user) return;
    try {
      await FB.setUserBlock(user.uid, false, "");
      await FB.addAdminLog("Buka blokir: " + user.email);
    } catch (err) {
      showAuthError("Gagal membuka blokir: " + (err.message || err.code));
    }
  }

  async function handleResetQuota(uid) {
    touchActivity();
    var user = findUserByUid(uid);
    if (!user) return;
    try {
      await FB.resetQuota(user.uid);
      await FB.addAdminLog("Reset kuota: " + user.email);
    } catch (err) {
      showAuthError("Gagal mereset kuota: " + (err.message || err.code));
    }
  }

  function stopAdminListeners() {
    if (unsubUsers) { unsubUsers(); unsubUsers = null; }
    if (unsubRooms) { unsubRooms(); unsubRooms = null; }
    if (unsubLogs) { unsubLogs(); unsubLogs = null; }
    if (liveTickTimer) { clearInterval(liveTickTimer); liveTickTimer = null; }
  }

  function startAdminListeners() {
    stopAdminListeners();
    unsubUsers = FB.subscribeAllUsers(
      function (list) { firestoreUsers = list; renderDashboard(); },
      function (err) {
        tbody.textContent = "";
        var tr = document.createElement("tr");
        var td = createEl("td", "", "Gagal memuat data Firestore: " + (err.message || err.code));
        td.colSpan = 6;
        td.style.color = "var(--danger)";
        tr.appendChild(td);
        tbody.appendChild(tr);
      }
    );
    unsubRooms = FB.subscribeActiveRooms(function (list) {
      firestoreRooms = list;
      renderDashboard();
    });
    unsubLogs = FB.subscribeAdminLogs(function (list) {
      firestoreLogs = list;
      renderLogs();
    });
    var slowRefreshTicks = 0;
    liveTickTimer = setInterval(function () {
      if (!isAdminActive) return;
      var timeoutMs = CFG.ADMIN_SESSION_TIMEOUT_MS || 1800000;
      if (Date.now() - lastInteractionAt > timeoutMs) {
        forceLogoutAdmin("Sesi berakhir karena 30 menit tidak ada aktivitas. Silakan masuk kembali.");
        return;
      }
      updateLiveClock();
      slowRefreshTicks += 1;
      if (slowRefreshTicks >= 15) {
        slowRefreshTicks = 0;
        if (!document.hidden) renderDashboard();
      }
    }, 1000);
    if (typeof FB.sweepStaleRooms === "function") {
      FB.sweepStaleRooms({ force: false }).catch(function () {});
    }
  }

  async function handleSweepStaleRooms() {
    touchActivity();
    if (!isAdminActive || typeof FB.sweepStaleRooms !== "function") return;
    if (btnSweepRooms) { btnSweepRooms.disabled = true; btnSweepRooms.textContent = "Membersihkan..."; }
    try {
      var res = await FB.sweepStaleRooms({ force: true, checkPlayers: true });
      var count = (res && res.swept) || 0;
      await FB.addAdminLog("Menutup " + count + " ruang kosong/macet");
      renderDashboard();
    } catch (err) {
      showAuthError("Gagal membersihkan ruang kosong/macet: " + (err.message || err.code));
    } finally {
      if (btnSweepRooms) { btnSweepRooms.disabled = false; btnSweepRooms.textContent = "Tutup Ruang Kosong"; }
    }
  }

  async function forceLogoutAdmin(reasonMsg) {
    isAdminActive = false;
    stopAdminListeners();
    firestoreUsers = [];
    firestoreRooms = [];
    firestoreLogs = [];
    try { await FB.logout(); } catch (e) {}
    adminShell.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    if (reasonMsg) showAuthError(reasonMsg);
  }

  function hideCheckingScreen() {
    if (authCheckingScreen) authCheckingScreen.classList.add("hidden");
  }

  if (FB.isReady()) {
    FB.onAuthChanged(async function (fbUser) {
      hideCheckingScreen();
      if (!fbUser) {
        isAdminActive = false;
        stopAdminListeners();
        adminShell.classList.add("hidden");
        loginScreen.classList.remove("hidden");
        return;
      }

      var email = String(fbUser.email || "").trim().toLowerCase();
      var allowed = await FB.checkIsAdmin(email);
      if (!allowed) {
        isAdminActive = false;
        stopAdminListeners();
        adminShell.classList.add("hidden");
        loginScreen.classList.remove("hidden");
        showAuthError("Akses ditolak: akun " + email + " tidak terdaftar sebagai admin resmi Lentera ID.");
        return;
      }

      clearAuthError();
      isAdminActive = true;
      touchActivity();
      adminIdentity.textContent = email;
      loginScreen.classList.add("hidden");
      adminShell.classList.remove("hidden");
      renderDashboard();
      renderLogs();
      startAdminListeners();
    });
  } else {
    hideCheckingScreen();
    loginScreen.classList.remove("hidden");
    showAuthError("Layanan Firebase tidak dapat dimuat. Periksa koneksi internet Anda.");
  }

  btnAdminGoogle.addEventListener("click", async function () {
    clearAuthError();
    if (window.location.protocol === "file:") {
      showAuthError("Masuk dengan Google memerlukan alamat web (HTTP atau HTTPS), seperti Live Server atau GitHub Pages.");
      return;
    }
    btnAdminGoogle.disabled = true;
    try {
      await FB.loginWithGoogle(true, true);
    } catch (err) {
      if (err.code !== "auth/popup-closed-by-user") {
        showAuthError("Gagal masuk dengan Google: " + (err.message || err.code));
      }
    } finally {
      btnAdminGoogle.disabled = false;
    }
  });

  document.getElementById("btn-admin-logout").addEventListener("click", function () { forceLogoutAdmin(""); });
  searchInput.addEventListener("input", function () { touchActivity(); renderDashboard(); });
  filterSelect.addEventListener("change", function () { touchActivity(); renderDashboard(); });

  tbody.addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-action]");
    if (!btn) return;
    var action = btn.dataset.action;
    var uid = btn.dataset.uid;
    if (action === "block") openBlockModal(uid);
    else if (action === "unblock") unblockUser(uid);
    else if (action === "reset") handleResetQuota(uid);
  });

  document.getElementById("btn-cancel-block").addEventListener("click", closeBlockModal);
  document.getElementById("btn-confirm-block").addEventListener("click", confirmBlock);
  if (btnSweepRooms) btnSweepRooms.addEventListener("click", handleSweepStaleRooms);
  if (btnClearLogs) btnClearLogs.addEventListener("click", openClearLogsModal);
  if (btnCancelClearLogs) btnCancelClearLogs.addEventListener("click", closeClearLogsModal);
  if (btnConfirmClearLogs) btnConfirmClearLogs.addEventListener("click", confirmClearLogs);
  if (confirmClearModal) {
    confirmClearModal.addEventListener("click", function (e) { if (e.target === confirmClearModal) closeClearLogsModal(); });
  }

  ["click", "keydown", "mousemove"].forEach(function (ev) {
    document.addEventListener(ev, touchActivity, { passive: true });
  });
  window.addEventListener("pagehide", stopAdminListeners);
})();
