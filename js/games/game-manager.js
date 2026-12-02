/**
 * Pengelola Arena Game Lentera ID (Tahap 3B).
 * - Carousel horizontal jenis permainan (#game-cards-grid) lengkap dengan tombol panah & titik halaman.
 * - Panel pengaturan dinamis: bagian yang tampil mengikuti karakteristik game yang aktif.
 * - Kartu Tingkat Kesulitan (#difficulty-cards-group) & pil Soal per Level (#q-per-stage-cards).
 * - Carousel karakter 3D berputar (#character-selector-grid) dengan geser sentuh, sprite piksel,
 *   ikon skill, badge status, tombol pakai/beli, dan info skill.
 * Siklus hidup permainan (launch, hasil, moderator, anti-curang) dipertahankan dari versi sebelumnya.
 */
window.LenteraGameManager = (function () {
  var CFG = window.LENTERA_CONFIG;
  var CORE = window.LenteraGameCore;
  var CONTENT = window.LenteraContent;
  var ANTICHEAT = window.LenteraAntiCheat;
  var AUTH = window.LenteraAuthStorage;

  var DIFFICULTIES = (CFG && Array.isArray(CFG.DIFFICULTIES) && CFG.DIFFICULTIES.length) ? CFG.DIFFICULTIES : [
    { id: "mudah", label: "Mudah", seconds: 20, multiplier: 1.0, multiplierText: "1.0x" },
    { id: "sedang", label: "Sedang", seconds: 15, multiplier: 1.25, multiplierText: "1.25x" },
    { id: "sulit", label: "Sulit", seconds: 10, multiplier: 1.5, multiplierText: "1.5x" }
  ];
  var DEFAULT_QUESTION_OPTIONS = [5, 10, 15];

  // Karakteristik tiap game menentukan bagian panel pengaturan yang tampil.
  // Game baru cukup menambah entri di sini atau menyediakan properti `settings` pada metadata game.
  var DEFAULT_PROFILE = {
    difficulty: true,
    questionsPerStage: true,
    questionOptions: DEFAULT_QUESTION_OPTIONS,
    stages: true,
    multiplayer: true,
    hostMode: true
  };
  var GAME_PROFILES = {
    "lentera-quiz": { difficulty: true, questionsPerStage: true, stages: true, multiplayer: true, hostMode: true }
  };

  var SKILL_ICONS = {
    hop: "M6 14l6-6 6 6M6 20l6-6 6 6",
    confuse: "M7 7h12l-3-3M17 17H5l3 3",
    maniburst: "M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z",
    shock: "M13 2L5 14h6l-1 8 8-12h-6z",
    whip: "M4 18c6 0 4-10 10-10 3 0 4 2 6 4",
    lasso: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 8a4 4 0 1 1 0 8",
    smash: "M12 2v6M12 16v6M2 12h6M16 12h6M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4",
    atomic: "M3 12h4l2-5 3 10 2-5h7",
    snap: "M4 4l6 6M20 4l-6 6M4 20l6-6M20 20l-6-6",
    _default: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"
  };

  var selectedSubject = "indonesia";
  var selectedGame = "lentera-quiz";
  var selectedDifficulty = "sedang";
  var selectedQuestionsPerStage = 10;
  var activeInstance = null;
  var playMode = "solo";
  var pendingStartParams = null;
  var lastLaunchOpts = null;
  var currentUid = "";

  var callbacks = {
    onScoreSaved: null,
    onBackToChat: null,
    onGenerateQuestions: null,
    onScoreProgress: null,
    onGameFinished: null,
    onCoinsEarned: null,
    onNotify: null,
    onQuestionRecovery: null
  };

  // DOM
  var elSetup, elStage, elModStage, elResult;
  var elGameWrap, elGameCards, elGameDots, elGamePrev, elGameNext;
  var elPlayerGroup, elPlayerNumber, elPlayerDec, elPlayerInc, elPlayerPresets, elPlayerModeNote, elPlayModeGroup, elModeButtons;
  var elStageNumber, elStageDec, elStageInc, elStagePresets, elQPerStageGroup, elQPerStageCards, elHostModeGroup, elHostMode;
  var elDynamicSettings, elDifficultyGroup;
  var elBestBadge, elStartBtn, elStatusMsg;
  var elMount, elStageTitle, elHudProgress, elHudTimer, elHudScore, elHudCombo;
  var elMuteBtn, elPauseBtn, elExitBtn;
  var elResultTitle, elResultScore, elResultSummary, elResultCorrect, elResultWrong, elResultExtraLabel, elResultExtraVal;
  var elCharWrap, elCharStage, elCharTrack, elCharPrev, elCharNext, elCharDots, elCoinsBadge;

  var ICON_SOUND_ON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  var ICON_SOUND_OFF = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  var ICON_PAUSE = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
  var ICON_PLAY = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
  var ICON_EXIT = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';
  var exitConfirmTimer = 0;
  var exitConfirmPending = false;

  function getMaxPlayersLimit() { return (CFG && CFG.MAX_PLAYERS_LIMIT) || 50; }
  function getMinStages() { return (CFG && CFG.MIN_STAGES) || 3; }
  function getMaxStages() { return (CFG && CFG.MAX_STAGES) || 10; }

  function notify(msg, type) { if (callbacks.onNotify) callbacks.onNotify(msg, type || "info"); }

  /* ------------------------------------------------------------------ */
  /* PROFIL GAME & DATA PENGATURAN                                       */
  /* ------------------------------------------------------------------ */
  function getProfile(gameId) {
    var meta = CORE.getGameMeta(gameId) || {};
    return Object.assign({}, DEFAULT_PROFILE, GAME_PROFILES[gameId] || {}, meta.settings || {});
  }

  function getAvailableGames() {
    var all = Array.isArray(CORE.GAMES) ? CORE.GAMES : [];
    var registry = window.LenteraGames || {};
    var ready = all.filter(function (g) { return g && registry[g.id]; });
    return ready.length ? ready : all.slice();
  }

  function getDifficultyMeta(id) {
    var found = DIFFICULTIES.filter(function (d) { return d.id === id; })[0];
    return found || DIFFICULTIES[1] || DIFFICULTIES[0];
  }

  function formatMultiplier(d) {
    return d.multiplierText || (Number(d.multiplier).toFixed(d.multiplier % 1 === 0 ? 1 : 2).replace(/0$/, "") + "x");
  }

  function emitSetupChange() {
    document.dispatchEvent(new CustomEvent("lentera:setup-change", {
      detail: {
        game: selectedGame,
        playMode: playMode === "friends" ? "mabar" : "solo",
        difficulty: selectedDifficulty,
        questionsPerStage: selectedQuestionsPerStage
      }
    }));
  }

  /* ------------------------------------------------------------------ */
  /* VALIDASI JUMLAH PEMAIN & STAGE (STEPPER + PRESET PIL)               */
  /* ------------------------------------------------------------------ */
  function syncPlayerStepperUI(val, enabled) {
    var limit = getMaxPlayersLimit();
    if (elPlayerDec) elPlayerDec.disabled = !enabled || val <= 2;
    if (elPlayerInc) elPlayerInc.disabled = !enabled || val >= limit;
    if (elPlayerPresets) {
      Array.prototype.forEach.call(elPlayerPresets.querySelectorAll("[data-player-preset]"), function (b) {
        var pv = Number(b.getAttribute("data-player-preset"));
        var on = enabled && pv === val;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.disabled = !enabled;
      });
    }
  }

  function syncStageStepperUI(val) {
    var minS = getMinStages();
    var maxS = getMaxStages();
    if (elStageDec) elStageDec.disabled = val <= minS;
    if (elStageInc) elStageInc.disabled = val >= maxS;
    if (elStagePresets) {
      Array.prototype.forEach.call(elStagePresets.querySelectorAll("[data-stage-preset]"), function (b) {
        var pv = Number(b.getAttribute("data-stage-preset"));
        var on = pv === val;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
  }

  function sanitizePlayerCount(rawVal, showWarn) {
    var limit = getMaxPlayersLimit();
    var str = String(rawVal === null || typeof rawVal === "undefined" ? "" : rawVal).trim();
    var num = Number(str);
    var corrected = false;
    var val;

    if (!str || !Number.isFinite(num) || !Number.isInteger(num)) {
      corrected = true;
      val = Math.round(Number.isFinite(num) ? num : 1);
    } else {
      val = num;
    }

    if (val < 1) { val = 1; corrected = true; }
    if (val > limit) { val = limit; corrected = true; }

    if (elPlayerNumber) elPlayerNumber.value = String(val);
    updateModeHints(val);

    if (corrected && showWarn) notify("Jumlah pemain harus bilangan bulat antara 1 dan " + limit + ".", "info");
    return val;
  }

  function sanitizeStageCount(rawVal, showWarn) {
    var minS = getMinStages();
    var maxS = getMaxStages();
    var str = String(rawVal === null || typeof rawVal === "undefined" ? "" : rawVal).trim();
    var num = Number(str);
    var corrected = false;
    var val;

    if (!str || !Number.isFinite(num) || !Number.isInteger(num)) {
      corrected = true;
      val = Math.round(Number.isFinite(num) ? num : minS);
    } else {
      val = num;
    }

    if (val < minS) { val = minS; corrected = true; }
    if (val > maxS) { val = maxS; corrected = true; }

    if (elStageNumber) elStageNumber.value = String(val);
    syncStageStepperUI(val);

    if (corrected && showWarn) notify("Jumlah stage harus bilangan bulat antara " + minS + " sampai " + maxS + ".", "info");
    return val;
  }

  function syncModeButtons() {
    if (!elModeButtons) return;
    Array.prototype.forEach.call(elModeButtons, function (b) {
      var on = (b.getAttribute("data-play-mode") === "mabar") === (playMode === "friends");
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function updateModeHints(players) {
    var profile = getProfile(selectedGame);
    if (!profile.multiplayer && playMode !== "solo") { playMode = "solo"; syncModeButtons(); }
    var friends = Boolean(profile.multiplayer) && playMode === "friends";

    var minPlayers = friends ? 2 : 1;
    if (elPlayerNumber) elPlayerNumber.min = String(minPlayers);
    if (friends && players < 2) players = 4;
    if (!friends) players = 1;
    if (elPlayerNumber) {
      elPlayerNumber.value = String(players);
      elPlayerNumber.disabled = !friends;
    }
    syncPlayerStepperUI(players, friends);

    if (elPlayerGroup) elPlayerGroup.classList.toggle("hidden", !friends);
    if (elHostModeGroup) elHostModeGroup.classList.toggle("hidden", !friends || !profile.hostMode);

    if (!elPlayerModeNote || !elStartBtn) return;
    if (!friends) {
      elPlayerModeNote.textContent = "Mode Solo · 1 pemain";
      elStartBtn.textContent = "Mulai Solo";
    } else {
      elPlayerModeNote.textContent = "Bareng Teman · " + players + " pemain";
      elStartBtn.textContent = "Buat ruang";
    }
  }

  function refreshPersonalBestBadge() {
    if (!elBestBadge) return;
    var best = CORE.getBestScore(selectedGame, selectedSubject);
    var gMeta = CORE.getGameMeta(selectedGame);
    var sName = CONTENT.getSubjectName(selectedSubject);
    elBestBadge.textContent = "Rekor terbaik " + gMeta.name + " \u2022 " + sName + ": " + best;
  }

  /* ------------------------------------------------------------------ */
  /* KARTU PILIHAN (KESULITAN & SOAL PER LEVEL)                          */
  /* ------------------------------------------------------------------ */
  function renderOptionCards(container, settingKey, items, selectedValue, onPick) {
    if (!container) return;
    container.textContent = "";
    var buttons = [];

    function choose(value, moveFocus) {
      buttons.forEach(function (b) {
        var on = b.getAttribute("data-value") === String(value);
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        if (on && moveFocus) b.focus();
      });
      onPick(value);
    }

    items.forEach(function (item, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-card";
      btn.setAttribute("role", "radio");
      btn.setAttribute("data-setting", settingKey);
      btn.setAttribute("data-value", String(item.value));
      var on = String(item.value) === String(selectedValue);
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;

      var label = document.createElement("span");
      label.textContent = item.label;
      btn.appendChild(label);
      if (item.small) {
        var small = document.createElement("small");
        small.textContent = item.small;
        btn.appendChild(small);
      }

      btn.addEventListener("click", function () { choose(item.value, false); });
      btn.addEventListener("keydown", function (e) {
        var step = 0;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") step = 1;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") step = -1;
        if (!step) return;
        e.preventDefault();
        var next = items[(idx + step + items.length) % items.length];
        choose(next.value, true);
      });
      buttons.push(btn);
      container.appendChild(btn);
    });

    // Pastikan setidaknya satu kartu dapat difokuskan lewat keyboard.
    if (buttons.length && !buttons.some(function (b) { return b.tabIndex === 0; })) buttons[0].tabIndex = 0;
  }

  function renderDifficultyCards() {
    if (!elDifficultyGroup) return;
    if (!DIFFICULTIES.some(function (d) { return d.id === selectedDifficulty; })) selectedDifficulty = getDifficultyMeta("sedang").id;
    renderOptionCards(elDifficultyGroup, "difficulty", DIFFICULTIES.map(function (d) {
      return { value: d.id, label: d.label, small: d.seconds + " detik \u00B7 " + formatMultiplier(d) };
    }), selectedDifficulty, function (value) {
      selectedDifficulty = value;
      pendingStartParams = null;
      emitSetupChange();
    });
  }

  function renderQuestionPills() {
    if (!elQPerStageCards) return;
    var options = (getProfile(selectedGame).questionOptions || DEFAULT_QUESTION_OPTIONS).map(Number).filter(function (n) { return n > 0; });
    if (!options.length) options = DEFAULT_QUESTION_OPTIONS.slice();
    if (options.indexOf(selectedQuestionsPerStage) === -1) {
      selectedQuestionsPerStage = options.indexOf(10) !== -1 ? 10 : options[0];
    }
    renderOptionCards(elQPerStageCards, "questionsPerStage", options.map(function (n) {
      return { value: n, label: n + " soal" };
    }), selectedQuestionsPerStage, function (value) {
      selectedQuestionsPerStage = Number(value);
      pendingStartParams = null;
      emitSetupChange();
    });
  }

  // Sesuaikan panel pengaturan dengan karakteristik game aktif.
  function applyGameProfile() {
    var profile = getProfile(selectedGame);
    function toggleGroup(el, show) {
      if (!el) return;
      var group = el.classList && el.classList.contains("form-group") ? el : (el.closest ? el.closest(".form-group") : null);
      if (group) group.classList.toggle("hidden", !show);
    }
    toggleGroup(elDifficultyGroup, profile.difficulty);
    if (elQPerStageGroup) elQPerStageGroup.classList.toggle("hidden", !profile.questionsPerStage);
    toggleGroup(elStageNumber, profile.stages);
    toggleGroup(elPlayModeGroup, profile.multiplayer);
    if (elDynamicSettings) elDynamicSettings.classList.toggle("hidden", !profile.difficulty && !profile.questionsPerStage);
    renderQuestionPills();
    updateModeHints(Number(elPlayerNumber && elPlayerNumber.value) || 1);
    emitSetupChange();
  }

  /* ------------------------------------------------------------------ */
  /* CAROUSEL JENIS PERMAINAN                                            */
  /* ------------------------------------------------------------------ */
  var gameSettleTimer = 0;
  var gameDotsCount = -1;

  // Ganti pembungkus carousel dengan salinan bersih agar tidak ada pendengar lama yang bertabrakan.
  function resetCarouselWrap(id) {
    var old = document.getElementById(id);
    if (!old || !old.parentNode) return old;
    var fresh = old.cloneNode(true);
    old.parentNode.replaceChild(fresh, old);
    return fresh;
  }

  function gameIndex() {
    var games = getAvailableGames();
    for (var i = 0; i < games.length; i++) if (games[i].id === selectedGame) return i;
    return 0;
  }

  function offsetToCenter(track, el) {
    return Math.max(0, el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2);
  }

  function scrollToGame(index, smooth) {
    if (!elGameCards) return;
    var el = elGameCards.children[index];
    if (!el || !elGameCards.clientWidth) return;
    var left = offsetToCenter(elGameCards, el);
    if (smooth) {
      try { elGameCards.scrollTo({ left: left, behavior: "smooth" }); } catch (e) { elGameCards.scrollLeft = left; }
    } else {
      var prev = elGameCards.style.scrollBehavior;
      elGameCards.style.scrollBehavior = "auto";
      elGameCards.scrollLeft = left;
      elGameCards.style.scrollBehavior = prev;
    }
  }

  function nearestGameIndex() {
    var kids = Array.prototype.slice.call(elGameCards.children);
    var center = elGameCards.scrollLeft + elGameCards.clientWidth / 2;
    var best = 0;
    var bestDist = Infinity;
    kids.forEach(function (el, i) {
      var dist = Math.abs(el.offsetLeft + el.offsetWidth / 2 - center);
      if (dist < bestDist) { bestDist = dist; best = i; }
    });
    return best;
  }

  function renderGameDots(count) {
    if (!elGameDots) return;
    if (count !== gameDotsCount) {
      gameDotsCount = count;
      elGameDots.textContent = "";
      var games = getAvailableGames();
      for (var i = 0; i < count; i++) {
        (function (idx) {
          var dot = document.createElement("button");
          dot.type = "button";
          dot.className = "carousel-dot";
          dot.setAttribute("aria-label", "Permainan ke-" + (idx + 1) + ": " + games[idx].name);
          dot.addEventListener("click", function () { selectGame(games[idx].id, true); });
          elGameDots.appendChild(dot);
        })(i);
      }
    }
    elGameDots.classList.toggle("hidden", count <= 1);
  }

  function updateGameActiveUI() {
    var games = getAvailableGames();
    var idx = gameIndex();
    if (elGameCards) {
      Array.prototype.forEach.call(elGameCards.children, function (el, i) {
        var on = i === idx;
        el.classList.toggle("active", on);
        el.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
    if (elGameDots) {
      Array.prototype.forEach.call(elGameDots.children, function (dot, i) {
        dot.classList.toggle("active", i === idx);
        if (i === idx) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
      });
    }
    if (elGamePrev) elGamePrev.disabled = idx <= 0;
    if (elGameNext) elGameNext.disabled = idx >= games.length - 1;
    if (elGameWrap) elGameWrap.classList.toggle("is-static", games.length <= 1);
  }

  function selectGame(gameId, scroll) {
    var games = getAvailableGames();
    var changed = gameId !== selectedGame;
    if (changed) {
      selectedGame = gameId;
      pendingStartParams = null;
    }
    updateGameActiveUI();
    if (scroll) scrollToGame(gameIndex(), true);
    if (changed) {
      applyGameProfile();
      refreshPersonalBestBadge();
    }
    return games.length;
  }

  function moveGame(delta) {
    var games = getAvailableGames();
    var next = Math.max(0, Math.min(games.length - 1, gameIndex() + delta));
    if (games[next]) selectGame(games[next].id, true);
  }

  function renderGameCards() {
    if (!elGameCards) return;
    var games = getAvailableGames();
    if (games.length && !games.some(function (g) { return g.id === selectedGame; })) selectedGame = games[0].id;
    elGameCards.textContent = "";

    games.forEach(function (game) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-pick-card";
      btn.setAttribute("data-game-id", game.id);

      var head = document.createElement("div");
      head.className = "game-pick-head";
      var title = document.createElement("strong");
      title.textContent = game.name;
      var dur = document.createElement("span");
      dur.className = "game-pick-dur";
      dur.textContent = game.duration;
      head.appendChild(title);
      head.appendChild(dur);

      var desc = document.createElement("p");
      desc.textContent = game.desc;

      btn.appendChild(head);
      btn.appendChild(desc);
      btn.addEventListener("click", function () { selectGame(game.id, true); });
      elGameCards.appendChild(btn);
    });

    gameDotsCount = -1;
    renderGameDots(games.length);
    updateGameActiveUI();
    scrollToGame(gameIndex(), false);
  }

  function bindGameCarousel() {
    if (!elGameCards) return;
    if (elGamePrev) elGamePrev.addEventListener("click", function () { moveGame(-1); });
    if (elGameNext) elGameNext.addEventListener("click", function () { moveGame(1); });

    // Geser kanan-kiri (scroll-snap bawaan): pilih kartu yang berhenti di tengah.
    elGameCards.addEventListener("scroll", function () {
      window.clearTimeout(gameSettleTimer);
      gameSettleTimer = window.setTimeout(function () {
        var games = getAvailableGames();
        var game = games[nearestGameIndex()];
        if (game) selectGame(game.id, false);
      }, 110);
    }, { passive: true });

    elGameCards.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { e.preventDefault(); moveGame(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); moveGame(-1); }
    });

    // Pusatkan ulang kartu terpilih saat ukuran berubah atau panel baru terlihat.
    var recenter = function () { scrollToGame(gameIndex(), false); };
    if (typeof window.ResizeObserver === "function") new window.ResizeObserver(recenter).observe(elGameCards);
    window.addEventListener("resize", recenter);
  }

  /* ------------------------------------------------------------------ */
  /* CAROUSEL KARAKTER 3D                                                */
  /* ------------------------------------------------------------------ */
  var CHAR_CANVAS_W = 76;
  var CHAR_CANVAS_H = 84;
  var charCenter = 0;
  var charTiles = [];
  var spriteRaf = 0;
  var swallowClickUntil = 0;
  var charObserver = null;
  var charIntersectionObserver = null;
  var charCarouselBound = false;

  var CHAR_STYLE_ID = "gm-char-card-style";
  var CHAR_STYLE = [
    "#character-carousel-stage{min-height:206px !important;touch-action:pan-y;-webkit-user-select:none;user-select:none;}",
    "#character-selector-grid{outline:none;}",
    "#character-selector-grid .char-tile{min-height:0;flex-direction:column;align-items:stretch;}",
    "#character-selector-grid .char-tile-main{flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;padding:10px 10px 8px;text-align:center;cursor:pointer;}",
    "#character-selector-grid .char-tile-info{align-items:center;width:100%;gap:2px;}",
    "#character-selector-grid .char-tile-info strong{max-width:100%;font-size:0.88rem;}",
    "#character-selector-grid .char-info-btn{top:8px;right:8px;transform:none;}",
    ".gm-char-canvas{display:block;width:" + CHAR_CANVAS_W + "px;height:" + CHAR_CANVAS_H + "px;pointer-events:none;}",
    ".char-tile.locked .gm-char-canvas{filter:grayscale(0.55) brightness(0.85);}",
    ".gm-skill-line{display:flex;align-items:center;justify-content:center;gap:4px;max-width:100%;font-size:0.74rem;color:var(--text-secondary);}",
    ".gm-skill-line span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".gm-skill-ico{flex:0 0 auto;width:13px;height:13px;}",
    ".gm-char-status{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px;min-height:28px;margin-top:2px;}",
    ".gm-char-status .btn{min-height:26px;padding:3px 10px;font-size:0.76rem;}"
  ].join("\n");

  function injectCharStyle() {
    if (document.getElementById(CHAR_STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = CHAR_STYLE_ID;
    style.textContent = CHAR_STYLE;
    document.head.appendChild(style);
  }

  function getCharList() { return (CFG && Array.isArray(CFG.CHARACTERS)) ? CFG.CHARACTERS : []; }

  function readRoster() {
    var r = AUTH && AUTH.getLocalRoster ? AUTH.getLocalRoster() : { coins: 0, unlockedCharacters: [] };
    return { coins: Math.max(0, Number(r.coins) || 0), unlockedCharacters: Array.isArray(r.unlockedCharacters) ? r.unlockedCharacters.slice() : [] };
  }

  function isUnlocked(ch, roster) {
    return ch.price === 0 || roster.unlockedCharacters.indexOf(ch.id) !== -1;
  }

  function getEquippedCharacter() {
    var list = getCharList();
    if (!list.length) return null;
    var roster = readRoster();
    var selId = AUTH && AUTH.getSelectedCharacter ? AUTH.getSelectedCharacter() : list[0].id;
    var found = list.filter(function (c) { return c.id === selId; })[0];
    if (!found || !isUnlocked(found, roster)) found = list[0];
    return found;
  }

  function circularOffset(index) {
    var n = charTiles.length;
    if (n <= 1) return 0;
    var d = (((index - charCenter) % n) + n) % n;
    if (d > n / 2) d -= n;
    return d;
  }

  function makeSkillIcon(skillId) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "gm-skill-ico");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    var path = document.createElementNS(NS, "path");
    path.setAttribute("d", SKILL_ICONS[skillId] || SKILL_ICONS._default);
    svg.appendChild(path);
    return svg;
  }

  function showSkillModal(ch) {
    var modal = document.getElementById("hero-skill-modal");
    if (!modal || !ch) return;
    var avatar = document.getElementById("hero-skill-avatar");
    var title = document.getElementById("hero-skill-title");
    var badge = document.getElementById("hero-skill-badge");
    var skillName = document.getElementById("hero-skill-name");
    var skillDesc = document.getElementById("hero-skill-desc");
    var cooldown = document.getElementById("hero-skill-cooldown");
    if (avatar) {
      avatar.src = ch.avatar || "";
      avatar.alt = ch.name || "";
      avatar.style.display = ch.avatar ? "block" : "none";
    }
    if (title) title.textContent = ch.name || "Karakter";
    if (badge) badge.textContent = ch.price === 0 ? "Gratis" : (ch.price + " Koin Lentera");
    if (skillName) skillName.textContent = ch.skillName || "-";
    if (skillDesc) skillDesc.textContent = ch.skillDesc || "-";
    if (cooldown && CFG && CFG.SKILL_COOLDOWN_SEC) cooldown.textContent = "Jeda pemakaian " + CFG.SKILL_COOLDOWN_SEC + " detik";
    modal.classList.remove("hidden");
  }

  function hideSkillModal() {
    var modal = document.getElementById("hero-skill-modal");
    if (modal) modal.classList.add("hidden");
  }

  function persistProgress(patch) {
    var fb = window.FirebaseBridge;
    if (!currentUid || !fb || typeof fb.updateUserProgress !== "function") return;
    try {
      var p = fb.updateUserProgress(currentUid, patch);
      if (p && typeof p.catch === "function") p.catch(function () { /* simpan lokal tetap berlaku */ });
    } catch (e) { /* abaikan */ }
  }

  function equipCharacter(ch) {
    if (AUTH && AUTH.setSelectedCharacter) AUTH.setSelectedCharacter(ch.id);
    persistProgress({ selectedCharacter: ch.id });
    var mabar = window.LenteraMabar;
    if (mabar && mabar.isInRoom && mabar.isInRoom() && mabar.pushPlayerUpdate) {
      Promise.resolve(mabar.pushPlayerUpdate({ characterId: ch.id }, true)).catch(function (err) {
        notify("Gagal menyimpan karakter pemain: " + ((err && err.message) || "kesalahan jaringan"), "error");
      });
    }
    document.dispatchEvent(new CustomEvent("lentera:character-change", { detail: { id: ch.id } }));
    renderCharacters(true);
  }

  function buyCharacter(ch) {
    var roster = readRoster();
    if (isUnlocked(ch, roster)) { equipCharacter(ch); return; }
    if (roster.coins < ch.price) {
      notify("Koin belum cukup. Dibutuhkan " + ch.price + " koin untuk membuka " + ch.name + ".", "info");
      return;
    }
    roster.coins -= ch.price;
    roster.unlockedCharacters.push(ch.id);
    if (AUTH && AUTH.saveLocalRoster) AUTH.saveLocalRoster(roster);
    persistProgress({ coins: roster.coins, unlockedCharacters: roster.unlockedCharacters });
    document.dispatchEvent(new CustomEvent("lentera:roster-change", { detail: { coins: roster.coins, unlockedCharacters: roster.unlockedCharacters.slice() } }));
    notify("Karakter " + ch.name + " berhasil dibuka.", "success");
    equipCharacter(ch);
  }

  function buildCharTile(ch, index, roster, equippedId) {
    var unlocked = isUnlocked(ch, roster);
    var equipped = ch.id === equippedId && unlocked;

    var tile = document.createElement("div");
    tile.className = "char-tile" + (equipped ? " is-equipped" : "") + (!unlocked ? " locked" : "");
    tile.setAttribute("data-gm-char", "1");
    tile.setAttribute("data-char-id", ch.id);
    tile.setAttribute("role", "group");
    tile.setAttribute("aria-label", ch.name);

    var main = document.createElement("div");
    main.className = "char-tile-main";

    var canvas = document.createElement("canvas");
    canvas.className = "gm-char-canvas";
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(CHAR_CANVAS_W * dpr);
    canvas.height = Math.round(CHAR_CANVAS_H * dpr);
    canvas.setAttribute("aria-hidden", "true");
    main.appendChild(canvas);

    var info = document.createElement("div");
    info.className = "char-tile-info";
    var nm = document.createElement("strong");
    nm.textContent = ch.name;
    info.appendChild(nm);

    var skillLine = document.createElement("div");
    skillLine.className = "gm-skill-line char-skill-name";
    skillLine.appendChild(makeSkillIcon(ch.skillId));
    var skillText = document.createElement("span");
    skillText.textContent = ch.skillName || "-";
    skillLine.appendChild(skillText);
    info.appendChild(skillLine);

    var status = document.createElement("div");
    status.className = "gm-char-status";
    var badge = document.createElement("span");
    badge.className = "char-price-tag";
    badge.textContent = equipped ? "Dipakai" : (unlocked ? "Terbuka" : (ch.price + " koin"));
    status.appendChild(badge);

    if (!equipped) {
      var action = document.createElement("button");
      action.type = "button";
      action.className = "btn btn-sm " + (unlocked ? "btn-secondary" : "btn-primary");
      action.textContent = unlocked ? "Pakai" : "Beli";
      action.setAttribute("aria-label", (unlocked ? "Pakai " : "Beli ") + ch.name);
      action.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (unlocked) equipCharacter(ch); else buyCharacter(ch);
      });
      status.appendChild(action);
    }
    info.appendChild(status);
    main.appendChild(info);

    var infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "char-info-btn";
    infoBtn.setAttribute("aria-label", "Info skill " + ch.name);
    infoBtn.title = "Info skill " + ch.name;
    infoBtn.textContent = "?";
    infoBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      showSkillModal(ch);
    });

    tile.appendChild(main);
    tile.appendChild(infoBtn);

    // Klik kartu samping memutarnya ke tengah.
    tile.addEventListener("click", function () {
      if (Date.now() < swallowClickUntil) return;
      if (circularOffset(index) !== 0) rotateTo(index);
    });

    return { el: tile, canvas: canvas, ctx: canvas.getContext("2d"), ch: ch, dpr: dpr };
  }

  function applyCharPositions() {
    var n = charTiles.length;
    charTiles.forEach(function (entry, i) {
      var off = circularOffset(i);
      var el = entry.el;
      el.classList.remove("is-center", "is-left", "is-right", "is-far-left", "is-far-right");
      var clamped = Math.max(-2, Math.min(2, off));
      if (off === 0) el.classList.add("is-center");
      else if (off === -1) el.classList.add("is-left");
      else if (off === 1) el.classList.add("is-right");
      else el.classList.add(off < 0 ? "is-far-left" : "is-far-right");
      el.setAttribute("data-offset", String(clamped));
      el.setAttribute("data-pos", String(clamped));
      entry.offset = off;

      var visible = Math.abs(off) <= 1;
      el.setAttribute("aria-hidden", visible ? "false" : "true");
      Array.prototype.forEach.call(el.querySelectorAll("button"), function (b) { b.tabIndex = off === 0 ? 0 : -1; });
    });
    if (elCharDots) {
      Array.prototype.forEach.call(elCharDots.children, function (dot, i) {
        var on = i === charCenter;
        dot.classList.toggle("active", on);
        if (on) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
      });
    }
    if (elCharWrap) elCharWrap.classList.toggle("is-static", n <= 1);
  }

  function rotateTo(index) {
    var n = charTiles.length;
    if (!n) return;
    charCenter = ((index % n) + n) % n;
    applyCharPositions();
  }

  function rotateBy(delta) { rotateTo(charCenter + delta); }

  function renderCharDots(count) {
    if (!elCharDots) return;
    elCharDots.textContent = "";
    var list = getCharList();
    for (var i = 0; i < count; i++) {
      (function (idx) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "carousel-dot";
        dot.setAttribute("aria-label", "Karakter ke-" + (idx + 1) + ": " + list[idx].name);
        dot.addEventListener("click", function () { rotateTo(idx); });
        elCharDots.appendChild(dot);
      })(i);
    }
    elCharDots.classList.toggle("hidden", count <= 1);
  }

  function renderCharacters(keepCenter) {
    if (!elCharTrack) return;
    var list = getCharList();
    var roster = readRoster();
    var equipped = getEquippedCharacter();
    var equippedId = equipped ? equipped.id : "";

    if (elCoinsBadge) elCoinsBadge.textContent = "Koin Lentera: " + roster.coins;

    if (!keepCenter || charCenter >= list.length) {
      charCenter = Math.max(0, list.map(function (c) { return c.id; }).indexOf(equippedId));
    }

    elCharTrack.textContent = "";
    charTiles = list.map(function (ch, i) { return buildCharTile(ch, i, roster, equippedId); });
    charTiles.forEach(function (entry) { elCharTrack.appendChild(entry.el); });

    renderCharDots(list.length);
    applyCharPositions();
    startSpriteLoop();
  }

  /* ----- Animasi sprite pada kartu karakter ----- */
  function drawCharSprite(entry, tSec) {
    var ctx = entry.ctx;
    if (!ctx) return;
    ctx.setTransform(entry.dpr, 0, 0, entry.dpr, 0, 0);
    ctx.clearRect(0, 0, CHAR_CANVAS_W, CHAR_CANVAS_H);
    var sprite = window.LenteraSprite;
    if (sprite && typeof sprite.drawCharacter === "function") {
      sprite.drawCharacter(ctx, {
        x: 8, y: 5, w: CHAR_CANVAS_W - 16, h: CHAR_CANVAS_H - 10,
        animState: "idle",
        phase: tSec * 2,
        facing: 1,
        character: entry.ch
      });
    } else {
      ctx.fillStyle = entry.ch.primary || "#999";
      ctx.beginPath();
      ctx.arc(CHAR_CANVAS_W / 2, CHAR_CANVAS_H / 2, 24, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function charCarouselVisible() {
    return Boolean(elCharWrap && elCharWrap.offsetParent !== null && !document.hidden);
  }

  function stopSpriteLoop() {
    if (spriteRaf) {
      window.cancelAnimationFrame(spriteRaf);
      spriteRaf = 0;
    }
  }

  function spriteTick(now) {
    spriteRaf = 0;
    if (!charTiles.length || !charCarouselVisible()) return;
    var t = (now || performance.now()) / 1000;
    charTiles.forEach(function (entry) {
      if (Math.abs(entry.offset || 0) > 1) return;
      try { drawCharSprite(entry, t); } catch (e) { /* lewati bingkai bermasalah */ }
    });
    spriteRaf = window.requestAnimationFrame(spriteTick);
  }

  function startSpriteLoop() {
    if (spriteRaf || !charCarouselVisible()) return;
    spriteRaf = window.requestAnimationFrame(spriteTick);
  }

  /* ----- Interaksi: panah, papan ketik, geser sentuh ----- */
  function bindCharCarousel() {
    if (!elCharTrack || charCarouselBound) return;
    charCarouselBound = true;
    if (elCharWrap) elCharWrap.classList.add("is-3d");
    if (elCharPrev) { elCharPrev.disabled = false; elCharPrev.addEventListener("click", function () { rotateBy(-1); }); }
    if (elCharNext) { elCharNext.disabled = false; elCharNext.addEventListener("click", function () { rotateBy(1); }); }

    elCharTrack.tabIndex = 0;
    elCharTrack.addEventListener("keydown", function (e) {
      if (e.target !== elCharTrack) return;
      if (e.key === "ArrowRight") { e.preventDefault(); rotateBy(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); rotateBy(-1); }
    });

    var stage = elCharStage || elCharTrack;
    var sw = { id: null, x: 0, y: 0, active: false, moved: false };

    // Setelah geseran, abaikan klik sesudahnya agar kartu/tombol tidak terpicu tak sengaja.
    stage.addEventListener("click", function (e) {
      if (Date.now() < swallowClickUntil) { e.stopPropagation(); e.preventDefault(); }
    }, true);

    function finishSwipe(clientX) {
      if (!sw.active) return;
      var dx = clientX - sw.x;
      if (sw.moved) {
        swallowClickUntil = Date.now() + 350;
        if (Math.abs(dx) >= 36) rotateBy(dx < 0 ? 1 : -1);
      }
      sw.active = false;
      sw.moved = false;
    }

    if (window.PointerEvent) {
      stage.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        sw = { id: e.pointerId, x: e.clientX, y: e.clientY, active: true, moved: false };
      });
      stage.addEventListener("pointermove", function (e) {
        if (!sw.active || e.pointerId !== sw.id) return;
        var dx = e.clientX - sw.x;
        var dy = e.clientY - sw.y;
        if (!sw.moved && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          sw.moved = true;
          try { stage.setPointerCapture(e.pointerId); } catch (err) { /* abaikan */ }
        }
      });
      stage.addEventListener("pointerup", function (e) { if (e.pointerId === sw.id) finishSwipe(e.clientX); });
      stage.addEventListener("pointercancel", function () { sw.active = false; sw.moved = false; });
    } else {
      stage.addEventListener("touchstart", function (e) {
        var t = e.changedTouches[0];
        sw = { id: t.identifier, x: t.clientX, y: t.clientY, active: true, moved: false };
      }, { passive: true });
      stage.addEventListener("touchmove", function (e) {
        if (!sw.active) return;
        var t = e.changedTouches[0];
        if (Math.abs(t.clientX - sw.x) > 12 && Math.abs(t.clientX - sw.x) > Math.abs(t.clientY - sw.y) * 1.2) sw.moved = true;
      }, { passive: true });
      stage.addEventListener("touchend", function (e) { finishSwipe(e.changedTouches[0].clientX); }, { passive: true });
      stage.addEventListener("touchcancel", function () { sw.active = false; sw.moved = false; }, { passive: true });
    }

    if (charObserver) { charObserver.disconnect(); charObserver = null; }
    if (typeof window.MutationObserver === "function") {
      charObserver = new window.MutationObserver(function (mutations) {
        var foreign = mutations.some(function (m) {
          return Array.prototype.some.call(m.addedNodes, function (n) {
            return !(n.getAttribute && n.hasAttribute("data-gm-char"));
          });
        });
        if (foreign) renderCharacters(true);
      });
      charObserver.observe(elCharTrack, { childList: true });
    }

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopSpriteLoop();
      else startSpriteLoop();
    });
    if (charIntersectionObserver) { charIntersectionObserver.disconnect(); charIntersectionObserver = null; }
    if (typeof window.IntersectionObserver === "function" && elCharWrap) {
      charIntersectionObserver = new window.IntersectionObserver(function (entries) {
        if (entries.some(function (en) { return en.isIntersecting; })) startSpriteLoop();
        else stopSpriteLoop();
      });
      charIntersectionObserver.observe(elCharWrap);
    }
  }

  function getSetupParams() {
    var profile = getProfile(selectedGame);
    var players = sanitizePlayerCount(elPlayerNumber ? elPlayerNumber.value : 1, false);
    var stages = profile.stages ? sanitizeStageCount(elStageNumber ? elStageNumber.value : getMinStages(), false) : getMinStages();
    var friends = Boolean(profile.multiplayer) && playMode === "friends";
    var diff = getDifficultyMeta(selectedDifficulty);
    return {
      gameType: selectedGame,
      subject: "indonesia",
      maxPlayers: friends ? Math.max(2, players) : 1,
      stageCount: stages,
      questionsPerStage: profile.questionsPerStage ? Number(selectedQuestionsPerStage) || 10 : 10,
      difficulty: diff.id,
      timePerQuestion: diff.seconds,
      scoreMultiplier: diff.multiplier,
      hostMode: (friends && profile.hostMode && elHostMode) ? elHostMode.value : "play"
    };
  }

  function exitFullscreenSafe() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
      if (screen.orientation && typeof screen.orientation.unlock === "function") screen.orientation.unlock();
    } catch (e) { /* abaikan */ }
  }

  function stopActiveGame() {
    stopSpriteLoop();
    ANTICHEAT.stop();
    if (activeInstance && typeof activeInstance.destroy === "function") {
      activeInstance.destroy();
    }
    activeInstance = null;
    if (typeof callbacks.onActiveGameChange === "function") {
      callbacks.onActiveGameChange(false);
    }
  }

  function syncMuteIcon(muted) {
    if (!elMuteBtn) return;
    elMuteBtn.innerHTML = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    elMuteBtn.classList.toggle("is-muted", Boolean(muted));
    elMuteBtn.setAttribute("aria-label", muted ? "Suara bisu, ketuk untuk aktifkan" : "Suara aktif, ketuk untuk bisukan");
    elMuteBtn.title = muted ? "Suara: Bisu" : "Suara: Aktif";
  }

  function syncPauseIcon(paused) {
    if (!elPauseBtn) return;
    elPauseBtn.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
    elPauseBtn.classList.toggle("is-paused", Boolean(paused));
    elPauseBtn.setAttribute("aria-label", paused ? "Lanjutkan permainan" : "Jeda permainan");
    elPauseBtn.title = paused ? "Lanjut" : "Jeda";
  }

  function resetExitConfirm() {
    if (exitConfirmTimer) {
      clearTimeout(exitConfirmTimer);
      exitConfirmTimer = 0;
    }
    exitConfirmPending = false;
    if (elExitBtn) {
      elExitBtn.classList.remove("is-confirming");
      elExitBtn.innerHTML = ICON_EXIT;
      var mabar = window.LenteraMabar;
      var inRoom = Boolean(mabar && mabar.isInRoom && mabar.isInRoom());
      elExitBtn.setAttribute("aria-label", inRoom ? "Keluar ruangan" : "Keluar permainan");
      elExitBtn.title = inRoom ? "Keluar Ruangan" : "Keluar";
    }
  }

  function updateHud(hud) {
    hud = hud || {};
    if (elHudProgress) elHudProgress.textContent = hud.progress || "";
    if (elHudScore) elHudScore.textContent = "Skor: " + (hud.score || 0);
    if (elHudCombo) {
      elHudCombo.classList.toggle("hidden", !(hud.combo > 1));
      elHudCombo.textContent = "Beruntun x" + hud.combo;
    }
    if (elHudTimer) {
      elHudTimer.classList.add("hidden");
    }

    var elMabarPlayers = document.getElementById("hud-mabar-players");
    if (elMabarPlayers) {
      if (hud.playerCount) {
        elMabarPlayers.classList.remove("hidden");
        elMabarPlayers.textContent = "Pemain: " + hud.playerCount;
      } else {
        elMabarPlayers.classList.add("hidden");
      }
    }
  }

  // Tombol Keluar/Bubarkan di HUD: untuk mabar keluar dari ROOM (bukan sekadar menutup layar).
  function syncRoomButtons() {
    var mabar = window.LenteraMabar;
    var inRoom = Boolean(mabar && mabar.isInRoom && mabar.isInRoom());
    var host = Boolean(inRoom && mabar.isHost && mabar.isHost());
    var disbandBtn = document.getElementById("btn-game-disband");
    if (elExitBtn) {
      elExitBtn.classList.toggle("hidden", host);
      if (!exitConfirmPending) {
        elExitBtn.innerHTML = ICON_EXIT;
        elExitBtn.setAttribute("aria-label", inRoom ? "Keluar ruangan" : "Keluar permainan");
        elExitBtn.title = inRoom ? "Keluar Ruangan" : "Keluar";
      }
    }
    if (disbandBtn) disbandBtn.classList.toggle("hidden", !host);
  }

  var SOLO_SNAPSHOT_KEY = "lenteraid_solo_session_v1";

  function saveSoloSnapshot(snap) {
    if (!snap || snap.isMabar || !snap.uid) return;
    try { localStorage.setItem(SOLO_SNAPSHOT_KEY, JSON.stringify(snap)); } catch (e) {}
  }

  function loadSoloSnapshot(uid) {
    if (!uid) return null;
    try {
      var raw = localStorage.getItem(SOLO_SNAPSHOT_KEY);
      if (!raw) return null;
      var snap = JSON.parse(raw);
      if (!snap || snap.uid !== uid || snap.isMabar) return null;
      if (!Array.isArray(snap.questions) || !snap.questions.length) return null;
      if (Number(snap.currentIndex) >= snap.questions.length) return null;
      if (Date.now() - (Number(snap.savedAt) || 0) > 6 * 3600 * 1000) {
        localStorage.removeItem(SOLO_SNAPSHOT_KEY);
        return null;
      }
      return snap;
    } catch (e) {
      return null;
    }
  }

  function clearSoloSnapshot() {
    try { localStorage.removeItem(SOLO_SNAPSHOT_KEY); } catch (e) {}
  }

  function exitRoomOrSetup() {
    resetExitConfirm();
    stopActiveGame();
    clearSoloSnapshot();
    var mabar = window.LenteraMabar;
    if (mabar && mabar.isInRoom && mabar.isInRoom() && mabar.leaveRoomToArena) {
      mabar.leaveRoomToArena().catch(function (err) {
        if (callbacks.onNotify) callbacks.onNotify((err && err.message) || "Gagal keluar dari ruangan.", "error");
      });
      return;
    }
    showSetupScreen();
  }

  function handleExitButtonClick() {
    if (!exitConfirmPending) {
      exitConfirmPending = true;
      if (elExitBtn) {
        elExitBtn.classList.add("is-confirming");
        elExitBtn.textContent = "Yakin Keluar?";
        elExitBtn.setAttribute("aria-label", "Ketuk lagi untuk keluar");
      }
      if (exitConfirmTimer) clearTimeout(exitConfirmTimer);
      exitConfirmTimer = setTimeout(resetExitConfirm, 3000);
      return;
    }
    exitRoomOrSetup();
  }

  function launchGame(opts) {
    stopActiveGame();
    CORE.Sound.unlock();
    lastLaunchOpts = opts;

    var gameId = opts.gameType || selectedGame || "lentera-quiz";
    var subjectId = "indonesia";
    var gameModule = window.LenteraGames && window.LenteraGames[gameId];
    if (!gameModule) {
      if (callbacks.onNotify) callbacks.onNotify("Modul permainan tidak ditemukan.", "error");
      return;
    }

    var diffMeta = getDifficultyMeta(opts.difficulty);
    var gMeta = CORE.getGameMeta(gameId);
    if (elStageTitle) elStageTitle.textContent = gMeta.name + " \u2022 " + CONTENT.getSubjectName(subjectId);

    elSetup.classList.add("hidden");
    elModStage.classList.add("hidden");
    elResult.classList.add("hidden");
    elStage.classList.remove("hidden");
    syncRoomButtons();
    if (!opts.isMabar) {
      ["hud-mabar-players", "live-leaderboard-panel", "result-leaderboard-wrap"].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.classList.add("hidden");
      });
    }

    if (elPauseBtn) elPauseBtn.classList.toggle("hidden", Boolean(opts.isMabar));
    syncPauseIcon(Boolean(opts.paused && opts.isMabar));
    syncMuteIcon(CORE.Sound.isMuted());
    resetExitConfirm();
    if (typeof callbacks.onActiveGameChange === "function") {
      callbacks.onActiveGameChange(true);
    }

    activeInstance = gameModule.create(elMount, {
      uid: currentUid || "solo",
      gameType: gameId,
      subject: subjectId,

      difficulty: diffMeta.id,
      timePerQuestion: Number(opts.timePerQuestion) || diffMeta.seconds,
      scoreMultiplier: Number(opts.scoreMultiplier) || diffMeta.multiplier,
      stageCount: Math.max(getMinStages(), Math.min(getMaxStages(), Number(opts.stageCount) || getMinStages())),
      questionsPerStage: Number(opts.questionsPerStage) || 10,
      seed: opts.seed || String(Date.now()),
      aiItems: opts.aiItems || [],
      useLocalFallback: Boolean(opts.useLocalFallback),
      resumeState: opts.resumeState || null,
      paused: Boolean(opts.paused),
      character: opts.character || getEquippedCharacter() || CFG.CHARACTERS[0],
      playerName: opts.playerName || (window.LenteraMabar ? window.LenteraMabar.getPlayerUsername() : "Pemain"),
      roomCode: opts.roomCode || "",
      isMabar: Boolean(opts.isMabar),
      getOpponents: function () { return window.LenteraMabar ? window.LenteraMabar.getActivePlayers() : []; },
      onHudUpdate: updateHud,
      onPauseChange: function (paused) { syncPauseIcon(Boolean(paused)); },
      onSnapshot: function (snap) {
        if (opts.isMabar) {
          if (window.LenteraMabar && window.LenteraMabar.saveLocalProgress) window.LenteraMabar.saveLocalProgress(snap);
        } else {
          saveSoloSnapshot(snap);
        }
      },
      onScore: function (patch, force) {
        if (!callbacks.onScoreProgress) return Promise.resolve();
        return callbacks.onScoreProgress(patch, Boolean(force)).catch(function (scoreError) {
          if (callbacks.onNotify) callbacks.onNotify("Gagal menyimpan progres skor: " + (scoreError.message || "kesalahan Firebase"), "error");
          return { saved: false, error: scoreError };
        });
      },
      onExit: exitRoomOrSetup,
      onFinish: function (summary) {
        showResult(summary, gameId, subjectId);
      }
    });

    // Aktifkan Pemantau Anti-Curang selama Mabar berlangsung
    if (opts.isMabar && activeInstance) {
      ANTICHEAT.start({
        protectedContainer: activeInstance.getProtectedContainer ? activeInstance.getProtectedContainer() : elMount,
        onReport: function (rep) {
          if (callbacks.onScoreProgress) {
            callbacks.onScoreProgress({
              cheatCount: rep.cheatCount,
              awaySeconds: rep.awaySeconds
            }, true).catch(function (scoreError) {
              if (callbacks.onNotify) callbacks.onNotify("Gagal menyimpan data anti-cheat: " + scoreError.message, "error");
            });
          }
          if (rep.event === "return" && callbacks.onNotify) {
            callbacks.onNotify("Keluar halaman selama " + rep.deltaSec + " detik tercatat di log Moderator.", "info");
          }
        }
      });
    }
  }

  function openModeratorStage(room) {
    stopActiveGame();
    elSetup.classList.add("hidden");
    elStage.classList.add("hidden");
    elResult.classList.add("hidden");
    elModStage.classList.remove("hidden");
    var titleEl = document.getElementById("mod-live-title");
    if (titleEl && room) {
      titleEl.textContent = "Moderator Ruang " + room.code + " \u2022 " + CORE.getGameMeta(room.gameType).name + " \u2022 " + room.stageCount + " Stage";
    }
  }

  async function showResult(summary, gameId, subjectId) {
    clearSoloSnapshot();
    stopActiveGame();
    exitFullscreenSafe();
    elStage.classList.add("hidden");
    elModStage.classList.add("hidden");
    elResult.classList.remove("hidden");

    var rec = null;
    if (callbacks.onScoreProgress) {
      var finalPlayerPatch = { score: summary.score, missionsDone: summary.correct, finished: true, finishedAt: Date.now() };
      var finalWriteError = null;
      for (var finalWriteAttempt = 0; finalWriteAttempt < 2; finalWriteAttempt++) {
        try {
          await callbacks.onScoreProgress(finalPlayerPatch, true);
          finalWriteError = null;
          break;
        } catch (scoreError) { finalWriteError = scoreError; }
      }
      if (finalWriteError) {
        if (elResultTitle) elResultTitle.textContent = "Skor belum tersimpan";
        if (elResultSummary) elResultSummary.textContent = "Permainan belum dapat ditandai selesai karena penyimpanan skor gagal. Periksa koneksi lalu coba kembali.";
        if (callbacks.onNotify) callbacks.onNotify("Skor akhir belum berhasil disimpan setelah dua percobaan: " + (finalWriteError.message || "kesalahan jaringan") + ". Proses penyelesaian belum dikonfirmasi.", "error");
        return;
      }
    }
    rec = CORE.saveBestScore(gameId, subjectId, summary.score);
    if (callbacks.onScoreSaved) {
      try { await callbacks.onScoreSaved(rec.overallBest); }
      catch (progressError) { if (callbacks.onNotify) callbacks.onNotify("Rekor akun belum tersinkron: " + progressError.message, "error"); }
    }
    if (callbacks.onCoinsEarned && summary.coinsEarned) callbacks.onCoinsEarned(summary.coinsEarned);

    var gMeta = CORE.getGameMeta(gameId);
    elResultTitle.textContent = summary.victory ? "Permainan selesai" : "Permainan berakhir";
    elResultScore.textContent = "Skor akhir: " + summary.score + (rec.isNewRecord ? " \u2022 Rekor baru" : "") +
      (summary.coinsEarned ? (" \u2022 +" + summary.coinsEarned + " Koin") : "");
    elResultSummary.textContent = gMeta.name + " \u2022 " + CONTENT.getSubjectName(subjectId) + " \u2022 Rekor terbaikmu: " + rec.bestForCombo;
    elResultCorrect.textContent = String(summary.correct || 0);
    elResultWrong.textContent = String(summary.wrong || 0);
    if (elResultExtraLabel) elResultExtraLabel.textContent = summary.extraLabel || "Progres";
    if (elResultExtraVal) elResultExtraVal.textContent = String(summary.extraValue || "-");

    refreshPersonalBestBadge();
    if (callbacks.onGameFinished) callbacks.onGameFinished();
  }

  function showRemoteResultPanel(room) {
    stopActiveGame();
    exitFullscreenSafe();
    if (elSetup) elSetup.classList.add("hidden");
    if (elStage) elStage.classList.add("hidden");
    if (elModStage) elModStage.classList.add("hidden");
    if (elResult) elResult.classList.remove("hidden");
    if (elResultTitle) elResultTitle.textContent = "Permainan selesai";
    if (elResultScore) elResultScore.textContent = "Hasil akhir ruang " + (room && room.code ? room.code : "Arena");
    if (elResultSummary) elResultSummary.textContent = "Peringkat akhir berdasarkan skor tertinggi, lalu waktu penyelesaian tercepat.";
    if (elResultCorrect) elResultCorrect.textContent = "-";
    if (elResultWrong) elResultWrong.textContent = "-";
    if (elResultExtraLabel) elResultExtraLabel.textContent = "Status";
    if (elResultExtraVal) elResultExtraVal.textContent = "Selesai";
  }

  async function handleStartClick() {
    var params = getSetupParams();
    elStatusMsg.classList.add("hidden");
    var generationKey = [params.gameType, params.stageCount, params.questionsPerStage, params.difficulty].join(":");
    if (!pendingStartParams || pendingStartParams.key !== generationKey) {
      pendingStartParams = { key: generationKey, seed: "solo-" + Date.now() };
    }
    var generationSeed = pendingStartParams.seed;
    if (params.maxPlayers >= 2) {
      if (window.LenteraMabar) {
        elStartBtn.disabled = true;
        try { await window.LenteraMabar.createMabarRoom(params); }
        finally { elStartBtn.disabled = false; updateModeHints(params.maxPlayers); }
      }
      return;
    }
    elStartBtn.disabled = true;
    elStartBtn.textContent = "Menyiapkan soal...";
    var totalQuestions = params.stageCount * params.questionsPerStage;
    var soloCharacter = getEquippedCharacter() || CFG.CHARACTERS[0];
    var soloName = window.LenteraMabar ? window.LenteraMabar.getPlayerUsername() : "Pemain";
    function buildLaunch(items, useFallback) {
      return {
        gameType: params.gameType,
        subject: "indonesia",
        difficulty: params.difficulty,
        timePerQuestion: params.timePerQuestion,
        scoreMultiplier: params.scoreMultiplier,
        stageCount: params.stageCount,
        questionsPerStage: params.questionsPerStage,
        seed: generationSeed,
        aiItems: items,
        useLocalFallback: Boolean(useFallback),
        isMabar: false,
        character: soloCharacter,
        playerName: soloName
      };
    }
    try {
      var genRes = await callbacks.onGenerateQuestions({ subject: "indonesia", difficulty: params.difficulty, count: totalQuestions, seed: generationSeed });
      var aiItems = genRes && Array.isArray(genRes.items) ? genRes.items.slice() : [];
      if (aiItems.length !== totalQuestions) throw new Error("Soal AI belum lengkap (" + aiItems.length + "/" + totalQuestions + ").");
      launchGame(buildLaunch(aiItems, false));
      pendingStartParams = null;
      if (callbacks.onQuestionRecovery) callbacks.onQuestionRecovery(null);
      return true;
    } catch (err) {
      elStatusMsg.textContent = "AI belum berhasil menyiapkan seluruh soal. " + (err.message || "Silakan coba lagi atau gunakan soal cadangan.");
      elStatusMsg.classList.remove("hidden");
      if (callbacks.onQuestionRecovery) callbacks.onQuestionRecovery({
        retry: async function () { var result = await handleStartClick(); if (result === false) throw new Error("AI belum berhasil menyiapkan soal. Anda dapat mencoba lagi."); return result; },
        fallback: function () {
          var localPool = CONTENT.getBankItems("indonesia");
          if (localPool.length < totalQuestions) throw new Error("Bank soal lokal hanya memiliki " + localPool.length + " soal valid, sedangkan dibutuhkan " + totalQuestions + ". Soal cadangan tidak dapat digunakan tanpa pengulangan.");
          var fallbackItems = CONTENT.shuffle(localPool, CONTENT.createRng("fallback-" + Date.now())).slice(0, totalQuestions);
          if (fallbackItems.length !== totalQuestions || fallbackItems.some(function (item) { return !CONTENT.validateItem(item); })) throw new Error("Struktur soal cadangan tidak valid.");
          launchGame(buildLaunch(fallbackItems, true));
          pendingStartParams = null;
          return true;
        }
      });
      return false;
    } finally {
      elStartBtn.disabled = false;
      updateModeHints(params.maxPlayers);
    }
  }

  function showSetupScreen() {
    clearSoloSnapshot();
    stopActiveGame();
    exitFullscreenSafe();
    resetExitConfirm();
    elStage.classList.add("hidden");
    elModStage.classList.add("hidden");
    elResult.classList.add("hidden");
    elSetup.classList.remove("hidden");
    syncRoomButtons();
    if (window.LenteraMabar) window.LenteraMabar.resetLaunchFlag();
    refreshPersonalBestBadge();
    renderCharacters(true);
  }

  function setUserUid(uid) {
    currentUid = uid || "";
    if (elCharTrack) renderCharacters(true);
  }

  function init(opts) {
    callbacks = Object.assign(callbacks, opts || {});

    elSetup = document.getElementById("game-setup-view");
    elStage = document.getElementById("game-stage");
    elModStage = document.getElementById("moderator-live-stage");
    elResult = document.getElementById("quiz-result");

    // Carousel game & karakter: bersihkan pendengar lama lalu ambil ulang elemen anaknya.
    elGameWrap = resetCarouselWrap("game-carousel-wrap");
    elCharWrap = resetCarouselWrap("character-carousel-wrap");
    elGameCards = document.getElementById("game-cards-grid");
    elGameDots = document.getElementById("game-carousel-dots");
    elGamePrev = document.getElementById("btn-game-prev");
    elGameNext = document.getElementById("btn-game-next");
    elCharStage = document.getElementById("character-carousel-stage");
    elCharTrack = document.getElementById("character-selector-grid");
    elCharPrev = document.getElementById("btn-char-prev");
    elCharNext = document.getElementById("btn-char-next");
    elCharDots = document.getElementById("char-carousel-dots");
    elCoinsBadge = document.getElementById("user-coins-badge");

    elPlayerGroup = document.getElementById("player-count-group");
    elPlayerNumber = document.getElementById("player-count-number");
    elPlayerDec = document.getElementById("btn-player-dec");
    elPlayerInc = document.getElementById("btn-player-inc");
    elPlayerPresets = document.getElementById("player-preset-pills");
    elPlayerModeNote = document.getElementById("player-mode-note");
    elPlayModeGroup = document.getElementById("play-mode-group");
    elModeButtons = document.querySelectorAll("[data-play-mode]");
    elStageNumber = document.getElementById("stage-count-number");
    elStageDec = document.getElementById("btn-stage-dec");
    elStageInc = document.getElementById("btn-stage-inc");
    elStagePresets = document.getElementById("stage-preset-pills");
    elDynamicSettings = document.getElementById("dynamic-game-settings");
    elDifficultyGroup = document.getElementById("difficulty-cards-group");
    elQPerStageGroup = document.getElementById("q-per-stage-group");
    elQPerStageCards = document.getElementById("q-per-stage-cards") || elQPerStageGroup;
    elHostModeGroup = document.getElementById("host-mode-group");
    elHostMode = document.getElementById("host-mode-select");
    elBestBadge = document.getElementById("game-personal-best");
    elStartBtn = document.getElementById("btn-start-quiz");
    elStatusMsg = document.getElementById("quiz-status-msg");

    elMount = document.getElementById("game-mount");
    elStageTitle = document.getElementById("game-world-title");
    elHudProgress = document.getElementById("hud-progress");
    elHudTimer = document.getElementById("hud-timer");
    elHudCombo = document.getElementById("hud-combo");
    elHudScore = document.getElementById("hud-score");
    elMuteBtn = document.getElementById("btn-quiz-mute");
    elPauseBtn = document.getElementById("btn-game-pause");
    elExitBtn = document.getElementById("btn-game-exit");

    elResultTitle = document.getElementById("result-rank");
    elResultScore = document.getElementById("result-score-big");
    elResultSummary = document.getElementById("result-summary");
    elResultCorrect = document.getElementById("result-correct");
    elResultWrong = document.getElementById("result-wrong");
    elResultExtraLabel = document.getElementById("result-extra-label");
    elResultExtraVal = document.getElementById("result-best-streak");

    var maxP = getMaxPlayersLimit();
    if (elPlayerNumber) { elPlayerNumber.min = "1"; elPlayerNumber.max = String(maxP); elPlayerNumber.value = "1"; }

    var minS = getMinStages();
    var maxS = getMaxStages();
    if (elStageNumber) { elStageNumber.min = String(minS); elStageNumber.max = String(maxS); elStageNumber.value = String(minS); }

    // Mode awal mengikuti tombol saklar yang aktif di halaman.
    var activeModeBtn = document.querySelector("[data-play-mode].active");
    playMode = activeModeBtn && activeModeBtn.getAttribute("data-play-mode") === "mabar" ? "friends" : "solo";
    Array.prototype.forEach.call(elModeButtons, function (b) {
      b.addEventListener("click", function () {
        playMode = b.getAttribute("data-play-mode") === "mabar" ? "friends" : "solo";
        syncModeButtons();
        pendingStartParams = null;
        var curP = Number(elPlayerNumber && elPlayerNumber.value) || 4;
        updateModeHints(playMode === "friends" ? Math.max(2, curP) : 1);
        emitSetupChange();
      });
    });

    if (elPlayerNumber) elPlayerNumber.addEventListener("change", function () { sanitizePlayerCount(elPlayerNumber.value, true); });
    if (elPlayerDec) elPlayerDec.addEventListener("click", function () {
      var cur = Number(elPlayerNumber && elPlayerNumber.value) || 2;
      sanitizePlayerCount(Math.max(2, cur - 1), false);
    });
    if (elPlayerInc) elPlayerInc.addEventListener("click", function () {
      var cur = Number(elPlayerNumber && elPlayerNumber.value) || 2;
      sanitizePlayerCount(Math.min(maxP, cur + 1), false);
    });
    if (elPlayerPresets) {
      Array.prototype.forEach.call(elPlayerPresets.querySelectorAll("[data-player-preset]"), function (b) {
        b.addEventListener("click", function () {
          sanitizePlayerCount(b.getAttribute("data-player-preset"), false);
        });
      });
    }

    if (elStageNumber) elStageNumber.addEventListener("change", function () { sanitizeStageCount(elStageNumber.value, true); });
    if (elStageDec) elStageDec.addEventListener("click", function () {
      var cur = Number(elStageNumber && elStageNumber.value) || minS;
      sanitizeStageCount(Math.max(minS, cur - 1), false);
    });
    if (elStageInc) elStageInc.addEventListener("click", function () {
      var cur = Number(elStageNumber && elStageNumber.value) || minS;
      sanitizeStageCount(Math.min(maxS, cur + 1), false);
    });
    if (elStagePresets) {
      Array.prototype.forEach.call(elStagePresets.querySelectorAll("[data-stage-preset]"), function (b) {
        b.addEventListener("click", function () {
          sanitizeStageCount(b.getAttribute("data-stage-preset"), false);
        });
      });
    }

    if (elStartBtn) elStartBtn.addEventListener("click", handleStartClick);

    if (elMuteBtn) {
      syncMuteIcon(CORE.Sound.isMuted());
      elMuteBtn.addEventListener("click", function () {
        CORE.Sound.unlock();
        var muted = CORE.Sound.toggleMute();
        syncMuteIcon(muted);
        if (!muted) CORE.Sound.select();
      });
    }
    if (elPauseBtn) {
      syncPauseIcon(false);
      elPauseBtn.addEventListener("click", function () {
        if (!activeInstance) return;
        var paused = activeInstance.togglePause();
        syncPauseIcon(paused);
      });
    }
    if (elExitBtn) elExitBtn.addEventListener("click", handleExitButtonClick);
    var disbandBtn = document.getElementById("btn-game-disband");
    if (disbandBtn) {
      disbandBtn.addEventListener("click", function () {
        if (window.LenteraMabar && window.LenteraMabar.disbandMabarRoom) window.LenteraMabar.disbandMabarRoom();
      });
    }

    var modExitBtn = document.getElementById("btn-mod-exit");
    if (modExitBtn) {
      modExitBtn.addEventListener("click", function () {
        // Panel moderator: tombol ini membubarkan room (dengan konfirmasi); UI kembali via callback onLeftRoom.
        if (window.LenteraMabar && window.LenteraMabar.disbandMabarRoom) window.LenteraMabar.disbandMabarRoom();
        else showSetupScreen();
      });
    }

    var btnRetry = document.getElementById("btn-retry-quiz");
    if (btnRetry) {
      btnRetry.addEventListener("click", function () {
        if (lastLaunchOpts && !(window.LenteraMabar && window.LenteraMabar.isInRoom())) {
          launchGame(Object.assign({}, lastLaunchOpts, { seed: String(Date.now()) }));
        } else {
          exitRoomOrSetup();
        }
      });
    }

    var btnChange = document.getElementById("btn-change-game");
    if (btnChange) btnChange.addEventListener("click", exitRoomOrSetup);

    var btnBackChat = document.getElementById("btn-back-to-chat");
    if (btnBackChat) {
      btnBackChat.addEventListener("click", async function () {
        var mabar = window.LenteraMabar;
        if (mabar && mabar.isInRoom && mabar.isInRoom() && mabar.leaveRoomToArena) {
          var left = false;
          try { left = await mabar.leaveRoomToArena(); } catch (err) { left = false; }
          if (!left) return;
        }
        stopActiveGame();
        if (callbacks.onBackToChat) callbacks.onBackToChat();
      });
    }

    // Penutup modal info skill (aman dipasang ganda: hanya menyembunyikan).
    var skillModal = document.getElementById("hero-skill-modal");
    var btnCloseSkill = document.getElementById("btn-close-hero-skill");
    var btnOkSkill = document.getElementById("btn-ok-hero-skill");
    if (btnCloseSkill) btnCloseSkill.addEventListener("click", hideSkillModal);
    if (btnOkSkill) btnOkSkill.addEventListener("click", hideSkillModal);
    if (skillModal) skillModal.addEventListener("click", function (e) { if (e.target === skillModal) hideSkillModal(); });

    injectCharStyle();
    renderDifficultyCards();
    bindGameCarousel();
    bindCharCarousel();
    renderGameCards();
    renderQuestionPills();
    applyGameProfile();
    sanitizePlayerCount(1, false);
    sanitizeStageCount(minS, false);
    renderCharacters(false);
    refreshPersonalBestBadge();
  }

  function tryResumeSoloSession() {
    if (activeInstance || !currentUid) return false;
    var snap = loadSoloSnapshot(currentUid);
    if (!snap) return false;
    var diffMeta = getDifficultyMeta(snap.difficulty);
    launchGame({
      gameType: snap.gameType || "lentera-quiz",
      subject: snap.subject || "indonesia",
      difficulty: snap.difficulty || diffMeta.id,
      timePerQuestion: Number(snap.timePerQuestion) || diffMeta.seconds,
      scoreMultiplier: Number(snap.scoreMultiplier) || diffMeta.multiplier,
      stageCount: Number(snap.stageCount) || getMinStages(),
      questionsPerStage: Number(snap.questionsPerStage) || 10,
      seed: snap.seed || String(Date.now()),
      aiItems: snap.questions,
      resumeState: snap,
      isMabar: false,
      character: snap.character || getEquippedCharacter() || CFG.CHARACTERS[0],
      playerName: snap.playerName || (window.LenteraMabar ? window.LenteraMabar.getPlayerUsername() : "Pemain")
    });
    return true;
  }

  return {
    init: init,
    setUserUid: setUserUid,
    stopTimer: stopActiveGame,
    launchWithData: launchGame,
    openModeratorStage: openModeratorStage,
    showRemoteResultPanel: showRemoteResultPanel,
    getSetupParams: getSetupParams,
    showSetupScreen: showSetupScreen,
    tryResumeSoloSession: tryResumeSoloSession,
    setExternalPaused: function (paused) {
      if (activeInstance && typeof activeInstance.setExternalPause === "function") {
        activeInstance.setExternalPause(Boolean(paused));
      }
    },
    isGameActive: function () { return Boolean(activeInstance); }
  };
})();
