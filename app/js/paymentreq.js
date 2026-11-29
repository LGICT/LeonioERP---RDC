'use strict';
/* ============ Request for Payment, Cash Advance and Liquidation (v0.33, forms and approval matrix) ============
   Treasury → Requests for Payment (RFP): control no., payee (vendor, employee or other), amount, purpose and the
   supporting papers; its own approval chain (Approval Designer, document RFP). Once approved, Treasury makes the
   Payment Journal (vendor) or a General Journal (others) from it. Prints with the amount in words and
   prepared / checked / approved.
   Treasury → Cash Advances (CA): employee, amount, purpose, liquidation date and the authority to deduct from salary
   (required). Approval chain CA. Posting releases the cash: Dr Advances to Officers and Employees / Cr the bank.
   Finance → Liquidations (LIQ): the expenses against one posted cash advance (G/L lines). Posting: Dr the expenses,
   Cr Advances for what is covered; spent more → Cr the payable to the employee (reimburse); spent less → the cash
   returned to a bank (Dr bank), or the balance stays on the advance to be deducted from salary.
   The accounts are per company (Cash advance accounts), defaulting to the accounts named "Advances to Officers and
   Employees" and "Accounts Payable - Employees" in the chart. Overdue advances are listed on the Cash Advances page. */

DOCS.RFP = { name: 'Request for Payment', plural: 'Requests for Payment (RFP)', lines: 'none', post: false, bc: 'Customized (RFP form)',
  desc: 'A request to pay a supplier, an employee or someone else, with the supporting papers. After approval Treasury makes the payment from it.',
  head: [{ k: 'payeeType', l: 'Payee type', t: 'select', opts: ['Vendor', 'Employee', 'Other'], noBlank: 1, req: 1 }, { k: 'vendor', l: 'Vendor No. (if a vendor)', t: 'ref', ref: 'vendors', w: 'w2' },
    { k: 'payee', l: 'Payee name (employee / other)', w: 'w2' }, { k: 'date', l: 'Date', t: 'date', req: 1 }, { k: 'dueDate', l: 'Needed by', t: 'date' }, { k: 'amount', l: 'Amount', t: 'number', req: 1 },
    { k: 'currency', l: 'Currency (blank = PHP)' }, { k: 'remarks', l: 'Purpose / particulars', t: 'textarea', w: 'w2', req: 1 }, { k: 'papers', l: 'Supporting papers attached (SOA, invoice, contract …)', t: 'textarea', w: 'w2' }] };
DOCS.CA = { name: 'Cash Advance', plural: 'Cash Advances', lines: 'none', post: true, bc: 'Customized (cash advance voucher)',
  desc: 'Cash given to an employee for an expense, to be liquidated by the date. Posting releases the cash from the bank to Advances to Officers and Employees.',
  head: [{ k: 'employee', l: 'Employee', t: 'select', get opts() { return [['', '']].concat(DB.users.filter(u => typeof userActive !== 'function' || userActive(u)).map(u => [u.id, `${u.name}${u.employeeNo ? ' (' + u.employeeNo + ')' : ''}`])); }, req: 1, w: 'w2' },
    { k: 'date', l: 'Posting date', t: 'date', req: 1 }, { k: 'amount', l: 'Amount (PHP)', t: 'number', req: 1 }, { k: 'bank', l: 'Pay from bank account', t: 'ref', ref: 'bankAccounts', req: 1 },
    { k: 'checkNo', l: 'Check / reference no.' }, { k: 'liquidateBy', l: 'Liquidate by', t: 'date', req: 1 }, { k: 'remarks', l: 'Purpose', t: 'textarea', w: 'w2', req: 1 },
    { k: 'authority', l: 'Authority to deduct: I authorize the company to deduct this advance from my salary if it is not liquidated by the date above.', t: 'check', w: 'w3', req: 1 }] };
DOCS.LIQ = { name: 'Liquidation', plural: 'Liquidations', lines: 'gj', post: true, bc: 'Customized (liquidation report)',
  desc: 'The expenses paid from a cash advance (one G/L line per expense, debit). Posting clears the advance; any difference is returned, reimbursed or left to deduct from salary.',
  head: [{ k: 'caNo', l: 'Cash advance No.', t: 'select', get opts() { return [['', '']].concat(DB.docs.filter(d => d.type === 'CA' && d.company === S.company && d.status === 'Posted' && caOpen(d) > 0.004).map(d => [d.no, `${d.no} – ${(DB.users.find(u => u.id === d.employee) || {}).name || ''} – ₱${money(caOpen(d))} open`])); }, req: 1, w: 'w2' },
    { k: 'date', l: 'Posting date', t: 'date', req: 1 }, { k: 'returnBank', l: 'Cash returned to bank (if spent less)', t: 'ref', ref: 'bankAccounts' }, { k: 'remarks', l: 'Description', t: 'textarea', w: 'w2', req: 1 }] };
DOC_TYPES_FOR_RULES.push('RFP', 'CA', 'LIQ');
if (typeof DOC_AREA === 'object') Object.assign(DOC_AREA, { RFP: 'pay', CA: 'pay', LIQ: 'gj' });
(() => {
  const t = NAV.find(x => x[0] === 'Treasury'); if (t && !t[1].some(l => l[0] === '#/docs/RFP')) t[1].splice(0, 0, ['#/docs/RFP', 'Requests for Payment (RFP)'], ['#/docs/CA', 'Cash Advances'], ['#/docs/LIQ', 'Liquidations']);
})();

/* ---------- accounts ---------- */
const caAccGuess = (co, re) => (M(co).accounts.find(a => a.type === 'Posting' && re.test(a.name)) || {}).no || '';
const caCfg = co => Object.assign({ advanceAcc: caAccGuess(co, /advances to officers and employees|advances to employees/i), reimbAcc: caAccGuess(co, /accounts payable\s*-\s*employees|due to employees/i) }, ((DB.settings.cashAdv || {})[co]) || {});
function caSettings() {
  const co = S.company, c = caCfg(co), F = [{ k: 'advanceAcc', l: 'Advances to employees (asset)', t: 'ref', ref: 'accounts', w: 'w2' }, { k: 'reimbAcc', l: 'Payable to employees for reimbursements (liability)', t: 'ref', ref: 'accounts', w: 'w2' }];
  modal(`Cash advance accounts – ${co}`, `<div class="form-grid">${F.map(f => fieldHtml(f, c[f.k], 'cas')).join('')}</div>`, async () => {
    const v = readForm(F, 'cas'); const ok = await commit(() => { if (!can('setup', 'create')) fail(permMsg('setup', 'create')); DB.settings.cashAdv = DB.settings.cashAdv || {}; DB.settings.cashAdv[co] = v; }, 'Cash advance accounts changed', co);
    if (ok !== false) render(); else return false;
  }, 'Save', true);
}
const caLiqs = ca => DB.docs.filter(d => d.type === 'LIQ' && d.company === ca.company && d.caNo === ca.no && d.status === 'Posted');
const caOpen = ca => r2(num(ca.amount) - sum(caLiqs(ca), d => num(d.liq && d.liq.cleared)));

/* ---------- posting ---------- */
POSTERS.CA = function (d) {
  const co = d.company, c = caCfg(co), u = DB.users.find(x => x.id === d.employee);
  if (!d.authority) fail('The authority to deduct must be ticked.');
  if (!c.advanceAcc) fail('Set the Advances to employees account (Cash advance accounts).');
  if (bankCurrency(co, d.bank)) fail(`Bank ${d.bank} is in ${bankCurrency(co, d.bank)}: cash advances are paid in pesos.`);
  const amt = r2(num(d.amount)); if (amt <= 0) fail('The amount must be more than zero.');
  postGL(d, [{ account: c.advanceAcc, debit: amt, desc: `Cash advance ${u ? u.name : d.employee}: ${d.remarks || ''}` }, { account: bankGL(co, d.bank), credit: amt, desc: `Cash advance ${d.no}` }]);
  bankPost(d, d.bank, -amt, `Cash advance ${u ? u.name : ''}`, d.checkNo);
};
POSTERS.LIQ = function (d) {
  const co = d.company, c = caCfg(co), ca = DB.docs.find(x => x.type === 'CA' && x.company === co && x.no === d.caNo && x.status === 'Posted');
  if (!ca) fail(`Cash advance ${d.caNo || ''} is not a posted cash advance of ${co}.`);
  if ((d.lines || []).some(l => num(l.credit))) fail('Enter the expenses as debit lines only.');
  if ((d.lines || []).some(l => (l.accType || 'G/L Account') !== 'G/L Account')) fail('Liquidation lines are G/L accounts (expenses).');
  const spent = r2(sum(d.lines || [], l => num(l.debit))), open = caOpen(ca); if (spent <= 0) fail('Enter at least one expense.');
  if (open <= 0) fail(`Cash advance ${ca.no} is already fully liquidated.`);
  const cleared = r2(Math.min(spent, open)), more = r2(spent - open), less = r2(open - spent), u = DB.users.find(x => x.id === ca.employee), who = u ? u.name : ca.employee;
  const gl = (d.lines || []).map(l => ({ account: l.account, debit: num(l.debit), desc: l.desc || d.remarks, dims: l.dims, asset: l.asset }));
  gl.push({ account: c.advanceAcc, credit: cleared, desc: `Liquidation of ${ca.no} (${who})` });
  let result = 'Fully liquidated.';
  if (more > 0.004) { if (!c.reimbAcc) fail('Spent more than the advance: set the payable-to-employees account (Cash advance accounts).'); gl.push({ account: c.reimbAcc, credit: more, desc: `To reimburse ${who} for ${ca.no}` }); result = `₱${money(more)} to reimburse to ${who}.`; }
  if (less > 0.004 && d.returnBank) { if (bankCurrency(co, d.returnBank)) fail('Return the cash to a peso bank account.'); gl.push({ account: bankGL(co, d.returnBank), debit: less, desc: `Cash returned by ${who} (${ca.no})` }); gl.find(g => g.account === c.advanceAcc && g.credit).credit = r2(cleared + less); bankPost(d, d.returnBank, less, `Cash returned ${ca.no}`); result = `₱${money(less)} returned to ${d.returnBank}.`; }
  else if (less > 0.004) result = `₱${money(less)} not yet liquidated: deduct from salary per the authority, or liquidate the rest.`;
  postGL(d, gl);
  d.liq = { cleared: r2(cleared + (less > 0.004 && d.returnBank ? less : 0)), spent, reimburse: more > 0.004 ? more : 0, returned: less > 0.004 && d.returnBank ? less : 0, open: less > 0.004 && !d.returnBank ? less : 0, result };
  if (ca.history) ersHist(ca, 'Liquidated', `${d.no}: ${result}`);
};

/* ---------- RFP → payment ---------- */
async function rfpPay() {
  const d = dbDoc(); let dest = null;
  const ok = await commit(() => {
    const r = dbDoc(); if (r.status !== 'Approved') fail('Only an approved request can be paid.'); if (r.paidBy) fail(`Already made: ${r.paidBy}.`);
    if (!(can('pay', 'create') || isAdmin())) fail(permMsg('pay', 'create'));
    if (r.payeeType === 'Vendor') {
      if (!vendorOf(r.vendor, r.company)) fail('Choose the vendor on the request.');
      const p = newDoc('PAY'); Object.assign(p, { company: r.company, vendor: r.vendor, date: today(), amount: num(r.amount), remarks: `RFP ${r.no}: ${r.remarks || ''}`, rfpNo: r.no, id: uid(), no: nextNo('PAY', r.company), createdBy: curUser().id, createdAt: new Date().toISOString() });
      if (typeof copyPartyToDoc === 'function') copyPartyToDoc(p); p.amount = num(r.amount); DB.docs.push(p); dest = p;
    } else {
      const g = newDoc('GJ'); Object.assign(g, { company: r.company, date: today(), remarks: `RFP ${r.no}: payment to ${r.payee || ''} – ${r.remarks || ''}`, rfpNo: r.no, id: uid(), no: nextNo('GJ', r.company), createdBy: curUser().id, createdAt: new Date().toISOString(),
        lines: [{ accType: 'G/L Account', account: '', desc: `${r.payee || ''}: ${r.remarks || ''}`, debit: num(r.amount), credit: 0 }, { accType: 'Bank Account', account: '', desc: `RFP ${r.no}`, debit: 0, credit: num(r.amount) }] });
      DB.docs.push(g); dest = g;
    }
    r.paidBy = `${dest.type} ${dest.no}`;
  }, 'Payment made from RFP', d.no);
  if (ok !== false) { toast(dest.type === 'PAY' ? `Payment Journal ${dest.no} created: apply the vendor's open entries and send it for approval.` : `General Journal ${dest.no} created: fill in the expense account and the bank, then send it for approval.`); go(`#/doc/${dest.type}/${dest.id}`); }
}

/* ---------- printouts ---------- */
function prqPrint(id) {
  const d = DB.docs.find(x => x.id === id); if (!d) return;
  const co = DB.companies.find(c => c.code === d.company) || {}, w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'err');
  const u = id => (DB.users.find(x => x.id === id) || {}).name || '', ap = (d.approvals || []).filter(a => a.status === 'Approved' && !a.auto), cur = d.currency || 'PHP';
  const title = d.type === 'RFP' ? 'REQUEST FOR PAYMENT' : d.type === 'CA' ? 'CASH ADVANCE VOUCHER' : 'LIQUIDATION REPORT';
  let body = '';
  if (d.type === 'RFP') body = `<table class="kv"><tr><td>Control No.</td><td><b>${esc(d.no)}</b></td><td>Date</td><td>${esc(d.date)}</td></tr><tr><td>Payee</td><td colspan="3"><b>${esc(d.payeeType === 'Vendor' ? ((vendorOf(d.vendor, d.company) || {}).name || d.vendor) : d.payee)}</b> (${esc(d.payeeType)})</td></tr>
    <tr><td>Amount</td><td colspan="3"><b>${esc(cur)} ${money(d.amount)}</b></td></tr><tr><td>In words</td><td colspan="3">${esc(usdWords(num(d.amount), cur === 'PHP' ? 'Pesos' : cur === 'USD' ? 'US Dollars' : cur).toUpperCase())}</td></tr>
    <tr><td>Needed by</td><td colspan="3">${esc(d.dueDate || '')}</td></tr><tr><td>Particulars</td><td colspan="3">${esc(d.remarks || '')}</td></tr><tr><td>Supporting papers</td><td colspan="3">${esc(d.papers || '')}</td></tr>${d.paidBy ? `<tr><td>Paid by</td><td colspan="3">${esc(d.paidBy)}</td></tr>` : ''}</table>`;
  else if (d.type === 'CA') body = `<table class="kv"><tr><td>Voucher No.</td><td><b>${esc(d.no)}</b></td><td>Date</td><td>${esc(d.date)}</td></tr><tr><td>Employee</td><td colspan="3"><b>${esc(u(d.employee))}</b></td></tr><tr><td>Amount</td><td colspan="3"><b>PHP ${money(d.amount)}</b> – ${esc(usdWords(num(d.amount), 'Pesos').toUpperCase())}</td></tr>
    <tr><td>Purpose</td><td colspan="3">${esc(d.remarks || '')}</td></tr><tr><td>Bank / check</td><td colspan="3">${esc(d.bank || '')} ${esc(d.checkNo || '')}</td></tr><tr><td>Liquidate by</td><td colspan="3"><b>${esc(d.liquidateBy || '')}</b></td></tr></table>
    <p class="box"><b>AUTHORITY TO DEDUCT.</b> I acknowledge receipt of the amount above as a cash advance and undertake to liquidate it by ${esc(d.liquidateBy || '________')}. If I fail to do so, I authorize ${esc(co.legalName || co.name || d.company)} to deduct the unliquidated amount from my salary or any amount due to me. ${d.authority ? '(Accepted in the ERP.)' : ''}</p>`;
  else { const ca = DB.docs.find(x => x.type === 'CA' && x.company === d.company && x.no === d.caNo) || {};
    body = `<table class="kv"><tr><td>Liquidation No.</td><td><b>${esc(d.no)}</b></td><td>Date</td><td>${esc(d.date)}</td></tr><tr><td>Cash advance</td><td colspan="3">${esc(d.caNo)} – ${esc(u(ca.employee))} – PHP ${money(ca.amount)}</td></tr></table>
    <table class="g"><thead><tr><th>Account</th><th>Particulars</th><th class="n">Amount</th></tr></thead><tbody>${(d.lines || []).map(l => `<tr><td>${esc(l.account)} ${esc(accName(l.account, d.company))}</td><td>${esc(l.desc || '')}</td><td class="n">${money(l.debit)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2"><b>Total spent</b></td><td class="n"><b>${money(sum(d.lines || [], l => num(l.debit)))}</b></td></tr></tfoot></table>
    ${d.liq ? `<p><b>Result:</b> ${esc(d.liq.result)}</p>` : ''}`; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)} ${esc(d.no)}</title><style>@page{size:A4;margin:14mm} body{font:11px Arial,sans-serif;color:#000}
    .hd{display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:10px} h1{font-size:16px;margin:0} table{border-collapse:collapse;width:100%;margin:6px 0} .kv td{border:1px solid #000;padding:4px 6px} .kv td:nth-child(odd){background:#f2f2f2;width:120px}
    .g th,.g td{border:1px solid #000;padding:3px 5px;text-align:left} .g th{background:#eee} .n{text-align:right} .box{border:1px solid #000;padding:6px 8px} .sig{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:40px;text-align:center} .sig div{border-top:1px solid #000;padding-top:3px}</style></head><body>
    <div class="hd"><div><b>${esc(co.legalName || co.name || d.company)}</b><br>${esc(co.address || '')}</div><div style="text-align:right"><h1>${title}</h1>${esc(d.no)} · ${esc(d.status)}</div></div>${body}
    <div class="sig"><div>Prepared by<br><b>${esc(u(d.createdBy))}</b></div><div>Checked by<br><b>${esc(ap.length > 1 ? ap[0].by : '')}</b></div><div>Approved by<br><b>${esc(ap.length ? ap[ap.length - 1].by : '')}</b></div><div>${d.type === 'CA' ? 'Received by (employee)' : d.type === 'RFP' ? 'Received payment' : 'Liquidated by'}<br><b>${esc(d.type === 'CA' ? u(d.employee) : '')}</b></div></div>
    <p style="font-size:8px;color:#444;margin-top:12px">Printed ${esc(new Date().toLocaleString('en-PH'))} from the Leonio ERP.</p><script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------- buttons, panels and validation ---------- */
const _extraButtons_prq = extraButtons;
extraButtons = function (btn) {
  _extraButtons_prq(btn);
  if (!ED || !['RFP', 'CA', 'LIQ'].includes(ED.type) || !ED.id) return;
  btn(`🖨 Print ${ED.type === 'RFP' ? 'RFP' : ED.type === 'CA' ? 'voucher' : 'liquidation'}`, `prqPrint('${ED.id}')`, 'ghost');
  if (ED.type === 'RFP' && ED.status === 'Approved' && !ED.paidBy && (can('pay', 'create') || isAdmin())) btn(`Make payment ➜`, 'rfpPay()', 'primary');
};
const _approvalPanel_prq = approvalPanel;
approvalPanel = function (o) {
  const base = _approvalPanel_prq(o); if (!o || !['CA', 'LIQ'].includes(o.type)) return base;
  const c = caCfg(o.company), acc = n => n ? `${esc(n)} ${esc(accName(n, o.company))}` : '<span class="bad">not set</span>';
  let info = '';
  if (o.type === 'CA' && o.status === 'Posted') { const L = caLiqs(o), open = caOpen(o); info = `<p class="small" style="margin:0">Liquidated: ${L.map(l => `<a href="#/doc/LIQ/${l.id}">${esc(l.no)}</a>`).join(', ') || 'not yet'} · open <b class="${open > 0 && o.liquidateBy < today() ? 'bad' : ''}">₱${money(open)}</b>${open > 0 && o.liquidateBy < today() ? ` – overdue since ${esc(o.liquidateBy)}: deduct from salary per the authority` : ''}</p>`; }
  if (o.type === 'LIQ') { const ca = DB.docs.find(x => x.type === 'CA' && x.company === o.company && x.no === o.caNo); const spent = r2(sum(o.lines || [], l => num(l.debit)));
    info = ca ? `<p class="small" style="margin:0">Advance ${esc(ca.no)}: ₱${money(ca.amount)}, open ₱${money(o.status === 'Posted' ? caOpen(ca) : caOpen(ca))} · spent here ₱${money(spent)}${o.liq ? ` · <b>${esc(o.liq.result)}</b>` : ''}</p>` : ''; }
  return `<div class="card"><div class="lines-head"><h3 style="margin:0">${o.type === 'CA' ? 'Cash advance' : 'Liquidation'}</h3>${can('setup', 'create') ? '<button class="btn sm ghost" onclick="caSettings()">Accounts</button>' : ''}</div>${info}<p class="small muted" style="margin:4px 0 0">Advances account ${acc(c.advanceAcc)} · reimbursements ${acc(c.reimbAcc)}</p></div>` + base;
};
const _validateDoc_prq = validateDoc;
validateDoc = function (d) {
  if (d.type === 'RFP') { requireFields(DOCS.RFP.head, d); if (num(d.amount) <= 0) fail('The amount must be more than zero.'); if (d.payeeType === 'Vendor' && !vendorOf(d.vendor, d.company)) fail('Choose the vendor.'); if (d.payeeType !== 'Vendor' && !String(d.payee || '').trim()) fail('Enter the payee name.'); return; }
  if (d.type === 'CA') { requireFields(DOCS.CA.head, d); if (!d.authority) fail('The employee\'s authority to deduct must be ticked.'); if (num(d.amount) <= 0) fail('The amount must be more than zero.');
    const open = DB.docs.filter(x => x.type === 'CA' && x.company === d.company && x.employee === d.employee && x.status === 'Posted' && caOpen(x) > 0.004 && x.liquidateBy < (d.date || today()));
    if (open.length) fail(`${(DB.users.find(u => u.id === d.employee) || {}).name || 'The employee'} has an overdue unliquidated advance (${open.map(x => x.no).join(', ')}). Liquidate it first.`); return; }
  if (d.type === 'LIQ') { requireFields(DOCS.LIQ.head, d); if (!(d.lines || []).some(l => num(l.debit) > 0)) fail('Enter the expenses as debit lines.'); if ((d.lines || []).some(l => num(l.credit))) fail('Enter the expenses as debit lines only.'); return; }
  return _validateDoc_prq(d);
};
/* overdue advances on the Cash Advances list */
const _docs_prq = ROUTES.docs;
ROUTES.docs = function (type) {
  const html = _docs_prq.apply(this, arguments); if (type !== 'CA' || typeof html !== 'string') return html;
  const od = DB.docs.filter(d => d.type === 'CA' && d.company === S.company && d.status === 'Posted' && caOpen(d) > 0.004 && d.liquidateBy < today());
  return od.length ? html.replace('<div class="card">', `<div class="alertbox warn"><span>⚠</span><div><b>${od.length} overdue cash advance(s)</b>${od.map(d => `<a href="#/doc/CA/${d.id}">${esc(d.no)}</a> ${esc((DB.users.find(u => u.id === d.employee) || {}).name || '')} ₱${money(caOpen(d))} (due ${esc(d.liquidateBy)})`).join('<br>')}</div></div><div class="card">`) : html;
};
