"use strict";
/*
 * QTTC study site — HTTP application.
 *
 * Tiers: "core" (default standard answers) and "critical" (dialectical-materialist
 * critical edition, which also unlocks core). Both are reached with an invite code; the
 * admin signs in with a password. No personal data is collected anywhere.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");

const { Store } = require("./store");
const sec = require("./security");
const { HttpError, securityHeaders, sendJson, readJson, sameOrigin, clientIp } = require("./http");

const TIERS = { core: 1, critical: 2 };
const LEARNER_COOKIE = "qttc_sid";
const ADMIN_COOKIE = "qttc_admin";
const ADMIN_SESSION_MS = 12 * 3600 * 1000;
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https://i.ytimg.com",
  "frame-src https://www.youtube-nocookie.com",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const nowIso = () => new Date().toISOString();
const clampInt = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};

function defaultDb() {
  return {
    version: 1,
    createdAt: nowIso(),
    secret: crypto.randomBytes(32).toString("hex"),
    settings: { sessionDays: 30, codePrefix: "QTTC" },
    admin: null,
    codes: [],
    sessions: {},
    adminSessions: {},
    stats: { redemptions: {}, failed: {} },
  };
}

function randomPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(14), (b) => abc[b % abc.length]).join("");
}

function loadContent(contentDir) {
  const bundles = {};
  const load = (name) => {
    const file = path.join(contentDir, name);
    if (!fs.existsSync(file)) return null;
    const buf = fs.readFileSync(file);
    JSON.parse(buf.toString("utf8")); // fail fast on broken content
    return { buf, gz: zlib.gzipSync(buf, { level: 6 }), etag: `"${sec.digest(buf).slice(0, 24)}"` };
  };
  for (const name of ["core", "critical", "supplements", "media"]) bundles[name] = load(`${name}.json`);
  if (!bundles.core) throw new Error(`Thiếu nội dung: ${path.join(contentDir, "core.json")}`);
  return bundles;
}

async function createApp(opts) {
  const dataDir = opts.dataDir;
  const publicDir = opts.publicDir;
  const trustProxy = !!opts.trustProxy;
  const log = opts.log || (() => {});
  const store = new Store(path.join(dataDir, "db.json"), defaultDb());
  const bundles = loadContent(opts.contentDir);
  const limiter = new sec.RateLimiter();
  const staticCache = new Map();

  // ---- one-time initialisation -------------------------------------
  let generatedPassword = null;
  const db0 = store.read();
  if (!db0.admin) {
    const fromEnv = opts.adminPassword || null;
    const pw = fromEnv || randomPassword();
    await store.update((db) => {
      db.admin = { passwordHash: sec.hashPassword(pw), updatedAt: nowIso() };
    });
    if (!fromEnv) generatedPassword = pw;
  }

  const sweep = () => store.update((db) => {
    const now = Date.now();
    for (const [k, s] of Object.entries(db.sessions)) if (Date.parse(s.expiresAt) < now) delete db.sessions[k];
    for (const [k, s] of Object.entries(db.adminSessions)) if (Date.parse(s.expiresAt) < now) delete db.adminSessions[k];
  }).catch(() => {});
  const sweeper = setInterval(sweep, 3600 * 1000);
  sweeper.unref();
  sweep();

  // ---- helpers --------------------------------------------------------
  const isSecure = (req) => trustProxy && String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";

  function learnerSession(req, db) {
    const token = sec.parseCookies(req.headers.cookie)[LEARNER_COOKIE];
    if (!token) return null;
    const id = sec.digest(token);
    const s = db.sessions[id];
    if (!s || Date.parse(s.expiresAt) < Date.now()) return null;
    return Object.assign({ id, tokenDigest: id }, s);
  }

  function adminSession(req, db) {
    const token = sec.parseCookies(req.headers.cookie)[ADMIN_COOKIE];
    if (!token) return null;
    const id = sec.digest(token);
    const s = db.adminSessions[id];
    if (!s || Date.parse(s.expiresAt) < Date.now()) return null;
    return Object.assign({ id }, s);
  }

  /** Effective access level: the learner tier, or full access for a signed-in admin. */
  function accessOf(req, db) {
    const adm = adminSession(req, db);
    const learner = learnerSession(req, db);
    const tier = adm ? "critical" : learner ? learner.tier : null;
    return { adm, learner, tier };
  }

  const requireTier = (ctx, tier) => {
    if (!ctx.tier) throw new HttpError(401, "unauthenticated", "Cần nhập mã mời để xem nội dung này.");
    if (TIERS[ctx.tier] < TIERS[tier]) throw new HttpError(403, "forbidden", "Nội dung này cần mã mời bản Phê phán (Critical).");
  };

  function sendBundle(req, res, bundle) {
    if (!bundle) throw new HttpError(404, "missing", "Chưa có nội dung này.");
    const headers = { ETag: bundle.etag, "Cache-Control": "private, no-cache", Vary: "Accept-Encoding, Cookie" };
    if (req.headers["if-none-match"] === bundle.etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
    headers["Content-Type"] = "application/json; charset=utf-8";
    if (gz) {
      headers["Content-Encoding"] = "gzip";
      res.writeHead(200, headers);
      return res.end(bundle.gz);
    }
    headers["Content-Length"] = bundle.buf.length;
    res.writeHead(200, headers);
    res.end(bundle.buf);
  }

  function codeStatus(c, now) {
    if (c.revoked) return "revoked";
    if (c.expiresAt && Date.parse(c.expiresAt) < now) return "expired";
    if (c.maxUses && c.uses >= c.maxUses) return "exhausted";
    return "active";
  }

  function publicCode(db, c) {
    const now = Date.now();
    const activeSessions = Object.values(db.sessions).filter((s) => s.codeId === c.id).length;
    const last = c.redemptions.length ? c.redemptions[c.redemptions.length - 1].at : null;
    return {
      id: c.id, code: c.code, tier: c.tier, label: c.label || "", maxUses: c.maxUses, uses: c.uses,
      remaining: c.maxUses ? Math.max(0, c.maxUses - c.uses) : null, maxSessions: c.maxSessions,
      activeSessions, sessionDays: c.sessionDays, expiresAt: c.expiresAt, revoked: c.revoked,
      createdAt: c.createdAt, lastUsedAt: last, status: codeStatus(c, now), custom: !!c.custom,
    };
  }

  // ---- API --------------------------------------------------------------
  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    const db = store.read();
    const mutating = req.method !== "GET" && req.method !== "HEAD";
    if (mutating) {
      if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Yêu cầu bị từ chối (khác nguồn).");
    }
    const body = mutating ? await readJson(req) : null;

    // ---- learner session ---------------------------------------------
    if (route === "GET /api/session") {
      const ctx = accessOf(req, db);
      const s = ctx.learner;
      return sendJson(req, res, 200, {
        authenticated: !!ctx.tier, tier: ctx.tier, isAdmin: !!ctx.adm,
        expiresAt: ctx.adm ? null : s ? s.expiresAt : null,
      });
    }

    if (route === "POST /api/session") {
      const ip = clientIp(req, trustProxy);
      const prefix = db.settings.codePrefix;
      const rl = limiter.hit(`redeem:${ip}`, 12, 10 * 60 * 1000);
      const global = limiter.hit("redeem:*", 200, 10 * 60 * 1000);
      if (!rl.ok || !global.ok) {
        throw new HttpError(429, "rate_limited", "Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.");
      }
      const typed = sec.cleanCode(body.code);
      const norm = sec.normalizeCode(body.code, prefix);
      if ((!typed || typed.length < 4) && (!norm || norm.length < 4)) {
        throw new HttpError(400, "invalid", "Mã mời không hợp lệ.");
      }
      const out = await store.update((d) => {
        const now = Date.now();
        const code = d.codes.find((c) => sec.safeEqual(c.code, typed) || (norm !== typed && sec.safeEqual(c.code, norm)));
        if (!code) {
          d.stats.failed[day()] = (d.stats.failed[day()] || 0) + 1;
          throw new HttpError(404, "invalid", "Mã mời không đúng. Hãy kiểm tra lại hoặc liên hệ người cấp mã.");
        }
        if (code.revoked) throw new HttpError(403, "revoked", "Mã mời này đã bị thu hồi.");
        if (code.expiresAt && Date.parse(code.expiresAt) < now) throw new HttpError(410, "expired", "Mã mời này đã quá hạn kích hoạt.");
        const current = learnerSession(req, d);
        if (current && TIERS[current.tier] >= TIERS[code.tier]) {
          throw new HttpError(409, "already", "Bạn đã có quyền truy cập bản này rồi.");
        }
        if (code.maxUses && code.uses >= code.maxUses) throw new HttpError(410, "exhausted", "Mã mời này đã hết lượt sử dụng.");
        if (current) delete d.sessions[current.id];
        const mine = Object.entries(d.sessions).filter(([, s]) => s.codeId === code.id)
          .sort((a, b) => (a[1].lastSeenAt < b[1].lastSeenAt ? -1 : 1));
        while (code.maxSessions && mine.length >= code.maxSessions) delete d.sessions[mine.shift()[0]];
        code.uses += 1;
        code.redemptions.push({ at: nowIso() });
        if (code.redemptions.length > 500) code.redemptions = code.redemptions.slice(-500);
        const token = sec.newToken();
        const days = code.sessionDays || d.settings.sessionDays;
        const sess = { tier: code.tier, codeId: code.id, createdAt: nowIso(), lastSeenAt: nowIso(),
          expiresAt: new Date(now + days * 86400000).toISOString() };
        d.sessions[sec.digest(token)] = sess;
        d.stats.redemptions[day()] = (d.stats.redemptions[day()] || 0) + 1;
        return { token, sess, upgraded: !!current && code.tier === "critical" };
      }).catch(rethrow);
      limiter.clear(`redeem:${ip}`);
      const maxAge = (Date.parse(out.sess.expiresAt) - Date.now()) / 1000;
      res.setHeader("Set-Cookie", sec.serializeCookie(LEARNER_COOKIE, out.token, { maxAge, secure: isSecure(req) }));
      return sendJson(req, res, 200, { tier: out.sess.tier, expiresAt: out.sess.expiresAt, upgraded: out.upgraded });
    }

    if (route === "DELETE /api/session") {
      const cookies = sec.parseCookies(req.headers.cookie);
      const learnerToken = cookies[LEARNER_COOKIE];
      const adminToken = cookies[ADMIN_COOKIE];
      if (learnerToken || adminToken) await store.update((d) => {
        if (learnerToken) delete d.sessions[sec.digest(learnerToken)];
        if (adminToken) delete d.adminSessions[sec.digest(adminToken)];
      });
      res.setHeader("Set-Cookie", [
        sec.serializeCookie(LEARNER_COOKIE, "", { maxAge: 0, secure: isSecure(req) }),
        sec.serializeCookie(ADMIN_COOKIE, "", { maxAge: 0, secure: isSecure(req) }),
      ]);
      return sendJson(req, res, 200, { ok: true });
    }

    // ---- gated content --------------------------------------------------
    if (route === "GET /api/content/core") {
      requireTier(accessOf(req, db), "core");
      return sendBundle(req, res, bundles.core);
    }
    if (route === "GET /api/content/critical") {
      requireTier(accessOf(req, db), "critical");
      return sendBundle(req, res, bundles.critical);
    }
    if (route === "GET /api/content/supplements") {
      const ctx = accessOf(req, db);
      requireTier(ctx, "core");
      return sendJson(req, res, 200, filterSupplements(ctx.tier));
    }
    if (route === "GET /api/media") {
      const ctx = accessOf(req, db);
      requireTier(ctx, "core");
      return sendJson(req, res, 200, filterMedia(ctx.tier));
    }

    // ---- admin ------------------------------------------------------------
    if (route === "POST /api/admin/login") {
      const ip = clientIp(req, trustProxy);
      const rl = limiter.hit(`admin:${ip}`, 8, 15 * 60 * 1000);
      if (!rl.ok) throw new HttpError(429, "rate_limited", "Sai quá nhiều lần. Thử lại sau ít phút.");
      const ok = db.admin && sec.verifyPassword(String(body.password || ""), db.admin.passwordHash);
      if (!ok) throw new HttpError(401, "invalid", "Mật khẩu quản trị không đúng.");
      limiter.clear(`admin:${ip}`);
      const token = sec.newToken();
      await store.update((d) => {
        d.adminSessions[sec.digest(token)] = { createdAt: nowIso(), lastSeenAt: nowIso(),
          expiresAt: new Date(Date.now() + ADMIN_SESSION_MS).toISOString() };
      });
      res.setHeader("Set-Cookie", sec.serializeCookie(ADMIN_COOKIE, token, { maxAge: ADMIN_SESSION_MS / 1000, secure: isSecure(req) }));
      return sendJson(req, res, 200, { ok: true });
    }

    if (url.pathname.startsWith("/api/admin/")) {
      if (!adminSession(req, db)) throw new HttpError(401, "unauthenticated", "Cần đăng nhập quản trị.");
      return adminApi(req, res, url, route, body, db);
    }

    throw new HttpError(404, "not_found", "Không tìm thấy đường dẫn.");
  }

  const day = () => nowIso().slice(0, 10);
  const rethrow = (e) => { throw e; };

  function filterSupplements(tier) {
    const src = bundles.supplements ? JSON.parse(bundles.supplements.buf.toString("utf8")) : {};
    if (TIERS[tier] >= TIERS.critical) return src;
    return src.core ? { core: src.core } : {};
  }

  function filterMedia(tier) {
    const src = bundles.media ? JSON.parse(bundles.media.buf.toString("utf8")) : { videos: [], photos: [] };
    if (TIERS[tier] >= TIERS.critical) return src;
    const keep = (items) => items.filter((m) => !(m.topics || []).includes("critical"));
    return { videos: keep(src.videos || []), photos: keep(src.photos || []) };
  }

  async function adminApi(req, res, url, route, body, db) {
    if (route === "POST /api/admin/logout") {
      const token = sec.parseCookies(req.headers.cookie)[ADMIN_COOKIE];
      if (token) await store.update((d) => { delete d.adminSessions[sec.digest(token)]; });
      res.setHeader("Set-Cookie", sec.serializeCookie(ADMIN_COOKIE, "", { maxAge: 0, secure: isSecure(req) }));
      return sendJson(req, res, 200, { ok: true });
    }

    if (route === "GET /api/admin/overview") {
      const now = Date.now();
      const codes = db.codes;
      const byStatus = { active: 0, exhausted: 0, expired: 0, revoked: 0 };
      codes.forEach((c) => { byStatus[codeStatus(c, now)] += 1; });
      const days = [];
      for (let i = 13; i >= 0; i--) {
        const d = new Date(now - i * 86400000).toISOString().slice(0, 10);
        days.push({ day: d, redemptions: db.stats.redemptions[d] || 0, failed: db.stats.failed[d] || 0 });
      }
      const sessions = Object.values(db.sessions);
      return sendJson(req, res, 200, {
        codes: { total: codes.length, core: codes.filter((c) => c.tier === "core").length,
          critical: codes.filter((c) => c.tier === "critical").length, ...byStatus },
        sessions: { active: sessions.length, core: sessions.filter((s) => s.tier === "core").length,
          critical: sessions.filter((s) => s.tier === "critical").length },
        redemptions: days,
        settings: db.settings,
        content: { core: !!bundles.core, critical: !!bundles.critical },
      });
    }

    if (route === "GET /api/admin/codes") {
      const q = String(url.searchParams.get("q") || "").toLowerCase();
      const tier = url.searchParams.get("tier") || "";
      const status = url.searchParams.get("status") || "";
      const now = Date.now();
      const list = db.codes.map((c) => publicCode(db, c)).filter((c) =>
        (!tier || c.tier === tier) && (!status || c.status === status) &&
        (!q || c.code.toLowerCase().includes(q) || c.label.toLowerCase().includes(q)))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return sendJson(req, res, 200, { codes: list });
    }

    if (route === "GET /api/admin/codes.csv") {
      const rows = [["ma_moi", "ban", "nhan", "toi_da_luot", "da_dung", "thiet_bi_toi_da", "phien_dang_mo",
        "thoi_luong_phien_ngay", "han_kich_hoat", "tao_luc", "dung_gan_nhat", "trang_thai"]];
      db.codes.forEach((c) => {
        const p = publicCode(db, c);
        rows.push([c.code, c.tier === "core" ? "Mặc định" : "Critical", p.label, c.maxUses || "khong gioi han", c.uses, c.maxSessions,
          p.activeSessions, c.sessionDays, c.expiresAt || "", c.createdAt, p.lastUsedAt || "", p.status]);
      });
      const csv = "\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="qttc-ma-moi-${day()}.csv"`, "Cache-Control": "no-store" });
      return res.end(csv);
    }

    if (route === "POST /api/admin/codes") {
      const tier = body.tier === "critical" ? "critical" : body.tier === "core" ? "core" : null;
      if (!tier) throw new HttpError(400, "bad_tier", "Chọn bản nội dung cho mã.");
      const count = body.custom ? 1 : clampInt(body.count, 1, 200, 1);
      const maxUses = clampInt(body.maxUses, 0, 100000, 1);
      const maxSessions = clampInt(body.maxSessions, 0, 100, 1);
      const sessionDays = clampInt(body.sessionDays, 1, 3650, db.settings.sessionDays);
      const label = String(body.label || "").trim().slice(0, 80);
      let expiresAt = null;
      if (body.expiresAt) {
        const t = Date.parse(body.expiresAt);
        if (!Number.isFinite(t)) throw new HttpError(400, "bad_expiry", "Hạn kích hoạt không hợp lệ.");
        expiresAt = new Date(t).toISOString();
      } else if (body.expiresInDays) {
        expiresAt = new Date(Date.now() + clampInt(body.expiresInDays, 1, 3650, 30) * 86400000).toISOString();
      }
      let custom = null;
      if (body.custom != null && String(body.custom).trim() !== "") {
        custom = String(body.custom).trim().toUpperCase().replace(/\s+/g, "-").replace(/[^A-Z0-9_-]/g, "");
        if (!/^[A-Z0-9][A-Z0-9_-]{3,31}$/.test(custom)) {
          throw new HttpError(400, "bad_custom", "Mã tự chọn cần 4–32 kí tự: chữ cái không dấu, số, gạch nối hoặc gạch dưới.");
        }
      }
      const created = await store.update((d) => {
        if (!Number.isFinite(+d.seq) || +d.seq < 0) d.seq = 0;
        const out = [];
        const taken = new Set(d.codes.map((c) => c.code));
        if (custom) {
          if (taken.has(custom)) throw new HttpError(409, "duplicate", "Mã này đã tồn tại.");
          taken.add(custom);
          out.push(custom);
        }
        while (out.length < count) {
          const code = sec.generateCode(d.settings.codePrefix);
          if (!taken.has(code)) { taken.add(code); out.push(code); }
        }
        return out.map((code) => {
          const rec = { id: "c" + (++d.seq), code, tier, label, maxUses, uses: 0, maxSessions, sessionDays,
            expiresAt, createdAt: nowIso(), revoked: false, custom: !!custom, redemptions: [] };
          d.codes.push(rec);
          return publicCode(d, rec);
        });
      });
      return sendJson(req, res, 201, { codes: created });
    }

    const m = url.pathname.match(/^\/api\/admin\/codes\/([\w-]+)$/);
    if (m && req.method === "PATCH") {
      const updated = await store.update((d) => {
        const c = d.codes.find((x) => x.id === m[1]);
        if (!c) throw new HttpError(404, "not_found", "Không tìm thấy mã.");
        if (typeof body.revoked === "boolean") c.revoked = body.revoked;
        if (typeof body.label === "string") c.label = body.label.trim().slice(0, 80);
        if (body.maxUses != null) c.maxUses = clampInt(body.maxUses, 0, 100000, c.maxUses);
        if (Number.isFinite(+body.maxUsesAdd)) c.maxUses = Math.min(100000, c.maxUses + Math.max(0, Math.round(+body.maxUsesAdd)));
        if (body.maxSessions != null) c.maxSessions = clampInt(body.maxSessions, 0, 100, c.maxSessions);
        if (body.sessionDays != null) c.sessionDays = clampInt(body.sessionDays, 1, 3650, c.sessionDays);
        if (body.expiresAt === null) c.expiresAt = null;
        else if (typeof body.expiresAt === "string" && Number.isFinite(Date.parse(body.expiresAt))) c.expiresAt = new Date(body.expiresAt).toISOString();
        return publicCode(d, c);
      });
      if (updated.revoked) await killSessions((s) => s.codeId === updated.id);
      return sendJson(req, res, 200, { code: updated });
    }
    if (m && req.method === "DELETE") {
      await store.update((d) => {
        const i = d.codes.findIndex((x) => x.id === m[1]);
        if (i < 0) throw new HttpError(404, "not_found", "Không tìm thấy mã.");
        d.codes.splice(i, 1);
      });
      await killSessions((s) => s.codeId === m[1]);
      return sendJson(req, res, 200, { ok: true });
    }

    if (route === "POST /api/admin/password") {
      const cur = String(body.current || ""), next = String(body.next || "");
      if (!db.admin || !sec.verifyPassword(cur, db.admin.passwordHash)) throw new HttpError(401, "invalid", "Mật khẩu hiện tại không đúng.");
      if (next.length < 8) throw new HttpError(400, "weak", "Mật khẩu mới cần tối thiểu 8 kí tự.");
      await store.update((d) => {
        d.admin = { passwordHash: sec.hashPassword(next), updatedAt: nowIso() };
        const keep = sec.digest(sec.parseCookies(req.headers.cookie)[ADMIN_COOKIE] || "");
        for (const k of Object.keys(d.adminSessions)) if (k !== keep) delete d.adminSessions[k];
      });
      return sendJson(req, res, 200, { ok: true });
    }

    if (route === "POST /api/admin/sessions/clear") {
      const n = await store.update((d) => { const k = Object.keys(d.sessions).length; d.sessions = {}; return k; });
      return sendJson(req, res, 200, { cleared: n });
    }

    throw new HttpError(404, "not_found", "Không tìm thấy đường dẫn quản trị.");
  }

  async function killSessions(pred) {
    await store.update((d) => {
      for (const [k, s] of Object.entries(d.sessions)) if (pred(s)) delete d.sessions[k];
    });
  }

  // ---- static files -------------------------------------------------------
  function serveStatic(req, res, url) {
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch (e) {
      throw new HttpError(400, "bad_path", "Đường dẫn không hợp lệ.");
    }
    if (pathname === "/" || pathname === "/index.html") pathname = "/index.html";
    else if (pathname === "/admin" || pathname === "/admin/") pathname = "/admin.html";
    const file = path.join(publicDir, pathname);
    if (!file.startsWith(publicDir + path.sep)) throw new HttpError(403, "bad_path", "Đường dẫn không hợp lệ.");
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext];
    if (!type || path.basename(file).startsWith(".")) throw new HttpError(404, "not_found", "Không tìm thấy tệp.");
    let st;
    try {
      st = fs.statSync(file);
    } catch (e) {
      throw new HttpError(404, "not_found", "Không tìm thấy tệp.");
    }
    if (!st.isFile()) throw new HttpError(404, "not_found", "Không tìm thấy tệp.");
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const headers = { ETag: etag, "Accept-Ranges": "none" };
    if (ext === ".html") headers["Cache-Control"] = "no-cache";
    else if (pathname.startsWith("/assets/img/")) headers["Cache-Control"] = "public, max-age=604800";
    else headers["Cache-Control"] = "no-cache";
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    let data = staticCache.get(file);
    if (!data || data.mtimeMs !== st.mtimeMs) {
      data = { mtimeMs: st.mtimeMs, buf: fs.readFileSync(file) };
      if (st.size < 512 * 1024) staticCache.set(file, data);
    }
    headers["Content-Type"] = type;
    const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] || "")) && st.size > 2048 &&
      /text|javascript|json|svg/.test(type);
    if (gz) {
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      res.writeHead(200, headers);
      return res.end(zlib.gzipSync(data.buf, { level: 6 }));
    }
    headers["Content-Length"] = data.buf.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : data.buf);
  }

  // ---- request entry ------------------------------------------------------
  async function handle(req, res) {
    const started = Date.now();
    securityHeaders(res, CSP);
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/api/health") return sendJson(req, res, 200, { ok: true });
      if (url.pathname.startsWith("/api/")) await api(req, res, url);
      else if (req.method === "GET" || req.method === "HEAD") serveStatic(req, res, url);
      else throw new HttpError(405, "method", "Phương thức không được hỗ trợ.");
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const payload = e instanceof HttpError
        ? { error: e.code, message: e.message }
        : { error: "server_error", message: "Lỗi máy chủ. Vui lòng thử lại." };
      if (!(e instanceof HttpError)) log("ERROR", req.method, req.url, e && e.stack || e);
      if (!res.headersSent) sendJson(req, res, status, payload); else res.end();
    }
    if (!/\.(js|css|png|jpg|svg|woff2|ico)$/.test(req.url || "")) {
      log(`${req.method} ${req.url} -> ${res.statusCode} ${Date.now() - started}ms`);
    }
  }

  return { handle, store, bundles, generatedPassword, close: () => { clearInterval(sweeper); limiter.timer && clearInterval(limiter.timer); } };
}

module.exports = { createApp, TIERS, randomPassword };
