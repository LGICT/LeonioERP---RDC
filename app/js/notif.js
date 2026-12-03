'use strict';
/* ============ Notifications (v0.41, as in ERS) ============
   A bell at the top with the number of unread notifications for the user acting now. The notifications are worked
   out from the documents (nothing extra to keep up to date):
   · Approvals – a document waiting for your approval (also as substitute).
   · My requests – a decision on something you created or requested: approved, rejected, returned, released,
     delegated, follow-ups by Supply Chain.
   · Payments – a cash advance of yours past its liquidation date; a Request for Payment of yours made into a payment.
   · Inventory – items below minimum stock (for those who may see items).
   · Delegations – someone's approvals delegated to you, now or soon.
   Each can be marked read; read marks and the per-user choice of categories are kept per user. Home → Notifications
   lists them all with filters. Today's notifications stay inside the ERP: e-mail needs the server and a mail account. */

const NT_CATS = [['approvals', 'Approvals waiting for me'], ['decisions', 'Decisions on my requests'], ['payments', 'Payments and cash advances'], ['inventory', 'Low stock'], ['delegations', 'Delegations to me']];
const NT = { cat: '', unread: false };
const ntPrefs = uid_ => Object.assign(Object.fromEntries(NT_CATS.map(([k]) => [k, true])), (((DB.notif || {}).prefs || {})[uid_]) || {});
const ntRead = uid_ => (((DB.notif || {}).read || {})[uid_]) || {};
function ntList() {
  const me = curUser(), out = [], since = addDays(today(), -30), P = ntPrefs(me.id);
  const link = d => d.type === 'MR' ? `#/ersreq/${d.id}` : d.type === 'NOSPA' ? `#/nospa/${d.id}` : `#/doc/${d.type}/${d.id}`;
  const name = d => `${(DOCS[d.type] || { name: d.type }).name} ${d.no || ''}`;
  if (P.approvals) for (const d of DB.docs.filter(x => canApprove(x))) out.push({ key: `ap:${d.id}:${(pendingStep(d) || {}).role || ''}`, cat: 'approvals', at: d.submittedAt || d.createdAt || '', text: `${name(d)} is waiting for your approval${d.company !== S.company ? ` (${d.company})` : ''}`, link: link(d) });
  if (P.decisions) for (const d of DB.docs.filter(x => x.createdBy === me.id || x.requestedBy === me.id)) {
    for (const a of (d.approvals || [])) if (['Approved', 'Rejected'].includes(a.status) && !a.auto && a.at && a.at.slice(0, 10) >= since && a.byId !== me.id) out.push({ key: `dec:${d.id}:${a.at}`, cat: 'decisions', at: a.at, text: `${name(d)}: ${a.status.toLowerCase()} by ${a.by}${a.comment ? ` – "${a.comment}"` : ''}`, link: link(d) });
    for (const h of (d.history || [])) if (h.at && h.at.slice(0, 10) >= since && h.by !== me.name && /^(Returned|Released|Partially released|Approval delegated|Rejected|Liquidated|Final price)/i.test(h.action)) out.push({ key: `his:${d.id}:${h.at}`, cat: 'decisions', at: h.at, text: `${name(d)}: ${h.action.toLowerCase()} by ${h.by}${h.remarks ? ` – ${h.remarks}` : ''}`, link: link(d) });
    for (const f of (d.followups || [])) if (f.at && f.at.slice(0, 10) >= since && f.by !== me.name) out.push({ key: `fu:${d.id}:${f.at}`, cat: 'decisions', at: f.at, text: `${name(d)}: ${f.text} (${f.by})`, link: link(d) });
  }
  if (P.payments) {
    for (const d of DB.docs.filter(x => x.type === 'CA' && x.employee === me.id && x.status === 'Posted' && typeof caOpen === 'function' && caOpen(x) > 0.004 && x.liquidateBy < today())) out.push({ key: `ca:${d.id}:${today()}`, cat: 'payments', at: d.liquidateBy + 'T08:00:00', text: `Cash advance ${d.no}: ₱${money(caOpen(d))} not yet liquidated (due ${d.liquidateBy})`, link: link(d) });
    for (const d of DB.docs.filter(x => x.type === 'RFP' && x.createdBy === me.id && x.paidBy)) out.push({ key: `rfp:${d.id}`, cat: 'payments', at: d.approvedAt || d.createdAt || '', text: `Request for Payment ${d.no}: payment made (${d.paidBy})`, link: link(d) });
  }
  if (P.inventory && can('items', 'view') && typeof lowStockCount === 'function') { const n = lowStockCount(S.company); if (n) out.push({ key: `low:${S.company}:${today()}:${n}`, cat: 'inventory', at: today() + 'T07:00:00', text: `${n} item(s) below minimum stock in ${S.company}`, link: '#/report/invstatus' }); }
  if (P.delegations) for (const x of (DB.delegations || []).filter(y => !y.cancelled && y.to === me.id && y.toDate >= today())) out.push({ key: `dlg:${x.id}`, cat: 'delegations', at: x.at || '', text: `${(DB.users.find(u => u.id === x.from) || {}).name || x.from}'s approvals are delegated to you, ${x.fromDate} to ${x.toDate}${x.reason ? ` (${x.reason})` : ''}`, link: '#/approvals' });
  const R = ntRead(me.id);
  const seen = new Set(), uniq = out.filter(n => { const k = n.link + '|' + n.text; if (seen.has(k)) return false; seen.add(k); return true; });   // one line per text and document
  return uniq.map(n => ({ ...n, read: !!R[n.key] })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
async function ntMark(keys, quiet) {
  const me = curUser(); if (!keys.length) return;
  DB.notif = DB.notif || { read: {}, prefs: {} }; DB.notif.read = DB.notif.read || {};
  const R = DB.notif.read[me.id] = DB.notif.read[me.id] || {}; const at = today();
  for (const k of keys) R[k] = at;
  for (const k of Object.keys(R)) if (R[k] < addDays(today(), -60)) delete R[k];   // keep it small
  await commit(() => { }, '', '');   // save quietly (read marks are not worth a Change Log line)
  if (!quiet) render();
}
async function ntGo(i) { const n = (NT._last || [])[i]; if (!n) return; closeModal(); if (!n.read) await ntMark([n.key], true); go(n.link); renderTopbar(); }

/* bell */
function ntBell() {
  const ctl = document.querySelector('.top-ctl'); if (!ctl) return;
  let b = $('#bell'); if (!b) { ctl.insertAdjacentHTML('afterbegin', '<button type="button" id="bell" class="bell" onclick="ntOpen()" title="Notifications" aria-label="Notifications">🔔<span id="bellN" class="nbadge"></span></button>'); b = $('#bell'); }
  let n = 0; try { n = ntList().filter(x => !x.read).length; } catch (e) { }
  const s = $('#bellN'); s.textContent = n ? (n > 99 ? '99+' : n) : ''; s.style.display = n ? '' : 'none'; b.title = n ? `${n} unread notification(s)` : 'No unread notifications';
}
function ntOpen() {
  const L = NT._last = ntList(), un = L.filter(x => !x.read);
  modal(`Notifications${un.length ? ` (${un.length} unread)` : ''}`, `${L.length ? `<div class="kvlist">${L.slice(0, 30).map((n, i) => `<div style="display:block;cursor:pointer;${n.read ? 'opacity:.6' : ''}" onclick="ntGo(${i})">${n.read ? '' : '<b style="color:var(--primary)">● </b>'}${esc(n.text)}<br><span class="small muted">${esc((NT_CATS.find(c => c[0] === n.cat) || [, ''])[1])} · ${esc(typeof apLocal === 'function' ? apLocal(n.at) : String(n.at).slice(0, 16))}</span></div>`).join('')}</div>` : '<p class="muted">Nothing new.</p>'}
    <div style="display:flex;justify-content:space-between;margin-top:10px"><a href="#/notifications" onclick="closeModal()">All notifications and settings</a>${un.length ? '<a href="#" onclick="ntMark(NT._last.filter(x=>!x.read).map(x=>x.key));closeModal();return false">Mark all as read</a>' : ''}</div>`, null, 'Close', true);
}
const _renderTopbar_nt = renderTopbar;
renderTopbar = function () { _renderTopbar_nt(); ntBell(); };

/* page with filters and the user's choices */
route('notifications', () => {
  const me = curUser(), P = ntPrefs(me.id), L = NT._last = ntList(), rows = L.filter(n => (!NT.cat || n.cat === NT.cat) && (!NT.unread || !n.read));
  return pageHead('Notifications', `For <b>${esc(me.name)}</b>, worked out from the documents. E-mail notifications will follow once the ERP runs on a server with a mail account.`, L.some(x => !x.read) ? '<button class="btn" onclick="ntMark(NT._last.filter(x=>!x.read).map(x=>x.key))">Mark all as read</button>' : '') +
    `<div class="card" style="padding:8px 12px"><div class="segs"><button class="${!NT.cat ? 'on' : ''}" onclick="NT.cat='';render()">All (${L.length})</button>${NT_CATS.map(([k, l]) => `<button class="${NT.cat === k ? 'on' : ''}" onclick="NT.cat='${k}';render()">${l} (${L.filter(n => n.cat === k).length})</button>`).join('')}</div>
      <label class="small" style="display:block;margin-top:6px"><input type="checkbox" ${NT.unread ? 'checked' : ''} onchange="NT.unread=this.checked;render()"> Unread only</label></div>
    <div class="card"><table class="grid"><tbody>${rows.length ? rows.map(n => `<tr class="link" onclick="ntGo(${L.indexOf(n)})" style="${n.read ? 'opacity:.6' : ''}"><td style="width:18px">${n.read ? '' : '<b style="color:var(--primary)">●</b>'}</td><td>${esc(n.text)}</td><td class="small muted">${esc((NT_CATS.find(c => c[0] === n.cat) || [, ''])[1])}</td><td class="small muted" style="white-space:nowrap">${esc(typeof apLocal === 'function' ? apLocal(n.at) : String(n.at).slice(0, 16))}</td></tr>`).join('') : '<tr><td class="empty">Nothing here.</td></tr>'}</tbody></table></div>
    <div class="card"><h3>What to notify me about</h3><div class="form-grid">${NT_CATS.map(([k, l]) => `<label class="fld chk"><span>${esc(l)}</span><input type="checkbox" id="np_${k}" ${P[k] ? 'checked' : ''}></label>`).join('')}</div><button class="btn sm primary" style="margin-top:8px" onclick="ntSavePrefs()">Save my choices</button></div>`;
});
async function ntSavePrefs() {
  const me = curUser(), v = Object.fromEntries(NT_CATS.map(([k]) => [k, !!($('#np_' + k) || {}).checked]));
  const ok = await commit(() => { DB.notif = DB.notif || { read: {}, prefs: {} }; DB.notif.prefs = DB.notif.prefs || {}; DB.notif.prefs[me.id] = v; }, 'Notification choices changed', me.name);
  if (ok !== false) { toast('Saved.'); render(); }
}
(() => { const h = NAV.find(x => x[0] === 'Home'); if (h && !h[1].some(l => l[0] === '#/notifications')) h[1].splice(1, 0, ['#/notifications', 'Notifications']); })();
