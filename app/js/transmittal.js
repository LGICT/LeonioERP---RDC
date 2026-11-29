'use strict';
/* ============ Transmittal and gate pass from Transfer Orders (v0.26, Gap 9, decision 18) ============
   Lambert / Alabang to mine transfers run as Transfer Orders. Once the transfer is shipped, "Transmittal & gate pass"
   asks for the vehicle, plate no., driver, seal no. and who released it (kept on the transfer and in the Change Log)
   and prints one A4 page: the transmittal (items, quantities, from / in transit / to, signatures of the releasing
   warehouse, the driver and the receiving site) and a gate pass strip for the guard. Reprints are marked as such.
   The layout follows the ERP's own forms until a sample of CPD-SCW-003-02 is available. */

const tmCan = d => d && d.type === 'TO' && d.id && ['Shipped', 'Received', 'Partially Received'].includes(d.status);
function tmPanel(d) {
  if (!d || d.type !== 'TO' || !d.id) return '';
  const t = d.transmittal;
  return `<div class="card"><div class="lines-head"><h3 style="margin:0">Transmittal &amp; gate pass</h3>${tmCan(d) ? `<button class="btn sm primary" onclick="tmPrint()">🖨 ${t ? 'Reprint' : 'Print'} transmittal &amp; gate pass</button>` : ''}</div>
    <p class="small muted" style="margin:6px 0 0">${t ? `Vehicle ${esc(t.vehicle || '—')} · plate ${esc(t.plate || '—')} · driver ${esc(t.driver || '—')}${t.seal ? ' · seal ' + esc(t.seal) : ''} · released by ${esc(t.releasedBy || '—')} · printed ${esc(t.printedAt)} by ${esc(t.printedBy)}${t.prints > 1 ? ` (${t.prints} prints)` : ''}`
      : tmCan(d) ? 'Print it for the driver and the guard when the goods leave.' : 'Available once the transfer is shipped.'}</p></div>`;
}
function tmPrint() {
  const d = dbDoc(), t = d.transmittal || {};
  const F = [{ k: 'vehicle', l: 'Vehicle (truck, van, LCT…)' }, { k: 'plate', l: 'Plate no.' }, { k: 'driver', l: 'Driver / carrier' }, { k: 'seal', l: 'Seal no.' }, { k: 'releasedBy', l: 'Released by (warehouse)' }, { k: 'notes', l: 'Notes for the guard', w: 'w2' }];
  modal(`Transmittal & gate pass – ${d.no}`, `<div class="form-grid">${F.map(f => fieldHtml(f, f.k === 'releasedBy' ? (t.releasedBy || curUser().name) : t[f.k], 'tm')).join('')}</div>`, async () => {
    const v = readForm(F, 'tm'); if (!v.plate && !v.driver) { toast('Enter at least the plate no. or the driver.', 'err'); return false; }
    const win = window.open('', '_blank'); if (!win) { toast('Allow pop-ups to print.', 'err'); return false; }   // opened during the click, before saving
    const ok = await commit(() => { const x = dbDoc(); if (!tmCan(x)) fail('The transfer must be shipped first.'); const prev = x.transmittal || {};
      x.transmittal = { ...v, printedAt: `${today()} ${new Date().toTimeString().slice(0, 5)}`, printedBy: curUser().name, prints: num(prev.prints) + 1 }; ED.transmittal = x.transmittal; },
      `Transmittal & gate pass printed (${v.plate || ''} ${v.driver || ''})`.trim(), d.no);
    if (ok === false) { win.close(); return false; }
    tmWindow(dbDoc(), win); render();
  }, 'Print');
}
function tmWindow(d, w) {
  const co = DB.companies.find(c => c.code === d.company) || {}, t = d.transmittal || {};
  const loc = c => { const l = locOf(d.company, c) || {}; return `${esc(c || '')}${l.name ? ' – ' + esc(l.name) : ''}`; };
  const rows = (d.lines || []).map((l, i) => { const it = itemOf(l.item, d.company) || {}; return `<tr><td>${i + 1}</td><td>${esc(l.item)}</td><td>${esc(l.description || it.description || '')}</td><td class="n">${qtyf(l.qtyShipped || l.qty)}</td><td>${esc(l.uom || it.uom || '')}</td><td></td></tr>`; }).join('');
  const reprint = num(t.prints) > 1 ? `<div class="rp">REPRINT ${num(t.prints)}</div>` : '';
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Transmittal ${esc(d.no)}</title><style>@page{size:A4;margin:12mm} body{font:11px Arial,sans-serif;color:#000;margin:0;position:relative}
    .hd{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px} h1{font-size:16px;margin:0} .kv{display:grid;grid-template-columns:1fr 1fr;gap:3px 20px;margin-bottom:6px}
    table{border-collapse:collapse;width:100%} th,td{border:1px solid #000;padding:3px 5px;text-align:left;vertical-align:top} th{background:#eee} .n{text-align:right}
    .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:34px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px}
    .cut{border-top:1px dashed #000;margin:26px 0 10px;text-align:center;font-size:9px;color:#444} .gp{border:2px solid #000;padding:8px} .gp h2{font-size:14px;margin:0 0 6px}
    .rp{position:absolute;top:0;right:0;border:2px solid #000;padding:2px 8px;font-weight:700}</style></head><body>${reprint}
    <div class="hd"><div><b>${esc(co.legalName || co.name || d.company)}</b><br>${esc(co.address || '')}</div><div style="text-align:right"><h1>TRANSMITTAL</h1>Transfer Order <b>${esc(d.no)}</b><br>Shipped ${esc((d.shippedAt || d.date || '').slice(0, 10))}</div></div>
    <div class="kv"><div>From: <b>${loc(d.fromLoc)}</b></div><div>To: <b>${loc(d.toLoc)}</b></div><div>In transit: ${loc(d.transitLoc)}</div><div>Vehicle: <b>${esc(t.vehicle || '')}</b> · Plate: <b>${esc(t.plate || '')}</b></div>
      <div>Driver / carrier: <b>${esc(t.driver || '')}</b></div><div>Seal no.: <b>${esc(t.seal || '')}</b></div></div>
    ${d.remarks ? `<p>Remarks: ${esc(d.remarks)}</p>` : ''}
    <table><thead><tr><th>#</th><th>Item No.</th><th>Description</th><th class="n">Quantity</th><th>UoM</th><th>Received qty / condition</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="sig"><div>Released by: ${esc(t.releasedBy || '')}<br><small>warehouse, signature / date</small></div><div>Delivered by: ${esc(t.driver || '')}<br><small>driver, signature / date</small></div><div>Received by<br><small>receiving site, signature / date</small></div></div>
    <div class="cut">✂ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -</div>
    <div class="gp"><h2>GATE PASS</h2><div class="kv"><div>Transfer Order: <b>${esc(d.no)}</b></div><div>Date: <b>${esc((d.shippedAt || d.date || '').slice(0, 10))}</b></div><div>From: <b>${loc(d.fromLoc)}</b></div><div>To: <b>${loc(d.toLoc)}</b></div>
      <div>Vehicle / plate: <b>${esc(t.vehicle || '')} ${esc(t.plate || '')}</b></div><div>Driver: <b>${esc(t.driver || '')}</b></div><div>Items: <b>${(d.lines || []).length} line(s), ${qtyf(sum(d.lines || [], l => num(l.qtyShipped || l.qty)))} units</b></div><div>Seal no.: <b>${esc(t.seal || '')}</b></div></div>
      ${t.notes ? `<p>Notes: ${esc(t.notes)}</p>` : ''}<div class="sig"><div>Released by</div><div>Guard on duty / time out</div><div>Driver</div></div></div>
    <p style="font-size:8px;color:#444;margin-top:8px">Printed ${esc(t.printedAt || '')} by ${esc(t.printedBy || '')} from the Leonio ERP.</p><script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}
const _approvalPanel_tm = approvalPanel;
approvalPanel = function (o) { const base = _approvalPanel_tm(o); return o && o.type === 'TO' ? tmPanel(o) + base : base; };
