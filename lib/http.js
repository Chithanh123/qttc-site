"use strict";
/* Request/response helpers shared by the API and static handlers. */
const zlib = require("zlib");

const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

function securityHeaders(res, csp) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (csp) res.setHeader("Content-Security-Policy", csp);
}

function sendJson(req, res, status, payload, extra) {
  const body = Buffer.from(JSON.stringify(payload));
  const headers = Object.assign({ "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store" }, extra || {});
  const ae = String(req.headers["accept-encoding"] || "");
  if (body.length > 1024 && /\bgzip\b/.test(ae)) {
    const gz = zlib.gzipSync(body, { level: 6 });
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
    res.writeHead(status, headers);
    res.end(gz);
    return;
  }
  headers["Content-Length"] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers["content-type"] || "");
    const hasBody = Number(req.headers["content-length"] || 0) > 0 ||
      String(req.headers["transfer-encoding"] || "").toLowerCase().includes("chunked");
    if (hasBody && !/^application\/json\b/i.test(type)) {
      return reject(new HttpError(415, "bad_type", "Yêu cầu phải là JSON."));
    }
    if (!hasBody) return resolve({});
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "too_large", "Dữ liệu gửi lên quá lớn."));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(new HttpError(400, "bad_json", "JSON không hợp lệ."));
      }
    });
    req.on("error", () => reject(new HttpError(400, "bad_request", "Yêu cầu không hợp lệ.")));
  });
}

/** CSRF guard for state-changing requests: same-origin only. */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients and same-origin fetches without Origin
  try {
    return new URL(origin).host === req.headers.host;
  } catch (e) {
    return false;
  }
}

/**
 * Client address used for rate limiting.
 *
 * Behind a trusted reverse proxy the socket address is the proxy's. Use the
 * address the proxy reports: `X-Real-IP` when the proxy sets it fresh (Railway,
 * Nginx), otherwise the LAST `X-Forwarded-For` entry — the one appended by the
 * proxy. Earlier entries are whatever the client sent and can be forged to
 * dodge a per-address limit.
 */
function clientIp(req, trustProxy) {
  if (trustProxy) {
    const real = String(req.headers["x-real-ip"] || "").trim();
    if (real) return real;
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || "unknown";
}

module.exports = { HttpError, securityHeaders, sendJson, readJson, sameOrigin, clientIp, MAX_BODY };
