'use strict';
/* ============ Sales contract invoices: printouts and demurrage / despatch (v0.32, LAMI forms) ============
   Print invoice on every Sales Invoice and Sales Credit Memo. For sales contract invoices the printout follows the
   LAMI forms: PRO FORMA INVOICE for Deposit 1 / Deposit 2 / Provisional (percentage of the base amount, due date),
   FINAL INVOICE for the invoice from the contract's Sales Order (WMT ± tolerance, adjusted price, less each deposit
   and provisional payment, balance due or refund), DEMURRAGE INVOICE / DESPATCH NOTE for laytime settlements; with
   contract no., shipment no., vessel, B/L, amounts in words and the beneficiary bank with SWIFT.
   Demurrage / despatch: on a loaded sales contract, "Demurrage / despatch…" makes a draft Sales Invoice (demurrage,
   charged to the buyer) or Sales Credit Memo (despatch, owed to the buyer): days × rate per day (rates from clause
   VII of the contract), on the G/L accounts set in the NOSPA seller details, linked to the contract and shipment. */

const ncOfDoc = d => { const id = (d.prepay && d.prepay.contractId) || d.finalOf || (d.misc && d.misc.contractId); return id ? DB.docs.find(x => x.id === id) : null; };
function invTitle(d) {
  if (d.prepay) return `PRO FORMA INVOICE – ${String(d.prepay.label || 'DEPOSIT').toUpperCase()}`;
  if (d.finalOf) return 'FINAL INVOICE';
  if (d.misc) return d.misc.kind === 'demurrage' ? 'DEMURRAGE INVOICE' : 'DESPATCH NOTE';
  return d.type === 'SCM' ? 'CREDIT MEMO' : 'INVOICE';
}
function invPrint(id) {
  const d = DB.docs.find(x => x.id === id); if (!d) return;
  const co = d.company, c = ncOfDoc(d), s = typeof ncSeller === 'function' ? ncSeller(co) : { name: companyName(co), address: '' }, cu = customerOf(d.customer, co) || { name: d.customer };
  const cur = d.currency || 'PHP', curWords = cur === 'USD' ? 'US Dollars' : cur === 'PHP' ? 'Pesos' : cur, t = docTotals(d), w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'err');
  const b = c ? (M(co).bankAccounts.find(x => x.code === c.bank) || {}) : {};
  let deps = [];
  if (d.finalOf && c) deps = d.status === 'Posted' ? c.deposits.filter(x => x.deductedIn === d.no).map(x => { const st = ncDepStatus(c, x); const e = st.inv && ncArOf(co, st.inv.no); return { label: x.label, inv: st.inv ? st.inv.no : '', amount: e ? num(e.amount) : ncDepAmt(c, x) }; })
    : (typeof ncDeductions === 'function' ? ncDeductions(d).map(x => ({ label: x.label, inv: x.inv, amount: x.amount })) : []);
  const depTot = r2(sum(deps, 'amount')), bal = r2(t.total - depTot);
  const kv = (l, v) => v ? `<tr><td class="l">${l}</td><td>${v}</td></tr>` : '';
  const lines = (d.lines || []).map(l => { const x = lineCalc(d, l); return `<tr><td>${esc(l.description || l.no)}</td><td class="n">${qtyf(l.qty)} ${esc(l.uom || (d.finalOf || d.prepay ? 'WMT' : ''))}</td><td class="n">${money(l.price)}</td><td class="n">${money(x.base)}</td></tr>`; }).join('');
  const pro = d.prepay && c ? (() => { const x = (c.deposits || []).find(y => y.uid === d.prepay.uid) || {}; const st = x.uid ? ncDepStatus(c, x) : {}; return `<p>${esc(x.label || d.prepay.label)}: ${x.basis === 'Fixed amount' ? 'fixed amount' : `${num(x.pct)}% × Base Amount (Base Price ${esc(cur)} ${money(c.price)}/WMT × Base Weight ${qtyf(c.volume)} WMT = ${esc(cur)} ${money(ncValue(c))})`}${st.due ? `, due ${esc(ncLongDateSafe(st.due))}` : ''}. Payable by telegraphic transfer to the account below, per clause VI of the contract.</p>`; })() : '';
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(invTitle(d))} ${esc(d.no)}</title><style>@page{size:A4;margin:14mm} body{font:11px Arial,sans-serif;color:#000;margin:0}
    .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:8px} h1{font-size:17px;margin:0 0 4px;text-align:right} .two{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:10px 0}
    table{border-collapse:collapse;width:100%} .g th,.g td{border:1px solid #000;padding:4px 6px;text-align:left;vertical-align:top} .g th{background:#eee} .n{text-align:right;white-space:nowrap} .kv td{padding:1px 6px 1px 0;border:0} .kv td.l{color:#333;width:150px}
    .tot td{border:0;padding:2px 6px} .tot .b{font-weight:700;border-top:1.5px solid #000} .box{border:1px solid #000;padding:6px 8px;margin-top:10px} .sig{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:40px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px}</style></head><body>
    <div class="hd"><div><b style="font-size:13px">${esc(s.name)}</b><br>${esc(s.address || '')}${s.email ? `<br>${esc(s.email)}` : ''}</div><div><h1>${esc(invTitle(d))}</h1><table class="kv">${kv('No.', esc(d.no))}${kv('Date', esc(ncLongDateSafe(d.date)))}${kv('Due date', esc(ncLongDateSafe(d.dueDate || '')))}${kv('Currency', esc(cur))}</table></div></div>
    <div class="two"><div><b>${d.type === 'SCM' ? 'To' : 'Bill to'}</b><br>${esc(cu.name)}<br>${esc((c && c.buyerAddress) || [cu.address, cu.city, cu.country].filter(Boolean).join(', '))}${cu.tin ? `<br>TIN ${esc(cu.tin)}` : ''}</div>
      <div><table class="kv">${c ? kv('Contract No.', esc(c.contractRef || c.no)) + kv('Shipment No.', esc(c.shipmentNo || '')) + kv('Vessel', esc(c.vesselName || '')) + kv('B/L date', esc(c.blDate || '')) + kv('Loading port', esc(c.deliveryAt || c.loadPort || '')) + kv('Discharge port', esc(c.dischargePort || '')) + kv('Weight', c.volume ? `${qtyf(c.volume)} WMT ± ${esc(c.tolerance || 0)}%` : '') + kv('Specification', c.gradeNi ? `Ni ${esc(c.gradeNi)}%, Fe ≤${esc(c.gradeFe || '')}%, moisture ${esc(c.moisture || '')}%` : '') : kv('Reference', esc(d.customerPO || d.refInvoice || ''))}</table></div></div>
    ${pro}
    <table class="g"><thead><tr><th>Description</th><th class="n">Quantity</th><th class="n">Unit price</th><th class="n">Amount (${esc(cur)})</th></tr></thead><tbody>${lines}</tbody></table>
    <table class="tot" style="width:55%;margin-left:45%;margin-top:6px"><tr><td>Subtotal</td><td class="n">${money(t.subtotal)}</td></tr>${t.vat ? `<tr><td>VAT</td><td class="n">${money(t.vat)}</td></tr>` : ''}<tr><td class="b">Total</td><td class="n b">${esc(cur)} ${money(t.total)}</td></tr>
      ${deps.map(x => `<tr><td>Less ${esc(x.label)}${x.inv ? ` (${esc(x.inv)})` : ''}</td><td class="n">(${money(x.amount)})</td></tr>`).join('')}
      ${deps.length ? `<tr><td class="b">${bal < 0 ? 'Refund due to buyer' : 'Balance due'}</td><td class="n b">${esc(cur)} ${money(Math.abs(bal))}</td></tr>` : ''}</table>
    <p><b>Amount in words:</b> ${esc(usdWords(Math.abs(deps.length ? bal : t.total), curWords).toUpperCase())}</p>
    ${d.remarks ? `<p>${esc(d.remarks)}</p>` : ''}
    ${d.type === 'SI' ? `<div class="box"><b>Beneficiary bank</b><table class="kv">${kv('Account name', esc(s.bankAcctName || s.name))}${kv('Account no.', esc(b.bankAccountNo || s.bankAcctNo || ''))}${kv('Bank', esc(s.bankName || b.name || ''))}${kv('Bank address', esc((c && c.sellerBankAddress) || s.bankAddress || ''))}${kv('SWIFT', esc((c && c.sellerSwift) || s.swift || ''))}</table>
      <p style="margin:4px 0 0" class="small">Payment by telegraphic transfer, without deduction of bank charges${c && c.latePenaltyPct ? `; late payment is subject to ${esc(c.latePenaltyPct)}% per annum (clause VI)` : ''}.</p></div>` : ''}
    <div class="sig"><div>Prepared by<br><b>${esc(((DB.users.find(u => u.id === d.createdBy)) || {}).name || '')}</b></div><div>Approved by<br><b>${esc(((d.approvals || []).filter(a => a.status === 'Approved' && !a.auto).slice(-1)[0] || {}).by || '')}</b></div></div>
    <p style="font-size:8px;color:#444;margin-top:12px">${esc(d.status)} · printed ${esc(new Date().toLocaleString('en-PH'))} from the Leonio ERP. Not a BIR-registered official receipt or invoice until the ERP is registered.</p><script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------- demurrage / despatch ---------- */
function ncMiscInv(cid) {
  const c = DB.docs.find(x => x.id === cid); if (!c) return;
  const s = ncSeller(c.company);
  modal(`Demurrage / despatch – ${c.contractRef || c.no}`, `<div class="form-grid">
      <label class="fld"><span>Kind *</span><select id="mi_k" onchange="$('#mi_rate').value=this.value==='demurrage'?'${num(c.demurrageRate)}':'${num(c.dispatchRate)}'"><option value="demurrage">Demurrage – charged to the buyer (Sales Invoice)</option><option value="despatch">Despatch – owed to the buyer (Sales Credit Memo)</option></select></label>
      <label class="fld"><span>Days (decimals allowed) *</span><input type="number" step="any" id="mi_days"></label><label class="fld"><span>Rate per day (${esc(c.currency || 'USD')}) *</span><input type="number" step="any" id="mi_rate" value="${num(c.demurrageRate)}"></label>
      <label class="fld w3"><span>Laytime statement / remarks</span><input id="mi_rem" placeholder="e.g. per laytime statement of 28 Nov 2026: 2 days 6 hours"></label></div>
    <p class="small muted">G/L account from the NOSPA seller details: demurrage ${esc(s.demurrageAcc || 'not set')}, despatch ${esc(s.dispatchAcc || 'not set')}. Clause VII.c: settled in ${esc(c.currency || 'USD')} within three working days after the invoice.</p>`, async () => {
    const k = $('#mi_k').value, days = num($('#mi_days').value), rate = num($('#mi_rate').value), rem = $('#mi_rem').value.trim(), acc = k === 'demurrage' ? s.demurrageAcc : s.dispatchAcc;
    if (days <= 0 || rate <= 0) { toast('Enter the days and the rate per day.', 'err'); return false; }
    if (!acc) { toast(`Set the G/L account for ${k} in the NOSPA seller details first (Accounting decides which account).`, 'err'); return false; }
    let doc = null;
    const ok = await commit(() => {
      if (!ncCanBill() && !ncCanEdit()) fail('Only Accounting (billing) or the Commercial Manager can make this invoice.');
      const x = DB.docs.find(y => y.id === cid), type = k === 'demurrage' ? 'SI' : 'SCM';
      doc = newDoc(type); Object.assign(doc, { company: x.company, customer: x.customer, date: today() }); copyPartyToDoc(doc);
      const what = `${k === 'demurrage' ? 'Demurrage' : 'Despatch'} ${qtyf(days)} day(s) × ${x.currency || 'USD'} ${money(rate)}/day – vessel ${x.vesselName || '—'}, contract ${x.contractRef || x.no}${x.shipmentNo ? ', shipment ' + x.shipmentNo : ''}`;
      Object.assign(doc, { id: uid(), no: nextNo(type, x.company), currency: isFCY(x.currency) ? x.currency : '', customerPO: x.contractRef, dims: clone(x.dims || {}), createdBy: curUser().id, createdAt: new Date().toISOString(),
        misc: { contractId: x.id, kind: k, days, rate }, remarks: `${what}.${rem ? ' ' + rem : ''}`, dueDate: typeof addWorkdays === 'function' ? addWorkdays(today(), 3) : today() });
      const l = { type: 'G/L Account', no: acc, qty: days }; lineDefaults(doc, l); l.price = rate; l.description = what; l.uom = 'DAY'; doc.lines = [l];
      DB.docs.push(doc); ersHist(x, k === 'demurrage' ? 'Demurrage invoice drafted' : 'Despatch credit drafted', `${doc.no}: ${qtyf(days)} day(s) × ${money(rate)}`);
    }, `Sales contract: ${k} ${k === 'demurrage' ? 'invoice' : 'credit memo'} drafted`, c.no);
    if (ok !== false) { toast(`${doc.no} created as a draft. Check it and send it for approval.`); go(`#/doc/${doc.type}/${doc.id}`); } else return false;
  }, 'Create draft', true);
}

/* ---------- hooks ---------- */
const _approvalPanel_inv = approvalPanel;
approvalPanel = function (o) {
  const base = _approvalPanel_inv(o); if (!o || !['SI', 'SCM'].includes(o.type) || !o.id) return base;
  const c = ncOfDoc(o);
  return `<div class="card" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm primary" onclick="invPrint('${o.id}')">🖨 Print ${esc(invTitle(o).toLowerCase().replace(/ –.*/, ''))}</button>${c ? `<span class="small muted">Sales contract <a href="#/nospa/${c.id}">${esc(c.contractRef || c.no)}</a></span>` : ''}</div>` + base;
};
const _ncCard_inv = ncCard;
ncCard = function (id) {
  const html = _ncCard_inv(id); if (typeof html !== 'string' || !NC || !NC.id || !NC.loadedAt || NC_AMEND) return html;
  const misc = DB.docs.filter(x => x.misc && x.misc.contractId === NC.id && !['Cancelled', 'Rejected'].includes(x.status));
  const card = `<div class="card"><h3>Demurrage / despatch</h3>${misc.length ? `<p class="small" style="margin:0 0 6px">${misc.map(x => `<a href="#/doc/${x.type}/${x.id}">${esc(x.no)}</a> ${esc(x.misc.kind)} ${qtyf(x.misc.days)} d × ${money(x.misc.rate)} · ${esc(x.status)}`).join('<br>')}</p>` : '<p class="small muted" style="margin:0 0 6px">After the laytime statement: demurrage is invoiced to the buyer, despatch is credited.</p>'}
    ${ncCanBill() || ncCanEdit() ? `<button class="btn sm" onclick="ncMiscInv('${NC.id}')">Demurrage / despatch…</button>` : ''}</div>`;
  return html.replace('<div class="ers-side">', '<div class="ers-side">' + card);
};
