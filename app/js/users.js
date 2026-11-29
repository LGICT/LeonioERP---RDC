'use strict';
/* ============ Users: status, employee no. and deactivation (backlog: "Users: status, employee no. and deactivation") ============
   Each user has an employee no., a position and a status: Active, Inactive (left the company, long leave) or Locked
   (blocked for now; later also after failed logins). Only Active users can be chosen under "Acting as", act, approve
   or be picked as an approver. Their records and history stay: names on documents, approvals and the Change Log
   still show. A user who already appears in the history cannot be deleted, only deactivated.
   When someone is deactivated, their open approvals are handed to another person and their direct reports move to a
   new superior. Approval rules that name them fall back to the role of the step (or the next active superior up the
   line) until the rule is changed; the Approval Designer warns about it. Loaded after roles.js. */

const USR_STATUSES = ['Active', 'Inactive', 'Locked'];
const usrOf = u => typeof u === 'string' ? DB.users.find(x => x.id === u) : u;
const userActive = u => { const x = usrOf(u); return !!x && (!x.status || x.status === 'Active'); };
const activeUsers = () => DB.users.filter(userActive);

/* ---------- user card: fields and list columns ---------- */
(() => {
  const def = MASTERS.users, at = def.fields.findIndex(f => f.k === 'email');
  def.fields.splice(at < 0 ? def.fields.length : at, 0, { k: 'employeeNo', l: 'Employee No.' }, { k: 'position', l: 'Position / title', w: 'w2' });
  def.cols.splice(2, 0, { l: 'Employee No.', k: 'employeeNo' }, { l: 'Position', k: 'position' });
  def.cols.push({ l: 'Status', v: r => r.status || 'Active', html: r => badge(r.status || 'Active') });
  def.desc += ' Only Active users can act or approve. Someone who leaves is deactivated, not deleted, so their history stays.';
  const rt = def.fields.find(f => f.k === 'reportsTo');
  if (rt) Object.defineProperty(rt, 'opts', { configurable: true, get() { return [['', '']].concat(DB.users.filter(u => userActive(u)).map(u => [u.id, `${u.name} (${u.id})`])); } });
})();

/* ---------- inactive users cannot act ---------- */
const _can_usr = can;
can = function (area, act = 'view', user) { const u = user || curUser(); if (u && !userActive(u)) return false; return _can_usr(area, act, user); };
const _canApprove_usr = canApprove;
canApprove = function (o) { return userActive(curUser()) && _canApprove_usr(o); };
const _commitAsync_usr = commitAsync;
commitAsync = async function (fn, auditMsg, ref, opts) {
  const u = curUser(); if (u && !userActive(u)) { toast(`${u.name} is ${u.status.toLowerCase()} and cannot make changes. Choose another user under "Acting as".`, 'err'); return false; }
  return _commitAsync_usr(fn, auditMsg, ref, opts);
};
/* only active users under "Acting as"; never left acting as an inactive user */
function usrEnsureActive() {
  if (userActive(curUser()) || !activeUsers().length) return;
  const to = activeUsers().find(u => (u.roles || []).includes('System Admin')) || activeUsers()[0];
  S.userId = to.id;
}
const _renderTopbar_usr = renderTopbar;
renderTopbar = function () {
  usrEnsureActive();
  _renderTopbar_usr();
  const el = $('#usr'); if (el) el.innerHTML = optionsHtml(activeUsers().map(u => [u.id, u.name]), S.userId, false);
};
const _switchUser_usr = switchUser;
switchUser = function (v) {
  if (!userActive(v)) { toast(`${(usrOf(v) || { name: v }).name} is not active.`, 'err'); return render(); }
  _switchUser_usr(v);
};

/* ---------- approvers: skip inactive people ---------- */
const _resolveApprover_usr = resolveApprover;
resolveApprover = function (r, obj) {
  const t = r.approverType || 'Role', fallback = { role: r.role || 'Department Head', status: 'Pending' };
  const reqUser = usrOf(obj.requestedBy || obj.createdBy || obj.submittedBy) || {};
  if (t === 'Immediate superior') {   // the next active person up the line
    let u = usrOf(reqUser.reportsTo); const seen = new Set();
    while (u && !userActive(u) && !seen.has(u.id)) { seen.add(u.id); u = usrOf(u.reportsTo); }
    return u && userActive(u) && u.id !== reqUser.id ? { role: `${u.name} (immediate superior)`, userId: u.id, status: 'Pending' } : fallback;
  }
  if (t === 'Department head') {
    const dept = obj.dept || reqUser.department, u = DB.users.find(x => x.id !== reqUser.id && userActive(x) && (x.roles || []).includes('Department Head') && x.department && x.department === dept);
    return u ? { role: `${u.name} (head of ${dept})`, userId: u.id, status: 'Pending' } : fallback;
  }
  const st = _resolveApprover_usr(r, obj);
  return st.userId && !userActive(st.userId) ? fallback : st;
};
if (typeof apStep === 'function') {
  const _apStep_usr = apStep;
  apStep = function (r, obj) { const st = _apStep_usr(r, obj); if (st && st.alt && st.alt.userId && !userActive(st.alt.userId)) delete st.alt; return st; };
}
if (typeof apWarnHtml === 'function') {
  const _apWarnHtml_usr = apWarnHtml;
  apWarnHtml = function () {
    let html = _apWarnHtml_usr(); if (!AP.draft) return html;
    const w = [], nm = id => (usrOf(id) || { name: id }).name;
    AP.draft.forEach((r, i) => {
      const t = r.approverType || 'Role';
      if (t === 'Role' && r.role) { const us = DB.users.filter(u => (u.roles || []).includes(r.role)); if (us.length && !us.some(userActive)) w.push(`Step ${i + 1}: everyone with the role ${r.role} is inactive or locked.`); }
      if (t === 'Specific user' && r.userId && usrOf(r.userId) && !userActive(r.userId)) w.push(`Step ${i + 1}: ${nm(r.userId)} is ${usrOf(r.userId).status.toLowerCase()}; the role ${r.role || 'Department Head'} approves instead until you choose someone else.`);
      if (r.altType === 'Specific user' && r.altUserId && usrOf(r.altUserId) && !userActive(r.altUserId)) w.push(`Step ${i + 1}: the alternate ${nm(r.altUserId)} is ${usrOf(r.altUserId).status.toLowerCase()} and is skipped.`);
    });
    if (!w.length) return html;
    const li = w.map(x => `<li>${esc(x)}</li>`).join('');
    if (html.includes('</ul>')) return html.replace('</ul>', li + '</ul>');
    return html.replace('<p class="small" style="margin:0;color:var(--ok)">No problems found.</p>', `<ul class="small" style="margin:0;padding-left:18px">${li}</ul>`);
  };
}

/* ---------- what still points at a user ---------- */
function usrPendingSteps(id) {
  const out = [], open = o => ['Pending Approval', 'Pending review'].includes(o.status);
  const scan = (o, label, link) => { if (!open(o)) return; for (const a of (o.approvals || [])) if (a.status === 'Pending' && (a.userId === id || (a.alt && a.alt.userId === id))) out.push({ o, a, label, link }); };
  for (const d of DB.docs) scan(d, `${(DOCS[d.type] || { name: d.type }).name} ${d.no || ''}`, `#/doc/${d.type}/${d.id}`);
  for (const set of Object.values(DB.md || {})) for (const c of ['vendors', 'customers', 'items']) for (const r of ((set || {})[c] || [])) scan(r, `${MASTERS[c] ? MASTERS[c].single : c} ${r.no || ''}`, '');
  return out;
}
const usrRulesNaming = id => DB.approvalRules.filter(r => (r.approverType === 'Specific user' && r.userId === id) || (r.altType === 'Specific user' && r.altUserId === id));
function usrInHistory(u) {
  const id = u.id, by = o => [o.createdBy, o.submittedBy, o.requestedBy].includes(id) || (o.approvals || []).some(a => a.byId === id || a.userId === id) || (o.history || []).some(h => h.by === u.name);
  return DB.docs.some(by) || (DB.audit || []).some(a => a.user === u.name);
}
const usrActiveAdmins = () => activeUsers().filter(u => (u.roles || []).includes('System Admin'));

/* ---------- status card on the user page ---------- */
const _card_usr = ROUTES.card;
ROUTES.card = function (coll, key) {
  const html = _card_usr(coll, key);
  if (coll !== 'users' || key === 'new') return html;
  const u = usrOf(key); if (!u || typeof html !== 'string') return html;
  const st = u.status || 'Active', ed = masterCanEdit(MASTERS.users), pend = usrPendingSteps(u.id), reports = DB.users.filter(x => x.reportsTo === u.id), rules = usrRulesNaming(u.id);
  const hist = (u.statusHistory || []).slice().reverse();
  const card = `<div class="card"><div class="lines-head"><h3 style="margin:0">Status: ${badge(st)}</h3><div style="display:flex;gap:8px">${ed ? (st === 'Active'
      ? `<button class="btn sm danger ghost" onclick="usrStatus('${u.id}','Locked')">Lock</button><button class="btn sm danger" onclick="usrStatus('${u.id}','Inactive')">Deactivate</button>`
      : `<button class="btn sm primary" onclick="usrStatus('${u.id}','Active')">${st === 'Locked' ? 'Unlock' : 'Reactivate'}</button>`) : ''}</div></div>
    ${st !== 'Active' ? `<p class="small" style="margin:8px 0 0">${esc(st)} since ${esc(u.statusAt || '—')}${u.statusBy ? ` by ${esc(u.statusBy)}` : ''}. Reason: ${esc(u.statusReason || '—')}. ${esc(u.name)} cannot act, approve or be chosen as an approver; their history stays.</p>` : ''}
    <div class="kvlist" style="margin-top:8px"><div><span>Open approvals waiting for ${esc(u.name)}</span><b>${pend.length}</b></div><div><span>People who report to ${esc(u.name)}</span><b>${reports.length}</b></div><div><span>Approval rules naming ${esc(u.name)}</span><b>${rules.length}</b></div></div>
    ${hist.length ? `<table class="grid compact" style="margin-top:10px"><thead><tr><th>Date</th><th>Status</th><th>By</th><th>Reason</th></tr></thead><tbody>${hist.map(h => `<tr><td>${esc(h.at)}</td><td>${badge(h.status)}</td><td>${esc(h.by)}</td><td>${esc(h.reason || '')}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
  return html.replace(/(<div class="card"><div class="form-grid">)/, card + '$1');
};

function usrStatus(id, to) {
  const u = usrOf(id); if (!u) return;
  const pend = usrPendingSteps(id), reports = DB.users.filter(x => x.reportsTo === id), rules = usrRulesNaming(id);
  const others = activeUsers().filter(x => x.id !== id).map(x => [x.id, `${x.name}${(x.roles || []).length ? ' – ' + x.roles.join(', ') : ''}`]);
  const off = to !== 'Active';
  const body = off ? `<p class="small">${to === 'Inactive' ? 'For someone who left the company or is away for a long time.' : 'Blocks the user for now, for example while something is checked.'} ${esc(u.name)} can no longer act or approve. Nothing they did is changed or removed.</p>
      <div class="form-grid"><label class="fld w3"><span>Reason *</span><input id="us_reason" placeholder="${to === 'Inactive' ? 'e.g. resigned effective 30 Nov 2026' : 'e.g. under review by ICT'}"></label>
      ${pend.length ? `<label class="fld w3"><span>Hand ${pend.length} open approval(s) to *</span><select id="us_pend">${optionsHtml(others, '', true)}</select></label>` : ''}
      ${reports.length ? `<label class="fld w3"><span>Move ${reports.length} direct report(s) to</span><select id="us_rep">${optionsHtml(others, u.reportsTo && userActive(u.reportsTo) ? u.reportsTo : '', true)}</select></label>` : ''}</div>
      ${pend.length ? `<p class="small muted" style="margin:4px 0 0">${pend.slice(0, 8).map(p => esc(p.label.trim())).join(', ')}${pend.length > 8 ? ` and ${pend.length - 8} more` : ''}</p>` : ''}
      ${reports.length ? `<p class="small muted" style="margin:4px 0 0">Reports to ${esc(u.name)}: ${reports.map(x => esc(x.name)).join(', ')}. Left blank, their approvals go to the next active person up the line.</p>` : ''}
      ${rules.length ? `<div class="alertbox warn" style="margin-top:8px"><span>⚠</span><div><b>${rules.length} approval rule(s) name ${esc(u.name)}</b>Until you change them in the Approval Designer, the role of the step approves instead (an alternate is skipped).</div></div>` : ''}`
    : `<p class="small">${esc(u.name)} can act and approve again, with the roles on the card (${esc((u.roles || []).join(', ') || 'none')}).</p><div class="form-grid"><label class="fld w3"><span>Note</span><input id="us_reason"></label></div>`;
  modal(`${off ? (to === 'Inactive' ? 'Deactivate' : 'Lock') : (u.status === 'Locked' ? 'Unlock' : 'Reactivate')} ${u.name}`, body, async () => {
    const reason = $('#us_reason').value.trim(), pTo = $('#us_pend') ? $('#us_pend').value : '', rTo = $('#us_rep') ? $('#us_rep').value : '';
    if (off && !reason) { toast('Enter the reason.', 'err'); return false; }
    if (pend.length && !pTo) { toast('Choose who takes over the open approvals.', 'err'); return false; }
    const ok = await commit(() => {
      if (!masterCanEdit(MASTERS.users)) fail('Only the System Admin can change a user\'s status.');
      const x = usrOf(id), me = curUser();
      if (off && x.id === me.id) fail('You cannot deactivate or lock yourself. Ask another System Admin.');
      if (off && (x.roles || []).includes('System Admin') && usrActiveAdmins().filter(a => a.id !== x.id).length === 0) fail(`${x.name} is the last active System Admin. Give the role to someone else first.`);
      const now = today();
      x.status = to; x.statusAt = now; x.statusBy = me.name; x.statusReason = reason;
      (x.statusHistory = x.statusHistory || []).push({ at: now, status: to, by: me.name, reason });
      if (off && pTo) { const n = usrOf(pTo);
        for (const { o, a } of usrPendingSteps(id)) {
          if (a.userId === id) { a.userId = n.id; a.role = `${n.name} (instead of ${x.name})`; }
          if (a.alt && a.alt.userId === id) a.alt = { userId: n.id, name: n.name };
          if (o.history) ersHist(o, 'Approval handed over', `${x.name} → ${n.name} (${x.name} ${to.toLowerCase()})`);
        } }
      if (off && rTo) for (const r of DB.users) if (r.reportsTo === id) r.reportsTo = rTo;
    }, `User ${x0(u)} ${off ? (to === 'Inactive' ? 'deactivated' : 'locked') : 'reactivated'}${reason ? ': ' + reason : ''}${off && pTo ? `; open approvals to ${(usrOf(pTo) || {}).name}` : ''}${off && rTo ? `; direct reports to ${(usrOf(rTo) || {}).name}` : ''}`, id);
    if (ok !== false) { toast(`${u.name} is now ${to.toLowerCase()}.`); render(); } else return false;
  }, off ? (to === 'Inactive' ? 'Deactivate' : 'Lock') : (u.status === 'Locked' ? 'Unlock' : 'Reactivate'));
}
const x0 = u => `${u.name} (${u.id}${u.employeeNo ? ', emp. ' + u.employeeNo : ''})`;

/* ---------- saving and deleting users ---------- */
const _saveMaster_usr = saveMaster;
saveMaster = async function (coll, key) {
  if (coll === 'users') {
    const emp = (($('#m_employeeNo') || {}).value || '').trim(), id = key || (($('#m_id') || {}).value || '').trim();
    const dup = emp && DB.users.find(u => u.id !== id && String(u.employeeNo || '').trim().toLowerCase() === emp.toLowerCase());
    if (dup) return toast(`Employee No. ${emp} already belongs to ${dup.name} (${dup.id}).`, 'err');
  }
  return _saveMaster_usr(coll, key);   // a user without a status is Active
};
const _deleteMaster_usr = deleteMaster;
deleteMaster = async function (coll, key) {
  if (coll === 'users') {
    const u = usrOf(key);
    if (u && u.id === curUser().id) return toast('You cannot delete yourself.', 'err');
    if (u && usrInHistory(u)) return toast(`${u.name} appears on documents or in the Change Log and cannot be deleted. Use Deactivate instead, so the history stays.`, 'err');
    if (u && (usrPendingSteps(u.id).length || DB.users.some(x => x.reportsTo === u.id) || usrRulesNaming(u.id).length)) return toast(`${u.name} still has open approvals, direct reports or approval rules. Use Deactivate, which hands them over.`, 'err');
  }
  return _deleteMaster_usr(coll, key);
};
