'use strict';
/* ============ Reorder level per location and low-stock alert (v0.27, decision 15) ============
   Inventory → Stock Levels: per company, item and location the minimum stock, a reorder quantity and the preferred
   supplier (for example the fuel tank at 80,000 L). Inventory Status compares the stock at that location with it
   (items without a level keep using the Reorder Point on the item card, against the total of all locations) and
   suggests what to order. The alert: a red count next to Inventory Status in the menu and a Role Center tile with
   the number of items below minimum, shown to everyone who may see items (Supply Chain, warehouse). */

MASTERS.stockLevels = { title: 'Stock Levels (minimum per location)', single: 'Stock Level', key: 'id', group: 'Inventory', companyScoped: true,
  desc: 'Minimum stock per item and location, with the reorder quantity and the preferred supplier. Inventory Status and the low-stock alert use it; without a level here the Reorder Point on the item card applies to the total of all locations.',
  cols: [{ l: 'Item No.', k: 'item' }, { l: 'Description', v: r => (itemOf(r.item, r.company) || {}).description || '' }, { l: 'Location', k: 'location' }, { l: 'Minimum', k: 'min', f: 'qty' }, { l: 'Reorder qty', k: 'reorderQty', f: 'qty' },
    { l: 'Preferred vendor', v: r => r.vendor ? `${r.vendor} ${(vendorOf(r.vendor, r.company) || {}).name || ''}` : '' }, { l: 'On hand', v: r => onHand(r.company, r.item, r.location), f: 'qty' },
    { l: 'Status', v: r => onHand(r.company, r.item, r.location) < num(r.min) ? 'Below minimum' : 'OK', html: r => badge(onHand(r.company, r.item, r.location) < num(r.min) ? 'Below minimum' : 'OK') }],
  fields: [R('company', 'Company', 'companies', { req: 1 }), R('item', 'Item No.', 'invItems', { req: 1, w: 'w2' }), R('location', 'Location', 'locations', { req: 1 }), T('min', 'Minimum stock', { t: 'number', req: 1 }), T('reorderQty', 'Reorder quantity (blank = up to the minimum)', { t: 'number' }),
    R('vendor', 'Preferred vendor', 'vendors', { w: 'w2' }), T('notes', 'Notes', { w: 'w3' })] };
if (typeof MASTER_AREA === 'object') MASTER_AREA.stockLevels = 'items';
const _permMigrate_sl = permMigrate;
permMigrate = function () { let ch = _permMigrate_sl(); if (!DB.stockLevels) { DB.stockLevels = []; ch = true; } return ch; };

function stockLevelsFor(co) { const m = new Map(); for (const s of (DB.stockLevels || []).filter(x => x.company === co)) m.set(s.item + '|' + s.location, s); return m; }
/** items below minimum in a company (per location where a level exists, else the item's reorder point on the total) */
function lowStockCount(co) {
  try { return new Set(invStatusRows(co).filter(r => r.st === 'Below minimum').map(r => r.item + '|' + (r.scope === 'location' ? r.loc : ''))).size; } catch (e) { return 0; }
}

/* one level per item and location; minimum not negative */
const _saveMaster_sl = saveMaster;
saveMaster = async function (coll, key) {
  if (coll === 'stockLevels') {
    const v = k => (($(`#m_${k}`) || {}).value || '').trim(), co = v('company') || S.company, item = v('item'), loc = v('location'), min = num(v('min'));
    if (min < 0 || num(v('reorderQty')) < 0) return toast('Minimum and reorder quantity cannot be negative.', 'err');
    if (item && !itemOf(item, co)) return toast(`Item ${item} does not exist.`, 'err');
    const dup = (DB.stockLevels || []).find(s => s.company === co && s.item === item && s.location === loc && s.id !== key);
    if (dup) return toast(`There is already a stock level for ${item} at ${loc}. Open that one instead.`, 'err');
  }
  return _saveMaster_sl(coll, key);
};

/* menu link with the alert count, and a Role Center tile */
(() => {
  const inv = NAV.find(x => x[0] === 'Inventory'); if (!inv) return;
  const st = inv[1].find(l => l[0] === '#/report/invstatus'); if (st && !st[2]) st[2] = 'lowstk';
  const j = inv[1].findIndex(l => l[0] === '#/report/invstatus');
  if (!inv[1].some(l => l[0] === '#/list/stockLevels')) inv[1].splice(j < 0 ? inv[1].length : j + 1, 0, ['#/list/stockLevels', 'Stock Levels (minimum per location)']);
})();
const _renderTopbar_sl = renderTopbar;
renderTopbar = function () {
  _renderTopbar_sl();
  const b = $('#nb-lowstk'); if (!b) return;
  const n = can('items', 'view') ? lowStockCount(S.company) : 0; b.textContent = n || ''; b.style.display = n ? '' : 'none'; b.title = n ? `${n} item(s) below minimum stock` : '';
};
const _home_sl = ROUTES.home;
ROUTES.home = function () {
  const html = _home_sl.apply(this, arguments); if (typeof html !== 'string' || !can('items', 'view')) return html;
  const n = lowStockCount(S.company);
  const tile = `<a class="tile" href="#/report/invstatus" onclick="INVS.st='Below minimum'"><span>Items below minimum stock</span><b class="${n ? 'bad' : ''}">${n}</b><small>${n ? 'reorder: open Inventory Status' : 'none'}</small></a>`;
  return html.replace('<div class="tiles">', '<div class="tiles">' + tile);
};
