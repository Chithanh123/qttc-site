#!/usr/bin/env node
/* Search YouTube for candidate videos per topic and verify via oEmbed.
 * Usage: node tools/yt_search.js
 * Writes _work/agent_out/yt_candidates.json
 */
const fs = require("fs");
const path = require("path");
const https = require("https");

const TOPICS = {
  q1: ["what is globalization explained", "is globalization reversing slowbalisation", "waves of globalization history"],
  q2: ["ITU facts and figures internet users", "digital globalization data flows explained"],
  q3: ["global inequality explained", "globalization widen inequality gap"],
  q5: ["global governance gaps explained", "why global problems need global governance"],
  q6: ["global governance without world government", "COVID-19 global cooperation WHO failure"],
  q7: ["non-state actors international relations", "multinational corporations power politics"],
  q8: ["UN definition of terrorism deadlock", "comprehensive convention against terrorism"],
  q9: ["death penalty worldwide Amnesty report", "UN moratorium death penalty resolution", "death penalty abolition explained"],
  q10: ["WTO fisheries subsidies agreement", "overfishing subsidies WTO MC12"],
  q11: ["WTO Appellate Body crisis explained", "WTO dispute settlement paralysed MPIA"],
  q12: ["TRIPS waiver COVID vaccine patents debate", "TRIPS agreement explained access to medicines", "Novartis Glivec India patent case"],
  q13: ["US withdrawal Iran nuclear deal JCPOA 2018", "treaty withdrawal international law sovereignty"],
  q14: ["vaccine nationalism COVID explained", "COVAX vaccine apartheid", "vaccine equity global cooperation"],
  q15: ["G8 Gleneagles promise Africa", "climate finance promises unmet", "COVAX funding Germany"],
  critical: ["dialectical materialism explained", "historical materialism base superstructure", "Lenin theory of state explained", "tu tuong Ho Chi Minh ve nhan quyen"],
};

function fetch(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) QTTC-builder", "Accept-Language": "en-US,en;q=0.9,vi;q=0.8" },
      timeout: 25000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 4) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(fetch(next, redirects + 1));
      }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function oembed(vid) {
  return fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${vid}&format=json`)
    .then((r) => (r.status === 200 ? JSON.parse(r.body) : null))
    .catch(() => null);
}

(async () => {
  const out = {};
  for (const [key, queries] of Object.entries(TOPICS)) {
    out[key] = [];
    for (const q of queries.slice(0, 2)) {
      const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(q) + "&sp=EgIQAQ%253D%253D"; // videos only
      try {
        const r = await fetch(url);
        const re = /videoId\\?":\\?"([\w-]{11})/g;
        const ids = [];
        let m;
        while ((m = re.exec(r.body)) && ids.length < 6) {
          if (!ids.includes(m[1])) ids.push(m[1]);
        }
        for (const vid of ids.slice(0, 4)) {
          const meta = await oembed(vid);
          if (meta) out[key].push({ vid, title: meta.title, channel: meta.author_name, query: q });
          await new Promise((r2) => setTimeout(r2, 250));
        }
      } catch (e) {
        console.error(key, q, e.message);
      }
    }
    console.log(key, out[key].length, "candidates");
  }
  const dst = path.join(__dirname, "..", "..", "_work", "agent_out", "yt_candidates.json");
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, JSON.stringify(out, null, 1));
  console.log("written", dst);
})();
