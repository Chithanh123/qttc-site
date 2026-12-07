"use strict";
/* Password hashing, tokens, cookies, rate limiting. Standard library only. */
const crypto = require("crypto");

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, SCRYPT.keylen, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

function verifyPassword(pw, stored) {
  try {
    const [algo, N, r, p, salt, hash] = String(stored).split("$");
    if (algo !== "scrypt") return false;
    const want = Buffer.from(hash, "base64");
    const got = crypto.scryptSync(String(pw), Buffer.from(salt, "base64"), want.length,
      { N: +N, r: +r, p: +p });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (e) {
    return false;
  }
}

const newToken = () => crypto.randomBytes(32).toString("base64url");
const digest = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/* Unambiguous alphabet (no 0/O, 1/I/L) for codes people may have to type. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function generateCode(prefix) {
  const pick = (n) => Array.from(crypto.randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${prefix}-${pick(4)}-${pick(4)}`;
}

function cleanCode(input) {
  return String(input || "").trim().toUpperCase().replace(/\s+/g, "-").replace(/[^A-Z0-9_-]/g, "");
}

/** Accept "qttc abcd efgh", "ABCD-EFGH" etc.; returns the canonical stored form. */
function normalizeCode(input, prefix) {
  const raw = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!raw) return "";
  const body = raw.startsWith(prefix.replace(/[^A-Z0-9]/g, "")) ? raw.slice(prefix.replace(/[^A-Z0-9]/g, "").length) : raw;
  if (/^[A-Z0-9]{8}$/.test(body)) return `${prefix}-${body.slice(0, 4)}-${body.slice(4)}`;
  // custom codes are matched as typed (letters/digits/dashes only)
  return cleanCode(input);
}

function parseCookies(header) {
  const out = {};
  String(header || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function serializeCookie(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (opts.maxAge != null) parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Sliding-window limiter kept in memory. */
class RateLimiter {
  constructor() {
    this.hits = new Map();
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref();
  }

  /** Record an attempt; allowed while fewer than `max` attempts happened in the window. */
  hit(key, max, windowMs) {
    const now = Date.now();
    const list = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) {
      this.hits.set(key, list);
      return { ok: false, retryMs: windowMs - (now - list[0]) };
    }
    list.push(now);
    this.hits.set(key, list);
    return { ok: true, retryMs: 0 };
  }

  clear(key) {
    this.hits.delete(key);
  }

  sweep() {
    const now = Date.now();
    for (const [k, list] of this.hits) {
      const live = list.filter((t) => now - t < 3600000);
      if (live.length) this.hits.set(k, live);
      else this.hits.delete(k);
    }
  }
}

module.exports = { hashPassword, verifyPassword, newToken, digest, safeEqual, generateCode,
  cleanCode, normalizeCode, parseCookies, serializeCookie, RateLimiter };
