/**
 * The SpecPress preview as a webview view in the secondary side bar.
 *
 * The preview no longer competes with editors for editor columns: files always open in the
 * editor area, also when the preview has the focus. The view consists of a single webview
 * that splits its own space: a fixed header (mode, heading path, buttons, an expandable area
 * for options) above the scrolling preview content.
 *
 * The rest of the extension uses `state.panel` as before. `open()` returns a small adapter
 * with the parts of the former WebviewPanel interface that are used: `webview` (html,
 * options, postMessage, asWebviewUri, onDidReceiveMessage), `title`, `visible`,
 * `onDidDispose` and `dispose()` (closes the preview and shows the start page).
 */
const vscode = require('vscode')

const VIEW_ID = 'specpressPreview'

/** Commands the header buttons may run */
const HEADER_COMMANDS = new Set([
  'specpress.previousChange', 'specpress.nextChange',
  'specpress.toggleChangeTracking', 'specpress.disableChangeTracking',
  'specpress.restoreMultiPreview', 'specpress.chooseMultiPreview',
])

class PreviewViewProvider {
  /**
   * @param {object} hooks
   * @param {() => boolean} hooks.isConfigured - Whether specpress.specificationRootPath is set.
   * @param {() => void} hooks.onEnable - "Enable preview" on the start page.
   * @param {() => void} [hooks.onLive] - "Live" in the header of the multi-page preview.
   * @param {() => object} hooks.getHeaderState - { title, tracking, canNavigate, isMulti, followDiff }
   */
  constructor(hooks) {
    this.hooks = hooks
    this.view = null
    this.panel = null          // adapter while a preview is shown
    this._handler = null       // message handler of the preview (set via webview.onDidReceiveMessage)
    this._waiters = []
    this._options = { enableScripts: true, localResourceRoots: [] }
    this.outlineOpen = false   // the preview's outline is open (reported by the webview)
    this._outline = { items: [], message: '' }
  }

  /**
   * Sets the document outline shown by the preview's "Outline" button (no reload).
   * @param {object[]} items - Headings: { level, number, title, file, line, anchor }
   * @param {string} [message] - Shown instead of the list if there are no items.
   */
  setOutline(items, message = '') {
    const next = { items: items || [], message }
    if (JSON.stringify(next) === JSON.stringify(this._outline)) return
    this._outline = next
    if (this.view && this.panel) this.view.webview.postMessage({ type: 'spOutline', outline: next })
  }

  resolveWebviewView(view) {
    this.view = view
    view.webview.options = this._options
    view.webview.onDidReceiveMessage(m => this._dispatch(m))
    view.onDidDispose(() => {
      this.view = null
      this._closePanel()
    })
    if (this.panel && this._lastHtml) view.webview.html = this._lastHtml
    else this.showStartPage()
    const waiters = this._waiters
    this._waiters = []
    waiters.forEach(w => w())
  }

  /** Opens the side bar view (if needed) and waits until its webview exists. */
  async reveal() {
    if (this.view) {
      if (!this.view.visible) this.view.show(true)
      return true
    }
    const resolved = new Promise(resolve => {
      this._waiters.push(() => resolve(true))
      setTimeout(() => resolve(false), 5000)
    })
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`)
    return resolved
  }

  /**
   * Returns the preview adapter, creating it if needed. Requires the view to be resolved
   * (see reveal()); returns null otherwise.
   */
  open() {
    if (this.panel) return this.panel
    if (!this.view) return null
    const provider = this
    const disposeCallbacks = []
    let title = 'Preview'
    this.panel = {
      webview: {
        get html() { return provider._lastHtml || '' },
        set html(v) {
          provider._lastHtml = provider._decorate(v)
          if (provider.view && provider.panel) provider.view.webview.html = provider._lastHtml
        },
        get options() { return provider._options },
        set options(o) {
          provider._options = Object.assign({}, o, { enableScripts: true })
          if (provider.view) provider.view.webview.options = provider._options
        },
        postMessage: (m) => provider.view ? provider.view.webview.postMessage(m) : Promise.resolve(false),
        asWebviewUri: (uri) => provider.view ? provider.view.webview.asWebviewUri(uri) : uri,
        onDidReceiveMessage: (fn) => {
          // One preview handler at a time (setupPreview and the multi-file preview register again)
          provider._handler = fn
          return { dispose: () => { if (provider._handler === fn) provider._handler = null } }
        },
        get cspSource() { return provider.view ? provider.view.webview.cspSource : '' },
      },
      get title() { return title },
      set title(t) {
        title = t
        provider.postHeaderState()
      },
      get visible() { return !!(provider.view && provider.view.visible) },
      get viewColumn() { return undefined },
      onDidChangeViewState: () => ({ dispose() {} }),
      onDidDispose: (fn) => {
        disposeCallbacks.push(fn)
        return { dispose: () => { const i = disposeCallbacks.indexOf(fn); if (i >= 0) disposeCallbacks.splice(i, 1) } }
      },
      /** Closes the preview: the view shows the start page again. */
      dispose: () => provider._closePanel(),
      _fireDispose: () => disposeCallbacks.splice(0).forEach(fn => { try { fn() } catch (e) { console.error(e) } }),
    }
    return this.panel
  }

  _closePanel() {
    const panel = this.panel
    if (!panel) return
    this.panel = null
    this._handler = null
    this._lastHtml = null
    panel._fireDispose()
    if (this.view) this.showStartPage()
  }

  /** Sends the current header state to the webview (no reload). */
  postHeaderState() {
    if (!this.view || !this.panel) return
    this.view.webview.postMessage({ type: 'spHeader', state: this._headerState() })
  }

  _headerState() {
    const s = Object.assign({ tracking: false, canNavigate: false, isMulti: false, followDiff: true }, this.hooks.getHeaderState() || {})
    s.title = this.panel ? this.panel.title : ''
    return s
  }

  _dispatch(message) {
    if (!message) return
    if (message.type === 'spCommand') {
      if (HEADER_COMMANDS.has(message.command)) vscode.commands.executeCommand(message.command)
      return
    }
    if (message.type === 'spClosePreview') { this._closePanel(); return }
    if (message.type === 'spEnablePreview') { this.hooks.onEnable(); return }
    if (message.type === 'spLive') { (this.hooks.onLive || this.hooks.onEnable)(); return }
    if (message.type === 'spOutlineOpen') {
      this.outlineOpen = !!message.open
      if (this.outlineOpen && this.hooks.onOutlineOpen) this.hooks.onOutlineOpen()
      return
    }
    if (message.type === 'spSetFollowDiff') {
      vscode.workspace.getConfiguration('specpress').update('followDiffEditor', !!message.value, vscode.ConfigurationTarget.Global)
      return
    }
    if (this._handler) this._handler(message)
  }

  /** The page shown while no preview is active. */
  showStartPage(text) {
    if (!this.view) return
    const configured = this.hooks.isConfigured()
    const body = configured
      ? `<p>${escapeHtml(text || 'The preview shows the specification file opened in the editor, with change tracking and scroll sync.')}</p>
         <button id="enable">Enable preview</button>`
      : `<p>This workspace has no SpecPress specification root.</p>
         <p>Set <code>specpress.specificationRootPath</code> in the workspace settings to use the preview.</p>`
    this.view.webview.options = { enableScripts: true, localResourceRoots: [] }
    this.view.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
      body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 12px; }
      button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 6px 14px; cursor: pointer; }
      button:hover { background: var(--vscode-button-hoverBackground); }
      code { font-family: var(--vscode-editor-font-family); }
    </style></head><body>${body}
    <script>
      const vscode = acquireVsCodeApi();
      const b = document.getElementById('enable');
      if (b) b.addEventListener('click', () => vscode.postMessage({ type: 'spEnablePreview' }));
    </script></body></html>`
  }

  /** Adds the fixed header to a preview HTML document. */
  _decorate(html) {
    const state = JSON.stringify(this._headerState()).replace(/</g, '\\u003c')
    const outline = JSON.stringify(this._outline).replace(/</g, '\\u003c')
    const style = `<style>${HEADER_CSS}${OUTLINE_CSS}</style>`
    const header = HEADER_HTML + OUTLINE_HTML
    const script = `<script>window.__spHeaderInitial = ${state};\nwindow.__spOutlineInitial = ${outline};\n${HEADER_SCRIPT}\n${OUTLINE_SCRIPT}</script>`
    let out = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, style + '</head>') : style + html
    out = /<body[^>]*>/i.test(out) ? out.replace(/<body[^>]*>/i, m => m + header) : header + out
    out = /<\/body>/i.test(out) ? out.replace(/<\/body>(?![\s\S]*<\/body>)/i, script + '</body>') : out + script
    return out
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

const HEADER_CSS = `
#sp-header { position: fixed; top: 0; left: 0; right: 0; z-index: 10000;
  background: var(--vscode-sideBar-background, #f3f3f3); color: var(--vscode-sideBar-foreground, #333);
  border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, #ccc);
  font-family: var(--vscode-font-family, sans-serif); font-size: 12px; }
#sp-header .sp-row { display: flex; align-items: center; gap: 4px; padding: 3px 6px; }
#sp-header .sp-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#sp-header button { flex: 0 0 auto; background: transparent; color: inherit; border: 1px solid transparent;
  border-radius: 3px; padding: 1px 6px; cursor: pointer; font: inherit; }
#sp-header button:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, rgba(0,0,0,.08)); }
#sp-header button:disabled { opacity: .4; cursor: default; }
#sp-header button.sp-on { border-color: var(--vscode-focusBorder, #0078d4); }
#sp-header .sp-more { display: none; padding: 4px 8px 6px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, #ddd); }
#sp-header.sp-expanded .sp-more { display: block; }
#sp-header label { cursor: pointer; }
/* Bar over the preview element of the editor's cursor line (scrollSync.js), while the editor
   drives the sync. Spans almost the page width; multiply keeps the text dark. */
#sp-cursor-hl { position: absolute; left: 2px; right: 2px; display: none; pointer-events: none; z-index: 9999;
  background: rgba(255, 196, 0, 0.16); mix-blend-mode: multiply; border-radius: 2px;
  border-left: 4px solid rgba(230, 160, 0, 0.85); border-right: 4px solid rgba(230, 160, 0, 0.85); }
`

const HEADER_HTML = `<div id="sp-header">
  <div class="sp-row">
    <button id="sp-outline-btn" title="Document outline">Outline</button>
    <span class="sp-title" id="sp-title"></span>
    <button id="sp-prev" title="Previous tracked change (Shift+Alt+F5)">&#9650;</button>
    <button id="sp-next" title="Next tracked change (Alt+F5)">&#9660;</button>
    <button id="sp-track" title="Change tracking on/off">Changes</button>
    <button id="sp-multi" title="Multi-page preview: entire specification, a recent selection, or choose (Ctrl+Shift+M: the last one)">Multi</button>
    <button id="sp-live" title="Back to the live preview of the file in the editor">Live</button>
    <button id="sp-expand" title="More options">&#8943;</button>
    <button id="sp-close" title="Close the preview">&#10005;</button>
  </div>
  <div class="sp-more">
    <label><input type="checkbox" id="sp-follow"> Follow git diffs (preview shows the versions of an open git diff)</label>
  </div>
</div>`

// Runs in the webview. Shares the VS Code API object with scrollSync.js (acquireVsCodeApi
// may only be called once per page) and provides the header height for scroll sync.
const HEADER_SCRIPT = `
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const header = document.getElementById('sp-header');
  const $ = (id) => document.getElementById(id);
  window.__spHeaderHeight = () => header ? header.offsetHeight : 0;
  const pad = () => {
    document.body.style.paddingTop = (header.offsetHeight + 8) + 'px';
    if (window.__spOutlineLayout) window.__spOutlineLayout();
  };
  let state = window.__spHeaderInitial || {};
  function render() {
    $('sp-title').textContent = state.title || '';
    $('sp-title').title = state.title || '';
    $('sp-prev').disabled = !state.canNavigate;
    $('sp-next').disabled = !state.canNavigate;
    $('sp-track').classList.toggle('sp-on', !!state.tracking);
    $('sp-track').textContent = state.tracking ? 'Changes \\u2713' : 'Changes';
    $('sp-track').disabled = !!state.isMulti;
    $('sp-multi').style.display = state.isMulti ? 'none' : '';
    $('sp-live').style.display = state.isMulti ? '' : 'none';
    $('sp-follow').checked = state.followDiff !== false;
    pad();
  }
  const cmd = (command) => api.postMessage({ type: 'spCommand', command });
  $('sp-prev').addEventListener('click', () => cmd('specpress.previousChange'));
  $('sp-next').addEventListener('click', () => cmd('specpress.nextChange'));
  $('sp-track').addEventListener('click', () => cmd(state.tracking ? 'specpress.disableChangeTracking' : 'specpress.toggleChangeTracking'));
  $('sp-multi').addEventListener('click', () => cmd('specpress.chooseMultiPreview'));
  $('sp-live').addEventListener('click', () => api.postMessage({ type: 'spLive' }));
  $('sp-close').addEventListener('click', () => api.postMessage({ type: 'spClosePreview' }));
  $('sp-expand').addEventListener('click', () => { header.classList.toggle('sp-expanded'); pad(); });
  $('sp-follow').addEventListener('change', (e) => api.postMessage({ type: 'spSetFollowDiff', value: e.target.checked }));
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'spHeader') { state = e.data.state || {}; render(); }
  });
  window.addEventListener('resize', pad);
  render();
})();
`

// ── Document outline (header button "Outline") ─────────────────────────────────────
// Numbered headings of all files (sent by the extension, see outline.js) as a foldable
// tree on the left of the page. Wide view: the page moves right (split). Narrow view: the
// outline lies over the page and closes after a click on a heading. Open state, width and
// folding survive reloads (webview state).

const OUTLINE_MIN_PAGE = 450 // page width if the stylesheet sets no max-width

const OUTLINE_CSS = `
#sp-outline { position: fixed; left: 0; bottom: 0; top: 30px; width: 260px; display: none; flex-direction: column;
  z-index: 10001; background: var(--vscode-sideBar-background, #f3f3f3); color: var(--vscode-sideBar-foreground, #333);
  border-right: 1px solid var(--vscode-sideBarSectionHeader-border, #ccc);
  font-family: var(--vscode-font-family, sans-serif); font-size: 12px; }
body.sp-outline-open #sp-outline { display: flex; }
body.sp-outline-overlay #sp-outline { box-shadow: 3px 0 10px rgba(0,0,0,.3); }
#sp-outline .sp-ol-tools { flex: 0 0 auto; display: flex; gap: 4px; padding: 3px 6px;
  border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, #ddd); }
#sp-outline .sp-ol-tools button { background: transparent; color: inherit; border: 1px solid transparent; border-radius: 3px;
  padding: 1px 6px; cursor: pointer; font: inherit; }
#sp-outline .sp-ol-tools button:hover { background: var(--vscode-toolbar-hoverBackground, rgba(0,0,0,.08)); }
#sp-ol-list { flex: 1 1 auto; overflow: auto; padding: 2px 0 6px; }
#sp-outline .sp-ol-row { display: flex; align-items: baseline; white-space: nowrap; cursor: pointer; padding: 1px 6px 1px 0; }
#sp-outline .sp-ol-row:hover { background: var(--vscode-list-hoverBackground, rgba(0,0,0,.06)); }
#sp-outline .sp-ol-row.sp-ol-current { background: var(--vscode-list-inactiveSelectionBackground, rgba(0,120,212,.15)); font-weight: 600; }
#sp-outline .sp-ol-twisty { flex: 0 0 14px; width: 14px; text-align: center; opacity: .75; }
#sp-outline .sp-ol-num { margin-right: 6px; }
#sp-outline .sp-ol-title { overflow: hidden; text-overflow: ellipsis; }
#sp-outline .sp-ol-msg { padding: 6px 8px; opacity: .8; white-space: normal; }
#sp-ol-handle { position: absolute; top: 0; bottom: 0; right: -3px; width: 6px; cursor: col-resize; }
body.sp-outline-split #sp-cursor-hl { left: calc(var(--sp-outline-w, 260px) + 6px); }
`

const OUTLINE_HTML = `<div id="sp-outline">
  <div class="sp-ol-tools">
    <button id="sp-ol-expand" title="Show all sub-sections">Expand</button>
    <button id="sp-ol-collapse" title="Hide all sub-sections">Collapse</button>
    <button id="sp-ol-default" title="Show levels 1 to 4, hide deeper sub-sections">Default</button>
  </div>
  <div id="sp-ol-list"></div>
  <div id="sp-ol-handle" title="Drag to change the width"></div>
</div>`

const OUTLINE_SCRIPT = `
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const $ = (id) => document.getElementById(id);
  const box = $('sp-outline'), list = $('sp-ol-list'), btn = $('sp-outline-btn');
  if (!box || !list || !btn) return;
  const DEFAULT_OPEN_LEVELS = 4; // headings of level 1-4 are shown, deeper ones folded
  const saved = ((api.getState && api.getState()) || {}).outline || {};
  const ol = { open: !!saved.open, width: saved.width || 260, folded: saved.folded || {} };
  let data = window.__spOutlineInitial || { items: [], message: '' };
  let currentIdx = -1;

  function save() {
    if (!api.getState) return;
    const st = api.getState() || {};
    st.outline = { open: ol.open, width: ol.width, folded: ol.folded };
    api.setState(st);
  }
  const headerH = () => (window.__spHeaderHeight ? window.__spHeaderHeight() : 0);
  // The outline lies over the page if the page would get less than its own width next to
  // it (max-width of the page in the stylesheet, e.g. 750px in the built-in 3GPP CSS).
  let pageWidth = 0;
  function pageMaxWidth() {
    if (!pageWidth) {
      const mw = parseFloat(getComputedStyle(document.body).maxWidth);
      pageWidth = isFinite(mw) && mw > 0 ? mw : ${OUTLINE_MIN_PAGE};
    }
    return pageWidth;
  }
  const overlay = () => window.innerWidth - ol.width - 12 < pageMaxWidth();

  // Heading element of an outline item: by its reference anchor (sec_5_1), else by its
  // number (folder headings generated by the preview have other ids)
  let byNumber = null;
  function findHeading(it) {
    const el = document.getElementById(it.anchor);
    if (el) return el;
    if (!byNumber) {
      byNumber = new Map();
      document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(h => {
        const n = (h.textContent || '').trim().split(/\\s+/)[0];
        if (n && !byNumber.has(n)) byNumber.set(n, h);
      });
    }
    return byNumber.get(it.number) || null;
  }

  function layout() {
    const body = document.body;
    body.classList.toggle('sp-outline-open', ol.open);
    body.classList.toggle('sp-outline-overlay', ol.open && overlay());
    body.classList.toggle('sp-outline-split', ol.open && !overlay());
    const w = Math.max(120, Math.min(ol.width, window.innerWidth - (overlay() ? 40 : 200)));
    box.style.width = w + 'px';
    box.style.top = headerH() + 'px';
    body.style.setProperty('--sp-outline-w', w + 'px');
    body.style.paddingLeft = ol.open && !overlay() ? (w + 12) + 'px' : '';
    btn.classList.toggle('sp-on', ol.open);
  }
  window.__spOutlineLayout = layout;

  const hasChildren = (i) => i + 1 < data.items.length && data.items[i + 1].level > data.items[i].level;
  const keyOf = (it) => it.anchor + '|' + it.number;
  const expanded = (i) => {
    const f = ol.folded[keyOf(data.items[i])];
    return f === undefined ? data.items[i].level < DEFAULT_OPEN_LEVELS : !f;
  };

  function render() {
    list.textContent = '';
    if (!data.items.length) {
      const m = document.createElement('div');
      m.className = 'sp-ol-msg';
      m.textContent = data.message || 'Loading the outline...';
      list.appendChild(m);
      return;
    }
    let hideBelow = Infinity;
    data.items.forEach((it, i) => {
      if (it.level > hideBelow) return;
      hideBelow = Infinity;
      const row = document.createElement('div');
      row.className = 'sp-ol-row';
      row.dataset.idx = i;
      row.style.paddingLeft = ((it.level - 1) * 12) + 'px';
      row.title = it.number + ' ' + it.title;
      const tw = document.createElement('span');
      tw.className = 'sp-ol-twisty';
      if (hasChildren(i)) {
        tw.textContent = expanded(i) ? '\\u25BE' : '\\u25B8';
        tw.dataset.toggle = '1';
        if (!expanded(i)) hideBelow = it.level;
      }
      const num = document.createElement('span');
      num.className = 'sp-ol-num';
      num.textContent = it.number;
      const title = document.createElement('span');
      title.className = 'sp-ol-title';
      title.textContent = it.title;
      row.append(tw, num, title);
      list.appendChild(row);
    });
    markCurrent(true);
  }

  // Click: twisty folds/unfolds, the row jumps to the section
  list.addEventListener('click', (e) => {
    const row = e.target.closest && e.target.closest('.sp-ol-row');
    if (!row) return;
    const i = parseInt(row.dataset.idx);
    const it = data.items[i];
    if (e.target.dataset && e.target.dataset.toggle) {
      ol.folded[keyOf(it)] = expanded(i);
      save();
      render();
      return;
    }
    gotoItem(it);
  });

  function gotoItem(it) {
    const target = findHeading(it);
    if (target) {
      // Rendered: jump there; the preview drives, so the editor follows
      api.postMessage({ type: 'focus' });
      window.scrollTo(0, target.getBoundingClientRect().top + window.scrollY - headerH() - 4);
    } else {
      // Not rendered (outside the live preview's window): open it, the preview follows
      api.postMessage({ type: 'openFile', sourceFile: it.file, sourceLine: it.line, atTop: true });
    }
    if (overlay()) setOpen(false);
  }

  function setAll(fold) {
    data.items.forEach((it, i) => { if (hasChildren(i)) ol.folded[keyOf(it)] = fold; });
    save();
    render();
  }
  $('sp-ol-expand').addEventListener('click', () => setAll(false));
  $('sp-ol-collapse').addEventListener('click', () => setAll(true));
  // Default: as when opened (levels 1-4 shown, deeper ones folded)
  $('sp-ol-default').addEventListener('click', () => { ol.folded = {}; save(); render(); });

  function setOpen(open) {
    ol.open = open;
    save();
    layout();
    api.postMessage({ type: 'spOutlineOpen', open });
    if (open) render();
  }
  btn.addEventListener('click', () => setOpen(!ol.open));

  // Width: drag the right edge
  $('sp-ol-handle').addEventListener('mousedown', (e) => {
    e.preventDefault();
    const move = (ev) => { ol.width = Math.max(120, ev.clientX); layout(); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); save(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  // Current section: the last heading at or above the top of the preview (below the header)
  function markCurrent(force) {
    if (!ol.open || !data.items.length) return;
    const top = headerH() + 8;
    let idx = -1;
    for (let i = 0; i < data.items.length; i++) {
      const el = findHeading(data.items[i]);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= top) idx = i; else break;
    }
    if (idx === currentIdx && !force) return;
    currentIdx = idx;
    let row = null;
    list.querySelectorAll('.sp-ol-row').forEach(r => {
      const i = parseInt(r.dataset.idx);
      r.classList.remove('sp-ol-current');
      if (idx >= 0 && i <= idx) row = r; // folded: the nearest visible heading above
    });
    if (row) {
      row.classList.add('sp-ol-current');
      const rr = row.getBoundingClientRect(), lr = list.getBoundingClientRect();
      if (rr.top < lr.top || rr.bottom > lr.bottom) row.scrollIntoView({ block: 'nearest' });
    }
  }
  let rafPending = false;
  window.addEventListener('scroll', () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; markCurrent(false); });
  }, { passive: true });

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'spOutline') { data = e.data.outline || { items: [], message: '' }; if (ol.open) render(); }
  });
  window.addEventListener('resize', layout);

  layout();
  if (ol.open) {
    render();
    api.postMessage({ type: 'spOutlineOpen', open: true }); // after a reload: make sure the extension sends the outline
    setTimeout(() => markCurrent(true), 300);
  }
})();
`

module.exports = { PreviewViewProvider, VIEW_ID }
