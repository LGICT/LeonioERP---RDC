'use strict';
/* ============ Printable request form with approval history (v0.29, Gap 16) ============
   On a Material Request: "Print MRF / MIF" prints one A4 page in place of the paper Material Request / Material
   Issuance Form: requester, department, issue-from location, equipment, purpose, the items with requested and issued
   quantities, cost and total, every approval step (who, when, comment), the releases (date, released by, received
   by) and the full history, with signature lines filled with the names from the ERP. */

function mrfPrint(id) {
  const d = DB.docs.find(x => x.id === id && x.type === 'MR'); if (!d) return;
  const co = DB.companies.find(c => c.code === d.company) || {}, u = ersUser(d.requestedBy || d.createdBy), w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'err');
  const dt = s => { if (!s) return ''; if (String(s).length <= 10) return s; const x = new Date(s); return isNaN(x) ? String(s) : `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`; };   // local time
  const ap = (d.approvals || []), lastAp = ap.filter(a => a.status === 'Approved' && !a.auto).slice(-1)[0], rel = (d.releases || []);
  const items = (d.lines || []).map((l, i) => { const est = num(l.estCost) || ersCost(d.company, l.item), unit = l.issuedQty && l.issuedValue ? l.issuedValue / l.issuedQty : est, amt = num(l.issuedValue) + (l.purchase ? 0 : Math.max(0, num(l.qty) - num(l.issuedQty)) * est);
    return `<tr><td>${i + 1}</td><td>${esc(l.item)}</td><td>${esc(l.description || '')}${l.purchase ? ' <i>(to purchase)</i>' : ''}${l.brand || l.specs ? `<div class="muted">${l.brand ? 'Brand: ' + esc(l.brand) : ''}${l.brand && l.specs ? ' · ' : ''}${esc(l.specs || '')}</div>` : ''}</td><td>${esc(l.uom || '')}</td><td class="n">${qtyf(l.qty)}</td><td class="n">${qtyf(num(l.issuedQty))}</td><td class="n">${money(unit)}</td><td class="n">${money(amt)}</td></tr>`; }).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.no)}</title><style>@page{size:A4;margin:12mm} body{font:10.5px Arial,sans-serif;color:#000;margin:0}
    .hd{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px} h1{font-size:15px;margin:0} h3{font-size:11px;margin:10px 0 4px;text-transform:uppercase}
    .kv{display:grid;grid-template-columns:1fr 1fr 1fr;gap:3px 16px} table{border-collapse:collapse;width:100%} th,td{border:1px solid #000;padding:3px 5px;text-align:left;vertical-align:top} th{background:#eee} .n{text-align:right;white-space:nowrap}
    .sig{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:30px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px} .muted{color:#444}</style></head><body>
    <div class="hd"><div><b>${esc(co.legalName || co.name || d.company)}</b><br>${esc(co.address || '')}</div><div style="text-align:right"><h1>MATERIAL REQUEST / ISSUANCE FORM</h1>MRF / MIF No. <b>${esc(d.no)}</b><br>Status: <b>${esc(d.status)}</b></div></div>
    <div class="kv"><div>Requested by: <b>${esc(u.name)}</b></div><div>Department: <b>${esc(d.dept || '')}</b></div><div>Date requested: <b>${esc(d.date || '')}</b></div>
      <div>Issue from: <b>${esc(d.location || '')}</b></div><div>Priority: <b>${esc(d.priority || 'Normal')}</b></div><div>Needed by: <b>${esc(d.neededBy || '')}</b></div>
      ${d.equipment ? `<div style="grid-column:span 3">Equipment / asset: <b>${esc(d.equipment)}</b> ${esc((faOf(d.equipment, d.company) || {}).description || '')}</div>` : ''}</div>
    <p><span class="muted">Purpose / justification:</span> ${esc(d.purpose || '')}</p>
    <table><thead><tr><th>#</th><th>Item No.</th><th>Description</th><th>UoM</th><th class="n">Requested</th><th class="n">Issued</th><th class="n">Unit cost</th><th class="n">Amount</th></tr></thead><tbody>${items}</tbody>
      <tfoot><tr><td colspan="7"><b>Total</b></td><td class="n"><b>₱${money(sum((d.lines || []).filter(l => !l.purchase), l => num(l.issuedValue) + Math.max(0, num(l.qty) - num(l.issuedQty)) * (num(l.estCost) || ersCost(d.company, l.item))))}</b></td></tr></tfoot></table>
    ${(d.prNos || []).length ? `<p>Purchase Requisitions for shortages: ${esc(d.prNos.join(', '))}</p>` : ''}
    <h3>Approvals</h3><table><thead><tr><th>Step</th><th>Approver</th><th>Decision</th><th>Date / time</th><th>Comment</th></tr></thead><tbody>
      ${ap.length ? ap.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.role || '')}</td><td>${esc(a.auto ? 'Automatic' : a.status)}${a.by && !a.auto ? ' – ' + esc(a.by) : ''}</td><td>${esc(dt(a.at))}</td><td>${esc(a.comment || '')}</td></tr>`).join('') : '<tr><td colspan="5" class="muted">No approval steps.</td></tr>'}</tbody></table>
    ${rel.length ? `<h3>Releases (material issuance)</h3><table><thead><tr><th>Date</th><th>Released by</th><th>Received by</th><th>Items</th><th class="n">Cost</th></tr></thead><tbody>${rel.map(r => `<tr><td>${esc(r.date)}</td><td>${esc(r.by || '')}</td><td>${esc(r.receivedBy || '')}</td><td>${esc((r.lines || []).map(l => `${l.item} × ${qtyf(l.qty)}`).join(', '))}</td><td class="n">${money(r.value)}</td></tr>`).join('')}</tbody></table>` : ''}
    <h3>History</h3><table><tbody>${(d.history || []).map(h => `<tr><td style="width:110px">${esc(dt(h.at))}</td><td style="width:150px">${esc(h.action)}</td><td style="width:150px">${esc(h.by || '')}</td><td>${esc(h.remarks || '')}</td></tr>`).join('')}</tbody></table>
    <div class="sig"><div>Requested by<br><b>${esc(u.name)}</b></div><div>Approved by<br><b>${esc(lastAp ? lastAp.by : '')}</b></div><div>Released by<br><b>${esc(rel.length ? rel[rel.length - 1].by : '')}</b></div><div>Received by<br><b>${esc(rel.length ? rel[rel.length - 1].receivedBy || '' : '')}</b></div></div>
    <p class="muted" style="font-size:8px;margin-top:10px">Printed ${esc(new Date().toLocaleString('en-PH'))} by ${esc(curUser().name)} from the Leonio ERP. The approvals above were given in the ERP; no wet signature is needed for them.</p>
    <script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}
const _ersreq_p = ROUTES.ersreq;
ROUTES.ersreq = function (id) {
  const html = _ersreq_p.apply(this, arguments);
  return typeof html === 'string' && DB.docs.some(x => x.id === id && x.type === 'MR') ? html.replace('<a class="btn ghost" href="#/ersmy">← My Requests</a>', `<button class="btn" onclick="mrfPrint('${id}')">🖨 Print MRF / MIF</button><a class="btn ghost" href="#/ersmy">← My Requests</a>`) : html;
};
