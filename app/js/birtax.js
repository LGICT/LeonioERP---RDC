'use strict';
/* ============ BIR tax reports, part 2 (v0.23) ============
   Reports → BIR Tax Reports, for a company and a month, quarter or year:
   · Annual Alphalist of Payees (attachment to the 1604-E): the QAP for the whole year, per payee and ATC.
   · Summary List of Sales and of Purchases (SLSP): per customer / supplier TIN, exempt, zero-rated and taxable amounts
     and the output / input VAT, from posted invoices and credit memos. VAT class from the VAT Posting Setup: a line
     with VAT % > 0 is taxable; 0% for an EXEMPT / NONVAT business group is exempt, for a zero-rated (0VAT) business group zero-rated, otherwise
     exempt when the product group is EXEMPT / NONVAT; other 0% lines are
     zero-rated. Purchases are split into services (…S…VAT), capital goods (…CG…) and other goods by the VAT product group.
   · Tax withheld by customers (Monthly Alphalist of Creditable WHT / SAWT): from posted Cash Receipts with a CWT code,
     per customer (withholding agent), ATC and rate, the income payment (the invoice amount before VAT that was paid)
     and the tax; reconciled with the creditable WHT accounts in the G/L.
   · Final tax withheld and Form 2306: purchase invoice lines whose WHT Posting Setup has WHT Type FWT, per payee;
     prints Form 2306 per payee. The WHT Type (EWT / CWT / FWT) is kept on each WHT Posting Setup line.
   Excel export for every list. The BIR .dat files (Alphalist Data Entry, RELIEF) need a sample from your current system. */

const BT = { co: '', year: '', kind: 'Q', q: '', m: '', tab: 'aap' };
const BT_TABS = [['aap', 'Annual Alphalist of Payees'], ['sls', 'SLSP – Sales'], ['slp', 'SLSP – Purchases'], ['sawt', 'Tax withheld by customers (SAWT)'], ['fwt', 'Final tax and Form 2306']];
function btPeriod() {
  if (BT.tab === 'aap' || BT.kind === 'Y') return { from: `${BT.year}-01-01`, to: `${BT.year}-12-31`, months: [], label: `Year ${BT.year}` };
  const s = { year: BIR.year, kind: BIR.kind, q: BIR.q, m: BIR.m }; Object.assign(BIR, { year: BT.year, kind: BT.kind, q: BT.q, m: BT.m });
  try { return birPeriod(); } finally { Object.assign(BIR, s); }
}

/* ---------- VAT class of a line ---------- */
function btVatClass(d, l, x) {
  const prod = String(l.vatProd || ''), bus = String(d.vatBus || '');
  const kind = /CG/i.test(prod) ? 'capital' : /S(D)?VAT|EXEMPTS|NONVATS|0SVAT/i.test(prod) ? 'services' : 'goods';
  if (x.pct > 0) return { cls: 'taxable', kind };
  if (/EXEMPT|NONVAT/i.test(bus)) return { cls: 'exempt', kind };
  if (/(^|_)0VAT|ZERO/i.test(bus)) return { cls: 'zero', kind };   // zero-rated party (exports): its 0% lines are zero-rated
  if (/EXEMPT|NONVAT/i.test(prod)) return { cls: 'exempt', kind };
  return { cls: 'zero', kind };
}
function btSLSP(co, from, to, sales) {
  const by = new Map(), types = sales ? ['SI', 'SCM'] : ['PI', 'PRET'];
  for (const d of DB.docs.filter(x => x.company === co && types.includes(x.type) && x.status === 'Posted' && x.date >= from && x.date <= to)) {
    const p = sales ? (customerOf(d.customer, co) || { no: d.customer, name: d.customer }) : (vendorOf(d.vendor, co) || { no: d.vendor, name: d.vendor });
    const sg = ['SCM', 'PRET'].includes(d.type) ? -1 : 1, R = bkRate(d), k = p.no;
    const r = by.get(k) || { no: p.no, name: p.name || p.no, tin: p.tin || '', address: [p.address, p.address2, p.city].filter(Boolean).join(', '), exempt: 0, zero: 0, taxable: 0, services: 0, capital: 0, goods: 0, vat: 0, docs: 0 };
    for (const l of d.lines || []) {
      const x = lineCalc(d, l), c = btVatClass(d, l, x), base = r2(sg * x.base * R), vat = r2(sg * x.vat * R);
      r[c.cls] = r2(r[c.cls] + base); r.vat = r2(r.vat + vat);
      if (!sales && c.cls === 'taxable') r[c.kind] = r2(r[c.kind] + base);
    }
    r.docs++; by.set(k, r);
  }
  return [...by.values()].map(r => ({ ...r, gross: r2(r.taxable + r.vat) })).sort((a, b) => a.name.localeCompare(b.name));
}
/** VAT in the G/L for the same documents (control total) */
function btVatGL(co, from, to, sales) {
  const md = M(co), accs = new Set(md.vatSetup.map(v => sales ? v.salesAcc : v.purchAcc).filter(Boolean)), types = sales ? ['SI', 'SCM'] : ['PI', 'PRET'];
  const docs = new Set(DB.docs.filter(x => x.company === co && types.includes(x.type) && x.status === 'Posted' && x.date >= from && x.date <= to).map(x => x.no));
  return r2(sum(DB.gl.filter(g => g.company === co && docs.has(g.docNo) && types.includes(g.docType) && accs.has(g.account)), g => sales ? num(g.credit) - num(g.debit) : num(g.debit) - num(g.credit)));
}

/* ---------- tax withheld by customers (from posted Cash Receipts) ---------- */
function btCWT(co, from, to) {
  const out = [];
  for (const d of DB.docs.filter(x => x.company === co && x.type === 'CR' && x.status === 'Posted' && x.cwtProd && x.date >= from && x.date <= to)) {
    const cu = customerOf(d.customer, co) || { no: d.customer, name: d.customer }, ws = whtRow(co, cu.whtBus, d.cwtProd) || {}, R = bkRate(d);
    let base = 0; for (const a of d.lines || []) { const e = DB.arLedger.find(x => x.id === a.entryId); if (e && e.amount) base += num(e.base) * num(a.amount) / num(e.amount); }
    const prod = (M(co).whtProd.find(p => p.code === d.cwtProd) || {});
    out.push({ date: d.date, month: +d.date.slice(5, 7), no: d.no, id: d.id, orNo: d.orNo || '', cust: cu.no, name: cu.name || cu.no, tin: cu.tin || '', atc: d.cwtProd, nature: prod.description || d.cwtProd, rate: num(ws.pct),
      base: r2(base * R), tax: r2(r2(base * num(ws.pct) / 100) * R), acc: ws.prepaidAcc || '', invoices: (d.lines || []).map(l => l.docNo).filter(Boolean).join(', ') });
  }
  return out;
}
function btCWTGL(co, from, to) {
  const accs = new Set(M(co).whtSetup.filter(w => w.prepaidAcc && (!w.whtType || w.whtType === 'CWT')).map(w => w.prepaidAcc));
  const docs = new Set(DB.docs.filter(x => x.company === co && x.type === 'CR' && x.status === 'Posted' && x.date >= from && x.date <= to).map(x => x.no));
  return r2(sum(DB.gl.filter(g => g.company === co && g.docType === 'CR' && docs.has(g.docNo) && accs.has(g.account)), g => num(g.debit) - num(g.credit)));
}
const btGroup = (L, key) => { const by = new Map(); for (const l of L) { const k = key(l); const r = by.get(k) || { ...l, base: 0, tax: 0, docs: 0 }; r.base = r2(r.base + l.base); r.tax = r2(r.tax + l.tax); r.docs++; by.set(k, r); } return [...by.values()].sort((a, b) => a.name.localeCompare(b.name) || String(a.atc).localeCompare(String(b.atc))).map((r, i) => ({ ...r, seq: i + 1 })); };

/* ---------- final withholding tax (FWT) on purchases ---------- */
function btFWT(co, from, to) {
  const md = M(co), out = [];
  for (const d of DB.docs.filter(x => x.company === co && ['PI', 'PRET'].includes(x.type) && x.status === 'Posted' && x.date >= from && x.date <= to)) {
    const v = vendorOf(d.vendor, co) || { no: d.vendor, name: d.vendor }, sg = d.type === 'PRET' ? -1 : 1, R = bkRate(d);
    for (const l of d.lines || []) {
      const c = lineCalc(d, l); if (!c.ws || c.ws.whtType !== 'FWT' || !c.wht) continue;
      const prod = md.whtProd.find(p => p.code === l.whtProd) || {};
      out.push({ date: d.date, month: +d.date.slice(5, 7), docType: d.type, docNo: d.no, docId: d.id, extNo: d.vendorInvoiceNo || '', vendor: v.no, name: v.name || v.no, tin: v.tin || '', address: [v.address, v.address2, v.city].filter(Boolean).join(', '),
        atc: l.whtProd, nature: prod.description || l.whtProd, rate: num(c.ws.pct), base: r2(sg * c.base * R), tax: r2(sg * c.wht * R) });
    }
  }
  return out;
}

/* ---------- page ---------- */
route('birtax', () => {
  if (!BT.co || !DB.companies.some(c => c.code === BT.co)) BT.co = S.company;
  if (!BT.year) { BT.year = today().slice(0, 4); BT.q = String(Math.ceil(+today().slice(5, 7) / 3)); BT.m = String(+today().slice(5, 7)); }
  const co = BT.co, cfg = birCfg(co), P = btPeriod(), yrs = Array.from({ length: 4 }, (_, i) => String(+today().slice(0, 4) - i));
  const V = btView(co, P), warn = [];
  if (birTin(cfg.tin).tin.length < 9) warn.push(`The TIN of ${esc(cfg.name)} is not set (BIR settings on the Withholding Tax page).`);
  if (V.noTin && V.noTin.length) warn.push(`No valid TIN on: ${esc(V.noTin.slice(0, 12).join(', '))}${V.noTin.length > 12 ? ` and ${V.noTin.length - 12} more` : ''}. Fix the ${BT.tab === 'sls' || BT.tab === 'sawt' ? 'customer' : 'vendor'} card.`);
  if (V.gl != null && Math.abs(V.gl - V.glList) > 0.01) warn.push(`${esc(V.glLabel)} per this list (₱${money(V.glList)}) differs from the G/L for the same documents (₱${money(V.gl)}).`);
  const per = BT.tab === 'aap' ? '' : `<label class="fld"><span>Period</span><select id="bt_k">${optionsHtml([['M', 'Month'], ['Q', 'Quarter'], ['Y', 'Year']], BT.kind, false)}</select></label>
    ${BT.kind === 'Y' ? '' : `<label class="fld"><span>${BT.kind === 'Q' ? 'Quarter' : 'Month'}</span><select id="bt_p">${BT.kind === 'Q' ? optionsHtml([['1', 'Q1 (Jan–Mar)'], ['2', 'Q2 (Apr–Jun)'], ['3', 'Q3 (Jul–Sep)'], ['4', 'Q4 (Oct–Dec)']], BT.q, false) : optionsHtml(Array.from({ length: 12 }, (_, i) => [String(i + 1), new Date(2000, i, 1).toLocaleString('en-PH', { month: 'long' })]), BT.m, false)}</select></label>`}`;
  return pageHead('BIR Tax Reports', `Alphalists, SLSP and final tax of <b>${esc(cfg.name)}</b> from posted documents. Form 2307 and the QAP / MAP are on <a href="#/bir">Withholding Tax</a>; the books on <a href="#/books">Books of Accounts</a>.`) +
  `<div class="card filters"><div class="form-grid">
    <label class="fld"><span>Company</span><select id="bt_co">${optionsHtml(DB.companies.filter(c => typeof userCompanies !== 'function' || userCompanies().includes(c.code)).map(c => [c.code, `${c.code} – ${c.name}`]), co, false)}</select></label>
    <label class="fld"><span>Year</span><select id="bt_y">${optionsHtml(yrs, BT.year, false)}</select></label>${per}
    <button class="btn primary" onclick="btShow()">Show</button></div></div>
  <div class="tiles">${V.tiles.map(([l, v, s]) => `<a class="tile"><span>${l}</span><b>${v}</b><small>${s || esc(P.label)}</small></a>`).join('')}</div>
  ${warn.length ? `<div class="alertbox warn"><span>⚠</span><div><b>Check before filing</b>${warn.join('<br>')}</div></div>` : ''}
  <div class="card"><div class="lines-head"><div class="segs">${BT_TABS.map(([k, l]) => `<button class="${BT.tab === k ? 'on' : ''}" onclick="btTab('${k}')">${l}</button>`).join('')}</div>
    <span style="display:flex;gap:8px">${V.rows.length ? `<button class="btn sm" onclick="btExport()">⬇ Excel</button>${BT.tab === 'fwt' ? '<button class="btn sm primary" onclick="bt2306All()">🖨 Print all 2306</button>' : ''}` : ''}</span></div>${V.html}</div>
  <p class="small muted">${esc(V.note)}</p>`;
});
function btShow() { BT.co = $('#bt_co').value; BT.year = $('#bt_y').value; if ($('#bt_k')) { const k = $('#bt_k').value; if (k === BT.kind && $('#bt_p')) { if (k === 'Q') BT.q = $('#bt_p').value; else BT.m = $('#bt_p').value; } BT.kind = k; } render(); }
function btTab(k) { BT.tab = k; render(); }

const btTbl = (cols, rows, foot) => `<div class="tbl-wrap"><table class="grid compact"><thead><tr>${cols.map(c => `<th${c[1] ? ' class="num"' : ''}>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${cols.length}" class="empty">Nothing in this period.</td></tr>`}</tbody>${foot && rows.length ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`;
function btView(co, P) {
  const tin = t => esc(birTin(t).fmt), m = v => money(v);
  if (BT.tab === 'aap') {
    const A = birAlphalist(birLines(co, P.from, P.to)), tb = r2(sum(A, 'base')), tt = r2(sum(A, 'tax'));
    return { rows: A, noTin: [...new Set(A.filter(r => birTin(r.tin).tin.length < 9).map(r => r.name))], gl: birGL(co, P.from, P.to), glList: tt, glLabel: 'Tax withheld',
      tiles: [['Payees', new Set(A.map(r => r.vendor)).size], ['Income payments', '₱' + m(tb)], ['Tax withheld', '₱' + m(tt)]],
      html: btTbl([['Seq.'], ['TIN'], ['Registered name'], ['ATC'], ['Nature of income payment'], ['Rate', 1], ['Income payment', 1], ['Tax withheld', 1]], A.map(r => `<tr><td>${r.seq}</td><td style="white-space:nowrap">${tin(r.tin)}</td><td>${esc(r.name)}</td><td>${esc(r.atc)}</td><td class="small">${esc(r.nature)}</td><td class="num">${r.rate}%</td><td class="num">${m(r.base)}</td><td class="num">${m(r.tax)}</td></tr>`),
        `<tr><td colspan="6"><b>Total</b></td><td class="num"><b>${m(tb)}</b></td><td class="num"><b>${m(tt)}</b></td></tr>`),
      note: 'Annual Alphalist of Payees subject to expanded withholding tax (attachment to BIR Form 1604-E), from posted purchase invoices and credit memos of the whole year, per payee, ATC and rate.' };
  }
  if (BT.tab === 'sls' || BT.tab === 'slp') {
    const sales = BT.tab === 'sls', R = btSLSP(co, P.from, P.to, sales), T = k => r2(sum(R, k));
    const cols = sales ? [['TIN'], ['Registered name'], ['Address'], ['Exempt', 1], ['Zero-rated', 1], ['Taxable (net of VAT)', 1], ['Output VAT', 1], ['Gross taxable', 1]]
      : [['TIN'], ['Registered name'], ['Address'], ['Exempt', 1], ['Zero-rated', 1], ['Services', 1], ['Capital goods', 1], ['Other goods', 1], ['Input VAT', 1], ['Gross taxable', 1]];
    const keys = sales ? ['exempt', 'zero', 'taxable', 'vat', 'gross'] : ['exempt', 'zero', 'services', 'capital', 'goods', 'vat', 'gross'];
    return { rows: R, noTin: R.filter(r => birTin(r.tin).tin.length < 9).map(r => r.name), gl: btVatGL(co, P.from, P.to, sales), glList: T('vat'), glLabel: sales ? 'Output VAT' : 'Input VAT',
      tiles: [[sales ? 'Customers' : 'Suppliers', R.length], ['Taxable', '₱' + m(sales ? T('taxable') : r2(T('services') + T('capital') + T('goods')))], ['Zero-rated / exempt', '₱' + m(r2(T('zero') + T('exempt')))], [sales ? 'Output VAT' : 'Input VAT', '₱' + m(T('vat'))]],
      html: btTbl(cols, R.map(r => `<tr><td style="white-space:nowrap">${tin(r.tin)}</td><td>${esc(r.name)}</td><td class="small">${esc(r.address)}</td>${keys.map(k => `<td class="num">${m(r[k])}</td>`).join('')}</tr>`),
        `<tr><td colspan="3"><b>Total (${R.length})</b></td>${keys.map(k => `<td class="num"><b>${m(T(k))}</b></td>`).join('')}</tr>`),
      note: `Summary List of ${sales ? 'Sales' : 'Purchases'} per ${sales ? 'customer' : 'supplier'} TIN from posted ${sales ? 'sales invoices and credit memos' : 'purchase invoices and credit memos'}, in pesos. VAT class from the VAT Posting Setup: VAT % above 0 = taxable; 0% = exempt for an EXEMPT / NONVAT business group, zero-rated for a zero-rated (0VAT) business group such as export customers, otherwise exempt when the product group is EXEMPT / NONVAT, else zero-rated.${sales ? '' : ' Services, capital goods and other goods from the VAT product group (S / CG / G).'} The RELIEF .dat file will follow a sample from your current system.` };
  }
  if (BT.tab === 'sawt') {
    const L = btCWT(co, P.from, P.to), G = btGroup(L, l => `${l.cust}|${l.atc}|${l.rate}`), tb = r2(sum(L, 'base')), tt = r2(sum(L, 'tax'));
    return { rows: G, noTin: [...new Set(G.filter(r => birTin(r.tin).tin.length < 9).map(r => r.name))], gl: btCWTGL(co, P.from, P.to), glList: tt, glLabel: 'Creditable tax withheld',
      tiles: [['Withholding agents', new Set(L.map(l => l.cust)).size, 'customers'], ['Income payments', '₱' + m(tb)], ['Tax withheld', '₱' + m(tt)], ['Receipts', L.length, 'with CWT']],
      html: btTbl([['Seq.'], ['TIN of withholding agent'], ['Registered name'], ['ATC'], ['Nature of income payment'], ['Rate', 1], ['Income payment', 1], ['Tax withheld', 1]], G.map(r => `<tr><td>${r.seq}</td><td style="white-space:nowrap">${tin(r.tin)}</td><td>${esc(r.name)}</td><td>${esc(r.atc)}</td><td class="small">${esc(r.nature)}</td><td class="num">${r.rate}%</td><td class="num">${m(r.base)}</td><td class="num">${m(r.tax)}</td></tr>`),
        `<tr><td colspan="6"><b>Total</b></td><td class="num"><b>${m(tb)}</b></td><td class="num"><b>${m(tt)}</b></td></tr>`)
        + (L.length ? `<h4 style="margin:12px 0 4px">Receipts</h4>` + btTbl([['Date'], ['Receipt'], ['O.R. No.'], ['Customer'], ['Invoices paid'], ['ATC'], ['Income payment', 1], ['Tax withheld', 1]], L.map(l => `<tr class="link" onclick="go('#/doc/CR/${l.id}')"><td>${esc(l.date)}</td><td>${esc(l.no)}</td><td>${esc(l.orNo)}</td><td>${esc(l.name)}</td><td class="small">${esc(l.invoices)}</td><td>${esc(l.atc)}</td><td class="num">${m(l.base)}</td><td class="num">${m(l.tax)}</td></tr>`)) : ''),
      note: 'Summary Alphalist of Withholding Taxes (SAWT) / Monthly Alphalist of Creditable WHT: tax your customers withheld from you, from posted Cash Receipts with a CWT code. Income payment = the invoice amount before VAT that the receipt paid. Keep the Form 2307 from each customer for these amounts.' };
  }
  const L = btFWT(co, P.from, P.to), G = btGroup(L.map(l => ({ ...l, cust: l.vendor })), l => `${l.vendor}|${l.atc}|${l.rate}`), tb = r2(sum(L, 'base')), tt = r2(sum(L, 'tax'));
  const ftCodes = M(co).whtSetup.filter(w => w.whtType === 'FWT');
  return { rows: G, noTin: [...new Set(G.filter(r => birTin(r.tin).tin.length < 9).map(r => r.name))], gl: null,
    tiles: [['Payees', new Set(L.map(l => l.vendor)).size], ['Income payments', '₱' + m(tb)], ['Final tax withheld', '₱' + m(tt)], ['FWT codes in setup', ftCodes.length, 'WHT Type = FWT']],
    html: btTbl([['Seq.'], ['TIN'], ['Payee'], ['ATC'], ['Nature of income payment'], ['Rate', 1], ['Income payment', 1], ['Final tax', 1], ['']], G.map(r => `<tr><td>${r.seq}</td><td style="white-space:nowrap">${tin(r.tin)}</td><td>${esc(r.name)}</td><td>${esc(r.atc)}</td><td class="small">${esc(r.nature)}</td><td class="num">${r.rate}%</td><td class="num">${m(r.base)}</td><td class="num">${m(r.tax)}</td><td><button class="btn sm" onclick="bt2306(['${String(r.vendor).replace(/'/g, "\\'")}'])">🖨 2306</button></td></tr>`),
      `<tr><td colspan="6"><b>Total</b></td><td class="num"><b>${m(tb)}</b></td><td class="num"><b>${m(tt)}</b></td><td></td></tr>`),
    note: `Final withholding tax on posted purchase invoices: lines whose WHT Posting Setup has WHT Type FWT (${ftCodes.length} such code(s) in ${MDS(co)}). These are left out of the 2307 and the QAP. Change the type of a code under VAT & Withholding Tax → WHT Posting Setup.` };
}
function btExport() {
  const co = BT.co, cfg = birCfg(co), P = btPeriod(), V = btView(co, P), title = (BT_TABS.find(t => t[0] === BT.tab) || [, ''])[1];
  const head = [[title.toUpperCase()], [`${cfg.name} · TIN ${birTin(cfg.tin).fmt}`], [`${P.label} (${P.from} to ${P.to})`], []], t = r => birTin(r.tin);
  let rows, widths;
  if (BT.tab === 'sls' || BT.tab === 'slp') {
    const sales = BT.tab === 'sls';
    rows = [sales ? ['TIN', 'Branch', 'Registered Name', 'Address', 'Exempt', 'Zero-rated', 'Taxable', 'Output VAT', 'Gross Taxable'] : ['TIN', 'Branch', 'Registered Name', 'Address', 'Exempt', 'Zero-rated', 'Services', 'Capital Goods', 'Other Goods', 'Input VAT', 'Gross Taxable'],
      ...V.rows.map(r => sales ? [t(r).tin, t(r).branch, r.name, r.address, r.exempt, r.zero, r.taxable, r.vat, r.gross] : [t(r).tin, t(r).branch, r.name, r.address, r.exempt, r.zero, r.services, r.capital, r.goods, r.vat, r.gross])];
    widths = [12, 8, 36, 40, 14, 14, 14, 14, 14, 14, 14];
  } else {
    rows = [['Seq. No.', 'TIN', 'Branch', 'Registered Name', 'ATC', 'Nature of Income Payment', 'Rate (%)', 'Income Payment', BT.tab === 'fwt' ? 'Final Tax Withheld' : 'Tax Withheld'], ...V.rows.map(r => [r.seq, t(r).tin, t(r).branch, r.name, r.atc, r.nature, r.rate, r.base, r.tax])];
    widths = [8, 12, 8, 36, 8, 40, 8, 16, 16];
  }
  downloadBlob(xlsxBlob(title.slice(0, 30), head.concat(rows), widths), fileSafe(`${title.replace(/[^\w]+/g, '_')}_${co}_${P.label.replace(/\s+/g, '_')}.xlsx`));
  toast(`${title} exported to Excel.`);
}

/* ---------- Form 2306 (Certificate of Final Tax Withheld at Source) ---------- */
function bt2306All() { const P = btPeriod(); bt2306([...new Set(btFWT(BT.co, P.from, P.to).map(l => l.vendor))]); }
function bt2306(vendors) {
  const co = BT.co, P = btPeriod(), L = btFWT(co, P.from, P.to), cfg = birCfg(co), w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the 2306.', 'err');
  const f = d => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`, m$ = v => v ? Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  const box = (n, l, v, wide) => `<div class="b ${wide ? 'w' : ''}"><span>${n}</span><label>${l}</label><div>${esc(v || '')}</div></div>`;
  const pages = vendors.map(vno => {
    const ls = L.filter(l => l.vendor === vno); if (!ls.length) return '';
    const v = ls[0], rows = {};
    for (const l of ls) { const k = `${l.atc}|${l.rate}`; const r = rows[k] = rows[k] || { atc: l.atc, nature: l.nature, rate: l.rate, base: 0, tax: 0 }; r.base += l.base; r.tax += l.tax; }
    const R = Object.values(rows);
    return `<section class="pg"><div class="hd"><div><b>BIR Form No. 2306</b><br><small>January 2018 (ENCS)</small></div><div class="t">Certificate of Final Tax<br>Withheld at Source</div><div class="r"><small>Republic of the Philippines<br>Department of Finance<br>Bureau of Internal Revenue</small></div></div>
      <div class="row">${box('1', 'For the Period From (MM/DD/YYYY)', f(P.from))}${box('', 'To (MM/DD/YYYY)', f(P.to))}</div>
      <h3>Part I – Payee Information</h3><div class="row">${box('2', 'Taxpayer Identification Number (TIN)', birTin(v.tin).fmt, 1)}</div><div class="row">${box('3', "Payee's Name", v.name, 1)}</div><div class="row">${box('4', 'Registered Address', v.address, 1)}${box('4A', 'ZIP Code', '')}</div>
      <h3>Part II – Payor Information</h3><div class="row">${box('5', 'Taxpayer Identification Number (TIN)', birTin(cfg.tin).fmt, 1)}</div><div class="row">${box('6', "Payor's Name", cfg.name, 1)}</div><div class="row">${box('7', 'Registered Address', cfg.address, 1)}${box('7A', 'ZIP Code', cfg.zip)}</div>
      <h3>Part III – Details of Income Payments and Final Taxes Withheld</h3>
      <table><thead><tr><th>Income Payments Subject to Final Withholding Tax</th><th>ATC</th><th>Rate</th><th>Amount of Income Payment</th><th>Tax Withheld</th></tr></thead><tbody>
        ${R.map(r => `<tr><td>${esc(r.nature)}</td><td>${esc(r.atc)}</td><td class="n">${r.rate}%</td><td class="n">${m$(r.base)}</td><td class="n">${m$(r.tax)}</td></tr>`).join('')}
        ${Array.from({ length: Math.max(0, 4 - R.length) }, () => '<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>').join('')}
        <tr class="tot"><td>Total</td><td></td><td></td><td class="n">${m$(sum(R, 'base'))}</td><td class="n">${m$(sum(R, 'tax'))}</td></tr></tbody></table>
      <p class="decl">We declare under the penalties of perjury that this certificate has been made in good faith, verified by us, and to the best of our knowledge and belief, is true and correct, pursuant to the provisions of the National Internal Revenue Code, as amended, and the regulations issued under authority thereof.</p>
      <div class="sig"><div><b>${esc(cfg.sigName)}</b>${cfg.sigTitle ? ` – ${esc(cfg.sigTitle)}` : ''}${cfg.sigTin ? ` – TIN ${esc(cfg.sigTin)}` : ''}<br>Signature over Printed Name of Payor/Payor's Authorized Representative/Tax Agent</div>
        <div style="margin-top:22px"><b>CONFORME:</b><br><br>Signature over Printed Name of Payee/Payee's Authorized Representative/Tax Agent</div></div>
      <p class="ft">System-generated from the Leonio ERP on ${new Date().toLocaleString('en-PH')} · ${esc(cfg.name)} · ${esc(P.label)} · documents ${esc([...new Set(ls.map(l => l.docNo + (l.extNo ? ' (' + l.extNo + ')' : '')))].join(', '))}</p></section>`;
  }).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>BIR 2306 ${esc(P.label)}</title><style>@page{size:A4;margin:10mm} body{font:10.5px Arial,sans-serif;color:#000;margin:0}
    .pg{page-break-after:always;border:1.5px solid #000;padding:8px 10px} .pg:last-child{page-break-after:auto}
    .hd{display:grid;grid-template-columns:1fr 2fr 1fr;align-items:center;border-bottom:1.5px solid #000;padding-bottom:6px;margin-bottom:6px} .hd .t{text-align:center;font-size:15px;font-weight:700} .hd .r{text-align:right}
    h3{background:#000;color:#fff;font-size:10.5px;margin:8px 0 4px;padding:3px 6px} .row{display:flex;gap:6px;margin-bottom:4px} .b{border:1px solid #000;padding:2px 5px;min-width:120px} .b.w{flex:1}
    .b span{font-weight:700;margin-right:4px} .b label{font-size:8.5px} .b div{font-size:11.5px;font-weight:600;min-height:14px}
    table{border-collapse:collapse;width:100%} td,th{border:1px solid #000;padding:3px 4px;font-size:9.5px;vertical-align:top} th{background:#e9e9e9} td.n{text-align:right;white-space:nowrap} tr.tot td{font-weight:700}
    .decl{font-size:9px;margin:8px 0} .sig{font-size:9px;text-align:center} .ft{font-size:8px;color:#444;margin:8px 0 0}</style></head><body>${pages}<script>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  w.document.close();
}

/* menu and permission area */
(() => { const g = NAV.find(x => x[0] === 'Reports'); if (g && !g[1].some(l => l[0] === '#/birtax')) { const i = g[1].findIndex(l => l[0] === '#/bir'); g[1].splice(i < 0 ? g[1].length : i + 1, 0, ['#/birtax', 'BIR Tax Reports: alphalist, SLSP, SAWT, 2306']); } })();
if (typeof ROUTE_AREA === 'object') ROUTE_AREA.birtax = 'reports';
