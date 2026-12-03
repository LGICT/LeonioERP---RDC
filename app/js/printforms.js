'use strict';
/* ============ Remaining printouts (v0.38, Gap 14) ============
   · Cheque voucher on every Payment Journal: payee, check no., bank, amount and amount in words, the invoices paid
     (supplier invoice no., amount, withholding), the accounting entries once posted, and prepared / checked /
     approved / received by (with O.R. no. and date to fill in).
   · Purchase Requisition: requester, department, delivery location, needed by, purpose, items with estimated cost,
     every approval step, signature lines with the names from the ERP.
   · Receiving report (WRR) on every posted receipt: vendor, PO, DR / WAR no., location, items received, and received by /
     inspected by / checked by.
   In the ERP's own layout until samples of your forms arrive; the paper forms can then be matched exactly. */

function pfWin(title, body, co) {
  const c = DB.companies.find(x => x.code === co) || {}, w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to print.', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4;margin:12mm} body{font:10.5px Arial,sans-serif;color:#000;margin:0}
    .hd{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px} h1{font-size:16px;margin:0;text-align:right} h3{font-size:10.5px;margin:10px 0 3px;text-transform:uppercase}
    table{border-collapse:collapse;width:100%} .g th,.g td{border:1px solid #000;padding:3px 5px;text-align:left;vertical-align:top} .g th{background:#eee} .n{text-align:right;white-space:nowrap}
    .kv td{border:1px solid #000;padding:4px 6px} .kv td.l{background:#f2f2f2;width:120px} .sig{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:34px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px;min-height:30px}
    .muted{color:#444} .big{font-size:13px;font-weight:700}</style></head><body><div class="hd"><div><b style="font-size:12px">${esc(c.legalName || c.name || co)}</b><br>${esc(c.address || '')}${c.tin ? `<br>TIN ${esc(c.tin)}` : ''}</div><div>${body.head}</div></div>${body.main}
    <p class="muted" style="font-size:8px;margin-top:12px">Printed ${esc(new Date().toLocaleString('en-PH'))} by ${esc(curUser().name)} from the Leonio ERP.</p><script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}
const pfUser = id => (DB.users.find(u => u.id === id) || {}).name || '';
const pfAp = d => (d.approvals || []).filter(a => a.status === 'Approved' && !a.auto);
const pfApTable = d => (d.approvals || []).length ? `<h3>Approvals</h3><table class="g"><thead><tr><th>Step</th><th>Approver</th><th>Decision</th><th>Date</th><th>Comment</th></tr></thead><tbody>${d.approvals.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.role || '')}</td><td>${esc(a.auto ? 'Automatic' : a.status)}${a.by && !a.auto ? ' – ' + esc(a.by) : ''}</td><td>${esc(typeof apLocal === 'function' ? apLocal(a.at) : String(a.at || '').slice(0, 16))}</td><td>${esc(a.comment || '')}</td></tr>`).join('')}</tbody></table>` : '';

function pfVoucher(id) {
  const d = DB.docs.find(x => x.id === id); if (!d) return;
  const co = d.company, v = vendorOf(d.vendor, co) || { name: d.vendor }, cur = d.currency || 'PHP', b = M(co).bankAccounts.find(x => x.code === d.bank) || {};
  const amt = num(d.amount) || Math.abs(sum(d.lines || [], 'amount')), gl = DB.gl.filter(g => g.company === co && g.docType === 'PAY' && g.docNo === d.no);
  const inv = (d.lines || []).map(l => { const e = DB.apLedger.find(x => x.id === l.entryId) || {}; return `<tr><td>${esc(l.docNo || e.docNo || '')}</td><td>${esc(e.extDocNo || '')}</td><td>${esc(e.date || '')}</td><td>${esc(l.desc || e.desc || '')}</td><td class="n">${money(l.amount)}</td></tr>`; }).join('');
  pfWin(`Cheque voucher ${d.no}`, { head: `<h1>CHEQUE VOUCHER</h1><table style="margin-left:auto"><tr><td>CV No.</td><td><b>${esc(d.no)}</b></td></tr><tr><td>Date</td><td>${esc(d.date || '')}</td></tr><tr><td>Status</td><td>${esc(d.status)}${d.voided ? ' – VOIDED' : ''}</td></tr></table>`,
    main: `<table class="kv"><tr><td class="l">Payee</td><td colspan="3" class="big">${esc(v.name)}</td></tr><tr><td class="l">TIN / address</td><td colspan="3">${esc(v.tin || '')} ${esc([v.address, v.city].filter(Boolean).join(', '))}</td></tr>
      <tr><td class="l">Bank</td><td>${esc(d.bank || '')} ${esc(b.name || '')}</td><td class="l">${esc(d.method || 'Check')} no.</td><td><b>${esc(d.checkNo || '')}</b></td></tr>
      <tr><td class="l">Amount</td><td colspan="3" class="big">${esc(cur)} ${money(amt)}</td></tr><tr><td class="l">In words</td><td colspan="3">${esc(usdWords(amt, cur === 'PHP' ? 'Pesos' : cur === 'USD' ? 'US Dollars' : cur).toUpperCase())}</td></tr>
      <tr><td class="l">Particulars</td><td colspan="3">${esc(d.remarks || '')}${d.rfpNo ? ` (RFP ${esc(d.rfpNo)})` : ''}</td></tr></table>
      ${inv ? `<h3>Invoices paid</h3><table class="g"><thead><tr><th>Document</th><th>Supplier invoice</th><th>Date</th><th>Description</th><th class="n">Amount paid</th></tr></thead><tbody>${inv}</tbody></table>` : ''}
      <h3>Accounting entries</h3>${gl.length ? `<table class="g"><thead><tr><th>Account</th><th>Name</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${gl.map(g => `<tr><td>${esc(g.account)}</td><td>${esc(accName(g.account, co))}</td><td class="n">${g.debit ? money(g.debit) : ''}</td><td class="n">${g.credit ? money(g.credit) : ''}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="2"><b>Total</b></td><td class="n"><b>${money(sum(gl, 'debit'))}</b></td><td class="n"><b>${money(sum(gl, 'credit'))}</b></td></tr></tfoot></table>` : '<p class="muted">Shown once the payment is posted.</p>'}
      <div class="sig"><div>Prepared by<br><b>${esc(pfUser(d.createdBy))}</b></div><div>Checked by<br><b>${esc(pfAp(d).length > 1 ? pfAp(d)[0].by : '')}</b></div><div>Approved by<br><b>${esc(pfAp(d).length ? pfAp(d).slice(-1)[0].by : '')}</b></div><div>Received by / date<br><span class="muted">O.R. no. ______</span></div></div>` }, co);
}
function pfPR(id) {
  const d = DB.docs.find(x => x.id === id); if (!d) return;
  const co = d.company, req = pfUser(d.requestedBy || d.createdBy), R = (() => { try { return docRate(d); } catch (e) { return 1; } })();
  const rows = (d.lines || []).map((l, i) => { const unit = num(l.unitCost), amt = r2(num(l.qty) * unit); return `<tr><td>${i + 1}</td><td>${esc(l.no || '')}</td><td>${esc(l.description || '')}${l.brand ? `<div class="muted">Brand: ${esc(l.brand)}</div>` : ''}${l.specs ? `<div class="muted">${esc(l.specs)}</div>` : ''}</td><td>${esc(l.uom || '')}</td><td class="n">${qtyf(l.qty)}</td><td class="n">${unit ? money(unit) : ''}</td><td class="n">${amt ? money(amt) : ''}</td></tr>`; }).join('');
  const tot = r2(sum(d.lines || [], l => num(l.qty) * num(l.unitCost)) * R);
  pfWin(`Purchase Requisition ${d.no}`, { head: `<h1>PURCHASE REQUISITION</h1><table style="margin-left:auto"><tr><td>PR No.</td><td><b>${esc(d.no)}</b></td></tr><tr><td>Date</td><td>${esc(d.date || '')}</td></tr><tr><td>Status</td><td>${esc(d.status)}</td></tr></table>`,
    main: `<table class="kv"><tr><td class="l">Requested by</td><td>${esc(req)}</td><td class="l">Department</td><td>${esc(d.dept || (d.dims || {}).DEPT || '')}</td></tr><tr><td class="l">Deliver to</td><td>${esc(d.location || '')}</td><td class="l">Needed by</td><td>${esc(d.needDate || d.requiredDate || '')}</td></tr>
      ${d.criticality || d.purchaseType || d.vessel ? `<tr><td class="l">Criticality</td><td>${esc(d.criticality || '')}</td><td class="l">Purchase type / vessel</td><td>${esc(d.purchaseType || '')} ${esc(d.vessel || (d.dims || {}).VESSEL || '')}</td></tr>` : ''}
      <tr><td class="l">Purpose</td><td colspan="3">${esc(d.purpose || '')}</td></tr></table>
      <h3>Items</h3><table class="g"><thead><tr><th>#</th><th>No.</th><th>Description / specifications</th><th>UoM</th><th class="n">Qty</th><th class="n">Est. unit cost</th><th class="n">Est. amount</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="6"><b>Estimated total (₱)</b></td><td class="n"><b>${money(tot)}</b></td></tr></tfoot></table>
      ${pfApTable(d)}<div class="sig"><div>Requested by<br><b>${esc(req)}</b></div><div>Noted by<br><b>${esc(pfAp(d)[0] ? pfAp(d)[0].by : '')}</b></div><div>Approved by<br><b>${esc(pfAp(d).length ? pfAp(d).slice(-1)[0].by : '')}</b></div><div>Received by (Purchasing)</div></div>` }, co);
}
function pfRR(id) {
  const d = DB.docs.find(x => x.id === id); if (!d) return;
  const co = d.company, v = vendorOf(d.vendor, co) || { name: d.vendor }, po = DB.docs.find(x => x.type === 'PO' && x.no === d.poNo && x.company === co) || {};
  const rows = (d.lines || []).map((l, i) => { const pl = (po.lines || [])[l.poLine] || {}; return `<tr><td>${i + 1}</td><td>${esc(l.no || '')}</td><td>${esc(l.description || '')}</td><td>${esc(l.uom || '')}</td><td class="n">${qtyf(pl.qty || '')}</td><td class="n"><b>${qtyf(l.qty)}</b></td><td>${esc(l.bin || '')}</td><td></td></tr>`; }).join('');
  pfWin(`Receiving report ${d.no}`, { head: `<h1>RECEIVING REPORT</h1><table style="margin-left:auto"><tr><td>RR No.</td><td><b>${esc(d.no)}</b></td></tr><tr><td>Date received</td><td>${esc(d.date || '')}</td></tr></table>`,
    main: `<table class="kv"><tr><td class="l">Supplier</td><td colspan="3"><b>${esc(v.name)}</b> (${esc(d.vendor || '')})</td></tr><tr><td class="l">PO No.</td><td>${esc(d.poNo || '')}</td><td class="l">DR / WAR No.</td><td>${esc(d.drNo || '')}</td></tr>
      <tr><td class="l">Received at</td><td>${esc(d.location || '')}</td><td class="l">PR No.</td><td>${esc(po.prNo || '')}</td></tr>${d.remarks ? `<tr><td class="l">Remarks</td><td colspan="3">${esc(d.remarks)}</td></tr>` : ''}</table>
      <h3>Items received</h3><table class="g"><thead><tr><th>#</th><th>No.</th><th>Description</th><th>UoM</th><th class="n">Ordered</th><th class="n">Received</th><th>Bin</th><th>Condition / remarks</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="sig"><div>Delivered by (supplier)</div><div>Received by<br><b>${esc(pfUser(d.createdBy))}</b></div><div>Inspected by</div><div>Checked by (Supply Chain)</div></div>` }, co);
}
const _extraButtons_pf = extraButtons;
extraButtons = function (btn) {
  _extraButtons_pf(btn); if (!ED || !ED.id) return;
  if (ED.type === 'PAY') btn('🖨 Cheque voucher', `pfVoucher('${ED.id}')`, 'ghost');
  if (ED.type === 'PR') btn('🖨 Print PR', `pfPR('${ED.id}')`, 'ghost');
  if (ED.type === 'RR') btn('🖨 Receiving report', `pfRR('${ED.id}')`, 'ghost');
};
