'use strict';
/* ============ Purchase Return Order: return shipment and return slip (v0.25) ============
   Like Business Central's Purchase Return Order: an approved Purchase Credit Memo / Return can first ship the goods
   back ("Post return shipment"), which takes the items out of stock at the return price (quantity and expected cost,
   no G/L entry, like a purchase receipt in reverse) and creates a Posted Return Shipment (RS) with a return slip to
   print for the driver, the guard and the supplier. Posting the credit memo afterwards books only the value and the
   G/L, and clears the expected cost. Several partial shipments are possible; the credit memo can be posted once every
   item line is fully shipped. Without a shipment the credit memo still posts goods and credit in one step as before.
   The return period (7 days) is checked when shipping too. */

DOCS.RS = { name: 'Posted Return Shipment', plural: 'Posted Return Shipments', party: 'vendor', lines: 'purchase', post: false, system: true, bc: 'Posted Return Shipment',
  head: [PARTY.vendor, { k: 'date', l: 'Shipment Date', t: 'date' }, { k: 'location', l: 'Location Code', t: 'ref', ref: 'locations' }, { k: 'pretNo', l: 'Return / Credit Memo No.' }, { k: 'vehicle', l: 'Vehicle / plate no.' },
    { k: 'driver', l: 'Driver / carrier' }, { k: 'remarks', l: 'Remarks', t: 'textarea', w: 'w2' }] };
if (typeof DOC_AREA === 'object') DOC_AREA.RS = DOC_AREA.PRET;
(() => { const g = NAV.find(x => x[0] === 'Purchasing'); if (g && !g[1].some(l => l[0] === '#/docs/RS')) { const i = g[1].findIndex(l => l[0] === '#/docs/PRET'); g[1].splice(i < 0 ? g[1].length : i + 1, 0, ['#/docs/RS', 'Posted Return Shipments']); } })();

const rsOf = d => DB.docs.filter(x => x.type === 'RS' && x.company === d.company && x.pretNo === d.no && x.status === 'Posted');
const rsInvLines = d => (d.lines || []).map((l, i) => ({ l, i, it: l.type === 'Item' ? itemOf(l.no, d.company) : null })).filter(x => x.it && x.it.type === 'Inventory');
const rsCanShip = d => d.type === 'PRET' && d.status === 'Approved' && rsInvLines(d).some(x => num(x.l.qtyShipped) < num(x.l.qty) - 0.0001) && (can(DOC_AREA.PRET || 'pi', 'post') || isAdmin());

function rsPanel(d) {
  if (d.type !== 'PRET' || !d.id || !rsInvLines(d).length) return '';
  const S_ = rsOf(d), L = rsInvLines(d), shippedAny = L.some(x => num(x.l.qtyShipped) > 0);
  return `<div class="card"><div class="lines-head"><h3 style="margin:0">Return shipment</h3>${rsCanShip(d) ? '<button class="btn sm primary" onclick="rsShip()">Post return shipment…</button>' : ''}</div>
    <table class="grid compact"><thead><tr><th>Item</th><th class="num">To return</th><th class="num">Shipped</th><th class="num">Left</th></tr></thead><tbody>
    ${L.map(x => `<tr><td>${esc(x.l.no)} <span class="small muted">${esc(x.l.description || '')}</span></td><td class="num">${qtyf(x.l.qty)}</td><td class="num">${qtyf(num(x.l.qtyShipped))}</td><td class="num">${qtyf(Math.max(0, num(x.l.qty) - num(x.l.qtyShipped)))}</td></tr>`).join('')}</tbody></table>
    ${S_.length ? `<p class="small" style="margin:8px 0 0">Shipments: ${S_.map(s => `<a href="#/doc/RS/${s.id}">${esc(s.no)}</a> ${esc(s.date)} <a href="#" onclick="rsPrint('${s.id}');return false">🖨 slip</a>`).join(' · ')}</p>` : ''}
    <p class="small muted" style="margin:6px 0 0">${d.status === 'Posted' ? 'Posted.' : shippedAny ? 'The goods are out of stock; posting the credit memo books the value and the G/L. Post it once every line is fully shipped.' : d.status === 'Approved' ? 'Ship the goods first (Return Order), or post the credit memo directly to return and credit in one step.' : 'Once approved, the goods can be shipped back before the credit memo is posted.'}</p></div>`;
}
function rsShip() {
  const d = dbDoc(), L = rsInvLines(d).filter(x => num(x.l.qty) - num(x.l.qtyShipped) > 0.0001);
  modal(`Post return shipment – ${d.no}`, `<div class="form-grid"><label class="fld"><span>Shipment date *</span><input type="date" id="rs_d" value="${today()}"></label><label class="fld"><span>Vehicle / plate no.</span><input id="rs_v"></label><label class="fld"><span>Driver / carrier</span><input id="rs_dr"></label><label class="fld w3"><span>Remarks</span><input id="rs_r" value="${esc(d.remarks || '')}"></label></div>
    <table class="grid compact" style="margin-top:8px"><thead><tr><th>Item</th><th class="num">Left to ship</th><th class="num">Ship now</th></tr></thead><tbody>${L.map(x => `<tr><td>${esc(x.l.no)} <span class="small muted">${esc(x.l.description || '')}</span></td><td class="num">${qtyf(num(x.l.qty) - num(x.l.qtyShipped))}</td><td class="num"><input type="number" step="any" class="rs_q" data-i="${x.i}" value="${r4(num(x.l.qty) - num(x.l.qtyShipped))}" style="width:100px;text-align:right"></td></tr>`).join('')}</tbody></table>
    <p class="small muted">The items leave stock at ${esc(d.location || '')} at the return price (expected cost, no G/L entry). Posting the credit memo books the value.</p>`, async () => {
    const date = $('#rs_d').value, q = $$('.rs_q').map(e => ({ i: +e.dataset.i, qty: num(e.value) })).filter(x => x.qty > 0);
    if (!date) { toast('Enter the shipment date.', 'err'); return false; }
    if (!q.length) { toast('Enter a quantity to ship.', 'err'); return false; }
    let rsNo = '';
    const ok = await commit(() => {
      const doc = dbDoc(); if (!rsCanShip(doc)) fail('Only an approved return with items left to ship can be shipped, by someone who may post purchase documents.');
      returnBlock({ ...doc, date });
      const R = docRate(doc), rs = { id: uid(), type: 'RS', no: nextNo('RS', doc.company), company: doc.company, date, status: 'Posted', vendor: doc.vendor, location: doc.location, pretNo: doc.no, vehicle: $('#rs_v').value.trim(), driver: $('#rs_dr').value.trim(),
        remarks: $('#rs_r').value.trim(), dims: clone(doc.dims || {}), createdBy: curUser().id, createdAt: new Date().toISOString(), postedAt: new Date().toISOString(), approvals: [], lines: [] };
      for (const x of q) {
        const l = doc.lines[x.i], left = r4(num(l.qty) - num(l.qtyShipped)); if (x.qty > left + 0.0001) fail(`${l.no}: only ${qtyf(left)} left to ship.`);
        const unit = r4(lineCalc(doc, { ...l, qty: 1 }).base * R);
        postItem(rs, l.no, doc.location, -x.qty, 0, -r2(x.qty * unit), 'Return Shipment', l.bin);
        l.qtyShipped = r4(num(l.qtyShipped) + x.qty); (l.shipCost = l.shipCost || []).push({ rs: rs.no, qty: x.qty, unit });
        rs.lines.push({ pretLine: x.i, type: 'Item', no: l.no, description: l.description, uom: l.uom, qty: x.qty, unitCost: unit, bin: l.bin || '' });
      }
      DB.docs.push(rs); rsNo = rs.no; ersHist(doc, 'Return shipped', `${rs.no}: ${rs.lines.map(l => `${l.no} × ${qtyf(l.qty)}`).join(', ')}`);
    }, 'Posted return shipment', d.no);
    if (ok !== false) { toast(`Return shipment ${rsNo} posted. Print the return slip for the driver.`); afterChange(ok); } else return false;
  }, 'Post shipment', true);
}

/* the credit memo after a shipment: value only, clearing the expected cost */
const _postPRET_rs = POSTERS.PRET;
POSTERS.PRET = function (d) {
  const L = rsInvLines(d), shipped = L.filter(x => num(x.l.qtyShipped) > 0);
  if (!shipped.length) return _postPRET_rs(d);
  const short = L.filter(x => Math.abs(num(x.l.qtyShipped) - num(x.l.qty)) > 0.0001);
  if (short.length) fail(`Ship every item before posting the credit memo, or change the quantity to what was shipped: ${short.map(x => `${x.l.no} ${qtyf(num(x.l.qtyShipped))} of ${qtyf(x.l.qty)}`).join(', ')}.`);
  const queue = new Map(); for (const x of L) (queue.get(x.l.no) || queue.set(x.l.no, []).get(x.l.no)).push(x.l);
  const orig = postItem;
  postItem = function (doc, itemNo, location, qty, value, exp, entryType, bin) {
    if (doc !== d || entryType !== 'Purchase Return') return orig.apply(this, arguments);
    const l = (queue.get(itemNo) || []).shift(); if (!l) return orig.apply(this, arguments);
    const clear = r2(sum(l.shipCost || [], s => s.qty * s.unit));
    DB.itemLedger.push({ id: uid(), date: d.date, company: d.company, item: itemNo, location, bin: '', qty: 0, value: r2(value), exp: clear, entryType: 'Purchase Return (value)', docType: d.type, docNo: d.no });
  };
  try { return _postPRET_rs(d); } finally { postItem = orig; }
};
/* a shipped return cannot be reopened or deleted */
const _reopenDoc_rs = reopenDoc;
reopenDoc = async function () { if (ED && ED.type === 'PRET' && rsInvLines(ED).some(x => num(x.l.qtyShipped) > 0)) return toast('Goods were already shipped back on this return; it can no longer be reopened. Post the credit memo.', 'err'); return _reopenDoc_rs(); };

/* ---------- return slip ---------- */
function rsPrint(id) {
  const s = DB.docs.find(x => x.id === id); if (!s) return;
  const co = DB.companies.find(c => c.code === s.company) || {}, v = vendorOf(s.vendor, s.company) || { name: s.vendor }, w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'err');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Return slip ${esc(s.no)}</title><style>@page{size:A5 landscape;margin:10mm} body{font:11px Arial,sans-serif;color:#000}
    h1{font-size:15px;margin:0} .hd{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px} table{border-collapse:collapse;width:100%;margin:8px 0} th,td{border:1px solid #000;padding:3px 5px;text-align:left} th{background:#eee} .n{text-align:right}
    .kv{display:grid;grid-template-columns:1fr 1fr;gap:2px 20px} .sig{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin-top:34px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px}</style></head><body>
    <div class="hd"><div><b>${esc(co.legalName || co.name || s.company)}</b><br>${esc(co.address || '')}</div><div style="text-align:right"><h1>RETURN SLIP / GATE PASS</h1>No. <b>${esc(s.no)}</b><br>Date ${esc(s.date)}</div></div>
    <div class="kv"><div>Returned to: <b>${esc(v.name)}</b> (${esc(s.vendor)})</div><div>From location: <b>${esc(s.location || '')}</b></div><div>Return / credit memo: <b>${esc(s.pretNo)}</b></div><div>Vehicle / plate: <b>${esc(s.vehicle || '')}</b> · Driver: <b>${esc(s.driver || '')}</b></div></div>
    <table><thead><tr><th>Item No.</th><th>Description</th><th class="n">Quantity</th><th>UoM</th></tr></thead><tbody>${s.lines.map(l => `<tr><td>${esc(l.no)}</td><td>${esc(l.description || '')}</td><td class="n">${qtyf(l.qty)}</td><td>${esc(l.uom || '')}</td></tr>`).join('')}</tbody></table>
    ${s.remarks ? `<p>Reason / remarks: ${esc(s.remarks)}</p>` : ''}
    <div class="sig"><div>Released by (warehouse)</div><div>Checked by (guard)</div><div>Received by (supplier) / date</div></div>
    <script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* card hooks */
const _approvalPanel_rs = approvalPanel;
approvalPanel = function (o) { const base = _approvalPanel_rs(o); if (!o || !o.type) return base; if (o.type === 'PRET') return rsPanel(o) + base; if (o.type === 'RS' && o.id) return `<div class="card"><button class="btn sm primary" onclick="rsPrint('${o.id}')">🖨 Print return slip</button></div>` + base; return base; };
