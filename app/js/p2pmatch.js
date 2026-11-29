'use strict';
/* ============ 3-way match and late purchase returns (v0.24) ============
   3-way match (Gap 11): every Purchase Invoice line that came from a PO receipt is checked against the PO (unit price)
   and the receipt (quantity received and not yet invoiced elsewhere). Tolerances per company: price % above the PO
   and quantity % above what was received (Administration → settings button on the panel). Outside tolerance the
   invoice cannot be sent for approval or posted until someone who may approve Purchase Invoices accepts the variance
   with a reason; the acceptance is tied to the figures, so a later change needs a new acceptance. Lines without a PO
   are shown for information. A lower price than the PO is shown but never blocks.
   Late purchase returns (Gap 10, decision 13): returns are expected within 7 days of receiving the goods. A Purchase
   Credit Memo / Return with an item received more than 7 days earlier shows a warning and needs a reason for the late
   return before it can be sent for approval or posted. */

const MATCH_DEFAULT = { pricePct: 1, qtyPct: 0, returnDays: 7 };
const matchCfg = co => Object.assign({}, MATCH_DEFAULT, ((DB.settings.match || {})[co]) || {});

/* ---------- 3-way match ---------- */
function matchLines(d) {
  const co = d.company, cfg = matchCfg(co), out = [];
  (d.lines || []).forEach((l, i) => {
    if (!l.no || num(l.qty) <= 0) return;
    if (!l.poNo || l.poLine == null) { out.push({ i, l, noPO: true }); return; }
    const po = DB.docs.find(x => x.type === 'PO' && x.no === l.poNo && x.company === co), pl = po && po.lines[l.poLine];
    if (!pl) { out.push({ i, l, missing: true, issue: `PO ${l.poNo} line not found` }); return; }
    const same = (po.currency || '') === (d.currency || ''), rP = same ? 1 : docRate(po), rI = same ? 1 : docRate(d);
    const poUnit = r4(lineCalc(po, { ...pl, qty: 1 }).base * rP), invUnit = r4(lineCalc(d, { ...l, qty: 1 }).base * rI);
    const thisPosted = d.status === 'Posted' ? num(l.qty) : 0;
    const pending = sum(DB.docs.filter(x => x.type === 'PI' && x.id !== d.id && x.company === co && !['Posted', 'Cancelled', 'Rejected'].includes(x.status)).flatMap(x => x.lines).filter(x => x.poNo === l.poNo && x.poLine === l.poLine), 'qty');
    const open = r4(num(pl.qtyReceived) - (num(pl.qtyInvoiced) - thisPosted) - pending);
    const pv = poUnit ? r2((invUnit - poUnit) / poUnit * 100) : 0, qv = r4(num(l.qty) - open);
    const priceBad = invUnit > poUnit + 0.005 && pv > cfg.pricePct + 1e-9, qtyBad = qv > 0.0001 && (open <= 0 || qv / open * 100 > cfg.qtyPct + 1e-9);
    out.push({ i, l, po, pl, poUnit, invUnit, pv, ordered: num(pl.qty), received: num(pl.qtyReceived), open, qv, priceBad, qtyBad, cur: same ? (d.currency || 'PHP') : 'PHP' });
  });
  return out;
}
const matchIssues = rows => rows.filter(r => r.priceBad || r.qtyBad || r.missing);
const matchSig = rows => matchIssues(rows).map(r => `${r.i}:${r.l.no}:${num(r.l.qty)}:${r.invUnit}`).join('|');
function matchBlock(d) {
  if (d.type !== 'PI') return;
  const rows = matchLines(d), bad = matchIssues(rows); if (!bad.length) return;
  if (d.matchAccepted && d.matchAccepted.sig === matchSig(rows)) return;
  fail(`3-way match: ${bad.length} line(s) outside tolerance (${bad.map(r => `${r.l.no}${r.priceBad ? ` price +${r.pv}%` : ''}${r.qtyBad ? ` qty ${qtyf(r.l.qty)} vs ${qtyf(Math.max(0, r.open))} received and not invoiced` : ''}${r.missing ? ' ' + r.issue : ''}`).join('; ')}). Correct the invoice, or have Accounting accept the variance on the invoice.`);
}
function matchPanel(d) {
  const rows = matchLines(d); if (!rows.length) return '';
  const cfg = matchCfg(d.company), bad = matchIssues(rows), acc = d.matchAccepted, accOk = acc && acc.sig === matchSig(rows), canAcc = can('pi', 'approve') || isAdmin();
  const st = !bad.length ? '<span class="badge s-posted">Matched</span>' : accOk ? '<span class="badge s-approved">Variance accepted</span>' : '<span class="badge s-rejected">Outside tolerance</span>';
  const body = rows.map(r => r.noPO ? `<tr><td>${esc(r.l.no)}</td><td class="small">${esc(r.l.description || '')}</td><td colspan="6" class="small muted">Not from a PO receipt: no match (direct invoice line)</td><td></td></tr>`
    : r.missing ? `<tr><td>${esc(r.l.no)}</td><td class="small">${esc(r.l.description || '')}</td><td colspan="6" class="bad small">${esc(r.issue)}</td><td>⚠</td></tr>`
    : `<tr><td>${esc(r.l.no)}</td><td class="small">${esc(r.l.description || '')} <span class="muted">· ${esc(r.l.poNo)}</span></td><td class="num">${qtyf(r.ordered)}</td><td class="num">${qtyf(r.received)}</td><td class="num ${r.qtyBad ? 'bad' : ''}">${qtyf(r.l.qty)} <span class="small muted">/ ${qtyf(Math.max(0, r.open))} open</span></td>
       <td class="num">${money(r.poUnit)}</td><td class="num ${r.priceBad ? 'bad' : ''}">${money(r.invUnit)}</td><td class="num ${r.priceBad ? 'bad' : r.pv < 0 ? 'muted' : ''}">${r.pv ? (r.pv > 0 ? '+' : '') + r.pv + '%' : '—'}</td><td>${r.priceBad || r.qtyBad ? '⚠' : '✔'}</td></tr>`).join('');
  return `<div class="card"><div class="lines-head"><h3 style="margin:0">3-way match: PO · receipt · invoice ${st}</h3><span style="display:flex;gap:8px">
      ${bad.length && !accOk && canAcc && !['Posted', 'Cancelled'].includes(d.status) ? `<button class="btn sm" onclick="matchAccept()">Accept variance…</button>` : ''}${can('setup', 'create') ? '<button class="btn sm ghost" onclick="matchSettings()">Tolerances</button>' : ''}</span></div>
    <div class="tbl-wrap"><table class="grid compact"><thead><tr><th>No.</th><th>Description · PO</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Invoiced</th><th class="num">PO price</th><th class="num">Invoice price</th><th class="num">Diff.</th><th></th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="small muted" style="margin:6px 0 0">Tolerance for ${esc(d.company)}: price up to ${cfg.pricePct}% above the PO, quantity up to ${cfg.qtyPct}% above what was received and not yet invoiced. Prices per unit before VAT${rows.some(r => r.cur === 'PHP' && (d.currency || 'PHP') !== 'PHP') ? ', in pesos where the PO and invoice currencies differ' : ''}.
    ${accOk ? `<br><b>Variance accepted</b> by ${esc(acc.by)} on ${esc(acc.at)}: ${esc(acc.reason)}` : bad.length ? '<br>Outside tolerance: this invoice cannot be sent for approval or posted until it is corrected or the variance is accepted.' : ''}</p></div>`;
}
function matchAccept() {
  modal(`Accept the 3-way match variance – ${ED.no}`, `<p class="small">The invoice differs from the PO or the receipt by more than the tolerance. Accepting lets it go for approval and posting as it is. Your name, the date and the reason are kept on the invoice and in the Change Log.</p><label class="fld w3"><span>Reason *</span><textarea id="ma_r" rows="3" placeholder="e.g. freight increase agreed with the supplier on 12 Nov (email attached)"></textarea></label>`, async () => {
    const reason = $('#ma_r').value.trim(); if (!reason) { toast('Enter the reason.', 'err'); return false; }
    const ok = await commit(() => { if (!(can('pi', 'approve') || isAdmin())) fail('Only someone who may approve Purchase Invoices can accept a 3-way match variance.'); const d = dbDoc(); const rows = matchLines(d);
      d.matchAccepted = { by: curUser().name, byId: curUser().id, at: today(), reason, sig: matchSig(rows), lines: matchIssues(rows).map(r => `${r.l.no}${r.priceBad ? ` price +${r.pv}%` : ''}${r.qtyBad ? ` qty ${r.l.qty} vs ${r.open}` : ''}`) }; ED.matchAccepted = d.matchAccepted; },
      `3-way match variance accepted: ${reason}`, ED.no);
    if (ok !== false) { toast('Variance accepted.'); render(); } else return false;
  }, 'Accept');
}
function matchSettings() {
  const co = (typeof ED !== 'undefined' && ED && ED.company) || S.company, c = matchCfg(co);
  const F = [{ k: 'pricePct', l: 'Price tolerance: % above the PO price', t: 'number' }, { k: 'qtyPct', l: 'Quantity tolerance: % above received and not invoiced', t: 'number' }, { k: 'returnDays', l: 'Purchase returns expected within (days of receipt)', t: 'number' }];
  modal(`3-way match and returns – ${co}`, `<div class="form-grid">${F.map(f => fieldHtml(f, c[f.k], 'mt')).join('')}</div><p class="small muted">0 means no difference allowed. Lower prices than the PO never block.</p>`, async () => {
    const v = readForm(F, 'mt'); if (v.pricePct < 0 || v.qtyPct < 0 || v.returnDays < 0) { toast('Values cannot be negative.', 'err'); return false; }
    const ok = await commit(() => { if (!can('setup', 'create')) fail(permMsg('setup', 'create')); DB.settings.match = DB.settings.match || {}; DB.settings.match[co] = v; }, `3-way match tolerances changed: price ${v.pricePct}%, quantity ${v.qtyPct}%, returns ${v.returnDays} days`, co);
    if (ok !== false) render(); else return false;
  }, 'Save');
}

/* ---------- late purchase returns ---------- */
DOCS.PRET.head.splice(DOCS.PRET.head.findIndex(f => f.k === 'remarks') + 1, 0, { k: 'lateReason', l: 'Reason for returning after the return period (only when late)', t: 'textarea', w: 'w2' });
function returnAges(d) {
  const co = d.company, days = matchCfg(co).returnDays, out = [];
  for (const l of (d.lines || []).filter(l => l.type === 'Item' && l.no)) {
    const rcv = DB.docs.filter(x => x.company === co && x.vendor === d.vendor && x.status === 'Posted' && (x.type === 'RR' || (x.type === 'PI' && !(x.lines || []).every(y => y.received))) && x.date <= (d.date || today()) && (x.lines || []).some(y => y.no === l.no && (x.type === 'RR' || !y.received)))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    const age = rcv ? daysBetween(rcv.date, d.date || today()) : null;
    out.push({ l, rcv, age, late: age != null && age > days, days });
  }
  return out;
}
function returnBlock(d) {
  if (d.type !== 'PRET') return;
  const late = returnAges(d).filter(r => r.late);
  if (late.length && !String(d.lateReason || '').trim()) fail(`Return after ${late[0].days} days: ${late.map(r => `${r.l.no} received ${r.rcv.date} (${r.age} days ago, ${r.rcv.no})`).join('; ')}. Enter the "Reason for returning after the return period" (decision 13: warn but allow with a reason).`);
}
function returnPanel(d) {
  const rows = returnAges(d); if (!rows.length) return '';
  const late = rows.filter(r => r.late);
  return `<div class="card"><h3>Return period (${rows[0].days} days from receipt)</h3>
    ${late.length ? `<div class="alertbox warn"><span>⚠</span><div><b>${late.length} item(s) received more than ${rows[0].days} days ago</b>${String(d.lateReason || '').trim() ? `Reason given: ${esc(d.lateReason)}` : 'Allowed with a reason: fill in "Reason for returning after the return period" in General before sending or posting.'}</div></div>` : ''}
    <table class="grid compact"><thead><tr><th>Item</th><th>Last received from this vendor</th><th class="num">Days</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.l.no)} <span class="small muted">${esc(r.l.description || '')}</span></td><td>${r.rcv ? `<a href="#/doc/${r.rcv.type}/${r.rcv.id}">${esc(r.rcv.no)}</a> on ${esc(r.rcv.date)}` : '<span class="muted">No receipt found from this vendor</span>'}</td><td class="num">${r.age ?? '—'}</td><td>${r.late ? '⚠ late' : r.rcv ? '✔' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

/* ---------- hooks: card, sending for approval, posting ---------- */
const _approvalPanel_m = approvalPanel;
approvalPanel = function (o) { const base = _approvalPanel_m(o); if (!o || !o.type) return base; return (o.type === 'PI' ? matchPanel(o) : o.type === 'PRET' ? returnPanel(o) : '') + base; };
const _validateDoc_m = validateDoc;
validateDoc = function (d) { _validateDoc_m(d); matchBlock(d); returnBlock(d); };
const _postPI_m = POSTERS.PI;
POSTERS.PI = function (d) { matchBlock(d); return _postPI_m(d); };
const _postPRET_m = POSTERS.PRET;
POSTERS.PRET = function (d) { returnBlock(d); return _postPRET_m(d); };
