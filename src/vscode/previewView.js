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
// Scripts and styles of the webview: files in src/vscode/webview/ (webviewAsset)
const { NONCE, withCsp, webviewAsset } = require('./webviewUtils')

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
    if (message.type === 'spInitWorkspace') { vscode.commands.executeCommand('specpress.initWorkspace'); return }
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
         <button id="init" title="Runs &quot;SpecPress: Initialize New Specification Workspace&quot;.">Initialize new specification</button>
         <p>Creates the folders, starter files and SpecPress settings (<code>.vscode/settings.json</code>) of a new specification in this workspace folder. Only possible in an empty folder; you are asked to confirm first.</p>`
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
      const i = document.getElementById('init');
      if (i) i.addEventListener('click', () => vscode.postMessage({ type: 'spInitWorkspace' }));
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

const HEADER_CSS = webviewAsset('header.css')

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
const HEADER_SCRIPT = webviewAsset('header.js')

// ── Document outline (header button "Outline") ─────────────────────────────────────
// Numbered headings of all files (sent by the extension, see outline.js) as a foldable
// tree on the left of the page. Wide view: the page moves right (split). Narrow view: the
// outline lies over the page and closes after a click on a heading. Open state, width and
// folding survive reloads (webview state).

const OUTLINE_MIN_PAGE = 450 // page width if the stylesheet sets no max-width

const OUTLINE_CSS = webviewAsset('outline.css')

const OUTLINE_HTML = `<div id="sp-outline">
  <div class="sp-ol-tools">
    <button id="sp-ol-expand" title="Show all sub-sections">Expand</button>
    <button id="sp-ol-collapse" title="Hide all sub-sections">Collapse</button>
    <button id="sp-ol-default" title="Show levels 1 to 4, hide deeper sub-sections">Default</button>
  </div>
  <div id="sp-ol-list"></div>
  <div id="sp-ol-handle" title="Drag to change the width"></div>
</div>`

const OUTLINE_SCRIPT = webviewAsset('outline.js')

// ── Export form (in the header's options area "⋯", and on the start page) ─────────────
// Extension side: exportForm.js. All options side by side; the settings are kept per
// workspace by the extension (spExportChange) and survive reloads of the preview.

const EXPORT_CSS = webviewAsset('export.css')

const EXPORT_HTML = `<div id="sp-export"><div class="sp-ex-body">Loading...</div></div>`

// ── Foldable sections of the options area ("⋯") ────────────────────────────────────
const SECTIONS_CSS = webviewAsset('sections.css')

const SECTIONS_SCRIPT = webviewAsset('sections.js')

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
const RELEASE_CSS = webviewAsset('releases.css')

const RELEASE_SCRIPT = webviewAsset('releases.js')

const EXPORT_SCRIPT = webviewAsset('export.js')

module.exports = { PreviewViewProvider, VIEW_ID }
