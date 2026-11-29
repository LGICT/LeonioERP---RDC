'use strict';
/* ============ Item clean-up report and last purchase price (v0.28, item review 9 Nov 2026) ============
   Inventory → Item Clean-up: for the item list of the company's master data set, what Supply Chain should fix:
   duplicate descriptions, stock items that look like services or fees, stock items without a cost, and items whose
   purchase unit differs from the stock unit. Each list opens the item card and exports to Excel (all rows).
   Last purchase price: the latest posted purchase invoice line for the item (this company first, then the other
   companies of the same master data set), else the latest approved purchase order; used for the estimated cost in
   requisitions and the catalog when the item has no stock and no unit cost ("price not yet known" otherwise). */

let LPP = { n: -1, m: null };
function lastPurchasePrice(co, no) {
  if (LPP.n !== DB.docs.length) {
    const m = new Map();
    const docs = DB.docs.filter(d => (d.type === 'PI' && d.status === 'Posted') || (d.type === 'PO' && ['Approved', 'Partially Received', 'Received', 'Closed'].includes(d.status)))
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.type === 'PO' ? -1 : 1));
    for (const d of docs) { let R = 1; try { R = docRate(d); } catch (e) { }
      for (const l of d.lines || []) if (l.type === 'Item' && l.no && num(l.qty) > 0) { const unit = r4(lineCalc(d, { ...l, qty: 1 }).base * R); if (!unit) continue;
        const v = { unit, date: d.date, docType: d.type, docNo: d.no, vendor: d.vendor, company: d.company };
        for (const k of [`${d.company}|${l.no}`, `@${MDS(d.company)}|${l.no}`]) { const o = m.get(k); if (!o || d.type === 'PI' || o.docType === 'PO') m.set(k, v); } } }   // invoices win over orders; the latest of each wins
    LPP = { n: DB.docs.length, m };
  }
  return LPP.m.get(`${co}|${no}`) || LPP.m.get(`@${MDS(co)}|${no}`) || null;
}

const IC_SERVICE_RE = /\b(fees?|permits?|clearance|services?|labou?r|rentals?|repairs?|installation|freight|trucking|hauling|subscriptions?|licen[cs]es?|registration|certificat\w*|insurance|consult\w*|training|seminar|notari\w*|processing|professional|manpower|toll|parking|advertis\w*)\b/i;
const iclNorm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
function icData(co) {
  const items = M(co).items.filter(i => typeof STATUS_USABLE !== 'function' || STATUS_USABLE(i)), byDesc = new Map();
  for (const i of items) { const k = iclNorm(i.description); if (k) (byDesc.get(k) || byDesc.set(k, []).get(k)).push(i); }
  const dup = [...byDesc.values()].filter(g => g.length > 1).sort((a, b) => b.length - a.length || iclNorm(a[0].description).localeCompare(iclNorm(b[0].description)))
    .flatMap((g, gi) => g.map(i => ({ grp: gi + 1, n: g.length, no: i.no, desc: i.description, type: i.type, uom: i.uom, category: i.category || '', cost: num(i.unitCost) })));
  const svc = items.filter(i => i.type === 'Inventory' && IC_SERVICE_RE.test(i.description || '') && !/\b(parts?|spares?|kits?|materials?|tools?)\b/i.test(i.description || '')).map(i => ({ no: i.no, desc: i.description, type: i.type, uom: i.uom, category: i.category || '', word: (String(i.description).match(IC_SERVICE_RE) || [''])[0] }));
  const stock = new Set(DB.itemLedger.filter(e => MDS(e.company) === MDS(co)).map(e => e.item));
  const nocost = items.filter(i => i.type === 'Inventory' && !num(i.unitCost)).map(i => { const lp = lastPurchasePrice(co, i.no); return { no: i.no, desc: i.description, uom: i.uom, category: i.category || '', moved: stock.has(i.no) ? 'Yes' : '', last: lp ? lp.unit : 0, lastRef: lp ? `${lp.docNo} ${lp.date}` : '' }; })
    .sort((a, b) => (b.moved ? 1 : 0) - (a.moved ? 1 : 0) || a.no.localeCompare(b.no));
  const uom = items.filter(i => (i.purchUom && i.purchUom !== i.uom) || (i.salesUom && i.salesUom !== i.uom)).map(i => ({ no: i.no, desc: i.description, type: i.type, uom: i.uom, purchUom: i.purchUom || '', salesUom: i.salesUom || '' }));
  return { items: items.length, dup, svc, nocost, uom, dupGroups: new Set(dup.map(r => r.grp)).size };
}
const IC = { tab: 'dup', cache: null };
const IC_TABS = {
  dup: ['Duplicate descriptions', [{ l: 'Group', k: 'grp', num: 1 }, { l: 'Item No.', k: 'no' }, { l: 'Description', k: 'desc' }, { l: 'Type', k: 'type' }, { l: 'UoM', k: 'uom' }, { l: 'Category', k: 'category' }, { l: 'Unit cost', k: 'cost', f: 'money' }],
    'Items with the same description (ignoring case, spaces and punctuation). Keep one per group and block or rename the others, or make the descriptions distinct (Item Description Review).'],
  svc: ['Stock items that look like services or fees', [{ l: 'Item No.', k: 'no' }, { l: 'Description', k: 'desc' }, { l: 'Type', k: 'type' }, { l: 'UoM', k: 'uom' }, { l: 'Category', k: 'category' }, { l: 'Word found', k: 'word' }],
    'Type Inventory but the description reads like a service or a fee (permit, clearance, labor, rental, freight …). These should usually be Service or Non-Inventory, so they are not counted as stock.'],
  nocost: ['Stock items without a cost', [{ l: 'Item No.', k: 'no' }, { l: 'Description', k: 'desc' }, { l: 'UoM', k: 'uom' }, { l: 'Category', k: 'category' }, { l: 'Has stock movements', k: 'moved' }, { l: 'Last purchase price', k: 'last', f: 'money' }, { l: 'From', k: 'lastRef' }],
    'Unit cost 0 on the item card. Items with stock movements first. Where a last purchase price exists the catalog already uses it; Accounting loads the costs from Business Central for the rest.'],
  uom: ['Purchase or sales unit differs from the stock unit', [{ l: 'Item No.', k: 'no' }, { l: 'Description', k: 'desc' }, { l: 'Type', k: 'type' }, { l: 'Stock UoM', k: 'uom' }, { l: 'Purchase UoM', k: 'purchUom' }, { l: 'Sales UoM', k: 'salesUom' }],
    'Different units are fine when the conversion (for example 1 BOX = 12 PCS) is set up; otherwise quantities on purchase orders and in stock do not match. Check each one.']
};
route('itemclean', () => {
  const co = S.company, key = `${MDS(co)}|${DB.docs.length}|${DB.itemLedger.length}`;
  if (!IC.cache || IC.cache.key !== key) IC.cache = { key, d: icData(co) };
  const D = IC.cache.d, [title, cols, note] = IC_TABS[IC.tab], rows = D[IC.tab], CAP = 2000;
  const cnt = { dup: `${D.dupGroups} groups, ${D.dup.length} items`, svc: D.svc.length, nocost: D.nocost.length, uom: D.uom.length };
  return pageHead('Item Clean-up', `${D.items.toLocaleString('en-PH')} usable items in the ${esc(MDS(co))} item list (shared by ${esc(DB.companies.filter(c => MDS(c.code) === MDS(co)).map(c => c.code).join(', '))}). What Supply Chain should fix, list by list.`) +
    `<div class="tiles">${Object.entries(IC_TABS).map(([k, [l]]) => `<a class="tile" href="#/itemclean" onclick="IC.tab='${k}';render();return false" style="${IC.tab === k ? 'outline:2px solid var(--primary)' : ''}"><span>${esc(l)}</span><b>${cnt[k]}</b></a>`).join('')}</div>
    <div class="card"><div class="lines-head"><h3 style="margin:0">${esc(title)}</h3><button class="btn sm" onclick="icExport()">⬇ Excel (all ${rows.length.toLocaleString('en-PH')})</button></div><p class="small muted" style="margin:4px 0 8px">${esc(note)}${rows.length > CAP ? ` Showing the first ${CAP.toLocaleString('en-PH')}; the Excel file has all.` : ''}</p>
    ${dataTable('ic-' + IC.tab, cols, rows.slice(0, CAP), { title, link: r => `#/card/items/${encodeURIComponent(r.no)}` })}</div>`;
});
function icExport() {
  const D = IC.cache && IC.cache.d; if (!D) return;
  const [title, cols] = IC_TABS[IC.tab], rows = D[IC.tab];
  downloadBlob(xlsxBlob(title.slice(0, 30), [[`${title} – ${MDS(S.company)} item list`], [], cols.map(c => c.l), ...rows.map(r => cols.map(c => r[c.k] ?? ''))], cols.map(c => /desc/i.test(c.k) ? 50 : 16)), fileSafe(`Item_cleanup_${IC.tab}_${MDS(S.company)}.xlsx`));
  toast(`${rows.length} row(s) exported.`);
}
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.itemclean = 'items';
(() => { const inv = NAV.find(x => x[0] === 'Inventory'); if (inv && !inv[1].some(l => l[0] === '#/itemclean')) { const j = inv[1].findIndex(l => l[0] === '#/itemdesc'); inv[1].splice(j < 0 ? inv[1].length : j + 1, 0, ['#/itemclean', 'Item Clean-up']); } })();
