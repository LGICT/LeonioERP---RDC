'use strict';
/* ============ Company modules ============
   Each company uses only the modules that fit its business. A module switched off for a company disappears from the
   menu, its pages and buttons, and nobody (System Admin included) can create documents in it while that company is
   selected. Existing records stay in the database untouched; switching the module back on shows them again.
   Uses the same areas as Roles & Permissions. Reports, Setup and Administration are always on.
   Default: Sales Contracts (NOSPA) only for LAMI. Loaded after roles.js (it wraps can()). */

const CO_MOD_LOCKED = ['reports', 'setup', 'admin'];
const coModOn = (area, co) => { if (!area || CO_MOD_LOCKED.includes(area)) return true; const m = ((DB && DB.settings && DB.settings.coModules) || {})[co || S.company] || {}; return m[area] !== false; };

const _can_co = can;
can = function (area, act = 'view', user) {
  if (area && PERM_AREA[area] && !coModOn(area)) return false;
  return _can_co(area, act, user);
};
permCheck = function (area, act) { if (!coModOn(area)) fail(`${(PERM_AREA[area] || {}).l || area} is not used by ${S.company}. The System Administrator can switch it on in Administration → Company Modules.`); if (!can(area, act)) fail(permMsg(area, act)); };
const _permDenied_co = permDenied;
permDenied = function (area, act) {
  if (coModOn(area)) return _permDenied_co(area, act);
  return pageHead('Not used by this company', '') + `<div class="card"><div class="alertbox warn"><span>🏢</span><div><b>${esc((PERM_AREA[area] || {}).l || area)} is not used by ${esc(companyName(S.company))}</b>Choose another company at the top, or switch the module on in <a href="#/comods">Administration → Company Modules</a>.</div></div></div>`;
};

/* defaults, saved once */
const _permMigrate_co = permMigrate;
permMigrate = function () {
  let ch = _permMigrate_co();
  if (!DB.settings.coModules) { DB.settings.coModules = {}; for (const c of DB.companies) if (c.code !== 'LAMI') DB.settings.coModules[c.code] = { nospa: false }; ch = true; }
  return ch;
};

if (NAV) { const g = NAV.find(x => x[0] === 'Administration'); if (g && !g[1].some(l => l[0] === '#/comods')) g[1].splice(Math.max(0, g[1].findIndex(l => l[0] === '#/list/companies')), 0, ['#/comods', 'Company Modules']); }

let CM = null;
route('comods', () => {
  if (!can('admin', 'view')) return permDenied('admin', 'view');
  const cos = DB.companies, ed = can('admin', 'create');
  if (!CM) CM = clone(DB.settings.coModules || {});
  const on = (co, k) => (CM[co] || {})[k] !== false;
  let lastG = '';
  const rows = PERM_AREAS.map(a => { const gh = a.g !== lastG ? `<tr><td colspan="${cos.length + 1}" style="background:var(--soft,#f4f6fb);font-weight:600">${esc(a.g)}</td></tr>` : ''; lastG = a.g; const lock = CO_MOD_LOCKED.includes(a.k);
    return gh + `<tr><td>${esc(a.l)}${lock ? ' <span class="small muted">(always on)</span>' : ''}</td>${cos.map(c => `<td style="text-align:center"><input type="checkbox" ${lock || on(c.code, a.k) ? 'checked' : ''} ${lock || !ed ? 'disabled' : ''} onchange="cmSet('${c.code}','${a.k}',this.checked)"></td>`).join('')}</tr>`; }).join('');
  return pageHead('Company Modules', 'Which modules each company uses. A module that is switched off disappears from the menu and its pages for that company; records already made are kept and come back if you switch it on again.') +
    `<div class="card"><div class="tbl-wrap"><table class="grid compact"><thead><tr><th>Module</th>${cos.map(c => `<th style="text-align:center" title="${esc(c.name || '')}">${esc(c.code)}<div class="small muted" style="font-weight:400">${esc(c.name || '')}</div></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    ${ed ? `<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn ghost" onclick="CM=null;render()">Undo changes</button><button class="btn primary" onclick="cmSave()">Save</button></div>` : '<p class="small muted">View only (your role).</p>'}</div>`;
});
function cmSet(co, k, v) { CM[co] = CM[co] || {}; if (v) delete CM[co][k]; else CM[co][k] = false; }
async function cmSave() {
  const next = clone(CM), old = DB.settings.coModules || {}, diff = [];
  for (const c of DB.companies) for (const a of PERM_AREAS) { const was = (old[c.code] || {})[a.k] !== false, now = (next[c.code] || {})[a.k] !== false; if (was !== now) diff.push(`${c.code} ${a.l}: ${now ? 'on' : 'off'}`); }
  if (!diff.length) return toast('Nothing was changed.');
  const ok = await commit(() => { if (!can('admin', 'create')) fail('Only the System Administrator can change the company modules.'); DB.settings.coModules = next; }, `Company modules changed: ${diff.join('; ')}`, 'Company Modules');
  if (ok !== false) { CM = null; toast('Saved.'); renderNav(); render(); }
}
