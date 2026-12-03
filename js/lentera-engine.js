/**
 * Mesin Komunikasi Peladen Lentera ID (Mode Cepat + Streaming + Deteksi Model Otomatis)
 * - Produksi: seluruh permintaan diteruskan lewat Cloudflare Worker (ENGINE_PROXY_URL).
 * - Mata pelajaran dikunci ke Bahasa Indonesia (EYD V & KBBI).
 */
window.LenteraEngine = (function () {
  var CFG = window.LENTERA_CONFIG;
  var STR = window.LENTERA_STRINGS;

  var responseCache = {};
  var cacheOrder = [];
  var MAX_CACHE_ITEMS = 40;

  var consecutiveFailures = 0;
  var circuitOpenUntil = 0;

  var activeRequests = 0;
  var MAX_CONCURRENT = 4;
  var queue = [];
  var lastQuota = null;

  var TARGET_CACHE_KEY = "lenteraid_fast_target_v6";
  var preferredLocalTarget = loadPreferredTarget();
  var discoveredModels = null;

  var DEFAULT_MODELS = [
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash"
  ];

  var BATCH_SUBTOPICS = [
    "kata baku, kata tidak baku, dan ragam resmi KBBI",
    "tanda baca EYD V (koma, titik dua, tanda hubung, tanda petik)",
    "penulisan huruf kapital, huruf miring, dan angka/bilangan EYD V",
    "imbuhan (meN-, peN-, -kan, -i) dan kata depan (di, ke, dari)",
    "kata serapan bahasa asing/daerah dan penyesuaian ejaan EYD V",
    "kalimat efektif, kehematan kata, dan keparalelan struktur",
    "makna istilah, sinonim, antonim, dan polisemi dalam konteks",
    "majas, ungkapan, peribahasa, dan gagasan pokok paragraf"
  ];

  function loadPreferredTarget() {
    try {
      var raw = sessionStorage.getItem(TARGET_CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.kind && parsed.model) return parsed;
    } catch (e) {}
    return null;
  }

  function savePreferredTarget(target) {
    preferredLocalTarget = target;
    try {
      if (target) sessionStorage.setItem(TARGET_CACHE_KEY, JSON.stringify(target));
      else sessionStorage.removeItem(TARGET_CACHE_KEY);
    } catch (e) {}
  }

  function isLocalDevHost() {
    var h = String(window.location.hostname || "").toLowerCase();
    if (!h) return true;
    if (h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "0.0.0.0") return true;
    if (/\.local$/i.test(h)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(h)) return true;
    return false;
  }

  function getLocalGeminiKey() {
    if (!isLocalDevHost()) return "";
    var env = window.LENTERA_ENV || {};
    return String(env.LOCAL_GEMINI_API_KEY || env.GEMINI_API_KEY || (CFG && CFG.LOCAL_GEMINI_API_KEY) || "").trim();
  }

  function getProxyUrl() {
    var env = window.LENTERA_ENV || {};
    var U = window.LenteraUtils;
    var isLocal = isLocalDevHost();
    var raw = String(env.ENGINE_PROXY_URL || (CFG && CFG.ENGINE_PROXY_URL) || "").trim();
    var normalized = (U && typeof U.normalizeProxyUrl === "function")
      ? U.normalizeProxyUrl(raw, isLocal)
      : raw.replace(/\/+$/, "");
    if (!normalized && !isLocal) {
      normalized = (CFG && CFG.DEFAULT_PRODUCTION_PROXY_URL) || "https://lentera-id-worker.lenteraid.workers.dev";
    }
    return normalized;
  }

  function isSystemErrorMessage(msgObj) {
    if (!msgObj || typeof msgObj !== "object") return true;
    if (msgObj.isError === true || msgObj.failed === true || msgObj.role === "error" || msgObj.role === "system") return true;
    var role = msgObj.role === "user" ? "user" : "bot";
    var text = String(msgObj.text || "").trim();
    if (!text) return true;
    if (role !== "user" && window.LenteraUtils && typeof window.LenteraUtils.isSystemErrorText === "function") {
      return window.LenteraUtils.isSystemErrorText(text);
    }
    return false;
  }

  function sanitizeHistoryForGemini(historyMessages) {
    var MAX_CONTEXT_MESSAGES = 10;
    var MAX_TOTAL_CHARS = 24000;
    var cleaned = (Array.isArray(historyMessages) ? historyMessages : [])
      .filter(function (m) { return !isSystemErrorMessage(m); })
      .slice(-MAX_CONTEXT_MESSAGES)
      .map(function (m) {
        return {
          role: m.role === "user" ? "user" : "model",
          parts: [{ text: String(m.text || "").trim().slice(0, 6000) }]
        };
      });

    var normalized = normalizeContents(cleaned);
    while (normalized.length > 1) {
      var totalLen = normalized.reduce(function (sum, item) {
        return sum + ((item.parts && item.parts[0] && item.parts[0].text) ? item.parts[0].text.length : 0);
      }, 0);
      if (totalLen <= MAX_TOTAL_CHARS) break;
      normalized.shift();
      while (normalized.length > 0 && normalized[0].role === "model") {
        normalized.shift();
      }
    }
    return normalized;
  }

  function enqueue(taskFn) {
    return new Promise(function (resolve, reject) {
      queue.push({ fn: taskFn, resolve: resolve, reject: reject });
      drainQueue();
    });
  }

  function drainQueue() {
    if (activeRequests >= MAX_CONCURRENT || queue.length === 0) return;
    var item = queue.shift();
    activeRequests += 1;
    Promise.resolve()
      .then(item.fn)
      .then(item.resolve, item.reject)
      .finally(function () {
        activeRequests -= 1;
        drainQueue();
      });
  }

  function getCached(key) {
    var entry = responseCache[key];
    if (!entry) return null;
    if (Date.now() - entry.ts > (CFG.CACHE_TTL_MS || 300000)) {
      delete responseCache[key];
      return null;
    }
    return entry.value;
  }

  function setCached(key, value) {
    if (responseCache[key]) {
      responseCache[key] = { value: value, ts: Date.now() };
      return;
    }
    responseCache[key] = { value: value, ts: Date.now() };
    cacheOrder.push(key);
    if (cacheOrder.length > MAX_CACHE_ITEMS) {
      var oldest = cacheOrder.shift();
      delete responseCache[oldest];
    }
  }

  function normalizeContents(rawContents) {
    var merged = [];
    (rawContents || []).forEach(function (item) {
      var role = item.role === "model" ? "model" : "user";
      var text = (item.parts || []).map(function (p) { return String(p.text || ""); }).join("\n").trim();
      if (!text) return;
      if (merged.length === 0 && role === "model") return;
      if (merged.length > 0 && merged[merged.length - 1].role === role) {
        merged[merged.length - 1].parts[0].text += "\n\n" + text;
      } else {
        merged.push({ role: role, parts: [{ text: text }] });
      }
    });
    return merged;
  }

  function buildFastPayload(payload, kind, model) {
    var genCfg = Object.assign({}, (payload && payload.generationConfig) || {});
    if (/gemini-2\.5/i.test(model)) {
      genCfg.thinkingConfig = { thinkingBudget: 0 };
    }
    var out = {
      contents: normalizeContents(payload && payload.contents),
      generationConfig: genCfg
    };
    if (payload && payload.systemInstruction) {
      out.systemInstruction = kind === "studio"
        ? payload.systemInstruction
        : Object.assign({ role: "system" }, payload.systemInstruction);
    }
    return out;
  }

  function buildPlainPayload(payload) {
    var sysText = (payload && payload.systemInstruction && payload.systemInstruction.parts)
      ? payload.systemInstruction.parts.map(function (p) { return p.text || ""; }).join("\n")
      : "";
    var contents = normalizeContents(payload && payload.contents).map(function (c, idx) {
      var text = c.parts[0].text;
      if (idx === 0 && sysText) {
        text = "[Panduan]\n" + sysText + "\n\n[Pesan]\n" + text;
      }
      return { role: c.role, parts: [{ text: text }] };
    });
    var genCfg = Object.assign({}, (payload && payload.generationConfig) || {});
    delete genCfg.responseMimeType;
    delete genCfg.thinkingConfig;
    return { contents: contents, generationConfig: genCfg };
  }

  function buildEndpointUrl(kind, model, apiKey, streamMode) {
    var encModel = encodeURIComponent(model);
    var encKey = encodeURIComponent(apiKey);
    var action = streamMode ? ":streamGenerateContent?alt=sse&key=" : ":generateContent?key=";
    if (kind === "vertex_v1") {
      return "https://aiplatform.googleapis.com/v1/publishers/google/models/" + encModel + action + encKey;
    }
    if (kind === "vertex_v1beta1") {
      return "https://aiplatform.googleapis.com/v1beta1/publishers/google/models/" + encModel + action + encKey;
    }
    return "https://generativelanguage.googleapis.com/v1beta/models/" + encModel + action + encKey;
  }

  function getEndpointKindsForKey(apiKey) {
    if (apiKey.indexOf("AQ.") === 0) {
      return ["vertex_v1", "studio", "vertex_v1beta1"];
    }
    return ["studio", "vertex_v1"];
  }

  function extractTextFromResponse(data, preserveWhitespace) {
    var cands = data && data.candidates;
    if (!Array.isArray(cands) || !cands.length) return "";
    var parts = cands[0] && cands[0].content && cands[0].content.parts;
    if (!Array.isArray(parts) || !parts.length) return "";
    var texts = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && typeof parts[i].text === "string" && !parts[i].thought) {
        texts.push(parts[i].text);
      }
    }
    var joined = texts.join("");
    if (preserveWhitespace) {
      return joined || String((parts[0] && parts[0].text) || "");
    }
    return joined.trim() || String((parts[0] && parts[0].text) || "").trim();
  }

  async function consumeSseResponse(res, onChunk, defaultModel) {
    var reader = res.body.getReader();
    var decoder = new TextDecoder("utf-8");
    var buf = "";
    var fullText = "";
    var streamQuota = null;
    var streamModel = defaultModel || "";

    function processLines(lines) {
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i].trim();
        if (!ln.startsWith("data:")) continue;
        var jsonStr = ln.slice(5).trim();
        if (!jsonStr || jsonStr === "[DONE]") continue;
        try {
          var parsed = JSON.parse(jsonStr);
          if (parsed && parsed.quota) {
            streamQuota = parsed.quota;
            lastQuota = parsed.quota;
          }
          if (parsed && parsed.model) {
            streamModel = parsed.model;
          }
          var piece = (parsed && typeof parsed.text === "string")
            ? parsed.text
            : extractTextFromResponse(parsed, true);
          if (piece) {
            fullText += piece;
            if (typeof onChunk === "function") onChunk(cleanOutputText(fullText));
          }
        } catch (parseErr) {}
      }
    }

    try {
      while (true) {
        var step = await reader.read();
        if (step.done) {
          buf += decoder.decode();
          if (buf) processLines(buf.split(/\r?\n/));
          break;
        }
        buf += decoder.decode(step.value, { stream: true });
        var lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        processLines(lines);
      }
    } catch (readErr) {
      if (!fullText.trim()) {
        return { ok: false, status: 502, error: readErr.message || "Stream terputus" };
      }
    }

    if (fullText.trim()) {
      return { ok: true, text: fullText, quota: streamQuota, model: streamModel };
    }
    return { ok: false, status: 502, error: "Respons stream kosong" };
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    if (typeof AbortController === "undefined") return fetch(url, options);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000);
    try {
      return await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
    } finally {
      clearTimeout(timer);
    }
  }

  async function tryStreamTarget(kind, model, requestBody, apiKey, onChunk) {
    var url = buildEndpointUrl(kind, model, apiKey, true);
    var bodyObj = buildFastPayload(requestBody, kind, model);
    var res;
    try {
      res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyObj)
      }, 15000);
    } catch (netErr) {
      return { ok: false, status: 0, error: netErr.name === "AbortError" ? "Waktu tunggu habis" : (netErr.message || "Koneksi gagal") };
    }

    if (!res.ok || !res.body || typeof res.body.getReader !== "function") {
      var errData = await res.json().catch(function () { return {}; });
      return {
        ok: false,
        status: res.status || 500,
        error: (errData && errData.error && errData.error.message) || ("HTTP " + res.status)
      };
    }

    var streamed = await consumeSseResponse(res, onChunk, model);
    if (streamed.ok) {
      return { ok: true, text: streamed.text, model: model, kind: kind };
    }
    return { ok: false, status: streamed.status || 502, error: streamed.error || "Respons stream kosong" };
  }

  async function trySingleTarget(kind, model, requestBody, apiKey) {
    var url = buildEndpointUrl(kind, model, apiKey, false);
    var bodyToSend = buildFastPayload(requestBody, kind, model);

    var res;
    try {
      res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyToSend)
      }, 14000);
    } catch (netErr) {
      return { ok: false, status: 0, error: netErr.name === "AbortError" ? "Waktu tunggu habis" : (netErr.message || "Koneksi atau CORS ditolak") };
    }

    if (res.status === 400) {
      try {
        res = await fetchWithTimeout(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPlainPayload(requestBody))
        }, 14000);
      } catch (netErr2) {
        return { ok: false, status: 0, error: netErr2.message || "Koneksi gagal" };
      }
    }

    var data = await res.json().catch(function () { return {}; });
    if (res.ok) {
      var text = extractTextFromResponse(data);
      if (text) return { ok: true, text: text, model: model, kind: kind };
      return { ok: false, status: 502, error: "Respons model kosong" };
    }

    var msg = (data && data.error && data.error.message) || ("HTTP " + res.status);
    return { ok: false, status: res.status, error: msg };
  }

  async function discoverAvailableStudioModels(apiKey, skipModels) {
    if (Array.isArray(discoveredModels)) return discoveredModels;
    discoveredModels = [];
    var skipSet = Array.isArray(skipModels) ? skipModels : [];
    try {
      var url = "https://generativelanguage.googleapis.com/v1beta/models?key=" + encodeURIComponent(apiKey);
      var res = await fetchWithTimeout(url, {}, 7000);
      if (!res.ok) return discoveredModels;
      var data = await res.json().catch(function () { return {}; });
      var list = Array.isArray(data.models) ? data.models : [];
      var scored = [];
      list.forEach(function (m) {
        var name = String(m.name || "").replace(/^models\//, "");
        if (skipSet.indexOf(name) !== -1) return;
        var methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        if (methods.indexOf("generateContent") === -1) return;
        if (!/^gemini-/i.test(name)) return;
        if (/embedding|imagen|image|nano-banana|omni|veo|tts|audio|live|aqa|robotics|computer-use|customtools|2\.0/i.test(name)) return;
        var priority = 10;
        if (/flash-lite/i.test(name)) priority -= 6;
        else if (/flash/i.test(name)) priority -= 4;
        if (/3\.5/i.test(name)) priority -= 3;
        else if (/3\./i.test(name) || /3-/i.test(name)) priority -= 2;
        else if (/2\.5/i.test(name)) priority -= 1;
        if (/preview/i.test(name)) priority += 1;
        scored.push({ name: name, priority: priority });
      });
      scored.sort(function (a, b) { return a.priority - b.priority; });
      discoveredModels = scored.slice(0, 5).map(function (s) { return s.name; });
    } catch (e) {
      discoveredModels = [];
    }
    return discoveredModels;
  }

  async function callLocalGeminiDirect(requestBody, apiKey, onChunk) {
    var configured = (Array.isArray(CFG.ENGINE_MODELS) && CFG.ENGINE_MODELS.length)
      ? CFG.ENGINE_MODELS.slice()
      : DEFAULT_MODELS.slice();
    var models = configured.filter(function (m) { return !/gemini-2\.0/i.test(m); });
    if (!models.length) models = DEFAULT_MODELS.slice();

    var kinds = getEndpointKindsForKey(apiKey);
    var disabledKinds = Object.create(null);
    var errors = [];
    var wantStream = typeof onChunk === "function";

    if (preferredLocalTarget) {
      var fastRes = wantStream
        ? await tryStreamTarget(preferredLocalTarget.kind, preferredLocalTarget.model, requestBody, apiKey, onChunk)
        : await trySingleTarget(preferredLocalTarget.kind, preferredLocalTarget.model, requestBody, apiKey);
      if (!fastRes.ok && wantStream) {
        fastRes = await trySingleTarget(preferredLocalTarget.kind, preferredLocalTarget.model, requestBody, apiKey);
      }
      if (fastRes.ok) {
        consecutiveFailures = 0;
        return { text: fastRes.text, quota: null, model: fastRes.model };
      }
      savePreferredTarget(null);
    }

    for (var i = 0; i < models.length; i++) {
      var model = models[i];
      for (var k = 0; k < kinds.length; k++) {
        var kind = kinds[k];
        if (disabledKinds[kind]) continue;
        var attempt = wantStream
          ? await tryStreamTarget(kind, model, requestBody, apiKey, onChunk)
          : await trySingleTarget(kind, model, requestBody, apiKey);
        if (!attempt.ok && wantStream && attempt.status !== 0 && attempt.status !== 401 && attempt.status !== 403 && attempt.status !== 404) {
          attempt = await trySingleTarget(kind, model, requestBody, apiKey);
        }
        if (attempt.ok) {
          savePreferredTarget({ kind: kind, model: model });
          consecutiveFailures = 0;
          return { text: attempt.text, quota: null, model: model };
        }
        errors.push({ kind: kind, model: model, status: attempt.status, error: attempt.error });
        if (attempt.status === 403 && /has not been used in project|is disabled/i.test(attempt.error || "")) {
          disabledKinds[kind] = true;
        }
        if (attempt.status === 401 || /API key not valid/i.test(attempt.error)) {
          break;
        }
      }
    }

    var liveModels = await discoverAvailableStudioModels(apiKey, models);
    for (var d = 0; d < liveModels.length; d++) {
      var dm = liveModels[d];
      if (models.indexOf(dm) !== -1) continue;
      var dAttempt = wantStream
        ? await tryStreamTarget("studio", dm, requestBody, apiKey, onChunk)
        : await trySingleTarget("studio", dm, requestBody, apiKey);
      if (!dAttempt.ok && wantStream && dAttempt.status !== 0 && dAttempt.status !== 401 && dAttempt.status !== 403 && dAttempt.status !== 404) {
        dAttempt = await trySingleTarget("studio", dm, requestBody, apiKey);
      }
      if (dAttempt.ok) {
        savePreferredTarget({ kind: "studio", model: dm });
        consecutiveFailures = 0;
        return { text: dAttempt.text, quota: null, model: dm };
      }
      errors.push({ kind: "studio", model: dm, status: dAttempt.status, error: dAttempt.error });
    }

    var meaningful = errors.find(function (e) { return e.status === 401 || e.status === 403 || e.status === 429; })
      || errors.find(function (e) { return e.status >= 400; })
      || errors[0];

    var detail = meaningful ? (meaningful.model + " [" + meaningful.kind + "]: " + meaningful.error) : "Tidak ada respons dari server Gemini.";
    var hint = apiKey.indexOf("AQ.") === 0
      ? " Catatan: kunci berawalan AQ. (Vertex AI Express) kadang dibatasi CORS dari browser localhost; pakai API key Google AI Studio (AIza...) di js/env.js atau lewat Cloudflare Worker."
      : " Periksa kembali LOCAL_GEMINI_API_KEY di js/env.js.";

    throw new Error("Uji lokal Gemini gagal (" + detail + ")." + hint);
  }

  async function getFreshIdToken(forceRefresh, fallbackToken) {
    var fb = window.FirebaseBridge;
    if (fb && typeof fb.getIdToken === "function") {
      try {
        var tok = await fb.getIdToken(Boolean(forceRefresh));
        if (tok) return tok;
      } catch (e) {}
    }
    return forceRefresh ? "" : String(fallbackToken || "");
  }

  async function postToProxy(proxyUrl, idToken, model, payload, streamMode) {
    return await fetchWithTimeout(proxyUrl, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + idToken
      },
      body: JSON.stringify({
        model: model,
        stream: Boolean(streamMode),
        payload: payload
      })
    }, 26000);
  }

  function buildProxyError(status, data) {
    var msg = (data && data.error) || ("Kendala peladen HTTP " + status + ".");
    var err = new Error(msg);
    err.status = status;
    err.code = (data && data.code) || "";
    err.detail = (data && data.detail) || "";
    err.upstreamStatus = (data && data.upstreamStatus) || 0;
    err.quota = (data && data.quota) || null;
    return err;
  }

  async function executeProxyRequest(proxyUrl, activeToken, preferredModel, preparedPayload, wantStream, onChunk) {
    var res;
    if (wantStream) {
      try {
        res = await postToProxy(proxyUrl, activeToken, preferredModel, preparedPayload, true);
      } catch (streamNetErr) {
        var isAbort = streamNetErr && streamNetErr.name === "AbortError";
        var netFail = new Error(isAbort
          ? "Waktu tunggu balasan AI habis. Periksa koneksi lalu kirim ulang."
          : "Tidak dapat terhubung ke peladen Lentera ID. Periksa koneksi internet Anda.");
        netFail.status = 0;
        netFail.code = isAbort ? "TIMEOUT" : "NETWORK_ERROR";
        netFail.detail = streamNetErr ? (streamNetErr.message || String(streamNetErr)) : "";
        throw netFail;
      }

      var contentType = String(res.headers.get("Content-Type") || "").toLowerCase();
      if (res.ok && contentType.indexOf("text/event-stream") !== -1 && res.body && typeof res.body.getReader === "function") {
        var streamOutcome = await consumeSseResponse(res, onChunk, preferredModel);
        if (streamOutcome.ok) {
          consecutiveFailures = 0;
          return {
            text: streamOutcome.text,
            quota: streamOutcome.quota || lastQuota,
            model: streamOutcome.model || preferredModel
          };
        }
      } else if (res.ok) {
        var streamJson = await res.json().catch(function () { return {}; });
        if (streamJson && streamJson.quota) lastQuota = streamJson.quota;
        if (streamJson && streamJson.text) {
          consecutiveFailures = 0;
          return { text: streamJson.text, quota: streamJson.quota || null, model: streamJson.model || preferredModel };
        }
      } else {
        var streamErrData = await res.json().catch(function () { return {}; });
        if (streamErrData && streamErrData.quota) lastQuota = streamErrData.quota;
        throw buildProxyError(res.status, streamErrData);
      }
    }

    try {
      res = await postToProxy(proxyUrl, activeToken, preferredModel, preparedPayload, false);
    } catch (netErr) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 4) circuitOpenUntil = Date.now() + 10000;
      var isTimeout = netErr && netErr.name === "AbortError";
      var errObj = new Error(isTimeout
        ? "Waktu tunggu balasan AI habis. Silakan kirim ulang."
        : "Tidak dapat terhubung ke peladen Lentera ID. Periksa koneksi internet Anda.");
      errObj.status = 0;
      errObj.code = isTimeout ? "TIMEOUT" : "NETWORK_ERROR";
      errObj.detail = netErr ? (netErr.message || String(netErr)) : "";
      throw errObj;
    }

    var data = await res.json().catch(function () { return {}; });
    if (data && data.quota) lastQuota = data.quota;

    if (!res.ok) {
      if (res.status >= 500) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 4) circuitOpenUntil = Date.now() + 10000;
      }
      throw buildProxyError(res.status, data);
    }

    if (!data.text) {
      var emptyErr = new Error("Peladen mengembalikan jawaban kosong. Silakan kirim ulang.");
      emptyErr.status = 502;
      emptyErr.code = "EMPTY_RESPONSE";
      throw emptyErr;
    }

    consecutiveFailures = 0;
    return { text: data.text, quota: data.quota || null, model: data.model || preferredModel };
  }

  async function callBackend(requestBody, idToken, onChunk) {
    if (Date.now() < circuitOpenUntil) {
      var cbErr = new Error("Layanan sedang memulihkan koneksi. Silakan coba beberapa detik lagi.");
      cbErr.status = 503;
      cbErr.code = "CIRCUIT_OPEN";
      throw cbErr;
    }

    var proxyUrl = getProxyUrl();
    var localKey = getLocalGeminiKey();

    if (!proxyUrl && isLocalDevHost() && localKey) {
      return await callLocalGeminiDirect(requestBody, localKey, onChunk);
    }

    if (!proxyUrl) {
      var cfgErr = new Error((STR && STR.chat && STR.chat.serverNotConfigured) || "Peladen obrolan belum terhubung.");
      cfgErr.status = 500;
      cfgErr.code = "PROXY_NOT_CONFIGURED";
      throw cfgErr;
    }

    var activeToken = String(idToken || "").trim();
    if (!activeToken) {
      activeToken = await getFreshIdToken(false, "");
    }
    if (!activeToken) {
      var authErr = new Error((STR && STR.chat && STR.chat.needGoogle) || "Masuk dengan akun Google diperlukan.");
      authErr.status = 401;
      authErr.code = "AUTH_REQUIRED";
      throw authErr;
    }

    var preferredModel = (Array.isArray(CFG.ENGINE_MODELS) && CFG.ENGINE_MODELS[0]) || "gemini-2.5-flash-lite";
    var isJsonRequest = Boolean(requestBody && requestBody.generationConfig && requestBody.generationConfig.responseMimeType === "application/json");
    var wantStream = typeof onChunk === "function" && !isJsonRequest;
    var preparedPayload = buildFastPayload(requestBody, "studio", preferredModel);

    try {
      return await executeProxyRequest(proxyUrl, activeToken, preferredModel, preparedPayload, wantStream, onChunk);
    } catch (err) {
      var shouldRefreshToken = Boolean(
        err &&
        (err.status === 401 || err.status === 403) &&
        err.code !== "USER_BLOCKED" &&
        err.code !== "CORS_ORIGIN_DENIED"
      );
      if (shouldRefreshToken) {
        var refreshedToken = await getFreshIdToken(true, "");
        if (refreshedToken) {
          return await executeProxyRequest(proxyUrl, refreshedToken, preferredModel, preparedPayload, wantStream, onChunk);
        }
      }
      throw err;
    }
  }

  function cleanOutputText(text) {
    return String(text || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\bLentera\+?62\b/gi, "Lentera ID")
      .trim();
  }

  function parseSuggestions(rawText) {
    var text = cleanOutputText(rawText);
    if (!text) return { text: "", suggestions: [] };

    var lines = text.split(/\r?\n/);
    var saranLineIdx = -1;
    var saranPayload = "";

    for (var i = lines.length - 1; i >= 0; i--) {
      var line = lines[i].trim();
      var m = line.match(/^(?:\*\*)?SARAN(?:\*\*)?\s*:\s*(.*)$/i);
      if (m) {
        saranLineIdx = i;
        saranPayload = m[1] || "";
        break;
      }
    }

    if (saranLineIdx === -1) {
      return { text: text, suggestions: [] };
    }

    // Potong baris SARAN: dan segala teks yang mungkin muncul setelahnya
    var mainLines = lines.slice(0, saranLineIdx).filter(function (ln) {
      return !/^\s*(?:\*\*)?SARAN(?:\*\*)?\s*:/i.test(ln);
    });
    var mainText = mainLines.join("\n").trim();

    var parts = saranPayload
      .split("|")
      .map(function (item) {
        return item
          .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, "")
          .replace(/^\*\*|\*\*$/g, "")
          .trim();
      })
      .filter(function (item) { return item.length > 0; });

    var validSuggestions = parts.length === 3 ? parts : [];
    return { text: mainText, suggestions: validSuggestions };
  }

  async function sendChat(historyMessages, idToken, subjectId, onChunk, toneMode, sessionId) {
    var contents = sanitizeHistoryForGemini(historyMessages);
    if (!contents.length) {
      var emptyErr = new Error("Pesan obrolan kosong.");
      emptyErr.status = 400;
      emptyErr.code = "EMPTY_CONTENTS";
      throw emptyErr;
    }

    var lastUserMsg = contents.length ? contents[contents.length - 1].parts[0].text : "";
    var prevContextMsg = contents.length > 1 ? contents[contents.length - 2].parts[0].text : "";
    var selectedTone = toneMode === "baku" ? "baku" : "santai";
    var cacheKey = [
      "chat",
      String(sessionId || "default"),
      "indonesia",
      selectedTone,
      contents.length,
      String(prevContextMsg).trim().toLowerCase().slice(0, 60),
      String(lastUserMsg).trim().toLowerCase().slice(0, 120)
    ].join(":");

    var cached = getCached(cacheKey);
    if (cached) return { text: cached, quota: lastQuota, fromCache: true };

    var toneInstruction = selectedTone === "baku"
      ? "Gunakan ragam bahasa baku yang lebih formal, sistematis, dan terstruktur. Ketepatan materi dan kaidah EYD V/KBBI tetap sama."
      : "Gunakan gaya santai yang komunikatif, natural, ramah, dan mudah dipahami. Tetap patuhi EYD V dan ketepatan materi KBBI.";
    var systemText = [
      CFG.SYSTEM_PROMPT,
      "Mata pelajaran aktif (terkunci): Bahasa Indonesia (EYD V & KBBI).",
      "Mode gaya komunikasi aktif: " + selectedTone + ". " + toneInstruction
    ].join("\n");

    var res = await enqueue(function () {
      return callBackend({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: contents,
        generationConfig: { temperature: 0.65, maxOutputTokens: 2048 }
      }, idToken, onChunk);
    });

    var cleaned = cleanOutputText(res.text);
    setCached(cacheKey, cleaned);
    return { text: cleaned, quota: res.quota, fromCache: false };
  }

  function extractJsonArray(rawText) {
    var s = String(rawText || "").trim();
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    var start = s.indexOf("[");
    var end = s.lastIndexOf("]");
    if (start !== -1 && end > start) return JSON.parse(s.slice(start, end + 1));
    var objStart = s.indexOf("{");
    var objEnd = s.lastIndexOf("}");
    if (objStart !== -1 && objEnd > objStart) {
      var parsed = JSON.parse(s.slice(objStart, objEnd + 1));
      if (Array.isArray(parsed.items)) return parsed.items;
      if (Array.isArray(parsed.questions)) return parsed.questions;
    }
    throw new Error("Format JSON soal tidak sesuai.");
  }

  async function generateQuestions(opts, idToken) {
    var difficulty = (opts && opts.difficulty) || "sedang";
    var count = Math.max(1, Math.min(10, Number(opts && opts.count) || 10));

    var hasProxy = Boolean(getProxyUrl() && idToken);
    var hasLocalKey = isLocalDevHost() && Boolean(getLocalGeminiKey());
    if (!hasProxy && !hasLocalKey) {
      return { items: [], usedFallback: true };
    }

    var batchKey = String((opts && opts.batchKey) || "single");
    var sessionNonce = String((opts && opts.nonce) || (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)));
    var onlyMcq = Boolean(opts && opts.onlyMcq);
    var questionTypes = onlyMcq ? '"mcq"|"tf"' : '"mcq"|"tf"|"arrange"|"guess"';
    var avoidPrompts = Array.isArray(opts && opts.avoidPrompts) ? opts.avoidPrompts : [];
    var subtopicFocus = String((opts && opts.subtopicFocus) || "ejaan EYD V, tanda baca, kata baku KBBI, imbuhan, kata serapan, dan kalimat efektif");

    var typeRule = onlyMcq
      ? "Gunakan hanya tipe mcq (4 opsi) atau tf (2 opsi Benar/Salah)."
      : "Gunakan tipe mcq, tf, arrange, atau guess secara bervariasi.";
    var prompt = [
      "Buat tepat " + count + " soal BARU & ORISINAL Bahasa Indonesia (EYD V & KBBI), tingkat: " + difficulty + ".",
      "Entropi acak sesi (" + sessionNonce + " | batch " + batchKey + "): pilih contoh kata, kalimat, dan konteks baru yang tidak klise.",
      "Fokus materi wajib pada batch ini: " + subtopicFocus + ".",
      avoidPrompts.length ? ("Hindari pokok soal ini: " + avoidPrompts.slice(-25).join(" | ")) : "Pastikan seluruh butir soal berbeda konteks dan tidak berulang.",
      typeRule + " Jangan pakai sintaks LaTeX.",
      "Untuk soal mcq dan tf, wajib isi \"steps\": [] (array kosong). Batasi \"explanation\" maksimal 1 kalimat singkat.",
      "Balas HANYA array JSON valid tanpa markdown.",
      'Skema: [{"type":' + questionTypes + ',"difficulty":"' + difficulty + '","topic":"' + subtopicFocus.split(",")[0] + '","prompt":"pertanyaan","options":["A","B","C","D"],"answer":0,"steps":[],"answerText":"jawaban","hint":"petunjuk","explanation":"1 kalimat singkat"}]'
    ].join("\n");

    var lastErr = null;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var res = await enqueue(function () {
          return callBackend({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.82, maxOutputTokens: 3072, responseMimeType: "application/json" }
          }, idToken);
        });
        var rawArr = extractJsonArray(res.text);
        var valid = rawArr
          .map(function (it) {
            return window.LenteraContent ? window.LenteraContent.validateItem(it) : null;
          })
          .filter(Boolean);

        if (valid.length > 0) {
          var accepted = valid.slice(0, count);
          return { items: accepted, usedFallback: false, quota: res.quota || null };
        }
      } catch (err) {
        lastErr = err;
        if (err && (err.status === 401 || err.status === 403 || err.status === 429)) {
          break;
        }
      }
    }

    return { items: [], usedFallback: true, error: lastErr };
  }

  function normalizePromptKey(prompt) {
    return String(prompt || "").toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, " ").trim();
  }

  function shuffleTopicRotation(list, seedText) {
    var copy = list.slice();
    var h = 2166136261 >>> 0;
    for (var i = 0; i < seedText.length; i++) {
      h ^= seedText.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    for (var j = copy.length - 1; j > 0; j--) {
      h = (Math.imul(h ^ (h >>> 15), 2246822507) + 3266489909) >>> 0;
      var k = h % (j + 1);
      var tmp = copy[j];
      copy[j] = copy[k];
      copy[k] = tmp;
    }
    return copy;
  }

  async function generateQuestionsBatched(opts, idToken) {
    var total = Math.max(1, Math.min(100, Math.floor(Number(opts && opts.count) || 1)));
    var batchCount = Math.ceil(total / 10);
    var seed = String((opts && opts.seed) || Date.now());
    var sessionEntropy = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
    var rotatedTopics = shuffleTopicRotation(BATCH_SUBTOPICS, seed + ":" + sessionEntropy);
    var batchTasks = [];

    for (var batchIndex = 0; batchIndex < batchCount; batchIndex++) {
      (function (idx) {
        var batchSize = idx === batchCount - 1 ? (total - idx * 10) : 10;
        var subtopicFocus = rotatedTopics[idx % rotatedTopics.length];
        var batchNonce = sessionEntropy + "-b" + (idx + 1) + "-" + Math.random().toString(36).slice(2, 6);
        batchTasks.push((async function () {
          try {
            var batchResult = await generateQuestions({
              subject: "indonesia",
              difficulty: opts && opts.difficulty,
              count: batchSize,
              onlyMcq: Boolean(opts && opts.onlyMcq),
              batchKey: String(idx + 1) + "-of-" + batchCount + "-" + seed,
              nonce: batchNonce,
              subtopicFocus: subtopicFocus
            }, idToken);
            return {
              items: (batchResult && Array.isArray(batchResult.items)) ? batchResult.items : [],
              quota: batchResult ? batchResult.quota : null,
              error: batchResult && batchResult.error ? batchResult.error : null
            };
          } catch (err) {
            return { items: [], quota: null, error: err };
          }
        })());
      })(batchIndex);
    }

    var results = await Promise.all(batchTasks);
    var combined = [];
    var seen = Object.create(null);
    var quota = null;
    var firstError = null;

    function pushValidated(list) {
      for (var j = 0; j < list.length && combined.length < total; j++) {
        var validated = window.LenteraContent ? window.LenteraContent.validateItem(list[j]) : list[j];
        if (!validated) continue;
        var key = normalizePromptKey(validated.prompt);
        if (!key || seen[key]) continue;
        seen[key] = true;
        combined.push(validated);
      }
    }

    for (var r = 0; r < results.length; r++) {
      var res = results[r];
      if (res.quota) quota = res.quota;
      if (res.error && !firstError) firstError = res.error;
      pushValidated(res.items);
    }

    // Jika masih kurang karena filter duplikat/validasi, lakukan 1 permintaan tambahan murni AI (tanpa mencampur bank statis).
    if (combined.length > 0 && combined.length < total) {
      var missing = Math.min(10, total - combined.length);
      var topUpRes = await generateQuestions({
        subject: "indonesia",
        difficulty: opts && opts.difficulty,
        count: missing,
        onlyMcq: Boolean(opts && opts.onlyMcq),
        batchKey: "topup-" + seed,
        nonce: sessionEntropy + "-topup-" + Math.random().toString(36).slice(2, 6),
        subtopicFocus: rotatedTopics[(batchCount) % rotatedTopics.length],
        avoidPrompts: combined.map(function (it) { return it.prompt; })
      }, idToken);
      if (topUpRes && Array.isArray(topUpRes.items)) pushValidated(topUpRes.items);
      if (topUpRes && topUpRes.quota) quota = topUpRes.quota;
    }

    if (combined.length < total) {
      throw firstError || new Error("Soal AI belum lengkap (" + combined.length + "/" + total + ").");
    }

    return { items: combined, usedFallback: false, quota: quota };
  }

  return {
    sendChat: sendChat,
    parseSuggestions: parseSuggestions,
    generateQuestionsBatched: generateQuestionsBatched
  };
})();
