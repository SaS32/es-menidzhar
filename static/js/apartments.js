// ── Apartments page ───────────────────────────────────────────
let _apartments = [];
let _selectedAptId = null;
let _showArchived = false;   // archived apartments are hidden unless asked for
let _aptDetail = null;       // last loaded detail of the selected apartment
let _aptFees = [];           // its fee rows — looked up by id from onclick handlers
let _aptAdvances = [];       // its advance payments — same
let _aptUnpaidOnly = false;  // "Само неплатени" over the fees
let _aptAllMonths = false;   // whole history instead of the last months

const APT_FEES_SHOWN = 6;    // months listed in the detail; older ones only if unpaid

async function loadApartments() {
  _apartments = await api.get("/api/apartments" + (_showArchived ? "?archived=1" : ""));
  renderAptList(_apartments);
}

// Phone numbers are typed every which way: "0888 123 456", "0888-123-456",
// "+359 888 123 456", "00359888123456". Reduce to digits, national form.
function normPhone(s) {
  let d = String(s || "").replace(/\D/g, "");
  if (d.startsWith("00359")) d = "0" + d.slice(5);
  else if (d.startsWith("359")) d = "0" + d.slice(3);
  return d;
}

// Does this person (owner or resident) match the search text?
function personMatches(p, text, phone) {
  if ((p.name  || "").toLowerCase().includes(text)) return true;
  if ((p.email || "").toLowerCase().includes(text)) return true;
  if ((p.egn   || "").includes(text)) return true;
  // Phone: compared on digits only, and only once enough digits are typed —
  // otherwise "1" would hit every phone in the building.
  return phone.length >= 3 && normPhone(p.phone).includes(phone);
}

// Search: apartment number, owner and every resident (current and former)
// by name, EGN, phone or e-mail. Returns null for no match, otherwise the
// person to mention under the owner's name ("" when nothing extra to say).
function aptMatch(r, text, phone) {
  if (!text) return "";
  if ((r.number || "").toLowerCase().includes(text)) return "";
  if ((r.owner_name || "").toLowerCase().includes(text)) return "";
  const people = r.people || [];
  const hit = people.find(p => personMatches(p, text, phone));
  if (!hit) return null;
  if (hit.kind === "owner") return "";
  return hit.active ? `живущ: ${hit.name}` : `бивш живущ: ${hit.name}`;
}

function renderAptList(rows) {
  const text = (document.getElementById("aptSearch")?.value || "").trim().toLowerCase();
  const phone = /\d/.test(text) ? normPhone(text) : "";
  const filtered = [];
  for (const r of rows) {
    const hint = aptMatch(r, text, phone);
    if (hint !== null) filtered.push({ ...r, _hint: hint });
  }

  const el = document.getElementById("aptListInner");
  if (!filtered.length) {
    el.innerHTML = rows.length
      ? `<div class="empty-state"><div class="empty-state-icon">🔍</div><div class="empty-state-text">Няма намерени апартаменти</div></div>`
      : `<div class="empty-state"><div class="empty-state-icon">🏠</div>
           <div class="empty-state-text" style="margin-bottom:14px">Все още няма апартаменти</div>
           <button class="btn btn-primary" onclick="showAddApt()">+ Добави първия</button>
         </div>`;
    return;
  }
  el.innerHTML = filtered.map(r => `
    <div class="apt-item ${r.id === _selectedAptId ? 'active' : ''} ${r.archived_at ? 'archived' : ''}"
         role="button" tabindex="0"
         onclick="selectApt(${r.id})"
         onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();selectApt(${r.id})}">
      <div>
        <div class="apt-num">Ап. № ${esc(r.number)}${r.archived_at
          ? ' <span class="badge badge-gray">архивиран</span>' : ''}${r.verified_at
          ? ` <span class="apt-verified" title="Проверени данни · ${escAttr(fmtDate(r.verified_at))}">✓</span>` : ""}</div>
        <div class="apt-name">${esc(r.owner_name)}</div>${r._hint
          ? `<div class="apt-meta">🔍 ${esc(r._hint)}</div>` : ""}
      </div>
      <div class="apt-side">
        ${r.owed > 0 ? `<div class="apt-owed">дължи ${fmt(r.owed)}</div>` : ''}
        <div class="apt-meta">Ет. ${r.floor || '—'} · ${plural(r.residents_count || 0, "живущ", "живущи")}${r.has_dog ? ` · ${r.has_dog > 1 ? r.has_dog + ' × ' : ''}🐕` : ''}</div>
      </div>
    </div>`).join("");
}

// On phones the list and the detail are two separate screens.
function hideAptDetail() {
  document.querySelector("#page-apartments .split")?.classList.remove("show-detail");
}

function backToAptList() {
  if (history.state && history.state.apt) history.back();
  else hideAptDetail();
}

// Open an apartment from another page.
async function openApartment(id) {
  switchPage("apartments");
  document.getElementById("aptSearch").value = "";     // it could be hiding this one
  await Promise.all([loadApartments(), selectApt(id)]);
  document.querySelector("#aptListInner .apt-item.active")?.scrollIntoView({ block: "nearest" });
}

async function selectApt(id, push = true) {
  if (push) pushScreen({ page: "apartments", apt: id });
  if (_selectedAptId !== id) _aptAllMonths = false;
  _selectedAptId = id;
  if (_apartments.length) renderAptList(_apartments);
  await loadAptDetail(id);
  // The user may have gone Back while this was loading.
  if (_selectedAptId !== id || (isMobile() && _screen.apt !== id)) return;
  document.querySelector("#page-apartments .split")?.classList.add("show-detail");
  document.getElementById("aptDetail").scrollTop = 0;
}

async function loadAptDetail(id) {
  const [d, st] = await Promise.all([
    api.get(`/api/apartments/${id}/detail`),
    api.get(`/api/apartments/${id}/statement`),
  ]);
  // Another apartment was opened meanwhile — do not draw this one over it.
  if (_selectedAptId !== id) return;
  _aptDetail = d;
  const apt = d.apartment;
  const unpaidCount = st.fees.filter(f => f.status !== "paid").length;
  _aptFees = st.fees.map(f => ({ ...f, apt_number: apt.number,
    apt_payment_method: apt.payment_method, credit_balance: st.credit_balance,
    apt_owed: st.total_owed, apt_owed_months: unpaidCount }));
  _aptAdvances = st.advances.map(a => ({ ...a, apt_number: apt.number }));
  // An old debt must stay payable from here, so it is listed whatever its age.
  const shownFees = _aptFees.filter((f, i) => f.status !== "paid" ||
    (!_aptUnpaidOnly && (_aptAllMonths || i < APT_FEES_SHOWN)));
  const owner = d.owner;
  const archived = !!apt.archived_at;

  document.getElementById("aptDetail").innerHTML = `
    <div class="detail-header">
      <button class="btn btn-secondary btn-sm mobile-back" onclick="backToAptList()">← Всички апартаменти</button>
      <div>
        <div class="detail-title">Апартамент № ${esc(apt.number)}
          ${st.total_owed > 0 ? `<span class="badge badge-red">Дължи ${fmt(st.total_owed)} · ${plural(unpaidCount, "месец", "месеца")}</span>`
            : _aptFees.length ? '<span class="badge badge-green">Няма задължения</span>' : ''}
          ${st.credit_balance > 0 ? `<span class="badge badge-blue">Аванс ${fmt(st.credit_balance)}</span>` : ''}</div>
        ${owner ? `<div class="detail-owner">${esc(owner.full_name)}${owner.phone ? ` · <span class="whole">${phoneHtml(owner.phone)}</span>` : ''}</div>` : ''}
        <div class="text-muted text-sm">Етаж ${apt.floor || '—'} · ${numText(apt.area_m2) || '—'} м² · ${numText(apt.ideal_parts) || '—'} ид. ч.${apt.has_dog ? ` · ${apt.has_dog > 1 ? apt.has_dog + ' × ' : ''}🐕` : ''}${apt.uses_elevator === 0 ? ' · <span class="badge badge-gray">без асансьор</span>' : ''}</div>
        <div style="margin-top:6px">${archived
          ? `<span class="badge badge-gray" title="Не участва в новите такси; историята му е запазена">Архивиран на ${escAttr(fmtDate(apt.archived_at))}</span>`
          : verifiedBadge(apt)}</div>
      </div>
      <div class="flex gap-2" style="flex-wrap:wrap;justify-content:flex-end">
        ${archived ? `
        <button class="btn btn-primary btn-sm" onclick="restoreApt(${apt.id})">↺ Възстанови</button>` : `
        <button class="btn btn-secondary btn-sm"
                onclick="toggleAptVerified(${apt.id}, ${apt.verified_at ? 'false' : 'true'})"
                title="Сверете данните за апартамента, собственика и живущите">${
          apt.verified_at ? '✕ Отмени проверката' : '✓ Потвърди данните'}</button>
        <button class="btn btn-secondary btn-sm" onclick="editApt(${apt.id})">✎ Редактирай</button>
        <button class="btn btn-quiet-danger btn-sm" onclick="deleteApt(${apt.id})">${d.has_history ? 'Архивирай' : 'Изтрий'}</button>`}
      </div>
    </div>

    <div style="padding:0 20px 20px">
      <!-- Fees & payments section: same buttons and dialogs as Финанси → Такси -->
      <div class="flex-between mt-4" style="margin-bottom:8px;gap:12px;flex-wrap:wrap">
        <div class="bold">Такси и плащания${unpaidCount ? ` <span class="badge badge-amber" style="margin-left:4px" title="Неплатени">${unpaidCount}</span>` : ''}</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <label class="checkbox-row text-sm" style="margin:0">
            <input type="checkbox" ${_aptUnpaidOnly ? 'checked' : ''} onchange="_aptUnpaidOnly=this.checked;loadAptDetail(${apt.id})">
            <span>Само неплатени</span>
          </label>
          <a class="btn btn-secondary btn-sm" href="/api/export/apartment-fees/${apt.id}.csv" title="Таксите на апартамента за всички месеци като файл за Excel">⬇ Excel</a>
          <button class="btn btn-secondary btn-sm" onclick="aptStatementPdf(${apt.id})"
                  title="Извлечение за всички месеци — може да се даде на собственика като известие">📄 Извлечение (PDF)</button>
          <button class="btn btn-secondary btn-sm" onclick="recordAdvancePayment(${apt.id},_aptDetail.apartment.number,'apt',_aptDetail.apartment.payment_method)"
                  title="Авансово плащане за апартамента">💳 Аванс</button>
          ${archived ? '' : `<button class="btn ${_aptFees.length ? 'btn-secondary' : 'btn-primary'} btn-sm" onclick="generateAptFee()"
                  title="Такса за избран месец само за този апартамент">⟳ Генерирай такса</button>`}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <label for="aptPm" class="text-sm">Обичаен начин на плащане:</label>
        <select id="aptPm" class="period-select" title="Новите такси на апартамента се генерират с този начин на плащане"
                onchange="setAptPaymentMethod(this.value)">
          ${apt.payment_method ? '' : '<option value="" selected>— не е избран —</option>'}
          ${_pmOptions(apt.payment_method || "none")}
          ${apt.payment_method ? '<option value="">— без избор —</option>' : ''}
        </select>
      </div>
      <div class="table-wrap fees">
        <table>
          <thead><tr><th>Месец</th><th>Начислено</th><th>Платено</th><th>Дължимо</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            ${shownFees.length ? shownFees.map(f => _feeRow(f, "apt")).join("") :
              _emptyRow(6, _aptFees.length ? "Всички такси на апартамента са платени ✓" : "Още няма начислени такси")}
          </tbody>
        </table>
      </div>
      <div class="totals-bar">
        <span>Платено: <strong style="color:var(--green)">${fmt(st.total_paid)}</strong></span>
        <span>Дължимо: <strong style="color:${st.total_owed > 0 ? 'var(--red)' : 'var(--green)'}">${fmt(st.total_owed)}</strong></span>
        <span>Начислено общо: <strong>${fmt(st.total_billed)}</strong></span>
        ${st.credit_balance > 0 ? `<span>Неизползван аванс: <strong style="color:var(--green)">${fmt(st.credit_balance)}</strong></span>` : ''}
      </div>
      ${!_aptUnpaidOnly && _aptFees.length > shownFees.length ? `<div class="text-muted text-sm" style="margin-top:6px">Показани са последните ${APT_FEES_SHOWN} месеца и по-старите неплатени.
        <button class="btn btn-secondary btn-sm" onclick="_aptAllMonths=true;loadAptDetail(${apt.id})">Покажи всички</button></div>` : ''}

      ${_aptAdvances.length ? `
      <div class="bold" style="margin:20px 0 8px">Авансови плащания</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Дата</th><th>Сума</th><th>Остатък</th><th>Плащане</th><th>Бележка</th><th></th></tr></thead>
          <tbody>${_aptAdvances.map(a => _advanceRow(a, "apt")).join("")}</tbody>
        </table>
      </div>` : ''}

      <!-- Owner section -->
      <div class="flex-between" style="margin:24px 0 8px">
        <div class="bold">Собственик</div>
        <button class="btn btn-secondary btn-sm" onclick="editOwner(${apt.id})">✎ Редактирай</button>
      </div>
      <div class="card" style="margin-bottom:20px">
        <div class="info-grid">
          <div class="info-row"><span class="info-label">Три имена</span><span class="info-value">${esc(owner?.full_name)}</span></div>
          <div class="info-row"><span class="info-label">ЕГН</span><span class="info-value">${esc(owner?.egn)}</span></div>
          <div class="info-row"><span class="info-label">Телефон</span><span class="info-value">${phoneHtml(owner?.phone) || "—"}</span></div>
          <div class="info-row"><span class="info-label">Е-поща</span><span class="info-value">${esc(owner?.email)}</span></div>
          <div class="info-row" style="grid-column:1/-1"><span class="info-label">Адрес</span><span class="info-value">${esc(owner?.address)}</span></div>
          ${owner ? `<div class="info-row" style="grid-column:1/-1"><span class="info-label">Живее тук</span><span class="info-value">${
            d.owner_is_resident ? 'Да — брои се като живущ' : 'Не'}</span></div>` : ''}
        </div>
      </div>

      <!-- Residents section -->
      <div class="flex-between" style="margin-bottom:8px">
        <div class="bold">Живущи</div>
        <button class="btn btn-secondary btn-sm" onclick="addResident(${apt.id})">+ Добави живущ</button>
      </div>
      <div class="table-wrap" style="margin-bottom:20px">
        <table>
          <thead><tr><th>Три имена</th><th>ЕГН</th><th>Телефон</th><th>Роля</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            ${d.residents.length ? d.residents.map(r => `
              <tr>
                <td class="${r.active ? '' : 'muted'}">${esc(r.full_name)}</td>
                <td class="mono muted">${esc(r.egn)}</td>
                <td class="muted">${phoneHtml(r.phone) || "—"}</td>
                <td>${roleLabel(r.role)}</td>
                <td>${r.active ? '<span class="badge badge-green">Активен</span>' : '<span class="badge badge-gray">Неактивен</span>'}</td>
                <td>
                  <div class="flex gap-2">
                    <button class="btn btn-secondary btn-sm btn-icon" title="Редактирай" aria-label="Редактирай" onclick="editResident(${r.id},${apt.id})">✎</button>
                    <button class="btn btn-quiet-danger btn-sm btn-icon" title="Изтрий" aria-label="Изтрий" onclick="deleteResident(${r.id},${apt.id})">✕</button>
                  </div>
                </td>
              </tr>`).join("") :
              `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text4)">Няма живущи</td></tr>`}
          </tbody>
        </table>
      </div>

      <!-- Chips section -->
      <div class="flex-between" style="margin-bottom:8px">
        <div class="bold">Чипове за достъп</div>
        <button class="btn btn-secondary btn-sm" onclick="addChip(${apt.id})">+ Добави чип</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Номер</th><th>Издаден на</th><th>Дата</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            ${d.chips.length ? d.chips.map(c => `
              <tr>
                <td class="mono">${esc(c.chip_number)}</td>
                <td>${esc(c.issued_to)}</td>
                <td class="muted">${esc(fmtDate(c.issued_date))}</td>
                <td>${chipStatusBadge(c.status)}</td>
                <td>
                  <div class="flex gap-2" style="align-items:center">
                    <button class="btn btn-secondary btn-sm btn-icon" title="Редактирай" aria-label="Редактирай" onclick="editChip(${c.id},${apt.id})">✎</button>
                    <select class="chip-status-select" aria-label="Статус на чипа" onchange="updateChipStatus(${c.id},this.value,${apt.id})">
                      <option value="active"  ${c.status==='active'  ?'selected':''}>Активен</option>
                      <option value="blocked" ${c.status==='blocked' ?'selected':''}>Блокиран</option>
                      <option value="lost"    ${c.status==='lost'    ?'selected':''}>Изгубен</option>
                    </select>
                    <button class="btn btn-quiet-danger btn-sm btn-icon" title="Изтрий" aria-label="Изтрий" onclick="deleteChip(${c.id},${apt.id})">✕</button>
                  </div>
                </td>
              </tr>`).join("") :
              `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text4)">Няма чипове</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>`;
}

// After any change to the fees or advances made from the apartment detail.
function reloadAptFees() {
  loadApartments();          // the list shows who owes
  if (_selectedAptId) loadAptDetail(_selectedAptId);
}

// How the apartment usually pays. New fees are generated with it; for the
// unpaid ones already there the user is asked.
async function setAptPaymentMethod(method) {
  const apt = _aptDetail.apartment;
  const others = method ? _aptFees.filter(f => f.status !== "paid" &&
    !(f.paid_amount - (f.credit_applied || 0) > 0.005) &&
    (f.payment_method || "bank") !== method).length : 0;
  let update_unpaid = false;
  if (others > 0) {
    const answer = await confirmDialog(
      `Новите такси на ап. ${apt.number} ще се генерират с начин „${_pmLabel(method)}“.\n\n` +
      `Да се смени ли и по вече генерираните неплатени такси (${others} бр.)? ` +
      "Платените не се променят.",
      { title: "Начин на плащане", okLabel: "Смени и по тях", altLabel: "Само за новите", danger: false });
    if (!answer) {
      setVal("aptPm", apt.payment_method);   // nothing was saved — show what is stored
      return;
    }
    update_unpaid = answer === true;
  }
  try {
    await api.put(`/api/apartments/${apt.id}/payment-method`, { payment_method: method, update_unpaid });
    toast(method ? `Начин на плащане: ${_pmLabel(method)}` : "Начинът на плащане е изчистен", "success");
  } finally {
    reloadAptFees();   // on failure too: the list must show what is stored
  }
}

// "Генерирай таксите" for this apartment only — e.g. it was added after the
// month was generated, or its residents changed.
function generateAptFee() {
  const apt = _aptDetail.apartment;
  const periods = buildPeriods(60, FIN_MONTHS_AHEAD);
  const current = periods[FIN_MONTHS_AHEAD];
  openModal(`Генериране на такса — Ап. ${apt.number}`, `
    <div class="form-grid">
      <div class="form-group"><label for="gPeriod">Месец</label>
        <select id="gPeriod">${periods.map(p =>
          `<option value="${p}" ${p === current ? "selected" : ""}>${periodLabel(p)}${p === current ? " (текущ)" : ""}</option>`).join("")}</select>
      </div>
    </div>
    <div style="margin-top:10px;font-size:12px;color:var(--text3);line-height:1.5">
      Изчислява се по тарифата за месеца и сегашните живущи и кучета. Таксите на
      другите апартаменти не се променят. Наличен аванс се прилага веднага.
    </div>`, async () => {
    const period = formVal("gPeriod");
    const old = _aptFees.find(f => f.period === period);
    if (old && old.status !== "pending") {
      toast(`По таксата за ${periodLabel(period)} има плащане — не се прегенерира`, "error");
      return;
    }
    closeModal();
    if (old && !await confirmDialog(
        `Таксата за ${periodLabel(period)} вече е генерирана.\n` +
        "Да се преизчисли ли с актуалните данни (живущи, кучета, тарифа)?\n" +
        "Ръчната корекция и начинът на плащане се запазват.",
        { title: "Прегенериране", okLabel: "Прегенерирай", danger: false })) return;
    const r = await api.post(`/api/finance/fees/generate/${period}`,
                             { apt_id: apt.id, regenerate: !!old });
    reloadAptFees();
    if (r.generated) toast(`Генерирана такса за ${periodLabel(period)}`, "success");
    else toast("Няма тарифа за този месец — задайте я от Финанси → ⚙ Такси", "error");
  });
}

async function deleteAptFee(feeId) {
  const fee = _aptFees.find(f => f.id === feeId);
  if (!fee) return;
  if (!await confirmDialog(
      `Изтриване на таксата за ${periodLabel(fee.period)} — ${fmt(fee.final_amount)}?\n\n` +
      (fee.adjustment || fee.adjustment_note ? "Ръчната корекция по нея ще се загуби.\n\n" : "") +
      "Таксите на другите апартаменти не се променят. Таксата може да се генерира отново.",
      { title: "Изтриване на такса", okLabel: "Изтрий таксата" })) return;
  const r = await api.del(`/api/finance/fees/${fee.period}?apt_id=${fee.apt_id}`);
  reloadAptFees();
  if (r.deleted) toast("Таксата е изтрита", "success");
  else toast("По таксата вече има плащане — не е изтрита", "error");
}

async function aptStatementPdf(id) {
  await openGeneratedPdf(`/api/reports/generate-statement/${id}`);
}

// ── Data verification ─────────────────────────────────────
// The mark says "someone checked this apartment, its owner and its residents
// against reality". The server clears it on the next edit to any of the three,
// so always reload from the server after this call — never patch the badge
// locally, or the UI will show a tick the database no longer holds.
async function toggleAptVerified(id, verified) {
  try {
    await api.post(`/api/apartments/${id}/verify`, { verified });
    await loadApartments();
    await loadAptDetail(id);
    toast(verified ? "Данните са потвърдени" : "Потвърждението е отменено", "success");
  } catch (e) { toast("Грешка: " + e.message, "error"); }
}

function roleLabel(r) {
  return {owner:'Собственик',tenant:'Наемател',resident:'Живущ'}[r] || r;
}

// ── Apartment CRUD ────────────────────────────────────────────
function showAddApt() {
  openModal("Нов апартамент", aptForm(), async () => {
    try {
      await api.post("/api/apartments", getAptFormData());
      closeModal(); await loadApartments(); toast("Апартаментът е добавен", "success");
    } catch(e) { toast("Грешка: " + e.message, "error"); }
  });
}

async function editApt(id) {
  const apt = _apartments.find(a => a.id === id);
  openModal("Редактирай апартамент", aptForm(apt), async () => {
    try {
      await api.put(`/api/apartments/${id}`, getAptFormData());
      closeModal(); await loadApartments(); await loadAptDetail(id); toast("Записано", "success");
    } catch(e) { toast("Грешка: " + e.message, "error"); }
  });
}

async function deleteApt(id) {
  const apt = _apartments.find(a => a.id === id);
  const who = apt ? `Ап. № ${apt.number}` : "апартамента";
  // An apartment with money history is archived, never erased — its fees and
  // payments must stay in the past reports and in the safe balance.
  const hasHistory = _aptDetail && _aptDetail.apartment.id === id && _aptDetail.has_history;
  const ok = hasHistory
    ? await confirmDialog(
        `Архивиране на ${who}?\n\n` +
        "Апартаментът има такси или плащания, затова не се изтрива, а се архивира: " +
        "изчезва от списъка и за него не се начисляват нови такси, " +
        "но всичко платено остава в отчетите и в наличностите.\n" +
        "Може да бъде възстановен по всяко време (отметка „Покажи архивираните“).",
        { title: "Архивиране на апартамент", okLabel: "Архивирай" })
    : await confirmDialog(
        `Изтриване на ${who}?\n` +
        "Изтриват се и собственикът, живущите и чиповете му. " +
        "Апартаментът няма такси и плащания, така че отчетите не се променят.",
        { title: "Изтриване на апартамент" });
  if (!ok) return;
  const r = await api.del(`/api/apartments/${id}`);
  _selectedAptId = null;
  _aptDetail = null;
  document.getElementById("aptDetail").innerHTML = `<div class="detail-empty">← Изберете апартамент</div>`;
  hideAptDetail();
  replaceScreen({ page: "apartments" });
  await loadApartments();
  toast(r.result === "archived" ? "Апартаментът е архивиран" : "Изтрито", "success");
}

async function restoreApt(id) {
  await api.post(`/api/apartments/${id}/restore`, {});
  await loadApartments(); await loadAptDetail(id);
  toast("Апартаментът е възстановен", "success");
}

// ── Import from a spreadsheet ─────────────────────────────────
// First-time setup: paste the rows straight from Excel (tab-separated) or a
// CSV (semicolon / comma). Columns, in order:
//   номер ; етаж ; кв.м ; ид.части ; собственик ; телефон ; е-поща ; живее тук (да/не)
function _parseAptRows(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : (lines[0].includes(";") ? ";" : ",");
  const num = v => {
    const n = parseFloat(String(v || "").replace(",", "."));
    return isNaN(n) ? null : n;
  };
  const rows = [];
  for (const line of lines) {
    const c = line.split(sep).map(x => x.trim().replace(/^"|"$/g, ""));
    // Skip a header row ("Номер", "Апартамент", "№" …)
    if (!rows.length && /^(номер|апартамент|ап\.?|№|number)/i.test(c[0])) continue;
    if (!c[0]) continue;
    rows.push({
      number: c[0], floor: num(c[1]), area_m2: num(c[2]), ideal_parts: num(c[3]),
      owner_name: c[4] || "", owner_phone: c[5] || "", owner_email: c[6] || "",
      owner_lives_here: /^(да|yes|y|1|x|х)$/i.test(c[7] || ""),
    });
  }
  return rows;
}

function showImportApts() {
  openModal("Импорт на апартаменти", `
    <div style="font-size:13px;line-height:1.6;margin-bottom:10px">
      Копирайте редовете от Excel и ги поставете тук (или изберете CSV файл).
      Колони, в този ред — само номерът е задължителен:
      <div class="mono" style="margin:6px 0;padding:8px 10px;background:var(--surface2);border-radius:6px;font-size:12px">
        номер ; етаж ; кв.м ; ид.части ; собственик ; телефон ; е-поща ; живее тук (да/не)
      </div>
      Вече съществуващите номера се пропускат — нищо не се презаписва.
    </div>
    <div class="form-group full">
      <textarea id="impText" aria-label="Редове от Excel" rows="9" style="font-family:monospace;font-size:12px" placeholder="1;1;65,5;2,35;Иван Иванов;0888123456;;да"></textarea>
    </div>
    <div style="margin-top:8px"><input type="file" id="impFile" aria-label="CSV файл" accept=".csv,.txt" onchange="_loadImportFile(this)"></div>
    <div id="impPreview" class="text-muted text-sm" style="margin-top:8px"></div>`, async () => {
    const rows = _parseAptRows(document.getElementById("impText").value);
    if (!rows.length) { toast("Няма разпознати редове", "error"); return; }
    const r = await api.post("/api/apartments/import", { rows });
    closeModal(); await loadApartments();
    toast(`Добавени ${r.created} апартамента` +
          (r.skipped.length ? `; пропуснати (вече съществуват): ${r.skipped.join(", ")}` : ""),
          "success");
  });
  const ta = document.getElementById("impText");
  ta.addEventListener("input", () => {
    const n = _parseAptRows(ta.value).length;
    document.getElementById("impPreview").textContent = n ? `Разпознати редове: ${n}` : "";
  });
}

function _loadImportFile(input) {
  const f = input.files && input.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const ta = document.getElementById("impText");
    ta.value = String(reader.result).replace(/^\ufeff/, "");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  };
  reader.readAsText(f, "utf-8");
}

function aptForm(apt) {
  return `<div class="form-grid">
    <div class="form-group"><label for="fNum">Номер *</label><input id="fNum" value="${escAttr(apt?.number)}"></div>
    <div class="form-group"><label for="fFloor">Етаж</label><input id="fFloor" type="number" value="${apt?.floor||''}"></div>
    <div class="form-group"><label for="fArea">Кв. м</label><input id="fArea" inputmode="decimal" value="${numText(apt?.area_m2)}"></div>
    <div class="form-group"><label for="fIdeal">Ид. части</label><input id="fIdeal" inputmode="decimal" value="${numText(apt?.ideal_parts)}"></div>
    <div class="form-group"><label for="aDog">Кучета (бр.)</label><input id="aDog" type="number" min="0" value="${apt?.has_dog||0}"></div>
    <div class="form-group full">
      <div class="checkbox-row"><input type="checkbox" id="aElev" ${apt==null||apt?.uses_elevator!==0?'checked':''}><label for="aElev">Използва асансьор (начислява се такса асансьор)</label></div>
    </div>
    <div class="form-group full"><label for="fNotes">Бележки</label><textarea id="fNotes">${escAttr(apt?.notes)}</textarea></div>
  </div>`;
}
function getAptFormData() {
  if (!formVal("fNum")) throw new Error("Въведете номер на апартамента");
  return { number: formVal("fNum"), floor: parseInt(formVal("fFloor"))||null,
           area_m2: formVal("fArea"), ideal_parts: formVal("fIdeal"),
           has_dog: parseInt(formVal("aDog"))||0,
           uses_elevator: formBool("aElev"),
           notes: formVal("fNotes") };
}

// ── Owner ─────────────────────────────────────────────────────
// The owner is typed in ONCE. "Живее в апартамента" keeps a matching row in
// the residents list (role: owner), so they are counted for the per-resident
// fee without being entered a second time. The server keeps the two in step.
function editOwner(aptId) {
  api.get(`/api/apartments/${aptId}/detail`).then(d => {
    const o = d.owner || {};
    // New owner → assume they live there (the common case); existing owner →
    // show what the residents list actually says.
    const livesHere = d.owner ? d.owner_is_resident : true;
    openModal("Собственик", `<div class="form-grid">
      <div class="form-group full"><label for="oName">Три имена *</label><input id="oName" value="${escAttr(o.full_name)}"></div>
      <div class="form-group"><label for="oEgn">ЕГН</label><input id="oEgn" inputmode="numeric" maxlength="10" value="${escAttr(o.egn)}"></div>
      <div class="form-group"><label for="oPhone">Телефон</label><input id="oPhone" inputmode="tel" value="${escAttr(o.phone)}"></div>
      <div class="form-group full"><label for="oEmail">Е-поща</label><input id="oEmail" type="email" value="${escAttr(o.email)}"></div>
      <div class="form-group full"><label for="oAddr">Адрес</label><input id="oAddr" value="${escAttr(o.address)}"></div>
      <div class="form-group full">
        <div class="checkbox-row"><input type="checkbox" id="oLives" ${livesHere ? 'checked' : ''}><label for="oLives">Живее в апартамента — добави го и като живущ</label></div>
        <div class="text-muted text-sm" style="margin-top:4px;line-height:1.5">
          С отметката собственикът се записва автоматично и в списъка „Живущи“
          (без повторно въвеждане) и се брои за таксата на живущ. Без нея не се брои.
        </div>
      </div>
      <div class="form-group full"><label for="oNotes">Бележки</label><textarea id="oNotes">${escAttr(o.notes)}</textarea></div>
    </div>`, async () => {
      if (!formVal("oName")) { toast("Въведете трите имена", "error"); return; }
      if (!_egnOk(formVal("oEgn"))) { toast("ЕГН трябва да е 10 цифри", "error"); return; }
      await api.post(`/api/apartments/${aptId}/owner`, {
        full_name: formVal("oName"), egn: formVal("oEgn"),
        phone: formVal("oPhone"), email: formVal("oEmail"),
        address: formVal("oAddr"), notes: formVal("oNotes"),
        lives_here: formBool("oLives")
      });
      closeModal(); await loadApartments(); await loadAptDetail(aptId); toast("Записано", "success");
    });
  });
}

// Empty is fine (ЕГН is optional); otherwise exactly 10 digits.
function _egnOk(v) {
  return !v || /^\d{10}$/.test(v);
}

// ── Residents ─────────────────────────────────────────────────
function residentForm(r) {
  return `<div class="form-grid">
    <div class="form-group full"><label for="rName">Три имена *</label><input id="rName" value="${escAttr(r?.full_name)}"></div>
    <div class="form-group"><label for="rEgn">ЕГН</label><input id="rEgn" inputmode="numeric" maxlength="10" value="${escAttr(r?.egn)}"></div>
    <div class="form-group"><label for="rPhone">Телефон</label><input id="rPhone" inputmode="tel" value="${escAttr(r?.phone)}"></div>
    <div class="form-group full"><label for="rEmail">Е-поща</label><input id="rEmail" type="email" value="${escAttr(r?.email)}"></div>
    <div class="form-group">
      <label for="rRole">Роля</label>
      <select id="rRole">
        <option value="resident" ${r?.role==='resident'?'selected':''}>Живущ</option>
        <option value="owner"    ${r?.role==='owner'   ?'selected':''}>Собственик</option>
        <option value="tenant"   ${r?.role==='tenant'  ?'selected':''}>Наемател</option>
      </select>
    </div>
    <div class="form-group" style="justify-content:flex-end;padding-top:20px">
      <div class="checkbox-row"><input type="checkbox" id="rActive" ${r==null||r?.active?'checked':''}><label for="rActive">Активен</label></div>
    </div>
  </div>`;
}

function _residentOk() {
  if (!formVal("rName")) { toast("Въведете трите имена", "error"); return false; }
  if (!_egnOk(formVal("rEgn"))) { toast("ЕГН трябва да е 10 цифри", "error"); return false; }
  return true;
}

function addResident(aptId) {
  openModal("Добави живущ", residentForm(null), async () => {
    if (!_residentOk()) return;
    try {
      await api.post("/api/residents", {
        apt_id: aptId, full_name: formVal("rName"), egn: formVal("rEgn"),
        phone: formVal("rPhone"), email: formVal("rEmail"),
        role: formVal("rRole")
      });
      closeModal(); await loadApartments(); await loadAptDetail(aptId); toast("Живущият е добавен", "success");
    } catch(e) { toast("Грешка: " + e.message, "error"); }
  });
}

async function editResident(rid, aptId) {
  const conn_data = await api.get(`/api/apartments/${aptId}/detail`);
  const r = conn_data.residents.find(x => x.id === rid);
  openModal("Редактирай живущ", residentForm(r), async () => {
    if (!_residentOk()) return;
    try {
      await api.put(`/api/residents/${rid}`, {
        full_name: formVal("rName"), egn: formVal("rEgn"),
        phone: formVal("rPhone"), email: formVal("rEmail"),
        role: formVal("rRole"), active: formBool("rActive")
      });
      closeModal(); await loadApartments(); await loadAptDetail(aptId); toast("Записано", "success");
    } catch(e) { toast("Грешка: " + e.message, "error"); }
  });
}

async function deleteResident(rid, aptId) {
  if (!await confirmDialog("Изтриване на живущия?\nЗа временно отсъствие използвайте „Неактивен“ вместо изтриване.")) return;
  await api.del(`/api/residents/${rid}`);
  await loadApartments(); await loadAptDetail(aptId); toast("Изтрито", "success");
}

// ── Chips ─────────────────────────────────────────────────────
function addChip(aptId) {
  openModal("Добави чип", `<div class="form-grid">
    <div class="form-group"><label for="cNum">Номер на чип *</label><input id="cNum"></div>
    <div class="form-group"><label for="cTo">Издаден на</label><input id="cTo"></div>
    <div class="form-group"><label for="cDate">Дата</label><input id="cDate" type="date" value="${todayISO()}"></div>
    <div class="form-group">
      <label for="cStatus">Статус</label>
      <select id="cStatus"><option value="active">Активен</option><option value="blocked">Блокиран</option><option value="lost">Изгубен</option></select>
    </div>
    <div class="form-group full"><label for="cNotes">Бележка</label><input id="cNotes"></div>
  </div>`, async () => {
    try {
      await api.post("/api/chips", { apt_id: aptId, chip_number: formVal("cNum"),
        issued_to: formVal("cTo"), issued_date: formVal("cDate"),
        status: formVal("cStatus"), notes: formVal("cNotes") });
      closeModal(); await loadAptDetail(aptId); toast("Чипът е добавен", "success");
    } catch(e) { toast("Грешка: " + e.message, "error"); }
  });
}

function editChip(chipId, aptId) {
  const c = _aptDetail && _aptDetail.chips.find(x => x.id === chipId);
  if (!c) return;
  const opt = (v, l) => `<option value="${v}" ${c.status === v ? 'selected' : ''}>${l}</option>`;
  openModal("Редактирай чип", `<div class="form-grid">
    <div class="form-group"><label for="cNum">Номер на чип *</label><input id="cNum" value="${escAttr(c.chip_number)}"></div>
    <div class="form-group"><label for="cTo">Издаден на</label><input id="cTo" value="${escAttr(c.issued_to)}"></div>
    <div class="form-group"><label for="cDate">Дата</label><input id="cDate" type="date" value="${escAttr(c.issued_date)}"></div>
    <div class="form-group">
      <label for="cStatus">Статус</label>
      <select id="cStatus">${opt("active", "Активен")}${opt("blocked", "Блокиран")}${opt("lost", "Изгубен")}</select>
    </div>
    <div class="form-group full"><label for="cNotes">Бележка</label><input id="cNotes" value="${escAttr(c.notes)}"></div>
  </div>`, async () => {
    if (!formVal("cNum")) { toast("Въведете номер на чипа", "error"); return; }
    await api.put(`/api/chips/${chipId}`, { chip_number: formVal("cNum"),
      issued_to: formVal("cTo"), issued_date: formVal("cDate"),
      status: formVal("cStatus"), notes: formVal("cNotes") });
    closeModal(); await loadAptDetail(aptId); toast("Записано", "success");
  });
}

async function updateChipStatus(chipId, status, aptId) {
  await api.put(`/api/chips/${chipId}`, { status });
  await loadAptDetail(aptId);
}

async function deleteChip(chipId, aptId) {
  if (!await confirmDialog("Изтриване на чипа?")) return;
  await api.del(`/api/chips/${chipId}`);
  await loadAptDetail(aptId); toast("Изтрито", "success");
}

// ── Init apartments page ──────────────────────────────────────
function initApartmentsPage() {
  document.getElementById("page-apartments").innerHTML = `
    <div class="page-header">
      <div class="page-title">Апартаменти</div>
      <div class="page-actions">
        <label class="checkbox-row text-sm" style="margin:0" title="Архивирани са апартаментите, които са „изтрити“, но имат финансова история">
          <input type="checkbox" ${_showArchived ? 'checked' : ''} onchange="_showArchived=this.checked;loadApartments()">
          <span>Покажи архивираните</span>
        </label>
        <input class="search-input" id="aptSearch" placeholder="Търсене: име, ЕГН, телефон…" aria-label="Търсене по номер, собственик или живущ — име, ЕГН, телефон, имейл" oninput="renderAptList(_apartments)">
        <button class="btn btn-secondary" onclick="showImportApts()" title="Много апартаменти наведнъж — от Excel или CSV">⬆ Импорт</button>
        <button class="btn btn-primary" onclick="showAddApt()">+ Нов апартамент</button>
      </div>
    </div>
    <div class="split" style="flex:1;overflow:hidden">
      <div class="split-left">
        <div class="apt-list" id="aptListInner">
          <div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Зареждане…</div></div>
        </div>
      </div>
      <div class="split-right" id="aptDetail">
        <div class="detail-empty">← Изберете апартамент</div>
      </div>
    </div>`;
  loadApartments();
}
