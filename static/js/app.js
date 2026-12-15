// ── Page routing ──────────────────────────────────────────────
const PAGE_INITS = {
  dashboard:  initDashboardPage,
  apartments: initApartmentsPage,
  finance:    initFinancePage,
  reports:    initReportsPage,
  audit:      initAuditPage,
  backups:    initBackupsPage,
  help:       initHelpPage,
};
const _initialized = new Set();

// `push` adds a browser-history entry, so the phone's Back button returns to
// the previous screen instead of leaving the program (phones only).
function switchPage(name, push = true) {
  toggleMoreMenu(false);
  document.getElementById("navMore").classList.toggle(
    "current", ["audit", "backups", "help"].includes(name));
  if (push) pushScreen({ page: name });
  // Update nav
  document.querySelectorAll(".nav-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.page === name);
  });

  // Show correct page
  document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
  document.getElementById("page-" + name).classList.add("active");

  // Init once; the dashboard reloads on every visit so its numbers stay fresh,
  // and so does the open apartment — its fees may have been paid in Финанси
  if (!_initialized.has(name)) {
    PAGE_INITS[name]();
    _initialized.add(name);
  } else if (name === "dashboard") {
    loadDashboard();
  } else if (name === "apartments" && _selectedAptId) {
    loadAptDetail(_selectedAptId);
  }
}

// Data of another page was changed from here — rebuild it on the next visit.
function markPageStale(name) {
  _initialized.delete(name);
}

function refreshPage() {
  toggleMoreMenu(false);
  const active = document.querySelector(".nav-btn.active");
  if (!active) return;
  const name = active.dataset.page;
  _initialized.delete(name);
  PAGE_INITS[name]();
  _initialized.add(name);

  // Flash button
  const btn = document.getElementById("refreshBtn");
  btn.classList.add("flash");
  setTimeout(() => btn.classList.remove("flash"), 400);
}

// ── Phone: "Още" menu and Back button ─────────────────────────
function toggleMoreMenu(open) {
  const layout = document.querySelector(".layout");
  const on = layout.classList.toggle("more-open", open);
  document.getElementById("navMore").setAttribute("aria-expanded", String(on));
}

let _screen = { page: "dashboard" };   // what the current history entry shows

function pushScreen(state) {
  if (!isMobile()) return;
  if (state.page === _screen.page && state.apt === _screen.apt) return;
  _screen = state;
  history.pushState(state, "");
}

function replaceScreen(state) {
  if (!isMobile()) return;
  _screen = state;
  history.replaceState(state, "");
}

window.addEventListener("popstate", e => {
  if (!e.state || !e.state.page) return;   // an in-page link, e.g. in Помощ
  // Back with a dialog open closes the dialog, not the screen behind it.
  // Unsaved input is kept: the dialog then stays open.
  const confirmNo = document.querySelector(".modal-overlay.open [data-act='no']");
  const modalOpen = document.getElementById("modalOverlay").classList.contains("open");
  if (confirmNo || modalOpen) {
    if (confirmNo) confirmNo.click();
    else if (!_modalDirty) closeModal();
    history.pushState(_screen, "");
    return;
  }
  _screen = e.state;
  switchPage(e.state.page, false);
  if (e.state.page === "apartments") {
    if (e.state.apt) selectApt(e.state.apt, false);
    else hideAptDetail();
  }
});

// ── Errors nobody caught ──────────────────────────────────────
// Any failed request that a handler did not deal with ends up here, so the
// user always sees WHY nothing happened instead of a silent no-op.
window.addEventListener("unhandledrejection", e => {
  const msg = e.reason && e.reason.message ? e.reason.message : String(e.reason);
  toast("Грешка: " + (msg === "Failed to fetch"
    ? "няма връзка с програмата — работи ли още?" : msg), "error");
  e.preventDefault();
});

// ── Exit ──────────────────────────────────────────────────────
async function exitApp() {
  toggleMoreMenu(false);
  if (!await confirmDialog(
        "Програмата ще спре. Данните са записани.\nЗа да я пуснете отново, стартирайте я както обикновено.",
        { title: "Изход", okLabel: "Спри програмата" })) return;
  try { await api.post("/api/shutdown", {}); } catch (_) { /* it may die before answering */ }
  document.body.innerHTML = `
    <div style="height:100vh;display:flex;align-items:center;justify-content:center;font-family:sans-serif;text-align:center">
      <div><div style="font-size:40px;margin-bottom:12px">✓</div>
      <div style="font-size:18px;font-weight:600">ЕС Мениджър е спрян</div>
      <div style="margin-top:8px;color:#666">Може да затворите този прозорец.</div></div>
    </div>`;
}

// ── Nav click handlers ────────────────────────────────────────
document.querySelectorAll(".nav-btn[data-page]").forEach(btn => {
  btn.addEventListener("click", () => switchPage(btn.dataset.page));
});

// Keyboard shortcut: Escape closes modal
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeModal();
});

// ── Theme ─────────────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const btn = document.getElementById("themeToggle");
  if (btn) btn.textContent = theme === "dark" ? "☀ Светла тема" : "🌙 Тъмна тема";
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  applyTheme(next);
}

// Apply saved theme before first paint
applyTheme(localStorage.getItem("theme") || "light");

// ── Text size (zoom) ──────────────────────────────────────────
const ZOOM_STEPS = [1, 1.15, 1.3];

function applyZoom(z) {
  document.body.style.zoom = z;
  // 100dvh is not affected by zoom — the phone layout divides by this.
  document.documentElement.style.setProperty("--zoom", z);
  const btn = document.getElementById("zoomToggle");
  if (btn) btn.textContent = `Aa · ${Math.round(z * 100)}%`;
}

function cycleZoom() {
  const cur  = parseFloat(localStorage.getItem("zoom") || "1");
  const idx  = ZOOM_STEPS.indexOf(cur);
  const next = ZOOM_STEPS[(idx + 1) % ZOOM_STEPS.length] || 1;
  localStorage.setItem("zoom", next);
  applyZoom(next);
}

applyZoom(parseFloat(localStorage.getItem("zoom") || "1"));

// ── Boot ──────────────────────────────────────────────────────
// The version in the sidebar is rendered by index.html from core.__version__
// — the single source of truth. Do not set it here.
if (isMobile()) history.replaceState(_screen, "");
labelTables();
switchPage("dashboard");
