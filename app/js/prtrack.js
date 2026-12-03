'use strict';
/* ============ PR fields for tracking (v0.40, Tankering PR/PQ monitoring workbook) ============
   Purchase Requisition: criticality (C1a / C1b / C2a / C2b), purchase type (Materials / Services / Spare parts) and the
   vessel, next to the requested receipt date. Once the PR is approved, Supply Chain assigns the buyer and keeps a
   dated follow-up log on it ("called supplier, ETA 12 Dec"). Purchase Order: the supplier's acknowledgement and the
   promised availability / delivery date, from the vendor portal or recorded by Supply Chain. All of it shows in the
   Procurement Tracker (criticality, type, buyer, last follow-up, promised date, late against the required date). */

const PR_CRIT = [['C1a', 'C1a – critical, vessel / operation stopped'], ['C1b', 'C1b – critical, stops soon'], ['C2a', 'C2a – important'], ['C2b', 'C2b – routine']];
const PR_TYPES = ['Materials', 'Services', 'Spare parts'];
(() => {
  const h = DOCS.PR.head, at = h.findIndex(f => f.k === 'purpose');
  h.splice(at < 0 ? h.length : at, 0, { k: 'criticality', l: 'Criticality', t: 'select', opts: PR_CRIT }, { k: 'purchaseType', l: 'Purchase type', t: 'select', opts: PR_TYPES.map(x => [x, x]) }, { k: 'vessel', l: 'Vessel', t: 'ref', ref: 'dim:VESSEL' });
})();
const prCanTrack = () => isAdmin() || (typeof ersIsSC === 'function' && ersIsSC()) || can('po', 'create');
const prBuyers = () => DB.users.filter(u => (typeof userActive !== 'function' || userActive(u)) && (u.roles || []).some(r => /purchas|supply chain/i.test(r)));
const fmtAt = s => typeof apLocal === 'function' ? apLocal(s) : String(s || '').slice(0, 16).replace('T', ' ');

function prTrackPanel(d) {
  const ed = prCanTrack(), b = DB.users.find(u => u.id === d.buyer), F = d.followups || [];
  return `<div class="card"><h3>Tracking</h3><div class="kvlist"><div><span>Criticality</span><b>${esc(d.criticality || '—')}</b></div><div><span>Purchase type</span><b>${esc(d.purchaseType || '—')}</b></div><div><span>Vessel</span><b>${esc(d.vessel || (d.dims || {}).VESSEL || '—')}</b></div>
      <div><span>Required by</span><b class="${d.needDate && d.needDate < today() && !['Closed', 'Cancelled'].includes(d.status) ? 'bad' : ''}">${esc(d.needDate || '—')}</b></div><div><span>Buyer</span><b>${esc(b ? b.name : '—')}</b></div></div>
    ${ed && d.status === 'Approved' || ed && d.buyer ? `<div style="display:flex;gap:8px;margin-top:8px"><select id="pt_buyer" style="flex:1">${optionsHtml(prBuyers().map(u => [u.id, u.name]), d.buyer || '', true)}</select><button class="btn sm" onclick="prAssign('${d.id}')">Assign buyer</button></div>` : ''}
    <h4 style="margin:12px 0 4px">Follow-ups</h4>${F.length ? `<div class="kvlist">${F.slice().reverse().map(x => `<div style="display:block"><span class="small muted">${esc(fmtAt(x.at))} · ${esc(x.by)}</span><br>${esc(x.text)}</div>`).join('')}</div>` : '<p class="small muted" style="margin:0">None yet.</p>'}
    ${d.status !== 'Draft' ? `<div style="display:flex;gap:8px;margin-top:8px"><input id="pt_fu" placeholder="e.g. called supplier, ETA 12 Dec" style="flex:1"><button class="btn sm" onclick="prFollow('${d.id}')">Add</button></div>` : ''}</div>`;
}
async function prAssign(id) {
  const to = $('#pt_buyer').value; if (!to) return toast('Choose the buyer.', 'err');
  const ok = await commit(() => { if (!prCanTrack()) fail('Only Supply Chain can assign the buyer.'); const d = DB.docs.find(x => x.id === id); d.buyer = to; (d.followups = d.followups || []).push({ at: new Date().toISOString(), by: curUser().name, text: `Assigned to ${(DB.users.find(u => u.id === to) || {}).name}` }); if (typeof ED !== 'undefined' && ED && ED.id === id) ED = clone(d); },
    `Buyer assigned: ${(DB.users.find(u => u.id === to) || {}).name}`, (DB.docs.find(x => x.id === id) || {}).no);
  if (ok !== false) render();
}
async function prFollow(id) {
  const t = $('#pt_fu').value.trim(); if (!t) return toast('Write the follow-up.', 'err');
  const ok = await commit(() => { const d = DB.docs.find(x => x.id === id); (d.followups = d.followups || []).push({ at: new Date().toISOString(), by: curUser().name, text: t }); if (typeof ED !== 'undefined' && ED && ED.id === id) ED = clone(d); }, `Follow-up: ${t}`, (DB.docs.find(x => x.id === id) || {}).no);
  if (ok !== false) render();
}
function poAckPanel(d) {
  const a = d.vendorAck, ed = prCanTrack() && ['Approved', 'Partially Received'].includes(d.status);
  return `<div class="card"><h3>Supplier confirmation</h3>${a ? `<p style="margin:0">✔ Acknowledged ${esc(String(a.at).slice(0, 10))} by ${esc(a.by)}. Promised delivery / availability: <b>${esc(a.promised || '—')}</b>${a.note ? ` · ${esc(a.note)}` : ''}</p>` : '<p class="small muted" style="margin:0">Not yet acknowledged by the supplier (vendor portal or recorded here).</p>'}
    ${ed ? `<div class="form-grid" style="margin-top:8px"><label class="fld"><span>Acknowledged on</span><input type="date" id="pa_at" value="${esc(a ? String(a.at).slice(0, 10) : today())}"></label><label class="fld"><span>Promised date</span><input type="date" id="pa_pr" value="${esc(a ? a.promised || '' : '')}"></label>
      <label class="fld w2"><span>How / remarks</span><input id="pa_n" placeholder="e.g. by e-mail from J. Reyes" value="${esc(a ? a.note || '' : '')}"></label></div><button class="btn sm" style="margin-top:6px" onclick="poAckSave('${d.id}')">Save</button>` : ''}</div>`;
}
async function poAckSave(id) {
  const at = $('#pa_at').value, pr = $('#pa_pr').value, n = $('#pa_n').value.trim(); if (!at) return toast('Enter the date acknowledged.', 'err');
  const ok = await commit(() => { if (!prCanTrack()) fail('Only Supply Chain can record it.'); const d = DB.docs.find(x => x.id === id); d.vendorAck = { at: at + 'T00:00:00', by: `${(vendorOf(d.vendor, d.company) || {}).name || d.vendor} (recorded by ${curUser().name})`, promised: pr, note: n }; if (ED && ED.id === id) ED = clone(d); },
    `Supplier acknowledgement recorded${pr ? ', promised ' + pr : ''}`, (DB.docs.find(x => x.id === id) || {}).no);
  if (ok !== false) render();
}
const _approvalPanel_prt = approvalPanel;
approvalPanel = function (o) {
  const base = _approvalPanel_prt(o); if (!o || !o.id || !DB.docs.some(d => d.id === o.id)) return base;
  const d = DB.docs.find(x => x.id === o.id);
  return o.type === 'PR' ? prTrackPanel(d) + base : o.type === 'PO' ? poAckPanel(d) + base : base;
};

/* ---------- into the Procurement Tracker ---------- */
if (typeof ptRow === 'function') {
  const _ptRow_prt = ptRow;
  ptRow = function (pr) {
    const r = _ptRow_prt(pr), po = DB.docs.find(x => x.type === 'PO' && x.company === pr.company && r.poNo && r.poNo.split(', ').includes(x.no));
    const b = DB.users.find(u => u.id === pr.buyer), last = (pr.followups || []).slice(-1)[0], ack = po && po.vendorAck;
    return { ...r, buyer: b ? b.name : r.buyer, crit: pr.criticality || '', ptype: pr.purchaseType || '', vessel: pr.vessel || r.vessel, need: pr.needDate || '', promised: ack ? ack.promised || '' : '', acked: ack ? String(ack.at).slice(0, 10) : '',
      lastFollow: last ? `${fmtAt(last.at).slice(0, 10)}: ${last.text}` : '', late: !!(pr.needDate && pr.needDate < today() && !r.m.del && !['Completed', 'Rejected / cancelled'].includes(r.st)) };
  };
  const _pt_prt = ROUTES.proctrack;
  ROUTES.proctrack = function () {
    let html = _pt_prt.apply(this, arguments);
    // extra filters and columns
    const crits = PR_CRIT.map(([k]) => [k, k]);
    html = html.replace('<label class="fld chk"><span>Open only</span>', `<label class="fld"><span>Criticality</span><select onchange="PT.crit=this.value;render()">${optionsHtml(crits, PT.crit || '', false).replace(/^/, '<option value="">All</option>')}</select></label>
      <label class="fld"><span>Purchase type</span><select onchange="PT.ptype=this.value;render()">${optionsHtml(PR_TYPES.map(x => [x, x]), PT.ptype || '', false).replace(/^/, '<option value="">All</option>')}</select></label><label class="fld chk"><span>Late only</span><input type="checkbox" ${PT.late ? 'checked' : ''} onchange="PT.late=this.checked;render()"></label><label class="fld chk"><span>Open only</span>`);
    return html;
  };
  /* the filters act on the rows the tracker renders */
  const _dataTable_prt = dataTable;
  dataTable = function (id, cols, rows, opts) {
    if (id === 'proctrack') {
      rows = rows.filter(r => (!PT.crit || r.crit === PT.crit) && (!PT.ptype || r.ptype === PT.ptype) && (!PT.late || r.late));
      const at = cols.findIndex(c => c.l === 'Stage');
      cols = cols.slice(0, at + 1).concat([{ l: 'Crit.', k: 'crit' }, { l: 'Type', k: 'ptype' }, { l: 'Required by', v: r => r.need, html: r => r.late ? `<b class="bad">${esc(r.need)} late</b>` : esc(r.need) }], cols.slice(at + 1));
      const po = cols.findIndex(c => c.l === 'PO date'); cols.splice(po + 1, 0, { l: 'Acknowledged', k: 'acked' }, { l: 'Promised', k: 'promised' });
      cols.push({ l: 'Last follow-up', k: 'lastFollow' });
    }
    return _dataTable_prt(id, cols, rows, opts);
  };
}
