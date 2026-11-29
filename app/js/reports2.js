'use strict';
/* ============ Reports and screens from the ERS review (v0.22) ============
   1. Change Log filters and details: filter the audit trail by user, area, action, date and text; open a record to see
      the full entry, the document it refers to, other changes to the same reference and (for changes made from v0.22)
      which fields changed from what to what.
   2. Request lists (My Requests, Requests to Process): search by request no., item, requester or purpose; date range;
      10 / 25 / 50 rows per page.
   3. Approver performance (Reports): per approver approved, returned, rejected and the average and slowest turnaround,
      for every document type; what is waiting for them now and for how long.
   4. Inventory status (Reports): stock per item and location against the item's reorder point (Item card), with what
      is on order and requested; below-minimum items first. Loaded after pages.js, ers.js and users.js. */

/* ---------- 1. Change Log ---------- */
/* what changed: records are compared before and after each saved change and the differences kept on the log entry */
let AUD_BEFORE = null;
const AUD_COLLS = { docs: 'id', users: 'id', approvalRules: 'id', companies: 'code' };
const audSnap = () => { const s = {}; for (const [c, k] of Object.entries(AUD_COLLS)) { const m = new Map(); for (const r of (DB[c] || [])) m.set(r[k], JSON.stringify(r)); s[c] = m; } s.settings = JSON.stringify(DB.settings || {}); return s; };
const audShort = v => { if (v === undefined || v === null || v === '') return '—'; const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 140 ? s.slice(0, 137) + '…' : s; };
function audDiff(before) {
  const out = [], SKIP = new Set(['history', 'updatedAt']);
  for (const [c, k] of Object.entries(AUD_COLLS)) {
    const B = before[c], seen = new Set();
    for (const r of (DB[c] || [])) {
      const id = r[k]; seen.add(id); const was = B.get(id), now = JSON.stringify(r); if (was === now) continue;
      const label = c === 'docs' ? `${r.type} ${r.no || '(draft)'}` : c === 'users' ? `User ${r.name}` : c === 'companies' ? `Company ${id}` : `Approval rule ${r.docType || ''} step ${r.seq || ''}`;
      if (!was) { out.push({ rec: label, field: '(new record)', from: '', to: '' }); continue; }
      const o = JSON.parse(was), keys = new Set([...Object.keys(o), ...Object.keys(r)]);
      for (const f of keys) if (!SKIP.has(f) && JSON.stringify(o[f]) !== JSON.stringify(r[f]) && audShort(o[f]) !== audShort(r[f])) out.push({ rec: label, field: f, from: audShort(o[f]), to: audShort(r[f]) });
    }
    for (const id of B.keys()) if (!seen.has(id)) out.push({ rec: `${c === 'docs' ? 'Document' : c} ${id}`, field: '(deleted)', from: '', to: '' });
  }
  if (before.settings !== JSON.stringify(DB.settings || {})) { const o = JSON.parse(before.settings), n = DB.settings || {}; for (const f of new Set([...Object.keys(o), ...Object.keys(n)])) if (JSON.stringify(o[f]) !== JSON.stringify(n[f])) out.push({ rec: 'Settings', field: f, from: audShort(o[f]), to: audShort(n[f]) }); }
  return out.slice(0, 60);
}
const _commitAsync_aud = commitAsync;
commitAsync = async function (fn, auditMsg, ref, opts) {
  const outer = AUD_BEFORE; if (auditMsg && !outer) { try { AUD_BEFORE = audSnap(); } catch (e) { AUD_BEFORE = null; } }
  try { return await _commitAsync_aud(fn, auditMsg, ref, opts); } finally { if (!outer) AUD_BEFORE = null; }
};
const _audit_aud = audit;
audit = function (msg, ref) {
  _audit_aud(msg, ref);
  if (AUD_BEFORE) { try { const ch = audDiff(AUD_BEFORE); if (ch.length) DB.audit[DB.audit.length - 1].changes = ch; } catch (e) { } }
};

const AUD_AREAS = [['Requests', /material request|purchase requisition|request/i], ['Purchasing', /purchase (order|quote|invoice|credit)|\bPO\b|RFQ|quote|QAR|award|receipt/i], ['Payables & payments', /payment|vendor ledger|apply/i],
  ['Sales', /sales|NOSPA|contract|customer|deposit/i], ['Treasury & bank', /bank|cash|check|statement|treasury|petty/i], ['Inventory & warehouse', /item|inventory|stock|transfer|warehouse|release|issu|count/i],
  ['Accounting', /journal|G\/L|account|posting|depreciation|fixed asset|budget|period/i], ['Users, roles & approvals', /user|role|permission|approval rule|approval designer|company modules/i],
  ['Master data & setup', /vendor|import|master|setup|settings|series|BIR|company/i]];
AUD_AREAS.unshift(AUD_AREAS.splice(AUD_AREAS.findIndex(x => x[0] === 'Users, roles & approvals'), 1)[0]);   // "company modules … receipts" is about users and setup, not purchasing
const AUD_ACTS = [['Sent for approval', /^(sent .*approval|submitted)/i], ['Created', /^(created|added|new|started)/i], ['Modified', /^(modified|changed|updated|saved|edited|renamed|gave|set )/i], ['Deleted / cancelled', /delet|cancel|void|removed|revert/i],
  ['Approved', /approv|award/i], ['Rejected / returned', /reject|return|declin/i], ['Posted', /post/i], ['Imported', /import/i]];
const AUD_TYPE_AREA = { PR: 'Requests', MR: 'Requests', MRF: 'Requests', PQ: 'Purchasing', PO: 'Purchasing', RR: 'Purchasing', PI: 'Purchasing', PRET: 'Purchasing', RFQ: 'Purchasing', ASR: 'Purchasing', PAY: 'Payables & payments',
  SI: 'Sales', SCM: 'Sales', SO: 'Sales', NOSPA: 'Sales', CR: 'Sales', GJ: 'Accounting', DEP: 'Accounting', FAD: 'Accounting', IJ: 'Inventory & warehouse', PC: 'Inventory & warehouse', TO: 'Inventory & warehouse', BREC: 'Treasury & bank' };
let AUD_REFS = { n: -1, m: null };
const audRefType = ref => { if (AUD_REFS.n !== DB.docs.length) AUD_REFS = { n: DB.docs.length, m: new Map(DB.docs.map(d => [d.no, d.type])) }; return AUD_REFS.m.get(ref); };
const audArea = a => {
  if (/vendor portal/i.test(a.msg)) return 'Purchasing';
  const t = (a.msg.match(/\b(PRET|NOSPA|BREC|PR|MR|PQ|PO|RR|PI|PAY|SI|SCM|SO|CR|GJ|DEP|FAD|IJ|PC|TO|RFQ|ASR)\b/) || [])[1] || audRefType(a.ref);
  if (t && AUD_TYPE_AREA[t] && /^(Approved|Rejected|Sent|Posted|Saved|Started|Created|Modified|Deleted|Cancelled)\b/.test(a.msg)) return AUD_TYPE_AREA[t];
  return (AUD_AREAS.find(([, re]) => re.test(a.msg)) || [t && AUD_TYPE_AREA[t] || 'Other'])[0];
};
const audAct = a => (AUD_ACTS.find(([, re]) => re.test(a.msg)) || ['Other'])[0];
const AUDF = { user: '', area: '', act: '', from: '', to: '', q: '', per: 50, page: 0 };
REPORTS.audit = function () {
  const all = DB.audit.filter(a => RF.company === 'ALL' || a.company === RF.company);
  const rows = all.filter(a => (!AUDF.user || a.user === AUDF.user) && (!AUDF.area || audArea(a) === AUDF.area) && (!AUDF.act || audAct(a) === AUDF.act) && (!AUDF.from || a.ts.slice(0, 10) >= AUDF.from) && (!AUDF.to || a.ts.slice(0, 10) <= AUDF.to)
    && (!AUDF.q || `${a.msg} ${a.ref} ${a.user}`.toLowerCase().includes(AUDF.q.toLowerCase()))).slice().reverse();
  const users = [...new Set(all.map(a => a.user))].sort(), pages = Math.max(1, Math.ceil(rows.length / AUDF.per)); if (AUDF.page >= pages) AUDF.page = pages - 1;
  const shown = rows.slice(AUDF.page * AUDF.per, (AUDF.page + 1) * AUDF.per);
  const sel = (id, opts, v, blank) => `<select id="${id}">${optionsHtml(opts, v, false).replace(/^/, `<option value="">${blank}</option>`)}</select>`;
  return pageHead('Change Log (Audit Trail)', 'Every save, approval, rejection, posting and import. Click a line for the details. Changes saved from v0.22 also show which fields changed.') + filterBar({}) +
    `<div class="card filters"><div class="form-grid">
      <label class="fld"><span>User</span>${sel('au_user', users.map(u => [u, u]), AUDF.user, 'All users')}</label>
      <label class="fld"><span>Area</span>${sel('au_area', AUD_AREAS.map(([l]) => [l, l]).concat([['Other', 'Other']]), AUDF.area, 'All areas')}</label>
      <label class="fld"><span>Action</span>${sel('au_act', AUD_ACTS.map(([l]) => [l, l]).concat([['Other', 'Other']]), AUDF.act, 'All actions')}</label>
      <label class="fld"><span>From</span><input type="date" id="au_from" value="${esc(AUDF.from)}"></label><label class="fld"><span>To</span><input type="date" id="au_to" value="${esc(AUDF.to)}"></label>
      <label class="fld w2"><span>Text (action, reference, user)</span><input id="au_q" value="${esc(AUDF.q)}" onkeydown="if(event.key==='Enter')audApply()"></label>
      <div style="display:flex;gap:8px;align-items:end"><button class="btn primary" onclick="audApply()">Filter</button><button class="btn ghost" onclick="Object.assign(AUDF,{user:'',area:'',act:'',from:'',to:'',q:'',page:0});render()">Clear</button></div></div></div>
    <div class="card"><div class="tbl-tools"><span class="muted small">${rows.length} of ${all.length} record(s)</span>${pagerHtml(AUDF, pages, 'AUDF')}<button class="btn sm ghost" onclick="audExport()">⬇ Excel (CSV)</button></div>
    <div class="tbl-wrap"><table class="grid"><thead><tr><th>Date &amp; Time</th><th>User</th><th>Company</th><th>Area</th><th>Action</th><th>Reference</th><th></th></tr></thead><tbody>
    ${shown.length ? shown.map(a => `<tr class="link" onclick="audOpen('${a.id}')"><td style="white-space:nowrap">${esc(a.ts.slice(0, 19).replace('T', ' '))}</td><td>${esc(a.user)}</td><td>${esc(a.company || '')}</td><td class="small">${esc(audArea(a))}</td><td>${esc(a.msg)}</td><td>${esc(a.ref || '')}</td><td class="small muted">${(a.changes || []).length ? `${a.changes.length} field(s)` : ''}</td></tr>`).join('') : '<tr><td colspan="7" class="empty">No records match.</td></tr>'}
    </tbody></table></div></div>`;
};
function audApply() { Object.assign(AUDF, { user: $('#au_user').value, area: $('#au_area').value, act: $('#au_act').value, from: $('#au_from').value, to: $('#au_to').value, q: $('#au_q').value.trim(), page: 0 }); render(); }
function audExport() {
  const rows = DB.audit.filter(a => (RF.company === 'ALL' || a.company === RF.company) && (!AUDF.user || a.user === AUDF.user) && (!AUDF.area || audArea(a) === AUDF.area) && (!AUDF.act || audAct(a) === AUDF.act) && (!AUDF.from || a.ts.slice(0, 10) >= AUDF.from) && (!AUDF.to || a.ts.slice(0, 10) <= AUDF.to) && (!AUDF.q || `${a.msg} ${a.ref} ${a.user}`.toLowerCase().includes(AUDF.q.toLowerCase()))).slice().reverse();
  TABLES['audit-x'] = { title: 'Change_Log', rows, cols: [{ l: 'Date & Time', v: r => r.ts.slice(0, 19).replace('T', ' ') }, { l: 'User', k: 'user' }, { l: 'Company', k: 'company' }, { l: 'Area', v: audArea }, { l: 'Action', k: 'msg' }, { l: 'Reference', k: 'ref' }, { l: 'Changes', v: r => (r.changes || []).map(c => `${c.rec}: ${c.field} ${c.from} → ${c.to}`).join(' | ') }] };
  exportCSV('audit-x');
}
function audOpen(id) {
  const a = DB.audit.find(x => x.id === id); if (!a) return;
  const doc = a.ref && DB.docs.find(d => d.no === a.ref && (!a.company || d.company === a.company)), u = DB.users.find(x => x.name === a.user);
  const same = a.ref ? DB.audit.filter(x => x.ref === a.ref && x.id !== a.id).slice(-15).reverse() : [];
  modal('Change Log entry', `<div class="kvlist"><div><span>Date &amp; time</span><b>${esc(new Date(a.ts).toLocaleString('en-PH'))}</b></div><div><span>User</span><b>${esc(a.user)}${u ? ` (${esc(u.id)}${u.employeeNo ? ', emp. ' + esc(u.employeeNo) : ''})` : ''}</b></div>
      <div><span>Company</span><b>${esc(a.company || '—')}</b></div><div><span>Area / action</span><b>${esc(audArea(a))} · ${esc(audAct(a))}</b></div><div><span>What</span><b>${esc(a.msg)}</b></div>
      <div><span>Reference</span><b>${doc ? `<a href="#/doc/${doc.type}/${doc.id}" onclick="closeModal()">${esc(a.ref)}</a> (${esc((DOCS[doc.type] || { name: doc.type }).name)}, now ${esc(doc.status || '')})` : esc(a.ref || '—')}</b></div></div>
    ${(a.changes || []).length ? `<h4 style="margin:12px 0 4px">Fields changed</h4><div class="tbl-wrap"><table class="grid compact"><thead><tr><th>Record</th><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${a.changes.map(c => `<tr><td class="small">${esc(c.rec)}</td><td>${esc(c.field)}</td><td class="small">${esc(c.from)}</td><td class="small">${esc(c.to)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="small muted" style="margin:10px 0 0">Field-level details are kept for changes saved from v0.22 on.</p>'}
    ${same.length ? `<h4 style="margin:12px 0 4px">Other changes to ${esc(a.ref)}</h4><table class="grid compact"><tbody>${same.map(x => `<tr class="link" onclick="audOpen('${x.id}')"><td style="white-space:nowrap">${esc(x.ts.slice(0, 16).replace('T', ' '))}</td><td>${esc(x.user)}</td><td>${esc(x.msg)}</td></tr>`).join('')}</tbody></table>` : ''}`, null, 'Close', true);
}

/* ---------- shared pager ---------- */
function pagerHtml(st, pages, name) {
  return `<span style="display:inline-flex;gap:6px;align-items:center" class="small">Rows <select onchange="${name}.per=+this.value;${name}.page=0;render()">${[10, 25, 50, 100].map(n => `<option ${st.per === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="btn sm ghost" ${st.page <= 0 ? 'disabled' : ''} onclick="${name}.page--;render()">‹</button> Page ${st.page + 1} of ${pages} <button class="btn sm ghost" ${st.page >= pages - 1 ? 'disabled' : ''} onclick="${name}.page++;render()">›</button></span>`;
}

/* ---------- 2. Request lists: search, date range, pages ---------- */
const ERSL = { q: '', from: '', to: '', per: 25, page: 0, key: '' };
const _ersTable_l = ersTable;
ersTable = function (rows, empty) {
  const key = location.hash.split('?')[0]; if (ERSL.key !== key) Object.assign(ERSL, { key, page: 0 });
  const q = ERSL.q.toLowerCase();
  const hit = d => !q || [d.no, d.purpose, d.dept, ersUser(d.requestedBy || d.createdBy).name, ...(d.lines || []).flatMap(l => [l.item, l.no, l.description, (itemOf(l.item || l.no, d.company) || {}).description])].filter(Boolean).join(' ').toLowerCase().includes(q);
  const f = rows.filter(d => hit(d) && (!ERSL.from || (d.date || '') >= ERSL.from) && (!ERSL.to || (d.date || '') <= ERSL.to));
  const pages = Math.max(1, Math.ceil(f.length / ERSL.per)); if (ERSL.page >= pages) ERSL.page = pages - 1;
  const tools = `<div class="tbl-tools" style="flex-wrap:wrap;gap:8px"><input class="search" id="ersl_q" placeholder="Search request no., item, requester, purpose…" value="${esc(ERSL.q)}" onkeydown="if(event.key==='Enter')erslApply()">
    <label class="small">From <input type="date" id="ersl_from" value="${esc(ERSL.from)}"></label><label class="small">To <input type="date" id="ersl_to" value="${esc(ERSL.to)}"></label>
    <button class="btn sm" onclick="erslApply()">Filter</button>${ERSL.q || ERSL.from || ERSL.to ? '<button class="btn sm ghost" onclick="Object.assign(ERSL,{q:\'\',from:\'\',to:\'\',page:0});render()">Clear</button>' : ''}
    <span class="muted small">${f.length} of ${rows.length}</span>${pagerHtml(ERSL, pages, 'ERSL')}</div>`;
  return tools + _ersTable_l(f.slice(ERSL.page * ERSL.per, (ERSL.page + 1) * ERSL.per), rows.length && !f.length ? 'No request matches the search.' : empty);
};
function erslApply() { Object.assign(ERSL, { q: $('#ersl_q').value.trim(), from: $('#ersl_from').value, to: $('#ersl_to').value, page: 0 }); render(); }

/* ---------- 3. Approver performance ---------- */
const hoursBetween = (a, b) => (new Date(b) - new Date(a)) / 3600000;
const fmtHrs = h => h == null || isNaN(h) ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${(Math.round(h * 10) / 10).toLocaleString('en-PH')} h` : `${(Math.round(h / 24 * 10) / 10).toLocaleString('en-PH')} days`;
function apPerfData(co, from, to, type) {
  const acts = [], waiting = [];
  const docs = DB.docs.filter(d => (co === 'ALL' || d.company === co) && (!type || d.type === type));
  for (const d of docs) {
    const ap = d.approvals || []; let prev = d.submittedAt || d.createdAt || '';
    for (const s of ap) {
      if (['Approved', 'Rejected'].includes(s.status) && !s.auto && s.at) {
        const day = s.at.slice(0, 10);
        if (day >= from && day <= to) acts.push({ who: s.by || '?', whoId: s.byId || '', act: s.status, type: d.type, no: d.no, id: d.id, at: s.at, hrs: prev ? Math.max(0, hoursBetween(prev, s.at)) : null });
        prev = s.at;
      } else if (s.status === 'Pending' && ['Pending Approval', 'Pending review'].includes(d.status)) { waiting.push({ who: s.userId ? ((DB.users.find(u => u.id === s.userId) || {}).name || s.role) : s.role, role: !s.userId, type: d.type, no: d.no, id: d.id, since: prev, hrs: prev ? hoursBetween(prev, new Date().toISOString()) : null }); break; }
    }
    /* returns are kept in the history (the chain is rebuilt when the request is sent again) */
    const H = d.history || []; let sent = d.createdAt || '';
    for (const h of H) { if (/^(Submitted|Resubmitted)/.test(h.action)) sent = h.at; if (/^Returned/i.test(h.action) && h.at && h.at.slice(0, 10) >= from && h.at.slice(0, 10) <= to) acts.push({ who: h.by || '?', act: 'Returned', type: d.type, no: d.no, id: d.id, at: h.at, hrs: sent ? Math.max(0, hoursBetween(sent, h.at)) : null }); }
  }
  const by = new Map();
  for (const a of acts) { const k = a.who; const r = by.get(k) || { who: k, Approved: 0, Rejected: 0, Returned: 0, hrs: [], types: new Set(), slow: null }; r[a.act]++; if (a.hrs != null) r.hrs.push(a.hrs); r.types.add(a.type); if (a.hrs != null && (!r.slow || a.hrs > r.slow.hrs)) r.slow = a; by.set(k, r); }
  const wait = new Map(); for (const w of waiting) { const r = wait.get(w.who) || { who: w.who, role: w.role, n: 0, oldest: null }; r.n++; if (w.hrs != null && (!r.oldest || w.hrs > r.oldest.hrs)) r.oldest = w; wait.set(w.who, r); }
  return { acts, rows: [...by.values()].map(r => ({ ...r, total: r.Approved + r.Rejected + r.Returned, avg: r.hrs.length ? sum(r.hrs, x => x) / r.hrs.length : null, med: r.hrs.length ? r.hrs.slice().sort((a, b) => a - b)[Math.floor(r.hrs.length / 2)] : null })).sort((a, b) => b.total - a.total), wait: [...wait.values()].sort((a, b) => (b.oldest ? b.oldest.hrs : 0) - (a.oldest ? a.oldest.hrs : 0)) };
}
const APF = { type: '' };
REPORTS.approvers = function () {
  const P = apPerfData(RF.company, RF.from, RF.to, APF.type), types = [...new Set(DB.docs.filter(d => (d.approvals || []).length).map(d => d.type))].sort();
  return pageHead('Approver Performance', 'Per approver: what they approved, returned and rejected in the period, and how long documents waited for them (from the previous step or from sending). Automatic steps are not counted.') + filterBar({ from: 1, to: 1 }) +
    `<div class="card filters"><div class="form-grid"><label class="fld"><span>Document type</span><select onchange="APF.type=this.value;render()">${optionsHtml(types.map(t => [t, `${t} – ${(DOCS[t] || { name: t }).name}`]), APF.type, false).replace(/^/, '<option value="">All documents</option>')}</select></label></div></div>
    <div class="card"><h3>Decisions in the period</h3>${dataTable('apperf', [{ l: 'Approver', k: 'who' }, { l: 'Approved', k: 'Approved', num: 1 }, { l: 'Returned', k: 'Returned', num: 1 }, { l: 'Rejected', k: 'Rejected', num: 1 }, { l: 'Total', k: 'total', num: 1 },
      { l: 'Average time', v: r => fmtHrs(r.avg) }, { l: 'Median time', v: r => fmtHrs(r.med) }, { l: 'Slowest', v: r => r.slow ? `${fmtHrs(r.slow.hrs)} (${r.slow.no})` : '—' }, { l: 'Documents', v: r => [...r.types].join(', ') }], P.rows, { title: 'Approver performance' })}</div>
    <div class="card"><h3>Waiting now</h3>${dataTable('apwait', [{ l: 'Waiting for', v: r => r.who + (r.role ? ' (role)' : '') }, { l: 'Documents', k: 'n', num: 1 }, { l: 'Oldest waiting', v: r => r.oldest ? `${fmtHrs(r.oldest.hrs)} – ${r.oldest.type} ${r.oldest.no}` : '—' }], P.wait, { title: 'Approvals waiting' })}</div>
    <div class="card"><h3>Every decision (${P.acts.length})</h3>${dataTable('apacts', [{ l: 'Date', v: r => r.at.slice(0, 16).replace('T', ' ') }, { l: 'Approver', k: 'who' }, { l: 'Decision', html: r => badge(r.act) }, { l: 'Document', v: r => `${r.type} ${r.no}` }, { l: 'Time taken', v: r => fmtHrs(r.hrs) }], P.acts.slice().sort((a, b) => b.at.localeCompare(a.at)), { title: 'Approval decisions', link: r => r.type === 'MR' ? `#/ersreq/${r.id}` : `#/doc/${r.type}/${r.id}` })}</div>`;
};

/* ---------- 4. Inventory status ---------- */
const INVS = { loc: '', st: '' };
function invStatusRows(co) {
  const items = M(co).items.filter(i => (i.type || 'Inventory') === 'Inventory'), byKey = new Map();
  for (const e of DB.itemLedger.filter(e => e.company === co)) { const k = e.item + '|' + e.location; byKey.set(k, r4((byKey.get(k) || 0) + num(e.qty))); }
  /* open quantities per item and location (PO / MR header location) and per item */
  const onOrder = new Map(), requested = new Map(), add = (m, k, q) => m.set(k, r4((m.get(k) || 0) + q));
  for (const d of DB.docs.filter(d => d.company === co && d.type === 'PO' && !['Draft', 'Cancelled', 'Rejected', 'Received', 'Closed'].includes(d.status)))
    for (const l of d.lines || []) if (l.type !== 'G/L Account' && l.no) { const q = Math.max(0, num(l.qty) - num(l.qtyReceived)); add(onOrder, l.no, q); add(onOrder, l.no + '|' + (d.location || ''), q); }
  for (const d of DB.docs.filter(d => d.company === co && d.type === 'MR' && !['Draft', 'Released', 'Rejected', 'Cancelled', 'Closed'].includes(d.status)))
    for (const l of d.lines || []) { const no = l.item || l.no; if (no) { const q = Math.max(0, num(l.qty) - num(l.issuedQty)); add(requested, no, q); add(requested, no + '|' + (d.location || ''), q); } }
  const levels = typeof stockLevelsFor === 'function' ? stockLevelsFor(co) : new Map();
  const out = [], stOf = (q, min) => !min ? 'No minimum set' : q < min ? 'Below minimum' : q < min * 1.2 ? 'Near minimum' : 'OK';
  for (const it of items) {
    const locs = [...new Set([...byKey.keys()].filter(k => k.startsWith(it.no + '|')).map(k => k.split('|')[1]).concat([...levels.keys()].filter(k => k.startsWith(it.no + '|')).map(k => k.split('|')[1])))];
    const total = r4(sum(locs, l => byKey.get(it.no + '|' + l) || 0)), itemMin = num(it.reorderPoint);
    if (!locs.length && !itemMin && !onOrder.get(it.no) && !requested.get(it.no)) continue;
    for (const l of (locs.length ? locs : [''])) {
      const lv = levels.get(it.no + '|' + l), here = l ? (byKey.get(it.no + '|' + l) || 0) : 0;
      if (lv) { const oo = onOrder.get(it.no + '|' + l) || 0; out.push({ item: it.no, desc: it.description || '', uom: it.uom || '', loc: l, qty: here, total, min: num(lv.min), scope: 'location', short: r4(Math.max(0, num(lv.min) - here)), onOrder: oo, requested: requested.get(it.no + '|' + l) || 0,
        suggest: here < num(lv.min) ? r4(num(lv.reorderQty) || Math.max(0, num(lv.min) - here - oo)) : 0, vendor: lv.vendor || '', st: stOf(here, num(lv.min)) }); }
      else out.push({ item: it.no, desc: it.description || '', uom: it.uom || '', loc: l, qty: here, total, min: itemMin, scope: itemMin ? 'company' : '', short: itemMin ? r4(Math.max(0, itemMin - total)) : 0, onOrder: onOrder.get(it.no) || 0, requested: requested.get(it.no) || 0,
        suggest: itemMin && total < itemMin ? r4(Math.max(0, itemMin - total - (onOrder.get(it.no) || 0))) : 0, vendor: '', st: stOf(total, itemMin) });
    }
  }
  const rank = { 'Below minimum': 0, 'Near minimum': 1, 'OK': 2, 'No minimum set': 3 };
  return out.sort((a, b) => rank[a.st] - rank[b.st] || a.item.localeCompare(b.item) || a.loc.localeCompare(b.loc));
}
REPORTS.invstatus = function () {
  const co = RF.company === 'ALL' ? S.company : RF.company, all = invStatusRows(co), locs = [...new Set(all.map(r => r.loc).filter(Boolean))].sort();
  const rows = all.filter(r => (!INVS.loc || r.loc === INVS.loc) && (!INVS.st || r.st === INVS.st)), n = s => new Set(all.filter(r => r.st === s).map(r => r.item)).size;
  return pageHead('Inventory Status', `Stock of ${esc(companyName(co))} against the minimum: per location where one is set under <a href="#/list/stockLevels">Stock Levels</a> (stock at that location), otherwise the Reorder Point on the item card (total of all locations). Below-minimum first.`, '<a class="btn" href="#/list/stockLevels">Stock Levels</a>') + filterBar({}) +
    `<div class="tiles">${[['Below minimum', 'bad'], ['Near minimum', ''], ['OK', ''], ['No minimum set', '']].map(([s]) => `<a class="tile" href="#/report/invstatus" onclick="INVS.st=INVS.st==='${s}'?'':'${s}';render();return false" style="${INVS.st === s ? 'outline:2px solid var(--primary)' : ''}"><span>${s}</span><b>${n(s)}</b><small>items</small></a>`).join('')}</div>
    <div class="card filters"><div class="form-grid"><label class="fld"><span>Location</span><select onchange="INVS.loc=this.value;render()">${optionsHtml(locs.map(l => [l, l]), INVS.loc, false).replace(/^/, '<option value="">All locations</option>')}</select></label>
      <label class="fld"><span>Status</span><select onchange="INVS.st=this.value;render()">${optionsHtml(['Below minimum', 'Near minimum', 'OK', 'No minimum set'].map(s => [s, s]), INVS.st, false).replace(/^/, '<option value="">All</option>')}</select></label></div></div>
    <div class="card">${dataTable('invstatus', [{ l: 'Item No.', k: 'item' }, { l: 'Description', k: 'desc' }, { l: 'Location', k: 'loc' }, { l: 'On hand here', k: 'qty', f: 'qty' }, { l: 'Total on hand', k: 'total', f: 'qty' }, { l: 'UoM', k: 'uom' },
      { l: 'Minimum', v: r => r.min || '', num: 1 }, { l: 'Applies to', v: r => r.scope === 'location' ? 'this location' : r.scope === 'company' ? 'all locations' : '' }, { l: 'Short by', v: r => r.short || '', num: 1 }, { l: 'On order (PO)', v: r => r.onOrder || '', num: 1 }, { l: 'Requested (open MR)', v: r => r.requested || '', num: 1 },
      { l: 'Suggested order', v: r => r.suggest || '', num: 1 }, { l: 'Preferred vendor', v: r => r.vendor ? `${r.vendor} ${(vendorOf(r.vendor, co) || {}).name || ''}` : '' }, { l: 'Status', v: r => r.st, html: r => badge(r.st) }], rows,
      { title: 'Inventory status', link: r => `#/card/items/${encodeURIComponent(r.item)}` })}</div>
    <p class="small muted">"Near minimum" = less than 20% above the minimum. On order = open purchase orders not yet received; Requested = open material requests not yet released (per location where the minimum is per location). Suggested order = the reorder quantity on the stock level, else what brings the stock back to the minimum after what is on order.</p>`;
};

/* menu */
(() => {
  const g = NAV.find(x => x[0] === 'Reports'); if (!g) return;
  const i = g[1].findIndex(l => l[0] === '#/report/audit');
  if (!g[1].some(l => l[0] === '#/report/approvers')) g[1].splice(i < 0 ? g[1].length : i, 0, ['#/report/approvers', 'Approver Performance']);
  const inv = NAV.find(x => x[0] === 'Inventory'); if (inv && !inv[1].some(l => l[0] === '#/report/invstatus')) { const j = inv[1].findIndex(l => l[0] === '#/report/inv'); inv[1].splice(j < 0 ? inv[1].length : j + 1, 0, ['#/report/invstatus', 'Inventory Status']); }
})();
