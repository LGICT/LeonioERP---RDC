'use strict';
/* ============ Fuel (v0.31, Gap 19, decision 15) ============
   Inventory → Fuel replaces the Daily Fuel Monitoring Excel:
   · Fuel setup per company: which items are fuel, which locations are tanks, the safety stock (80,000 L) and the
     tolerance for dip-stick readings. The safety stock is kept as a Stock Level per tank, so the low-stock alert,
     Inventory Status and the Role Center tile work for fuel too.
   · Fuel issue (fuel ticket): fuel from a tank to a piece of equipment, with the hour-meter / odometer reading,
     operator and ticket no. Posts like a material release: out of the tank at moving-average cost, charged to the
     item's issuance account with the equipment (fixed asset) on the G/L line, so Cost per Equipment shows it.
   · Daily tank reading: the dip-stick litres against the book quantity at that date; a variance beyond the tolerance
     is flagged and can be turned into an Item Journal draft (positive or negative adjustment) for the warehouse.
   · Dashboard: per tank the stock, safety stock, average daily issue (last 14 days), days of cover, last reading and
     variance; per equipment the litres, cost and litres per hour / km from the meter readings. */

const FUEL_DEFAULT = { items: [], tanks: [], safety: 80000, tolPct: 0.5 };
const fuelCfg = co => Object.assign({}, FUEL_DEFAULT, ((DB.settings.fuel || {})[co]) || {});
const FUEL = { tab: 'dash', from: '', to: '', eq: '' };
const fuelLog = co => (DB.fuelLog || []).filter(x => x.company === co);
const bookQty = (co, item, loc, date) => r4(sum(DB.itemLedger.filter(e => e.company === co && e.item === item && e.location === loc && e.date <= date), 'qty'));
const fuelUom = (co, item) => (itemOf(item, co) || {}).uom || 'L';
const _permMigrate_fu = permMigrate;
permMigrate = function () { let ch = _permMigrate_fu(); if (!DB.fuelLog) { DB.fuelLog = []; ch = true; } return ch; };

/* ---------- setup ---------- */
function fuelSetup() {
  const co = S.company, c = fuelCfg(co), items = M(co).items.filter(i => i.type === 'Inventory' && STATUS_USABLE(i));
  const guess = items.filter(i => /\b(diesel|gasoline|gasoil|fuel|bunker|kerosene|petrol)\b/i.test(i.description || '')).map(i => i.no);
  const sel = c.items.length ? c.items : guess, locs = M(co).locations.filter(l => !l.inTransit);
  modal(`Fuel setup – ${co}`, `<div class="form-grid">
      <label class="fld w3"><span>Fuel items (Ctrl+click to choose several)</span><select id="fs_items" multiple size="6">${items.filter(i => sel.includes(i.no) || guess.includes(i.no) || /oil|lub|diesel|fuel|gas/i.test(i.description || '')).map(i => `<option value="${esc(i.no)}" ${sel.includes(i.no) ? 'selected' : ''}>${esc(i.no)} – ${esc(i.description)}</option>`).join('')}</select></label>
      <label class="fld w3"><span>Tank locations</span><select id="fs_tanks" multiple size="5">${locs.map(l => `<option value="${esc(l.code)}" ${c.tanks.includes(l.code) ? 'selected' : ''}>${esc(l.code)} – ${esc(l.name || '')}</option>`).join('')}</select></label>
      <label class="fld"><span>Safety stock per tank (L)</span><input type="number" id="fs_safety" value="${esc(c.safety)}"></label>
      <label class="fld"><span>Reading tolerance (% of book)</span><input type="number" step="any" id="fs_tol" value="${esc(c.tolPct)}"></label></div>
    <p class="small muted">The safety stock is saved as a Stock Level (minimum) for each fuel item in each tank, so the low-stock alert covers it. Only items whose description looks like fuel or oil are offered; ask for others to be added.</p>`, async () => {
    const v = { items: [...$('#fs_items').selectedOptions].map(o => o.value), tanks: [...$('#fs_tanks').selectedOptions].map(o => o.value), safety: num($('#fs_safety').value), tolPct: num($('#fs_tol').value) };
    if (!v.items.length || !v.tanks.length) { toast('Choose at least one fuel item and one tank.', 'err'); return false; }
    const ok = await commit(() => {
      if (!can('setup', 'create') && !can('items', 'create')) fail('Only Supply Chain or the System Admin can change the fuel setup.');
      DB.settings.fuel = DB.settings.fuel || {}; DB.settings.fuel[co] = v; DB.stockLevels = DB.stockLevels || [];
      for (const t of v.tanks) for (const it of v.items) { const s = DB.stockLevels.find(x => x.company === co && x.item === it && x.location === t);
        if (s) s.min = v.safety; else DB.stockLevels.push({ id: uid(), company: co, item: it, location: t, min: v.safety, reorderQty: 0, vendor: '', notes: 'Fuel safety stock (Fuel setup)' }); }
    }, `Fuel setup: ${v.items.length} item(s), tanks ${v.tanks.join(', ')}, safety ${v.safety} L`, co);
    if (ok !== false) render(); else return false;
  }, 'Save', true);
}

/* ---------- fuel issue ---------- */
function fuelIssueForm() {
  const co = S.company, c = fuelCfg(co);
  return `<div class="card"><h3>Issue fuel (fuel ticket)</h3><div class="form-grid">
    <label class="fld"><span>Date *</span><input type="date" id="fi_date" value="${today()}"></label><label class="fld"><span>Fuel ticket no.</span><input id="fi_ticket"></label>
    <label class="fld"><span>Tank *</span><select id="fi_tank">${optionsHtml(c.tanks.map(t => [t, t]), '', false)}</select></label>
    <label class="fld"><span>Fuel *</span><select id="fi_item">${optionsHtml(c.items.map(i => [i, `${i} – ${(itemOf(i, co) || {}).description || ''}`]), '', false)}</select></label>
    <label class="fld w2"><span>Equipment / vessel *</span>${pickHtml('fi_eq', 'fixedAssets', '', '')}</label>
    <label class="fld"><span>Litres *</span><input type="number" step="any" id="fi_qty"></label><label class="fld"><span>Hour meter / odometer</span><input type="number" step="any" id="fi_meter"></label>
    <label class="fld"><span>Operator / driver</span><input id="fi_op"></label><label class="fld"><span>Issued by</span><input id="fi_by" value="${esc(curUser().name)}"></label></div>
    <div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn primary" onclick="fuelIssue()">Post fuel issue</button></div></div>`;
}
async function fuelIssue() {
  const co = S.company, v = { date: $('#fi_date').value, ticket: $('#fi_ticket').value.trim(), tank: $('#fi_tank').value, item: $('#fi_item').value, eq: $('#fi_eq').value.trim(), qty: num($('#fi_qty').value), meter: $('#fi_meter').value === '' ? null : num($('#fi_meter').value), op: $('#fi_op').value.trim(), by: $('#fi_by').value.trim() };
  let no = '';
  const ok = await commit(() => {
    if (!can('items', 'create') && !can('whse', 'create') && !isAdmin()) fail('Only the warehouse / fuel staff can issue fuel.');
    if (!v.date || !v.tank || !v.item || !v.eq) fail('Fill in the date, tank, fuel and equipment.');
    if (v.qty <= 0) fail('Enter the litres issued.');
    const fa = faOf(v.eq, co); if (!fa) fail(`Equipment ${v.eq} is not a fixed asset of ${co}.`);
    const last = fuelLog(co).filter(x => x.type === 'issue' && x.eq === v.eq && x.meter != null && x.date <= v.date).sort((a, b) => (a.date + a.at).localeCompare(b.date + b.at)).slice(-1)[0];
    if (v.meter != null && last && v.meter < last.meter) fail(`The meter reading ${v.meter} is lower than the last one for ${v.eq} (${last.meter} on ${last.date}).`);
    if (v.ticket && fuelLog(co).some(x => x.type === 'issue' && x.ticket === v.ticket)) fail(`Fuel ticket ${v.ticket} is already recorded.`);
    const it = itemOf(v.item, co), adj = ersAccount(co, v.item); if (!adj) fail(`No issuance expense account for item group ${it.genProd}. Accounting sets it under Requisitions → Issuance Accounts.`);
    no = nextNo('FI', co);
    const tmp = { type: 'FUEL', no, company: co, date: v.date, dims: clone(fa.dims || {}) };
    const out = costOutPosted(co, v.item, v.qty), inv = invAccount(co, v.tank, it.invPostGroup);
    postItem(tmp, v.item, v.tank, -v.qty, -out.value, -out.exp, 'Negative Adjmt.', '');
    postGL(tmp, [{ account: adj, debit: out.value, asset: v.eq, desc: `Fuel ${v.qty} L to ${v.eq} ${fa.description || ''}${v.ticket ? ' ticket ' + v.ticket : ''}` }, { account: inv, credit: out.value, desc: `Fuel issue ${no}` }]);
    DB.fuelLog.push({ id: uid(), type: 'issue', company: co, no, date: v.date, at: new Date().toISOString(), ticket: v.ticket, tank: v.tank, item: v.item, eq: v.eq, qty: v.qty, meter: v.meter, operator: v.op, by: v.by || curUser().name, value: out.value, account: adj });
  }, `Fuel issued: ${v.qty} L to ${v.eq}`, no || v.ticket);
  if (ok !== false) { toast(`Fuel issue ${no} posted.`); render(); }
}

/* ---------- tank readings ---------- */
function fuelReadingForm() {
  const co = S.company, c = fuelCfg(co);
  return `<div class="card"><h3>Daily tank reading (dip-stick)</h3><div class="form-grid">
    <label class="fld"><span>Date *</span><input type="date" id="fr_date" value="${today()}"></label><label class="fld"><span>Tank *</span><select id="fr_tank">${optionsHtml(c.tanks.map(t => [t, t]), '', false)}</select></label>
    <label class="fld"><span>Fuel *</span><select id="fr_item">${optionsHtml(c.items.map(i => [i, i]), '', false)}</select></label><label class="fld"><span>Dip-stick reading (L) *</span><input type="number" step="any" id="fr_qty"></label>
    <label class="fld w2"><span>Remarks</span><input id="fr_rem"></label></div><div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn primary" onclick="fuelReading()">Save reading</button></div></div>`;
}
async function fuelReading() {
  const co = S.company, c = fuelCfg(co), v = { date: $('#fr_date').value, tank: $('#fr_tank').value, item: $('#fr_item').value, qty: num($('#fr_qty').value), rem: $('#fr_rem').value.trim() };
  if (!v.date || !v.tank || !v.item || $('#fr_qty').value === '') return toast('Fill in the date, tank, fuel and reading.', 'err');
  const book = bookQty(co, v.item, v.tank, v.date), varQ = r4(v.qty - book), pct = book ? r2(varQ / book * 100) : 0, flag = Math.abs(pct) > c.tolPct || (!book && v.qty);
  const ok = await commit(() => {
    if (fuelLog(co).some(x => x.type === 'reading' && x.date === v.date && x.tank === v.tank && x.item === v.item)) fail(`A reading for ${v.tank} on ${v.date} is already saved.`);
    DB.fuelLog.push({ id: uid(), type: 'reading', company: co, date: v.date, at: new Date().toISOString(), tank: v.tank, item: v.item, reading: v.qty, book, variance: varQ, pct, flag: !!flag, remarks: v.rem, by: curUser().name });
  }, `Tank reading ${v.tank} ${v.date}: ${v.qty} L (book ${book} L, variance ${varQ} L)`, v.tank);
  if (ok !== false) { toast(flag ? `Variance ${qtyf(varQ)} L (${pct}%) is beyond the ${c.tolPct}% tolerance.` : 'Reading saved.', flag ? 'err' : undefined); render(); }
}
async function fuelVarianceIJ(id) {
  const r = (DB.fuelLog || []).find(x => x.id === id); if (!r) return;
  let ij = null;
  const ok = await commit(() => {
    if (r.ijNo) fail(`An Item Journal (${r.ijNo}) was already made for this reading.`);
    const x = DB.fuelLog.find(y => y.id === id), it = itemOf(r.item, r.company) || {};
    ij = { id: uid(), type: 'IJ', no: nextNo('IJ', r.company), company: r.company, date: r.date, status: 'Draft', entryType: r.variance > 0 ? 'Positive Adjmt.' : 'Negative Adjmt.', location: r.tank,
      remarks: `Fuel tank reading ${r.tank} ${r.date}: dip-stick ${r.reading} L, book ${r.book} L`, createdBy: curUser().id, createdAt: new Date().toISOString(), approvals: [],
      lines: [{ item: r.item, description: it.description || '', qty: Math.abs(r.variance), unitCost: r4(avgCost(r.company, r.item)), uom: it.uom || '' }] };
    DB.docs.push(ij); x.ijNo = ij.no;
  }, 'Item Journal draft from a fuel tank reading', r.tank);
  if (ok !== false) { toast(`Item Journal ${ij.no} created as a draft. Check it and send it for approval / post it.`); go(`#/doc/IJ/${ij.id}`); }
}

/* ---------- page ---------- */
route('fuel', () => {
  const co = S.company, c = fuelCfg(co), L = fuelLog(co);
  if (!FUEL.from) { FUEL.to = today(); FUEL.from = addDays(today(), -30); }
  const setupBtn = (can('setup', 'create') || can('items', 'create')) ? '<button class="btn" onclick="fuelSetup()">Fuel setup</button>' : '';
  if (!c.items.length || !c.tanks.length) return pageHead('Fuel', 'Fuel issues per equipment, daily tank readings and the safety-stock alert.', setupBtn) + `<div class="card"><div class="alertbox warn"><span>⚠</span><div><b>Fuel is not set up for ${esc(companyName(co))}</b>Choose the fuel items, the tank locations and the safety stock under Fuel setup.</div></div></div>`;
  const tabs = [['dash', 'Dashboard'], ['issue', 'Issue fuel'], ['read', 'Tank readings'], ['eq', 'Per equipment'], ['log', 'All fuel issues']];
  let body = '';
  if (FUEL.tab === 'dash') {
    const since = addDays(today(), -14), rows = [];
    for (const t of c.tanks) for (const i of c.items) {
      const oh = onHand(co, i, t), iss = sum(L.filter(x => x.type === 'issue' && x.tank === t && x.item === i && x.date > since), 'qty'), avg = r2(iss / 14), cover = avg ? Math.floor(oh / avg) : null;
      const rd = L.filter(x => x.type === 'reading' && x.tank === t && x.item === i).sort((a, b) => a.date.localeCompare(b.date)).slice(-1)[0];
      if (!oh && !iss && !rd) continue;
      rows.push(`<tr><td><b>${esc(t)}</b></td><td>${esc(i)} <span class="small muted">${esc((itemOf(i, co) || {}).description || '')}</span></td><td class="num ${oh < c.safety ? 'bad' : ''}">${qtyf(oh)}</td><td class="num">${qtyf(c.safety)}</td><td class="num">${avg ? qtyf(avg) : '—'}</td><td class="num">${cover == null ? '—' : cover + ' days'}</td>
        <td>${rd ? `${esc(rd.date)}: ${qtyf(rd.reading)} L <span class="${rd.flag ? 'bad' : 'muted'} small">(${rd.variance >= 0 ? '+' : ''}${qtyf(rd.variance)} L)</span>` : '<span class="muted">none</span>'}</td><td>${oh < c.safety ? '<span class="badge s-belowminimum">Below safety stock</span>' : '<span class="badge s-ok">OK</span>'}</td></tr>`);
    }
    const missing = c.tanks.filter(t => !L.some(x => x.type === 'reading' && x.tank === t && x.date === today()));
    body = `${missing.length ? `<div class="alertbox warn"><span>⚠</span><div><b>No reading today</b>${esc(missing.join(', '))}</div></div>` : ''}
      <div class="tbl-wrap"><table class="grid"><thead><tr><th>Tank</th><th>Fuel</th><th class="num">Stock (L)</th><th class="num">Safety stock</th><th class="num">Avg. issue / day (14 d)</th><th class="num">Days of cover</th><th>Last reading (variance)</th><th></th></tr></thead><tbody>${rows.join('') || '<tr><td colspan="8" class="empty">No fuel in the tanks yet.</td></tr>'}</tbody></table></div>`;
  } else if (FUEL.tab === 'issue') body = fuelIssueForm() + fuelLogTable(L.filter(x => x.type === 'issue').slice(-10).reverse(), 'Last 10 issues');
  else if (FUEL.tab === 'read') {
    const R = L.filter(x => x.type === 'reading').sort((a, b) => b.date.localeCompare(a.date) || a.tank.localeCompare(b.tank));
    body = fuelReadingForm() + `<div class="card"><h3>Readings</h3>${dataTable('fuelread', [{ l: 'Date', k: 'date' }, { l: 'Tank', k: 'tank' }, { l: 'Fuel', k: 'item' }, { l: 'Dip-stick (L)', k: 'reading', f: 'qty' }, { l: 'Book (L)', k: 'book', f: 'qty' }, { l: 'Variance (L)', k: 'variance', f: 'qty' }, { l: '%', k: 'pct', num: 1 },
      { l: '', v: r => r.flag ? 'Beyond tolerance' : 'OK', html: r => r.flag ? `<span class="badge s-rejected">Beyond tolerance</span> ${r.ijNo ? esc(r.ijNo) : can('items', 'create') || isAdmin() ? `<button class="btn sm" onclick="event.stopPropagation();fuelVarianceIJ('${r.id}')">Adjust…</button>` : ''}` : '<span class="badge s-ok">OK</span>' }, { l: 'By', k: 'by' }, { l: 'Remarks', k: 'remarks' }], R, { title: 'Fuel tank readings' })}</div>`;
  } else if (FUEL.tab === 'eq') {
    const I = L.filter(x => x.type === 'issue' && x.date >= FUEL.from && x.date <= FUEL.to), by = new Map();
    for (const x of I) { const r = by.get(x.eq) || { eq: x.eq, desc: (faOf(x.eq, co) || {}).description || '', qty: 0, value: 0, n: 0, mMin: null, mMax: null }; r.qty += x.qty; r.value += num(x.value); r.n++; if (x.meter != null) { r.mMin = r.mMin == null ? x.meter : Math.min(r.mMin, x.meter); r.mMax = r.mMax == null ? x.meter : Math.max(r.mMax, x.meter); } by.set(x.eq, r); }
    const R = [...by.values()].map(r => ({ ...r, qty: r4(r.qty), value: r2(r.value), use: r.mMax != null && r.mMax > r.mMin ? r2(r.qty / (r.mMax - r.mMin)) : null })).sort((a, b) => b.qty - a.qty);
    body = fuelPeriod() + `<div class="card">${dataTable('fueleq', [{ l: 'Equipment', k: 'eq' }, { l: 'Description', k: 'desc' }, { l: 'Issues', k: 'n', num: 1 }, { l: 'Litres', k: 'qty', f: 'qty' }, { l: 'Cost', k: 'value', f: 'money' }, { l: 'Meter from – to', v: r => r.mMin != null ? `${qtyf(r.mMin)} – ${qtyf(r.mMax)}` : '' }, { l: 'L per hour / km', v: r => r.use ?? '', num: 1 }], R,
      { title: 'Fuel per equipment', foot: R.length ? `<tr><td colspan="3"><b>Total</b></td><td class="num"><b>${qtyf(sum(R, 'qty'))}</b></td><td class="num"><b>${money(sum(R, 'value'))}</b></td><td colspan="2"></td></tr>` : '' })}
      <p class="small muted">L per hour / km = litres in the period ÷ (highest − lowest meter reading in the period); indicative only. The cost is also on Reports → Cost per Equipment.</p></div>`;
  } else body = fuelPeriod() + fuelLogTable(L.filter(x => x.type === 'issue' && x.date >= FUEL.from && x.date <= FUEL.to && (!FUEL.eq || x.eq === FUEL.eq)).slice().reverse(), 'Fuel issues');
  return pageHead('Fuel', `Fuel for ${esc(companyName(co))}: tanks ${esc(c.tanks.join(', '))}; safety stock ${qtyf(c.safety)} L per tank. Replaces the Daily Fuel Monitoring Excel.`, setupBtn) +
    `<div class="card" style="padding:8px 12px"><div class="segs">${tabs.map(([k, l]) => `<button class="${FUEL.tab === k ? 'on' : ''}" onclick="FUEL.tab='${k}';render()">${l}</button>`).join('')}</div></div>${FUEL.tab === 'dash' ? `<div class="card">${body}</div>` : body}`;
});
const fuelPeriod = () => `<div class="card filters"><div class="form-grid"><label class="fld"><span>From</span><input type="date" id="fu_from" value="${esc(FUEL.from)}"></label><label class="fld"><span>To</span><input type="date" id="fu_to" value="${esc(FUEL.to)}"></label>
  ${FUEL.tab === 'log' ? `<label class="fld"><span>Equipment</span><input id="fu_eq" value="${esc(FUEL.eq)}" placeholder="all"></label>` : ''}<button class="btn primary" onclick="FUEL.from=$('#fu_from').value;FUEL.to=$('#fu_to').value;if($('#fu_eq'))FUEL.eq=$('#fu_eq').value.trim();render()">Show</button></div></div>`;
const fuelLogTable = (rows, title) => `<div class="card"><h3>${esc(title)}</h3>${dataTable('fuellog-' + FUEL.tab, [{ l: 'Date', k: 'date' }, { l: 'No.', k: 'no' }, { l: 'Ticket', k: 'ticket' }, { l: 'Tank', k: 'tank' }, { l: 'Fuel', k: 'item' }, { l: 'Equipment', k: 'eq' }, { l: 'Litres', k: 'qty', f: 'qty' }, { l: 'Meter', v: r => r.meter ?? '' }, { l: 'Cost', k: 'value', f: 'money' }, { l: 'Operator', k: 'operator' }, { l: 'Issued by', k: 'by' }], rows, { title })}</div>`;

if (typeof ROUTE_AREA === 'object') ROUTE_AREA.fuel = 'items';
(() => { const inv = NAV.find(x => x[0] === 'Inventory'); if (inv && !inv[1].some(l => l[0] === '#/fuel')) inv[1].splice(1, 0, ['#/fuel', 'Fuel (issues, tank readings)']); })();
