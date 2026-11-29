'use strict';
/* ============ Delegate an approval (v0.35, as in the Business Central workflow) ============
   · One request: whoever may approve the waiting step can "Delegate…" it to another active user with a reason;
     the step then waits for that person (the original approver no longer sees it). Kept on the step, in the
     document's history and in the Change Log.
   · Away from office: Home → Approval Delegations. A user (or the System Admin for anyone) names a substitute for a
     date range; during it the substitute can approve everything waiting for that user, by name or by role. The
     approval is recorded as the substitute's, "on behalf of" the original approver.
   The creator of a document can never approve it, also not as a substitute. */

const dlgActive = (on = today()) => (DB.delegations || []).filter(x => !x.cancelled && x.fromDate <= on && x.toDate >= on);
const _permMigrate_dlg = permMigrate;
permMigrate = function () { let ch = _permMigrate_dlg(); if (!DB.delegations) { DB.delegations = []; ch = true; } return ch; };
const dlgStep = o => o && (pendingStep(o) || (o.status === 'Pending review' && (o.approvals || []).find(a => a.status === 'Pending')));
/** the user this approval is delegated from, if the current user may act for someone on this step */
function dlgFor(o) {
  const st = dlgStep(o), me = curUser(); if (!st || !me || o.createdBy === me.id) return null;
  for (const d of dlgActive().filter(x => x.to === me.id)) {
    const from = DB.users.find(u => u.id === d.from); if (!from || from.id === o.createdBy) continue;
    if (st.userId ? st.userId === from.id : (from.roles || []).includes(st.role)) return { d, from };
  }
  return null;
}
const _canApprove_dlg = canApprove;
canApprove = function (o) { if (_canApprove_dlg(o)) return true; return !!dlgFor(o); };
const _approveStep_dlg = approveStep;
approveStep = function (o, c) {
  const via = !_canApprove_dlg(o) && dlgFor(o);
  _approveStep_dlg(o, via ? `${c ? c + ' · ' : ''}(on behalf of ${via.from.name}, delegation until ${via.d.toDate})` : c);
  if (via) { const s = (o.approvals || []).filter(a => a.status === 'Approved').slice(-1)[0]; if (s) s.onBehalfOf = via.from.name; }
};
const _rejectStep_dlg = rejectStep;
rejectStep = function (o, c) { const via = !_canApprove_dlg(o) && dlgFor(o); return _rejectStep_dlg(o, via ? `${c} (on behalf of ${via.from.name})` : c); };

/* ---------- delegate one request ---------- */
function dlgOne(kind, id) {
  const o = kind === 'MR' ? DB.docs.find(x => x.id === id) : dbDoc(); if (!o) return;
  const st = dlgStep(o), others = DB.users.filter(u => u.id !== curUser().id && u.id !== o.createdBy && (typeof userActive !== 'function' || userActive(u)));
  modal(`Delegate ${o.no}`, `<p class="small">Waiting for: <b>${esc(st ? st.role : '')}</b>. The person you choose approves or rejects this step instead; you will no longer see it.</p>
    <div class="form-grid"><label class="fld w3"><span>Delegate to *</span><select id="dl_to">${optionsHtml(others.map(u => [u.id, `${u.name}${(u.roles || []).length ? ' – ' + u.roles.join(', ') : ''}`]), '', true)}</select></label>
    <label class="fld w3"><span>Reason *</span><input id="dl_r" placeholder="e.g. on leave until 5 Dec; technical review needed"></label></div>`, async () => {
    const to = $('#dl_to').value, r = $('#dl_r').value.trim(); if (!to || !r) { toast('Choose the person and give the reason.', 'err'); return false; }
    const ok = await commit(() => {
      const x = kind === 'MR' ? DB.docs.find(y => y.id === id) : dbDoc(), s = dlgStep(x); if (!s || !canApprove(x)) fail('Only who may approve the waiting step can delegate it.');
      const u = DB.users.find(y => y.id === to); if (!u || u.id === x.createdBy) fail('The creator of the document cannot approve it.');
      s.delegatedFrom = { role: s.role, userId: s.userId || '', by: curUser().name, at: new Date().toISOString(), reason: r };
      s.userId = u.id; s.role = `${u.name} (delegated by ${curUser().name})`; delete s.alt;
      if (x.history) ersHist(x, 'Approval delegated', `${s.delegatedFrom.role} → ${u.name}: ${r}`);
      if (kind !== 'MR') ED = clone(x);
    }, `Approval delegated to ${(DB.users.find(y => y.id === to) || {}).name}: ${r}`, o.no);
    if (ok !== false) { toast('Delegated.'); render(); } else return false;
  }, 'Delegate');
}
const _extraButtons_dlg = extraButtons;
extraButtons = function (btn) { _extraButtons_dlg(btn); if (ED && ED.id && ED.status === 'Pending Approval' && canApprove(ED)) btn('Delegate…', "dlgOne('DOC')", 'ghost'); };
const _ersreq_dlg = ROUTES.ersreq;
ROUTES.ersreq = function (id) {
  const html = _ersreq_dlg.apply(this, arguments), d = DB.docs.find(x => x.id === id);
  return typeof html === 'string' && d && d.status === 'Pending Approval' && canApprove(d) ? html.replace('<div class="actions" style="margin-top:14px">', `<div class="actions" style="margin-top:14px"><button class="btn ghost" onclick="dlgOne('MR','${id}')">Delegate…</button>`) : html;
};

/* ---------- away from office ---------- */
route('delegations', () => {
  const me = curUser(), admin = isAdmin(), L = (DB.delegations || []).filter(x => admin || x.from === me.id || x.to === me.id).slice().reverse(), nm = id => (DB.users.find(u => u.id === id) || { name: id }).name;
  const st = x => x.cancelled ? 'Cancelled' : x.toDate < today() ? 'Ended' : x.fromDate > today() ? 'Planned' : 'Active';
  const users = DB.users.filter(u => typeof userActive !== 'function' || userActive(u));
  return pageHead('Approval Delegations', 'While someone is away, a substitute approves what waits for them (by name or by role). The approvals show "on behalf of".') +
    `<div class="card"><h3>New delegation</h3><div class="form-grid">
      <label class="fld w2"><span>Approvals of</span><select id="dg_from" ${admin ? '' : 'disabled'}>${optionsHtml(users.map(u => [u.id, u.name]), me.id, false)}</select></label>
      <label class="fld w2"><span>Go to (substitute) *</span><select id="dg_to">${optionsHtml(users.filter(u => u.id !== me.id || admin).map(u => [u.id, `${u.name}${(u.roles || []).length ? ' – ' + u.roles.join(', ') : ''}`]), '', true)}</select></label>
      <label class="fld"><span>From *</span><input type="date" id="dg_f" value="${today()}"></label><label class="fld"><span>To *</span><input type="date" id="dg_t"></label><label class="fld w3"><span>Reason</span><input id="dg_r" placeholder="e.g. vacation leave"></label></div>
      <div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn primary" onclick="dlgSave()">Save delegation</button></div></div>
    <div class="card">${dataTable('dlg', [{ l: 'Approvals of', v: r => nm(r.from) }, { l: 'Substitute', v: r => nm(r.to) }, { l: 'From', k: 'fromDate' }, { l: 'To', k: 'toDate' }, { l: 'Reason', k: 'reason' }, { l: 'Status', v: st, html: r => badge(st(r)) }, { l: 'Set by', k: 'by' },
      { l: '', html: r => !r.cancelled && r.toDate >= today() && (admin || r.from === me.id) ? `<button class="btn sm ghost" onclick="dlgCancel('${r.id}')">Cancel</button>` : '' }], L, { title: 'Approval delegations' })}</div>`;
});
async function dlgSave() {
  const v = { from: $('#dg_from').value, to: $('#dg_to').value, fromDate: $('#dg_f').value, toDate: $('#dg_t').value, reason: $('#dg_r').value.trim() };
  const ok = await commit(() => {
    if (!isAdmin() && v.from !== curUser().id) fail('You can only delegate your own approvals.');
    if (!v.to || !v.fromDate || !v.toDate) fail('Choose the substitute and the dates.');
    if (v.to === v.from) fail('Choose someone else as substitute.');
    if (v.toDate < v.fromDate) fail('"To" is before "From".');
    if ((DB.delegations || []).some(x => !x.cancelled && x.from === v.from && x.fromDate <= v.toDate && x.toDate >= v.fromDate)) fail('There is already a delegation for these dates. Cancel it first.');
    DB.delegations.push({ id: uid(), ...v, by: curUser().name, at: new Date().toISOString() });
  }, `Approval delegation: ${(DB.users.find(u => u.id === v.from) || {}).name} → ${(DB.users.find(u => u.id === v.to) || {}).name}, ${v.fromDate} to ${v.toDate}`, '');
  if (ok !== false) { toast('Delegation saved.'); render(); }
}
async function dlgCancel(id) {
  const ok = await commit(() => { const x = DB.delegations.find(y => y.id === id); if (!x) fail('Not found.'); if (!isAdmin() && x.from !== curUser().id) fail('Only the person who delegated (or the System Admin) can cancel it.'); x.cancelled = today(); }, 'Approval delegation cancelled', '');
  if (ok !== false) render();
}
(() => { const h = NAV.find(x => x[0] === 'Home'); if (h && !h[1].some(l => l[0] === '#/delegations')) { const i = h[1].findIndex(l => l[0] === '#/approvals'); h[1].splice(i + 1, 0, ['#/delegations', 'Approval Delegations']); } })();
