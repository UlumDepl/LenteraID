/**
 * Cloudflare Worker Proxy untuk Lentera ID
 * - Menyimpan GEMINI_API_KEY secara aman sebagai Worker Secret.
 * - CORS ketat berdasarkan env.ALLOWED_ORIGIN (tanpa wildcard '*').
 * - Verifikasi JWT Firebase ID Token (RS256, aud, iss, exp, sub).
 * - Pengecekan akun diblokir di Firestore menggunakan token pengguna sendiri.
 * - Penegakan kuota pesan per jam per uid via Cloudflare KV (RATE_LIMIT_KV).
 * - Batas ukuran body, whitelist model, dan fallback model otomatis.
 */

const GOOGLE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const MAX_BODY_BYTES = 131072; // 128 KB
const BLOCK_STATUS_CACHE_TTL_MS = 90000;
const MODEL_WHITELIST = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash"
];

let cachedJwks = null;
let jwksExpiresAt = 0;
const memoryQuotaFallback = new Map();
const blockStatusCache = new Map();

function normalizeOrigin(rawOrigin) {
  return String(rawOrigin || "").trim().replace(/\/+$/, "");
}

function parseAllowedOrigins(env) {
  return String(env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((s) => normalizeOrigin(s))
    .filter(Boolean);
}

function isOriginAllowed(origin, env) {
  const clean = normalizeOrigin(origin);
  if (!clean) return true;
  if (clean === "https://ulumdepl.github.io") return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) return true;
  const allowed = parseAllowedOrigins(env);
  return allowed.includes(clean);
}

function buildCorsHeaders(request, env) {
  const origin = normalizeOrigin(request.headers.get("Origin") || "");
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (origin && isOriginAllowed(origin, env)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function base64UrlToUint8Array(b64url) {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function decodeJwtPart(b64url) {
  const bytes = base64UrlToUint8Array(b64url);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getGoogleJwks() {
  const now = Date.now();
  if (cachedJwks && now < jwksExpiresAt) {
    return cachedJwks;
  }
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) {
    throw new Error("Gagal mengambil kunci publik verifikasi Firebase.");
  }
  const cacheControl = res.headers.get("Cache-Control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const data = await res.json();
  cachedJwks = data.keys || [];
  jwksExpiresAt = now + Math.max(300, maxAgeSec) * 1000;
  return cachedJwks;
}

async function verifyFirebaseIdToken(token, projectId) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Format token autentikasi tidak valid.");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Algoritma token tidak didukung.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error("Audience token tidak sesuai proyek.");
  }
  if (payload.iss !== expectedIss) {
    throw new Error("Penerbit token tidak sesuai.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Sesi masuk telah berakhir. Silakan muat ulang atau masuk kembali.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 120) {
    throw new Error("Waktu terbit token tidak valid.");
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("Identitas pengguna pada token kosong.");
  }

  const jwks = await getGoogleJwks();
  let jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk) {
    cachedJwks = null;
    const freshJwks = await getGoogleJwks();
    jwk = freshJwks.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error("Kunci tanda tangan token tidak dikenali.");
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToUint8Array(sigB64);
  const isValid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signingInput);
  if (!isValid) {
    throw new Error("Tanda tangan token autentikasi tidak sah.");
  }

  return {
    uid: payload.sub,
    email: payload.email || "",
    emailVerified: Boolean(payload.email_verified)
  };
}

async function checkUserBlockedInFirestore(projectId, uid, idToken) {
  const cacheKey = `${projectId}:${uid}`;
  const now = Date.now();
  const cached = blockStatusCache.get(cacheKey);
  if (cached && now < cached.expiresAt) {
    return { isBlocked: cached.isBlocked, blockReason: cached.blockReason };
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  let status;
  if (res.status === 404) {
    status = { isBlocked: false, blockReason: "" };
  } else if (res.status === 401 || res.status === 403) {
    const authErr = new Error("Sesi autentikasi perlu diperbarui. Silakan coba kirim ulang.");
    authErr.status = 401;
    authErr.code = "AUTH_EXPIRED";
    throw authErr;
  } else if (!res.ok) {
    const fsErr = new Error("Gagal memeriksa status akun. Silakan coba beberapa saat lagi.");
    fsErr.status = 503;
    fsErr.code = "ACCOUNT_CHECK_FAILED";
    throw fsErr;
  } else {
    const doc = await res.json();
    const fields = doc.fields || {};
    const isBlocked = Boolean(fields.isBlocked && fields.isBlocked.booleanValue === true);
    const blockReason = (fields.blockReason && fields.blockReason.stringValue) || "";
    status = { isBlocked, blockReason };
  }

  if (blockStatusCache.size >= 2000) {
    for (const [k, v] of blockStatusCache) {
      if (now >= v.expiresAt) blockStatusCache.delete(k);
    }
    if (blockStatusCache.size >= 2000) blockStatusCache.clear();
  }
  blockStatusCache.set(cacheKey, {
    isBlocked: status.isBlocked,
    blockReason: status.blockReason,
    expiresAt: now + BLOCK_STATUS_CACHE_TTL_MS
  });
  return status;
}

async function enforceHourlyQuota(env, uid) {
  const limit = Math.max(1, Number(env.MAX_REQUESTS_PER_HOUR) || 40);
  const hourBucket = Math.floor(Date.now() / 3600000);
  const key = `quota:${uid}:${hourBucket}`;

  if (env.RATE_LIMIT_KV) {
    const raw = await env.RATE_LIMIT_KV.get(key);
    const used = Number(raw || 0);
    if (used >= limit) {
      return { allowed: false, used, limit, remaining: 0 };
    }
    const nextUsed = used + 1;
    await env.RATE_LIMIT_KV.put(key, String(nextUsed), { expirationTtl: 3900 });
    return { allowed: true, used: nextUsed, limit, remaining: Math.max(0, limit - nextUsed) };
  }

  const current = memoryQuotaFallback.get(key) || 0;
  if (current >= limit) {
    return { allowed: false, used: current, limit, remaining: 0 };
  }
  const next = current + 1;
  memoryQuotaFallback.set(key, next);
  return { allowed: true, used: next, limit, remaining: Math.max(0, limit - next) };
}

function buildModelCandidates(requestedModel, env) {
  const preferred = [];
  if (requestedModel && MODEL_WHITELIST.includes(requestedModel)) {
    preferred.push(requestedModel);
  }
  if (env.GEMINI_MODEL && MODEL_WHITELIST.includes(env.GEMINI_MODEL) && !preferred.includes(env.GEMINI_MODEL)) {
    preferred.push(env.GEMINI_MODEL);
  }
  for (const m of MODEL_WHITELIST) {
    if (!preferred.includes(m)) preferred.push(m);
  }
  return preferred;
}

function normalizeContents(rawContents) {
  const merged = [];
  for (const item of Array.isArray(rawContents) ? rawContents : []) {
    if (!item || typeof item !== "object") continue;
    const role = item.role === "model" ? "model" : "user";
    const text = (Array.isArray(item.parts) ? item.parts : [])
      .map((p) => String((p && p.text) || ""))
      .join("\n")
      .trim();
    if (!text) continue;
    if (merged.length === 0 && role === "model") continue;
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].parts[0].text += "\n\n" + text;
    } else {
      merged.push({ role, parts: [{ text }] });
    }
  }
  return merged;
}

function buildPlainCompatiblePayload(payload) {
  const sysText = payload?.systemInstruction?.parts?.map((p) => p.text || "").join("\n") || "";
  const contents = normalizeContents(payload?.contents).map((c, idx) => {
    const parts = (c.parts || []).map((p) => ({ text: String(p.text || "") }));
    if (idx === 0 && sysText && parts.length > 0) {
      parts[0].text = `[Panduan Peran]\n${sysText}\n\n[Pesan Pengguna]\n${parts[0].text}`;
    }
    return { role: c.role || "user", parts };
  });
  const genCfg = { ...(payload?.generationConfig || {}) };
  delete genCfg.responseMimeType;
  delete genCfg.thinkingConfig;
  return { contents, generationConfig: genCfg };
}

function preparePayloadForModel(payload, model) {
  const genCfg = { ...(payload?.generationConfig || {}) };
  if (/^gemini-2\.5-/i.test(model)) {
    genCfg.thinkingConfig = { thinkingBudget: 0 };
  } else {
    delete genCfg.thinkingConfig;
  }
  const out = {
    contents: normalizeContents(payload?.contents),
    generationConfig: genCfg
  };
  if (payload?.systemInstruction) {
    out.systemInstruction = payload.systemInstruction;
  }
  return out;
}

function buildGeminiEndpoints(apiKey, model, streamMode) {
  const encModel = encodeURIComponent(model);
  const encKey = encodeURIComponent(apiKey);
  const isVertexKey = String(apiKey || "").startsWith("AQ.");
  const action = streamMode ? ":streamGenerateContent?alt=sse" : ":generateContent";
  const sep = streamMode ? "&" : "?";

  if (isVertexKey) {
    return [
      {
        url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encModel}${action}${sep}key=${encKey}`,
        headers: { "Content-Type": "application/json" }
      },
      {
        url: `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${encModel}${action}${sep}key=${encKey}`,
        headers: { "Content-Type": "application/json" }
      },
      {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encModel}${action}${sep}key=${encKey}`,
        headers: { "Content-Type": "application/json" }
      }
    ];
  }

  return [
    {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encModel}${action}`,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }
    }
  ];
}

function extractGeminiPartsText(data, trimResult = true) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const joiner = trimResult ? "\n" : "";
  const raw = parts
    .filter((p) => p && typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join(joiner);
  if (raw) return trimResult ? raw.trim() : raw;
  const fallback = parts[0]?.text || "";
  return trimResult ? fallback.trim() : fallback;
}

async function fetchGeminiEndpoint(ep, modelPayload) {
  let res = await fetch(ep.url, {
    method: "POST",
    headers: ep.headers,
    body: JSON.stringify(modelPayload)
  });

  if (res.status === 400) {
    res = await fetch(ep.url, {
      method: "POST",
      headers: ep.headers,
      body: JSON.stringify(buildPlainCompatiblePayload(modelPayload))
    });
  }
  return res;
}

function parseSseDataLines(chunkText, state) {
  state.buf += chunkText;
  const lines = state.buf.split(/\r?\n/);
  state.buf = lines.pop() || "";
  const pieces = [];
  for (const rawLine of lines) {
    const ln = rawLine.trim();
    if (!ln.startsWith("data:")) continue;
    const jsonStr = ln.slice(5).trim();
    if (!jsonStr || jsonStr === "[DONE]") continue;
    try {
      const parsed = JSON.parse(jsonStr);
      const piece = extractGeminiPartsText(parsed, false);
      if (piece) pieces.push(piece);
    } catch {
      // Abaikan potongan JSON parsial di batas chunk
    }
  }
  return pieces;
}

async function callGeminiStreamWithFallback(apiKey, candidates, payload, quota) {
  const retryableStatuses = new Set([400, 401, 403, 404, 429, 503]);
  let lastStatus = 502;
  let lastMessage = "";

  for (const model of candidates) {
    const modelPayload = preparePayloadForModel(payload, model);
    const endpoints = buildGeminiEndpoints(apiKey, model, true);

    for (const ep of endpoints) {
      let res;
      try {
        res = await fetchGeminiEndpoint(ep, modelPayload);
      } catch (netErr) {
        lastStatus = 502;
        lastMessage = netErr?.message || "Gagal menghubungi layanan AI.";
        continue;
      }

      if (!res.ok || !res.body) {
        lastStatus = res.status || 502;
        const errData = await res.json().catch(() => ({}));
        lastMessage = errData?.error?.message || `HTTP ${res.status}`;
        if (retryableStatuses.has(res.status)) continue;
        break;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      const encoder = new TextEncoder();
      const sseState = { buf: "" };
      let firstPieces = [];
      let streamFailed = false;

      try {
        while (firstPieces.length === 0) {
          const step = await reader.read();
          if (step.done) {
            firstPieces = parseSseDataLines("\n", sseState);
            break;
          }
          const decoded = decoder.decode(step.value, { stream: true });
          firstPieces = parseSseDataLines(decoded, sseState);
        }
      } catch {
        streamFailed = true;
      }

      if (streamFailed || firstPieces.length === 0) {
        reader.cancel().catch(() => {});
        lastStatus = 502;
        lastMessage = "Stream AI kosong atau terputus.";
        continue;
      }

      let finished = false;
      const stream = new ReadableStream({
        start(controller) {
          const initialPayload = { text: firstPieces.join(""), model, quota };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(initialPayload)}\n\n`));
        },
        async pull(controller) {
          if (finished) return;
          try {
            while (true) {
              const step = await reader.read();
              if (step.done) {
                finished = true;
                const tailPieces = parseSseDataLines(decoder.decode() + "\n", sseState);
                if (tailPieces.length > 0) {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: tailPieces.join("") })}\n\n`));
                }
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true, model, quota })}\n\n`));
                controller.close();
                return;
              }
              const decoded = decoder.decode(step.value, { stream: true });
              const pieces = parseSseDataLines(decoded, sseState);
              if (pieces.length > 0) {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: pieces.join("") })}\n\n`));
                return;
              }
            }
          } catch (err) {
            finished = true;
            controller.error(err);
          }
        },
        cancel() {
          finished = true;
          reader.cancel().catch(() => {});
        }
      });

      return { ok: true, model, stream };
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: lastMessage,
    skipNonStreamFallback: lastStatus === 429 || lastStatus === 401 || lastStatus === 403
  };
}

async function callGeminiWithFallback(apiKey, candidates, payload) {
  let lastStatus = 500;
  let lastMessage = "Layanan AI sedang sibuk. Silakan coba lagi sebentar.";

  for (const model of candidates) {
    const modelPayload = preparePayloadForModel(payload, model);
    const endpoints = buildGeminiEndpoints(apiKey, model, false);

    for (const ep of endpoints) {
      let res;
      try {
        res = await fetchGeminiEndpoint(ep, modelPayload);
      } catch (netErr) {
        lastStatus = 502;
        lastMessage = netErr?.message || "Gagal menghubungi layanan AI.";
        continue;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const text = extractGeminiPartsText(data, true);
        if (text) {
          return { ok: true, model, text };
        }
        lastStatus = 502;
        lastMessage = "Respons model kosong.";
        continue;
      }

      lastStatus = res.status;
      lastMessage = data?.error?.message || `HTTP ${res.status}`;
      if ([400, 401, 403, 404, 429, 503].includes(res.status)) {
        continue;
      }
      break;
    }
  }

  return { ok: false, status: lastStatus, error: lastMessage };
}

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);
    const origin = normalizeOrigin(request.headers.get("Origin") || "");

    if (request.method === "OPTIONS") {
      if (origin && !isOriginAllowed(origin, env)) {
        return new Response("Origin tidak diizinkan.", { status: 403, headers: { Vary: "Origin" } });
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (origin && !isOriginAllowed(origin, env)) {
      return jsonResponse({ error: "Asal permintaan tidak diizinkan.", code: "CORS_ORIGIN_DENIED" }, 403, corsHeaders);
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Metode HTTP tidak diizinkan.", code: "METHOD_NOT_ALLOWED" }, 405, corsHeaders);
    }

    if (!env.GEMINI_API_KEY) {
      return jsonResponse({ error: "Layanan AI belum dikonfigurasi oleh pengelola.", code: "MISSING_API_KEY" }, 500, corsHeaders);
    }

    const projectId = env.FIREBASE_PROJECT_ID || "lentera-id";

    const authHeader = request.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Silakan masuk dengan akun Google terlebih dahulu.", code: "AUTH_REQUIRED" }, 401, corsHeaders);
    }
    const idToken = authHeader.slice(7).trim();

    let user;
    try {
      user = await verifyFirebaseIdToken(idToken, projectId);
    } catch (err) {
      return jsonResponse({ error: err.message || "Token autentikasi tidak valid.", code: "AUTH_EXPIRED" }, 401, corsHeaders);
    }

    try {
      const blockStatus = await checkUserBlockedInFirestore(projectId, user.uid, idToken);
      if (blockStatus.isBlocked) {
        return jsonResponse(
          { error: blockStatus.blockReason || "Akun Anda sedang dibatasi oleh administrator.", code: "USER_BLOCKED" },
          403,
          corsHeaders
        );
      }
    } catch (err) {
      const errStatus = err && err.status ? err.status : 503;
      const errCode = (err && err.code) || "ACCOUNT_CHECK_FAILED";
      return jsonResponse({ error: err.message || "Gagal memeriksa status akun.", code: errCode }, errStatus, corsHeaders);
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: "Ukuran pesan terlalu besar (maksimal 128 KB).", code: "PAYLOAD_TOO_LARGE" }, 413, corsHeaders);
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
      return jsonResponse({ error: "Ukuran pesan terlalu besar (maksimal 128 KB).", code: "PAYLOAD_TOO_LARGE" }, 413, corsHeaders);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Format permintaan tidak valid.", code: "INVALID_JSON" }, 400, corsHeaders);
    }

    if (!body || typeof body.payload !== "object" || !Array.isArray(body.payload.contents)) {
      return jsonResponse({ error: "Struktur permintaan tidak lengkap.", code: "INVALID_PAYLOAD" }, 400, corsHeaders);
    }

    const normalizedContents = normalizeContents(body.payload.contents);
    if (normalizedContents.length === 0) {
      return jsonResponse({ error: "Pesan tidak boleh kosong.", code: "EMPTY_CONTENTS" }, 400, corsHeaders);
    }
    body.payload.contents = normalizedContents;

    const quota = await enforceHourlyQuota(env, user.uid);
    if (!quota.allowed) {
      return jsonResponse(
        {
          error: "Batas kuota pesan per jam telah tercapai. Silakan coba lagi pada jam berikutnya.",
          code: "QUOTA_EXCEEDED",
          quota
        },
        429,
        corsHeaders
      );
    }

    const candidates = buildModelCandidates(body.model, env);
    const isJsonRequest = body.payload?.generationConfig?.responseMimeType === "application/json";
    const wantStream = Boolean(body.stream) && !isJsonRequest;

    let streamFailure = null;
    if (wantStream) {
      const streamResult = await callGeminiStreamWithFallback(env.GEMINI_API_KEY, candidates, body.payload, quota);
      if (streamResult.ok) {
        return new Response(streamResult.stream, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive"
          }
        });
      }
      streamFailure = streamResult;
    }

    const result = (streamFailure && streamFailure.skipNonStreamFallback)
      ? { ok: false, status: streamFailure.status, error: streamFailure.error }
      : await callGeminiWithFallback(env.GEMINI_API_KEY, candidates, body.payload);

    if (!result.ok) {
      const upstreamStatus = Number(result.status) || 502;
      let outStatus = upstreamStatus >= 400 && upstreamStatus < 600 ? upstreamStatus : 502;
      let code = "AI_UPSTREAM_ERROR";
      let friendlyMsg = "Layanan AI sedang mengalami gangguan sementara. Silakan kirim ulang.";

      if (upstreamStatus === 429 || upstreamStatus === 503) {
        code = "AI_RATE_LIMIT";
        friendlyMsg = "Layanan AI sedang sangat padat (batas permintaan tercapai). Coba kirim ulang beberapa detik lagi.";
      } else if (upstreamStatus === 401 || upstreamStatus === 403) {
        // Jangan samakan error API key upstream dengan sesi Firebase pengguna
        outStatus = 502;
        code = "AI_UPSTREAM_AUTH";
        friendlyMsg = "Kredensial layanan AI di server sedang bermasalah atau ditolak penyedia.";
      } else if (upstreamStatus === 400) {
        code = "AI_BAD_REQUEST";
        friendlyMsg = "Format permintaan obrolan ditolak oleh layanan AI. Silakan kirim ulang atau mulai obrolan baru.";
      }

      return jsonResponse(
        {
          error: friendlyMsg,
          code,
          upstreamStatus,
          detail: String(result.error || "").slice(0, 240),
          quota
        },
        outStatus,
        corsHeaders
      );
    }

    return jsonResponse({ text: result.text, model: result.model, quota }, 200, corsHeaders);
  }
};
