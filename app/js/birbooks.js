'use strict';
/* ============ BIR books of accounts (CAS, Part III of the ACCN) ============
   Reports → Books of Accounts. Seven books from what is already posted, for a company and a date range:
   Sales Journal (posted sales invoices and credit memos), Purchase Journal (posted purchase invoices and credit memos),
   Cash Receipt Book and Cash Disbursement Book (every posting that moved money into or out of a bank account, with its
   G/L lines), General Journal (all other postings, per document), General Ledger in book format (per account: beginning
   balance, entries with running balance, subtotal; accounts with only a balance included) and the Inventory Book
   (item ledger per posting). Each prints with the BIR header (registered name, address, VAT Reg. TIN) and footer
   (printed date and time, user, page, ACCN, date issued, software name and version) and exports to Excel.
   The header and footer details are kept per company (Book settings). */

const BK = { co: '', from: '', to: '', tab: 'sj', acc: '' };
const BK_TABS = [['sj', 'Sales Journal'], ['pj', 'Purchase Journal'], ['crb', 'Cash Receipt Book'], ['cdb', 'Cash Disbursement Book'], ['gjb', 'General Journal'], ['glb', 'General Ledger'], ['inv', 'Inventory Book']];
const bbCfg = co => Object.assign({ accn: '', accnDate: '', software: 'Leonio ERP', version: (document.querySelector('.brand-text small') || { textContent: '' }).textContent.split('·')[0].trim(), contact: '' }, ((DB.settings.birBooks || {})[co]) || {});
const bkPosted = (co, types, from, to) => DB.docs.filter(d => d.company === co && types.includes(d.type) && d.status === 'Posted' && d.date >= from && d.date <= to).sort((a, b) => a.date.localeCompare(b.date) || String(a.no).localeCompare(String(b.no)));
const bkRate = d => { try { return docRate(d); } catch (e) { return 1; } };

/* ---------- sources ---------- */
function bkSales(co, from, to) {
  return bkPosted(co, ['SI', 'SCM'], from, to).map(d => {
    const c = customerOf(d.customer, co) || { name: d.customerName || d.customer }, sg = d.type === 'SCM' ? -1 : 1, R = bkRate(d);
    let vatable = 0, zero = 0, vat = 0; for (const l of d.lines || []) { const x = lineCalc(d, l); if (x.pct > 0) vatable += x.base; else zero += x.base; vat += x.vat; }
    const net = r2(vatable + zero), gross = r2(net + vat);
    return { date: d.date, type: d.type, id: d.id, no: d.birNo || d.no, party: c.name || d.customer, partyNo: d.customer, tin: c.tin || '', gross: sg * gross, disc: 0, vat: sg * r2(vat), vatable: sg * r2(vatable), zero: sg * r2(zero), net: sg * net, cur: d.currency || 'PHP', php: r2(sg * gross * R) };
  });
}
function bkPurch(co, from, to) {
  return bkPosted(co, ['PI', 'PRET'], from, to).map(d => {
    const v = vendorOf(d.vendor, co) || { name: d.vendorName || d.vendor }, sg = d.type === 'PRET' ? -1 : 1, R = bkRate(d);
    let base = 0, vat = 0, wht = 0; for (const l of d.lines || []) { const x = lineCalc(d, l); base += x.base; vat += x.vat; wht += x.wht; }
    const gross = r2(base + vat);
    return { date: d.date, type: d.type, id: d.id, no: d.no, ext: d.vendorInvoiceNo || '', party: v.name || d.vendor, partyNo: d.vendor, tin: v.tin || '', gross: sg * gross, disc: 0, vat: sg * r2(vat), net: sg * r2(base), wht: sg * r2(wht), cur: d.currency || 'PHP', php: r2(sg * gross * R) };
  });
}
/** postings that moved money: dir +1 = into a bank account (receipts), -1 = out of it (disbursements) */
function bkCash(co, from, to, dir) {
  const by = new Map();
  for (const e of DB.bankLedger.filter(x => x.company === co && x.date >= from && x.date <= to)) {
    const k = `${e.docType}|${e.docNo}`, g = by.get(k) || { date: e.date, docType: e.docType, docNo: e.docNo, amount: 0, checkNo: e.checkNo || '', banks: new Set(), desc: e.desc || '' };
    g.amount = r2(g.amount + num(e.amountLCY ?? e.amount)); g.banks.add(e.bank); if (e.checkNo) g.checkNo = e.checkNo; by.set(k, g);
  }
  return [...by.values()].filter(g => dir > 0 ? g.amount > 0.004 : g.amount < -0.004).sort((a, b) => a.date.localeCompare(b.date) || String(a.docNo).localeCompare(String(b.docNo))).map(g => {
    const d = DB.docs.find(x => x.company === co && x.type === g.docType && x.no === g.docNo) || {};
    const party = d.customer ? (customerOf(d.customer, co) || { name: d.customer }).name : d.vendor ? (vendorOf(d.vendor, co) || { name: d.vendor }).name : (d.payee || g.desc || '');
    const applied = (d.lines || []).map(l => l.docNo).filter(Boolean);
    return { ...g, id: d.id || '', ref: d.orNo || d.checkNo || g.checkNo || '', party, applied, gl: bkGL(co, g.docType, g.docNo) };
  });
}
const bkGL = (co, type, no) => DB.gl.filter(g => g.company === co && g.docNo === no && (!type || g.docType === type));
function bkGJ(co, from, to) {
  const cash = new Set(DB.bankLedger.filter(x => x.company === co && x.date >= from && x.date <= to).map(e => `${e.docType}|${e.docNo}`));
  const skip = new Set(['SI', 'SCM', 'PI', 'PRET']), by = new Map();
  for (const g of DB.gl.filter(x => x.company === co && x.date >= from && x.date <= to && !skip.has(x.docType) && !cash.has(`${x.docType}|${x.docNo}`))) {
    const k = `${g.docType}|${g.docNo}`, r = by.get(k) || { date: g.date, docType: g.docType, docNo: g.docNo, desc: g.desc, gl: [] }; r.gl.push(g); by.set(k, r);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date) || String(a.docNo).localeCompare(String(b.docNo)));
}
function bkLedger(co, from, to, acc) {
  const accs = M(co).accounts.filter(a => a.type === 'Posting' && (!acc || a.no === acc)), all = DB.gl.filter(g => g.company === co && g.date <= to);
  const out = [];
  for (const a of accs) {
    const es = all.filter(g => g.account === a.no); if (!es.length) continue;
    const beg = r2(sum(es.filter(g => g.date < from), g => num(g.debit) - num(g.credit)));
    const inr = es.filter(g => g.date >= from).sort((x, y) => x.date.localeCompare(y.date) || String(x.docNo).localeCompare(String(y.docNo)));
    let run = beg; const rows = inr.map(g => { run = r2(run + num(g.debit) - num(g.credit)); return { ...g, bal: run }; });
    if (!rows.length && Math.abs(beg) < 0.005) continue;
    out.push({ no: a.no, name: a.name, beg, rows, dr: r2(sum(inr, 'debit')), cr: r2(sum(inr, 'credit')), end: run });
  }
  return out;
}
function bkInventory(co, from, to) {
  return DB.itemLedger.filter(e => e.company === co && e.date >= from && e.date <= to).sort((a, b) => a.date.localeCompare(b.date) || String(a.docNo).localeCompare(String(b.docNo))).map(e => {
    const it = itemOf(e.item, co) || {}, d = DB.docs.find(x => x.company === co && x.type === e.docType && x.no === e.docNo);
    let sales = 0; if (d && ['SI', 'SCM'].includes(d.type)) { const R = bkRate(d); sales = r2(sum((d.lines || []).filter(l => l.no === e.item), l => lineCalc(d, l).base) * R * (d.type === 'SCM' ? -1 : 1)); }
    const cost = r2(num(e.value) + num(e.exp));
    return { ...e, desc: it.description || '', uom: it.uom || '', cost, unit: Math.abs(num(e.qty)) > 0.0001 ? r4(cost / num(e.qty)) : 0, sales };
  });
}

/* ---------- page ---------- */
route('books', () => {
  if (!BK.co || !DB.companies.some(c => c.code === BK.co)) BK.co = S.company;
  if (!BK.from) { const t = today(); BK.from = t.slice(0, 8) + '01'; BK.to = t; }
  const co = BK.co, cfg = birCfg(co), bc = bbCfg(co), body = bkBody(co);
  const warn = [];
  if (birTin(cfg.tin).tin.length < 9) warn.push('The company TIN is not set (BIR settings on the Withholding Tax page).');
  if (!cfg.address) warn.push('The registered address is not set (BIR settings).');
  if (!bc.accn) warn.push('The ACCN for the footer is not set (Book settings).');
  return pageHead('Books of Accounts', `The BIR books of <b>${esc(cfg.name)}</b> from what is posted: the same figures as the G/L, in book format. Print them or export to Excel.`,
    `${can('setup', 'create') ? '<button class="btn" onclick="bbSettings()">Book settings</button>' : ''}`) +
  `<div class="card filters"><div class="form-grid">
    <label class="fld"><span>Company</span><select id="bk_co">${optionsHtml(DB.companies.filter(c => typeof userCompanies !== 'function' || userCompanies().includes(c.code)).map(c => [c.code, `${c.code} – ${c.name}`]), co, false)}</select></label>
    <label class="fld"><span>From</span><input type="date" id="bk_from" value="${esc(BK.from)}"></label><label class="fld"><span>To</span><input type="date" id="bk_to" value="${esc(BK.to)}"></label>
    ${BK.tab === 'glb' ? `<label class="fld w2"><span>Account (blank = all)</span><select id="bk_acc">${optionsHtml(M(co).accounts.filter(a => a.type === 'Posting').map(a => [a.no, `${a.no} ${a.name}`]), BK.acc, true)}</select></label>` : ''}
    <button class="btn primary" onclick="bkShow()">Show</button></div></div>
  ${warn.length ? `<div class="alertbox warn"><span>⚠</span><div><b>Before printing for the BIR</b>${warn.join('<br>')}</div></div>` : ''}
  <div class="card"><div class="lines-head"><div class="segs">${BK_TABS.map(([k, l]) => `<button class="${BK.tab === k ? 'on' : ''}" onclick="bkTab('${k}')">${l}</button>`).join('')}</div>
    <span style="display:flex;gap:8px"><button class="btn sm" onclick="bkExport()">⬇ Excel</button><button class="btn sm primary" onclick="bkPrint()">🖨 Print</button></span></div>${body.html}</div>
  <p class="small muted">${esc(body.note)}</p>`;
});
function bkShow() { BK.co = $('#bk_co').value; BK.from = $('#bk_from').value; BK.to = $('#bk_to').value; if ($('#bk_acc')) BK.acc = $('#bk_acc').value; if (BK.from > BK.to) return toast('"From" is after "To".', 'err'); render(); }
function bkTab(k) { if ($('#bk_from')) { BK.from = $('#bk_from').value; BK.to = $('#bk_to').value; } BK.tab = k; render(); }

const bkM = v => Math.abs(num(v)) < 0.005 ? '' : money(v);
const bkT = (head, rows, foot, cls = '') => `<div class="tbl-wrap"><table class="grid compact ${cls}"><thead><tr>${head.map(h => `<th${/^[#₱]|Amount|VAT|Net|Gross|Debit|Credit|Balance|Discount|Qty|Cost|Sales|Withheld|Zero|Pesos/.test(h) ? ' class="num"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${head.length}" class="muted">Nothing posted in this period.</td></tr>`}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`;
const bkLink = (type, id, no) => id ? `<a href="#/doc/${type}/${id}">${esc(no)}</a>` : esc(no);

/** one structure for screen, print and Excel */
function bkData(co) {
  const f = BK.from, t = BK.to;
  if (BK.tab === 'sj') { const R = bkSales(co, f, t); return { title: 'Sales Journal', R, cols: ['Date', 'Invoice No.', 'Customer', 'TIN', 'Gross Amount', 'Discount', 'VAT', 'VATable Sales', 'Zero-rated / Exempt', 'Net Sales', 'Currency', 'Amount in Pesos'],
    row: r => [r.date, r.no, r.party, birTin(r.tin).fmt, r.gross, r.disc, r.vat, r.vatable, r.zero, r.net, r.cur, r.php], tot: ['gross', 'disc', 'vat', 'vatable', 'zero', 'net', null, 'php'], link: r => bkLink(r.type, r.id, r.no), note: 'Posted sales invoices and sales credit memos (credit memos negative). Amounts in the invoice currency; the last column in pesos at the invoice rate. Discounts are not used on ERP invoices yet.' }; }
  if (BK.tab === 'pj') { const R = bkPurch(co, f, t); return { title: 'Purchase Journal', R, cols: ['Date', 'Document No.', 'Supplier Invoice No.', 'Supplier', 'TIN', 'Gross Amount', 'Discount', 'VAT', 'Net Purchases', 'Tax Withheld', 'Currency', 'Amount in Pesos'],
    row: r => [r.date, r.no, r.ext, r.party, birTin(r.tin).fmt, r.gross, r.disc, r.vat, r.net, r.wht, r.cur, r.php], tot: ['gross', 'disc', 'vat', 'net', 'wht', null, 'php'], link: r => bkLink(r.type, r.id, r.no), note: 'Posted purchase invoices and purchase credit memos / returns (negative). Gross = net purchases + input VAT, before withholding tax.' }; }
  if (BK.tab === 'crb' || BK.tab === 'cdb') { const dir = BK.tab === 'crb' ? 1 : -1, R = bkCash(co, f, t, dir);
    return { title: dir > 0 ? 'Cash Receipt Book' : 'Cash Disbursement Book', R, je: true, cols: ['Date', 'Document No.', dir > 0 ? 'O.R. No.' : 'Check No.', dir > 0 ? 'Received from' : 'Payee', dir > 0 ? 'Invoices paid' : 'Applied to', 'Amount'],
      row: r => [r.date, r.docNo, r.ref, r.party, r.applied.join(', '), Math.abs(r.amount)], tot: [null, 'amount'], link: r => bkLink(r.docType, r.id, r.docNo),
      note: `Every posting that moved money ${dir > 0 ? 'into' : 'out of'} a bank account in pesos, with its G/L lines (account, debit, credit). Transfers between your own bank accounts show in both books.` }; }
  if (BK.tab === 'gjb') { const R = bkGJ(co, f, t); return { title: 'General Journal', R, je: true, cols: ['Date', 'Document No.', 'Type', 'Description'], row: r => [r.date, r.docNo, (DOCS[r.docType] || { name: r.docType }).name, r.desc], link: r => esc(r.docNo),
    note: 'All postings that are not in the Sales or Purchase Journal or the cash books: general journals, depreciation, inventory adjustments, receipts not yet invoiced and the like, each with its G/L lines.' }; }
  if (BK.tab === 'glb') { const R = bkLedger(co, f, t, BK.acc); return { title: 'General Ledger', R, gl: true, note: 'Per account: balance before the period, each entry with the running balance, totals for the period and the ending balance. Accounts with a balance but no entries in the period are listed with their balance.' }; }
  const R = bkInventory(co, f, t); return { title: 'Inventory Book', R, cols: ['Date', 'Document No.', 'Entry Type', 'Item No.', 'Description', 'Location', 'Qty', 'UoM', 'Cost per Unit', 'Cost Amount', 'Sales Amount'],
    row: r => [r.date, r.docNo, r.entryType, r.item, r.desc, r.location, r.qty, r.uom, r.unit, r.cost, r.sales], tot: [null, 'cost', 'sales'], link: r => esc(r.docNo), note: 'Item ledger entries per posting (purchases, sales, adjustments, transfers, value corrections). Cost includes the expected cost of items received but not yet invoiced. Sales amount in pesos, before VAT.' };
}
function bkBody(co) {
  const D = bkData(co);
  if (D.gl) {
    const rows = D.R.map(a => `<tr class="grp"><td colspan="7"><b>${esc(a.no)} ${esc(a.name)}</b></td></tr><tr><td>${esc(BK.from)}</td><td colspan="4" class="muted">Beginning balance</td><td></td><td class="num">${money(a.beg)}</td></tr>`
      + a.rows.map(g => `<tr><td>${esc(g.date)}</td><td>${esc(g.docNo)}</td><td class="small">${esc((DOCS[g.docType] || { name: g.docType }).name)}</td><td class="small">${esc(g.desc || '')}</td><td class="num">${bkM(g.debit)}</td><td class="num">${bkM(g.credit)}</td><td class="num">${money(g.bal)}</td></tr>`).join('')
      + `<tr class="tot"><td colspan="4"><b>Total ${esc(a.no)}</b></td><td class="num"><b>${money(a.dr)}</b></td><td class="num"><b>${money(a.cr)}</b></td><td class="num"><b>${money(a.end)}</b></td></tr>`).join('');
    return { html: bkT(['Date', 'Document No.', 'Type', 'Description', 'Debit', 'Credit', 'Balance'], rows) + `<p class="small muted" style="margin:6px 0 0">${D.R.length} account(s).</p>`, note: D.note };
  }
  const nc = D.cols.length, isNum = v => typeof v === 'number';
  const rows = D.R.map(r => { const v = D.row(r); return `<tr>${v.map((x, i) => `<td${isNum(x) ? ' class="num"' : ''}>${i === 1 ? D.link(r) : isNum(x) ? (D.title === 'Inventory Book' && D.cols[i] === 'Qty' ? qtyf(x) : bkM(x)) : esc(x)}</td>`).join('')}</tr>`
    + (D.je ? `<tr class="je"><td colspan="${nc}"><table class="grid compact" style="margin:0 0 4px 24px;width:calc(100% - 24px)"><tbody>${r.gl.map(g => `<tr><td style="width:110px">${esc(g.account)}</td><td>${esc(accName(g.account, co))}</td><td class="num" style="width:130px">${bkM(g.debit)}</td><td class="num" style="width:130px">${bkM(g.credit)}</td></tr>`).join('')}</tbody></table></td></tr>` : ''); }).join('');
  let foot = '';
  if (D.tot && D.R.length) { const first = D.cols.findIndex((c, i) => isNum(D.row(D.R[0])[i])), mixed = new Set(D.R.map(r => r.cur || 'PHP')).size > 1;
    const sums = D.cols.map((c, i) => { if (i < first) return ''; const vals = D.R.map(r => D.row(r)[i]); if (mixed && c !== 'Amount in Pesos') return ''; return vals.every(isNum) && c !== 'Qty' && c !== 'Cost per Unit' ? money(r2(sum(vals, x => x))) : ''; });
    foot = `<tr><td colspan="${first}"><b>Total (${D.R.length})</b>${mixed ? ' <span class="small muted">several currencies: total in pesos only</span>' : ''}</td>${sums.slice(first).map(s => `<td class="num"><b>${s}</b></td>`).join('')}</tr>`; }
  if (D.je && D.R.length) { const all = D.R.flatMap(r => r.gl); foot += `<tr><td colspan="${nc}" class="small">G/L lines: debit ${money(r2(sum(all, 'debit')))} · credit ${money(r2(sum(all, 'credit')))}</td></tr>`; }
  return { html: bkT(D.cols, rows, foot), note: D.note };
}

/* ---------- print with the BIR header and footer ---------- */
function bkPrint() {
  const co = BK.co, cfg = birCfg(co), bc = bbCfg(co), D = bkData(co), body = bkBody(co).html.replace(/<a [^>]*>([^<]*)<\/a>/g, '$1');
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'err');
  const now = new Date(), stamp = `${now.toLocaleDateString('en-PH')} ${now.toLocaleTimeString('en-PH')}`;
  const foot = `Printed ${stamp} by ${curUser().name} · ACCN ${bc.accn || '__________'} · Date issued ${bc.accnDate || '__________'} · ${bc.software} ${bc.version}`;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(D.title)} ${esc(co)} ${esc(BK.from)} to ${esc(BK.to)}</title><style>
    @page{size:A4 landscape;margin:14mm 10mm 16mm;@bottom-left{content:"${foot.replace(/"/g, "'")}";font:8px Arial}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8px Arial}}
    body{font:9.5px Arial,sans-serif;color:#000;margin:0} .h{text-align:center;margin-bottom:8px} .h b{font-size:13px} .h div{font-size:10px}
    table{border-collapse:collapse;width:100%} th,td{border:1px solid #999;padding:2px 4px;text-align:left;vertical-align:top} th{background:#eee} .num{text-align:right;white-space:nowrap}
    thead{display:table-header-group} tr{page-break-inside:avoid} tr.grp td{background:#f3f3f3} .muted{color:#555} .small{font-size:8.5px} a{color:#000;text-decoration:none} .tbl-wrap{overflow:visible}
    .ft{display:none} @media screen{.ft{display:block;margin-top:10px;font-size:8px;color:#444}}</style></head><body>
    <div class="h"><b>${esc(cfg.name)}</b><div>${esc(cfg.address)}</div><div>VAT Reg. TIN ${esc(birTin(cfg.tin).fmt || '__________')}${bc.contact ? ' · ' + esc(bc.contact) : ''}</div>
    <div style="margin-top:6px;font-size:12px"><b>${esc(D.title.toUpperCase())}</b></div><div>For the period ${esc(ncLongDateSafe(BK.from))} to ${esc(ncLongDateSafe(BK.to))}${D.gl && BK.acc ? ' · Account ' + esc(BK.acc) : ''}</div></div>
    ${body}<div class="ft">${esc(foot)}</div><script>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}
const ncLongDateSafe = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' }) : '';

function bkExport() {
  const co = BK.co, cfg = birCfg(co), bc = bbCfg(co), D = bkData(co);
  const rows = [[cfg.name], [cfg.address], [`VAT Reg. TIN ${birTin(cfg.tin).fmt}`], [D.title.toUpperCase()], [`For the period ${BK.from} to ${BK.to}`], []];
  let widths;
  if (D.gl) {
    rows.push(['Account No.', 'Account Name', 'Date', 'Document No.', 'Type', 'Description', 'Debit', 'Credit', 'Balance']);
    for (const a of D.R) { rows.push([a.no, a.name, BK.from, '', '', 'Beginning balance', '', '', a.beg]); for (const g of a.rows) rows.push([a.no, a.name, g.date, g.docNo, g.docType, g.desc || '', num(g.debit), num(g.credit), g.bal]); rows.push([a.no, a.name, '', '', '', 'Total', a.dr, a.cr, a.end]); }
    widths = [12, 30, 11, 16, 8, 36, 14, 14, 14];
  } else {
    rows.push(D.je ? [...D.cols, 'Account', 'Account Name', 'Debit', 'Credit'] : D.cols);
    for (const r of D.R) { const v = D.row(r); if (!D.je) rows.push(v); else r.gl.forEach((g, i) => rows.push([...(i ? v.map(() => '') : v), g.account, accName(g.account, co), num(g.debit), num(g.credit)])); }
    widths = (D.je ? [...D.cols, 1, 1, 1, 1] : D.cols).map((c, i) => [11, 16, 16, 30][i] || 14);
  }
  rows.push([], [`Printed ${new Date().toLocaleString('en-PH')} by ${curUser().name} · ACCN ${bc.accn || ''} · Date issued ${bc.accnDate || ''} · ${bc.software} ${bc.version}`]);
  downloadBlob(xlsxBlob(D.title.slice(0, 30), rows, widths), fileSafe(`${D.title.replace(/\s+/g, '_')}_${co}_${BK.from}_${BK.to}.xlsx`));
  toast(`${D.title} exported to Excel.`);
}
function bbSettings() {
  const co = BK.co || S.company, c = bbCfg(co);
  const F = [{ k: 'accn', l: 'ACCN (Acknowledgement Certificate Control No.)', w: 'w2' }, { k: 'accnDate', l: 'Date issued', t: 'date' }, { k: 'software', l: 'Software name' }, { k: 'version', l: 'Version' }, { k: 'contact', l: 'Contact (phone / email) in the header', w: 'w2' }];
  modal(`Book settings – ${co}`, `<div class="form-grid">${F.map(f => fieldHtml(f, c[f.k], 'bks')).join('')}</div><p class="small muted">Printed in the footer of every book. The registered name, address and TIN come from the BIR settings on the Withholding Tax page. Until the ERP itself is registered with the BIR, the ACCN here is LAMI's Business Central ACCN only for reference.</p>`, async () => {
    const v = readForm(F, 'bks');
    const ok = await commit(() => { if (!can('setup', 'create')) fail(permMsg('setup', 'create')); DB.settings.birBooks = DB.settings.birBooks || {}; DB.settings.birBooks[co] = v; }, 'Changed book settings (BIR header / footer)', co);
    if (ok !== false) render(); else return false;
  }, 'Save', true);
}

/* menu and permission area */
(() => { const g = NAV.find(x => x[0] === 'Reports'); if (g) { const i = g[1].findIndex(l => l[0] === '#/bir'); if (i >= 0 && !g[1].some(l => l[0] === '#/books')) g[1].splice(i + 1, 0, ['#/books', 'Books of Accounts']); } })();
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.books = 'reports';
