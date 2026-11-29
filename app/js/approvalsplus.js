'use strict';
/* ============ Approval conveniences (v0.30, ERS review) ============
   Home → Requests to Approve now has two tabs:
   · Waiting for me: with a budget flag (over budget per the request's budget impact, or the budget check of
     PR / PQ / PO / PI when budget control is on) and a stock note (material requests: stock short at the issuing
     location; purchase requisitions: items already in stock). Documents can be ticked and approved together with one
     comment ("Bulk approve"); over-budget documents cannot be bulk-approved and master data cards are opened one by one.
   · Approved by me: every decision you took (approved or rejected), with the date, your comment and where the
     document is now.
   Approving an over-budget document one by one asks "Approve anyway?" first. */

function apOverBudget(d) {
  try {
    if (d.type === 'MR' || (d.type === 'PR' && d.ersOrigin)) { const imp = typeof ersImpact === 'function' ? ersImpact(d) : []; if (imp.some(x => x.over)) return true; }
    const bc = budgetCheck(d); return !!(bc && !bc.ok && bc.rows.some(r => r.budget > 0));
  } catch (e) { return false; }
}
function apStockNote(d) {
  try {
    if (d.type === 'MR') { const short = (d.lines || []).filter(l => !l.purchase && onHand(d.company, l.item, d.location) < ersRemain(l) - 0.0001); return short.length ? `⚠ ${short.length} item(s) short at ${d.location}` : '✔ in stock'; }
    if (d.type === 'PR') { const have = (d.lines || []).filter(l => l.type === 'Item' && l.no && onHand(d.company, l.no) > 0); return have.length ? `ℹ ${have.length} item(s) already in stock (${have.slice(0, 3).map(l => `${l.no}: ${qtyf(onHand(d.company, l.no))}`).join(', ')})` : ''; }
  } catch (e) { }
  return '';
}
function apWaiting() {
  const docs = DB.docs.filter(d => canApprove(d)).map(d => ({ id: d.id, type: d.type, company: d.company, label: (DOCS[d.type] || { name: d.type }).name, no: d.no, party: docParty(d) || d.purpose || '', amount: docTotals(d).total,
    role: (pendingStep(d) || {}).role || '', link: d.type === 'MR' ? `#/ersreq/${d.id}` : `#/doc/${d.type}/${d.id}`, over: apOverBudget(d), stock: apStockNote(d), since: d.submittedAt || d.createdAt || '' }));
  const ids = new Set(docs.map(d => d.no + '|' + d.company));
  const other = myApprovals().filter(r => !ids.has(r.no + '|' + r.company)).map(r => ({ ...r, id: '', over: false, stock: '', since: '' }));
  return docs.concat(other);
}
function apMine() {
  const me = curUser(), out = [];
  const scan = (o, label, no, co, link) => { for (const a of (o.approvals || [])) if ((a.byId === me.id || (!a.byId && a.by === me.name)) && ['Approved', 'Rejected'].includes(a.status) && !a.auto) out.push({ at: a.at || '', decision: a.status, label, no, company: co, comment: a.comment || '', status: o.status || '', link }); };
  for (const d of DB.docs) scan(d, (DOCS[d.type] || { name: d.type }).name, d.no, d.company, d.type === 'MR' ? `#/ersreq/${d.id}` : `#/doc/${d.type}/${d.id}`);
  for (const [set, md] of Object.entries(DB.md || {})) for (const c of ['vendors', 'customers', 'items']) for (const r of (md[c] || [])) if ((r.approvals || []).length) scan(r, MASTERS[c].single + ' card', r.no, (DB.companies.find(x => x.md === set) || {}).code, `#/card/${c}/${encodeURIComponent(r.no)}`);
  for (const d of DB.docs) for (const h of (d.history || [])) if (/^Returned/i.test(h.action) && h.by === me.name) out.push({ at: h.at, decision: 'Returned', label: (DOCS[d.type] || { name: d.type }).name, no: d.no, company: d.company, comment: h.remarks || '', status: d.status, link: d.type === 'MR' ? `#/ersreq/${d.id}` : `#/doc/${d.type}/${d.id}` });
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const APX = { tab: 'wait', sel: new Set() };
ROUTES.approvals = function () {
  const me = curUser();
  if (APX.tab === 'mine') {
    const R = apMine();
    return pageHead('Requests to Approve', `Decisions taken by <b>${esc(me.name)}</b>.`) + apTabs(apWaiting().length, R.length) +
      `<div class="card">${dataTable('apmine', [{ l: 'Date', v: r => apLocal(r.at) }, { l: 'Decision', v: r => r.decision, html: r => badge(r.decision) }, { l: 'Company', k: 'company' }, { l: 'Type', k: 'label' }, { l: 'No.', k: 'no' }, { l: 'Your comment', k: 'comment' }, { l: 'Status now', v: r => r.status, html: r => badge(r.status) }], R, { link: r => r.link, title: 'Approved by me' })}</div>`;
  }
  const R = apWaiting(); for (const id of [...APX.sel]) if (!R.some(r => r.id === id && !r.over)) APX.sel.delete(id);
  const okRows = R.filter(r => r.id && !r.over);
  return pageHead('Requests to Approve', `Items waiting for a role held by <b>${esc(me.name)}</b> (${esc((me.roles || []).join(', '))}). Switch user at the top right to act as another approver.`) + apTabs(R.length, null) +
    `<div class="card"><div class="tbl-tools"><label class="small"><input type="checkbox" ${okRows.length && okRows.every(r => APX.sel.has(r.id)) ? 'checked' : ''} onchange="apSelAll(this.checked)"> Select all that can be approved together</label>
      <span class="muted small">${APX.sel.size} selected</span><button class="btn sm primary" ${APX.sel.size ? '' : 'disabled'} onclick="apBulk()">✔ Approve selected</button></div>
    <div class="tbl-wrap"><table class="grid"><thead><tr><th></th><th>Company</th><th>Type</th><th>No.</th><th>Party / Description</th><th class="num">Amount</th><th>Your step</th><th>Budget</th><th>Stock</th><th>Waiting since</th></tr></thead><tbody>
    ${R.length ? R.map(r => `<tr><td>${r.id ? (r.over ? '<span title="Over budget: open it and approve one by one">—</span>' : `<input type="checkbox" ${APX.sel.has(r.id) ? 'checked' : ''} onchange="apSel('${r.id}',this.checked)">`) : '<span class="small muted" title="Open to approve">open</span>'}</td>
      <td>${esc(r.company || '')}</td><td>${esc(r.label)}</td><td><a href="${r.link}">${esc(r.no)}</a></td><td class="small">${esc(String(r.party || '').slice(0, 80))}</td><td class="num">${r.amount !== '' && r.amount != null ? money(r.amount) : ''}</td><td class="small">${esc(r.role || '')}</td>
      <td>${r.over ? '<span class="badge s-overbudget">Over budget</span>' : ''}</td><td class="small">${esc(r.stock || '')}</td><td class="small">${esc(apLocal(r.since).slice(0, 10))}</td></tr>`).join('') : '<tr><td colspan="10" class="empty">Nothing is waiting for you.</td></tr>'}
    </tbody></table></div><p class="small muted" style="margin:6px 0 0">Over-budget documents and master data cards are approved one by one (open them). Approving an over-budget document asks for confirmation.</p></div>`;
};
const apTabs = (nw, nm) => `<div class="card" style="padding:8px 12px"><div class="segs"><button class="${APX.tab === 'wait' ? 'on' : ''}" onclick="APX.tab='wait';render()">Waiting for me (${nw})</button><button class="${APX.tab === 'mine' ? 'on' : ''}" onclick="APX.tab='mine';render()">Approved by me${nm != null ? ` (${nm})` : ''}</button></div></div>`;
function apSel(id, on) { on ? APX.sel.add(id) : APX.sel.delete(id); render(); }
function apSelAll(on) { APX.sel = new Set(on ? apWaiting().filter(r => r.id && !r.over).map(r => r.id) : []); render(); }
function apBulk() {
  const ids = [...APX.sel]; if (!ids.length) return;
  const docs = ids.map(id => DB.docs.find(d => d.id === id)).filter(Boolean);
  modal(`Approve ${docs.length} document(s)`, `<p class="small">${docs.map(d => `${esc(d.type)} ${esc(d.no)}`).join(', ')}</p><label class="fld w3"><span>Comment for all (optional)</span><textarea id="apb_c" rows="2"></textarea></label>`, async () => {
    const c = $('#apb_c').value.trim(); let n = 0;
    const ok = await commit(() => {
      for (const id of ids) { const d = DB.docs.find(x => x.id === id); if (!d) continue;
        if (!canApprove(d)) fail(`${d.type} ${d.no}: ${whyCannotApprove(d) || 'you cannot approve it at this step.'}`);
        if (apOverBudget(d)) fail(`${d.type} ${d.no} is over budget: open it and approve it on its own.`);
        approveStep(d, c ? `${c} (bulk)` : '(bulk approval)'); if (d.type === 'MR' && d.status === 'Approved') d.status = 'Supply Chain Review';
        if (d.history) ersHist(d, 'Approved', c || 'bulk approval'); audit(`Approved ${d.type} (bulk)`, d.no); n++; }
    }, `Bulk approval of ${ids.length} document(s)`, ids.length === 1 ? (DB.docs.find(d => d.id === ids[0]) || {}).no : '');
    if (ok !== false) { APX.sel.clear(); toast(`${n} document(s) approved.`); render(); } else return false;
  }, 'Approve');
}
/* one by one: "Approve anyway?" when over budget */
const _approveDoc_ap = approveDoc;
approveDoc = function () { const d = dbDoc(); if (d && apOverBudget(d) && !confirm(`${d.type} ${d.no} is over budget.\n\nApprove anyway?`)) return; return _approveDoc_ap(); };
const _ersAct_ap = ersAct;
ersAct = function (id, action, remarks) { const d = DB.docs.find(x => x.id === id); if (action === 'approve' && d && apOverBudget(d) && !confirm(`${d.no} is over budget.\n\nApprove anyway?`)) return; return _ersAct_ap(id, action, remarks); };
function apLocal(s) { if (!s) return ''; const x = new Date(s); return isNaN(x) || String(s).length <= 10 ? String(s) : `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`; }
