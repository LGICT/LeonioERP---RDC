'use strict';
/* ============ Accounting periods and year-end close (v0.34) ============
   Finance → Accounting Periods: per company, each month is Open or Closed. Nothing posts to a closed month (G/L,
   item and bank entries of every document are checked against the company's periods), on top of the group-wide
   "Allow posting from / to" in Settings. Closing shows a checklist for the month (documents dated in it that are not
   posted, unreconciled bank entries); reopening needs a reason. Both are kept with the month and in the Change Log.
   Year-end close: with January–November closed, it posts the closing entry dated 31 December (document type YEC):
   every income and expense account of the year to zero against the retained earnings account (per company,
   defaulting to the chart's "Unappropriated Retained Earnings"), then closes December. The Income Statement leaves
   the closing entry out, so it still shows the year's result; the Balance Sheet and Trial Balance include it.
   Undo year-end close reverses the entry and reopens December. Who: anyone who may post general journals. */

const PER = { year: '' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const perOf = (co, ym) => ((DB.periods || {})[co] || {})[ym] || {};
const periodClosed = (co, date) => !!(co && date && perOf(co, String(date).slice(0, 7)).closed);
const perCan = () => can('gj', 'post') || isAdmin();
const reAcc = co => ((DB.settings.yearEnd || {})[co] || {}).reAcc || (M(co).accounts.find(a => a.type === 'Posting' && /unappropriated retained earnings/i.test(a.name)) || M(co).accounts.find(a => a.type === 'Posting' && /retained earnings/i.test(a.name)) || {}).no || '';
function perGuard(doc) { if (doc && periodClosed(doc.company, doc.date) && !doc._yec) fail(`${MONTHS[+String(doc.date).slice(5, 7) - 1]} ${String(doc.date).slice(0, 4)} is closed for ${doc.company}. Post in an open month, or ask Accounting to reopen it (Finance → Accounting Periods).`); }
const _postGL_per = postGL; postGL = function (doc) { perGuard(doc); return _postGL_per.apply(this, arguments); };
const _postItem_per = postItem; postItem = function (doc) { perGuard(doc); return _postItem_per.apply(this, arguments); };
const _bankPost_per = bankPost; bankPost = function (doc) { perGuard(doc); return _bankPost_per.apply(this, arguments); };

/* the Income Statement leaves out the closing entry */
const _is_per = REPORTS.is;
REPORTS.is = function () { const o = acctRows; acctRows = (f, v) => o(g => g.docType !== 'YEC' && f(g), v); try { return _is_per.apply(this, arguments); } finally { acctRows = o; } };

function perChecklist(co, ym) {
  const inMonth = d => d.company === co && String(d.date || '').slice(0, 7) === ym;
  const open = DB.docs.filter(d => inMonth(d) && (DOCS[d.type] || {}).post && !['Posted', 'Cancelled', 'Rejected'].includes(d.status));
  const bank = (DB.bankLedger || []).filter(e => e.company === co && String(e.date).slice(0, 7) === ym && !e.reconciled);
  const gl = DB.gl.filter(g => g.company === co && String(g.date).slice(0, 7) === ym);
  return { open, bank, gl, dr: r2(sum(gl, 'debit')), cr: r2(sum(gl, 'credit')) };
}
route('periods', () => {
  const co = S.company; if (!PER.year) PER.year = today().slice(0, 4);
  const y = PER.year, ye = ((DB.periods || {})[co] || {})['YE' + y], yrs = [...new Set([today().slice(0, 4), String(+today().slice(0, 4) - 1), ...DB.gl.filter(g => g.company === co).map(g => g.date.slice(0, 4))])].sort().reverse();
  const rows = MONTHS.map((m, i) => {
    const ym = `${y}-${pad(i + 1)}`, p = perOf(co, ym), ck = perChecklist(co, ym);
    return `<tr><td><b>${m}</b></td><td>${p.closed ? '<span class="badge s-closed">Closed</span>' : '<span class="badge s-open">Open</span>'}</td><td class="num">${ck.gl.length}</td><td class="num ${ck.open.length && !p.closed ? 'bad' : ''}">${ck.open.length || ''}</td><td class="num">${ck.bank.length || ''}</td>
      <td class="small">${p.closed ? `${esc(p.by)} · ${esc(p.at)}` : (p.history || []).length ? `reopened by ${esc(p.history[p.history.length - 1].by)}: ${esc(p.history[p.history.length - 1].reason || '')}` : ''}</td>
      <td>${perCan() ? (p.closed ? (i === 11 && ye && ye.entryNo ? '' : `<button class="btn sm ghost" onclick="perReopen('${ym}')">Reopen…</button>`) : `<button class="btn sm" onclick="perClose('${ym}')">Close…</button>`) : ''}</td></tr>`;
  }).join('');
  const before = MONTHS.slice(0, 11).every((m, i) => perOf(co, `${y}-${pad(i + 1)}`).closed), dec = perOf(co, `${y}-12`);
  return pageHead('Accounting Periods', `Months of <b>${esc(companyName(co))}</b>. Nothing posts to a closed month. Also limited group-wide by Allow Posting From / To in Settings (${esc(DB.settings.postingFrom || '—')} to ${esc(DB.settings.postingTo || '—')}).`) +
    `<div class="card filters"><div class="form-grid"><label class="fld"><span>Year</span><select onchange="PER.year=this.value;render()">${optionsHtml(yrs.map(x => [x, x]), y, false)}</select></label></div></div>
    <div class="card"><div class="tbl-wrap"><table class="grid"><thead><tr><th>Month</th><th>Status</th><th class="num">G/L entries</th><th class="num">Not posted</th><th class="num">Unreconciled bank</th><th>Last change</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>
    <div class="card"><h3>Year-end close ${esc(y)}</h3>${ye && ye.entryNo ? `<p style="margin:0">Closed on ${esc(ye.at)} by ${esc(ye.by)}: closing entry <b>${esc(ye.entryNo)}</b> (net income ₱${money(ye.net)} to ${esc(ye.reAcc)} ${esc(accName(ye.reAcc, co))}).</p>${perCan() ? '<button class="btn sm ghost" style="margin-top:8px" onclick="perUndoYE()">Undo year-end close…</button>' : ''}`
      : `<p class="small" style="margin:0 0 8px">Posts the closing entry dated 31 December ${esc(y)}: every income and expense account to zero against retained earnings (${reAcc(co) ? `${esc(reAcc(co))} ${esc(accName(reAcc(co), co))}` : '<span class="bad">not found – set it</span>'}), then closes December. Needs January to November closed and December open.</p>
        ${perCan() ? `<button class="btn primary" ${before && !dec.closed ? '' : 'disabled'} onclick="perYearEnd()">Close the year…</button> <button class="btn sm ghost" onclick="perReAcc()">Retained earnings account</button>` : ''}`}</div>`;
});
function perClose(ym) {
  const co = S.company, ck = perChecklist(co, ym), [y, m] = ym.split('-');
  modal(`Close ${MONTHS[+m - 1]} ${y} – ${co}`, `${ck.open.length ? `<div class="alertbox warn"><span>⚠</span><div><b>${ck.open.length} document(s) dated in this month are not posted</b>${ck.open.slice(0, 12).map(d => `${esc(d.type)} ${esc(d.no || '(draft)')} – ${esc(d.status)}`).join(', ')}${ck.open.length > 12 ? ' …' : ''}<br>After closing they can only be posted with a date in an open month.</div></div>` : '<p class="small">All documents dated in this month are posted.</p>'}
    ${ck.bank.length ? `<p class="small">${ck.bank.length} bank entr${ck.bank.length === 1 ? 'y is' : 'ies are'} not reconciled yet.</p>` : ''}<p class="small">G/L entries in the month: ${ck.gl.length} (debit ₱${money(ck.dr)}, credit ₱${money(ck.cr)}).</p>`, async () => {
    const ok = await commit(() => { if (!perCan()) fail('Only Accounting (who may post general journals) can close a month.'); DB.periods = DB.periods || {}; const P = DB.periods[co] = DB.periods[co] || {}; const p = P[ym] = P[ym] || {}; p.closed = true; p.by = curUser().name; p.at = today(); (p.history = p.history || []).push({ action: 'Closed', by: p.by, at: p.at }); }, `Accounting period ${ym} closed`, co);
    if (ok !== false) render(); else return false;
  }, 'Close the month');
}
function perReopen(ym) {
  const co = S.company, [y, m] = ym.split('-');
  modal(`Reopen ${MONTHS[+m - 1]} ${y} – ${co}`, `<label class="fld w3"><span>Reason *</span><input id="pr_r" placeholder="e.g. late supplier invoice dated in the month, approved by the Accounting Manager"></label>`, async () => {
    const r = $('#pr_r').value.trim(); if (!r) { toast('Enter the reason.', 'err'); return false; }
    const ok = await commit(() => { if (!perCan()) fail('Only Accounting can reopen a month.'); const ye = ((DB.periods || {})[co] || {})['YE' + y]; if (+m === 12 && ye && ye.entryNo) fail('Undo the year-end close first.'); const p = DB.periods[co][ym]; p.closed = false; (p.history = p.history || []).push({ action: 'Reopened', by: curUser().name, at: today(), reason: r }); }, `Accounting period ${ym} reopened: ${r}`, co);
    if (ok !== false) render(); else return false;
  }, 'Reopen');
}
function perReAcc() {
  const co = S.company, F = [{ k: 'reAcc', l: 'Retained earnings account (year-end close)', t: 'ref', ref: 'accounts', w: 'w3' }];
  modal(`Retained earnings – ${co}`, `<div class="form-grid">${F.map(f => fieldHtml(f, reAcc(co), 'ye')).join('')}</div>`, async () => {
    const v = readForm(F, 'ye'); const ok = await commit(() => { if (!perCan()) fail('Only Accounting can change it.'); DB.settings.yearEnd = DB.settings.yearEnd || {}; DB.settings.yearEnd[co] = v; }, `Retained earnings account for year-end: ${v.reAcc}`, co);
    if (ok !== false) render(); else return false;
  }, 'Save');
}
function perYearLines(co, y) {
  const by = new Map();
  for (const g of DB.gl.filter(g => g.company === co && g.date.slice(0, 4) === y)) { const a = accOf(g.account, co), k = acctClass(a); if (!['Income', 'Expense'].includes(k)) continue; by.set(g.account, r2((by.get(g.account) || 0) + num(g.debit) - num(g.credit))); }
  return [...by.entries()].filter(([, b]) => Math.abs(b) > 0.004);
}
function perYearEnd() {
  const co = S.company, y = PER.year, re = reAcc(co), L = perYearLines(co, y), net = r2(-sum(L, ([, b]) => b));
  if (!re) return toast('Set the retained earnings account first.', 'err');
  modal(`Year-end close ${y} – ${co}`, `<p>${L.length} income and expense account(s) will be closed to <b>${esc(re)} ${esc(accName(re, co))}</b> with an entry dated 31 December ${esc(y)}.</p><p>Net income for the year: <b>₱${money(net)}</b>${net < 0 ? ' (loss)' : ''}. December is then closed.</p>`, async () => {
    let no = '';
    const ok = await commit(() => {
      if (!perCan()) fail('Only Accounting can close the year.');
      if (!MONTHS.slice(0, 11).every((m, i) => perOf(co, `${y}-${pad(i + 1)}`).closed)) fail('Close January to November first.');
      if (perOf(co, `${y}-12`).closed) fail('December is already closed.');
      const lines = perYearLines(co, y).map(([acc, b]) => ({ account: acc, debit: b < 0 ? -b : 0, credit: b > 0 ? b : 0, desc: `Year-end close ${y}` }));
      const n = r2(-sum(perYearLines(co, y), ([, b]) => b)); lines.push({ account: re, debit: n < 0 ? -n : 0, credit: n > 0 ? n : 0, desc: `Net income ${y} to retained earnings` });
      no = `YEC-${co}-${y}`; postGL({ type: 'YEC', no, company: co, date: `${y}-12-31`, remarks: `Year-end close ${y}` }, lines);
      DB.periods = DB.periods || {}; const P = DB.periods[co] = DB.periods[co] || {}; const p = P[`${y}-12`] = P[`${y}-12`] || {}; p.closed = true; p.by = curUser().name; p.at = today(); (p.history = p.history || []).push({ action: 'Closed (year-end)', by: p.by, at: p.at });
      P['YE' + y] = { entryNo: no, by: curUser().name, at: today(), net: n, reAcc: re };
    }, `Year-end close ${y}: net income ₱${money(net)} to ${re}`, co);
    if (ok !== false) { toast(`Year ${y} closed (${no}).`); render(); } else return false;
  }, 'Close the year');
}
function perUndoYE() {
  const co = S.company, y = PER.year;
  modal(`Undo year-end close ${y} – ${co}`, `<p class="small">Reverses the closing entry and reopens December ${esc(y)}.</p><label class="fld w3"><span>Reason *</span><input id="pu_r"></label>`, async () => {
    const r = $('#pu_r').value.trim(); if (!r) { toast('Enter the reason.', 'err'); return false; }
    const ok = await commit(() => {
      if (!perCan()) fail('Only Accounting can undo the year-end close.'); const P = DB.periods[co], ye = P['YE' + y]; if (!ye || !ye.entryNo) fail('The year is not closed.');
      const orig = DB.gl.filter(g => g.company === co && g.docType === 'YEC' && g.docNo === ye.entryNo);
      postGL({ type: 'YEC', no: ye.entryNo + '-R', company: co, date: `${y}-12-31`, _yec: true }, orig.map(g => ({ account: g.account, debit: g.credit, credit: g.debit, desc: `Reversal of ${ye.entryNo}: ${r}` })));
      P[`${y}-12`].closed = false; P[`${y}-12`].history.push({ action: 'Reopened (year-end undone)', by: curUser().name, at: today(), reason: r }); P['YE' + y] = { undone: today(), by: curUser().name, reason: r, prev: ye.entryNo };
    }, `Year-end close ${y} undone: ${r}`, co);
    if (ok !== false) render(); else return false;
  }, 'Undo');
}
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.periods = 'gj';
(() => { const f = NAV.find(x => x[0] === 'Finance'); if (f && !f[1].some(l => l[0] === '#/periods')) f[1].splice(1, 0, ['#/periods', 'Accounting Periods']); })();
