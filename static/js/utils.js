// ── Phone layout ──────────────────────────────────────────────
// Keep the width in step with the @media rule in app.css.
function isMobile() {
  return window.matchMedia("(max-width: 860px)").matches;
}

// On phones every table row is shown as a card (see app.css), so each cell
// needs its column name. Copied from the header whenever a table is rendered.
function labelTables() {
  const main = document.querySelector(".main");
  const label = () => main.querySelectorAll(".table-wrap table").forEach(table => {
    const heads = [...table.querySelectorAll("thead th")].map(th => th.textContent.trim());
    table.querySelectorAll("tbody tr:not([data-labelled])").forEach(tr => {
      tr.dataset.labelled = "1";
      [...tr.children].forEach((td, i) => {
        if (td.colSpan > 1) return;                       // "няма записи" row
        td.dataset.label = heads[i] || "";
        if (!heads[i] || td.querySelector("button, a.btn")) td.classList.add("cell-actions");
        else if (td.textContent.trim() === "—") td.classList.add("cell-empty");
      });
    });
  });
  new MutationObserver(label).observe(main, { childList: true, subtree: true });
  label();
}

// ── Toast ─────────────────────────────────────────────────────
// Errors and long messages stay longer; clicking a toast removes it.
function toast(msg, type = "") {
  const el = document.createElement("div");
  el.className = "toast" + (type ? " " + type : "");
  el.textContent = msg;
  el.style.cursor = "pointer";
  el.onclick = () => el.remove();
  document.getElementById("toastContainer").appendChild(el);
  setTimeout(() => el.remove(), Math.max(type === "error" ? 6000 : 3000, String(msg).length * 70));
}

// ── Modal ─────────────────────────────────────────────────────
function openModal(title, bodyHTML, onSave) {
  document.getElementById("modalTitle").textContent = title;
  const body = document.getElementById("modalBody");
  body.innerHTML = bodyHTML;

  // Remove old footer if any
  const oldFoot = document.querySelector(".modal-footer");
  if (oldFoot) oldFoot.remove();

  if (onSave) {
    const footer = document.createElement("div");
    footer.className = "modal-footer";
    footer.innerHTML = `
      <button class="btn btn-secondary" onclick="closeModal()">Отказ</button>
      <button class="btn btn-primary" id="modalSaveBtn">Запази</button>`;
    document.getElementById("modal").appendChild(footer);

    // Guard against double-submit: disable while the save is in flight
    const saveBtn = document.getElementById("modalSaveBtn");
    // A save that fails must say so: the server's reason goes into a toast
    // and the dialog stays open with everything the user typed.
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      try { await onSave(); }
      catch (e) { toast("Грешка: " + (e && e.message || e), "error"); }
      finally { saveBtn.disabled = false; }
    };
    // Enter in any field (except textarea) submits the modal
    body.onkeydown = e => {
      if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && e.target.tagName !== "SELECT") {
        e.preventDefault();
        saveBtn.click();
      }
    };
  } else {
    body.onkeydown = null;
  }

  // Typing anything marks the dialog "dirty" — a stray click on the backdrop
  // then no longer throws the entered data away (see closeModal).
  _modalDirty = false;
  body.oninput = () => { _modalDirty = true; };

  const overlay = document.getElementById("modalOverlay");
  const modal = document.getElementById("modal");
  if (!overlay.classList.contains("open")) _modalOpener = document.activeElement;
  overlay.classList.add("open");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");

  // Start typing straight away: focus the first field (or the first one
  // marked data-autofocus), and select its content so it can be overwritten.
  const first = body.querySelector("[data-autofocus]") ||
                body.querySelector("input:not([type=checkbox]):not([type=hidden]), select, textarea");
  // On a phone focusing opens the keyboard over the form — only do it where
  // there is one obvious field to fill in.
  if (first && (!isMobile() || first.hasAttribute("data-autofocus"))) {
    first.focus();
    if (first.select && first.type !== "date" && first.type !== "month") first.select();
  } else {
    modal.focus();
  }
}

let _modalDirty = false;
let _modalOpener = null;   // what had the focus before the dialog; gets it back

// ── Keyboard in dialogs ───────────────────────────────────────
// The dialog on top keeps the keyboard: Tab used to walk on into the page
// behind it, where Enter pressed buttons nobody was looking at.
function topDialog() {
  return [...document.querySelectorAll(".modal-overlay.open .modal")].pop();
}

function tabStops(dialog) {
  return [...dialog.querySelectorAll("a[href], button, input, select, textarea")]
    .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
}

// From the last button on to the first one, and back with Shift.
document.addEventListener("keydown", e => {
  const dialog = e.key === "Tab" && !e.ctrlKey && !e.altKey && topDialog();
  if (!dialog) return;
  const stops = tabStops(dialog), first = stops[0], last = stops[stops.length - 1];
  if (document.activeElement !== (e.shiftKey ? first : last)) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
});

// Focus that lands behind the dialog some other way is brought back into it.
document.addEventListener("focusin", e => {
  const dialog = topDialog();
  if (!dialog || dialog.contains(e.target)) return;
  (dialog.contains(e.relatedTarget) ? e.relatedTarget : tabStops(dialog)[0]).focus();
});

// ── Confirm dialog (replaces native confirm) ──────────────────
// Usage: if (!await confirmDialog("Изтриване на записа?")) return;
// opts.altLabel adds a second way to go ahead; choosing it resolves to "alt".
// "Отказ", Escape and a click outside always resolve to false — do nothing.
function confirmDialog(message, opts = {}) {
  return new Promise(resolve => {
    const opener = document.activeElement;
    const ov = document.createElement("div");
    ov.className = "modal-overlay open";
    ov.innerHTML = `
      <div class="modal" style="width:420px">
        <div class="modal-header"><h3>${escAttr(opts.title || "Потвърждение")}</h3></div>
        <div class="modal-body" style="font-size:13px;line-height:1.5;white-space:pre-line">${escAttr(message)}</div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-act="no">Отказ</button>
          ${opts.altLabel ? `<button class="btn btn-secondary" data-act="alt">${escAttr(opts.altLabel)}</button>` : ""}
          <button class="btn ${opts.danger === false ? 'btn-primary' : 'btn-danger'}" data-act="yes">${escAttr(opts.okLabel || "Изтрий")}</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    const done = v => {
      document.removeEventListener("keydown", onKey, true);
      ov.remove();
      if (opener) opener.focus({ preventScroll: true });
      resolve(v);
    };
    document.addEventListener("keydown", onKey, true);
    ov.querySelector('[data-act="no"]').onclick  = () => done(false);
    ov.querySelector('[data-act="yes"]').onclick = () => done(true);
    const alt = ov.querySelector('[data-act="alt"]');
    if (alt) alt.onclick = () => done("alt");
    ov.onclick = e => { if (e.target === ov) done(false); };
    // Enter must not delete anything out of habit: there it lands on "Отказ".
    ov.querySelector(opts.danger === false ? '[data-act="yes"]' : '[data-act="no"]').focus();
  });
}

// Always closes: called after saving, and by the ✕ and "Отказ" buttons.
function closeModal() {
  document.getElementById("modalOverlay").classList.remove("open");
  _modalDirty = false;
  if (_modalOpener) _modalOpener.focus({ preventScroll: true });
  _modalOpener = null;
}

// Escape or a click on the dark backdrop — easy to do by accident, so what was
// typed is never thrown away by them.
function dismissModal() {
  if (!document.getElementById("modalOverlay").classList.contains("open")) return;
  if (!_modalDirty) { closeModal(); return; }
  const text = "Има въведени данни — запазете ги или натиснете „Отказ“";
  if (![...document.querySelectorAll(".toast")].some(t => t.textContent === text)) toast(text);
}

// YYYY-MM-DD in LOCAL time. toISOString() is UTC — after midnight in Sofia it
// still returns yesterday's date.
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Ask the server for a PDF and open it in a new tab.
async function openGeneratedPdf(url) {
  // Phones block a tab opened after waiting for the server, so there it is
  // opened right on the tap and pointed at the file once it is ready.
  const tab = isMobile() ? window.open("", "_blank") : null;
  let r;
  try { r = await api.post(url, {}); }
  catch (e) { if (tab) tab.close(); throw e; }
  const view = `/api/reports/view/${encodeURIComponent(r.filename)}`;
  if (tab) tab.location.href = view;
  else window.open(view, "_blank");
  return r.filename;
}

// ── Periods ───────────────────────────────────────────────────
// Newest first. `ahead` adds future months in front (fees are often generated
// and prepaid before the month starts).
function buildPeriods(count = 24, ahead = 0) {
  const now = new Date();
  const periods = [];
  for (let i = -ahead; i < count; i++) {
    let y = now.getFullYear(), m = now.getMonth() + 1 - i;
    while (m <= 0) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    periods.push(`${y}-${String(m).padStart(2, "0")}`);
  }
  return periods;
}

function periodLabel(p) {
  const months = ["", "Януари","Февруари","Март","Април","Май","Юни",
                  "Юли","Август","Септември","Октомври","Ноември","Декември"];
  const [y, m] = p.split("-");
  return `${months[parseInt(m)]} ${y}`;
}

// Sorted months as text: "Декември 2025 – Февруари 2026, Май 2026"
function periodRanges(periods) {
  const nr = p => { const [y, m] = p.split("-").map(Number); return y * 12 + m; };
  const runs = [];
  for (const p of periods) {
    const last = runs[runs.length - 1];
    if (last && nr(p) === nr(last[1]) + 1) last[1] = p;
    else runs.push([p, p]);
  }
  return runs.map(([a, b]) => {
    if (a === b) return periodLabel(a);
    const sameYear = a.slice(0, 4) === b.slice(0, 4);
    return `${sameYear ? periodLabel(a).split(" ")[0] : periodLabel(a)} – ${periodLabel(b)}`;
  }).join(", ");
}

// 2026-12-27 → 27.12.2026, with a time → 27.12.2026 10:05. Other text is
// returned as it is, nothing as "". Everything on screen uses this form.
function fmtDate(iso) {
  return String(iso || "").replace(/^(\d{4})-(\d\d)-(\d\d)/, "$3.$2.$1")
                          .replace(/( \d\d:\d\d):\d\d$/, "$1");
}

// ── Status badges ─────────────────────────────────────────────
function feeStatusBadge(status) {
  const map = {
    paid:    ['badge-green',  'Платено'],
    pending: ['badge-amber',  'Очаква'],
    partial: ['badge-blue',   'Частично'],
  };
  const [cls, lbl] = map[status] || ['badge-gray', status];
  return `<span class="badge ${cls}">${lbl}</span>`;
}

// The apartment data-verification mark. No stamp = never checked.
function verifiedBadge(apt) {
  return apt && apt.verified_at
    ? `<span class="badge badge-green" title="Потвърдено от ${escAttr(apt.verified_by || "—")}">✓ Проверени данни · ${escAttr(fmtDate(apt.verified_at))}</span>`
    : `<span class="badge badge-gray" title="Данните не са сверявани след последната промяна">Непроверени данни</span>`;
}

function chipStatusBadge(status) {
  const map = {
    active:  ['badge-green', 'Активен'],
    blocked: ['badge-red',   'Блокиран'],
    lost:    ['badge-amber', 'Изгубен'],
  };
  const [cls, lbl] = map[status] || ['badge-gray', status];
  return `<span class="badge ${cls}">${lbl}</span>`;
}

// ── Form helpers ──────────────────────────────────────────────
function formVal(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : "";
}
// Amounts are sent as typed, with formVal(): the server reads "1 250,00" and
// refuses what is not clearly a number (core/formats.py). Do not parse them here.
// The other direction, a stored amount in an input: 12.5 → "12,50".
function moneyInput(n) {
  const v = Number(n) || 0;
  // A tariff may have more than two decimals. They are shown as four: "2,555"
  // could also mean 2555 and would be refused.
  const whole = Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  return v.toFixed(whole ? 2 : 4).replace(".", ",");
}
function formBool(id) {
  const el = document.getElementById(id);
  return el ? el.checked : false;
}
function setVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val ?? "";
}
function setChecked(id, val) {
  const el = document.getElementById(id);
  if (el) el.checked = !!val;
}

// ── Number formatting (Bulgarian convention: 1 234,56 €) ──────
function fmt(n) {
  return parseFloat(n || 0).toLocaleString("bg-BG",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
}
function fmtSign(n) {
  const v = parseFloat(n || 0);
  return (v >= 0 ? "+" : "") + v.toLocaleString("bg-BG",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
}

// An area or a share, with a decimal comma like the amounts: 57.5 → "57,5".
function numText(n) {
  return String(n || "").replace(".", ",");
}

// "1 живущ", "2 живущи"
function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// A phone number: on a phone tapping it calls (the first one, if there are two).
function phoneHtml(phone) {
  if (!phone) return "";
  const digits = s => s.replace(/[^\d+]/g, "");
  const first = String(phone).split(/[,;]/)[0];
  // "0888 123 456 / 0899 …" is two numbers, "02/987 65 43" is one.
  const mobile = digits(first.split("/")[0]);
  const number = mobile.length >= 7 ? mobile : digits(first);
  return isMobile() && /^\+?\d{5,13}$/.test(number)
    ? `<a href="tel:${number}" onclick="event.stopPropagation()">${escAttr(phone)}</a>` : escAttr(phone);
}

// ── Escape HTML ───────────────────────────────────────────────
// esc()     — for DISPLAY cells: empty values render as an em-dash.
// escAttr() — for FORM input/textarea values: empty stays empty
//             (never use esc() here — it would save "—" into the DB).
function esc(s) {
  if (!s) return "—";
  return escAttr(s);
}
function escAttr(s) {
  if (s == null) return "";
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
                  .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
