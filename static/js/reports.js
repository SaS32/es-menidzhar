// ── Reports page ──────────────────────────────────────────────
function initReportsPage() {
  const periods = buildPeriods(60);  // 5 years back for monthly selector
  const opts = periods.map(p => `<option value="${p}">${periodLabel(p)}</option>`).join("");

  // Build period options for range selectors (same list)
  const optsFrom = opts;
  const optsTo   = periods.map((p, i) =>
    `<option value="${p}" ${i===0?'selected':''}>${periodLabel(p)}</option>`
  ).join("");

  // Default range: start of current year → current month
  const now     = new Date();
  const curY    = now.getFullYear();
  const curM    = String(now.getMonth()+1).padStart(2,"0");
  const yearStart = `${curY}-01`;
  const curPeriod = `${curY}-${curM}`;

  document.getElementById("page-reports").innerHTML = `
    <div class="page-header">
      <div class="page-title">Отчети</div>
    </div>
    <div style="overflow-y:auto;flex:1">
      <div style="padding:24px 28px;max-width:700px">

        <!-- Monthly report -->
        <div class="card" style="margin-bottom:20px">
          <div class="card-header"><div class="card-title">Месечен отчет</div></div>
          <div class="card-body">
            <p style="font-size:13px;color:var(--text3);margin-bottom:14px">
              Такси, разходи по категории, баланс и неплатени задължения за един месец.
            </p>
            <div class="flex gap-2" style="align-items:center">
              <select class="period-select" id="rptPeriod" aria-label="Месец на отчета">${opts}</select>
              <button class="btn btn-primary" id="rptGenBtn" onclick="generateReport()">⬇ Генерирай PDF</button>
              <span id="rptStatus" style="font-size:13px;color:var(--text3)"></span>
            </div>
          </div>
        </div>

        <!-- Range report -->
        <div class="card" style="margin-bottom:20px">
          <div class="card-header"><div class="card-title">Отчет за период (годишен / произволен)</div></div>
          <div class="card-body">
            <p style="font-size:13px;color:var(--text3);margin-bottom:14px">
              Изберете произволен диапазон от месеци. Подходящо за годишни и многомесечни отчети.
            </p>
            <div class="flex gap-2" style="align-items:center;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:8px">
                <label for="rngFrom" style="font-size:13px;color:var(--text3)">От:</label>
                <input type="month" id="rngFrom" value="${yearStart}"
                       style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface2);color:var(--text);font-size:13px">
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <label for="rngTo" style="font-size:13px;color:var(--text3)">До:</label>
                <input type="month" id="rngTo" value="${curPeriod}"
                       style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface2);color:var(--text);font-size:13px">
              </div>
              <button class="btn btn-primary" id="rngGenBtn" onclick="generateRangeReport()">⬇ Генерирай PDF</button>
              <span id="rngStatus" style="font-size:13px;color:var(--text3)"></span>
            </div>
          </div>
        </div>

        <!-- Cash-only report -->
        <div class="card" style="margin-bottom:20px">
          <div class="card-header"><div class="card-title">Вътрешен касов отчет (само в брой)</div></div>
          <div class="card-body">
            <p style="font-size:13px;color:var(--text3);margin-bottom:14px">
              Само плащанията в брой — такси, аванси, приходи и разходи — за избран период (по дни).
            </p>
            <div class="flex gap-2" style="align-items:center;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:8px">
                <label for="cashFrom" style="font-size:13px;color:var(--text3)">От:</label>
                <input type="date" id="cashFrom" value="${curY}-01-01"
                       style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface2);color:var(--text);font-size:13px">
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <label for="cashTo" style="font-size:13px;color:var(--text3)">До:</label>
                <input type="date" id="cashTo" value="${todayISO()}"
                       style="padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface2);color:var(--text);font-size:13px">
              </div>
              <button class="btn btn-primary" id="cashGenBtn" onclick="generateCashReport()">⬇ Генерирай PDF</button>
              <span id="cashStatus" style="font-size:13px;color:var(--text3)"></span>
            </div>
          </div>
        </div>

        <!-- Residents report -->
        <div class="card" style="margin-bottom:24px">
          <div class="card-header"><div class="card-title">Регистър на живущите</div></div>
          <div class="card-body">
            <p style="font-size:13px;color:var(--text3);margin-bottom:14px">
              Списък на всички апартаменти с техните собственици и живущи (ЕГН, телефон, роля).
            </p>
            <div class="flex gap-2" style="align-items:center">
              <button class="btn btn-primary" id="resGenBtn" onclick="generateResidentsReport()">⬇ Генерирай PDF</button>
              <span id="resStatus" style="font-size:13px;color:var(--text3)"></span>
            </div>
          </div>
        </div>

        <div class="bold" style="margin-bottom:12px">Генерирани отчети</div>
        <div class="card" id="reportsList">
          <div style="text-align:center;padding:32px;color:var(--text4)">Зареждане…</div>
        </div>
      </div>
    </div>`;

  loadReportsList();
}

async function generateReport() {
  const period = document.getElementById("rptPeriod").value;
  const btn = document.getElementById("rptGenBtn");
  const status = document.getElementById("rptStatus");
  btn.disabled = true;
  status.textContent = "Генериране…";
  try {
    const r = await api.post(`/api/reports/generate/${period}`, {});
    if (r.ok) {
      status.textContent = "✓ " + r.filename;
      toast("Отчетът е генериран", "success");
      loadReportsList();
    } else {
      status.textContent = "Грешка: " + r.error;
      toast("Грешка: " + r.error, "error");
    }
  } catch(e) {
    status.textContent = "Грешка";
    toast("Грешка: " + e.message, "error");
  }
  btn.disabled = false;
}

async function generateRangeReport() {
  const from   = document.getElementById("rngFrom").value;
  const to     = document.getElementById("rngTo").value;
  const btn    = document.getElementById("rngGenBtn");
  const status = document.getElementById("rngStatus");

  if (!from || !to) { toast("Изберете начален и краен месец", "error"); return; }
  if (from > to)    { toast("Началният месец трябва да е преди крайния", "error"); return; }

  btn.disabled    = true;
  status.textContent = "Генериране…";
  try {
    const r = await api.post("/api/reports/generate-range", {
      period_from: from, period_to: to
    });
    if (r.ok) {
      status.textContent = "✓ " + r.filename;
      toast("Отчетът е генериран", "success");
      loadReportsList();
    } else {
      status.textContent = "Грешка: " + r.error;
      toast("Грешка: " + r.error, "error");
    }
  } catch(e) {
    status.textContent = "Грешка";
    toast("Грешка: " + e.message, "error");
  }
  btn.disabled = false;
}

async function generateCashReport() {
  const from = document.getElementById("cashFrom").value;
  const to   = document.getElementById("cashTo").value;
  const btn  = document.getElementById("cashGenBtn");
  const status = document.getElementById("cashStatus");
  if (!from || !to) { toast("Изберете начална и крайна дата", "error"); return; }
  if (from > to)    { toast("Началната дата трябва да е преди крайната", "error"); return; }
  btn.disabled = true; status.textContent = "Генериране…";
  try {
    const r = await api.post("/api/reports/generate-cash", { date_from: from, date_to: to });
    if (r.ok) { status.textContent = "✓ " + r.filename; toast("Касовият отчет е генериран", "success"); loadReportsList(); }
    else { status.textContent = "Грешка: " + r.error; toast("Грешка: " + r.error, "error"); }
  } catch(e) { status.textContent = "Грешка"; toast("Грешка: " + e.message, "error"); }
  btn.disabled = false;
}

async function generateResidentsReport() {
  const btn = document.getElementById("resGenBtn");
  const status = document.getElementById("resStatus");
  btn.disabled = true; status.textContent = "Генериране…";
  try {
    const r = await api.post("/api/reports/generate-residents", {});
    if (r.ok) { status.textContent = "✓ " + r.filename; toast("Регистърът е генериран", "success"); loadReportsList(); }
    else { status.textContent = "Грешка: " + r.error; toast("Грешка: " + r.error, "error"); }
  } catch(e) { status.textContent = "Грешка"; toast("Грешка: " + e.message, "error"); }
  btn.disabled = false;
}

async function deleteReport(filename) {
  if (!await confirmDialog(`Изтриване на "${filename}"?`)) return;
  const r = await fetch(`/api/reports/${encodeURIComponent(filename)}`, { method: "DELETE" });
  if (r.ok) { toast("Изтрито", "success"); loadReportsList(); }
  else { toast("Грешка при изтриване", "error"); }
}

async function loadReportsList() {
  const files = await api.get("/api/reports/list");
  const el = document.getElementById("reportsList");
  if (!files.length) {
    el.innerHTML = `<div style="text-align:center;padding:32px;color:var(--text4)">Няма генерирани отчети</div>`;
    return;
  }
  el.innerHTML = files.map(f => {
    const enc = encodeURIComponent(f);
    return `
    <div class="report-item">
      <div style="display:flex;align-items:center;min-width:0;flex:1">
        <span class="report-icon">📄</span>
        <span class="report-name">${esc(f)}</span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:nowrap">
        <a href="/api/reports/view/${enc}" target="_blank" class="btn btn-secondary btn-sm">👁 Отвори</a>
        <a href="/api/reports/download/${enc}" class="btn btn-secondary btn-sm" download>⬇ Изтегли</a>
        <button class="btn btn-quiet-danger btn-sm" title="Изтрий" aria-label="Изтрий" onclick="deleteReport('${f.replace(/'/g,"\\'")}')">✕</button>
      </div>
    </div>`;
  }).join("");
}


// ── History page ──────────────────────────────────────────────
// The server turns the log into text and searches in it (core/audit.py); the
// page only shows it. The internal name of the page is still "audit".
const ACTION_COLORS = {
  CREATE: "green", PAYMENT: "green", IMPORT: "green", VERIFY: "green",
  UPDATE: "blue", RESTORE: "blue", CREDIT_APPLIED: "blue",
  GENERATE: "amber", ARCHIVE: "amber", UNVERIFY: "amber",
  DELETE: "red", CREDIT_REVERSED: "red",
};

let _auditLoad = 0;      // number of the newest loadAudit call
let _auditTimer = null;

function initAuditPage() {
  document.getElementById("page-audit").innerHTML = `
    <div class="page-header">
      <div class="page-title">История на промените</div>
      <div class="page-actions">
        <select class="period-select" id="auditTable" aria-label="Раздел" onchange="loadAudit()">
          <option value="">Всички раздели</option>
        </select>
        <input class="search-input" type="search" id="auditSearch" placeholder="Търсене в историята…"
               aria-label="Търсене в историята" oninput="filterAudit()">
      </div>
    </div>
    <div style="flex:1;overflow-y:auto">
      <div style="padding:16px 28px">
        <div class="text-muted text-sm" style="margin-bottom:10px">
          Кой запис кога е добавен, променен или изтрит. Само за четене.
          <span id="auditCount" role="status"></span>
        </div>
        <div class="table-wrap history">
          <table>
            <thead><tr><th>Дата и час</th><th>Раздел</th><th>За какво</th><th>Действие</th><th>Преди</th><th>След</th></tr></thead>
            <tbody id="auditBody">${_emptyRow(6, "Зареждане…")}</tbody>
          </table>
        </div>
      </div>
    </div>`;

  loadAudit();
}

// Wait for a pause in the typing — the whole history is searched every time.
function filterAudit() {
  clearTimeout(_auditTimer);
  _auditTimer = setTimeout(loadAudit, 250);
}

async function loadAudit() {
  const load = ++_auditLoad;
  const select = document.getElementById("auditTable");
  const q = document.getElementById("auditSearch").value.trim();
  const h = await api.get(`/api/audit?table=${select.value}&q=${encodeURIComponent(q)}`);
  if (load !== _auditLoad) return;       // a newer search was started meanwhile

  if (select.options.length === 1) {
    for (const [value, label] of Object.entries(h.sections)) select.add(new Option(label, value));
  }
  document.getElementById("auditBody").innerHTML = h.rows.length ? h.rows.map(r => `
    <tr>
      <td class="muted" style="white-space:nowrap">${esc(r.when)}</td>
      <td>${esc(r.section)}</td>
      <td class="bold">${esc(r.subject)}</td>
      <td><span class="badge badge-${ACTION_COLORS[r.action] || "gray"}">${esc(r.action_label)}</span></td>
      <td class="muted text-sm">${esc(r.before)}</td>
      <td class="text-sm">${esc(r.after)}</td>
    </tr>`).join("") : _emptyRow(6, q ? `Няма записи за „${esc(q)}“` : "Няма записи");
  document.getElementById("auditCount").textContent =
    h.rows.length < h.total ? `Показани са последните ${h.rows.length} от ${h.total} записа.`
                            : plural(h.total, "запис", "записа") + ".";
}
