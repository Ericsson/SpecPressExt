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
const { NONCE, withCsp } = require('./webviewUtils')

const VIEW_ID = 'specpressPreview'

/** Commands the header buttons may run */
const HEADER_COMMANDS = new Set([
  'specpress.previousChange', 'specpress.nextChange',
  'specpress.toggleChangeTracking', 'specpress.disableChangeTracking',
  'specpress.restoreMultiPreview', 'specpress.chooseMultiPreview', 'specpress.checkSpecLinks',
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

  /** Branch of the working copy for the heading of "Releases and CRs" (hooks.getSelectedBranch). */
  _selected() {
    try { return this.hooks.getSelectedBranch ? this.hooks.getSelectedBranch() : undefined } catch (e) { return undefined }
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

  /**
   * Sends a message of the export form (exportForm.js) to the view, also while it shows
   * the start page. Form data is kept, so a reload of the preview renders the form at once.
   */
  postExport(message) {
    if (message.type === 'spExportData' || message.type === 'spExportShow') this._exportData = message.data
    if (message.type === 'spExportShow') this._exportExpanded = true
    if (this.view) this.view.webview.postMessage(message)
  }

  /** Sends a message to the view (preview page or start page). */
  postToView(message) {
    if (this.view) this.view.webview.postMessage(message)
  }

  resolveWebviewView(view) {
    this.view = view
    view.webview.options = this._options
    view.webview.onDidReceiveMessage(m => this._dispatch(m))
    view.onDidDispose(() => {
      this.view = null
      this._closePanel()
    })
    if (this.panel && this._lastHtml) this._setHtml(this._lastHtml)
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
          if (provider.view && provider.panel) provider._setHtml(provider._lastHtml)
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
    if (typeof message.type === 'string' && message.type.startsWith('spExport')) {
      if (this.hooks.onExportMessage) Promise.resolve(this.hooks.onExportMessage(message)).catch(e => console.error('[SpecPress] export form:', e))
      return
    }
    if (typeof message.type === 'string' && message.type.startsWith('spRel')) {
      if (this.hooks.onReleaseMessage) Promise.resolve(this.hooks.onReleaseMessage(message)).catch(e => console.error('[SpecPress] release section:', e))
      return
    }
    if (this._handler) this._handler(message)
  }

  /** The page shown while no preview is active. */
  showStartPage(text) {
    if (!this.view) return
    const configured = this.hooks.isConfigured()
    const body = configured
      ? `${text ? `<p>${escapeHtml(text)}</p>` : ''}
         <button id="enable" title="The preview shows the specification file opened in the editor, with change tracking and scroll sync.">Enable preview</button>`
      : `<p>This workspace has no SpecPress specification root.</p>
         <p>Set <code>specpress.specificationRootPath</code> in the workspace settings to use the preview.</p>`
    this.view.webview.options = { enableScripts: true, localResourceRoots: [] }
    const exportData = JSON.stringify(this._exportData || null).replace(/</g, '\\u003c')
    const exportPart = configured ? `<div class="sp-start-export">${sectionsHtml(this._selected())}</div>` : ''
    this.view.webview.html = withCsp(`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
      body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 12px; }
      button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 6px 14px; cursor: pointer; }
      button:hover { background: var(--vscode-button-hoverBackground); }
      code { font-family: var(--vscode-editor-font-family); }
      .sp-start-export { margin-top: 18px; padding-top: 8px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, #ccc); font-size: 12px; }
      ${SECTIONS_CSS}
      ${EXPORT_CSS}
      ${RELEASE_CSS}
    </style></head><body>${body}${exportPart}
    <script nonce="${NONCE}">
      const vscode = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
      const b = document.getElementById('enable');
      if (b) b.addEventListener('click', () => vscode.postMessage({ type: 'spEnablePreview' }));
      window.__spExportInitial = ${exportData};
      window.__spExportStandalone = true;
    </script>${configured ? `<script nonce="${NONCE}">${SECTIONS_SCRIPT}\n${EXPORT_SCRIPT}\n${RELEASE_SCRIPT}</script>` : ''}</body></html>`, this.view.webview)
  }

  /**
   * Shows a preview document in the view. The CSP allows only the extension's own scripts
   * (nonce), not scripts in the rendered markdown; images may also come from https: URLs.
   */
  _setHtml(html) {
    if (this.view) this.view.webview.html = withCsp(html, this.view.webview, { remoteImages: true })
  }

  /** Adds the fixed header to a preview HTML document. */
  _decorate(html) {
    const state = JSON.stringify(this._headerState()).replace(/</g, '\\u003c')
    const outline = JSON.stringify(this._outline).replace(/</g, '\\u003c')
    const exportData = JSON.stringify(this._exportData || null).replace(/</g, '\\u003c')
    const style = `<style>${HEADER_CSS}${OUTLINE_CSS}${SECTIONS_CSS}${EXPORT_CSS}${RELEASE_CSS}</style>`
    const header = HEADER_HTML.replace('<!--SP-EXPORT-->', sectionsHtml(this._selected())) + OUTLINE_HTML
    const script = `<script nonce="${NONCE}">window.__spHeaderInitial = ${state};\nwindow.__spOutlineInitial = ${outline};\nwindow.__spOutlineOpen = ${this.outlineOpen ? 'true' : 'false'};\nwindow.__spExportInitial = ${exportData};\nwindow.__spExportExpand = ${this._exportExpanded ? 'true' : 'false'};\n${HEADER_SCRIPT}\n${OUTLINE_SCRIPT}\n${SECTIONS_SCRIPT}\n${EXPORT_SCRIPT}\n${RELEASE_SCRIPT}</script>`
    this._exportExpanded = false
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
  border: 1px solid var(--vscode-button-background, #0078d4); border-radius: 3px;
  font-family: var(--vscode-font-family, sans-serif); font-size: 12px; }
#sp-header .sp-row { display: flex; align-items: center; gap: 4px; padding: 3px 6px; }
#sp-header .sp-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#sp-header button { flex: 0 0 auto; background: transparent; color: inherit; border: 1px solid transparent;
  border-radius: 3px; padding: 1px 6px; cursor: pointer; font: inherit; }
#sp-header button:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, rgba(0,0,0,.08)); }
#sp-header button:disabled { opacity: .4; cursor: default; }
#sp-header button.sp-on { border-color: var(--vscode-focusBorder, #0078d4); }
#sp-header .sp-more { display: none; padding: 4px 8px 6px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, #ddd);
  max-height: 70vh; overflow: auto; }
#sp-header.sp-expanded .sp-more { display: block; }
/* While a version list of the export form is open, the options area may use (almost) the
   whole height of the view, so that the list is not cut off at the header's lower edge */
#sp-header.sp-tall .sp-more { max-height: calc(100vh - 40px); }
/* The options button (Releases and CRs; Export) stands out */
#sp-header #sp-expand { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff);
  border-color: transparent; font-weight: bold; padding: 1px 8px; }
#sp-header #sp-expand:hover { background: var(--vscode-button-hoverBackground, #026ec1); }
#sp-header.sp-expanded #sp-expand { outline: 2px solid var(--vscode-focusBorder, #0078d4); outline-offset: 1px; }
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
    <button id="sp-prev" title="Previous tracked change">&#9650;</button>
    <button id="sp-next" title="Next tracked change">&#9660;</button>
    <button id="sp-track" title="Change tracking on/off">Changes</button>
    <button id="sp-multi" title="Multi-page preview: entire specification, a recent selection, or choose (Ctrl+Shift+M: the last one)">Multi</button>
    <button id="sp-live" title="Back to the live preview of the file in the editor">Live</button>
    <button id="sp-check" title="Check linked files and cross references of the entire specification (Problems panel)">Check</button>
    <button id="sp-expand" title="More options">&#8943;</button>
    <button id="sp-close" title="Close the preview">&#10005;</button>
  </div>
  <div class="sp-more">
    <label><input type="checkbox" id="sp-follow"> Follow git diffs (preview shows the versions of an open git diff)</label>
    <!--SP-EXPORT-->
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
  // The unfolded options area (export form) stays open across reloads (live update while typing)
  function saveExpanded() {
    if (!api.getState) return;
    const st = api.getState() || {};
    st.headerExpanded = header.classList.contains('sp-expanded');
    api.setState(st);
  }
  if (((api.getState && api.getState()) || {}).headerExpanded || window.__spExportExpand) header.classList.add('sp-expanded');
  if (window.__spExportExpand) saveExpanded();
  // Options area and outline exclude each other (both open crowd the view and overlap)
  window.__spExpandHeader = () => { header.classList.add('sp-expanded'); saveExpanded(); pad(); if (window.__spOutlineClose) window.__spOutlineClose(); };
  window.__spCollapseHeader = () => { if (!header.classList.contains('sp-expanded')) return; header.classList.remove('sp-expanded'); saveExpanded(); pad(); };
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
  $('sp-check').addEventListener('click', () => cmd('specpress.checkSpecLinks'));
  $('sp-close').addEventListener('click', () => api.postMessage({ type: 'spClosePreview' }));
  $('sp-expand').addEventListener('click', () => {
    header.classList.toggle('sp-expanded');
    saveExpanded();
    pad();
    if (header.classList.contains('sp-expanded') && window.__spOutlineClose) window.__spOutlineClose();
    // Opening the options: fresh version list (tags, branches, commits) for the export form
    if (header.classList.contains('sp-expanded')) api.postMessage({ type: 'spExportInit', refresh: true });
  });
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
  // Open state from the extension: closed after VS Code starts, kept across reloads of the preview
  const ol = { open: window.__spOutlineOpen !== undefined ? !!window.__spOutlineOpen : !!saved.open, width: saved.width || 260, folded: saved.folded || {} };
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
    // Outline and options area exclude each other
    if (open && window.__spCollapseHeader) window.__spCollapseHeader();
    save();
    layout();
    api.postMessage({ type: 'spOutlineOpen', open });
    if (open) render();
  }
  btn.addEventListener('click', () => setOpen(!ol.open));
  window.__spOutlineClose = () => { if (ol.open) setOpen(false); };
  // Both restored open (e.g. the export form shown from the Explorer): the options area wins
  const hdr = document.getElementById('sp-header');
  if (ol.open && hdr && hdr.classList.contains('sp-expanded')) setOpen(false);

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

// ── Export form (in the header's options area "⋯", and on the start page) ─────────────
// Extension side: exportForm.js. All options side by side; the settings are kept per
// workspace by the extension (spExportChange) and survive reloads of the preview.

const EXPORT_CSS = `
#sp-export { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, #ddd); }
#sp-export .sp-ex-title { font-weight: 600; margin-bottom: 4px; }
#sp-export .sp-ex-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
#sp-export .sp-ex-lbl { flex: 0 0 82px; opacity: .85; }
#sp-export .sp-ex-hint { opacity: .75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
#sp-export button { background: transparent; color: inherit; border: 1px solid var(--vscode-input-border, #bbb); border-radius: 3px;
  padding: 1px 7px; cursor: pointer; font: inherit; }
#sp-export button:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, rgba(0,0,0,.08)); }
#sp-export button:disabled { opacity: .4; cursor: default; }
#sp-export button.sp-on { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); border-color: transparent; }
#sp-export button.sp-ex-go { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); border-color: transparent; padding: 3px 14px; }
#sp-export button.sp-ex-go:hover:not(:disabled), #sp-export button.sp-on:hover:not(:disabled) { background: var(--vscode-button-hoverBackground, #026ec1); }
#sp-export input[type=text], #sp-export select { background: var(--vscode-input-background, #fff); color: var(--vscode-input-foreground, #333);
  border: 1px solid var(--vscode-input-border, #bbb); border-radius: 2px; padding: 2px 4px; font: inherit; min-width: 0; }
#sp-export .sp-ex-ver { display: flex; align-items: center; gap: 4px; margin: 3px 0; flex-wrap: wrap; }
#sp-export .sp-ex-ver .sp-ex-lbl { flex-basis: 82px; }
#sp-export .sp-ex-combo { position: relative; flex: 1 1 150px; min-width: 120px; }
#sp-export .sp-ex-combo input { width: 100%; box-sizing: border-box; }
#sp-export .sp-ex-author { flex: 0 1 110px; width: 110px; }
#sp-export .sp-ex-dd { position: absolute; left: 0; right: 0; top: 100%; z-index: 20000; max-height: min(65vh, 460px); overflow: auto; display: none;
  background: var(--vscode-dropdown-background, #fff); color: var(--vscode-dropdown-foreground, #333);
  border: 1px solid var(--vscode-dropdown-border, #bbb); box-shadow: 0 2px 8px rgba(0,0,0,.25); }
#sp-export .sp-ex-dd.sp-open { display: block; }
#sp-export .sp-ex-opt { padding: 2px 6px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#sp-export .sp-ex-opt:hover, #sp-export .sp-ex-opt.sp-active { background: var(--vscode-list-hoverBackground, rgba(0,0,0,.08)); }
#sp-export .sp-ex-badge { display: inline-block; font-size: 10px; padding: 0 4px; margin-right: 5px; border-radius: 3px;
  background: var(--vscode-badge-background, #ddd); color: var(--vscode-badge-foreground, #333); }
#sp-export .sp-ex-badge.sp-tag { background: #c68400; color: #fff; }
#sp-export .sp-ex-sub { opacity: .7; margin-left: 6px; }
#sp-export .sp-ex-opt.sp-ex-untagged { padding-left: 26px; opacity: .9; }
#sp-export .sp-ex-opt.sp-ex-back { font-weight: 600; border-bottom: 1px solid var(--vscode-dropdown-border, #ccc); position: sticky; top: 0;
  background: var(--vscode-dropdown-background, #fff); }
#sp-export .sp-ex-tagname { font-weight: 600; margin-right: 6px; }
#sp-export .sp-ex-opt.sp-ex-toggle { opacity: .9; border-bottom: 1px solid var(--vscode-dropdown-border, #ccc); }
#sp-export .sp-ex-hash { font-family: var(--vscode-editor-font-family, monospace); }
#sp-export .sp-ex-more { float: right; opacity: .6; }
#sp-export .sp-ex-folderin { flex: 1 1 150px; }
#sp-export .sp-ex-name { flex: 1 1 150px; }
#sp-export .sp-ex-status { opacity: .8; }
/* "CR DIFF against its target": highlighted, it sets both versions at once */
#sp-export button.sp-ex-crdiff { border: 1px solid var(--vscode-button-background, #0078d4); color: var(--vscode-textLink-foreground, #0078d4); font-weight: 600; }
#sp-export button.sp-ex-crdiff:hover:not(:disabled) { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); }
`

const EXPORT_HTML = `<div id="sp-export"><div class="sp-ex-body">Loading...</div></div>`

// ── Foldable sections of the options area ("⋯") ────────────────────────────────────
const SECTIONS_CSS = `
.sp-sec { margin-top: 6px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, #ddd); padding-top: 4px; }
.sp-sec-head { cursor: pointer; font-weight: 600; user-select: none; padding: 2px 0; }
.sp-sec-sel { font-weight: normal; opacity: .75; margin-left: 8px; }
.sp-sec-sel:empty { display: none; }
.sp-sec-head::before { content: '\\25B8'; display: inline-block; width: 14px; opacity: .75; }
.sp-sec.sp-open > .sp-sec-head::before { content: '\\25BE'; }
.sp-sec-body { display: none; padding: 2px 0 4px 14px; }
.sp-sec.sp-open > .sp-sec-body { display: block; }
#sp-export { margin-top: 0; padding-top: 0; border-top: none; }
`

const SECTIONS_SCRIPT = `
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const secs = Array.from(document.querySelectorAll('.sp-sec'));
  const saved = ((api.getState && api.getState()) || {}).sections || {};
  const save = () => {
    if (!api.getState) return;
    const st = api.getState() || {};
    st.sections = {};
    secs.forEach(s => { st.sections[s.dataset.sec] = s.classList.contains('sp-open'); });
    api.setState(st);
  };
  const opened = (name) => {
    if (name === 'rel') api.postMessage({ type: 'spRelInit' });
    if (name === 'export') api.postMessage({ type: 'spExportInit', refresh: true });
  };
  // Restore the open section (only one, also if an older state had several open)
  const savedOpen = secs.find(s => saved[s.dataset.sec])
  secs.forEach(s => {
    if (s === savedOpen) s.classList.add('sp-open');
    s.querySelector('.sp-sec-head').addEventListener('click', () => {
      s.classList.toggle('sp-open');
      // One section at a time: opening one folds the others
      if (s.classList.contains('sp-open')) secs.forEach(o => { if (o !== s) o.classList.remove('sp-open'); });
      save();
      if (s.classList.contains('sp-open')) opened(s.dataset.sec);
    });
  });
  window.__spOpenSection = (name) => {
    const s = secs.find(x => x.dataset.sec === name);
    if (s && !s.classList.contains('sp-open')) {
      s.classList.add('sp-open');
      secs.forEach(o => { if (o !== s) o.classList.remove('sp-open'); });
      save();
    }
  };
  window.__spSectionOpen = (name) => { const s = secs.find(x => x.dataset.sec === name); return !!(s && s.classList.contains('sp-open')); };
})();
`

/**
 * "selected: main", "selected: Rel-20", "selected: CR 'name'" for the heading of "Releases and CRs".
 * Same rules in the webview (RELEASE_SCRIPT, selectedLabel there).
 * @param {string|null|undefined} branch - undefined: unknown (no git); null: no branch (detached).
 */
function selectedLabel(branch) {
  if (branch === undefined) return ''
  if (!branch) return 'selected: no branch'
  return /^(main|master)$/i.test(branch) || /^rel(?:ease)?[-_/ ]?\d+/i.test(branch) ? `selected: ${branch}` : `selected: CR '${branch}'`
}

const sectionsHtml = (selected) => `
<div class="sp-sec" data-sec="rel"><div class="sp-sec-head" title="Switch the working copy to a release or to a CR branch">Releases and CRs<span class="sp-sec-sel">${escapeHtml(selectedLabel(selected))}</span></div>
  <div class="sp-sec-body"><div id="sp-release">Loading...</div></div></div>
<div class="sp-sec" data-sec="export"><div class="sp-sec-head" title="Export to DOCX or HTML">Export</div>
  <div class="sp-sec-body">${EXPORT_HTML}</div></div>`

// ── "Releases and CRs" section (extension side: releaseForm.js) ──────────────────
const RELEASE_CSS = `
#sp-release .sp-rel-cur { margin: 2px 0 6px; line-height: 1.5; }
#sp-release .sp-rel-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
#sp-release button { background: transparent; color: inherit; border: 1px solid var(--vscode-input-border, #bbb); border-radius: 3px;
  padding: 1px 7px; cursor: pointer; font: inherit; }
#sp-release button:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, rgba(0,0,0,.08)); }
#sp-release button:disabled { opacity: .4; cursor: default; }
#sp-release button.sp-on { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); border-color: transparent; }
#sp-release button.sp-rel-go { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); border-color: transparent; padding: 2px 12px; }
/* Highlighted buttons keep their style when hovered (the general hover rule above is more specific) */
#sp-release button.sp-rel-go:hover:not(:disabled), #sp-release button.sp-on:hover:not(:disabled) { background: var(--vscode-button-hoverBackground, #026ec1); }
/* A "Switch to" button without a choice (or with the working copy's branch) is grey, not a faded blue */
#sp-release button.sp-rel-go:disabled { background: var(--vscode-button-secondaryBackground, #e0e0e0); color: var(--vscode-button-secondaryForeground, #666); opacity: .6; }
#sp-release fieldset.sp-rel-box { border: 1px solid var(--vscode-widget-border, var(--vscode-input-border, #bbb)); border-radius: 4px; margin: 8px 0; padding: 2px 8px 6px; min-width: 0; }
#sp-release legend.sp-rel-box-title { font-size: 11px; opacity: .85; padding: 0 4px; }
#sp-release .sp-rel-foot { display: flex; justify-content: flex-end; margin: 6px 0 0; }
#sp-release .sp-rel-here { font-size: 10px; margin-left: 3px; opacity: .8; }
#sp-release .sp-rel-hint { opacity: .75; }
#sp-release .sp-rel-warn { color: var(--vscode-editorWarning-foreground, #b8860b); }
#sp-release .sp-rel-crcheck { margin: 0 0 6px; line-height: 1.4; }
#sp-release input[type=text] { background: var(--vscode-input-background, #fff); color: var(--vscode-input-foreground, #333);
  border: 1px solid var(--vscode-input-border, #bbb); border-radius: 2px; padding: 2px 4px; font: inherit; flex: 1 1 140px; min-width: 0; }
#sp-release .sp-rel-list { max-height: min(45vh, 360px); overflow: auto; border: 1px solid var(--vscode-dropdown-border, #ccc); margin: 4px 0; }
#sp-release .sp-rel-item { padding: 2px 6px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#sp-release .sp-rel-item:hover { background: var(--vscode-list-hoverBackground, rgba(0,0,0,.08)); }
#sp-release .sp-rel-item.sp-sel { background: var(--vscode-list-activeSelectionBackground, #0078d4); color: var(--vscode-list-activeSelectionForeground, #fff); }
#sp-release .sp-rel-date { opacity: .7; margin-left: 8px; font-size: 11px; }
#sp-release .sp-rel-tgt { opacity: .7; margin-left: 6px; font-size: 11px; }
`

const RELEASE_SCRIPT = `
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

  // "selected: main" / "selected: Rel-20" / "selected: CR 'name'" in the section heading (also folded;
  // same rules as selectedLabel() of the extension side)
  function showSelected() {
    if (!r || !r.hasGit || r.error) return;
    const b = r.current;
    const text = !b ? 'selected: no branch'
      : (/^(main|master)$/i.test(b) || /^rel(?:ease)?[-_/ ]?\\d+/i.test(b)) ? 'selected: ' + b : "selected: CR '" + b + "'";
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
      return \`<div class="sp-rel-item \${c.name === ui.cr ? 'sp-sel' : ''}" data-name="\${esc(c.name)}" title="\${esc(c.name + '  ' + tgt + where)}">\${esc(c.name)}\${c.name === r.current ? '<span class="sp-rel-here">(working copy)</span>' : ''}<span class="sp-rel-date">\${day(c.date)}</span><span class="sp-rel-tgt">\${esc(tgt)}\${where}</span></div>\`;
    }).join('') || '<div class="sp-rel-item" style="opacity:.7">no CR branch found</div>';
    list.querySelectorAll('.sp-rel-item[data-name]').forEach(el => el.addEventListener('click', () => { ui.cr = el.dataset.name; save(); render(); }));
    const go = box.querySelector('.sp-rel-crgo');
    if (go) { go.disabled = !ui.cr || ui.cr === r.current || r.busy; go.textContent = ui.cr ? 'Switch to ' + ui.cr : 'Switch to ...'; }
  }

  function render() {
    if (!r) { box.textContent = 'Loading...'; return; }
    if (!r.hasGit) { box.innerHTML = '<span class="sp-rel-hint">This workspace is not a git repository.</span>'; return; }
    if (r.error) { box.innerHTML = '<span class="sp-rel-warn">' + esc(r.error) + '</span>'; return; }
    const prot = r.protected || [];
    if (ui.release && !prot.some(p => p.name === ui.release)) ui.release = null;
    const changes = r.changes ? \`<span class="sp-rel-warn">\${r.changes} uncommitted change(s)</span>\` : '<span class="sp-rel-hint">no uncommitted changes</span>';
    const cr = r.crCheck;
    const crLine = !cr ? '' : cr.problems && cr.problems.length
      ? '<div class="sp-rel-crcheck sp-rel-warn">\\u26A0 ' + cr.problems.map(esc).join('<br>\\u26A0 ') + '</div>'
      : (cr.latest ? \`<div class="sp-rel-crcheck sp-rel-hint">CR based on the current version \${esc(cr.current)} (latest version on \${esc(cr.target)}) \\u2713</div>\` : '');
    box.innerHTML = \`
      <div class="sp-rel-cur">Working copy: <b>\${esc(r.current || '(no branch)')}</b>\${r.currentTarget ? ' \\u00b7 target <b>' + esc(r.currentTarget) + '</b>' : ''} \\u00b7 \${changes}
        <button class="sp-rel-refresh" title="Update the lists">&#8635;</button></div>
      \${crLine}
      <fieldset class="sp-rel-box"><legend class="sp-rel-box-title">Specification releases</legend>
        <div class="sp-rel-row">\${prot.map(p => \`<button data-rel="\${esc(p.name)}" class="\${p.name === ui.release ? 'sp-on' : ''}" title="\${esc(p.name)}">\${esc(p.name)}\${p.name === r.current ? '<span class="sp-rel-here">\\u25CF</span>' : ''}</button>\`).join('') || '<span class="sp-rel-hint">no main or Rel-x branch found</span>'}</div>
        <div class="sp-rel-foot"><button class="sp-rel-go sp-rel-relgo" \${!ui.release || r.busy || r.current === ui.release ? 'disabled' : ''}
          title="\${!ui.release ? 'Choose main or a release first' : r.current === ui.release ? 'This is the working copy' : 'Fetches and shows the latest version of ' + esc(ui.release)}">Switch to \${ui.release ? esc(ui.release) : '...'}</button></div>
      </fieldset>
      <fieldset class="sp-rel-box"><legend class="sp-rel-box-title">Change requests</legend>
        <div class="sp-rel-row"><input type="text" class="sp-rel-filter" placeholder="\${esc(crPlaceholder())}" value="\${esc(ui.filter)}">
          <label title="Also CR branches of other releases than the one chosen above"><input type="checkbox" class="sp-rel-all" \${ui.all ? 'checked' : ''}> all releases</label></div>
        <div class="sp-rel-list"></div>
        <div class="sp-rel-foot"><button class="sp-rel-go sp-rel-crgo">Switch to ...</button></div>
      </fieldset>
      \${status ? '<div class="sp-rel-hint">' + esc(status) + '</div>' : ''}\`;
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
`

const EXPORT_SCRIPT = `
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
    const vers = s.versions.map((v, i) => \`
      <div class="sp-ex-ver" data-i="\${i}">
        <span class="sp-ex-lbl">\${ORD[i] || (i + 'th revision')}</span>
        <span class="sp-ex-combo"><input type="text" class="sp-ex-vin" value="\${esc(v.label || v.ref || 'Local files')}" title="Type to filter: tags, branches, commits; or paste a hash"><div class="sp-ex-dd"></div></span>
        \${i > 0 && s.format === 'docx' ? \`<input type="text" class="sp-ex-author" value="\${esc(v.author)}" title="Author of the changes of this revision (tracked changes in Word)"><button class="sp-ex-auto" title="Auto prefill: hash and commit message">A</button>\` : ''}
        \${i > 0 ? '<button class="sp-ex-del" title="Remove this revision">&#10005;</button>' : ''}
      </div>\`).join('');
    const sel = d.selection || { text: '' };
    const docxNote = s.format === 'docx' && d.maxVersions.docx < 5
      ? (d.maxVersions.docx === 1 ? 'no Word/LibreOffice: no DIFF' : 'LibreOffice: at most 2 versions') : '';
    body.innerHTML = \`
      <div class="sp-ex-row"><span class="sp-ex-lbl">Format</span>
        <button data-format="docx" class="\${s.format === 'docx' ? 'sp-on' : ''}">DOCX</button>
        <button data-format="html" class="\${s.format === 'html' ? 'sp-on' : ''}">HTML</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl">Scope</span>
        <button data-scope="spec" class="\${s.scope === 'spec' ? 'sp-on' : ''}" title="\${esc(d.specLabel)}">Entire specification</button>
        <button data-scope="selection" class="\${s.scope === 'selection' ? 'sp-on' : ''}">Selected files</button></div>
      \${s.scope === 'selection' ? \`<div class="sp-ex-row"><span class="sp-ex-lbl"></span><span class="sp-ex-hint" title="\${esc(sel.text)}">\${esc(sel.text)}</span>
        \${sel.fromExplorer ? '<button class="sp-ex-clearsel" title="Use the file open in the editor instead of the Explorer selection">current file</button>' : ''}</div>\` : ''}
      <div class="sp-ex-row"><span class="sp-ex-lbl">Cover page</span>
        <select class="sp-ex-cover">\${d.coverOptions.map(o => \`<option value="\${o.value}" \${o.value === s.coverPage ? 'selected' : ''}>\${esc(o.label)}</option>\`).join('')}</select></div>
      \${d.crDiff ? \`<div class="sp-ex-row"><span class="sp-ex-lbl">Versions</span>
        <button class="sp-ex-crdiff" title="\${esc(CR_DIFF_TIP)}">CR DIFF against its target</button></div>\` : ''}
      \${vers}
      <div class="sp-ex-row"><span class="sp-ex-lbl"></span>
        <button class="sp-ex-add" \${s.versions.length >= maxV() ? 'disabled' : ''} title="Add a revision (DIFF with tracked changes)">+ revision</button>
        <span class="sp-ex-hint">\${s.format === 'html' ? 'HTML: at most 2 versions' : esc(docxNote)}</span></div>
      \${s.versions.length > 1 ? \`<div class="sp-ex-row"><span class="sp-ex-lbl">Sections</span>
        <button data-only="1" class="\${s.onlyChanged ? 'sp-on' : ''}">Only changed</button>
        <button data-only="0" class="\${!s.onlyChanged ? 'sp-on' : ''}">All selected</button></div>\` : ''}
      <div class="sp-ex-row"><span class="sp-ex-lbl">Folder</span>
        <input type="text" class="sp-ex-folderin" value="\${esc(s.folder || d.folder)}" title="Target folder of the export">
        <button class="sp-ex-folder" title="Choose the target folder (opens in the folder entered here)">Choose ...</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl">File name</span>
        <input type="text" class="sp-ex-name" value="\${esc(s.fileNameEdited && s.fileName ? s.fileName : d.suggestedName)}">
        <button class="sp-ex-rename" title="Back to the proposed name">&#8635;</button></div>
      <div class="sp-ex-row"><span class="sp-ex-lbl"></span>
        <button class="sp-ex-go" \${d.running ? 'disabled' : ''}>Export</button>
        <button class="sp-ex-open" title="Open the export folder in the system's file manager">Open folder</button>
        <span class="sp-ex-status">\${esc(status)}</span></div>\`;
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
      html += \`<div class="sp-ex-opt \${cls}" data-a="\${actions.length - 1}" title="\${esc(title)}">\${inner}</div>\`;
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
        opt('', b.name, \`\${badge ? '<span class="sp-ex-badge">' + badge + '</span>' : ''}\${esc(b.label)}<span class="sp-ex-more">&#9656;</span>\`, () => openBranch(row, b.name));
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
            opt('', title, \`<span class="sp-ex-badge sp-tag">TAG</span><span class="sp-ex-tagname">\${esc(v.tags.join(', '))}</span>\${latest}<span class="sp-ex-hash">\${esc(v.shortHash)}</span><span class="sp-ex-sub">\${esc(v.subject)}</span>\`,
              () => pick(v.ref, \`\${v.tags[0]} (\${v.shortHash}) \\u00b7 \${b.name}\`, branch, v.tags[0]));
          } else {
            opt('sp-ex-untagged', title, \`\${latest}<span class="sp-ex-hash">\${esc(v.shortHash)}</span><span class="sp-ex-sub">\${esc(v.subject)}</span>\`,
              () => pick(v.ref, \`\${v.shortHash} \\u00b7 \${b.name}\`, branch));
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
`

module.exports = { PreviewViewProvider, VIEW_ID }
