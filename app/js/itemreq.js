'use strict';
/* ============ Request a new item; confirmation before submitting (v0.42, ERS review / item review) ============
   New Request: "Can't find it? Request a new item" sends Supply Chain what is needed (description, unit, category,
   specifications, preferred brand, estimated price, quantity, why). Requisitions → New Item Requests (Supply Chain):
   create the item from the request (No. suggested from the category, posting groups taken from similar items), which
   then goes through the existing item approval (the master data approval chain), or reject it with a reason. The
   requester sees the outcome in the notifications and can then add the item to a request.
   Submitting a request now asks for confirmation, with the number of items, the estimated total and the first
   approver. Brand and specifications per request line are kept on the Material Request / PR and printed. */

const _permMigrate_nir = permMigrate;
permMigrate = function () { let ch = _permMigrate_nir(); if (!DB.itemRequests) { DB.itemRequests = []; ch = true; } return ch; };
const nirCanAct = () => isAdmin() || (typeof ersIsSC === 'function' && ersIsSC()) || can('items', 'create');

function nirNew() {
  const co = S.company, cats = M(co).itemCategories || [];
  modal('Request a new item', `<p class="small">Supply Chain creates the item (it is then approved like every new item). You will see the result in your notifications.</p><div class="form-grid">
      <label class="fld w3"><span>What do you need? *</span><input id="ni_desc" maxlength="100" placeholder="e.g. Hydraulic hose 1/2 in. x 2 m, 2-wire"></label>
      <label class="fld"><span>Unit *</span><select id="ni_uom">${optionsHtml(refOptions('uom'), 'PC', false)}</select></label>
      <label class="fld w2"><span>Category</span><select id="ni_cat">${optionsHtml(cats.map(c => [c.code, `${c.code} – ${c.description || c.name || ''}`]), '', true)}</select></label>
      <label class="fld w3"><span>Specifications, part no., model</span><input id="ni_specs"></label>
      <label class="fld"><span>Preferred brand</span><input id="ni_brand"></label><label class="fld"><span>Estimated unit price (₱)</span><input type="number" step="any" id="ni_price"></label><label class="fld"><span>Quantity needed</span><input type="number" step="any" id="ni_qty" value="1"></label>
      <label class="fld w3"><span>Why is it needed? *</span><input id="ni_why" placeholder="e.g. replacement for the dozer D85 hydraulic line"></label></div>`, async () => {
    const v = { desc: $('#ni_desc').value.trim(), uom: $('#ni_uom').value, cat: $('#ni_cat').value, specs: $('#ni_specs').value.trim(), brand: $('#ni_brand').value.trim(), price: num($('#ni_price').value), qty: num($('#ni_qty').value), why: $('#ni_why').value.trim() };
    if (!v.desc || !v.why) { toast('Describe the item and why it is needed.', 'err'); return false; }
    const dupe = M(co).items.find(i => String(i.description || '').toUpperCase().replace(/\W+/g, ' ').trim() === v.desc.toUpperCase().replace(/\W+/g, ' ').trim());
    if (dupe) { toast(`${dupe.no} "${dupe.description}" already exists: search for it in the catalog.`, 'err'); return false; }
    let no = '';
    const ok = await commit(() => { DB.meta.seq.NIR = (DB.meta.seq.NIR || 0) + 1; no = `NIR-${pad(DB.meta.seq.NIR, 5)}`;
      DB.itemRequests.push({ id: uid(), no, company: co, date: today(), by: curUser().name, byId: curUser().id, dept: (typeof ERQ !== 'undefined' && ERQ && ERQ.dept) || curUser().department || '', ...v, status: 'New', history: [{ at: new Date().toISOString(), by: curUser().name, action: 'Requested' }] }); },
      `New item requested: ${v.desc}`, no);
    if (ok !== false) toast(`Sent to Supply Chain as ${no}.`); else return false;
  }, 'Send to Supply Chain', true);
}
/* the item's number: next in the series of the category's items */
function nirSuggestNo(co, cat) {
  const its = M(co).items.filter(i => !cat || i.category === cat), by = new Map();
  for (const i of its) { const m = String(i.no).match(/^([A-Z]+)(\d+)$/i); if (!m) continue; const k = m[1].toUpperCase() + '|' + m[2].length; const r = by.get(k) || { p: m[1].toUpperCase(), w: m[2].length, max: 0, n: 0 }; r.max = Math.max(r.max, +m[2]); r.n++; by.set(k, r); }
  const best = [...by.values()].sort((a, b) => b.n - a.n)[0]; if (!best) return '';
  let n = best.max + 1, no; do { no = best.p + String(n).padStart(best.w, '0'); n++; } while (M(co).items.some(i => i.no === no));
  return no;
}
function nirCreate(id) {
  const r = DB.itemRequests.find(x => x.id === id); if (!r) return;
  const co = r.company, like = M(co).items.filter(i => r.cat && i.category === r.cat), mode = k => { const c = {}; for (const i of like) if (i[k]) c[i[k]] = (c[i[k]] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
  const F = MASTERS.items.fields, pre = { no: nirSuggestNo(co, r.cat), description: r.desc.slice(0, 100), type: 'Inventory', uom: r.uom, category: r.cat, genProd: mode('genProd'), invPostGroup: mode('invPostGroup'), vatProd: mode('vatProd'), whtProd: mode('whtProd'), costingMethod: 'Average', unitCost: r.price || 0 };
  modal(`Create item from ${r.no}`, `<p class="small">From ${esc(r.by)}: ${esc(r.specs || '')}${r.brand ? ' · brand ' + esc(r.brand) : ''}${r.why ? ' · ' + esc(r.why) : ''}. Posting groups are taken from items in the same category; check them. The item then goes for approval like every new item.</p>
    <div class="form-grid">${F.map(f => fieldHtml(f, pre[f.k], 'ni')).join('')}</div>`, async () => {
    const data = readForm(F, 'ni');
    const ok = await commit(() => {
      if (!nirCanAct()) fail('Only Supply Chain can create items from requests.');
      requireFields(F, data); const list = M(co).items; if (list.some(i => i.no === data.no)) fail(`Item ${data.no} already exists.`);
      if (MASTERS.items.approval) { data.createdBy = curUser().id; data._isMaster = true; submitForApproval(data, 'MASTER'); delete data._isMaster; }
      list.push(data); const x = DB.itemRequests.find(y => y.id === id); x.status = 'Item created'; x.itemNo = data.no; x.history.push({ at: new Date().toISOString(), by: curUser().name, action: `Item ${data.no} created${data.status === 'Pending Approval' ? ' (pending approval)' : ''}` });
    }, `Item ${data.no} created from new item request ${r.no}`, data.no, { md: true });
    if (ok !== false) { toast(`Item ${data.no} created${MASTERS.items.approval ? ' and sent for approval' : ''}.`); render(); } else return false;
  }, 'Create item', true);
}
function nirReject(id) {
  const r = DB.itemRequests.find(x => x.id === id); if (!r) return;
  modal(`Reject ${r.no}`, `<label class="fld w3"><span>Reason (the requester sees it) *</span><input id="nr_r" placeholder="e.g. use ADM0000123 instead"></label>`, async () => {
    const t = $('#nr_r').value.trim(); if (!t) { toast('Enter the reason.', 'err'); return false; }
    const ok = await commit(() => { if (!nirCanAct()) fail('Only Supply Chain can reject it.'); const x = DB.itemRequests.find(y => y.id === id); x.status = 'Rejected'; x.reason = t; x.history.push({ at: new Date().toISOString(), by: curUser().name, action: `Rejected: ${t}` }); }, `New item request ${r.no} rejected: ${t}`, r.no);
    if (ok !== false) render(); else return false;
  }, 'Reject');
}
const nirItemState = r => { if (!r.itemNo) return ''; const it = itemOf(r.itemNo, r.company); return it ? (it.status || 'Active') : 'not found'; };
route('itemreq', () => {
  const co = S.company, mine = !nirCanAct(), L = DB.itemRequests.filter(r => r.company === co && (!mine || r.byId === curUser().id)).slice().reverse();
  return pageHead('New Item Requests', mine ? 'Items you asked Supply Chain to add to the item list.' : 'Items employees asked for that are not in the item list. Create the item (it then goes for approval like every new item) or reject the request with a reason.', '<button class="btn" onclick="nirNew()">+ Request a new item</button>') +
    `<div class="card">${dataTable('itemreq', [{ l: 'No.', k: 'no' }, { l: 'Date', k: 'date' }, { l: 'Requested by', k: 'by' }, { l: 'Department', k: 'dept' }, { l: 'Item needed', k: 'desc' }, { l: 'Unit', k: 'uom' }, { l: 'Specifications / brand', v: r => [r.specs, r.brand && 'Brand: ' + r.brand].filter(Boolean).join(' · ') }, { l: 'Qty', k: 'qty', num: 1 }, { l: 'Est. price', k: 'price', f: 'money' }, { l: 'Why', k: 'why' },
      { l: 'Status', v: r => r.status, html: r => `${badge(r.status)}${r.itemNo ? ` <a href="#/card/items/${encodeURIComponent(r.itemNo)}">${esc(r.itemNo)}</a> <span class="small muted">${esc(nirItemState(r))}</span>` : ''}${r.reason ? `<div class="small muted">${esc(r.reason)}</div>` : ''}` },
      { l: '', html: r => !mine && r.status === 'New' ? `<button class="btn sm primary" onclick="event.stopPropagation();nirCreate('${r.id}')">Create item…</button> <button class="btn sm ghost" onclick="event.stopPropagation();nirReject('${r.id}')">Reject…</button>` : '' }], L, { title: 'New item requests' })}</div>`;
});
const nirBadge = () => nirCanAct() ? (DB.itemRequests || []).filter(r => r.company === S.company && r.status === 'New').length : 0;
(() => { const g = NAV.find(x => x[0] === 'Requisitions'); if (g && !g[1].some(l => l[0] === '#/itemreq')) { const i = g[1].findIndex(l => l[0] === '#/erscat'); g[1].splice(i + 1, 0, ['#/itemreq', 'New Item Requests', 'nir']); } })();
const _renderTopbar_nir = renderTopbar;
renderTopbar = function () { _renderTopbar_nir(); const b = $('#nb-nir'); if (b) { const n = nirBadge(); b.textContent = n || ''; b.style.display = n ? '' : 'none'; } };
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.itemreq = 'req';

/* the button on New Request */
const _ersnew_nir = ROUTES.ersnew;
ROUTES.ersnew = function () {
  const html = _ersnew_nir.apply(this, arguments); if (typeof html !== 'string') return html;
  return html.replace('<a class="btn outline" href="#/erscat">Browse catalog</a></div>', '<a class="btn outline" href="#/erscat">Browse catalog</a><button type="button" class="btn ghost" onclick="nirNew()">Can\'t find it? Request a new item</button></div>');
};
/* confirmation before submitting */
const _ersSave_nir = ersSave;
ersSave = async function (submit) {
  if (submit && typeof ERQ !== 'undefined' && ERQ) {
    const n = (ERQ.lines || []).length; let first = '';
    try { const ch = buildChain(ERQ.kind === 'purchase' ? 'PR' : 'MR', { ...ERQ, createdBy: ERQ.createdBy || curUser().id, requestedBy: ERQ.requestedBy || curUser().id }); first = (ch.find(s => s.status === 'Pending') || {}).role || ''; } catch (e) { }
    if (n && !confirm(`Submit ${ERQ.kind === 'purchase' ? 'Purchase Requisition' : 'Material Request'} with ${n} item(s), estimated ₱${money(ersTotal(ERQ))}${first ? `, for approval by ${first}` : ''}?`)) return;
  }
  return _ersSave_nir(submit);
};
/* outcome in the requester's notifications */
if (typeof ntList === 'function') {
  const _ntList_nir = ntList;
  ntList = function () {
    const L = _ntList_nir(), me = curUser(), R = ntRead(me.id), P = ntPrefs(me.id), since = addDays(today(), -30);
    if (!P.decisions) return L;
    const add = (DB.itemRequests || []).filter(r => r.byId === me.id && r.status !== 'New' && (r.history || []).slice(-1)[0].at.slice(0, 10) >= since).map(r => { const h = r.history.slice(-1)[0];
      return { key: `nir:${r.id}:${h.at}`, cat: 'decisions', at: h.at, text: r.status === 'Rejected' ? `New item request ${r.no} (${r.desc}) rejected by ${h.by}: ${r.reason}` : `New item request ${r.no}: item ${r.itemNo} created by ${h.by}${nirItemState(r) === 'Pending Approval' ? ', waiting for approval' : ' – you can now request it'}`, link: '#/itemreq', read: !!R[`nir:${r.id}:${h.at}`] }; });
    return L.concat(add).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  };
}
