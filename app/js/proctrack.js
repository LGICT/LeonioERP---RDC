'use strict';
/* ============ Procurement Tracker (v0.36, replaces the Supply Chain daily to-do list) ============
   Purchasing → Procurement Tracker: every Purchase Requisition with its stage, worked out from the documents
   (nothing typed): PR approval → awaiting quotes → technical review → award / QAR approval → vendor accreditation →
   PO approval → awaiting delivery / partly delivered → for invoicing → due for payment → completed. Per PR: the
   milestone dates (PR, approved, RFQ sent, awarded, PO, PO approved, delivered, invoiced, paid), days in the current
   stage, age, PR-to-PO and PO-to-delivery cycle times, and the saving (PR estimate − PO amount, in pesos). Filters by
   stage, buyer (who made the RFQ / PO), vessel (VESSEL dimension) and the delivery location; this week's movement;
   Excel export. */

const PT = { st: '', buyer: '', vessel: '', loc: '', open: true };
const PT_STAGES = ['PR approval', 'Awaiting quotes', 'Technical review', 'Award / QAR approval', 'Vendor accreditation', 'PO approval', 'Awaiting delivery', 'Partly delivered', 'For invoicing', 'Due for payment', 'Completed', 'Rejected / cancelled'];
const ptD = s => s ? String(s).slice(0, 10) : '';
const ptRate = d => { try { return docRate(d); } catch (e) { return 1; } };
function ptRow(pr) {
  const co = pr.company, docs = DB.docs.filter(x => x.company === co);
  const rfq = docs.find(x => x.type === 'RFQ' && x.prId === pr.id && x.status !== 'Cancelled');
  const pqs = docs.filter(x => x.type === 'PQ' && x.prNo === pr.no), aw = rfq && rfq.award ? docs.find(x => x.id === rfq.award.pqId) : pqs.find(p => p.status === 'Approved');
  const pos = docs.filter(x => x.type === 'PO' && (x.prNo === pr.no || (aw && x.pqNo === aw.no)) && !['Cancelled', 'Rejected'].includes(x.status));
  const rrs = docs.filter(x => x.type === 'RR' && pos.some(p => p.no === x.poNo)).sort((a, b) => a.date.localeCompare(b.date));
  const pis = docs.filter(x => x.type === 'PI' && x.status === 'Posted' && (x.lines || []).some(l => pos.some(p => p.no === l.poNo)));
  const ap = DB.apLedger.filter(e => e.company === co && e.docType === 'PI' && pis.some(p => p.no === e.docNo));
  const paidAll = ap.length && ap.every(e => Math.abs(num(e.remaining)) < 0.005);
  const payDate = paidAll ? (() => { const ids = new Set(ap.map(e => e.id)); const pays = docs.filter(x => x.type === 'PAY' && x.status === 'Posted' && (x.lines || []).some(l => ids.has(l.entryId))); return pays.map(p => p.date).sort().slice(-1)[0] || ''; })() : '';
  const rcvd = p => (p.lines || []).every(l => num(l.qtyReceived) >= num(l.qty) - 0.0001);   // by quantity: the PO becomes "Completed" once invoiced
  const po = pos[0], fully = pos.length && pos.every(p => rcvd(p) || ['Received', 'Completed', 'Closed'].includes(p.status)), partly = pos.some(p => (p.lines || []).some(l => num(l.qtyReceived) > 0));
  let st;
  if (['Rejected', 'Cancelled'].includes(pr.status)) st = 'Rejected / cancelled';
  else if (pr.status !== 'Approved' && !['Ordered', 'Closed'].includes(pr.status) && !pos.length) st = 'PR approval';
  else if (pos.length) {
    if (pos.some(p => ['Draft', 'Pending Approval'].includes(p.status)) && !pos.some(p => ['Approved', 'Partially Received', 'Received', 'Completed'].includes(p.status))) st = 'PO approval';
    else if (!fully) st = partly ? 'Partly delivered' : 'Awaiting delivery';
    else if (!pis.length) st = 'For invoicing';
    else st = paidAll ? 'Completed' : 'Due for payment';
  } else if (aw && aw.status === 'Approved') st = typeof vaStatus === 'function' && typeof vaCfg === 'function' && vaCfg().enforce && !VA_OK.includes(vaStatus(aw.vendor, co)) ? 'Vendor accreditation' : 'PO approval';
  else if (aw && aw.status === 'Pending Approval') st = 'Award / QAR approval';
  else if (rfq) { const s = typeof rfqStage === 'function' ? rfqStage(rfq) : ''; st = s === 'Technical review' ? 'Technical review' : ['For award', 'Award pending approval'].includes(s) ? 'Award / QAR approval' : 'Awaiting quotes'; }
  else st = 'Awaiting quotes';
  const m = { pr: pr.date, prOk: ptD(pr.approvedAt), rfq: rfq ? (rfq.sentAt || rfq.date) : '', award: aw ? ptD(aw.approvedAt) : '', po: po ? po.date : '', poOk: po ? ptD(po.approvedAt) : '', del: fully ? (rrs.slice(-1)[0] || {}).date || '' : '', firstDel: (rrs[0] || {}).date || '', inv: pis.map(p => p.date).sort().slice(-1)[0] || '', paid: payDate };
  const last = [m.paid, m.inv, m.del, m.firstDel, m.poOk, m.po, m.award, m.rfq, m.prOk, m.pr].find(Boolean) || pr.date;
  const est = r2(sum(pr.lines || [], l => num(l.qty) * num(l.unitCost)) * ptRate(pr)), poAmt = r2(sum(pos, p => docTotals(p).subtotal * ptRate(p)));
  const buyer = ((DB.users.find(u => u.id === ((po || rfq || {}).createdBy))) || {}).name || '';
  return { id: pr.id, no: pr.no, date: pr.date, purpose: pr.purpose || pr.remarks || '', dept: pr.dept || ((pr.dims || {}).DEPT) || '', vessel: (pr.dims || {}).VESSEL || '', loc: (po || pr).location || '', st, m,
    inStage: st === 'Completed' || st === 'Rejected / cancelled' ? null : daysBetween(last, today()), age: daysBetween(pr.date, st === 'Completed' ? (m.paid || m.inv || today()) : today()),
    prToPo: m.po ? daysBetween(pr.date, m.po) : null, poToDel: m.po && m.del ? daysBetween(m.po, m.del) : null, est, poAmt, saving: poAmt && est ? r2(est - poAmt) : null,
    buyer, vendor: po ? ((vendorOf(po.vendor, co) || {}).name || po.vendor) : aw ? ((vendorOf(aw.vendor, co) || {}).name || aw.vendor) : '', poNo: pos.map(p => p.no).join(', '), rfqNo: rfq ? rfq.no : '', lines: (pr.lines || []).length };
}
route('proctrack', () => {
  const co = S.company, all = DB.docs.filter(d => d.type === 'PR' && d.company === co).map(ptRow);
  const rows = all.filter(r => (!PT.open || !['Completed', 'Rejected / cancelled'].includes(r.st)) && (!PT.st || r.st === PT.st) && (!PT.buyer || r.buyer === PT.buyer) && (!PT.vessel || r.vessel === PT.vessel) && (!PT.loc || r.loc === PT.loc))
    .sort((a, b) => PT_STAGES.indexOf(a.st) - PT_STAGES.indexOf(b.st) || (b.inStage || 0) - (a.inStage || 0));
  const wk = addDays(today(), -7), mv = k => all.filter(r => r.m[k] && r.m[k] > wk).length;
  const opts = k => [...new Set(all.map(r => r[k]).filter(Boolean))].sort().map(x => [x, x]);
  const cnt = s => all.filter(r => r.st === s).length, done = all.filter(r => r.st === 'Completed');
  const avg = k => { const v = all.map(r => r[k]).filter(x => x != null); return v.length ? Math.round(sum(v, x => x) / v.length) : '—'; };
  return pageHead('Procurement Tracker', `Every Purchase Requisition of ${esc(companyName(co))} and where it is now, worked out from the PR, RFQ, quotes, PO, receipts, invoices and payments. Replaces the daily to-do list.`, '<button class="btn" onclick="ptExport()">⬇ Excel</button>') +
    `<div class="tiles"><a class="tile"><span>Open</span><b>${all.filter(r => !['Completed', 'Rejected / cancelled'].includes(r.st)).length}</b><small>PRs not completed</small></a><a class="tile"><span>This week</span><b>${mv('pr')} / ${mv('po')} / ${mv('del')}</b><small>new PRs / POs issued / delivered</small></a>
      <a class="tile"><span>Avg. PR → PO</span><b>${avg('prToPo')} d</b><small>PO → delivery ${avg('poToDel')} d</small></a><a class="tile"><span>Savings</span><b>₱${money(sum(all.filter(r => r.saving != null), 'saving'))}</b><small>PR estimate − PO amount</small></a><a class="tile"><span>Completed</span><b>${done.length}</b><small>paid</small></a></div>
    <div class="card" style="padding:8px 12px"><div class="segs" style="flex-wrap:wrap">${PT_STAGES.map(s => `<button class="${PT.st === s ? 'on' : ''}" onclick="PT.st=PT.st==='${s}'?'':'${s}';${['Completed', 'Rejected / cancelled'].includes(s) ? 'PT.open=false;' : ''}render()">${s} (${cnt(s)})</button>`).join('')}</div></div>
    <div class="card filters"><div class="form-grid">
      <label class="fld"><span>Buyer</span><select onchange="PT.buyer=this.value;render()">${optionsHtml(opts('buyer'), PT.buyer, false).replace(/^/, '<option value="">All</option>')}</select></label>
      <label class="fld"><span>Vessel</span><select onchange="PT.vessel=this.value;render()">${optionsHtml(opts('vessel'), PT.vessel, false).replace(/^/, '<option value="">All</option>')}</select></label>
      <label class="fld"><span>Delivery location</span><select onchange="PT.loc=this.value;render()">${optionsHtml(opts('loc'), PT.loc, false).replace(/^/, '<option value="">All</option>')}</select></label>
      <label class="fld chk"><span>Open only</span><input type="checkbox" ${PT.open ? 'checked' : ''} onchange="PT.open=this.checked;render()"></label></div></div>
    <div class="card">${dataTable('proctrack', [{ l: 'PR', k: 'no' }, { l: 'Date', k: 'date' }, { l: 'Purpose', v: r => String(r.purpose).slice(0, 60) }, { l: 'Stage', v: r => r.st, html: r => badge(r.st) }, { l: 'Days in stage', v: r => r.inStage ?? '', num: 1 }, { l: 'Age (days)', k: 'age', num: 1 },
      { l: 'RFQ', k: 'rfqNo' }, { l: 'PO', k: 'poNo' }, { l: 'Vendor', k: 'vendor' }, { l: 'Buyer', k: 'buyer' }, { l: 'Vessel', k: 'vessel' }, { l: 'Deliver to', k: 'loc' },
      { l: 'Approved', v: r => r.m.prOk }, { l: 'PO date', v: r => r.m.po }, { l: 'Delivered', v: r => r.m.del || (r.m.firstDel ? 'part ' + r.m.firstDel : '') }, { l: 'Invoiced', v: r => r.m.inv }, { l: 'Paid', v: r => r.m.paid },
      { l: 'PR → PO (d)', v: r => r.prToPo ?? '', num: 1 }, { l: 'PO → delivery (d)', v: r => r.poToDel ?? '', num: 1 }, { l: 'Saving (₱)', v: r => r.saving ?? '', f: 'money' }], rows, { title: 'Procurement tracker', link: r => `#/doc/PR/${r.id}` })}
    <p class="small muted">Stages follow the documents: an approved PR without quotes is "Awaiting quotes"; an awarded quote whose vendor is not accredited is "Vendor accreditation"; a received PO without a posted invoice is "For invoicing"; an invoice not fully paid is "Due for payment". Days in stage count from the last milestone date.</p></div>`;
});
function ptExport() {
  const all = DB.docs.filter(d => d.type === 'PR' && d.company === S.company).map(ptRow);
  const head = ['PR', 'Date', 'Purpose', 'Stage', 'Days in stage', 'Age', 'RFQ', 'PO', 'Vendor', 'Buyer', 'Vessel', 'Deliver to', 'PR approved', 'RFQ sent', 'Awarded', 'PO date', 'PO approved', 'First delivery', 'Delivered', 'Invoiced', 'Paid', 'PR→PO days', 'PO→delivery days', 'PR estimate', 'PO amount', 'Saving'];
  const rows = all.map(r => [r.no, r.date, r.purpose, r.st, r.inStage ?? '', r.age, r.rfqNo, r.poNo, r.vendor, r.buyer, r.vessel, r.loc, r.m.prOk, r.m.rfq, r.m.award, r.m.po, r.m.poOk, r.m.firstDel, r.m.del, r.m.inv, r.m.paid, r.prToPo ?? '', r.poToDel ?? '', r.est, r.poAmt, r.saving ?? '']);
  downloadBlob(xlsxBlob('Procurement tracker', [[`Procurement tracker – ${companyName(S.company)} – ${today()}`], [], head, ...rows], head.map((h, i) => [10, 11, 36, 20][i] || 13)), fileSafe(`Procurement_tracker_${S.company}_${today()}.xlsx`));
  toast(`${rows.length} PR(s) exported.`);
}
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.proctrack = 'req';
(() => { const p = NAV.find(x => x[0] === 'Purchasing'); if (p && !p[1].some(l => l[0] === '#/proctrack')) p[1].splice(0, 0, ['#/proctrack', 'Procurement Tracker']); })();
