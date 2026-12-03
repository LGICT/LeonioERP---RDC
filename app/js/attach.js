'use strict';
/* ============ Attachments (v0.37, Gap 6 / Gap 7) ============
   Every document page (purchase requisitions, POs, receipts, invoices, payments, journals, RFPs, cash advances,
   liquidations, transfers …), every sales contract and every material request has an Attachments panel: add one or
   more files (PDF, images, Office files, CSV, e-mail, ZIP; up to 15 MB each), open them, and remove them with a reason.
   The files are kept by the ERP server in data\files (never deleted by the app; a removed attachment is only hidden
   and stays in the trail); the list of attachments lives with the data and every change is in the Change Log.
   Attachments need the ERP server (Start ERP.bat); in browser-only mode the panel says so. */

const ATT_EXT = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'xlsx', 'xls', 'docx', 'doc', 'csv', 'txt', 'eml', 'msg', 'zip'];
const _permMigrate_att = permMigrate;
permMigrate = function () { let ch = _permMigrate_att(); if (!DB.attachments) { DB.attachments = []; ch = true; } return ch; };
const attKey = (kind, id) => `${kind}:${id}`;
const attOf = (kind, id) => (DB.attachments || []).filter(a => a.ref === attKey(kind, id) && !a.removed);
const attSize = n => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const attIcon = n => /\.pdf$/i.test(n) ? '📄' : /\.(png|jpe?g|gif|webp|tiff?)$/i.test(n) ? '🖼' : /\.(xlsx?|csv)$/i.test(n) ? '📊' : /\.docx?$/i.test(n) ? '📝' : '📎';
const attUrl = a => `/api/files/${encodeURIComponent(a.file)}?dn=${encodeURIComponent(a.name)}`;

function attPanel(kind, id, no, co, canAdd = true) {
  if (!id) return '';
  const L = attOf(kind, id), removed = (DB.attachments || []).filter(a => a.ref === attKey(kind, id) && a.removed).length;
  return `<div class="card"><div class="lines-head"><h3 style="margin:0">Attachments${L.length ? ` (${L.length})` : ''}</h3>
      ${canAdd ? (serverMode ? `<label class="btn sm" style="cursor:pointer">📎 Add files<input type="file" multiple hidden accept="${ATT_EXT.map(e => '.' + e).join(',')}" onchange="attUpload(this,'${kind}','${esc(id)}','${esc(no || '')}','${esc(co || '')}')"></label>` : '<span class="small muted">Attachments need the ERP server (Start ERP.bat).</span>') : ''}</div>
    ${L.length ? `<table class="grid compact" style="margin-top:8px"><tbody>${L.map(a => `<tr><td>${attIcon(a.name)} <a href="${attUrl(a)}" target="_blank" rel="noopener">${esc(a.name)}</a>${a.desc ? `<div class="small muted">${esc(a.desc)}</div>` : ''}</td><td class="small muted" style="white-space:nowrap">${attSize(a.size)}</td><td class="small muted">${esc(a.by)} · ${esc(String(a.at).slice(0, 10))}</td>
      <td>${canAdd ? `<button class="btn sm ghost" title="Remove" onclick="attRemove('${a.id}')">×</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="small muted" style="margin:6px 0 0">No files yet: scanned DR / supplier invoice, contract, quotation, statement of account, photos …</p>'}
    ${removed ? `<p class="small muted" style="margin:6px 0 0">${removed} removed attachment(s) kept in the trail.</p>` : ''}</div>`;
}
async function attUpload(inp, kind, id, no, co) {
  const files = [...inp.files]; inp.value = ''; if (!files.length) return;
  const desc = files.length === 1 ? (prompt(`Short description for ${files[0].name} (optional):`, '') || '') : '';
  const done = [];
  for (const f of files) {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!ATT_EXT.includes(ext)) { toast(`${f.name}: this file type is not accepted.`, 'err'); continue; }
    if (f.size > 15 * 1048576) { toast(`${f.name} is larger than 15 MB.`, 'err'); continue; }
    try {
      const r = await fetch('/api/files?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
      if (!r.ok) { toast(`${f.name}: ${await r.text()}`, 'err'); continue; }
      const j = await r.json(); done.push({ file: j.id, name: f.name, size: j.size, mime: f.type || '' });
    } catch (e) { toast(`${f.name}: could not upload (${e.message}).`, 'err'); }
  }
  if (!done.length) return;
  const ok = await commit(() => { for (const x of done) DB.attachments.push({ id: uid(), ref: attKey(kind, id), docNo: no, company: co, ...x, desc, by: curUser().name, byId: curUser().id, at: new Date().toISOString() }); },
    `Attached ${done.map(x => x.name).join(', ')}`, no);
  if (ok !== false) { toast(`${done.length} file(s) attached.`); render(); }
}
function attRemove(aid) {
  const a = (DB.attachments || []).find(x => x.id === aid); if (!a) return;
  modal(`Remove ${a.name}`, `<p class="small">The file stays on the server and in the trail; it is only hidden from this document.</p><label class="fld w3"><span>Reason *</span><input id="at_r" placeholder="e.g. wrong file, replaced by the signed copy"></label>`, async () => {
    const r = $('#at_r').value.trim(); if (!r) { toast('Enter the reason.', 'err'); return false; }
    const ok = await commit(() => { const x = DB.attachments.find(y => y.id === aid); x.removed = { by: curUser().name, at: new Date().toISOString(), reason: r }; }, `Removed attachment ${a.name}: ${r}`, a.docNo);
    if (ok !== false) render(); else return false;
  }, 'Remove');
}

/* panels: every document page, sales contracts, material requests */
const _approvalPanel_att = approvalPanel;
approvalPanel = function (o) { const base = _approvalPanel_att(o); return o && o.type && o.id && DB.docs.some(d => d.id === o.id) ? base + attPanel('doc', o.id, o.no, o.company) : base; };
const _ncCard_att = ncCard;
ncCard = function (id) { const html = _ncCard_att(id); return typeof html === 'string' && NC && NC.id ? html.replace('<div class="ers-side">', '<div class="ers-side">' + attPanel('doc', NC.id, NC.no, NC.company)) : html; };
const _ersreq_att = ROUTES.ersreq;
ROUTES.ersreq = function (id) { const html = _ersreq_att.apply(this, arguments), d = DB.docs.find(x => x.id === id); return typeof html === 'string' && d ? html.replace('<div class="ers-side">', '<div class="ers-side">' + attPanel('doc', d.id, d.no, d.company)) : html; };
