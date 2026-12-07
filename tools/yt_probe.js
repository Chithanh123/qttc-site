#!/usr/bin/env node
/* YouTube helpers for curating embeds (all results verified via oEmbed).
 *   node tools/yt_probe.js search "<query>" [n]
 *   node tools/yt_probe.js info <videoId> [<videoId> ...]
 */
const https = require("https");

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
      },
      timeout: 25000,
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

const oembed = (id) => get(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`)
  .then((r) => (r.status === 200 ? JSON.parse(r.body) : null)).catch(() => null);

async function duration(id) {
  try {
    const r = await get(`https://www.youtube.com/watch?v=${id}`);
    const m = r.body.match(/lengthSeconds\\?":\\?"(\d+)/);
    return m ? Number(m[1]) : null;
  } catch (e) { return null; }
}

async function info(id) {
  const [meta, dur] = await Promise.all([oembed(id), duration(id)]);
  if (!meta) return console.log(`${id}  UNAVAILABLE`);
  console.log(`${id}  ${Math.round((dur || 0) / 60)}m${String((dur || 0) % 60).padStart(2, "0")}s  ${meta.title}  —  ${meta.author_name}`);
}

(async () => {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "search") {
    const n = Number(rest[1] || 8);
    const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(rest[0]);
    const r = await get(url);
    const re = /videoId\\?":\\?"([\w-]{11})/g;
    const ids = [];
    let m;
    while ((m = re.exec(r.body)) && ids.length < n) if (!ids.includes(m[1])) ids.push(m[1]);
    for (const id of ids) {
      await info(id);
      await new Promise((r2) => setTimeout(r2, 200));
    }
  } else if (mode === "info") {
    for (const id of rest) await info(id);
  } else {
    console.log("usage: search <query> [n] | info <id...>");
  }
})();
