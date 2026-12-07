"use strict";
/* QTTC admin panel — vanilla JS. */
(() => {
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const LS = "qttc-admin-theme";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function toast(msg, isErr) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.toggle("err", !!isErr);
    t.classList.add("on");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove("on"), 3200);
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(json.message || "Lỗi không xác định");
      e.status = res.status;
      e.code = json.error;
      throw e;
    }
    return json;
  }

  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "—");
  const stLabel = { active: "Đang hoạt động", exhausted: "Hết lượt", expired: "Quá hạn", revoked: "Đã thu hồi" };

  /* ---------- theme ---------- */
  function applyTheme(dark) {
    document.body.classList.toggle("dark", dark);
    $("#themeBtn").textContent = dark ? "☀️" : "🌙";
    try { localStorage.setItem(LS, dark ? "1" : "0"); } catch (e) { /* ignore */ }
  }
  applyTheme((localStorage.getItem(LS) || "0") === "1" || matchMedia("(prefers-color-scheme: dark)").matches);
  $("#themeBtn").addEventListener("click", () => applyTheme(!document.body.classList.contains("dark")));

  /* ---------- login ---------- */
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginErr").textContent = "";
    try {
      await api("POST", "/api/admin/login", { password: $("#adminPw").value });
      await showPanel();
    } catch (err) {
      $("#loginErr").textContent = err.message;
    }
  });

  $("#logoutBtn").addEventListener("click", async () => {
    await api("POST", "/api/admin/logout", {}).catch(() => {});
    location.reload();
  });

  /* ---------- panel ---------- */
  async function showPanel() {
    $("#loginCard").classList.add("hidden");
    $("#panel").classList.remove("hidden");
    $("#logoutBtn").classList.remove("hidden");
    $("#sessChip").textContent = "🔓 Đã đăng nhập";
    await Promise.all([loadOverview(), loadCodes()]);
  }

  async function loadOverview() {
    const ov = await api("GET", "/api/admin/overview");
    const cards = [
      { n: ov.codes.total, l: "Tổng số mã" },
      { n: ov.codes.core, l: "Mã mặc định" },
      { n: ov.codes.critical, l: "Mã Critical" },
      { n: ov.codes.active, l: "Còn hiệu lực" },
      { n: ov.codes.exhausted, l: "Hết lượt" },
      { n: ov.sessions.active, l: "Phiên đang mở" },
      { n: ov.codes.revoked, l: "Đã thu hồi" },
    ];
    $("#ovCards").innerHTML = cards.map((c) =>
      `<div class="ov-card"><div class="n">${esc(c.n)}</div><div class="l">${esc(c.l)}</div></div>`).join("");
    const max = Math.max(1, ...ov.redemptions.map((d) => Math.max(d.redemptions, d.failed)));
    $("#spark").innerHTML = ov.redemptions.map((d) =>
      `<i title="${d.day}: ${d.redemptions} kích hoạt, ${d.failed} nhập sai" style="height:${Math.round((d.redemptions / max) * 100)}%"></i>` +
      `<i class="f" title="${d.day}: ${d.failed} nhập sai" style="height:${Math.round((d.failed / max) * 100)}%"></i>`).join("");
    $("#sparkCap").innerHTML = `<span>${esc(ov.redemptions[0].day)}</span><span>${esc(ov.redemptions[ov.redemptions.length - 1].day)}</span>`;
    $("#sessInfo").textContent = `${ov.sessions.active} phiên (Mặc định: ${ov.sessions.core}, Critical: ${ov.sessions.critical}) — mỗi phiên là một thiết bị đã nhập mã, không lưu dữ liệu cá nhân.`;
  }

  async function loadCodes() {
    const q = $("#codeFilter").value.trim();
    const tier = $("#tierFilter").value;
    const status = $("#statusFilter").value;
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (tier) params.set("tier", tier);
    if (status) params.set("status", status);
    const { codes } = await api("GET", "/api/admin/codes?" + params.toString());
    $("#codesBody").innerHTML = codes.length ? codes.map((c) => `
      <tr data-id="${esc(c.id)}">
        <td class="code-mono">${esc(c.code)}</td>
        <td>${c.tier === "critical" ? "Critical" : "Mặc định"}</td>
        <td><span class="badge-st ${esc(c.status)}">${esc(stLabel[c.status] || c.status)}</span></td>
        <td>${c.uses}${c.maxUses ? "/" + c.maxUses : " (không giới hạn)"}</td>
        <td>${c.activeSessions}${c.maxSessions ? "/" + c.maxSessions : ""}</td>
        <td>${c.expiresAt ? esc(fmtDate(c.expiresAt)) : "—"}</td>
        <td>${esc(c.label || "—")}</td>
        <td><div class="row-actions">
          ${c.revoked
            ? `<button data-act="unrevoke">Bỏ thu hồi</button>`
            : `<button data-act="revoke" class="danger">Thu hồi</button>`}
          <button data-act="extend">+10 lượt</button>
          <button data-act="unlimit">Bỏ giới hạn</button>
          <button data-act="delete" class="danger">Xóa</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--muted)">Chưa có mã nào khớp bộ lọc.</td></tr>`;
  }

  $("#codesBody").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const id = btn.closest("tr").dataset.id;
    const act = btn.dataset.act;
    try {
      if (act === "revoke" || act === "unrevoke") {
        await api("PATCH", "/api/admin/codes/" + id, { revoked: act === "revoke" });
        toast(act === "revoke" ? "Đã thu hồi — các phiên của mã này bị hủy ngay." : "Đã bỏ thu hồi.");
      } else if (act === "extend") {
        await api("PATCH", "/api/admin/codes/" + id, { maxUsesAdd: 10 });
        toast("Đã cộng 10 lượt kích hoạt.");
      } else if (act === "unlimit") {
        await api("PATCH", "/api/admin/codes/" + id, { maxUses: 0, maxSessions: 0 });
        toast("Đã bỏ giới hạn lượt và thiết bị.");
      } else if (act === "delete") {
        if (!confirm("Xóa vĩnh viễn mã này? Các phiên đang mở cũng bị hủy.")) return;
        await api("DELETE", "/api/admin/codes/" + id);
        toast("Đã xóa mã.");
      }
      await Promise.all([loadCodes(), loadOverview()]);
    } catch (err) {
      toast(err.message, true);
    }
  });

  ["codeFilter", "tierFilter", "statusFilter"].forEach((id) => {
    $("#" + id).addEventListener("input", () => loadCodes().catch((e) => toast(e.message, true)));
  });

  /* ---------- generate ---------- */
  $("#genForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const custom = $("#genCustom").value.trim();
    const body = {
      tier: $("#genTier").value,
      count: Number($("#genCount").value) || 1,
      maxUses: Number($("#genMaxUses").value) || 0,
      maxSessions: Number($("#genMaxSessions").value) || 0,
      sessionDays: Number($("#genSessionDays").value) || 30,
      label: $("#genLabel").value.trim(),
    };
    const expDays = Number($("#genExpiresDays").value);
    if (expDays > 0) body.expiresInDays = expDays;
    if (custom) body.custom = custom;
    const btn = $("#genBtn");
    btn.disabled = true;
    try {
      const out = await api("POST", "/api/admin/codes", body);
      $("#newCodes").classList.remove("hidden");
      $("#ncList").innerHTML = out.codes.map((c) => `<span class="nc-code">${esc(c.code)}</span>`).join("");
      toast(`Đã tạo ${out.codes.length} mã — hãy sao chép ngay.`);
      await Promise.all([loadCodes(), loadOverview()]);
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- password & sessions ---------- */
  $("#pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("POST", "/api/admin/password", { current: $("#pwCurrent").value, next: $("#pwNext").value });
      toast("Đã đổi mật khẩu. Các phiên quản trị khác đã bị đăng xuất.");
      $("#pwForm").reset();
    } catch (err) {
      toast(err.message, true);
    }
  });

  $("#clearSessionsBtn").addEventListener("click", async () => {
    if (!confirm("Hủy TẤT CẢ phiên người học đang mở? Họ sẽ phải nhập lại mã mời.")) return;
    try {
      const out = await api("POST", "/api/admin/sessions/clear", {});
      toast(`Đã hủy ${out.cleared} phiên.`);
      await loadOverview();
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* ---------- boot ---------- */
  (async () => {
    try {
      const s = await api("GET", "/api/session");
      if (s.isAdmin) await showPanel();
      else { $("#sessChip").textContent = "Chưa đăng nhập"; $("#adminPw").focus(); }
    } catch (e) {
      $("#sessChip").textContent = "Chưa đăng nhập";
    }
  })();
})();
