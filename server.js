#!/usr/bin/env node
"use strict";
/*
 * QTTC study site — entry point.
 *
 *   node server.js                 start the site (default http://127.0.0.1:3000)
 *   node server.js reset-admin     clear the admin password (next start prints a new one)
 *
 * Environment:
 *   PORT=3000  HOST=127.0.0.1  DATA_DIR=./data  CONTENT_DIR=./content
 *   TRUST_PROXY=1  (behind a reverse proxy that terminates HTTPS; automatic on Railway)
 *   ADMIN_PASSWORD=...  (initial admin password for a fresh data dir)
 */
const http = require("http");
const path = require("path");
const { createApp } = require("./lib/app");
const { Store } = require("./lib/store");

const root = __dirname;
const args = process.argv.slice(2);
const railwayVolumePath = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const isRailwayRuntime = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_SERVICE_ID);
const dataDir = railwayVolumePath || process.env.DATA_DIR || path.join(root, "data");
// Railway always fronts the app with its HTTPS edge, so its client-address headers
// are trusted there by default. TRUST_PROXY=1 opts in elsewhere; TRUST_PROXY=0 opts out.
const trustProxy = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || "")
  || (isRailwayRuntime && process.env.TRUST_PROXY !== "0");

if (args.includes("-h") || args.includes("--help")) {
  console.log(require("fs").readFileSync(path.join(root, "README.md"), "utf8").split("\n").slice(0, 40).join("\n"));
  process.exit(0);
}

(async () => {
  if (isRailwayRuntime && !railwayVolumePath) {
    console.error("CẢNH BÁO: Railway chưa gắn Volume cho dữ liệu. Mã truy cập và phiên có thể mất sau khi khởi động lại hoặc triển khai.");
  }
  if (args[0] === "reset-admin") {
    const store = new Store(path.join(dataDir, "db.json"), null);
    await store.update((db) => {
      db.admin = null;
      db.adminSessions = {};
    });
    console.log("Đã xoá mật khẩu quản trị. Lần khởi động tới sẽ tạo mật khẩu mới (hoặc dùng ADMIN_PASSWORD).");
    process.exit(0);
  }

  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
  const app = await createApp({
    dataDir,
    contentDir: process.env.CONTENT_DIR || path.join(root, "content"),
    publicDir: path.join(root, "public"),
    trustProxy,
    adminPassword: process.env.ADMIN_PASSWORD || null,
    log: (m) => console.log(`${new Date().toISOString()} ${m}`),
  });

  const server = http.createServer(app.handle);
  server.keepAliveTimeout = 15000;
  server.listen(port, host, () => {
    const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host;
    console.log("");
    console.log("  ┌──────────────────────────────────────────────────────────────");
    console.log("  │  QTTC · Tìm hiểu về Quản trị toàn cầu");
    console.log(`  │  Trang học : http://${shown}:${port}/`);
    console.log(`  │  Quản trị  : http://${shown}:${port}/admin`);
    console.log(`  │  Dữ liệu   : ${dataDir}`);
    if (isRailwayRuntime) {
      // Deploy logs say plainly whether codes and sessions survive the next deploy.
      console.log(railwayVolumePath
        ? `  │  Railway   : Volume tại ${railwayVolumePath} — dữ liệu được giữ qua các lần triển khai`
        : "  │  Railway   : CHƯA gắn Volume — mã truy cập và phiên sẽ mất khi triển khai lại");
      console.log(`  │  Proxy     : ${trustProxy ? "tin cậy header của Railway (IP người học, cookie Secure)" : "không tin cậy proxy (TRUST_PROXY=0)"}`);
    }
    if (app.generatedPassword) {
      console.log("  │");
      console.log(`  │  Mật khẩu quản trị (lưu lại ngay, chỉ hiện một lần): ${app.generatedPassword}`);
    }
    console.log("  └──────────────────────────────────────────────────────────────");
    if (host === "127.0.0.1") console.log("  (chỉ mở trên máy này — đặt HOST=0.0.0.0 để chia sẻ trong mạng)");
  });

  const stop = () => {
    console.log("\nĐang tắt máy chủ…");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
})().catch((e) => {
  console.error("Không khởi động được:", e.message);
  process.exit(1);
});
