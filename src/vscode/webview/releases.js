/*
 * "Releases and CRs" section (options area and start page). Extension side: releaseForm.js.
 * Runs in the preview webview (side bar). previewView.js reads this file and puts it into the page
 * inside a nonce'd <script>.
 */
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const box = document.getElementById('sp-release');
  if (!box) return;
  const ui = Object.assign({ release: null, all: false, filter: '', cr: null }, ((api.getState && api.getState()) || {}).release || {});
  let r = null;      // data from releaseForm.js
  let status = '';
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const save = () => { if (!api.getState) return; const st = api.getState() || {}; st.release = ui; api.setState(st); };
  const day = (unix) => { if (!unix) return ''; const d = new Date(unix * 1000); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  // Release branches (Rel-20, ...; same rule as RELEASE_RE of gitBranches.js): new CRs are based on them, not on main
  const isRelease = (name) => !!name && /^rel(?:ease)?[-_/ ]?\d+/i.test(name);

  // "selected: main" / "selected: Rel-20" / "selected: CR 'name'" in the section heading (also folded;
  // same rules as selectedLabel() of the extension side)
  function showSelected() {
    if (!r || !r.hasGit || r.error) return;
    const b = r.current;
    const text = !b ? 'selected: no branch'
      : (/^(main|master)$/i.test(b) || /^rel(?:ease)?[-_/ ]?\d+/i.test(b)) ? 'selected: ' + b : "selected: CR '" + b + "'";
    document.querySelectorAll('.sp-sec[data-sec="rel"] .sp-sec-sel').forEach(el => { el.textContent = text; });
  }

  function crList() {
    const f = ui.filter.toLowerCase();
    return (r.crs || []).filter(c => (ui.all || !ui.release || r.targets[c.name] === ui.release || r.targets[c.name] === undefined)
      && (!f || c.name.toLowerCase().includes(f)));
  }

  // Placeholder of the CR filter: names the release only if the list is limited to it
  const crPlaceholder = () => ui.release && !ui.all ? 'Filter the CR branches of ' + ui.release : 'Filter CR branches';

  function renderList() {
    const filterBox = box.querySelector('.sp-rel-filter');
    if (filterBox) filterBox.placeholder = crPlaceholder();
    const list = box.querySelector('.sp-rel-list');
    if (!list) return;
    const items = crList();
    list.innerHTML = items.map(c => {
      const t = r.targets[c.name];
      const tgt = t === undefined ? '' : t ? 'target ' + t : 'target unknown';
      const where = c.local ? '' : ' (only on ' + esc(r.remote || 'remote') + ')';
      return `<div class="sp-rel-item ${c.name === ui.cr ? 'sp-sel' : ''}" data-name="${esc(c.name)}" title="${esc(c.name + '  ' + tgt + where)}">${esc(c.name)}${c.name === r.current ? '<span class="sp-rel-here">(working copy)</span>' : ''}<span class="sp-rel-date">${day(c.date)}</span><span class="sp-rel-tgt">${esc(tgt)}${where}</span></div>`;
    }).join('') || '<div class="sp-rel-item" style="opacity:.7">no CR branch found</div>';
    list.querySelectorAll('.sp-rel-item[data-name]').forEach(el => el.addEventListener('click', () => { ui.cr = el.dataset.name; save(); render(); }));
    const go = box.querySelector('.sp-rel-crgo');
    if (go) { go.disabled = !ui.cr || ui.cr === r.current || r.busy; go.textContent = ui.cr ? "Switch to CR '" + ui.cr + "'" : 'Switch to ...'; }
  }

  function render() {
    if (!r) { box.textContent = 'Loading...'; return; }
    if (!r.hasGit) { box.innerHTML = '<span class="sp-rel-hint">This workspace is not a git repository.</span>'; return; }
    if (r.error) { box.innerHTML = '<span class="sp-rel-warn">' + esc(r.error) + '</span>'; return; }
    const prot = r.protected || [];
    if (ui.release && !prot.some(p => p.name === ui.release)) ui.release = null;
    const changes = r.changes ? `<span class="sp-rel-warn">${r.changes} uncommitted change(s)</span>` : '<span class="sp-rel-hint">no uncommitted changes</span>';
    const cr = r.crCheck;
    const crLine = !cr ? '' : cr.problems && cr.problems.length
      ? '<div class="sp-rel-crcheck sp-rel-warn">\u26A0 ' + cr.problems.map(esc).join('<br>\u26A0 ') + '</div>'
      : (cr.latest ? `<div class="sp-rel-crcheck sp-rel-hint">CR based on the current version ${esc(cr.current)} (latest version on ${esc(cr.target)}) \u2713</div>` : '');
    box.innerHTML = `
      <div class="sp-rel-cur">Working copy: <b>${esc(r.current || '(no branch)')}</b>${r.currentTarget ? ' \u00b7 target <b>' + esc(r.currentTarget) + '</b>' : ''} \u00b7 ${changes}
        <button class="sp-rel-refresh" title="Update the lists">&#8635;</button></div>
      ${crLine}
      <fieldset class="sp-rel-box"><legend class="sp-rel-box-title">Specification releases</legend>
        <div class="sp-rel-row">${prot.map(p => `<button data-rel="${esc(p.name)}" class="${p.name === ui.release ? 'sp-on' : ''}" title="${esc(p.name)}">${esc(p.name)}${p.name === r.current ? '<span class="sp-rel-here">\u25CF</span>' : ''}</button>`).join('') || '<span class="sp-rel-hint">no main or Rel-x branch found</span>'}</div>
        <div class="sp-rel-foot"><button class="sp-rel-go sp-rel-relgo" ${!ui.release || r.busy || r.current === ui.release ? 'disabled' : ''}
          title="${!ui.release ? 'Choose main or a release first' : r.current === ui.release ? 'This is the working copy' : 'Fetches and shows the latest version of ' + esc(ui.release)}">Switch to ${ui.release ? 'specification ' + esc(ui.release) : '...'}</button></div>
      </fieldset>
      <fieldset class="sp-rel-box"><legend class="sp-rel-box-title">Change requests</legend>
        <div class="sp-rel-row"><input type="text" class="sp-rel-filter" placeholder="${esc(crPlaceholder())}" value="${esc(ui.filter)}">
          <label title="Also CR branches of other releases than the one chosen above"><input type="checkbox" class="sp-rel-all" ${ui.all ? 'checked' : ''}> all releases</label></div>
        <div class="sp-rel-list"></div>
        <div class="sp-rel-foot"><button class="sp-rel-newcr" ${!isRelease(ui.release) || r.busy ? 'disabled' : ''}
          title="${!isRelease(ui.release) ? 'Choose a release (Rel-20, Rel-21, ...) above first' : 'Creates a new CR branch from the latest version of ' + esc(ui.release) + ' and its CR meta data'}">Create new CR branch</button>
          <button class="sp-rel-go sp-rel-crgo">Switch to ...</button></div>
      </fieldset>
      ${status ? '<div class="sp-rel-hint">' + esc(status) + '</div>' : ''}`;
    box.querySelectorAll('[data-rel]').forEach(b => b.addEventListener('click', () => {
      ui.release = ui.release === b.dataset.rel ? null : b.dataset.rel; ui.cr = null; save(); render();
    }));
    const relGo = box.querySelector('.sp-rel-relgo');
    if (relGo) relGo.addEventListener('click', () => { if (ui.release) api.postMessage({ type: 'spRelSwitch', branch: ui.release }); });
    const filter = box.querySelector('.sp-rel-filter');
    if (filter) filter.addEventListener('input', () => { ui.filter = filter.value; save(); renderList(); });
    const all = box.querySelector('.sp-rel-all');
    if (all) all.addEventListener('change', () => { ui.all = all.checked; save(); renderList(); });
    const go = box.querySelector('.sp-rel-crgo');
    if (go) go.addEventListener('click', () => { if (ui.cr) api.postMessage({ type: 'spRelSwitch', branch: ui.cr }); });
    const newCr = box.querySelector('.sp-rel-newcr');
    if (newCr) newCr.addEventListener('click', () => { if (isRelease(ui.release)) api.postMessage({ type: 'spRelCreateCR', release: ui.release }); });
    box.querySelector('.sp-rel-refresh').addEventListener('click', () => { status = ''; api.postMessage({ type: 'spRelRefresh' }); });
    renderList();
  }

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'spRelData') { r = m.data; if (!r.targets) r.targets = {}; showSelected(); render(); }
    else if (m.type === 'spRelTargets' && r) { Object.assign(r.targets, m.targets || {}); renderList(); }
    else if (m.type === 'spRelStatus') { status = m.text || ''; if (r) r.busy = !!m.busy; render(); }
  });
  render();
  if (window.__spSectionOpen && window.__spSectionOpen('rel')) api.postMessage({ type: 'spRelInit' });
})();
