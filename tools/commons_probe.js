#!/usr/bin/env node
/* Wikimedia Commons helpers for curating freely-licensed photos.
 *   node tools/commons_probe.js search "<query>" [n]
 *   node tools/commons_probe.js grab "<File:Name.jpg>" "<out.jpg>"
 * Only free licences (CC0 / PD / CC BY / CC BY-SA) are accepted by `grab`.
 */
const fs = require("fs");
const https = require("https");

const API = "https://commons.wikimedia.org/w/api.php";
const UA = "QTTC-course-site/1.0 (educational; contact: site admin)";

function get(url, binary) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA }, timeout: 40000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, body: binary ? buf : buf.toString("utf8") });
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

const strip = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const FREE = /^(cc0|public domain|cc by([- ]sa.*?)?|pd[- ].*|cc-by.*|ogl.*|open government licen.*)/i

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function query(params) {
  const url = API + "?" + new URLSearchParams({ format: "json", ...params }).toString();
  for (let attempt = 0; ; attempt++) {
    await sleep(1500);
    const r = await get(url);
    if (r.body.trim().startsWith("{")) return JSON.parse(r.body);
    if (attempt >= 4) throw new Error("Commons API: " + r.body.slice(0, 80));
    await sleep(8000 * (attempt + 1)); // rate limited: back off and retry
  }
}

function meta(page, info) {
  const ext = (info.extmetadata || {});
  return {
    title: page.title,
    license: strip(ext.LicenseShortName && ext.LicenseShortName.value),
    author: strip(ext.Artist && ext.Artist.value).slice(0, 120),
    w: info.width, h: info.height, mime: info.mime,
    thumb: info.thumburl, page: info.descriptionurl,
  };
}

async function search(q, n) {
  const d = await query({
    action: "query", generator: "search", gsrsearch: q + " filetype:bitmap", gsrnamespace: "6",
    gsrlimit: String(n), prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: "1280",
  });
  const pages = Object.values((d.query || {}).pages || {});
  if (!pages.length) return console.log("(no results)");
  for (const p of pages) {
    const m = meta(p, p.imageinfo[0]);
    console.log(`${m.w}x${m.h} | ${m.license} | ${m.title.slice(5)} | by ${m.author.slice(0, 60)}`);
  }
}

async function grab(title, out) {
  const d = await query({
    action: "query", titles: title, prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata", iiurlwidth: "1280",
  });
  const page = Object.values(d.query.pages)[0];
  if (!page || !page.imageinfo) return console.log("NOT FOUND", title);
  const m = meta(page, page.imageinfo[0]);
  if (!FREE.test(m.license)) return console.log("REJECT licence:", m.license);
  if (!/^image\/(jpeg|png)$/.test(m.mime)) return console.log("REJECT mime:", m.mime);
  if (m.w < 780) return console.log("REJECT width:", m.w);
  const r = await get(m.thumb.replace(/^http:/, "https:"), true);
  if (r.status !== 200) return console.log("DOWNLOAD FAILED", r.status);
  fs.writeFileSync(out, r.body);
  const rec = { file: out.split(/[\\/]/).pop(), title: page.title.slice(5), license: m.license,
    author: m.author, page: m.page, bytes: r.body.length };
  console.log(JSON.stringify(rec, null, 1));
}

async function metaAll(titles, out) {
  const recs = [];
  for (const title of titles) {
    const d = await query({ action: "query", titles: title, prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: "1280" });
    const page = Object.values(d.query.pages)[0];
    if (!page || !page.imageinfo) { console.log("NOT FOUND", title); continue; }
    const m = meta(page, page.imageinfo[0]);
    recs.push(m);
    console.log(`${m.w}x${m.h} | ${m.license} | ${m.author.slice(0, 70)} | ${m.page}`);
  }
  if (out) fs.writeFileSync(out, JSON.stringify(recs, null, 1));
}

(async () => {
  const [mode, a, b] = process.argv.slice(2);
  try {
    if (mode === "search") await search(a, Number(b || 8));
    else if (mode === "grab") await grab(a, b);
    else if (mode === "meta") await metaAll(JSON.parse(fs.readFileSync(a, "utf8")), b);
    else console.log('usage: search "<query>" [n] | grab "<File:..>" "<out.jpg>" | meta <titles.json> <out.json>');
  } catch (e) { console.error("ERROR", e.message); }
})();
