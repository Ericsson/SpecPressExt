/*
 * Export form (options area and start page). Extension side: exportForm.js.
 * Runs in the preview webview (side bar). previewView.js reads this file and puts it into the page
 * inside a nonce'd <script>. Initial data: window.__spExportInitial, window.__spExportExpand.
 */
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const box = document.getElementById('sp-export');
  if (!box) return;
  const body = box.querySelector('.sp-ex-body');
  let d = window.__spExportInitial || null;   // data from exportForm.js
  let s = d ? JSON.parse(JSON.stringify(d.settings)) : null;
  let status = '';
  const ORD = ['Version', '1st revision', '2nd revision', '3rd revision', '4th revision'];
  const ddBranch = {};      // per version row: the branch whose versions the list shows (step 2)
  const versionsOf = {};    // 'own:'/'all:' + branch name -> versions (from the extension)
  // Version lists show only the commits made on the branch (not those merged in) unless unticked
  const ownOnly = () => !s || s.ownCommitsOnly !== false;
  const vkey = (branch) => (ownOnly() ? 'own:' : 'all:') + branch;
  const requestVersions = (branch) => {
    if (!versionsOf[vkey(branch)]) api.postMessage({ type: 'spExportBranch', branch, ownOnly: ownOnly() });
  };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const maxV = () => s.format === 'html' ? d.maxVersions.html : d.maxVersions.docx;
  let changeTimer = null;
  const changed = () => {
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(() => api.postMessage({ type: 'spExportChange', settings: s }), 250);
  };

  const CR_DIFF_TIP = 'Sets the versions for the DIFF of this CR branch: base version = the latest target branch (Rel-<Release> of the CR meta data, else main), 1st revision = this branch (its last commit) as merged into it. The merge is computed by git without changing any branch, so the DIFF shows exactly what the CR changes on top of the latest target. If the CR conflicts with the target, the DIFF falls back to the branch point and the conflicting files are named (merge the target into the CR branch and resolve them). After the CR was merged (also by squash or rebase): the target just before the merge and the commit that brought the CR in. To see only the changes within this branch, choose the versions yourself.';

  function render() {
    if (!d || !s) { body.textContent = 'Loading...'; return; }
    while (s.versions.length > Math.max(1, maxV())) s.versions.pop();
    const vers = s.versions.map((v, i) => `
      <div class="sp-ex-ver" data-i="${i}">
        <span class="sp-ex-lbl">${ORD[i] || (i + 'th revision')}</span>
        <span class="sp-ex-combo"><input type="text" class="sp-ex-vin" value="${esc(v.label || v.ref || 'Local files')}" title="Type to filter: tags, branches, commits; or paste a hash"><div class="sp-ex-dd"></div></span>
        ${i > 0 && s.format === 'docx' ? `<input type="text" class="sp-ex-author" value="${esc(v.author)}" title="Author of the changes of this revision (tracked changes in Word)"><button class="sp-ex-auto" title="Auto prefill: hash and commit message">A</button>` : ''}
        ${i > 0 ? '<button class="sp-ex-del" title="Remove this revision">&#10005;</button>' : ''}
      </div>`).join('');
    const sel = d.selection || { text: '' };
    const docxNote = s.format === 'docx' && d.maxVersions.docx < 5
      ? (d.maxVersions.docx === 1 ? 'no Word/LibreOffice: no DIFF' : 'LibreOffice: at most 2 versions') : '';
    body.innerHTML = `
      <div class="sp-ex-row"><span class="sp-ex-lbl">Format</span>
        <button data-format="docx" class="${s.format === 'docx' ? 'sp-on' : ''}">DOCX</button>
        <button data-format="html" class="${s.format === 'html' ? 'sp-on' : ''}">HTML</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl">Scope</span>
        <button data-scope="spec" class="${s.scope === 'spec' ? 'sp-on' : ''}" title="${esc(d.specLabel)}">Entire specification</button>
        <button data-scope="selection" class="${s.scope === 'selection' ? 'sp-on' : ''}">Selected files</button></div>
      ${s.scope === 'selection' ? `<div class="sp-ex-row"><span class="sp-ex-lbl"></span><span class="sp-ex-hint" title="${esc(sel.text)}">${esc(sel.text)}</span>
        ${sel.fromExplorer ? '<button class="sp-ex-clearsel" title="Use the file open in the editor instead of the Explorer selection">current file</button>' : ''}</div>` : ''}
      ${d.crDiff ? `<div class="sp-ex-row"><span class="sp-ex-lbl">Versions</span>
        <button class="sp-ex-crdiff" title="${esc(CR_DIFF_TIP)}">CR DIFF against its target</button></div>` : ''}
      ${vers}
      <div class="sp-ex-row"><span class="sp-ex-lbl"></span>
        <button class="sp-ex-add" ${s.versions.length >= maxV() ? 'disabled' : ''} title="Add a revision (DIFF with tracked changes)">+ revision</button>
        <span class="sp-ex-hint">${s.format === 'html' ? 'HTML: at most 2 versions' : esc(docxNote)}</span></div>
      <!-- After the versions: the CR cover page depends on the exported version -->
      <div class="sp-ex-row"><span class="sp-ex-lbl">Cover page</span>
        <select class="sp-ex-cover">${d.coverOptions.map(o => `<option value="${o.value}" ${o.value === s.coverPage ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
      ${s.versions.length > 1 ? `<div class="sp-ex-row"><span class="sp-ex-lbl">Sections</span>
        <button data-only="1" class="${s.onlyChanged ? 'sp-on' : ''}">Only changed</button>
        <button data-only="0" class="${!s.onlyChanged ? 'sp-on' : ''}">All selected</button></div>` : ''}
      <div class="sp-ex-row"><span class="sp-ex-lbl">Folder</span>
        <input type="text" class="sp-ex-folderin" value="${esc(s.folder || d.folder)}" title="Target folder of the export">
        <button class="sp-ex-folder" title="Choose the target folder (opens in the folder entered here)">Choose ...</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl">File name</span>
        <input type="text" class="sp-ex-name" value="${esc(s.fileNameEdited && s.fileName ? s.fileName : d.suggestedName)}">
        <button class="sp-ex-rename" title="Back to the proposed name">&#8635;</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl"></span>
        <button class="sp-ex-go" ${d.running ? 'disabled' : ''}>Export</button>
        <button class="sp-ex-open" title="Open the export folder in the system's file manager">Open folder</button>
        <span class="sp-ex-status">${esc(status)}</span></div>`;
    wire();
    updateTall();
  }

  // While a version list is open, the header (preview page) grows to the height of the view;
  // on the start page the form is in the page itself, which scrolls anyway.
  function updateTall() {
    const header = document.getElementById('sp-header');
    if (header) header.classList.toggle('sp-tall', !!document.querySelector('#sp-export .sp-ex-dd.sp-open'));
  }

  function showDropdown(row, filter) {
    const i = parseInt(row.dataset.i);
    const dd = row.querySelector('.sp-ex-dd');
    const f = (filter || '').toLowerCase();
    const has = (...parts) => !f || parts.join(' ').toLowerCase().includes(f);
    const branch = ddBranch[i];
    let html = '';
    const actions = [];
    const opt = (cls, title, inner, action) => {
      actions.push(action);
      html += `<div class="sp-ex-opt ${cls}" data-a="${actions.length - 1}" title="${esc(title)}">${inner}</div>`;
    };
    const pick = (ref, label, br, tag) => {
      s.versions[i].ref = ref;
      s.versions[i].label = label;
      s.versions[i].branch = br || '';
      // A tagged revision: the tag (e.g. the TDoc number) is the author of its changes
      if (tag && i > 0) s.versions[i].author = tag;
      dd.classList.remove('sp-open');
      updateTall();
      changed();
      render();
    };
    if (!branch) {
      // Step 1: local files or a branch
      if (has('Local files working copy')) opt('', 'The files in the workspace, including unsaved changes on disk', '<span class="sp-ex-badge">LOCAL</span>Local files', () => pick('', 'Local files', ''));
      (d.branches || []).forEach(b => {
        if (!has(b.label, b.name)) return;
        const badge = b.kind === 'current' ? 'THIS' : b.kind === 'main' ? 'MAIN' : b.kind === 'release' ? 'RELEASE' : '';
        opt('', b.name, `${badge ? '<span class="sp-ex-badge">' + badge + '</span>' : ''}${esc(b.label)}<span class="sp-ex-more">&#9656;</span>`, () => openBranch(row, b.name));
      });
      if (!html) html = '<div class="sp-ex-opt" style="opacity:.7">no matching branch: the typed reference is used</div>';
    } else {
      // Step 2: the versions of the branch; tagged versions first in each line, others indented
      const b = (d.branches || []).find(x => x.name === branch) || { label: branch, name: branch };
      opt('sp-ex-back', 'Back to the branches', '&#9666; ' + esc(b.label), () => { ddBranch[i] = null; showDropdown(row, ''); });
      opt('sp-ex-toggle', 'Ticked: only the commits made on this branch; commits merged in from other branches (e.g. main) are left out. The merge commits themselves are listed.',
        (ownOnly() ? '&#9745;' : '&#9744;') + ' Only commits of this branch (not merged in)',
        () => { s.ownCommitsOnly = !ownOnly(); changed(); requestVersions(branch); showDropdown(row, filter); });
      const list = versionsOf[vkey(branch)];
      if (!list) html += '<div class="sp-ex-opt" style="opacity:.7">Loading versions...</div>';
      else {
        list.forEach(v => {
          if (!has(v.tags.join(' '), v.shortHash, v.subject)) return;
          // The branch point (where the branch was created from main or a release) ends the list
          const latest = (v.latest ? '<span class="sp-ex-badge">LATEST</span>' : '') + (v.branchPoint ? '<span class="sp-ex-badge" title="The version of main or the release this branch was created from">BRANCH POINT</span>' : '');
          const title = (v.tags.length ? v.tags.join(', ') + '  ' : '') + v.shortHash + '  ' + v.subject;
          if (v.tags.length) {
            opt('', title, `<span class="sp-ex-badge sp-tag">TAG</span><span class="sp-ex-tagname">${esc(v.tags.join(', '))}</span>${latest}<span class="sp-ex-hash">${esc(v.shortHash)}</span><span class="sp-ex-sub">${esc(v.subject)}</span>`,
              () => pick(v.ref, `${v.tags[0]} (${v.shortHash}) \u00b7 ${b.name}`, branch, v.tags[0]));
          } else {
            opt('sp-ex-untagged', title, `${latest}<span class="sp-ex-hash">${esc(v.shortHash)}</span><span class="sp-ex-sub">${esc(v.subject)}</span>`,
              () => pick(v.ref, `${v.shortHash} \u00b7 ${b.name}`, branch));
          }
        });
        if (actions.length === 2) html += '<div class="sp-ex-opt" style="opacity:.7">no matching version: the typed reference is used</div>';
      }
    }
    dd.innerHTML = html;
    dd.classList.add('sp-open');
    updateTall();
    dd.scrollIntoView({ block: 'nearest' });
    dd.querySelectorAll('.sp-ex-opt[data-a]').forEach(el => el.addEventListener('mousedown', (e) => {
      e.preventDefault(); // keep the focus in the input
      actions[parseInt(el.dataset.a)]();
    }));
  }

  function openBranch(row, name) {
    const i = parseInt(row.dataset.i);
    ddBranch[i] = name;
    const input = row.querySelector('.sp-ex-vin');
    requestVersions(name);
    showDropdown(row, '');
    if (input) { input.select(); }
  }

  function wire() {
    const q = (sel) => Array.from(body.querySelectorAll(sel));
    q('[data-format]').forEach(b => b.addEventListener('click', () => { s.format = b.dataset.format; changed(); render(); }));
    q('[data-scope]').forEach(b => b.addEventListener('click', () => { s.scope = b.dataset.scope; changed(); render(); }));
    q('[data-only]').forEach(b => b.addEventListener('click', () => { s.onlyChanged = b.dataset.only === '1'; changed(); render(); }));
    q('.sp-ex-cover').forEach(el => el.addEventListener('change', () => { s.coverPage = el.value; changed(); }));
    q('.sp-ex-clearsel').forEach(b => b.addEventListener('click', () => api.postMessage({ type: 'spExportClearSelection' })));
    q('.sp-ex-ver').forEach(row => {
      const i = parseInt(row.dataset.i);
      const input = row.querySelector('.sp-ex-vin');
      input.addEventListener('focus', () => {
        input.select();
        // Open at the branch of the chosen version (step 2), else at the branches
        ddBranch[i] = s.versions[i].branch && (d.branches || []).some(b => b.name === s.versions[i].branch) ? s.versions[i].branch : null;
        if (ddBranch[i]) requestVersions(ddBranch[i]);
        showDropdown(row, '');
      });
      input.addEventListener('input', () => {
        // Typed or pasted reference (hash, tag, branch); a list entry replaces it when picked
        s.versions[i].ref = input.value.trim();
        s.versions[i].label = input.value.trim();
        s.versions[i].branch = '';
        if (/^local( files)?$/i.test(s.versions[i].ref)) s.versions[i].ref = '';
        changed();
        showDropdown(row, input.value);
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === 'Enter') { row.querySelector('.sp-ex-dd').classList.remove('sp-open'); updateTall(); input.blur(); } });
      input.addEventListener('blur', () => setTimeout(() => { row.querySelector('.sp-ex-dd').classList.remove('sp-open'); updateTall(); }, 150));
      const author = row.querySelector('.sp-ex-author');
      if (author) author.addEventListener('input', () => { s.versions[i].author = author.value; changed(); });
      const auto = row.querySelector('.sp-ex-auto');
      if (auto) auto.addEventListener('click', () => api.postMessage({ type: 'spExportAuthor', index: i, revision: i, ref: s.versions[i].ref }));
      const del = row.querySelector('.sp-ex-del');
      if (del) del.addEventListener('click', () => { s.versions.splice(i, 1); changed(); render(); });
    });
    q('.sp-ex-add').forEach(b => b.addEventListener('click', () => {
      const n = s.versions.length;
      s.versions.push({ ref: '', label: 'Local files', author: 'Rev' + n });
      changed();
      render();
    }));
    q('.sp-ex-name').forEach(el => el.addEventListener('input', () => { s.fileName = el.value; s.fileNameEdited = true; changed(); }));
    q('.sp-ex-rename').forEach(b => b.addEventListener('click', () => { s.fileNameEdited = false; s.fileName = ''; changed(); render(); }));
    q('.sp-ex-folderin').forEach(el => el.addEventListener('input', () => { s.folder = el.value.trim(); changed(); }));
    q('.sp-ex-folder').forEach(b => b.addEventListener('click', () => {
      api.postMessage({ type: 'spExportChange', settings: s });
      api.postMessage({ type: 'spExportPickFolder', folder: s.folder || d.folder });
    }));
    q('.sp-ex-crdiff').forEach(b => b.addEventListener('click', () => {
      if (changeTimer) { clearTimeout(changeTimer); changeTimer = null; api.postMessage({ type: 'spExportChange', settings: s }); }
      api.postMessage({ type: 'spExportCrDiff' });
    }));
    q('.sp-ex-open').forEach(b => b.addEventListener('click', () => api.postMessage({ type: 'spExportOpenFolder' })));
    q('.sp-ex-go').forEach(b => b.addEventListener('click', () => {
      if (changeTimer) { clearTimeout(changeTimer); changeTimer = null; }
      api.postMessage({ type: 'spExportRun', settings: s });
    }));
  }

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'spExportData' || m.type === 'spExportShow') {
      d = m.data;
      s = JSON.parse(JSON.stringify(d.settings));
      if (m.refreshed) Object.keys(versionsOf).forEach(k => delete versionsOf[k]);
      render();
      if (m.type === 'spExportShow') {
        if (window.__spExpandHeader) window.__spExpandHeader();
        if (window.__spOpenSection) window.__spOpenSection('export');
        box.scrollIntoView({ block: 'nearest' });
      }
    } else if (m.type === 'spExportVersions') {
      versionsOf[(m.ownOnly ? 'own:' : 'all:') + m.branch] = m.versions || [];
      // Refresh an open list that waits for these versions
      body.querySelectorAll('.sp-ex-ver').forEach(row => {
        const dd = row.querySelector('.sp-ex-dd');
        if (dd && dd.classList.contains('sp-open') && ddBranch[parseInt(row.dataset.i)] === m.branch) showDropdown(row, '');
      });
    } else if (m.type === 'spExportCover' && d) {
      // Cover page options of another exported version (e.g. a CR branch: CR cover page)
      d.coverOptions = m.options || [];
      body.querySelectorAll('.sp-ex-cover').forEach(el => {
        el.innerHTML = d.coverOptions.map(o => '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
        el.value = d.coverOptions.some(o => o.value === s.coverPage) ? s.coverPage : 'none';
      });
    } else if (m.type === 'spExportName' && d) {
      d.suggestedName = m.name;
      const el = body.querySelector('.sp-ex-name');
      if (el && !s.fileNameEdited) el.value = m.name;
    } else if (m.type === 'spExportAuthor' && s && s.versions[m.index]) {
      s.versions[m.index].author = m.author;
      changed();
      render();
    } else if (m.type === 'spExportStatus') {
      status = m.text || '';
      if (d) d.running = !!m.running;
      render();
    }
  });

  // Ask for the data (cached versions, cover pages, selection); the start page shows the
  // form right away, so it gets a fresh version list
  render();
  api.postMessage({ type: 'spExportInit', refresh: !!window.__spExportStandalone && !d });
})();
