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
  'specpress.restoreMultiPreview',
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
    const style = `<style>${HEADER_CSS}</style>`
    const header = HEADER_HTML
    const script = `<script>window.__spHeaderInitial = ${state};\n${HEADER_SCRIPT}</script>`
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
    <span class="sp-title" id="sp-title"></span>
    <button id="sp-prev" title="Previous tracked change (Shift+Alt+F5)">&#9650;</button>
    <button id="sp-next" title="Next tracked change (Alt+F5)">&#9660;</button>
    <button id="sp-track" title="Change tracking on/off">Changes</button>
    <button id="sp-multi" title="Show multi-page preview (Ctrl+Shift+M)">Multi</button>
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
  const pad = () => { document.body.style.paddingTop = (header.offsetHeight + 8) + 'px'; };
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
  $('sp-multi').addEventListener('click', () => cmd('specpress.restoreMultiPreview'));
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

module.exports = { PreviewViewProvider, VIEW_ID }
