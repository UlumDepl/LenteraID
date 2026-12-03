/**
 * Controller Utama Web Pengguna Lentera ID
 * - Masuk khusus menggunakan akun Google.
 * - Chatbot Bahasa Indonesia (EYD V & KBBI) dengan persona mentor yang luwes, quick suggestions SARAN, dan sanitasi output.
 * - Onboarding profil saat login pertama kali (nama panggilan + karakter awal gratis).
 * - Tautan Panel Admin hanya tampil untuk akun yang terdaftar di CONFIG.ADMIN_EMAILS.
 * - Terhubung ke Arena Game, Mabar, dan Moderator Anti-Curang secara independen.
 */
(function () {
  var CFG = window.LENTERA_CONFIG;
  var STR = window.LENTERA_STRINGS;
  var FB = window.FirebaseBridge;
  var STORE = window.LenteraStore;
  var AUTH_STORE = window.LenteraAuthStorage;
  var ENGINE = window.LenteraEngine;
  var CONTENT = window.LenteraContent;
  var GAME_MGR = window.LenteraGameManager;
  var MABAR = window.LenteraMabar;

  var currentUser = null;
  var unsubscribeUserDoc = null;
  var heartbeatTimer = null;
  var currentView = "chat";
  var isSendingChat = false;

  var chatSessions = [];
  var activeSessionId = null;
  var hasAttemptedSoloResume = false;
  var hasAttemptedMabarResume = false;

  // DOM References
  var loginScreen = document.getElementById("login-screen");
  var loginError = document.getElementById("login-error");
  var rememberLoginCheckbox = document.getElementById("remember-login");
  var btnGoogleLogin = document.getElementById("btn-google-login");

  var appShell = document.getElementById("app-shell");
  var sidebar = document.getElementById("sidebar");
  var sidebarBackdrop = document.getElementById("sidebar-backdrop");
  var historyList = document.getElementById("chat-history-list");
  var viewTitle = document.getElementById("view-title");
  var viewSubtitle = document.getElementById("view-subtitle");
  var blockedBanner = document.getElementById("blocked-banner");
  var blockedReason = document.getElementById("blocked-reason");

  var chatMessages = document.getElementById("chat-messages");
  var chatForm = document.getElementById("chat-form");
  var chatInput = document.getElementById("chat-input");
  var btnSend = document.getElementById("btn-send");
  var quotaText = document.getElementById("quota-text");
  var quotaBar = document.getElementById("quota-bar");
  var toastContainer = document.getElementById("toast-container");
  var btnOpenProfile = document.getElementById("btn-open-profile");
  var profileModal = document.getElementById("profile-modal");
  var profileModalAvatar = document.getElementById("profile-modal-avatar");
  var profileModalEmail = document.getElementById("profile-modal-email");
  var profileNameForm = document.getElementById("profile-name-form");
  var profileNameInput = document.getElementById("profile-name-input");
  var btnCancelProfile = document.getElementById("btn-cancel-profile");

  function showToast(message, type) {
    if (!toastContainer) return;
    var el = document.createElement("div");
    el.className = "toast toast-" + (type || "info");
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(function () { el.remove(); }, 3500);
  }

  function showLoginError(msg) {
    loginError.textContent = msg;
    loginError.classList.remove("hidden");
  }

  function clearLoginError() {
    loginError.textContent = "";
    loginError.classList.add("hidden");
  }

  function escapeHtml(str) {
    return (window.LenteraUtils && window.LenteraUtils.escapeHtml)
      ? window.LenteraUtils.escapeHtml(str)
      : String(str || "");
  }

  function sanitizeAllowedHtml(rawHtml) {
    var ALLOWED_TAGS = {
      P: true, H4: true, UL: true, OL: true, LI: true,
      STRONG: true, EM: true, CODE: true, PRE: true, BLOCKQUOTE: true, BR: true
    };
    var doc = new DOMParser().parseFromString("<div>" + rawHtml + "</div>", "text/html");
    var root = doc.body.firstChild;
    if (!root) return "";

    function cleanNode(node) {
      var children = Array.prototype.slice.call(node.childNodes);
      children.forEach(function (child) {
        if (child.nodeType === 1) {
          if (!ALLOWED_TAGS[child.tagName]) {
            var txt = doc.createTextNode(child.textContent || "");
            node.replaceChild(txt, child);
            return;
          }
          while (child.attributes.length > 0) {
            child.removeAttribute(child.attributes[0].name);
          }
          cleanNode(child);
        } else if (child.nodeType !== 3) {
          node.removeChild(child);
        }
      });
    }
    cleanNode(root);
    return root.innerHTML;
  }

  function renderCleanOutput(text) {
    var safe = escapeHtml(text);
    safe = safe.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_, __, code) {
      return "\n<pre><code>" + code.trim() + "</code></pre>\n";
    });
    safe = safe.replace(/`([^`]+)`/g, "<code>$1</code>");
    safe = safe.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    safe = safe.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    safe = safe.replace(/(^|\s)\*(\s|$)/g, "$1$2");

    var lines = safe.split(/\n/);
    var html = [];
    var listType = null;

    function closeList() {
      if (listType) { html.push("</" + listType + ">"); listType = null; }
    }

    lines.forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed) { closeList(); return; }
      if (trimmed.startsWith("<pre>") || trimmed.endsWith("</pre>")) {
        closeList();
        html.push(trimmed);
        return;
      }
      var hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
      if (hMatch) { closeList(); html.push("<h4>" + hMatch[1] + "</h4>"); return; }
      if (trimmed.startsWith("&gt; ")) { closeList(); html.push("<blockquote>" + trimmed.slice(5) + "</blockquote>"); return; }
      var olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listType !== "ol") { closeList(); html.push("<ol>"); listType = "ol"; }
        html.push("<li>" + olMatch[1] + "</li>");
        return;
      }
      var ulMatch = trimmed.match(/^[-*\u2022]\s+(.+)$/);
      if (ulMatch) {
        if (listType !== "ul") { closeList(); html.push("<ul>"); listType = "ul"; }
        html.push("<li>" + ulMatch[1] + "</li>");
        return;
      }
      closeList();
      html.push("<p>" + trimmed + "</p>");
    });

    closeList();
    return sanitizeAllowedHtml(html.join("\n"));
  }

  // === Presence Heartbeat ===
  function getActivityLabel() {
    if (currentView === "quiz") return MABAR.isInRoom() ? "Bermain bersama di Arena Game" : "Bermain di Arena Game";
    if (currentView === "copyright") return "Melihat Halaman Hak Cipta";
    return "Belajar Bahasa Indonesia";
  }

  function pushPresence(isOnline, customActivity) {
    if (!currentUser || !currentUser.uid) return;
    FB.setUserPresence(currentUser.uid, isOnline, customActivity || getActivityLabel());
  }

  function startHeartbeat() {
    stopHeartbeat();
    pushPresence(true);
    heartbeatTimer = setInterval(function () {
      if (currentUser && !document.hidden) pushPresence(true);
    }, CFG.HEARTBEAT_INTERVAL_MS);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  document.addEventListener("visibilitychange", function () {
    if (!currentUser || !currentUser.uid) return;
    if (document.hidden) stopHeartbeat();
    else startHeartbeat();
  });
  window.addEventListener("pagehide", stopHeartbeat);

  // === Quota & Block UI (Sinkron Lokal + Cloud per Jam) ===
  function getEffectiveUsedQuota() {
    if (!currentUser) return 0;
    var curBucket = Math.floor(Date.now() / 3600000);
    var localQ = AUTH_STORE.getLocalHourlyQuota(currentUser.uid);
    var cloudUsed = (Number(currentUser.quotaHourBucket || 0) === curBucket)
      ? Number(currentUser.requests || 0)
      : (typeof currentUser.quotaHourBucket === "undefined" ? Number(currentUser.requests || 0) : 0);
    var used = Math.max(localQ.used, cloudUsed);
    currentUser.requests = used;
    currentUser.quotaHourBucket = curBucket;
    return used;
  }

  function consumeChatQuota(serverQuota) {
    if (!currentUser) return;
    var curBucket = Math.floor(Date.now() / 3600000);
    var nextUsed;
    if (serverQuota && typeof serverQuota.used === "number") {
      nextUsed = Math.max(0, Math.min(CFG.MAX_REQUESTS_PER_HOUR, Math.floor(serverQuota.used)));
    } else {
      nextUsed = Math.min(CFG.MAX_REQUESTS_PER_HOUR, getEffectiveUsedQuota() + 1);
    }
    currentUser.requests = nextUsed;
    currentUser.quotaHourBucket = curBucket;
    AUTH_STORE.setLocalHourlyQuota(currentUser.uid, nextUsed);
    AUTH_STORE.setCachedSession(currentUser);
    if (currentUser.uid) {
      FB.updateUserProgress(currentUser.uid, { requests: nextUsed, quotaHourBucket: curBucket });
    }
    syncBlockAndQuotaUI();
  }

  function syncBlockAndQuotaUI() {
    if (!currentUser) return;
    var used = getEffectiveUsedQuota();
    var remaining = Math.max(0, CFG.MAX_REQUESTS_PER_HOUR - used);
    var pct = Math.min(100, Math.round((remaining / CFG.MAX_REQUESTS_PER_HOUR) * 100));
    quotaText.textContent = "Sisa " + remaining + " / " + CFG.MAX_REQUESTS_PER_HOUR;
    quotaBar.style.width = pct + "%";

    var isBlocked = Boolean(currentUser.isBlocked);
    var overQuota = used >= CFG.MAX_REQUESTS_PER_HOUR;

    if (isBlocked) {
      blockedBanner.classList.remove("hidden");
      blockedReason.textContent = currentUser.blockReason || STR.chat.blockedFallback;
      chatInput.disabled = true;
      btnSend.disabled = true;
    } else if (overQuota) {
      blockedBanner.classList.remove("hidden");
      blockedReason.textContent = STR.chat.quotaReached;
      chatInput.disabled = true;
      btnSend.disabled = true;
    } else {
      blockedBanner.classList.add("hidden");
      chatInput.disabled = false;
      btnSend.disabled = isSendingChat;
    }
  }

  // === Riwayat Obrolan (Terisolasi ketat per sessionId di localStorage + Firestore) ===
  var chatRenderGeneration = 0;
  var pendingFailItems = Object.create(null);

  function getUserStorageKey() {
    if (!currentUser) return "guest";
    return String(currentUser.uid || currentUser.email || "guest").trim().toLowerCase();
  }

  function getLegacyEmailKey() {
    if (!currentUser) return "";
    return String(currentUser.email || currentUser.uid || "").trim().toLowerCase();
  }

  function getActiveSession() {
    return chatSessions.find(function (s) { return s.id === activeSessionId; }) || null;
  }

  function getSessionById(sessionId) {
    return chatSessions.find(function (s) { return s.id === sessionId; }) || null;
  }

  function cloneSessionObject(s) {
    if (!s || typeof s !== "object") return null;
    var U = window.LenteraUtils;
    var msgs = (U && typeof U.sanitizeChatMessages === "function")
      ? U.sanitizeChatMessages(s.messages, 80)
      : (Array.isArray(s.messages) ? s.messages.slice(-80).map(function (m) {
          return { role: m.role === "user" ? "user" : "bot", text: String(m.text || ""), time: String(m.time || "") };
        }) : []);
    var updatedAt = Math.floor(Number(s.updatedAt) || Date.now());
    return {
      id: String(s.id || ""),
      title: String(s.title || STR.nav.newChat).slice(0, 120),
      subject: "indonesia",
      messages: msgs,
      updatedAt: updatedAt,
      createdAt: Math.floor(Number(s.createdAt) || updatedAt)
    };
  }

  function persistSessions() {
    if (currentUser && currentUser.uid && typeof STORE.saveChatHistoryByUid === "function") {
      STORE.saveChatHistoryByUid(currentUser.uid, chatSessions);
    } else {
      STORE.saveChatSessions(getUserStorageKey(), chatSessions);
    }
  }

  function persistSingleSession(sess) {
    if (!sess || !sess.id) return;
    if (typeof STORE.saveChatSessionById === "function") {
      var owner = (currentUser && currentUser.uid) ? currentUser.uid : getUserStorageKey();
      STORE.saveChatSessionById(owner, sess);
    } else {
      persistSessions();
    }
  }

  function persistActiveSessionPointer(sessionId) {
    if (typeof STORE.setActiveSessionId !== "function") return;
    var owner = (currentUser && currentUser.uid) ? currentUser.uid : getUserStorageKey();
    STORE.setActiveSessionId(owner, sessionId || "");
  }

  function syncSessionToCloud(sess) {
    if (!sess || !currentUser || !currentUser.uid || typeof FB.saveChatSession !== "function") return;
    if (!Array.isArray(sess.messages) || sess.messages.length === 0) return;
    FB.saveChatSession(currentUser.uid, sess);
  }

  function mergeChatSessions(localList, cloudList) {
    var byId = Object.create(null);
    function take(list) {
      (Array.isArray(list) ? list : []).forEach(function (raw) {
        var s = cloneSessionObject(raw);
        if (!s || !s.id) return;
        var prev = byId[s.id];
        if (!prev || s.messages.length > prev.messages.length ||
            (s.messages.length === prev.messages.length && s.updatedAt > prev.updatedAt)) {
          byId[s.id] = s;
        }
      });
    }
    take(localList);
    take(cloudList);
    return Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) {
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    }).slice(0, 30);
  }

  function clearScreenChatUI() {
    chatRenderGeneration += 1;
    chatSessions = [];
    activeSessionId = null;
    pendingFailItems = Object.create(null);
    isSendingChat = false;
    if (historyList) historyList.textContent = "";
    if (chatMessages) chatMessages.textContent = "";
  }

  function switchChatSession(sessionId, skipMobileClose) {
    if (!sessionId) return;
    var owner = (currentUser && currentUser.uid) ? currentUser.uid : getUserStorageKey();
    var isolated = (typeof STORE.getChatSessionById === "function")
      ? STORE.getChatSessionById(owner, sessionId)
      : null;

    var idx = chatSessions.findIndex(function (s) { return s.id === sessionId; });
    if (isolated && idx !== -1) {
      // Hanya muat ulang dari storage jika storage memiliki data lebih baru atau sesi lokal belum termodifikasi
      var currentMem = chatSessions[idx];
      if (!currentMem || isolated.messages.length >= (currentMem.messages || []).length) {
        chatSessions[idx] = cloneSessionObject(isolated);
      }
    } else if (idx === -1 && isolated) {
      chatSessions.unshift(cloneSessionObject(isolated));
    }

    activeSessionId = sessionId;
    persistActiveSessionPointer(sessionId);
    renderHistorySidebar();
    renderActiveChat();
    if (currentView !== "chat") switchView("chat");
    if (!skipMobileClose) closeMobileSidebar();
  }

  function createNewSession(switchNow) {
    var now = Date.now();
    var session = {
      id: "chat_" + now + "_" + Math.floor(Math.random() * 10000),
      title: STR.nav.newChat,
      subject: "indonesia",
      messages: [],
      updatedAt: now,
      createdAt: now
    };
    chatSessions.unshift(session);
    activeSessionId = session.id;
    persistSingleSession(session);
    persistActiveSessionPointer(session.id);
    renderHistorySidebar();
    if (switchNow !== false) {
      renderActiveChat();
      if (currentView !== "chat") switchView("chat");
    }
    return session;
  }

  function deleteSession(id) {
    delete pendingFailItems[id];
    chatSessions = chatSessions.filter(function (s) { return s.id !== id; });
    var owner = (currentUser && currentUser.uid) ? currentUser.uid : getUserStorageKey();
    if (typeof STORE.deleteChatSessionById === "function") {
      STORE.deleteChatSessionById(owner, id);
    } else {
      persistSessions();
    }
    if (currentUser && currentUser.uid && typeof FB.deleteChatSession === "function") {
      FB.deleteChatSession(currentUser.uid, id);
    }
    if (activeSessionId === id) {
      if (chatSessions.length > 0) {
        activeSessionId = chatSessions[0].id;
        persistActiveSessionPointer(activeSessionId);
      } else {
        createNewSession(true);
        return;
      }
    }
    renderHistorySidebar();
    renderActiveChat();
  }

  function renderHistorySidebar() {
    historyList.textContent = "";
    if (chatSessions.length === 0) {
      var empty = document.createElement("div");
      empty.style.cssText = "padding:8px 10px;font-size:0.8125rem;color:var(--text-secondary);";
      empty.textContent = STR.chat.emptyHistory;
      historyList.appendChild(empty);
      return;
    }

    chatSessions.forEach(function (sess) {
      var item = document.createElement("div");
      item.className = "history-item" + (sess.id === activeSessionId ? " active" : "");
      item.setAttribute("data-session-id", sess.id);

      var title = document.createElement("span");
      title.className = "history-title";
      title.textContent = sess.title || STR.nav.newChat;

      item.addEventListener("click", function () {
        if (gameFocusLocked) {
          showToast(GAME_LOCK_MSG, "info");
          closeMobileSidebar();
          return;
        }
        switchChatSession(sess.id, false);
      });

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "history-delete";
      delBtn.title = "Hapus obrolan";
      delBtn.setAttribute("aria-label", "Hapus obrolan");
      delBtn.textContent = "\u00d7";
      delBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (gameFocusLocked) {
          showToast(GAME_LOCK_MSG, "info");
          return;
        }
        deleteSession(sess.id);
      });

      item.appendChild(title);
      item.appendChild(delBtn);
      historyList.appendChild(item);
    });
  }

  function parseChatSuggestions(rawText) {
    if (ENGINE && typeof ENGINE.parseSuggestions === "function") {
      return ENGINE.parseSuggestions(rawText);
    }
    var text = String(rawText || "").trim();
    if (!text) return { text: "", suggestions: [] };

    var lines = text.split(/\r?\n/);
    var saranLineIdx = -1;
    var saranPayload = "";

    for (var i = lines.length - 1; i >= 0; i--) {
      var match = lines[i].trim().match(/^(?:\*\*)?SARAN(?:\*\*)?\s*:\s*(.*)$/i);
      if (match) {
        saranLineIdx = i;
        saranPayload = match[1] || "";
        break;
      }
    }

    if (saranLineIdx === -1) {
      return { text: text, suggestions: [] };
    }

    var mainText = lines
      .slice(0, saranLineIdx)
      .filter(function (line) { return !/^\s*(?:\*\*)?SARAN(?:\*\*)?\s*:/i.test(line); })
      .join("\n")
      .trim();

    var suggestions = saranPayload
      .split("|")
      .map(function (item) {
        return item
          .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, "")
          .replace(/^\*\*|\*\*$/g, "")
          .trim();
      })
      .filter(function (item) { return item.length > 0; });

    return {
      text: mainText,
      suggestions: suggestions.length === 3 ? suggestions : []
    };
  }

  function triggerChatSubmit() {
    if (!chatForm) return;
    if (typeof chatForm.requestSubmit === "function") {
      chatForm.requestSubmit();
    } else {
      chatForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  }

  function updateChatBubbleGrouping() {
    if (!chatMessages) return;
    var items = Array.prototype.slice.call(chatMessages.children || []).filter(function (el) {
      return el.classList && el.classList.contains("msg");
    });
    var groupClasses = ["is-group-same", "msg-group-start", "msg-group-mid", "msg-group-end", "msg-tail"];
    items.forEach(function (el, idx) {
      el.classList.remove.apply(el.classList, groupClasses);
      var role = el.classList.contains("msg-user") ? "user" : "bot";
      var prev = idx > 0 ? items[idx - 1] : null;
      var next = idx < items.length - 1 ? items[idx + 1] : null;
      var prevSame = Boolean(prev && (prev.classList.contains("msg-user") ? "user" : "bot") === role);
      var nextSame = Boolean(next && (next.classList.contains("msg-user") ? "user" : "bot") === role);

      if (prevSame) el.classList.add("is-group-same");
      if (!prevSame && nextSame) el.classList.add("msg-group-start");
      else if (prevSame && nextSame) el.classList.add("msg-group-mid");
      else if (prevSame && !nextSame) el.classList.add("msg-group-end");

      if (!nextSame || el.classList.contains("msg-typing")) {
        el.classList.add("msg-tail");
      }
    });
  }

  function appendMessageBubble(msgObj) {
    var div = document.createElement("div");
    div.className = "msg " + (msgObj.role === "user" ? "msg-user" : "msg-bot");

    var body = document.createElement("div");
    body.className = "msg-body";
    var parsed = msgObj.role === "bot" ? parseChatSuggestions(msgObj.text) : { text: msgObj.text, suggestions: [] };
    if (msgObj.role === "user") {
      body.textContent = msgObj.text;
    } else {
      body.innerHTML = renderCleanOutput(parsed.text || msgObj.text);
    }
    div.appendChild(body);

    if (msgObj.role === "bot" && parsed.suggestions.length === 3) {
      var chips = document.createElement("div");
      chips.className = "chat-suggestion-chips";
      parsed.suggestions.forEach(function (suggestion) {
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chat-suggestion-chip";
        chip.textContent = suggestion;
        chip.addEventListener("click", function () {
          if (isSendingChat || chatInput.disabled) return;
          chatInput.value = suggestion;
          chatInput.dispatchEvent(new Event("input", { bubbles: true }));
          triggerChatSubmit();
        });
        chips.appendChild(chip);
      });
      div.appendChild(chips);
    }

    var meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.textContent = msgObj.time || new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    div.appendChild(meta);
    chatMessages.appendChild(div);
    updateChatBubbleGrouping();
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return div;
  }

  function appendTypingIndicator() {
    var div = document.createElement("div");
    div.className = "msg msg-bot msg-typing msg-tail";
    div.id = "typing-indicator";
    div.setAttribute("role", "status");
    div.setAttribute("aria-label", "Lentera AI sedang mengetik");
    div.innerHTML = '<div class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></div>';
    chatMessages.appendChild(div);
    updateChatBubbleGrouping();
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return div;
  }

  function getFirstName() {
    var full = currentUser && currentUser.name ? String(currentUser.name).trim() : "";
    var first = full.split(/\s+/)[0] || "";
    return (first && first !== "Pengguna") ? first : "teman";
  }

  function getWelcomeTitle() {
    var welcome = CFG.CHAT_WELCOME || {};
    var raw = String(welcome.title || STR.chat.welcomeTitle || "Halo!");
    return raw.split("{nama}").join(getFirstName());
  }

  function getWelcomeDesc() {
    var welcome = CFG.CHAT_WELCOME || {};
    return String(welcome.desc || STR.chat.welcomeDesc || "");
  }

  function appendErrorBubbleWithRetry(errInfo, targetSessionId) {
    if (!errInfo || !chatMessages) return null;
    var div = document.createElement("div");
    div.className = "msg msg-bot msg-error";

    var body = document.createElement("div");
    body.className = "msg-body";
    body.innerHTML = renderCleanOutput(errInfo.errorText || "Pesan belum terkirim.");
    div.appendChild(body);

    if (errInfo.canRetry !== false && errInfo.userMsg && errInfo.userMsg.text) {
      var actions = document.createElement("div");
      actions.className = "msg-error-actions";
      var retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-retry-chat";
      retryBtn.textContent = "Kirim Ulang";
      retryBtn.addEventListener("click", function () {
        if (isSendingChat || chatInput.disabled) return;
        var retryText = errInfo.userMsg.text;
        delete pendingFailItems[targetSessionId];
        renderActiveChat();
        sendChatPrompt(retryText, targetSessionId);
      });
      actions.appendChild(retryBtn);
      div.appendChild(actions);
    }

    var meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.textContent = errInfo.time || new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    div.appendChild(meta);

    chatMessages.appendChild(div);
    updateChatBubbleGrouping();
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return div;
  }

  function formatChatErrorMessage(err) {
    var status = Number(err && err.status);
    var code = String((err && err.code) || "");
    var rawMsg = String((err && err.message) || "").trim();

    if (code === "USER_BLOCKED") {
      return rawMsg || STR.chat.blockedFallback;
    }
    if (code === "QUOTA_EXCEEDED" || status === 429 || code === "AI_RATE_LIMIT") {
      return rawMsg || "Batas permintaan sementara tercapai. Tunggu beberapa saat lalu klik Kirim Ulang.";
    }
    if (status === 401 || status === 403 || code === "AUTH_EXPIRED" || code === "AUTH_REQUIRED" || code === "AUTH_REFRESH_FAILED") {
      return "Sesi login Google perlu dimuat ulang agar dapat terhubung ke layanan AI. Muat ulang halaman atau klik Kirim Ulang.";
    }
    if (code === "TIMEOUT") {
      return "Waktu tunggu respons AI habis. Periksa koneksi internetmu lalu klik Kirim Ulang.";
    }
    if (status === 0 || code === "NETWORK_ERROR") {
      return "Gangguan jaringan atau koneksi ke server AI terputus. Periksa internetmu lalu klik Kirim Ulang.";
    }
    if (code === "PROXY_NOT_CONFIGURED" || code === "MISSING_API_KEY" || code === "AI_UPSTREAM_AUTH") {
      return rawMsg || "Konfigurasi layanan AI di server sedang bermasalah. Silakan coba lagi nanti.";
    }
    if (status >= 500) {
      return rawMsg || "Layanan AI sedang mengalami gangguan sementara. Silakan klik Kirim Ulang.";
    }
    return rawMsg || "Pesan gagal dikirim. Silakan klik Kirim Ulang.";
  }

  function renderActiveChat() {
    chatRenderGeneration += 1;
    chatMessages.textContent = "";
    var sess = getActiveSession();
    var failItem = sess ? pendingFailItems[sess.id] : null;
    var hasMessages = Boolean(sess && Array.isArray(sess.messages) && sess.messages.length > 0);

    if (!sess || (!hasMessages && !failItem)) {
      var hero = document.createElement("div");
      hero.className = "empty-chat-hero";
      hero.innerHTML =
        '<div class="brand-icon">' +
        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>' +
        '</div>' +
        '<h3>' + escapeHtml(getWelcomeTitle()) + '</h3>' +
        '<p>' + escapeHtml(getWelcomeDesc()) + '</p>';
      chatMessages.appendChild(hero);
    } else {
      (sess.messages || []).forEach(function (m) {
        appendMessageBubble(m);
      });
      if (failItem) {
        appendMessageBubble(failItem.userMsg);
        appendErrorBubbleWithRetry(failItem, sess.id);
      }
    }
  }

  async function sendChatPrompt(text, explicitSessionId) {
    if (isSendingChat) return;
    syncBlockAndQuotaUI();

    if (!currentUser || currentUser.isBlocked || (currentUser.requests || 0) >= CFG.MAX_REQUESTS_PER_HOUR) return;

    var cleanText = String(text || "").trim();
    if (!cleanText) return;

    var sess = (explicitSessionId ? getSessionById(explicitSessionId) : null) || getActiveSession() || createNewSession(false);
    var targetSessionId = sess.id;
    var targetOwnerUid = currentUser.uid || "";
    sess.subject = "indonesia";

    delete pendingFailItems[targetSessionId];

    var timeStr = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    var userMsg = { role: "user", text: cleanText, time: timeStr };
    var historyForAi = (Array.isArray(sess.messages) ? sess.messages : []).concat([userMsg]);

    var isViewingTarget = activeSessionId === targetSessionId;
    if (isViewingTarget) {
      var emptyHero = chatMessages.querySelector(".empty-chat-hero");
      if (emptyHero) emptyHero.remove();
      appendMessageBubble(userMsg);
    }

    pushPresence(true, "Belajar Bahasa Indonesia");
    isSendingChat = true;
    btnSend.disabled = true;
    var typingEl = isViewingTarget ? appendTypingIndicator() : null;

    var streamBubble = null;
    var streamBody = null;
    try {
      var token = await FB.getIdToken();
      var result = await ENGINE.sendChat(historyForAi, token, "indonesia", function (partialText) {
        if (!currentUser || (targetOwnerUid && currentUser.uid !== targetOwnerUid)) return;
        if (activeSessionId !== targetSessionId) return;
        var partialMain = parseChatSuggestions(partialText).text;
        if (!partialMain) return;
        if (!streamBubble) {
          if (typingEl && typingEl.parentNode) typingEl.remove();
          streamBubble = document.createElement("div");
          streamBubble.className = "msg msg-bot";
          streamBody = document.createElement("div");
          streamBody.className = "msg-body";
          streamBubble.appendChild(streamBody);
          chatMessages.appendChild(streamBubble);
          updateChatBubbleGrouping();
        }
        streamBody.innerHTML = renderCleanOutput(partialMain);
        chatMessages.scrollTop = chatMessages.scrollHeight;
      }, undefined, targetSessionId);

      if (typingEl && typingEl.parentNode) typingEl.remove();
      if (streamBubble && streamBubble.parentNode) streamBubble.remove();

      if (!currentUser || (targetOwnerUid && currentUser.uid !== targetOwnerUid)) return;

      consumeChatQuota(result && result.quota);

      var targetSess = getSessionById(targetSessionId);
      if (!targetSess) return;

      if (targetSess.messages.length === 0) {
        targetSess.title = cleanText.length > 36 ? cleanText.slice(0, 36) + "..." : cleanText;
      }

      var botMsg = {
        role: "bot",
        text: result.text,
        time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      };
      targetSess.messages.push(userMsg);
      targetSess.messages.push(botMsg);
      targetSess.updatedAt = Date.now();
      persistSingleSession(targetSess);
      syncSessionToCloud(targetSess);
      renderHistorySidebar();

      if (activeSessionId === targetSessionId) {
        appendMessageBubble(botMsg);
      }
    } catch (err) {
      if (typingEl && typingEl.parentNode) typingEl.remove();
      if (streamBubble && streamBubble.parentNode) streamBubble.remove();

      console.error("[LenteraChat] Gagal mengirim pesan:", {
        status: err && err.status,
        code: err && err.code,
        upstreamStatus: err && err.upstreamStatus,
        message: err && err.message,
        detail: err && err.detail,
        sessionId: targetSessionId
      });

      if (err && err.quota) consumeChatQuota(err.quota);

      var friendlyError = formatChatErrorMessage(err);
      var failInfo = {
        userMsg: userMsg,
        errorText: friendlyError,
        canRetry: !(err && err.code === "USER_BLOCKED"),
        time: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      };
      pendingFailItems[targetSessionId] = failInfo;

      if (currentUser && (!targetOwnerUid || currentUser.uid === targetOwnerUid) && activeSessionId === targetSessionId) {
        appendErrorBubbleWithRetry(failInfo, targetSessionId);
      }
      showToast(friendlyError, "error");
    } finally {
      isSendingChat = false;
      syncBlockAndQuotaUI();
    }
  }

  async function handleChatSubmit(e) {
    e.preventDefault();
    if (isSendingChat) return;
    syncBlockAndQuotaUI();
    if (!currentUser || currentUser.isBlocked || (currentUser.requests || 0) >= CFG.MAX_REQUESTS_PER_HOUR) return;
    var text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = "";
    chatInput.style.height = "auto";
    await sendChatPrompt(text);
  }

  // === Navigasi Halaman & Mode Fokus Permainan ===
  var gameFocusLocked = false;
  var GAME_LOCK_MSG = "Selesaikan atau keluar dari permainan terlebih dahulu untuk membuka halaman lain.";

  function syncGameFocusLock(active) {
    var next = Boolean(active);
    gameFocusLocked = next;
    document.body.classList.toggle("is-game-focus-locked", next);

    var lockTargets = Array.prototype.slice.call(
      document.querySelectorAll('.nav-item[data-view]:not([data-view="quiz"]), [data-admin-link], [data-open-copyright], #btn-new-chat, #btn-logout, #chat-history-list')
    );
    lockTargets.forEach(function (el) {
      el.classList.toggle("nav-locked", next);
      if (next) el.setAttribute("aria-disabled", "true");
      else el.removeAttribute("aria-disabled");
    });

    if (next) {
      try {
        if (!(window.history.state && window.history.state.lenteraGameLock)) {
          window.history.pushState({ lenteraGameLock: true }, "", window.location.href);
        }
      } catch (e) {}
    }
  }

  window.addEventListener("popstate", function () {
    if (!gameFocusLocked) return;
    try {
      window.history.pushState({ lenteraGameLock: true }, "", window.location.href);
    } catch (e) {}
    showToast(GAME_LOCK_MSG, "info");
  });

  window.addEventListener("beforeunload", function (e) {
    if (!gameFocusLocked) return;
    e.preventDefault();
    e.returnValue = "";
  });

  document.querySelectorAll("[data-admin-link]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      if (!gameFocusLocked) return;
      event.preventDefault();
      showToast(GAME_LOCK_MSG, "info");
      closeMobileSidebar();
    });
  });

  function switchView(viewName) {
    if (!currentUser && viewName !== "copyright") {
      appShell.classList.add("hidden");
      loginScreen.classList.remove("hidden");
      return;
    }
    if (gameFocusLocked && viewName !== "quiz") {
      showToast(GAME_LOCK_MSG, "info");
      closeMobileSidebar();
      return;
    }
    currentView = viewName;
    document.querySelectorAll(".nav-item[data-view]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    document.getElementById("view-chat").classList.toggle("hidden", viewName !== "chat");
    document.getElementById("view-quiz").classList.toggle("hidden", viewName !== "quiz");
    document.getElementById("view-copyright").classList.toggle("hidden", viewName !== "copyright");

    if (viewName === "chat") {
      GAME_MGR.stopTimer();
      viewTitle.textContent = STR.views.chatTitle;
      viewSubtitle.textContent = STR.views.chatSubtitle;
    } else if (viewName === "quiz") {
      viewTitle.textContent = STR.views.gameTitle;
      viewSubtitle.textContent = STR.views.gameSubtitle;
      refreshCarousels();
      if (MABAR && typeof MABAR.sweepStaleRooms === "function") {
        MABAR.sweepStaleRooms(false);
      }
    } else if (viewName === "copyright") {
      GAME_MGR.stopTimer();
      viewTitle.textContent = STR.views.copyrightTitle;
      viewSubtitle.textContent = STR.views.copyrightSubtitle;
    }

    pushPresence(true);
    closeMobileSidebar();
  }

  function openMobileSidebar() {
    sidebar.classList.add("open");
    sidebarBackdrop.classList.remove("hidden");
  }

  function closeMobileSidebar() {
    sidebar.classList.remove("open");
    sidebarBackdrop.classList.add("hidden");
  }

  function getCharacterById(id) {
    var list = Array.isArray(CFG.CHARACTERS) ? CFG.CHARACTERS : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function renderAvatarInto(el, userObj) {
    if (!el) return;
    el.textContent = "";
    var displayName = (userObj && userObj.name) || "P";
    var letter = displayName.charAt(0).toUpperCase();

    // Urutan sumber: avatar karakter pilihan (setelah onboarding), lalu foto Google, lalu huruf awal nama.
    var sources = [];
    var ch = userObj && userObj.profileCompleted === true ? getCharacterById(userObj.selectedCharacter) : null;
    if (ch && ch.avatar) sources.push({ url: ch.avatar, alt: "Avatar " + ch.name });
    if (userObj && userObj.photoURL && /^https:\/\//i.test(userObj.photoURL)) {
      sources.push({ url: userObj.photoURL, alt: "Foto profil" });
    }

    function tryNext(index) {
      if (index >= sources.length) { el.textContent = letter; return; }
      var img = document.createElement("img");
      img.alt = sources[index].alt;
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () {
        el.textContent = "";
        tryNext(index + 1);
      }, { once: true });
      img.src = sources[index].url;
      el.appendChild(img);
    }
    tryNext(0);
  }

  function syncAccountIdentityUI() {
    if (!currentUser) return;
    var displayName = currentUser.name || AUTH_STORE.getMabarUsername() || "Pengguna";
    currentUser.name = displayName;
    var nameEl = document.getElementById("user-name");
    var emailEl = document.getElementById("user-email");
    if (nameEl) nameEl.textContent = displayName;
    if (emailEl) emailEl.textContent = currentUser.email || "";
    renderAvatarInto(document.getElementById("user-avatar"), currentUser);
  }

  function openProfileModal() {
    if (!currentUser || !profileModal) return;
    if (profileModalEmail) profileModalEmail.textContent = currentUser.email || "";
    if (profileNameInput) profileNameInput.value = currentUser.name || AUTH_STORE.getMabarUsername() || "";
    renderAvatarInto(profileModalAvatar, currentUser);
    profileModal.classList.remove("hidden");
    if (profileNameInput) setTimeout(function () { profileNameInput.focus(); profileNameInput.select(); }, 30);
  }

  function closeProfileModal() {
    if (profileModal) profileModal.classList.add("hidden");
  }

  if (btnOpenProfile) btnOpenProfile.addEventListener("click", openProfileModal);
  if (btnCancelProfile) btnCancelProfile.addEventListener("click", closeProfileModal);
  if (profileModal) {
    profileModal.addEventListener("click", function (e) {
      if (e.target === profileModal) closeProfileModal();
    });
  }
  if (profileNameForm) {
    profileNameForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      var nextName = (profileNameInput ? profileNameInput.value : "").replace(/\s+/g, " ").trim();
      if (nextName.length < 2 || nextName.length > 24) {
        showToast("Nama panggilan harus 2 sampai 24 karakter ya.", "error");
        return;
      }
      AUTH_STORE.setMabarUsername(nextName);
      if (currentUser) {
        currentUser.name = nextName;
        currentUser.displayName = nextName;
        AUTH_STORE.setCachedSession(currentUser);
        syncAccountIdentityUI();
        MABAR.updatePlayerName(nextName);
        if (currentUser.uid) {
          FB.updateUserProgress(currentUser.uid, { name: nextName });
        }
        var sessNow = getActiveSession();
        if (sessNow && sessNow.messages.length === 0) renderActiveChat();
      }
      closeProfileModal();
      showToast("Nama panggilanmu sudah diperbarui.", "success");
    });
  }

  // === Hak Akses Panel Admin (hanya 3 akun di CONFIG.ADMIN_EMAILS) ===
  function isAdminEmail(email) {
    var target = String(email || "").trim().toLowerCase();
    if (!target) return false;
    var list = Array.isArray(CFG.ADMIN_EMAILS) ? CFG.ADMIN_EMAILS : [];
    return list.some(function (adminEmail) {
      return String(adminEmail || "").trim().toLowerCase() === target;
    });
  }

  // Dipanggil dengan email pengguna yang sudah terverifikasi Firebase, atau "" untuk menyembunyikan semuanya.
  function syncAdminLinks(verifiedEmail) {
    var show = isAdminEmail(verifiedEmail);
    document.querySelectorAll("[data-admin-link]").forEach(function (el) {
      el.classList.toggle("hidden", !show);
    });
  }

  // === Onboarding Profil (login pertama kali) ===
  var onboardingModal = document.getElementById("onboarding-profile-modal");
  var onboardingForm = document.getElementById("onboarding-form");
  var onboardingNameInput = document.getElementById("onboarding-name-input");
  var onboardingCharGrid = document.getElementById("onboarding-char-list");
  var onboardingError = document.getElementById("onboarding-error");
  var onboardingSubmit = document.getElementById("btn-onboarding-save");
  var onboardingCharId = "";
  var onboardingBusy = false;
  var onboardingReturnFocus = null;

  function isOnboardingOpen() {
    return Boolean(onboardingModal && !onboardingModal.classList.contains("hidden"));
  }

  function getFreeCharacters() {
    var list = Array.isArray(CFG.CHARACTERS) ? CFG.CHARACTERS : [];
    return list.filter(function (c) { return c && c.price === 0; });
  }

  function showOnboardingError(message) {
    if (!onboardingError) return;
    onboardingError.textContent = message;
    onboardingError.classList.remove("hidden");
  }

  function clearOnboardingError() {
    if (!onboardingError) return;
    onboardingError.textContent = "";
    onboardingError.classList.add("hidden");
  }

  function setOnboardingCharacter(charId, moveFocus) {
    onboardingCharId = charId;
    if (!onboardingCharGrid) return;
    onboardingCharGrid.querySelectorAll(".onboarding-char").forEach(function (btn) {
      var selected = btn.getAttribute("data-char-id") === charId;
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
      if (selected && moveFocus) btn.focus();
    });
  }

  function renderOnboardingCharacters() {
    if (!onboardingCharGrid) return;
    onboardingCharGrid.textContent = "";
    var free = getFreeCharacters();

    free.forEach(function (ch, index) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "onboarding-char";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.setAttribute("data-char-id", ch.id);
      btn.tabIndex = -1;

      var art = document.createElement("span");
      art.className = "onboarding-char-art";
      function useSwatch() {
        art.textContent = "";
        art.style.backgroundColor = ch.primary || "";
        art.style.borderColor = ch.accent || "";
      }
      if (ch.avatar) {
        var img = document.createElement("img");
        img.alt = "";
        img.addEventListener("error", useSwatch, { once: true });
        img.src = ch.avatar;
        art.appendChild(img);
      } else {
        useSwatch();
      }

      var nameEl = document.createElement("strong");
      nameEl.textContent = ch.name;
      var skillEl = document.createElement("small");
      skillEl.textContent = ch.skillName || "";

      btn.appendChild(art);
      btn.appendChild(nameEl);
      btn.appendChild(skillEl);

      btn.addEventListener("click", function () { setOnboardingCharacter(ch.id, false); });
      btn.addEventListener("keydown", function (e) {
        var step = 0;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") step = 1;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") step = -1;
        if (!step) return;
        e.preventDefault();
        var nextIndex = (index + step + free.length) % free.length;
        setOnboardingCharacter(free[nextIndex].id, true);
      });

      onboardingCharGrid.appendChild(btn);
    });

    if (free.length) setOnboardingCharacter(free[0].id, false);
  }

  function openOnboardingModal() {
    if (!onboardingModal || !currentUser || isOnboardingOpen()) return;
    renderOnboardingCharacters();
    clearOnboardingError();

    var suggestion = String(currentUser.name || "").trim().split(/\s+/)[0] || "";
    if (suggestion === "Pengguna") suggestion = "";
    if (onboardingNameInput) onboardingNameInput.value = suggestion.slice(0, 24);

    onboardingReturnFocus = document.activeElement;
    closeMobileSidebar();
    onboardingModal.classList.remove("hidden");
    if (onboardingNameInput) {
      setTimeout(function () { onboardingNameInput.focus(); onboardingNameInput.select(); }, 30);
    }
  }

  function closeOnboardingModal() {
    if (!onboardingModal) return;
    var wasOpen = isOnboardingOpen();
    onboardingModal.classList.add("hidden");
    onboardingBusy = false;
    if (onboardingSubmit) { onboardingSubmit.disabled = false; onboardingSubmit.textContent = "Simpan & Mulai"; }
    if (wasOpen && onboardingReturnFocus && typeof onboardingReturnFocus.focus === "function" && document.contains(onboardingReturnFocus)) {
      try { onboardingReturnFocus.focus(); } catch (e) { /* abaikan */ }
    }
    onboardingReturnFocus = null;
  }

  function maybeShowOnboarding(userData) {
    if (!userData || !userData.uid || userData._firestoreWarning) return;
    // Profil dimuat dari Firestore: tampilkan onboarding bila profileCompleted belum true.
    if (userData.profileCompleted !== true) openOnboardingModal();
  }

  function applyProfileToSession(saved) {
    if (!currentUser || !saved) return;
    currentUser.name = saved.displayName;
    currentUser.displayName = saved.displayName;
    currentUser.selectedCharacter = saved.selectedCharacter;
    currentUser.profileCompleted = true;

    AUTH_STORE.setMabarUsername(saved.displayName);
    AUTH_STORE.setSelectedCharacter(saved.selectedCharacter);
    AUTH_STORE.setCachedSession(currentUser);

    syncAccountIdentityUI();
    MABAR.setUser(currentUser);
    MABAR.updatePlayerName(saved.displayName);

    var sessNow = getActiveSession();
    if (sessNow && sessNow.messages.length === 0) renderActiveChat();
  }

  async function handleOnboardingSubmit(e) {
    e.preventDefault();
    if (onboardingBusy || !currentUser || !currentUser.uid) return;

    var name = (onboardingNameInput ? onboardingNameInput.value : "").replace(/\s+/g, " ").trim();
    if (name.length < 2 || name.length > 24) {
      showOnboardingError("Nama panggilan harus 2 sampai 24 karakter ya.");
      if (onboardingNameInput) onboardingNameInput.focus();
      return;
    }
    var charAllowed = getFreeCharacters().some(function (c) { return c.id === onboardingCharId; });
    if (!charAllowed) {
      showOnboardingError("Pilih dulu salah satu karakter awalmu.");
      return;
    }

    clearOnboardingError();
    onboardingBusy = true;
    if (onboardingSubmit) { onboardingSubmit.disabled = true; onboardingSubmit.textContent = "Menyimpan..."; }

    try {
      var saveProfile = typeof FB.saveInitialProfile === "function" ? FB.saveInitialProfile : FB.completeOnboardingProfile;
      if (typeof saveProfile !== "function") throw new Error("Layanan penyimpanan profil belum siap. Muat ulang halaman ya.");
      var saved = await saveProfile(currentUser.uid, {
        displayName: name,
        selectedCharacter: onboardingCharId,
        profileCompleted: true
      });
      saved = Object.assign({ displayName: name, selectedCharacter: onboardingCharId }, saved || {});
      applyProfileToSession(saved);
      closeOnboardingModal();
      showToast("Selamat datang, " + saved.displayName + "! Selamat belajar dan bermain.", "success");
    } catch (err) {
      showOnboardingError((err && err.message) || "Profil belum bisa disimpan. Coba lagi sebentar ya.");
      onboardingBusy = false;
      if (onboardingSubmit) { onboardingSubmit.disabled = false; onboardingSubmit.textContent = "Simpan & Mulai"; }
    }
  }

  if (onboardingForm) onboardingForm.addEventListener("submit", handleOnboardingSubmit);
  if (onboardingModal) {
    // Modal ini wajib diisi: tidak bisa ditutup lewat klik latar belakang. Tab dikunci di dalam modal.
    onboardingModal.addEventListener("keydown", function (e) {
      if (e.key !== "Tab") return;
      var focusables = Array.prototype.slice.call(
        onboardingModal.querySelectorAll('input, button:not([disabled]):not([tabindex="-1"])')
      );
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  // === Autentikasi Khusus Google ===
  function resolveDisplayName(userData) {
    var cloudName = String(userData.displayName || userData.name || "").replace(/\s+/g, " ").trim();
    var savedName = AUTH_STORE.getMabarUsername();
    if (userData.profileCompleted === true && cloudName) return cloudName;
    return cloudName || savedName || "Pengguna";
  }

  function adoptCloudCharacter(userData) {
    if (userData.profileCompleted !== true) return;
    var cloudChar = typeof userData.selectedCharacter === "string" ? userData.selectedCharacter : "";
    if (!cloudChar || !getCharacterById(cloudChar)) return;
    // Pilihan lokal (dari Arena Game) tidak ditimpa; hanya perangkat baru (nilai bawaan) yang mengikuti data cloud.
    if (AUTH_STORE.getSelectedCharacter() === "pocong" && cloudChar !== "pocong") {
      AUTH_STORE.setSelectedCharacter(cloudChar);
    }
  }

  function enterApp(userData, isFromCache) {
    currentUser = Object.assign({}, userData);
    currentUser.name = resolveDisplayName(currentUser);
    AUTH_STORE.setMabarUsername(currentUser.name);
    adoptCloudCharacter(currentUser);

    AUTH_STORE.setCachedSession(currentUser);
    MABAR.setUser(currentUser);
    GAME_MGR.setUserUid(currentUser.uid);
    syncAccountIdentityUI();

    loginScreen.classList.add("hidden");
    appShell.classList.remove("hidden");

    var ownerKey = currentUser.uid || getUserStorageKey();
    var loaded = (currentUser.uid && typeof STORE.getChatHistoryByUid === "function")
      ? STORE.getChatHistoryByUid(currentUser.uid, getLegacyEmailKey())
      : STORE.getChatSessions(getUserStorageKey());
    chatSessions = Array.isArray(loaded)
      ? loaded.map(cloneSessionObject).filter(Boolean)
      : [];
    var savedActiveId = (typeof STORE.getActiveSessionId === "function") ? STORE.getActiveSessionId(ownerKey) : "";
    if (chatSessions.length === 0) {
      createNewSession(false);
    } else if (!activeSessionId || !chatSessions.some(function (s) { return s.id === activeSessionId; })) {
      activeSessionId = (savedActiveId && chatSessions.some(function (s) { return s.id === savedActiveId; }))
        ? savedActiveId
        : chatSessions[0].id;
      persistActiveSessionPointer(activeSessionId);
    }

    renderHistorySidebar();
    renderActiveChat();
    if (window.location.hash === "#view-copyright") switchView("copyright");
    syncBlockAndQuotaUI();

    if (!hasAttemptedSoloResume && typeof GAME_MGR.tryResumeSoloSession === "function") {
      hasAttemptedSoloResume = true;
      if (GAME_MGR.tryResumeSoloSession()) {
        switchView("quiz");
      }
    }

    if (!isFromCache) {
      startHeartbeat();
      if (currentUser.uid && typeof FB.loadChatHistory === "function") {
        var expectedUid = currentUser.uid;
        FB.loadChatHistory(expectedUid).then(function (cloudList) {
          if (!currentUser || currentUser.uid !== expectedUid || !Array.isArray(cloudList) || !cloudList.length) return;
          var localEmptyActive = activeSessionId
            ? chatSessions.find(function (s) { return s.id === activeSessionId && (!s.messages || s.messages.length === 0); })
            : null;
          var nonEmptyLocal = chatSessions.filter(function (s) { return Array.isArray(s.messages) && s.messages.length > 0; });
          var merged = mergeChatSessions(nonEmptyLocal, cloudList);
          if (localEmptyActive && !merged.some(function (s) { return s.id === localEmptyActive.id; })) {
            merged.unshift(cloneSessionObject(localEmptyActive));
          }
          if (!merged.length) return;
          chatSessions = merged;
          var storedActive = (typeof STORE.getActiveSessionId === "function") ? STORE.getActiveSessionId(expectedUid) : "";
          if (!activeSessionId || !chatSessions.some(function (s) { return s.id === activeSessionId; })) {
            activeSessionId = (storedActive && chatSessions.some(function (s) { return s.id === storedActive; }))
              ? storedActive
              : chatSessions[0].id;
          }
          persistSessions();
          persistActiveSessionPointer(activeSessionId);
          renderHistorySidebar();
          if (!isSendingChat) renderActiveChat();
        });
      }
      if (!hasAttemptedMabarResume && typeof MABAR.tryResumeActiveRoom === "function") {
        hasAttemptedMabarResume = true;
        MABAR.tryResumeActiveRoom(currentUser).then(function (resumed) {
          if (resumed) switchView("quiz");
        }).catch(function () {});
      }
    }
  }

  function showPublicCopyrightView() {
    loginScreen.classList.add("hidden");
    appShell.classList.remove("hidden");
    switchView("copyright");
  }

  // Gambar opsional (logo kampus, foto tim) disembunyikan bila gagal dimuat.
  // Tidak memakai atribut onerror karena CSP proyek melarang inline event handler.
  function hideBrokenImages(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll("img[data-hide-on-error]"), function (img) {
      function hide() { img.style.display = "none"; }
      if (img.complete && img.naturalWidth === 0) hide();
      else img.addEventListener("error", hide, { once: true });
    });
  }
  hideBrokenImages(document);

  // Tautan admin selalu disembunyikan lebih dulu; baru tampil setelah Firebase memverifikasi akun admin.
  syncAdminLinks("");

  async function handleAuthStateChange(fbUser) {
    if (unsubscribeUserDoc) { unsubscribeUserDoc(); unsubscribeUserDoc = null; }

    if (!fbUser) {
      syncAdminLinks("");
      closeOnboardingModal();
      AUTH_STORE.clearCachedSession();
      clearScreenChatUI();
      hasAttemptedSoloResume = false;
      hasAttemptedMabarResume = false;
      currentUser = null;
      stopHeartbeat();
      GAME_MGR.stopTimer();
      if (window.location.hash === "#view-copyright") {
        showPublicCopyrightView();
      } else {
        appShell.classList.add("hidden");
        loginScreen.classList.remove("hidden");
      }
      return;
    }

    // Autentikasi Firebase terverifikasi: cocokkan email dengan daftar admin (tanpa memedulikan huruf besar/kecil).
    syncAdminLinks(fbUser.email);

    var userData = await FB.ensureUserDoc(fbUser);
    enterApp(userData, false);
    maybeShowOnboarding(userData);

    unsubscribeUserDoc = FB.subscribeUserDoc(fbUser.uid, function (freshData) {
      if (!freshData || !currentUser) return;
      if (Number(freshData.requests) === 0 && Number(currentUser.requests || 0) > 0) {
        AUTH_STORE.setLocalHourlyQuota(fbUser.uid, 0);
      }
      var savedCustomName = AUTH_STORE.getMabarUsername();
      currentUser = Object.assign({}, currentUser, freshData);
      if (freshData.profileCompleted === true) {
        var cloudName = String(freshData.displayName || freshData.name || "").trim();
        if (cloudName) {
          currentUser.name = cloudName;
          AUTH_STORE.setMabarUsername(cloudName);
        }
        if (isOnboardingOpen() && !onboardingBusy) closeOnboardingModal();
      } else if (savedCustomName) {
        currentUser.name = savedCustomName;
      }
      AUTH_STORE.setCachedSession(currentUser);
      syncAccountIdentityUI();
      MABAR.setUser(currentUser);
      syncBlockAndQuotaUI();
    });
  }

  btnGoogleLogin.addEventListener("click", async function () {
    clearLoginError();
    if (window.location.protocol === "file:") {
      showLoginError(STR.login.fileProtocolError);
      return;
    }
    if (!FB.isReady()) {
      loginScreen.classList.remove("hidden");
      showLoginError(STR.login.firebaseUnavailable);
      return;
    }
    btnGoogleLogin.disabled = true;
    try {
      var remember = rememberLoginCheckbox ? rememberLoginCheckbox.checked : true;
      await FB.loginWithGoogle(remember, false);
      showToast(STR.login.success, "success");
    } catch (err) {
      if (err.code !== "auth/popup-closed-by-user") {
        showLoginError("Belum bisa masuk dengan Google: " + (err.message || err.code));
      }
    } finally {
      btnGoogleLogin.disabled = false;
    }
  });

  document.getElementById("btn-logout").addEventListener("click", async function () {
    if (gameFocusLocked) {
      showToast(GAME_LOCK_MSG, "info");
      closeMobileSidebar();
      return;
    }
    GAME_MGR.stopTimer();
    try { await MABAR.leaveMabarRoom(); }
    catch (leaveError) { showToast((leaveError && leaveError.message) || "Selesaikan atau tinggalkan ruang mabar dulu sebelum keluar.", "error"); return; }
    pushPresence(false, "Offline");
    stopHeartbeat();
    if (unsubscribeUserDoc) { unsubscribeUserDoc(); unsubscribeUserDoc = null; }
    AUTH_STORE.clearCachedSession();
    try { await FB.logout(); }
    catch (logoutError) { console.error("Gagal keluar:", logoutError); }
    currentUser = null;
    clearScreenChatUI();
    hasAttemptedSoloResume = false;
    hasAttemptedMabarResume = false;
    syncAdminLinks("");
    closeOnboardingModal();
    appShell.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    showToast("Kamu sudah keluar. Sampai jumpa lagi!", "info");
  });

  document.querySelectorAll("[data-open-copyright]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      if (gameFocusLocked) {
        showToast(GAME_LOCK_MSG, "info");
        closeMobileSidebar();
        return;
      }
      if (!appShell.classList.contains("hidden")) {
        switchView("copyright");
      } else {
        showPublicCopyrightView();
      }
    });
  });

  document.querySelectorAll(".nav-item[data-view]").forEach(function (btn) {
    btn.addEventListener("click", function () { switchView(btn.dataset.view); });
  });

  document.getElementById("btn-new-chat").addEventListener("click", function () {
    if (gameFocusLocked) {
      showToast(GAME_LOCK_MSG, "info");
      closeMobileSidebar();
      return;
    }
    createNewSession(true);
    closeMobileSidebar();
  });

  chatForm.addEventListener("submit", handleChatSubmit);

  chatInput.addEventListener("input", function () {
    chatInput.style.height = "auto";
    chatInput.style.height = Math.min(chatInput.scrollHeight, 140) + "px";
  });

  chatInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      triggerChatSubmit();
    }
  });

  document.getElementById("btn-open-sidebar").addEventListener("click", openMobileSidebar);
  document.getElementById("btn-close-sidebar").addEventListener("click", closeMobileSidebar);
  sidebarBackdrop.addEventListener("click", closeMobileSidebar);

  document.addEventListener("visibilitychange", function () {
    if (currentUser && !document.hidden) pushPresence(true);
  });
  window.addEventListener("pagehide", function () {
    if (currentUser) pushPresence(false, "Offline");
  });

  // === Inisialisasi Arena Game & Mabar ===
  var questionRecoveryActions = null;
  var recoveryWrap = document.getElementById("question-recovery-box");
  var retryQuestionsButton = document.getElementById("btn-retry-generate");
  var fallbackQuestionsButton = document.getElementById("btn-fallback-bank");

  function setQuestionRecovery(actions) {
    questionRecoveryActions = actions || null;
    if (recoveryWrap) recoveryWrap.classList.toggle("hidden", !questionRecoveryActions);
  }

  if (retryQuestionsButton) {
    retryQuestionsButton.addEventListener("click", async function () {
      if (!questionRecoveryActions || typeof questionRecoveryActions.retry !== "function") return;
      retryQuestionsButton.disabled = true;
      try {
        var retryResult = await questionRecoveryActions.retry();
        if (retryResult !== false) setQuestionRecovery(null);
      } catch (recoveryError) {
        showToast((recoveryError && recoveryError.message) || "Belum berhasil mencoba lagi. Coba sekali lagi ya.", "error");
      } finally {
        retryQuestionsButton.disabled = false;
      }
    });
  }

  if (fallbackQuestionsButton) {
    fallbackQuestionsButton.addEventListener("click", async function () {
      if (!questionRecoveryActions || typeof questionRecoveryActions.fallback !== "function") return;
      fallbackQuestionsButton.disabled = true;
      try {
        await questionRecoveryActions.fallback();
        setQuestionRecovery(null);
      } catch (recoveryError) {
        showToast((recoveryError && recoveryError.message) || "Soal cadangan belum bisa dipakai.", "error");
      } finally {
        fallbackQuestionsButton.disabled = false;
      }
    });
  }

  async function generateQuestionsHandler(params) {
    var token = await FB.getIdToken();
    return await ENGINE.generateQuestionsBatched(params, token);
  }

  // === Kerangka Arena Game: carousel, pengaturan dinamis, & info skill ===
  var setupSelections = { playMode: "solo", difficulty: "sedang", questionsPerStage: 10 };
  var carousels = [];

  function initCarousel(cfg) {
    var wrap = document.getElementById(cfg.wrapId);
    var track = document.getElementById(cfg.trackId);
    if (!wrap || !track) return null;
    var prevBtn = cfg.prevId ? document.getElementById(cfg.prevId) : null;
    var nextBtn = cfg.nextId ? document.getElementById(cfg.nextId) : null;
    var dotsEl = cfg.dotsId ? document.getElementById(cfg.dotsId) : null;
    var rafId = 0;
    var dotCount = -1;
    var needsCenter = true;

    function items() { return Array.prototype.slice.call(track.children); }

    function activeIndex() {
      var list = items();
      var center = track.scrollLeft + track.clientWidth / 2;
      var best = 0;
      var bestDist = Infinity;
      list.forEach(function (el, i) {
        var dist = Math.abs(el.offsetLeft + el.offsetWidth / 2 - center);
        if (dist < bestDist) { bestDist = dist; best = i; }
      });
      return best;
    }

    function offsetToCenter(el) {
      return Math.max(0, el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2);
    }

    function goTo(index) {
      var list = items();
      if (!list.length) return;
      var target = list[Math.max(0, Math.min(list.length - 1, index))];
      var left = offsetToCenter(target);
      try { track.scrollTo({ left: left, behavior: "smooth" }); }
      catch (e) { track.scrollLeft = left; }
    }

    function centerSelected() {
      if (!cfg.selectedSelector || !track.clientWidth) return;
      var el = track.querySelector(cfg.selectedSelector);
      if (el) track.scrollLeft = offsetToCenter(el);
    }

    function renderDots(count, active) {
      if (!dotsEl) return;
      if (count !== dotCount) {
        dotCount = count;
        dotsEl.textContent = "";
        for (var i = 0; i < count; i++) {
          (function (idx) {
            var dot = document.createElement("button");
            dot.type = "button";
            dot.className = "carousel-dot";
            dot.setAttribute("aria-label", "Pilihan ke-" + (idx + 1));
            dot.addEventListener("click", function () { goTo(idx); });
            dotsEl.appendChild(dot);
          })(i);
        }
      }
      dotsEl.classList.toggle("hidden", count <= 1);
      Array.prototype.forEach.call(dotsEl.children, function (dot, i) {
        dot.classList.toggle("active", i === active);
        if (i === active) dot.setAttribute("aria-current", "true");
        else dot.removeAttribute("aria-current");
      });
    }

    function update() {
      if (!track.clientWidth) return;
      if (needsCenter) { centerSelected(); needsCenter = false; }
      var overflow = track.scrollWidth - track.clientWidth;
      wrap.classList.toggle("is-static", overflow <= 2);
      if (prevBtn) prevBtn.disabled = track.scrollLeft <= 2;
      if (nextBtn) nextBtn.disabled = track.scrollLeft >= overflow - 2;
      renderDots(items().length, activeIndex());
    }

    function schedule() {
      if (rafId) return;
      rafId = window.requestAnimationFrame(function () { rafId = 0; update(); });
    }

    if (prevBtn) prevBtn.addEventListener("click", function () { goTo(activeIndex() - 1); });
    if (nextBtn) nextBtn.addEventListener("click", function () { goTo(activeIndex() + 1); });
    track.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    if (typeof window.ResizeObserver === "function") new window.ResizeObserver(schedule).observe(track);
    if (typeof window.MutationObserver === "function") {
      new window.MutationObserver(function () { needsCenter = true; schedule(); }).observe(track, { childList: true });
    }

    var api = { refresh: function () { needsCenter = true; schedule(); } };
    carousels.push(api);
    schedule();
    return api;
  }

  function refreshCarousels() {
    carousels.forEach(function (c) { c.refresh(); });
  }

  function initArenaCarousels() {
    initCarousel({
      wrapId: "game-carousel-wrap", trackId: "game-cards-grid",
      prevId: "btn-game-prev", nextId: "btn-game-next", dotsId: "game-carousel-dots",
      selectedSelector: ".game-pick-card.active"
    });
    initCarousel({
      wrapId: "character-carousel-wrap", trackId: "character-selector-grid",
      prevId: "btn-char-prev", nextId: "btn-char-next", dotsId: "char-carousel-dots",
      selectedSelector: ".char-tile.active"
    });
  }

  // Kartu pilihan (tingkat kesulitan, soal per level). Nilai terpilih dibaca lewat window.LenteraSetupSelections.
  function initOptionCards() {
    var cards = document.querySelectorAll(".option-card[data-setting]");
    Array.prototype.forEach.call(cards, function (btn) {
      btn.tabIndex = btn.getAttribute("aria-checked") === "true" ? 0 : -1;

      function choose(target, moveFocus) {
        var group = target.parentElement;
        if (!group) return;
        Array.prototype.forEach.call(group.querySelectorAll(".option-card"), function (other) {
          var on = other === target;
          other.setAttribute("aria-checked", on ? "true" : "false");
          other.tabIndex = on ? 0 : -1;
        });
        var key = target.getAttribute("data-setting");
        var raw = target.getAttribute("data-value");
        setupSelections[key] = key === "questionsPerStage" ? Number(raw) : raw;
        if (moveFocus) target.focus();
        document.dispatchEvent(new CustomEvent("lentera:setup-change", { detail: Object.assign({}, setupSelections) }));
      }

      btn.addEventListener("click", function () { choose(btn, false); });
      btn.addEventListener("keydown", function (e) {
        var step = 0;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") step = 1;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") step = -1;
        if (!step) return;
        e.preventDefault();
        var siblings = Array.prototype.slice.call(btn.parentElement.querySelectorAll(".option-card"));
        var next = siblings[(siblings.indexOf(btn) + step + siblings.length) % siblings.length];
        if (next) choose(next, true);
      });
    });
  }

  // Mode bermain (Solo / Bareng Teman): tombol saklar menggantikan dropdown lama.
  function initPlayModeSwitch() {
    var buttons = document.querySelectorAll("[data-play-mode]");
    var playerGroup = document.getElementById("player-count-group");
    var hostGroup = document.getElementById("host-mode-group");

    function applyMode(mode) {
      setupSelections.playMode = mode === "mabar" ? "mabar" : "solo";
      var friends = setupSelections.playMode === "mabar";
      Array.prototype.forEach.call(buttons, function (b) {
        var on = b.getAttribute("data-play-mode") === setupSelections.playMode;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      if (playerGroup) playerGroup.classList.toggle("hidden", !friends);
      if (hostGroup) hostGroup.classList.toggle("hidden", !friends);
      document.dispatchEvent(new CustomEvent("lentera:setup-change", { detail: Object.assign({}, setupSelections) }));
    }

    Array.prototype.forEach.call(buttons, function (b) {
      b.addEventListener("click", function () { applyMode(b.getAttribute("data-play-mode")); });
    });
    applyMode(setupSelections.playMode);
  }

  window.LenteraSetupSelections = {
    get: function () { return Object.assign({}, setupSelections); }
  };

  var skillCooldownEl = document.getElementById("hero-skill-cooldown");
  if (skillCooldownEl && CFG.SKILL_COOLDOWN_SEC) {
    skillCooldownEl.textContent = "Jeda pemakaian " + CFG.SKILL_COOLDOWN_SEC + " detik";
  }

  initOptionCards();
  initPlayModeSwitch();
  initArenaCarousels();

  GAME_MGR.init({
    onScoreSaved: async function (bestScore) {
      if (!currentUser || !currentUser.uid) return;
      if (bestScore > (currentUser.bestQuizScore || 0)) {
        currentUser.bestQuizScore = bestScore;
        await FB.updateUserProgress(currentUser.uid, { bestQuizScore: bestScore });
      }
    },
    onCoinsEarned: function (coins) { MABAR.addCoins(coins); },
    onBackToChat: function () { switchView("chat"); },
    onGenerateQuestions: generateQuestionsHandler,
    onQuestionRecovery: setQuestionRecovery,
    onScoreProgress: function (patch, force) {
      if (!MABAR.isInRoom()) return Promise.resolve({ skipped: true });
      return MABAR.pushPlayerUpdate(patch, force);
    },
    onGameFinished: function () { MABAR.showResultLeaderboard(); },
    onActiveGameChange: syncGameFocusLock,
    onNotify: showToast
  });

  MABAR.init({
    onStartSharedGame: function (payload) {
      switchView("quiz");
      GAME_MGR.launchWithData(payload);
    },
    onRoomPauseChanged: function (paused) {
      if (typeof GAME_MGR.setExternalPaused === "function") {
        GAME_MGR.setExternalPaused(Boolean(paused));
      }
    },
    onOpenModeratorView: function (room) {
      switchView("quiz");
      GAME_MGR.openModeratorStage(room);
    },
    onShowRoomResults: function (room) {
      switchView("quiz");
      GAME_MGR.showRemoteResultPanel(room);
      MABAR.showResultLeaderboard();
    },
    onKicked: function () {
      GAME_MGR.showSetupScreen();
      switchView("quiz");
      showToast(STR.moderator.kickedNotice, "error");
    },
    onRoomClosed: function (message) {
      GAME_MGR.showSetupScreen();
      switchView("quiz");
      showToast(message || "Room telah dibubarkan oleh moderator.", "info");
    },
    onLeftRoom: function () {
      GAME_MGR.showSetupScreen();
      switchView("quiz");
    },
    onGenerateQuestions: generateQuestionsHandler,
    onQuestionRecovery: setQuestionRecovery,
    getGameSetupParams: function () {
      var params = GAME_MGR.getSetupParams() || {};
      if (!params.difficulty) params.difficulty = setupSelections.difficulty;
      if (!params.questionsPerStage) params.questionsPerStage = setupSelections.questionsPerStage;
      return params;
    },
    onNotify: showToast
  });

  var cachedSession = AUTH_STORE.getCachedSession();
  if (cachedSession && cachedSession.uid) {
    enterApp(cachedSession, true);
  } else if (window.location.hash === "#view-copyright") {
    showPublicCopyrightView();
  } else {
    loginScreen.classList.remove("hidden");
  }

  if (FB.isReady()) {
    FB.onAuthChanged(function (fbUser) {
      handleAuthStateChange(fbUser).catch(function (authError) {
        console.error("Gagal memproses status masuk:", authError);
        showToast("Terjadi kendala saat memuat akunmu. Coba muat ulang halaman.", "error");
      });
    });
  } else if (!cachedSession && window.location.hash !== "#view-copyright") {
    loginScreen.classList.remove("hidden");
    showLoginError(STR.login.firebaseUnavailable);
  }
})();
