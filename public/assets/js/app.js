"use strict";
/* QTTC learner app — vanilla JS, no dependencies. */
(() => {
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const LS_KEY = "qttc-app-v1";

  const state = {
    session: null,       // {authenticated, tier, isAdmin}
    doc: null,           // content bundle (core or critical)
    supp: null,          // supplements bundle (filtered server-side)
    media: null,         // {videos, photos}
    mastered: new Set(), // question ids marked as known
    answers: {},         // quiz answer memory {qid_key: chosenIndex}
    clozeDone: {},
    matchDone: {},
  };

  const load = () => { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; } };
  const save = () => { try { localStorage.setItem(LS_KEY, JSON.stringify({
    dark: state.dark, mastered: [...state.mastered], answers: state.answers, clozeDone: state.clozeDone,
  })); } catch (e) { /* storage may be unavailable */ } };
  const persisted = load();
  state.mastered = new Set(persisted.mastered || []);
  state.answers = persisted.answers || {};
  state.clozeDone = persisted.clozeDone || {};

  /* ---------------- helpers ---------------- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

  /** runs [[text, bold, italic, href], ...] -> html */
  function runsHtml(runs) {
    if (!Array.isArray(runs)) return esc(runs || "");
    return runs.map((r) => {
      const t = esc(r[0]);
      const out = r[3] ? `<a href="${esc(r[3])}" target="_blank" rel="noopener noreferrer">${t}</a>` : t;
      if (r[1] && r[2]) return `<b><i>${out}</i></b>`;
      if (r[1]) return `<b>${out}</b>`;
      if (r[2]) return `<i>${out}</i>`;
      return out;
    }).join("").replace(/\n/g, "<br>");
  }
  const runsText = (runs) => (Array.isArray(runs) ? runs.map((r) => r[0]).join("") : String(runs || ""));

  function cheer(msg) {
    const el = $("#cheer");
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(cheer.t);
    cheer.t = setTimeout(() => el.classList.remove("on"), 3200);
  }

  function toastErr(msg) {
    cheer("⚠️ " + msg);
  }

  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  /* ---------------- API ---------------- */
  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.message || "Lỗi không xác định");
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json;
  }

  /* ---------------- gate / session ---------------- */
  function showGate(msg) {
    $("#gate").classList.remove("hidden");
    $("#app").classList.add("hidden");
    $("#gateErr").textContent = msg || "";
  }

  function showApp() {
    $("#gate").classList.add("hidden");
    $("#app").classList.remove("hidden");
  }

  async function redeem(code) {
    const btn = $("#gateBtn");
    btn.disabled = true;
    $("#gateErr").textContent = "";
    try {
      const out = await api("POST", "/api/session", { code });
      if (out.tier === "critical") { state.justUpgraded = true; }
      await boot();
    } catch (e) {
      $("#gateErr").textContent = e.message;
    } finally {
      btn.disabled = false;
      $("#gateCode").focus();
    }
  }

  /* ---------------- Critical wall modal ---------------- */
  function criticalWall() {
    const slot = $("#modalSlot");
    slot.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-card">
          <h3>🔒 Bản Phê phán (Critical) — Phân tích duy vật biện chứng</h3>
          <p>Bản <b>Phê phán (Critical)</b> hiệu đính lại toàn diện 14 câu theo phép biện chứng duy vật và kinh tế chính trị
          (cơ sở hạ tầng – kiến trúc thượng tầng, bản chất giai cấp của nhà nước, tiêu chuẩn kép đế quốc…).
          Bạn cần <b>một mã mời Critical</b> riêng để mở. Mã mời mặc định sẽ không mở được bản này.</p>
          <form id="criticalForm">
            <input id="criticalCode" type="text" autocomplete="off" spellcheck="false" placeholder="Mã mời bản Phê phán" aria-label="Mã mời bản Phê phán">
            <div class="modal-err" id="criticalErr" role="alert"></div>
            <div class="modal-actions">
              <button type="button" class="btn btn-ghost" id="criticalCancel">Để sau</button>
              <button type="submit" class="btn btn-pink" id="criticalBtn">Mở bản Phê phán</button>
            </div>
          </form>
        </div>
      </div>`;
    $("#criticalCancel").onclick = () => { slot.innerHTML = ""; };
    slot.querySelector(".modal").addEventListener("click", (e) => { if (e.target.classList.contains("modal")) slot.innerHTML = ""; });
    $("#criticalForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = $("#criticalBtn");
      btn.disabled = true;
      $("#criticalErr").textContent = "";
      try {
        const out = await api("POST", "/api/session", { code: $("#criticalCode").value.trim() });
        slot.innerHTML = "";
        if (out.tier === "critical") { state.justUpgraded = true; await boot(); cheer("🎉 Đã mở bản Phê phán — phân tích duy vật biện chứng!"); }
        else { $("#criticalErr").textContent = "Mã này không mở được bản Phê phán. Hãy kiểm tra lại."; }
      } catch (e) {
        $("#criticalErr").textContent = e.message;
      } finally {
        btn.disabled = false;
      }
    };
    $("#criticalCode").focus();
  }

  /* ---------------- media lookup ---------------- */
  function mediaFor(topics) {
    if (!state.media) return { videos: [], photos: [] };
    const has = (m) => (m.topics || []).some((t) => topics.includes(t));
    return {
      videos: state.media.videos.filter(has),
      photos: state.media.photos.filter(has),
    };
  }

  function mediaStripHtml(topics, opts = {}) {
    const { videos, photos } = mediaFor(topics);
    if (!videos.length && !photos.length) return "";
    const cards = [];
    for (const p of photos) {
      cards.push(`
        <figure class="media-card">
          <img src="/assets/img/${esc(p.file)}" alt="${esc(p.title_vi)}" loading="lazy">
          <figcaption class="mc-body">
            <div class="mc-title">📷 ${esc(p.title_vi)}</div>
            <div class="mc-cap">${esc(p.caption_vi)}</div>
            <div class="mc-meta">Ảnh: ${esc(p.author)} · <a href="${esc(p.page)}" target="_blank" rel="noopener noreferrer">${esc(p.license)}</a></div>
          </figcaption>
        </figure>`);
    }
    for (const v of videos) {
      cards.push(`
        <figure class="media-card">
          <div class="vid-thumb" data-yt="${esc(v.yt)}" title="Nhấn để phát: ${esc(v.title)}">
            <img src="https://i.ytimg.com/vi/${esc(v.yt)}/hqdefault.jpg" alt="${esc(v.title)}" loading="lazy">
          </div>
          <figcaption class="mc-body">
            <div class="mc-title">🎬 ${esc(v.title)}</div>
            <div class="mc-cap">${esc(v.note)}</div>
            <div class="mc-meta">${esc(v.channel)} · ~${v.duration_min || "?"} phút · <a href="https://www.youtube.com/watch?v=${esc(v.yt)}" target="_blank" rel="noopener noreferrer">YouTube ↗</a></div>
          </figcaption>
        </figure>`);
    }
    return `<div class="media-strip">${cards.join("")}</div>`;
  }

  function bindVideoThumbs(root) {
    $$(".vid-thumb", root).forEach((el) => {
      el.addEventListener("click", () => {
        const yt = el.dataset.yt;
        el.classList.remove("vid-thumb");
        el.innerHTML = `<div class="vid-frame"><iframe src="https://www.youtube-nocookie.com/embed/${esc(yt)}?rel=0&autoplay=1"
          title="YouTube video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
      });
    });
  }

  /* ---------------- rich content renderers ---------------- */
  function bodyBlockHtml(block) {
    if (block.h !== undefined) return `<h4>${esc(block.h)}</h4>`;
    if (block.p !== undefined) return `<p class="rich">${runsHtml(block.p)}</p>`;
    if (block.ul !== undefined) return `<ul>${block.ul.map((r) => `<li class="rich">${runsHtml(r).replace(/^(<b>)?▪\s*/, "$1")}</li>`).join("")}</ul>`;
    if (block.table !== undefined) {
      const t = block.table;
      if (!t.rows || !t.rows.length) return "";
      const [head, ...rows] = t.rows;
      return `<div class="tbl-wrap"><table><thead><tr>${head.map((cell) =>
        `<th>${cell.map((p) => `<div class="rich">${runsHtml(p)}</div>`).join("")}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell.map((p) => `<div class="rich">${runsHtml(p)}</div>`).join("")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    return "";
  }

  function plain(text) { return `<p class="rich">${esc(text)}</p>`; }

  /* ---------------- cloze drill ---------------- */
  const CLOZE_STOP_WORDS = new Set((
    "a ai ấy à ạ bởi cả các cái cho chỉ chính cũng của cùng cứ đã đang đây đó để đến điều dù được dưới do giữa khi không là lại làm lắm mà mỗi một mọi nếu như những nên này nó nữa ở hoặc rất sau sẽ theo thì trong trên từ từng tuy với vào và vẫn về vì trước bằng bị năm nào nằm khởi"
  ).split(/\s+/).map((word) => word.toLocaleLowerCase("vi")));
  const CLOZE_NOISE_WORDS = new Set((
    "trích dẫn giải thích trình bày nhấn mạnh kết hợp lựa chọn minh họa ví dụ câu hỏi học phần nội dung đánh giá nêu động bốn chặng vượt chững chia yếu sinh mốc giai đoạn trụ cột thể điểm luôn nhanh ngắn chậm trực tiếp sung"
  ).split(/\s+/).map((word) => word.toLocaleLowerCase("vi")));

  function buildCloze(text) {
    const words = text.split(/\s+/);
    const substantive = words.map((word) => {
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      const key = bare.toLocaleLowerCase("vi");
      if (/^\(?\d+[.)]?\)?$/u.test(word)) return false;
      if (/^\d[\d.,:%/\-–]*$/.test(bare)) return true;
      return (key === "hệ" || /^[\p{L}]{3,}$/u.test(bare)) && !CLOZE_STOP_WORDS.has(key);
    });
    const candidates = [];
    for (let start = 0; start < words.length; start++) {
      for (let end = start + 2; end <= Math.min(words.length, start + 6); end++) {
        const spanWords = words.slice(start, end);
        const keys = spanWords.map((word) => norm(word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")));
        const previousKey = words[start - 1] ? norm(words[start - 1].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")) : "";
        const nextKey = words[end] ? norm(words[end].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")) : "";
        const incompleteTerm = (keys[0] === "che" && previousKey === "the") ||
          (keys[0] === "qua" && previousKey === "he") ||
          (keys.at(-1) === "he" && nextKey === "qua") ||
          (keys.at(-1) === "bat" && ["binh", "doi"].includes(nextKey)) ||
          (keys.at(-1) === "binh" && keys.at(-2) === "bat") ||
          (keys.at(-1) === "doi" && keys.at(-2) === "bat" && nextKey === "xung") ||
          (keys.at(-1) === "toan" && nextKey === "cau") ||
          (keys.at(-1) === "viet" && nextKey === "nam") ||
          (keys.at(-1) === "tri" && nextKey === "toan") ||
          (keys.at(-1) === "truyen" && nextKey === "tuc") ||
          (["cong", "giao", "tac", "tan", "thay", "tho", "mang"].includes(keys.at(-1)) &&
            ({ cong: ["cu", "nghe", "bang"], giao: ["dich"], tac: ["dong"], tan: ["dung"], thay: ["the"], tho: ["hoa"], mang: ["tinh"] })[keys.at(-1)].includes(nextKey));
        const crossesSentence = spanWords.slice(0, -1).some((word) => /[.!?;:]["'’”\])}]*$/u.test(word));
        const openParens = spanWords.reduce((n, word) => n + (word.match(/[([{]/g) || []).length - (word.match(/[)\]}]/g) || []).length, 0);
        const hasNoise = spanWords.some((word, offset) => {
          const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
          const key = bare.toLocaleLowerCase("vi");
          const compoundGlue = key === "độ" && norm(spanWords[offset - 1] || "") === "toc";
          return /^\(?\d+[.)]?\)?$/u.test(word) || !bare || (!compoundGlue && CLOZE_STOP_WORDS.has(key)) || CLOZE_NOISE_WORDS.has(key) || /[\p{L}]:/u.test(word);
        });
        if (incompleteTerm || crossesSentence || openParens !== 0 || hasNoise) continue;
        const contentWords = substantive.slice(start, end).filter((isSubstantive, i) => isSubstantive && /[\p{L}]/u.test(words[start + i])).length;
        if (contentWords < 2) continue;
        const contentLength = words.slice(start, end).reduce((sum, word, i) => {
          return sum + (substantive[start + i] ? word.replace(/[^\p{L}\p{N}]/gu, "").length : 0);
        }, 0);
        const phraseWords = end - start;
        candidates.push({ start, end, score: contentWords * 8 + Math.min(contentLength, 22) - (phraseWords - contentWords) * 3 - Math.max(0, phraseWords - 5) * 8 });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.start - b.start || b.end - a.end);
    const picks = [];
    for (const candidate of candidates) {
      if (picks.length >= 3) break;
      const separated = picks.every((pick) => candidate.end + 2 <= pick.start || pick.end + 2 <= candidate.start);
      if (separated) picks.push(candidate);
    }
    if (!picks.length) return null;
    picks.sort((a, b) => a.start - b.start);
    let out = "";
    let cursor = 0;
    for (const pick of picks) {
      out += words.slice(cursor, pick.start).join(" ");
      if (out) out += " ";
      out += `⟦${words.slice(pick.start, pick.end).join(" ")}⟧`;
      cursor = pick.end;
    }
    if (cursor < words.length) out += ` ${words.slice(cursor).join(" ")}`;
    return out;
  }

  const tierKey = (qid) => `${state.session && state.session.tier === "critical" ? "critical:" : ""}${qid}`;

  function clozeHtml(qid, source, label) {
    const key = `${tierKey(qid)}:${norm(label).slice(0, 24)}`;
    const masked = buildCloze(source);
    if (!masked) return "";
    const parts = masked.split(/⟦|⟧/);
    const html = parts.map((part, i) => (i % 2
      ? `<span class="blank" data-k="${esc(key + ":" + i)}" data-t="${esc(part)}" tabindex="0" role="button">${esc(part.replace(/\S/g, "•"))}</span>`
      : esc(part))).join("");
    return `
      <div class="drill" data-cloze="${esc(key)}">
        <h5>🧩 ${esc(label)}</h5>
        <div class="cloze-line">${html}</div>
        <div class="drill-tools">
          <button class="btn btn-ghost cloze-reveal">👁 Gỡ che toàn bộ</button>
          <button class="btn btn-ghost cloze-reset">↺ Che lại</button>
        </div>
      </div>`;
  }

  /* ---------------- question card ---------------- */
  function questionHtml(q, idx) {
    const topics = [q.id];
    const supp = state.supp && state.supp[q.id];
    const done = state.mastered.has(q.id);
    const part = state.doc.parts && q.part && state.doc.parts[q.part];

    const thesis = `
      <div class="lead">
        ${plain(q.thesis)}
        <button class="btn btn-ghost thesis-rehearse" data-q="${q.id}" style="margin-top:6px">🎙 Bấm giờ 30 giây tự nói</button>
        <div class="sp-timer hidden" data-t30="${q.id}" style="font-size:1.4rem">0:30</div>
      </div>`;

    const mapHtml = q.map && q.map.length ? `
      <div class="smap">
        <ol class="smap-list">${q.map.map((m) => `<li class="rich">${esc(m)}</li>`).join("")}</ol>
        <div class="smap-player hidden">
          <div class="sp-step"></div>
          <div class="sp-nav">
            <button class="btn btn-ghost sp-prev">← Ý trước</button>
            <button class="btn btn-violet sp-timer-btn">▶ Tập ý này (45s)</button>
            <span class="sp-timer hidden"></span>
            <button class="btn btn-ghost sp-next">Ý sau →</button>
            <span class="sp-count"></span>
          </div>
          <div class="sp-bar"><i></i></div>
        </div>
        <div class="smap-tools">
          <button class="btn btn-violet smap-open">🎬 Vào chế độ tập nói</button>
        </div>
      </div>` : "";

    const bodyHtml = (q.body || []).map(bodyBlockHtml).join("");

    const conclusion = q.conclusion ? `<div class="closing"><div class="kicker" style="color:#FFE9F5">✔ Câu chốt kết luận</div>${plain(q.conclusion)}</div>` : "";

    const followups = q.followups && q.followups.length ? `
      <div class="qa">
        <div class="qa-hint">💡 Tự trả lời thành tiếng trước, rồi bấm vào từng câu để mở gợi ý phản biện.</div>
        ${q.followups.map((fu, i) => `
          <div class="qa-item">
            <div class="qq" tabindex="0" role="button" aria-expanded="false">Hỏi ${i + 1}: ${esc(fu.q)}</div>
            <div class="aa rich">${esc(fu.a)}</div>
          </div>`).join("")}
      </div>` : "";

    const note = q.note ? `<div class="note">${plain(q.note)}</div>` : "";

    const media = mediaStripHtml(topics);
    const clozes = clozeHtml(q.id, q.thesis, "Luận điểm mở đầu")
      + (q.map || []).map((m, i) => clozeHtml(q.id, m, `Ý ${i + 1} của sơ đồ nói`)).join("");
    const suppHtml = supp ? supplementHtml(q.id, supp) : "";
    const practice = [suppHtml, clozes ? `<div class="drill-group"><div class="drill-hint">🧩 Che từ khóa — tự nhẩm lại rồi bấm từng ô để kiểm tra.</div>${clozes}</div>` : ""].join("");

    // numbered learning path; media is step 1 only when this question has some
    let step = 0;
    const label = (text) => `<div class="step-label"><span class="sn">${(step += 1)}</span>${text}</div>`;
    const steps = [
      media ? `${label("Hình ảnh & video thực tế minh họa")}${media}` : "",
      `${label("Luận điểm mở đầu — chốt trong 30 giây")}${thesis}`,
      mapHtml ? `${label("Sơ đồ ý nói nhanh (Speaking Map)")}${mapHtml}` : "",
      `${label("Triển khai cơ chế và bằng chứng")}<div class="body-flow">${bodyHtml}</div>`,
      `${label("Câu chốt và câu hỏi phụ phản biện")}${conclusion}${followups}${note}`,
    ].join("");

    return `
      <article class="card q-card reveal" id="${q.id}" data-num="${q.num}">
        <div class="q-head">
          <span class="q-tag">Câu ${q.num}</span>
          ${part ? `<span class="chip">Phần ${q.part}</span>` : ""}
          <label class="track ${done ? "done" : ""}"><input type="checkbox" class="trk" data-q="${q.id}" ${done ? "checked" : ""}> Đã thuộc</label>
        </div>
        <h3>${esc(q.card.kicker)}</h3>
        <p class="q-prompt">${esc(q.card.prompt || "")}</p>
        ${steps}
        ${practice ? `<div class="practice-head">🎯 Luyện tập — kiểm tra mức độ nhớ</div>${practice}` : ""}
      </article>`;
  }

  /* ---------------- supplements (quiz / timeline / numbers / match / concepts) ---------------- */
  function supplementHtml(qid, supp) {
    let html = "";
    if (supp.quiz && supp.quiz.length) html += quizHtml(qid, supp.quiz);
    if (supp.timeline && supp.timeline.length) html += timelineHtml(qid, supp.timeline);
    if (supp.numbers && supp.numbers.length) html += numbersHtml(qid, supp.numbers);
    if (supp.concepts && supp.concepts.length) html += conceptsHtml(qid, supp.concepts);
    return html;
  }

  function quizHtml(qid, quiz) {
    const tqid = tierKey(qid);
    const items = quiz.map((item, i) => {
      const key = `${tqid}:${i}`;
      const chosen = state.answers[key];
      const answered = chosen !== undefined;
      const opts = item.options.map((opt, oi) => {
        let cls = "";
        if (answered) {
          if (oi === item.answer) cls = "correct";
          else if (oi === chosen) cls = "wrong";
        }
        return `<button class="quiz-opt ${cls}" data-k="${esc(key)}" data-i="${oi}" ${answered ? "disabled" : ""}>${String.fromCharCode(65 + oi)}. ${esc(opt)}</button>`;
      }).join("");
      const why = answered ? `<div class="quiz-why">${esc(item.why)}<span class="ev">📖 Dẫn chứng: ${esc(item.evidence.replace(/\*/g, ""))}</span></div>` : "";
      return `<div class="quiz-item" data-qi="${i}"><div class="quiz-q">${i + 1}. ${esc(item.q)}</div><div class="quiz-opts">${opts}</div>${why}</div>`;
    }).join("");
    const correct = quiz.filter((item, i) => state.answers[`${tqid}:${i}`] === item.answer).length;
    const answeredCount = quiz.filter((item, i) => state.answers[`${tqid}:${i}`] !== undefined).length;
    return `
      <div class="quiz" data-quiz="${esc(qid)}">
        <h4 style="margin-top:0">🧠 Trắc nghiệm nhanh <span class="quiz-score" data-score>${answeredCount ? `${correct}/${quiz.length} đúng` : `${quiz.length} câu`}</span></h4>
        ${items}
        <button class="btn btn-ghost quiz-reset" data-q="${esc(qid)}" style="margin-top:12px">↺ Làm lại</button>
      </div>`;
  }

  function timelineHtml(qid, events) {
    return `
      <div class="card" style="padding:18px 20px" data-timeline="${esc(qid)}" data-events="${esc(JSON.stringify(events))}">
        <h4 style="margin-top:0">📆 Dòng thời gian — bấm từng mốc</h4>
        <div class="tl">
          ${events.map((e, i) => `
            <div class="tl-item" data-i="${i}" tabindex="0" role="button">
              <div class="tl-dot">${i + 1}</div>
              <div class="tl-year">${esc(e.year)}${e.month ? `·${esc(String(e.month).padStart(2, "0"))}` : ""}</div>
              <div class="tl-label">${esc(e.label)}</div>
            </div>`).join("")}
        </div>
        <div class="tl-detail">${esc(events[0].event)}</div>
        <div class="progress-legend" style="font-style:italic">Dẫn chứng: ${esc(events[0].evidence.replace(/\*/g, ""))}</div>
      </div>`;
  }

  function numbersHtml(qid, nums) {
    return `
      <div class="nums" data-nums="${esc(qid)}">
        ${nums.map((n, i) => `
          <div class="num-card" tabindex="0" role="button" aria-label="Số liệu ${esc(n.value)}">
            <div class="nc">
              <div class="num-face num-front"><div class="nv">${esc(n.value)}</div><div class="nh">Bấm để xem ý nghĩa</div></div>
              <div class="num-face num-back"><b>${esc(n.value)}</b><br>${esc(n.meaning)}<br><i style="font-size:.66rem">📖 ${esc(n.evidence.replace(/\*/g, ""))}</i></div>
            </div>
          </div>`).join("")}
      </div>`;
  }

  function conceptsHtml(qid, concepts) {
    return `
      <div class="concepts" data-concepts="${esc(qid)}">
        ${concepts.map((c) => `
          <div class="concept" tabindex="0" role="button">
            <div class="cc">
              <div class="cf c-front">${esc(c.term)}<div style="font-size:.62rem;font-weight:600;margin-top:6px">bấm lật định nghĩa</div></div>
              <div class="cf c-back">${esc(c.def)}<br><b>📖</b> <i>${esc(c.evidence.replace(/\*/g, ""))}</i></div>
            </div>
          </div>`).join("")}
      </div>`;
  }

  /* ---------------- match game ---------------- */
  function matchGameHtml(set, setIdx) {
    const left = set.pairs.map((p, i) => ({ text: p.left, i }));
    const right = set.pairs.map((p, i) => ({ text: p.right, i }))
      .map((v) => ({ v, r: Math.sin((setIdx + 1) * 97 + v.i * 31) }))
      .sort((a, b) => a.r - b.r).map((x) => x.v);
    return `
      <div class="card" style="padding:18px 20px" data-match="${setIdx}">
        <h4 style="margin-top:0">🔗 ${esc(set.title)}</h4>
        <div class="match">
          <div class="match-col">${left.map((x) => `<button class="match-pill" data-side="L" data-i="${x.i}">${esc(x.text)}</button>`).join("")}</div>
          <div class="match-col">${right.map((x) => `<button class="match-pill" data-side="R" data-i="${x.i}">${esc(x.text)}</button>`).join("")}</div>
        </div>
        <div class="match-status">Chọn một ô bên trái rồi một ô bên phải để nối cặp.</div>
        <div class="drill-tools"><button class="btn btn-ghost match-reset">↺ Chơi lại</button></div>
      </div>`;
  }

  /* ---------------- appendix ---------------- */
  function appendixHtml(app) {
    if (!app || !app.sections || !app.sections.length) return "";
    return `
      <span class="kicker">Phụ lục</span>
      <h2 class="sec">${esc((app.kicker || "Phụ lục ôn tập nhanh").replace(/PHỤ LỤC\s*\|?\s*/i, ""))}</h2>
      <div class="rule"></div>
      ${app.prompt ? `<p class="sec-intro">${esc(app.prompt)}</p>` : ""}
      ${app.sections.map((s) => `
        <div class="card">
          <h4 style="margin-top:0">${esc(s.title)}</h4>
          ${s.table ? bodyBlockHtml({ table: s.table }) : ""}
        </div>`).join("")}`;
  }

  /* ---------------- render app ---------------- */
  function renderDoc() {
    const d = state.doc;
    const isCritical = state.session.tier === "critical";
    document.body.classList.toggle("tier-critical", isCritical);

    // cover
    $("#coverTitle").textContent = d.title;
    $("#coverSub").textContent = d.subtitle + " — " + d.tagline;
    $("#coverBadges").innerHTML = (isCritical
      ? ["Bản Phê phán · Duy vật biện chứng", "Thi vấn đáp · 3–5 phút/câu", `${d.questions.length} câu hỏi trọng tâm`]
      : ["Thi vấn đáp · 3–5 phút/câu", `${d.questions.length} câu hỏi trọng tâm`, "5 nghiên cứu tình huống"]
    ).map((b) => `<span class="badge">${esc(b)}</span>`).join("");

    // tier chip
    const chip = $("#tierChip");
    chip.textContent = isCritical ? "🔓 Bản Phê phán (Critical)" : "🔓 Đã mở khóa";
    chip.classList.toggle("tier-critical", isCritical);

    // top nav
    const nav = [
      ["#intro", "Mở đầu"], ["#strategy", "Chiến lược"], ["#quickref", "Tra cứu"], ["#tools", "Phòng thi"],
      ["#part1", "Phần I"], ["#part2", "Phần II"], ["#part3", "Phần III"], ["#appendix", "Phụ lục"], ["#practice", "Trò chơi"],
    ];
    $("#topNav").innerHTML = nav.map(([href, label]) => `<a href="${href}">${label}</a>`).join("");

    // stats
    $("#statStrip").innerHTML = [
      { n: d.questions.length, l: "Câu hỏi trọng tâm" },
      { n: 5, l: "Nghiên cứu tình huống" },
      { n: 5, l: "Khoảng trống quản trị" },
      isCritical ? { n: "Critical", l: "Bản Phê phán" } : { n: "3–5 phút", l: "Thời lượng mỗi câu" },
    ].map((s) => `<div class="stat"><div class="n">${esc(String(s.n))}</div><div class="l">${esc(s.l)}</div></div>`).join("");

    // info cards
    $("#infoCards").innerHTML = `<div class="tools">${d.info.map((x) => `
      <div class="card" style="margin:0"><h4 style="margin-top:0">${esc(x.label)}</h4><div class="rich">${esc(x.text)}</div></div>`).join("")}</div>`;

    // criteria
    $("#criteriaCard").innerHTML = `<h4 style="margin-top:0">${esc(d.criteria.title)}</h4><ol>
      ${d.criteria.items.map((it) => `<li class="rich" style="margin:8px 0">${it.lead ? `<b>${esc(it.lead)}:</b> ` : ""}${esc(it.text)}</li>`).join("")}</ol>`;

    // strategy
    $("#strategySteps").innerHTML = d.strategy.map((s) => `
      <div class="card reveal" style="display:flex;gap:16px;align-items:flex-start">
        <div style="flex:0 0 40px;height:40px;border-radius:50%;background:linear-gradient(135deg,var(--pink),var(--pink-dark));color:#fff;display:flex;align-items:center;justify-content:center;font-family:'Baloo 2';font-weight:800;font-size:1.1rem">${s.n}</div>
        <div><b>${esc(s.title)}</b><div class="rich" style="color:var(--muted);font-size:.92rem">${esc(s.text)}</div></div>
      </div>`).join("");

    // propositions
    $("#propositions").innerHTML = `<h4 style="margin-top:0">${esc(d.propositions.title)}</h4><ol>
      ${d.propositions.items.map((it) => `<li class="rich" style="margin:8px 0">${it.lead ? `<b>${esc(it.lead)}:</b> ` : ""}${esc(it.text)}</li>`).join("")}</ol>`;

    // quickref
    $("#qTableBody").innerHTML = d.quickref.map((r) => {
      const num = (r.num || "").match(/\d+/);
      const qid = num ? "q" + num[0] : "";
      const mastered = qid && state.mastered.has(qid);
      return `<tr data-search="${esc(norm(r.num + " " + r.focus + " " + r.case))}" class="${mastered ? "mastered" : ""}">
        <td><b>${esc(r.num)}</b></td><td>${esc(r.focus)}</td><td>${esc(r.case)}</td></tr>`;
    }).join("");

    // Critical banner
    $("#criticalBannerSlot").innerHTML = isCritical ? `
      <div class="critical-banner reveal" id="part-critical">
        <div class="critical-gate-teaser">
          <div>
            <h3>⚖️ Bản Phê phán (Critical) đã mở — Phân tích duy vật biện chứng</h3>
            <div class="rich">Toàn bộ 14 câu bên dưới là nội dung phân tích phê phán: mỗi câu được đọc lại qua <b>cơ sở hạ tầng – kiến trúc thượng tầng</b>,
            <b>bản chất giai cấp của nhà nước</b> và <b>tiêu chuẩn kép của chủ nghĩa đế quốc</b>, kèm flashcard khái niệm riêng.</div>
          </div>
        </div>
        ${mediaStripHtml(["critical"])}
      </div>` : "";

    // part dividers + questions
    const partsHtml = ["I", "II", "III"].map((k, i) => {
      const p = d.parts[k];
      const qs = d.questions.filter((q) => q.part === k);
      return `<div class="part reveal" id="part${i + 1}">
        <span class="kicker">Phần ${k}</span>
        <h2>${esc(p.title)}</h2>
        <p>${esc(p.desc)}</p>
      </div>` + qs.map((q) => questionHtml(q, i)).join("");
    }).join("");
    $("#questions").innerHTML = partsHtml;

    // appendix
    $("#appendix").innerHTML = appendixHtml(d.appendix);

    // games (match pairs)
    const matchSets = (state.supp && state.supp.match_pairs) || [];
    $("#games").innerHTML = matchSets.length
      ? matchSets.map((s, i) => matchGameHtml(s, i)).join("")
      : `<div class="card"><b>Trò chơi nối cặp sẽ xuất hiện ở đây.</b><div class="rich" style="color:var(--muted)">Hiện chưa có bộ nối cặp nào được tạo cho bản này.</div></div>`;

    // footer
    $("#docFoot").innerHTML = `
      Tài liệu ôn tập vấn đáp · Quản trị Toàn cầu (IR.032.03) · Bộ câu hỏi QTTC-CK<br>
      Nội dung gốc: bản hiệu đính của học phần · Trang này tôn trọng bản quyền: ảnh theo giấy phép mở (CC BY/CC BY-SA/PD), video nhúng từ YouTube của chủ sở hữu.
      ${state.session.isAdmin ? '<br><a href="/admin">→ Trang quản trị</a>' : ""}`;

    bindAll();
    updateProgressChip();
    requestAnimationFrame(observeReveals);
  }

  /* ---------------- interactivity ---------------- */
  function observeReveals() {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08 });
    $$(".reveal").forEach((el) => io.observe(el));
  }

  function updateProgressChip() {
    const total = state.doc ? state.doc.questions.length : 14;
    $("#progressChip").textContent = `${state.mastered.size}/${total} đã thuộc`;
    $$("tr[data-search]").forEach((tr) => {
      const m = tr.querySelector("td b").textContent.match(/\d+/);
      tr.classList.toggle("mastered", !!(m && state.mastered.has("q" + m[0])));
    });
  }

  function bindAll() {
    bindVideoThumbs(document);

    // mastered checkboxes
    $$(".trk").forEach((c) => {
      if (c.dataset.bound) return; c.dataset.bound = "1";
      c.addEventListener("change", () => {
        const qid = c.dataset.q;
        if (c.checked) state.mastered.add(qid); else state.mastered.delete(qid);
        c.closest(".track").classList.toggle("done", c.checked);
        save();
        updateProgressChip();
        if (c.checked) {
          cheer(state.mastered.size === state.doc.questions.length
            ? "🎉 Xuất sắc! Bạn đã thuộc cả 14 câu!" : `✨ ${state.mastered.size}/${state.doc.questions.length} câu đã thuộc — tiếp tục nào!`);
        }
      });
    });

    // Q&A self-test
    $$(".qa-item .qq").forEach((q) => {
      if (q.dataset.bound) return; q.dataset.bound = "1";
      const toggle = () => {
        const item = q.closest(".qa-item");
        item.classList.toggle("show");
        q.setAttribute("aria-expanded", item.classList.contains("show"));
      };
      q.addEventListener("click", toggle);
      q.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });

    // thesis 30s rehearse
    $$(".thesis-rehearse").forEach((btn) => {
      if (btn.dataset.bound) return; btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        const t30 = $(`[data-t30="${btn.dataset.q}"]`);
        t30.classList.remove("hidden");
        startCountdown(t30, 30, () => { t30.classList.add("over"); t30.textContent = "Hết giờ!"; });
      });
    });

    // speaking-map player
    $$(".smap").forEach((box) => {
      if (box.dataset.bound) return; box.dataset.bound = "1";
      const list = $(".smap-list", box), player = $(".smap-player", box);
      const stepEl = $(".sp-step", box), count = $(".sp-count", box);
      const items = $$(".smap-list li", box);
      let i = 0;
      const show = (n) => {
        i = Math.max(0, Math.min(items.length - 1, n));
        stepEl.innerHTML = `<b>Ý ${i + 1}/${items.length}:</b> ${esc(items[i].textContent)}`;
        count.textContent = `Ý ${i + 1}/${items.length}`;
        $(".sp-bar i", player).style.width = `${((i + 1) / items.length) * 100}%`;
      };
      $(".smap-open", box).addEventListener("click", () => {
        list.classList.add("hidden");
        player.classList.remove("hidden");
        show(0);
        player.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      $(".sp-prev", box).addEventListener("click", () => show(i - 1));
      $(".sp-next", box).addEventListener("click", () => show(i + 1));
      $(".sp-timer-btn", box).addEventListener("click", (e) => {
        const t = $(".sp-timer", box);
        t.classList.remove("hidden", "over");
        startCountdown(t, 45, () => { t.classList.add("over"); t.textContent = "Hết giờ!"; });
        e.target.textContent = "▶ Tập lại (45s)";
      });
    });

    // cloze
    $$(".drill").forEach((d) => {
      if (d.dataset.bound) return; d.dataset.bound = "1";
      const blanks = $$(".blank", d);
      const setBlank = (b, revealed) => {
        b.classList.toggle("revealed", revealed);
        b.textContent = revealed ? b.dataset.t : b.dataset.t.replace(/\S/g, "•");
        if (revealed) state.clozeDone[b.dataset.k] = true;
        else delete state.clozeDone[b.dataset.k];
      };
      blanks.forEach((b) => {
        const toggle = () => {
          setBlank(b, !b.classList.contains("revealed"));
          save();
        };
        b.addEventListener("click", toggle);
        b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
        if (state.clozeDone[b.dataset.k]) setBlank(b, true);
      });
      $(".cloze-reveal", d).addEventListener("click", () => { blanks.forEach((b) => setBlank(b, true)); save(); });
      $(".cloze-reset", d).addEventListener("click", () => { blanks.forEach((b) => setBlank(b, false)); save(); });
    });

    // quiz
    $$(".quiz").forEach((box) => {
      if (box.dataset.bound) return; box.dataset.bound = "1";
      const qid = box.dataset.quiz;
      const prefix = tierKey(qid) + ":";
      box.addEventListener("click", (e) => {
        const opt = e.target.closest(".quiz-opt");
        if (!opt || opt.disabled) return;
        const key = opt.dataset.k, chosen = Number(opt.dataset.i);
        state.answers[key] = chosen;
        save();
        rerenderQuiz(qid);
      });
      $(".quiz-reset", box).addEventListener("click", () => {
        Object.keys(state.answers).forEach((k) => { if (k.startsWith(prefix)) delete state.answers[k]; });
        save();
        rerenderQuiz(qid);
      });
    });

    // timeline
    $$("[data-timeline]").forEach((box) => {
      if (box.dataset.bound) return; box.dataset.bound = "1";
      const items = $$(".tl-item", box);
      const detail = $(".tl-detail", box);
      const legend = $(".progress-legend", box);
      const events = JSON.parse(box.getAttribute("data-events") || "null");
      items.forEach((it) => {
        it.addEventListener("click", () => {
          items.forEach((x) => x.classList.remove("on"));
          it.classList.add("on");
          // event text stored in dataset at render time
          const ev = JSON.parse(it.closest("[data-timeline]").dataset.events)[Number(it.dataset.i)];
          detail.textContent = ev.event;
          legend.textContent = "Dẫn chứng: " + ev.evidence.replace(/\*/g, "");
        });
        it.addEventListener("keydown", (e) => { if (e.key === "Enter") it.click(); });
      });
      items[0] && items[0].classList.add("on");
    });

    // numbers flip
    $$(".num-card").forEach((c) => {
      if (c.dataset.bound) return; c.dataset.bound = "1";
      const flip = () => c.classList.toggle("flipped");
      c.addEventListener("click", flip);
      c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
    });
    $$(".concept").forEach((c) => {
      if (c.dataset.bound) return; c.dataset.bound = "1";
      const flip = () => c.classList.toggle("flipped");
      c.addEventListener("click", flip);
      c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
    });

    // match game
    $$("[data-match]").forEach((box) => {
      if (box.dataset.bound) return; box.dataset.bound = "1";
      let selL = null;
      let matched = 0;
      const pairs = (state.supp.match_pairs[Number(box.dataset.match)]).pairs.length;
      box.addEventListener("click", (e) => {
        const pill = e.target.closest(".match-pill");
        if (!pill || pill.classList.contains("ok")) return;
        const side = pill.dataset.side;
        const status = $(".match-status", box);
        if (side === "L") {
          $$(".match-pill", box).forEach((p) => { if (p.dataset.side === "L") p.classList.remove("sel"); });
          pill.classList.add("sel");
          selL = pill;
          return;
        }
        if (!selL) { status.textContent = "Chọn một ô bên trái trước nhé."; return; }
        if (selL.dataset.i === pill.dataset.i) {
          selL.classList.add("ok"); pill.classList.add("ok");
          selL.classList.remove("sel");
          matched += 1;
          status.textContent = matched === pairs ? "🎉 Chính xác hết! Nối cặp hoàn thành." : `✓ Đúng! (${matched}/${pairs})`;
          selL = null;
        } else {
          pill.classList.add("bad");
          status.textContent = "✗ Chưa đúng — thử lại.";
          setTimeout(() => pill.classList.remove("bad"), 350);
        }
      });
      $(".match-reset", box).addEventListener("click", () => {
        // simplest: rerender this card
        const idx = Number(box.dataset.match);
        const tmp = document.createElement("div");
        tmp.innerHTML = matchGameHtml(state.supp.match_pairs[idx], idx);
        box.replaceWith(tmp.firstElementChild);
        bindAll();
      });
    });

    // search filter
    const qf = $("#qFilter");
    qf.oninput = () => {
      const v = norm(qf.value.trim());
      let n = 0;
      $$("tr[data-search]").forEach((tr) => {
        const ok = !v || tr.dataset.search.includes(v);
        tr.style.display = ok ? "" : "none";
        if (ok) n += 1;
      });
      $("#noRes").style.display = n ? "none" : "block";
    };
    qf.onkeydown = (e) => { if (e.key === "Escape") { qf.value = ""; qf.dispatchEvent(new Event("input")); } };

    // random question
    $("#rndBtn").onclick = pickRandom;
    $("#fRnd").onclick = pickRandom;

    // Critical button
    const criticalOpen = $("#criticalOpenBtn");
    if (criticalOpen) criticalOpen.onclick = criticalWall;

    // nav spy
    spyLinks();
  }

  function rerenderQuiz(qid) {
    const supp = state.supp[qid];
    const box = $(`[data-quiz="${qid}"]`);
    if (!box) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = quizHtml(qid, supp.quiz);
    box.replaceWith(tmp.firstElementChild);
    bindAll();
    const correct = supp.quiz.filter((item, i) => state.answers[`${qid}:${i}`] === item.answer).length;
    if (Object.keys(state.answers).some((k) => k.startsWith(qid + ":"))) {
      // gentle feedback without spamming
    }
  }

  function pickRandom() {
    const pool = state.doc.questions.filter((q) => q.id !== pickRandom.last);
    let candidates = $("#onlyNew").checked ? pool.filter((q) => !state.mastered.has(q.id)) : pool;
    if (!candidates.length) candidates = pool;
    if (!candidates.length) candidates = state.doc.questions;
    const q = candidates[Math.floor(Math.random() * candidates.length)];
    pickRandom.last = q.id;
    const card = document.getElementById(q.id);
    card.scrollIntoView({ behavior: "smooth", block: "start" });
    card.classList.add("reveal", "in");
    $("#rndOut").innerHTML = `Câu được chọn: <b>Câu ${q.num} — ${esc(q.card.kicker)}</b><br>Bật đồng hồ và trình bày nhé!`;
    if ($("#autoStart").checked) { setTimer(timer.total); startTimer(); }
  }

  function spyLinks() {
    const links = $$("#topNav a");
    const spy = () => {
      let cur = null;
      links.forEach((a) => {
        const sec = $(a.getAttribute("href"));
        if (sec && sec.getBoundingClientRect().top <= 140) cur = a;
      });
      links.forEach((a) => a.classList.toggle("act", a === cur));
      $("#topBtn").classList.toggle("on", scrollY > 700);
    };
    if (!spyLinks.done) { addEventListener("scroll", spy, { passive: true }); spyLinks.done = true; }
    spy();
  }

  /* ---------------- countdown utilities ---------------- */
  function startCountdown(el, seconds, onEnd) {
    if (el._int) clearInterval(el._int);
    let left = seconds;
    el.textContent = fmt(left);
    el._int = setInterval(() => {
      left -= 1;
      if (left <= 0) { clearInterval(el._int); el._int = null; onEnd && onEnd(); return; }
      el.textContent = fmt(left);
    }, 1000);
  }

  /* ---------------- timer tool ---------------- */
  const timer = { total: 240, left: 240, int: null };
  function renderTimer() {
    const disp = $("#tmrDisplay");
    disp.textContent = timer.left <= 0 && !timer.int ? "Hết giờ!" : fmt(timer.left);
    disp.classList.toggle("warn", timer.int && timer.left <= 60);
    $("#tmrBar").style.width = `${(timer.left / timer.total) * 100}%`;
  }
  function setTimer(t) {
    timer.total = t; timer.left = t;
    $$(".t-presets button").forEach((b) => b.classList.toggle("on", Number(b.dataset.t) === t));
    renderTimer();
  }
  function startTimer() {
    if (timer.int) return;
    if (timer.left <= 0) timer.left = timer.total;
    timer.int = setInterval(() => {
      timer.left -= 1;
      renderTimer();
      if (timer.left <= 0) {
        clearInterval(timer.int); timer.int = null;
        $("#tmrDisplay").classList.add("over");
        $("#tmrDisplay").textContent = "Hết giờ!";
        cheer("⏰ Hết giờ! Bạn vừa trình bày xong một câu — đối chiếu đáp án ngay nhé.");
      }
    }, 1000);
    renderTimer();
  }

  /* ---------------- theme ---------------- */
  function applyTheme(dark) {
    state.dark = dark;
    document.body.classList.toggle("dark", dark);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    $("#themeBtn").textContent = dark ? "☀️" : "🌙";
    save();
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    const sess = await api("GET", "/api/session").catch(() => null);
    if (!sess || !sess.authenticated) { showGate(""); return; }
    state.session = sess;
    const bundleName = sess.tier === "critical" ? "critical" : "core";
    const [doc, supp, media] = await Promise.all([
      api("GET", `/api/content/${bundleName}`),
      api("GET", "/api/content/supplements").catch(() => ({})),
      api("GET", "/api/media").catch(() => ({ videos: [], photos: [] })),
    ]);
    state.doc = doc;
    const bucket = (supp && (supp[sess.tier] || supp.core)) || {};
    state.supp = Object.assign({}, bucket.questions || {}, { match_pairs: bucket.match_pairs || [] });
    state.media = media;
    showApp();
    renderDoc();
    if (state.justUpgraded) { state.justUpgraded = false; }
  }

  function init() {
    applyTheme(persisted.dark != null ? persisted.dark : matchMedia("(prefers-color-scheme: dark)").matches);
    $("#themeBtn").addEventListener("click", () => applyTheme(!document.body.classList.contains("dark")));
    $("#logoutBtn").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await api("DELETE", "/api/session");
        location.replace("/");
      } catch (e) {
        button.disabled = false;
        toastErr(`Không thể đăng xuất: ${e.message}`);
      }
    });
    $("#topBtn").addEventListener("click", () => scrollTo({ top: 0, behavior: "smooth" }));
    $("#coverCta").addEventListener("click", () => $("#quickref").scrollIntoView({ behavior: "smooth" }));

    $("#gateForm").addEventListener("submit", (e) => {
      e.preventDefault();
      redeem($("#gateCode").value.trim());
    });

    // timer controls
    $("#tStart").addEventListener("click", startTimer);
    $("#tPause").addEventListener("click", () => { clearInterval(timer.int); timer.int = null; renderTimer(); });
    $("#tReset").addEventListener("click", () => { clearInterval(timer.int); timer.int = null; setTimer(timer.total); });
    $$(".t-presets button").forEach((b) => b.addEventListener("click", () => { clearInterval(timer.int); timer.int = null; setTimer(Number(b.dataset.t)); }));
    setTimer(240);
    // race viz
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting) {
          $("#raceFast").style.width = "96%";
          $("#raceSlow").style.width = "34%";
          io.disconnect();
        }
      });
    }, { threshold: 0.4 });
    io.observe($("#raceViz"));

    boot();
  }

  init();
})();
