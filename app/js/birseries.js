'use strict';
/* ============ BIR-registered document series (v0.39, LAMI ACCN AC_121_102024_000223) ============
   Finance → BIR Document Series: per company, the series registered with the BIR (for LAMI: PSI final invoice,
   PPI prepayment / deposit invoice, SO, PO, WR receiving report, OR official receipt; 10 digits each), with the
   prefix, the next number and, optionally, the registered range. A series that is switched on gives the document its
   registered number when the document becomes final, so that the BIR series has no gaps:
     PSI / PPI when a Sales Invoice is posted (PPI for deposit and provisional invoices), OR when a Cash Receipt is
     posted (also filled in as the O.R. No. if empty), WR when a receipt is posted, PO and SO when they are released
     (approved). The ERP's own document number stays as the internal reference; the registered number is shown on the
     document and printed on the invoice. A number outside the registered range is refused. Every number given is in
     the Change Log through the posting / approval it belongs to. */

const BS_SERIES = [['PSI', 'Sales Invoice (final invoice)', 'SI'], ['PPI', 'Prepayment invoice (deposits, provisional)', 'SI'], ['SO', 'Sales Order', 'SO'], ['PO', 'Purchase Order', 'PO'], ['WR', 'Receiving report (posted receipt)', 'RR'], ['OR', 'Official Receipt (cash receipt)', 'CR']];
const bsCfg = co => { const s = ((DB.settings.birSeries || {})[co]) || {}; return Object.fromEntries(BS_SERIES.map(([k]) => [k, Object.assign({ on: false, prefix: k, digits: 10, next: 1, from: '', to: '' }, s[k] || {})])); };
function bsAssign(d, key) {
  if (!d || d.birNo) return;
  const all = (DB.settings.birSeries || {})[d.company]; const c = all && all[key]; if (!c || !c.on) return;
  const n = Math.max(num(c.next) || 1, num(c.from) || 0);
  if (num(c.to) && n > num(c.to)) fail(`The BIR-registered ${key} series of ${d.company} is used up (last registered no. ${c.to}). Register a new range with the BIR and enter it under Finance → BIR Document Series.`);
  d.birNo = `${c.prefix || ''}${String(n).padStart(num(c.digits) || 10, '0')}`; d.birSeries = key; c.next = n + 1;
}
/* when documents become final */
const _postSI_bs = POSTERS.SI; POSTERS.SI = function (d) { const r = _postSI_bs(d); bsAssign(d, d.prepay ? 'PPI' : 'PSI'); return r; };   // only after the posting succeeded
const _postCR_bs = POSTERS.CR; POSTERS.CR = function (d) { const r = _postCR_bs(d); bsAssign(d, 'OR'); if (d.birNo && !d.orNo) d.orNo = d.birNo; return r; };
const _postReceipt_bs = postReceipt; postReceipt = function (po, rr) { const r = _postReceipt_bs(po, rr); bsAssign(rr, 'WR'); return r; };
const bsRelease = o => { if (o && ['PO', 'SO'].includes(o.type) && o.status === 'Approved') bsAssign(o, o.type); };
const _approveStep_bs = approveStep; approveStep = function (o, c) { const r = _approveStep_bs(o, c); bsRelease(o); return r; };
const _submit_bs = submitForApproval; submitForApproval = function (o, t) { const r = _submit_bs(o, t); bsRelease(o); return r; };

/* shown on the document and on the invoice printout */
const _approvalPanel_bs = approvalPanel;
approvalPanel = function (o) { const base = _approvalPanel_bs(o); return o && o.birNo ? `<div class="card" style="padding:10px 14px"><span class="small muted">BIR-registered ${esc(o.birSeries || '')} no.</span> <b style="font-size:15px">${esc(o.birNo)}</b> <span class="small muted">(ERP reference ${esc(o.no)})</span></div>` + base : base; };
if (typeof invPrint === 'function') {
  const _invPrint_bs = invPrint;
  invPrint = function (id) {
    const d = DB.docs.find(x => x.id === id); if (!d || !d.birNo) return _invPrint_bs(id);
    const ow = window.open; window.open = function () { const w = ow.apply(window, arguments); if (!w) return w; const wr = w.document.write.bind(w.document);
      w.document.write = h => wr(String(h).replace(`<td class="l">No.</td><td>${esc(d.no)}</td>`, `<td class="l">No.</td><td><b>${esc(d.birNo)}</b></td></tr><tr><td class="l">ERP ref.</td><td>${esc(d.no)}</td>`)); return w; };
    try { return _invPrint_bs(id); } finally { window.open = ow; }
  };
}

/* ---------- setup page ---------- */
route('birseries', () => {
  const co = S.company, c = bsCfg(co), ed = can('setup', 'create') || isAdmin();
  const used = k => DB.docs.filter(d => d.company === co && d.birSeries === k).length;
  return pageHead('BIR Document Series', `The document series of <b>${esc(companyName(co))}</b> registered with the BIR. A series that is switched on numbers its documents when they become final, without gaps; the ERP number stays as the internal reference. LAMI's ACCN registers PSI, SO, PPI, PO, WR and OR with 10 digits each.`) +
    `<div class="card"><div class="tbl-wrap"><table class="grid"><thead><tr><th>Series</th><th>Used for</th><th>On</th><th>Prefix</th><th class="num">Digits</th><th class="num">Next no.</th><th class="num">Registered from</th><th class="num">to</th><th class="num">Issued</th><th>Next number looks like</th></tr></thead><tbody>
    ${BS_SERIES.map(([k, l]) => { const s = c[k], n = Math.max(num(s.next) || 1, num(s.from) || 0); return `<tr><td><b>${k}</b></td><td class="small">${esc(l)}</td><td><input type="checkbox" id="bs_${k}_on" ${s.on ? 'checked' : ''} ${ed ? '' : 'disabled'}></td>
      <td><input id="bs_${k}_prefix" value="${esc(s.prefix)}" style="width:70px" ${ed ? '' : 'disabled'}></td><td class="num"><input type="number" id="bs_${k}_digits" value="${esc(s.digits)}" style="width:60px" ${ed ? '' : 'disabled'}></td>
      <td class="num"><input type="number" id="bs_${k}_next" value="${esc(s.next)}" style="width:110px" ${ed ? '' : 'disabled'}></td><td class="num"><input type="number" id="bs_${k}_from" value="${esc(s.from)}" style="width:110px" ${ed ? '' : 'disabled'}></td>
      <td class="num"><input type="number" id="bs_${k}_to" value="${esc(s.to)}" style="width:110px" ${ed ? '' : 'disabled'}></td><td class="num">${used(k)}</td><td class="small"><code>${esc((s.prefix || '') + String(n).padStart(num(s.digits) || 10, '0'))}</code></td></tr>`; }).join('')}
    </tbody></table></div>${ed ? '<div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn primary" onclick="bsSave()">Save</button></div>' : ''}
    <p class="small muted">Prefix may be blank if the registered numbers are digits only. Leave "to" blank if no range was registered. Lowering the next number below one already issued is refused.</p></div>`;
});
async function bsSave() {
  const co = S.company, v = {};
  for (const [k] of BS_SERIES) { const g = f => $(`#bs_${k}_${f}`); v[k] = { on: g('on').checked, prefix: g('prefix').value.trim(), digits: Math.min(20, Math.max(1, num(g('digits').value) || 10)), next: Math.max(1, Math.floor(num(g('next').value) || 1)), from: g('from').value === '' ? '' : Math.floor(num(g('from').value)), to: g('to').value === '' ? '' : Math.floor(num(g('to').value)) }; }
  const ok = await commit(() => {
    if (!can('setup', 'create') && !isAdmin()) fail(permMsg('setup', 'create'));
    for (const [k] of BS_SERIES) { const s = v[k];
      if (s.to !== '' && s.from !== '' && s.to < s.from) fail(`${k}: "to" is below "from".`);
      const issued = DB.docs.filter(d => d.company === co && d.birSeries === k).map(d => num(String(d.birNo).replace(/\D/g, '')));
      if (issued.length && s.next <= Math.max(...issued)) fail(`${k}: number ${Math.max(...issued)} is already issued; the next number must be higher.`); }
    DB.settings.birSeries = DB.settings.birSeries || {}; DB.settings.birSeries[co] = v;
  }, `BIR document series changed: ${BS_SERIES.filter(([k]) => v[k].on).map(([k]) => `${k} from ${v[k].prefix}${v[k].next}`).join(', ') || 'none on'}`, co);
  if (ok !== false) { toast('Saved.'); render(); }
}
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.birseries = 'setup';
(() => { const f = NAV.find(x => x[0] === 'Finance'); if (f && !f[1].some(l => l[0] === '#/birseries')) { const i = f[1].findIndex(l => l[0] === '#/periods'); f[1].splice(i + 1, 0, ['#/birseries', 'BIR Document Series']); } })();
