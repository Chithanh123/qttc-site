"use strict";
/* API tests: node --test tests/api.test.js */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const { createApp } = require("../lib/app");

let server, base, app, tmp, adminCookie;

async function call(method, url, { body, cookie, headers } = {}) {
  const h = Object.assign({}, headers || {});
  if (body !== undefined) {
    h["Content-Type"] = "application/json";
    h.body = undefined;
  }
  if (cookie) h.Cookie = cookie;
  const res = await fetch(base + url, {
    method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual",
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return { status: res.status, json, text, res, cookies, cookie: cookies.map((c) => c.split(";")[0]).join("; ") };
}

const ADMIN_PW = "test-admin-password-1";

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qttc-test-"));
  const content = path.join(tmp, "content"), pub = path.join(tmp, "public");
  fs.mkdirSync(content); fs.mkdirSync(path.join(pub, "assets"), { recursive: true });
  fs.writeFileSync(path.join(content, "core.json"), JSON.stringify({ v: "core", secret: "CORE-ONLY" }));
  fs.writeFileSync(path.join(content, "critical.json"), JSON.stringify({ v: "critical", secret: "CRITICAL-ONLY" }));
  fs.writeFileSync(path.join(content, "supplements.json"), JSON.stringify({ core: { a: 1 }, critical: { b: 2 } }));
  fs.writeFileSync(path.join(content, "media.json"), JSON.stringify({
    videos: [{ yt: "aaaaaaaaaaa", topics: ["q1"] }, { yt: "bbbbbbbbbbb", topics: ["critical"] }], photos: [],
  }));
  fs.writeFileSync(path.join(pub, "index.html"), "<!doctype html><title>t</title><h1>hi</h1>");
  fs.writeFileSync(path.join(pub, "admin.html"), "<!doctype html><title>admin</title>");
  app = await createApp({ dataDir: path.join(tmp, "data"), contentDir: content, publicDir: pub,
    adminPassword: ADMIN_PW, log: () => {} });
  server = http.createServer(app.handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("health + unauthenticated content is refused", async () => {
  assert.deepEqual((await call("GET", "/api/health")).json, { ok: true });
  const s = await call("GET", "/api/session");
  assert.equal(s.status, 200);
  assert.equal(s.json.authenticated, false);
  for (const u of ["/api/content/core", "/api/content/critical", "/api/media", "/api/content/supplements"]) {
    assert.equal((await call("GET", u)).status, 401, u);
  }
});

test("admin login: wrong password 401, right password sets HttpOnly cookie", async () => {
  assert.equal((await call("POST", "/api/admin/login", { body: { password: "nope" } })).status, 401);
  const r = await call("POST", "/api/admin/login", { body: { password: ADMIN_PW } });
  assert.equal(r.status, 200);
  assert.match(r.cookies[0], /HttpOnly/);
  assert.match(r.cookies[0], /SameSite=Lax/);
  adminCookie = r.cookie;
  const c = await call("GET", "/api/content/critical", { cookie: adminCookie });
  assert.equal(c.status, 200);
  assert.equal(c.json.v, "critical");
});

test("static shell is served, traversal is blocked", async () => {
  const home = await call("GET", "/");
  assert.equal(home.status, 200);
  assert.match(home.text, /<h1>hi<\/h1>/);
  assert.equal((await call("GET", "/admin")).status, 200);
  for (const u of ["/../server.js", "/..%2Fserver.js", "/assets/nope.js", "/.hidden"]) {
    const s = (await call("GET", u)).status;
    assert.ok(s === 403 || s === 404, `${u} -> ${s}`);
  }
  assert.notEqual((await call("GET", "/../content/critical.json")).status, 200);
});

test("code generation validates input and creates unique codes", async () => {
  assert.equal((await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "gold" } })).status, 400);
  assert.equal((await call("POST", "/api/admin/codes", { body: { tier: "core" } })).status, 401);
  const r = await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "core", count: 3, maxUses: 1, label: "Lớp A" } });
  assert.equal(r.status, 201);
  assert.equal(r.json.codes.length, 3);
  assert.equal(new Set(r.json.codes.map((c) => c.code)).size, 3);
  assert.match(r.json.codes[0].code, /^QTTC-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(r.json.codes[0].status, "active");
  const bad = await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "core", custom: "a b" } });
  assert.equal(bad.status, 400);
});

test("learner redeems a single-use code: core only, then exhausted", async () => {
  const gen = await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "core", maxUses: 1, label: "single" } });
  const code = gen.json.codes[0].code;
  assert.equal((await call("POST", "/api/session", { body: { code: "WRONG-CODE-1" } })).status, 404);
  const r = await call("POST", "/api/session", { body: { code: code.toLowerCase().replace("QTTC-", "qttc ") } });
  assert.equal(r.status, 200);
  assert.equal(r.json.tier, "core");
  const cookie = r.cookie;
  assert.ok(cookie.startsWith("qttc_sid="));
  const me = await call("GET", "/api/session", { cookie });
  assert.equal(me.json.authenticated, true);
  assert.equal(me.json.tier, "core");
  assert.equal((await call("GET", "/api/content/core", { cookie })).json.v, "core");
  assert.equal((await call("GET", "/api/content/critical", { cookie })).status, 403);
  const sup = await call("GET", "/api/content/supplements", { cookie });
  assert.ok(sup.json.core && !sup.json.critical, "core tier must not receive critical supplements");
  const media = await call("GET", "/api/media", { cookie });
  assert.equal(media.json.videos.length, 1, "critical media hidden from core tier");
  const again = await call("POST", "/api/session", { body: { code } });
  assert.equal(again.status, 410);
  assert.equal(again.json.error, "exhausted");
});

test("device limit kicks the oldest session; unlimited uses", async () => {
  const gen = await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "critical", maxUses: 0, maxSessions: 1, sessionDays: 7 } });
  const code = gen.json.codes[0].code;
  const a = await call("POST", "/api/session", { body: { code } });
  const b = await call("POST", "/api/session", { body: { code } });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal((await call("GET", "/api/content/critical", { cookie: a.cookie })).status, 401, "oldest session revoked");
  const c = await call("GET", "/api/content/critical", { cookie: b.cookie });
  assert.equal(c.status, 200);
  const sup = await call("GET", "/api/content/supplements", { cookie: b.cookie });
  assert.ok(sup.json.critical, "critical tier receives critical supplements");
  assert.equal((await call("GET", "/api/media", { cookie: b.cookie })).json.videos.length, 2);
  const list = await call("GET", "/api/admin/codes?q=" + code, { cookie: adminCookie });
  const rec = list.json.codes[0];
  assert.equal(rec.uses, 2); assert.equal(rec.remaining, null); assert.equal(rec.activeSessions, 1);
});

test("critical-mode session logs out cleanly", async () => {
  const gen = await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "critical", maxUses: 1, maxSessions: 1 } });
  const signedIn = await call("POST", "/api/session", { body: { code: gen.json.codes[0].code } });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.json.tier, "critical");
  assert.equal((await call("GET", "/api/content/critical", { cookie: signedIn.cookie })).status, 200);

  const loggedOut = await call("DELETE", "/api/session", { cookie: signedIn.cookie });
  assert.equal(loggedOut.status, 200);
  assert.equal(loggedOut.json.ok, true);
  assert.equal((await call("GET", "/api/session", { cookie: signedIn.cookie })).json.authenticated, false);
  assert.equal((await call("GET", "/api/content/critical", { cookie: signedIn.cookie })).status, 401);
});

test("upgrade from core to critical with a critical code; downgrade is refused without burning a use", async () => {
  const core = (await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "core", maxUses: 5 } })).json.codes[0].code;
  const crit = (await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "critical", maxUses: 5 } })).json.codes[0].code;
  const s1 = await call("POST", "/api/session", { body: { code: core } });
  const up = await call("POST", "/api/session", { body: { code: crit }, cookie: s1.cookie });
  assert.equal(up.status, 200);
  assert.equal(up.json.tier, "critical");
  assert.equal(up.json.upgraded, true);
  assert.equal((await call("GET", "/api/session", { cookie: s1.cookie })).json.authenticated, false, "old core session replaced");
  assert.equal((await call("GET", "/api/content/critical", { cookie: up.cookie })).status, 200);
  const down = await call("POST", "/api/session", { body: { code: core }, cookie: up.cookie });
  assert.equal(down.status, 409);
  const rec = (await call("GET", "/api/admin/codes?q=" + core, { cookie: adminCookie })).json.codes[0];
  assert.equal(rec.uses, 1, "refused downgrade must not consume a use");
});

test("revoke kills live sessions; expiry blocks redemption; patch extends uses", async () => {
  const gen = (await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "core", maxUses: 1 } })).json.codes[0];
  const s = await call("POST", "/api/session", { body: { code: gen.code } });
  assert.equal((await call("GET", "/api/content/core", { cookie: s.cookie })).status, 200);
  const patched = await call("PATCH", "/api/admin/codes/" + gen.id, { cookie: adminCookie, body: { maxUses: 3, label: "mở rộng" } });
  assert.equal(patched.json.code.maxUses, 3);
  const s2 = await call("POST", "/api/session", { body: { code: gen.code } });
  assert.equal(s2.status, 200, "extended code can be used again");
  const rev = await call("PATCH", "/api/admin/codes/" + gen.id, { cookie: adminCookie, body: { revoked: true } });
  assert.equal(rev.json.code.status, "revoked");
  assert.equal((await call("GET", "/api/content/core", { cookie: s.cookie })).status, 401, "revocation kills sessions");
  assert.equal((await call("POST", "/api/session", { body: { code: gen.code } })).status, 403);

  const past = (await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "core", expiresAt: new Date(Date.now() - 1000).toISOString() } })).json.codes[0];
  assert.equal(past.status, "expired");
  const e = await call("POST", "/api/session", { body: { code: past.code } });
  assert.equal(e.status, 410); assert.equal(e.json.error, "expired");

  const gone = await call("DELETE", "/api/admin/codes/" + past.id, { cookie: adminCookie });
  assert.equal(gone.status, 200);
  assert.equal((await call("GET", "/api/admin/codes?q=" + past.code, { cookie: adminCookie })).json.codes.length, 0);
});

test("custom code, CSV export, overview, logout", async () => {
  const c = await call("POST", "/api/admin/codes", { cookie: adminCookie,
    body: { tier: "critical", custom: "loptruong-crit", maxUses: 2, expiresInDays: 10 } });
  assert.equal(c.status, 201);
  assert.equal(c.json.codes[0].code, "LOPTRUONG-CRIT");
  assert.ok(c.json.codes[0].expiresAt);
  assert.equal((await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "core", custom: "loptruong-crit" } })).status, 409);
  const login = await call("POST", "/api/session", { body: { code: "LOPTRUONG-CRIT" } });
  assert.equal(login.status, 200);
  const c8 = await call("POST", "/api/admin/codes", { cookie: adminCookie, body: { tier: "core", custom: "QA-DF-CODE", maxUses: 1 } });
  assert.equal(c8.status, 201);
  assert.equal((await call("POST", "/api/session", { body: { code: "qa-df-code" } })).status, 200, "8-char custom code must redeem");
  const csv = await call("GET", "/api/admin/codes.csv", { cookie: adminCookie });
  assert.equal(csv.status, 200);
  { const bytes = new Uint8Array(await (await fetch(base + '/api/admin/codes.csv', { headers: { Cookie: adminCookie } })).arrayBuffer()); assert.ok(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, 'CSV has BOM'); assert.match(new TextDecoder().decode(bytes), /LOPTRUONG-CRIT/); }
  assert.match(csv.text, /LOPTRUONG-CRIT/);
  const ov = await call("GET", "/api/admin/overview", { cookie: adminCookie });
  assert.equal(ov.json.codes.critical > 0, true);
  assert.equal(ov.json.redemptions.length, 14);
  assert.equal(ov.json.sessions.active >= 1, true);
  assert.equal((await call("DELETE", "/api/session", { cookie: login.cookie })).status, 200);
  assert.equal((await call("GET", "/api/content/core", { cookie: login.cookie })).status, 401);
  const rec = (await call("GET", "/api/admin/codes?q=LOPTRUONG", { cookie: adminCookie })).json.codes[0];
  assert.equal(rec.activeSessions, 0);
});

test("CSRF: cross-origin state changes are refused; non-JSON bodies rejected", async () => {
  const r = await call("POST", "/api/session", { body: { code: "x" }, headers: { Origin: "http://evil.example" } });
  assert.equal(r.status, 403);
  const res = await fetch(base + "/api/session", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "code=x" });
  assert.equal(res.status, 415);
});

test("brute force on codes is rate limited", async () => {
  let last;
  for (let i = 0; i < 14; i++) last = await call("POST", "/api/session", { body: { code: "QTTC-ZZZZ-ZZZ" + i }, headers: { "X-Forwarded-For": "203.0.113.9" } });
  assert.equal(last.status, 429);
});

test("admin routes need an admin session; password change works", async () => {
  assert.equal((await call("GET", "/api/admin/codes")).status, 401);
  assert.equal((await call("GET", "/api/admin/codes", { cookie: "qttc_admin=forged" })).status, 401);
  assert.equal((await call("POST", "/api/admin/password", { cookie: adminCookie, body: { current: "wrong", next: "longenough1" } })).status, 401);
  assert.equal((await call("POST", "/api/admin/password", { cookie: adminCookie, body: { current: ADMIN_PW, next: "short" } })).status, 400);
  const ok = await call("POST", "/api/admin/password", { cookie: adminCookie, body: { current: ADMIN_PW, next: "a-better-password-2" } });
  assert.equal(ok.status, 200);
  assert.equal((await call("POST", "/api/admin/login", { body: { password: "a-better-password-2" } })).status, 200);
  assert.equal((await call("POST", "/api/admin/logout", { cookie: adminCookie })).status, 200);
  assert.equal((await call("GET", "/api/admin/codes", { cookie: adminCookie })).status, 401);
});

test("trusted proxy: forged forwarding headers cannot dodge the limit; HTTPS gives Secure cookies", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qttc-proxy-"));
  const proxied = await createApp({ dataDir: path.join(dir, "data"), contentDir: path.join(tmp, "content"),
    publicDir: path.join(tmp, "public"), adminPassword: ADMIN_PW, trustProxy: true, log: () => {} });
  const proxiedServer = http.createServer(proxied.handle);
  await new Promise((r) => proxiedServer.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${proxiedServer.address().port}`;
  const post = (headers, body) => fetch(url + "/api/session", {
    method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers), body: JSON.stringify(body),
  });
  try {
    // Only the LAST X-Forwarded-For entry (appended by the proxy) counts; a client-made prefix does not.
    let last;
    for (let i = 0; i < 14; i++) last = await post({ "X-Forwarded-For": `10.${i}.0.1, 198.51.100.7` }, { code: "NOPE-000" + i });
    assert.equal(last.status, 429);
    assert.equal((await post({ "X-Forwarded-For": "10.99.0.1, 198.51.100.8" }, { code: "NOPE-000x" })).status, 404);
    // X-Real-IP, which the edge sets fresh, identifies the client even when X-Forwarded-For says otherwise.
    for (let i = 0; i < 14; i++) last = await post({ "X-Real-IP": "198.51.100.9", "X-Forwarded-For": "198.51.100.8" }, { code: "NOPE-111" + i });
    assert.equal(last.status, 429);
    assert.equal((await post({ "X-Real-IP": "198.51.100.9", "X-Forwarded-For": "198.51.100.77" }, { code: "NOPE-111x" })).status, 429);

    const https = { "X-Forwarded-Proto": "https", "X-Real-IP": "198.51.100.20" };
    const login = await fetch(url + "/api/admin/login", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, https),
      body: JSON.stringify({ password: ADMIN_PW }) });
    assert.equal(login.status, 200);
    assert.match(login.headers.getSetCookie().join(";"), /HttpOnly.*Secure|Secure.*HttpOnly/);
    const admin = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const made = await (await fetch(url + "/api/admin/codes", { method: "POST",
      headers: Object.assign({ "Content-Type": "application/json", Cookie: admin }, https), body: JSON.stringify({ tier: "core", count: 1, maxUses: 0 }) })).json();
    const opened = await post(https, { code: made.codes[0].code });
    assert.equal(opened.status, 200);
    assert.match(opened.headers.getSetCookie().join(";"), /Secure/);
    // Plain HTTP through the proxy (no forwarded proto) must not get a Secure-only cookie.
    const plain = await post({ "X-Real-IP": "198.51.100.21" }, { code: made.codes[0].code });
    assert.equal(plain.status, 200);
    assert.doesNotMatch(plain.headers.getSetCookie().join(";"), /Secure/);
  } finally {
    await new Promise((r) => proxiedServer.close(r));
    proxied.close();
  }
});
