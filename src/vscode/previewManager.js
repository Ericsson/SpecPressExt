const vscode = require('vscode')
const path = require('path')
const fs = require('fs')
const { Md2Html, renderCRCoverPageHTML, createLocalResolver, createCommitResolver, getRepoRoot } = require('../../lib')
const { withLatestDerived, updateLatestDerived } = require('./crClauses')
const { buildFileContext, buildContextPreview } = require('./contextPreviewBuilder')
const { previewMultiple } = require('./multiFilePreviewBuilder')
const { applyDiff } = require('./diffRenderer')
const { resolveRepoRootForSpec } = require('./helpers')
const { getActiveDiff, resolveDiff, findEditorFor, UNKNOWN } = require('./diffEditorFollower')
const { initialWindow, slideWindow, makeSizeOf } = require('./contextWindow')
const { nextChangedFileIndex } = require('./changeSeek')

/** Delay of the outline's background preparation while it is closed (after typing pauses) */
const OUTLINE_BACKGROUND_DELAY_MS = 1500
const { OutlineCache } = require('./outline')
const { NONCE } = require('./webviewUtils')

/** Load scroll sync script from external file (nonce: see webviewUtils.js) */
const scrollSyncScriptPath = path.join(__dirname, 'scrollSync.js')
const scrollSyncScript = `<script nonce="${NONCE}">
${fs.readFileSync(scrollSyncScriptPath, 'utf8')}
</script>`

// --- Context window tuning ---------------------------------------------------------
// The single-file live preview renders the current file plus a window of neighbours so
// the user can scroll into adjacent sections. The window is bounded and sized by content
// (see contextWindow.js): when the user scrolls to an edge it slides (loading more on that
// side and trimming the far side) so every reload re-renders a bounded amount of content.
// Delay after scrolling settles before the preview→editor cross-file switch fires.
// Opening a document mid-scroll steals the webview's wheel focus, so we debounce it.
const CROSS_FILE_SWITCH_DEBOUNCE_MS = 500
// Debounce for cursor-driven preview sync (typing/arrow keys/clicks), so fast
// keystrokes coalesce into one postMessage instead of one per character.
const CURSOR_SYNC_DEBOUNCE_MS = 120
// How long a cursor move "wins" over the plain scroll sync. A single user action (e.g.
// clicking elsewhere in the editor) typically fires both onDidChangeTextEditorSelection
// and onDidChangeTextEditorVisibleRanges; while this window is open the scroll handler
// defers to the cursor-driven positioning instead of re-pinning to the viewport top.
const CURSOR_SYNC_PRIORITY_MS = 250

/**
 * Where the cursor line is shown in the preview: at the same relative height as in the
 * editor (cursor at the bottom of the editor → line near the bottom of the preview), so
 * the preview of the edited line sits next to it. Kept away from the very edges so the
 * line stays visible; the webview clamps to the scrollable range.
 * @param {vscode.TextEditor} editor
 * @param {number} cursorLine
 * @returns {number} Fraction of the preview's visible height (0 = top).
 */
function cursorViewportFraction(editor, cursorLine) {
  const vr = editor.visibleRanges[0]
  if (!vr) return 0.4
  const span = Math.max(1, vr.end.line - vr.start.line)
  const f = (cursorLine - vr.start.line) / span
  return Math.min(0.85, Math.max(0.05, f))
}


/**
 * Manages the webview preview panel, scroll synchronization, and live updates.
 */
class PreviewManager {
  /**
   * @param {import('./stateManager').StateManager} state
   * @param {import('./configLoader').ConfigLoader} config
   * @param {string} extensionDir - Absolute path to the extension root directory.
   * @param {import('./previewView').PreviewViewProvider} previewView - The side bar view hosting the preview.
   */
  constructor(state, config, extensionDir, previewView) {
    this.state = state
    this.config = config
    this.extensionDir = extensionDir
    this.previewView = previewView
    this.outlineCache = new OutlineCache()
    this._outlineTimer = null
  }

  /**
   * Sends the document outline (numbered headings of all files) to the preview, if the
   * outline is open. Live preview: all files of the specification root (unsaved editor
   * content included). Multi-page preview / static comparison: the files shown there.
   */
  refreshOutline() {
    const state = this.state
    // Also while the outline is closed: it is prepared in the background (see refreshOutlineSoon)
    if (!this.previewView || !state.panel) return
    let files = []
    let specRoot = ''
    let readFile
    if (state.isMultiFilePreview) {
      files = state.multiFileOutlineFiles || []
      specRoot = files.length ? this.config.getSpecRootForFile(files[0]) : ''
      const resolver = state.currentResolver
      readFile = (f) => resolver ? resolver.readFile(f, 'utf8') : fs.readFileSync(f, 'utf8')
    } else if (state.currentEditor) {
      specRoot = this.config.getSpecRootForFile(state.currentEditor.document.uri.fsPath)
      files = state.contextFiles || []
      const openDocs = new Map(vscode.workspace.textDocuments
        .filter(d => d.uri.scheme === 'file')
        .map(d => [path.normalize(d.uri.fsPath).toLowerCase(), d]))
      readFile = (f) => {
        const doc = openDocs.get(path.normalize(f).toLowerCase())
        return doc ? doc.getText() : fs.readFileSync(f, 'utf8')
      }
    }
    if (!specRoot) {
      this.previewView.setOutline([], 'The outline lists derived section numbers: enable "specpress.deriveSectionNumbers".')
      return
    }
    const run = this._outlineRun = (this._outlineRun || 0) + 1
    const publish = (items) => this.previewView.setOutline(items, items.length ? '' : 'No numbered headings found.')
    const failed = (e) => this.previewView.setOutline([], `The outline could not be built: ${e.message}`)
    if (!this.previewView.outlineOpen) {
      // Closed: background work in small slices (see OutlineCache.headingsInBackground)
      this.outlineCache.headingsInBackground(specRoot, files, readFile, () => run === this._outlineRun)
        .then(items => { if (items) publish(items) }, failed)
      return
    }
    try {
      publish(this.outlineCache.headings(specRoot, files, readFile))
    } catch (e) {
      failed(e)
    }
  }

  /**
   * refreshOutline() after a short delay (coalesces typing and file switches). While the
   * outline is closed, it is prepared later in the background, so it is ready when opened.
   */
  refreshOutlineSoon(delay = 300) {
    if (!this.previewView) return
    if (!this.previewView.outlineOpen) delay = Math.max(delay, OUTLINE_BACKGROUND_DELAY_MS)
    if (this._outlineTimer) clearTimeout(this._outlineTimer)
    this._outlineTimer = setTimeout(() => {
      this._outlineTimer = null
      this.refreshOutline()
    }, delay)
  }

  /**
   * Makes sure the preview is shown in the side bar view (state.panel is set).
   * @param {boolean} [reveal=false] - Also open the side bar if it is hidden (explicit commands).
   * @returns {Promise<boolean>} false if the view could not be opened.
   */
  async ensurePanel(reveal = false) {
    const state = this.state
    if (reveal || !this.previewView.view) {
      if (!(await this.previewView.reveal())) {
        vscode.window.showErrorMessage('SpecPress: the preview view could not be opened.')
        return false
      }
    }
    if (!state.panel) {
      state.panel = this.previewView.open()
      if (!state.panel) return false
      state.panel.onDidDispose(() => state.onPanelDisposed())
      state.panel._changeTrackingCommit = undefined // set the resource roots on first use
    }
    return true
  }

  /**
   * Builds the preview panel title prefix.
   * Format: "Live" or "Static (version)" or "Static (base vs compare)".
   */
  previewTitlePrefix() {
    const state = this.state
    if (state.isMultiFilePreview) {
      const base = state.lastMultiFileCommitRef ? state.lastMultiFileCommitRef.shortHash : null
      const compare = state.lastMultiFileBaselineRef
        ? (state.lastMultiFileBaselineRef === 'local' ? 'local' : state.lastMultiFileBaselineRef.shortHash)
        : null
      if (base && compare) return `Static (${base} vs ${compare})`
      if (base) return `Static (${base})`
      if (compare) return `Static (local vs ${compare})`
      return 'Static'
    }
    if (state.changeTrackingCommit) {
      const short = state.changeTrackingShortHash || state.changeTrackingCommit.substring(0, 7)
      return `Live (changes vs ${short})`
    }
    return 'Live'
  }

  /**
   * Creates or re-creates the Md2Html handler with current settings.
   * Uses state.currentResolver (always a FileResolver) for file existence
   * checks and URI mapping.
   * @param {string} specRoot - Spec root for section numbering.
   */
  initHandler(specRoot) {
    const resolver = this.state.currentResolver
    if (resolver && !resolver.resolveImageUri) {
      resolver.resolveImageUri = (absPath) => {
        const resolved = resolver.getAbsPath(absPath)
        return this.state.panel
          ? this.state.panel.webview.asWebviewUri(vscode.Uri.file(resolved)).toString()
          : resolved
      }
    }
    this.state.handler = new Md2Html({
      css: this.config.loadCss(this.extensionDir),
      mermaidConfig: this.config.loadMermaidConfig(),
      mscgenConfig: this.config.loadMscgenConfig ? this.config.loadMscgenConfig() : null,
      customRenderers: this.config.customRenderers,
      fileResolver: resolver || null,
      extraHeadContent: scrollSyncScript,
      specRootPath: specRoot || ''
    })
  }

  /** Ensures the handler is initialized. */
  ensureHandler(specRoot) {
    if (!this.state.handler) this.initHandler(specRoot)
  }

  /**
   * Builds the localResourceRoots array for a webview panel.
   * Uses resolver.rootDir as the single root — covers the spec tree and cached/ dir.
   * For single-file preview, also includes the change tracking baseline resolver's rootDir.
   * For multi-file preview, the baseline resolver root is added by multiFilePreviewBuilder.
   * @returns {vscode.Uri[]}
   */
  buildResourceRoots() {
    const roots = [vscode.Uri.file(this.state.currentResolver.rootDir)]
    if (this.state.changeTrackingResolver) {
      roots.push(vscode.Uri.file(this.state.changeTrackingResolver.rootDir))
    }
    return roots
  }

  /**
   * Registers the webview message handler on the panel.
   */
  registerMessageHandler() {
    const state = this.state
    state.panel.webview.onDidReceiveMessage(message => {
      if (message.type === 'webviewReady') {
        // A reload just completed (initial load, live update, or lazy-load slide);
        // clear the context-loading guard so future slides can happen.
        state._loadingContext = false
        if (state.isMultiFilePreview && state.restoreScrollTarget) {
          state.panel.webview.postMessage({ type: 'scrollToFile', file: state.restoreScrollTarget.file, line: state.restoreScrollTarget.line })
          state.restoreScrollTarget = null
        } else if (!state.isMultiFilePreview && state.pendingScrollTarget) {
          // Deterministically position the single-file preview once the webview has
          // loaded (avoids a racy timer). Used for the initial open, live-update
          // re-anchor, and lazy-load slide restore.
          const target = state.pendingScrollTarget
          state.pendingScrollTarget = null
          if (target.cursor) {
            // Live update while typing: keep the cursor line where the cursor sync had it
            state.panel.webview.postMessage({
              type: 'scrollToCursor', sourceLine: target.line, sourceFile: target.file,
              viewportFraction: target.viewportFraction, settle: true
            })
            if (state._changeSeek) state.panel.webview.postMessage({ type: 'gotoChange', direction: state._changeSeek })
            return
          }
          // For editor-anchored targets, read the editor's current top visible line NOW:
          // webviewReady fires after setupPreview, by which time the editor view has
          // settled (e.g. when switching to an already-open file scrolled to a later
          // line). Slide/restore targets are not editor-anchored — they keep their line.
          let line = target.line
          if (target.useEditorViewport && state.currentEditor
            && state.currentEditor.document.uri.fsPath === target.file) {
            const vr = state.currentEditor.visibleRanges[0]
            if (vr) line = vr.start.line
          }
          state.panel.webview.postMessage({ type: 'scrollToFile', file: target.file, line })
        }
        // Continue a change search that had to load more files (see 'noMoreChanges')
        if (state._changeSeek) {
          state.panel.webview.postMessage({ type: 'gotoChange', direction: state._changeSeek })
        }
      } else if (message.type === 'changeNavigated') {
        state._changeSeek = null
        vscode.window.setStatusBarMessage(`SpecPress: tracked change ${message.index} of ${message.total} in the preview`, 3000)
      } else if (message.type === 'noMoreChanges') {
        this.handleNoMoreChanges(message)
      } else if (message.type === 'scroll') {
        this.handleScrollMessage(message)
      } else if (message.type === 'loadPrevious') {
        this.slideContextWindow('up', message)
      } else if (message.type === 'loadNext') {
        this.slideContextWindow('down', message)
      } else if (message.type === 'ensureContentBelow') {
        // The webview could not bring a short file's target to the top for lack of
        // content below it. Extend the window downward with real files, then re-anchor
        // to the editor's top visible line. Terminates when the last file is reached.
        if (state.isMultiFilePreview || !state.currentEditor || state._loadingContext) return
        if (state.contextEndIdx < state.contextFiles.length - 1) {
          state._loadingContext = true
          const moved = slideWindow(state.contextFiles, state.contextStartIdx, state.contextEndIdx, 'down', makeSizeOf())
          if (moved) state.contextEndIdx = moved.end // extend only (no trim at the top)
          const vr = state.currentEditor.visibleRanges[0]
          const topLine = vr ? vr.start.line : state.currentEditor.selection.active.line
          state.pendingScrollTarget = { file: state.currentEditor.document.uri.fsPath, line: topLine, useEditorViewport: true }
          this.renderContextPreview()
        }
      } else if (message.type === 'openFile') {
        const filePath = message.sourceFile || (state.currentEditor && state.currentEditor.document.uri.fsPath)
        if (!filePath) return
        const line = message.sourceLine || 0
        vscode.workspace.openTextDocument(vscode.Uri.file(filePath)).then(doc => {
          vscode.window.showTextDocument(doc, vscode.ViewColumn.One).then(editor => {
            const pos = new vscode.Position(line, 0)
            editor.selection = new vscode.Selection(pos, pos)
            editor.revealRange(new vscode.Range(pos, pos),
              message.atTop ? vscode.TextEditorRevealType.AtTop : vscode.TextEditorRevealType.InCenter)
            // Switch to live preview (same behaviour as "Edit this section")
            state.isMultiFilePreview = false
            this.setupPreview(editor)
          })
        })
      } else if (message.type === 'contextTarget') {
        state.lastContextTarget = { file: message.sourceFile, line: message.sourceLine }
      } else if (message.type === 'focus') {
        state.lastFocusedIsEditor = false
      }
    })
  }

  /**
   * Rebuilds the single-file context preview HTML into the panel.
   */
  renderContextPreview() {
    const state = this.state
    const specRootFor = () => this.config.getSpecRootForFile(
      state.currentEditor && state.currentEditor.document.uri.fsPath)
    const html = buildContextPreview(state, this.config, () => this.ensureHandler(specRootFor()), () => this.rerenderContextPreview())
    state.panel.webview.html = html
  }

  /** Renders the live preview again (derived front page fields changed), if it is still shown. */
  rerenderContextPreview() {
    const state = this.state
    if (state.panel && state.currentEditor && !state.isMultiFilePreview && state.contextFiles.length) this.renderContextPreview()
  }

  /**
   * Handles a 'scroll' message from the webview: updates the title and drives the
   * preview→editor sync (only when the preview, not the editor, is focused).
   * @param {object} message
   */
  handleScrollMessage(message) {
    const state = this.state
    if (state.panel && message.headingPath) {
      state.panel.title = this.previewTitlePrefix() + ': ' + message.headingPath
    }

    // Preview→editor sync for the static comparison of a followed commit-vs-commit diff:
    // scroll the diff editor (its right side; VS Code keeps the left side aligned).
    if (state._diffStatic && state._staticDiff) {
      if (state.editorScrollingCount || state.lastFocusedIsEditor) return
      const diffEditor = findEditorFor(state._staticDiff.modifiedUri)
      if (!diffEditor) return
      const diffLine = Math.max(0, Math.floor(message.sourceLine || 0))
      state.previewScrollingCount = (state.previewScrollingCount || 0) + 1
      diffEditor.revealRange(new vscode.Range(diffLine, 0, diffLine, 0), vscode.TextEditorRevealType.AtTop)
      setTimeout(() => state.previewScrollingCount = Math.max(0, (state.previewScrollingCount || 1) - 1), 100)
      return
    }

    // Preview→editor sync is only active when the user is driving the preview (i.e. the
    // preview was clicked/focused). Skip while the editor is focused or the preview is
    // itself being scrolled programmatically.
    if (!state.currentEditor || state.isMultiFilePreview || state.editorScrollingCount || state.lastFocusedIsEditor) return

    const currentFile = state.currentEditor.document.uri.fsPath
    const normalizeFile = (f) => f ? path.normalize(f).toLowerCase() : null
    const line = Math.floor(message.sourceLine)

    if (message.sourceFile && normalizeFile(message.sourceFile) !== normalizeFile(currentFile)) {
      // Preview crossed into a different file. Opening it in the editor via
      // showTextDocument MID-SCROLL steals the webview's wheel-scroll focus and makes
      // scrolling stutter. So debounce: remember the target and only switch the editor
      // once scrolling settles (the editor "catches up" when the user pauses).
      const switchLine = Math.floor(message.midLine != null ? message.midLine : message.sourceLine)
      state._pendingCrossFileSwitch = { file: message.sourceFile, line: switchLine }
      if (state._crossFileSwitchTimer) clearTimeout(state._crossFileSwitchTimer)
      state._crossFileSwitchTimer = setTimeout(() => {
        state._crossFileSwitchTimer = null
        this.applyCrossFileSwitch()
      }, CROSS_FILE_SWITCH_DEBOUNCE_MS)
      return
    }

    // Back in / still within the current file: cancel any pending cross-file switch.
    if (state._crossFileSwitchTimer) {
      clearTimeout(state._crossFileSwitchTimer)
      state._crossFileSwitchTimer = null
      state._pendingCrossFileSwitch = null
    }

    // sourceLine may be fractional — reveal the integer part with AtTop so the editor
    // position tracks the top of the viewport, matching the webview.
    state.previewScrollingCount = (state.previewScrollingCount || 0) + 1
    const range = new vscode.Range(line, 0, line, 0)
    state.currentEditor.revealRange(range, vscode.TextEditorRevealType.AtTop)
    setTimeout(() => state.previewScrollingCount = Math.max(0, (state.previewScrollingCount || 1) - 1), 100)
  }

  /**
   * Opens the debounced cross-file target in the editor (without stealing focus or
   * rebuilding the preview) once scrolling has settled.
   */
  applyCrossFileSwitch() {
    const state = this.state
    const target = state._pendingCrossFileSwitch
    state._pendingCrossFileSwitch = null
    const normalizeFile = (f) => f ? path.normalize(f).toLowerCase() : null
    if (!target || !state.panel || state.isMultiFilePreview
      || state.lastFocusedIsEditor || !state.currentEditor) return
    if (normalizeFile(target.file) === normalizeFile(state.currentEditor.document.uri.fsPath)) return

    state._suppressPreviewRebuild = true
    vscode.workspace.openTextDocument(vscode.Uri.file(target.file)).then(doc => {
      vscode.window.showTextDocument(doc, vscode.ViewColumn.One, /* preserveFocus */ true).then(ed => {
        state.currentEditor = ed
        state.previewScrollingCount = (state.previewScrollingCount || 0) + 1
        const range = new vscode.Range(target.line, 0, target.line, 0)
        ed.revealRange(range, vscode.TextEditorRevealType.AtTop)
        setTimeout(() => {
          state.previewScrollingCount = Math.max(0, (state.previewScrollingCount || 1) - 1)
          state._suppressPreviewRebuild = false
        }, 100)
      })
    }).catch(() => { state._suppressPreviewRebuild = false })
  }

  /**
   * Jumps to the next (direction 1) or previous (direction -1) tracked change in the
   * preview. In the live preview, the search continues into files outside the rendered
   * context window by sliding the window (see handleNoMoreChanges).
   * @param {1|-1} direction
   */
  gotoChange(direction) {
    const state = this.state
    if (!state.panel) return
    state._changeSeek = null
    // The editor follows the jump, as after a click on the header buttons (also when the
    // shortcut is pressed in the editor); the next keyboard/mouse action there takes over again.
    state.lastFocusedIsEditor = false
    state.panel.webview.postMessage({ type: 'gotoChange', direction })
  }

  /**
   * The webview found no further change in the rendered content. Slides the live
   * preview's context window in that direction and repeats the search after the reload,
   * until a change is found or the start/end of the specification is reached.
   * @param {{direction: number, sourceFile: string|null, sourceLine: number}} message
   */
  handleNoMoreChanges(message) {
    const state = this.state
    const direction = message.direction > 0 ? 1 : -1
    const canSlide = !state.isMultiFilePreview && state.currentEditor && state.contextFiles.length &&
      (direction > 0 ? state.contextEndIdx < state.contextFiles.length - 1 : state.contextStartIdx > 0)
    if (canSlide) {
      state._changeSeek = direction
      vscode.window.setStatusBarMessage('SpecPress: searching for the next tracked change…', 2000)
      // Jump directly to the next file with changes if it is not adjacent (one render
      // instead of moving the window file by file); none: done.
      if (!state._loadingContext && state.changeTrackingCommit) {
        const specRoot = this.config.getSpecRootForFile(state.currentEditor.document.uri.fsPath)
        const idx = nextChangedFileIndex(state, specRoot, direction)
        if (idx === -1) {
          state._changeSeek = null
          vscode.window.setStatusBarMessage(direction > 0
            ? 'SpecPress: no further tracked changes below'
            : 'SpecPress: no further tracked changes above', 4000)
          return
        }
        const adjacent = direction > 0 ? idx === state.contextEndIdx + 1 : idx === state.contextStartIdx - 1
        if (idx !== null && !adjacent) {
          const files = state.contextFiles
          const win = initialWindow(files, idx, makeSizeOf())
          state._loadingContext = true
          state.contextStartIdx = Math.min(win.start, Math.max(0, idx - 1))
          state.contextEndIdx = Math.max(win.end, Math.min(files.length - 1, idx + 1))
          // Start the search in the unchanged file before (down) / after (up) the target
          state.pendingScrollTarget = { file: files[direction > 0 ? idx - 1 : idx + 1], line: 0 }
          this.renderContextPreview()
          return
        }
      }
      const wasLoading = state._loadingContext
      this.slideContextWindow(direction > 0 ? 'down' : 'up', message)
      // A reload already in progress picks up the pending search on webviewReady
      if (state._loadingContext || wasLoading) return
    }
    state._changeSeek = null
    vscode.window.setStatusBarMessage(direction > 0
      ? 'SpecPress: no further tracked changes below'
      : 'SpecPress: no further tracked changes above', 4000)
  }

  /**
   * Slides the bounded context window one step in the given direction and re-anchors the
   * preview to the current top-of-viewport source line after the reload.
   * @param {'up'|'down'} direction
   * @param {object} message - carries the webview's current top { sourceFile, sourceLine }
   */
  slideContextWindow(direction, message) {
    const state = this.state
    // Serialize context reloads (one at a time) — cleared on webviewReady.
    if (state._loadingContext) return

    const sizeOf = makeSizeOf()
    const moved = slideWindow(state.contextFiles, state.contextStartIdx, state.contextEndIdx, direction, sizeOf)
    if (!moved) return
    state._loadingContext = true
    state.contextStartIdx = moved.start
    state.contextEndIdx = moved.end

    // Anchor-based restore: reposition to the same top-of-viewport source line after the
    // reload. Works even though the far end was trimmed (unlike pixel-based restore).
    if (message.sourceFile != null) {
      state.pendingScrollTarget = { file: message.sourceFile, line: Math.floor(message.sourceLine || 0) }
    }
    this.renderContextPreview()
  }

  /**
   * Checks if a file is a CR JSON file (CRxxxx.json or CR####.json in a history/ folder).
   * @param {string} filePath
   * @returns {boolean}
   */
  isCRJsonFile(filePath) {
    const basename = path.basename(filePath)
    const dir = path.basename(path.dirname(filePath))
    return dir.toLowerCase() === 'history' && /^CR[x\d]{4}\.json$/i.test(basename)
  }

  /**
   * Whether a document is a SpecPress preview source (markdown, ASN.1, or a CR JSON file).
   * @param {import('vscode').TextDocument} document
   * @returns {boolean}
   */
  isPreviewSource(document) {
    const p = document.uri.fsPath
    return document.languageId === 'markdown' || p.endsWith('.asn') || this.isCRJsonFile(p)
  }

  /**
   * Builds a preview HTML for a CR JSON file.
   * @param {string} filePath - Path to the CR JSON file.
   * @param {string} [content] - Optional file content (for unsaved edits).
   * @returns {string} Complete HTML document.
   */
  buildCRPreviewHtml(filePath, content) {
    try {
      const text = content || fs.readFileSync(filePath, 'utf8')
      const data = JSON.parse(text)
      // Clauses affected, Current version: derived in the background, then shown (crClauses.js)
      const specRoot = this.config.getSpecRootForFile(filePath) || path.dirname(path.dirname(filePath))
      let repoRoot = null
      try { repoRoot = getRepoRoot(specRoot) } catch (e) { /* no git: the value of the file */ }
      updateLatestDerived(data, { repoRoot, specRoot }, () => {
        const ed = this.state.currentEditor
        if (this.state.panel && ed && ed.document.uri.fsPath === filePath) this.state.panel.webview.html = this.buildCRPreviewHtml(filePath, ed.document.getText())
      })
      const crHtml = renderCRCoverPageHTML(withLatestDerived(data, specRoot))
      if (!crHtml) return '<html><body><p>Invalid CR cover page data</p></body></html>'
      this.ensureHandler()
      return this.state.handler.wrapHtml(crHtml)
    } catch (e) {
      return `<html><body><pre style="color:red">${e.message}</pre></body></html>`
    }
  }

  /**
   * Applies the versions of the active git diff editor to the preview (specpress.followDiffEditor).
   * Working copy vs. commit: sets the change tracking baseline to that commit and returns the
   * editor to render (the diff's right side). Commit vs. commit: opens the static comparison of
   * this file. Leaving the diff restores the change tracking that was active before.
   *
   * @param {vscode.TextEditor} editor
   * @returns {{editor?: vscode.TextEditor, handled?: boolean}} handled: nothing more to do.
   */
  followDiffEditor(editor) {
    const state = this.state
    const force = state._forcePreviewRefresh
    state._forcePreviewRefresh = false
    const diff = this.config.followDiffEditor ? getActiveDiff(this.config, editor) : null
    if (diff === UNKNOWN) return state._diffStatic && state.panel ? { handled: true } : { editor }
    if (!diff) {
      if (state._diffFollowKey) this.leaveDiffEditor()
      return { editor }
    }

    // The user enabled/disabled change tracking manually while this diff is shown: keep that.
    if (diff.key === state._diffOverrideKey) {
      const target = findEditorFor(diff.modifiedUri) || editor
      if (!force && state.panel && state.currentEditor && target.document === state.currentEditor.document) {
        state.currentEditor = target
        return { handled: true }
      }
      return { editor: target }
    }

    // Same diff as before: the other side was clicked, or both editor listeners fired.
    if (diff.key === state._diffFollowKey && state.panel && !force) {
      if (state._diffStatic) return { handled: true }
      const target = findEditorFor(diff.modifiedUri) || editor
      if (state.currentEditor && target.document === state.currentEditor.document) {
        state.currentEditor = target
        return { handled: true }
      }
      return { editor: target }
    }

    const resolved = resolveDiff(diff)
    if (state._diffFollowKey) this.leaveDiffEditor()
    if (!resolved) return { editor }

    state.saveTrackingForDiff()
    state._diffFollowKey = diff.key
    if (resolved.mode === 'static') {
      state._diffStatic = true
      Promise.resolve(this.previewMultiple([vscode.Uri.file(diff.filePath)], resolved.base, resolved.compare))
        .then(() => this.syncStaticDiffScroll(diff))
      return { handled: true }
    }

    if (state.changeTrackingCommit !== resolved.base.commit) {
      const specRoot = this.config.findSpecRootFor(diff.filePath) || path.dirname(diff.filePath)
      state.changeTrackingCommit = resolved.base.commit
      state.changeTrackingShortHash = resolved.base.shortHash
      state.changeTrackingRepoRoot = resolved.repoRoot
      state.changeTrackingResolver = createCommitResolver(resolved.repoRoot, specRoot, resolved.base.commit)
    }
    vscode.commands.executeCommand('setContext', 'specpress.changeTrackingActive', true)
    return { editor: findEditorFor(diff.modifiedUri) || editor }
  }

  /**
   * Editor → preview scroll sync for the static comparison of a commit-vs-commit diff.
   * Both sides of the diff editor scroll the preview (line numbers of the right side).
   */
  syncStaticDiffScroll(diff) {
    const state = this.state
    if (!state.panel || !state._diffStatic || state._diffFollowKey !== diff.key) return
    state._staticDiff = diff
    const sides = [diff.originalUri.toString(), diff.modifiedUri.toString()]
    // sourceFile null: the static comparison contains only this file, and the paths written
    // into the comparison need not match the diff editor's path spelling.
    const post = (line) => {
      if (!state.panel) return
      state.editorScrollingCount = (state.editorScrollingCount || 0) + 1
      state.panel.webview.postMessage({ type: 'scrollTo', sourceLine: line, sourceFile: null })
      setTimeout(() => state.editorScrollingCount = Math.max(0, (state.editorScrollingCount || 1) - 1), 100)
    }
    if (state.scrollSync) state.scrollSync.dispose()
    state.scrollSync = vscode.window.onDidChangeTextEditorVisibleRanges(e => {
      if (!state._diffStatic || state.previewScrollingCount || !sides.includes(e.textEditor.document.uri.toString())) return
      state.lastFocusedIsEditor = true
      const vr = e.visibleRanges[0]
      if (vr) post(vr.start.line)
    })
    const current = vscode.window.visibleTextEditors.find(e => sides.includes(e.document.uri.toString()))
    if (current && current.visibleRanges[0]) setTimeout(() => post(current.visibleRanges[0].start.line), 500)
  }

  /**
   * Stops following a diff editor and restores the change tracking from before.
   * A manual choice for a diff (_diffOverrideKey) is kept, so returning to that diff keeps it.
   */
  leaveDiffEditor() {
    const state = this.state
    state._diffFollowKey = null
    state._diffStatic = false
    state._staticDiff = null
    if (state.restoreTrackingAfterDiff()) {
      vscode.commands.executeCommand('setContext', 'specpress.changeTrackingActive', !!state.changeTrackingCommit)
    }
  }

  /**
   * Called by "Enable/Disable Change Tracking" before they refresh the preview: the manual
   * choice wins over the versions of a git diff that is currently shown, and stays after it.
   */
  prepareManualTrackingChange() {
    const state = this.state
    const diff = this.config.followDiffEditor && state.currentEditor ? getActiveDiff(this.config, state.currentEditor) : null
    state._savedTracking = null
    state._diffFollowKey = null
    state._diffStatic = false
    state._staticDiff = null
    state._diffOverrideKey = diff && diff !== UNKNOWN ? diff.key : null
    state._forcePreviewRefresh = true
  }

  /**
   * Sets up or updates the preview panel for a given editor.
   * @param {vscode.TextEditor} editor - The editor whose document to preview.
   */
  setupPreview(editor) {
    if (!editor) return
    const follow = this.followDiffEditor(editor)
    if (follow.handled) return
    editor = follow.editor
    const filePath = editor.document.uri.fsPath
    const isMarkdown = editor.document.languageId === 'markdown'
    const isAsn = filePath.endsWith('.asn')
    const isCR = this.isCRJsonFile(filePath)
    if (!isMarkdown && !isAsn && !isCR) return
    if (!isCR && !this.config.isInsideSpecRoot(filePath)) return

    // CR JSON files get a dedicated simple preview
    if (isCR) {
      this.setupCRPreview(editor)
      return
    }

    const state = this.state

    // Build file context (current + neighbors)
    const { files, currentIndex } = buildFileContext(this.config, filePath)
    state.contextFiles = files
    state.currentFileIndex = currentIndex

    // Reset or initialize the bounded context window around the current file.
    // Initialize the bounded context window around the current file (sized by content).
    {
      const w = initialWindow(files, currentIndex, makeSizeOf())
      state.contextStartIdx = w.start
      state.contextEndIdx = w.end
    }

    state.disposeListeners()
    state.currentEditor = editor
    state.isMultiFilePreview = false
    // Opening/activating a file focuses the editor, not the preview. Keep the
    // preview→editor scroll sync OFF until the user explicitly clicks the preview
    // (which sends a 'focus' message that flips this to false).
    state.lastFocusedIsEditor = true
    vscode.commands.executeCommand('setContext', 'specpress.isMultiFilePreview', false)
    vscode.commands.executeCommand('setContext', 'specpress.isDiffPreview', false)

    // The preview lives in the side bar view. If it is not shown yet, open it and set up
    // the preview once its webview exists.
    if (!state.panel) {
      if (!this.previewView.view) {
        this.ensurePanel().then(ok => { if (ok) this.setupPreview(editor) })
        return
      }
      state.panel = this.previewView.open()
      state.panel.onDidDispose(() => state.onPanelDisposed())
      state.panel._changeTrackingCommit = undefined
      this.registerMessageHandler()
    } else {
      // (Re-)register: the multi-file preview may have installed its handler in between
      this.registerMessageHandler()
    }

    // Create a local resolver so all file access goes through FileResolver uniformly.
    // resolveRepoRootForSpec ensures the "cached/" diagram sibling directory stays
    // covered by the resolver's rootDir (and the webview's localResourceRoots) even
    // when the folder isn't a git repository — see its doc comment in helpers.js.
    {
      const specRoot = this.config.findSpecRootFor(filePath) || this.config.wsRoot || path.dirname(filePath)
      const repoRoot = resolveRepoRootForSpec(specRoot)
      state.currentResolver = createLocalResolver(repoRoot, specRoot)
      // First use, change tracking switched on/off or to another baseline, or coming from
      // the static/CR preview: let the webview load the right files (current and baseline
      // images) and rebuild the handler for the new resolvers.
      if (state.panel._changeTrackingCommit !== (state.changeTrackingCommit || null)) {
        state.panel.webview.options = Object.assign({}, state.panel.webview.options, {
          localResourceRoots: this.buildResourceRoots()
        })
        state.panel._changeTrackingCommit = state.changeTrackingCommit || null
        if (state.changeTrackingResolver) {
          const ctResolver = state.changeTrackingResolver
          ctResolver.resolveImageUri = (absPath) =>
            state.panel.webview.asWebviewUri(vscode.Uri.file(ctResolver.getAbsPath(absPath))).toString()
        }
        state.handler = null
      }
      this.ensureHandler(this.config.getSpecRootForFile(filePath))
    }

    // Render context preview
    const html = buildContextPreview(state, this.config, () => this.ensureHandler(this.config.getSpecRootForFile(filePath)), () => this.rerenderContextPreview())
    state.panel.webview.html = html
    state.panel.title = this.previewTitlePrefix()
    this.refreshOutlineSoon(0)

    // Position the preview once the webview is ready (see webviewReady handler). Use the
    // editor's top VISIBLE line rather than the cursor line, so switching to an
    // already-open file that was scrolled to a later position shows that position.
    if (state.currentEditor) {
      const vr = state.currentEditor.visibleRanges[0]
      const topLine = vr ? vr.start.line : state.currentEditor.selection.active.line
      state.pendingScrollTarget = {
        file: state.currentEditor.document.uri.fsPath,
        line: topLine,
        useEditorViewport: true
      }
    }

    // Live update on text changes (debounced)
    let updateTimeout = null
    state.updatePreview = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === state.currentEditor.document && state.panel) {
        // Editing means the editor is focused — keep preview→editor sync OFF so the
        // live-update reload below can't drag the editor to a neighbouring file.
        state.lastFocusedIsEditor = true
        if (updateTimeout) clearTimeout(updateTimeout)
        updateTimeout = setTimeout(() => {
          if (!state.panel || !state.currentEditor) return
          // Reassigning webview.html reloads the webview and resets its scroll to the
          // top (a preceding context file). Re-anchor the preview where the cursor sync
          // keeps it while typing (cursor line at its relative height in the editor), not at
          // the editor's top line: that made the preview jump after every pause in typing.
          const cursorLine = state.currentEditor.selection.active.line
          state.pendingScrollTarget = {
            file: state.currentEditor.document.uri.fsPath,
            line: cursorLine,
            cursor: true,
            viewportFraction: cursorViewportFraction(state.currentEditor, cursorLine)
          }
          const html = buildContextPreview(state, this.config, () => this.ensureHandler(this.config.getSpecRootForFile(state.currentEditor.document.uri.fsPath)))
          state.panel.webview.html = html
          this.refreshOutlineSoon(0)
        }, 500)
      }
    })

    // Re-render on file save (adjacent files or JSON)
    state.fileSaveListener = vscode.workspace.onDidSaveTextDocument(doc => {
      if (!state.panel || state.isMultiFilePreview) return
      if (!state.currentEditor) return

      const savedPath = doc.uri.fsPath
      if (state.contextFiles.includes(savedPath)) this.refreshOutlineSoon()
      if (state.contextFiles.includes(savedPath) || doc.fileName.endsWith('.json')) {
        state.adjacentFileCache.delete(savedPath)
        const html = buildContextPreview(state, this.config, () => this.ensureHandler(this.config.getSpecRootForFile(state.currentEditor.document.uri.fsPath)))
        state.panel.webview.html = html
      }
    })

    // Scroll sync: editor → preview (pure scrolling — mouse wheel, scrollbar, PageUp/Down).
    // Pins the editor's top-of-viewport line to the preview's top-of-viewport, which
    // feels natural while scrolling either pane. Deferred while a cursor-driven sync
    // (see selectionSync below) is still "in charge" of the preview position, so the two
    // handlers firing for the same user action don't fight each other.
    state.scrollSync = vscode.window.onDidChangeTextEditorVisibleRanges(e => {
      if (state.panel && !state.isMultiFilePreview && !state.previewScrollingCount
        && state.currentEditor && e.textEditor.document === state.currentEditor.document) {
        // While the user drives the preview, editor scrolling does not take over: the
        // editor's own scroll events (e.g. a file opened by the preview restoring its last
        // position) would otherwise make the preview jump. The editor regains control by a
        // click, cursor keys or typing in it (see selectionSync and updatePreview).
        if (!state.lastFocusedIsEditor) return
        if (state._cursorSyncActiveUntil && Date.now() < state._cursorSyncActiveUntil) return
        state.editorScrollingCount = (state.editorScrollingCount || 0) + 1

        const visibleRange = e.visibleRanges[0]
        if (!visibleRange) {
          state.editorScrollingCount = Math.max(0, (state.editorScrollingCount || 1) - 1)
          return
        }

        // Send a fractional line: start line + fraction of the first visible line
        // that has scrolled past the top. VS Code doesn't expose sub-line fractions
        // directly, so we use start.line as the top-of-viewport line.
        const sourceLine = visibleRange.start.line
        const currentFile = state.currentEditor.document.uri.fsPath
        state.panel.webview.postMessage({
          type: 'scrollTo',
          sourceLine,
          sourceFile: currentFile
        })
        setTimeout(() => state.editorScrollingCount = Math.max(0, (state.editorScrollingCount || 1) - 1), 100)
      }
    })

    // Cursor/selection changes in the current editor mean the user clicked back into
    // the editor, is navigating with the keyboard, or is typing. Returning focus from
    // the webview to the editor does NOT fire onDidChangeActiveTextEditor (the active
    // text editor never changed), so this is also the signal that re-enables the
    // "editor is focused" state and stops the preview→editor sync from dragging the
    // editor.
    //
    // Beyond that, it drives the preview position itself: rather than pinning the
    // cursor's line to the top of the preview (which can hide it entirely when a large
    // image/diagram occupies one source line but a whole page in the preview), it keeps
    // the corresponding preview content visible side-by-side with the cursor. Plain
    // scrolling (no selection change) is unaffected and keeps the top-pinned behaviour
    // above.
    let cursorSyncTimeout = null
    let lastCursorLine = null
    state.selectionSync = vscode.window.onDidChangeTextEditorSelection(e => {
      if (state.panel && !state.isMultiFilePreview && !state.previewScrollingCount
        && state.currentEditor && e.textEditor.document === state.currentEditor.document) {
        // While the preview drives, only a selection change by the user (mouse click,
        // cursor keys) hands control back to the editor, not one restored by VS Code when
        // the preview opens the next file.
        const kinds = vscode.TextEditorSelectionChangeKind || {}
        const byUser = e.kind === kinds.Mouse || e.kind === kinds.Keyboard
        if (!state.lastFocusedIsEditor && (!byUser || state._suppressPreviewRebuild)) return
        state.lastFocusedIsEditor = true
        state._cursorSyncActiveUntil = Date.now() + CURSOR_SYNC_PRIORITY_MS

        const cursorLine = e.selections[0] ? e.selections[0].active.line : null
        if (cursorLine == null) return
        const currentFile = state.currentEditor.document.uri.fsPath

        if (cursorSyncTimeout) clearTimeout(cursorSyncTimeout)
        const sameLine = cursorLine === lastCursorLine
        lastCursorLine = cursorLine
        cursorSyncTimeout = setTimeout(() => {
          cursorSyncTimeout = null
          if (!state.panel || !state.currentEditor) return
          state.editorScrollingCount = (state.editorScrollingCount || 0) + 1
          state.panel.webview.postMessage({
            type: 'scrollToCursor',
            sameLine,
            sourceLine: cursorLine,
            sourceFile: currentFile,
            viewportFraction: cursorViewportFraction(state.currentEditor, cursorLine)
          })
          setTimeout(() => state.editorScrollingCount = Math.max(0, (state.editorScrollingCount || 1) - 1), 100)
        }, CURSOR_SYNC_DEBOUNCE_MS)
        state._cursorSyncTimer = cursorSyncTimeout
      }
    })

    // Switch preview when the user opens a different spec file.
    // Stored on state (and disposed via disposeListeners) so repeated setupPreview calls
    // on file switches don't accumulate duplicate listeners.
    state.editorFocusListener = vscode.window.onDidChangeActiveTextEditor(ed => {
      if (!ed) return

      // Entering, leaving or switching a followed git diff editor (same document possible)
      if (state.panel && !state.isMultiFilePreview && this.config.followDiffEditor) {
        const diff = getActiveDiff(this.config, ed)
        const key = diff && diff !== UNKNOWN ? diff.key : null
        if (diff !== UNKNOWN && key !== (state._diffFollowKey || null) && key !== (state._diffOverrideKey || null)) {
          state.contextStartIdx = -1
          state.contextEndIdx = -1
          this.setupPreview(ed)
          return
        }
      }

      if (state.currentEditor && ed.document === state.currentEditor.document) {
        state.currentEditor = ed
        // Not for the preview's own switch to the next file (see applyCrossFileSwitch):
        // the preview keeps control until the user acts in the editor.
        if (!state._suppressPreviewRebuild) state.lastFocusedIsEditor = true
      } else if (state.panel && !state.isMultiFilePreview && !state._suppressPreviewRebuild) {
        const newPath = ed.document.uri.fsPath
        if (this.isCRJsonFile(newPath)) {
          this.setupCRPreview(ed)
        } else if (this.isPreviewSource(ed.document) && this.config.isInsideSpecRoot(newPath)) {
          state.contextStartIdx = -1
          state.contextEndIdx = -1
          this.setupPreview(ed)
        }
      }
    })
  }

  /**
   * Sets up a live preview for a CR JSON file.
   * @param {vscode.TextEditor} editor
   */
  setupCRPreview(editor) {
    const state = this.state
    const filePath = editor.document.uri.fsPath

    if (!state.panel && !this.previewView.view) {
      this.ensurePanel().then(ok => { if (ok) this.setupCRPreview(editor) })
      return
    }

    state.disposeListeners()
    state.currentEditor = editor
    state.isMultiFilePreview = false
    vscode.commands.executeCommand('setContext', 'specpress.isMultiFilePreview', false)

    if (!state.panel) {
      state.panel = this.previewView.open()
      state.panel.onDidDispose(() => state.onPanelDisposed())
    }
    state.panel.webview.options = Object.assign({}, state.panel.webview.options, {
      localResourceRoots: [vscode.Uri.file(path.dirname(filePath))]
    })
    // Makes setupPreview() set its resource roots again afterwards
    state.panel._changeTrackingCommit = '(CR cover page)'
    state.panel.title = 'CR Cover Page'

    state.panel.webview.html = this.buildCRPreviewHtml(filePath, editor.document.getText())

    // Live update on text changes
    let updateTimeout = null
    state.updatePreview = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === editor.document && state.panel) {
        if (updateTimeout) clearTimeout(updateTimeout)
        updateTimeout = setTimeout(() => {
          if (!state.panel) return
          state.panel.webview.html = this.buildCRPreviewHtml(filePath, e.document.getText())
        }, 500)
      }
    })

    // Switch away when user opens a different file
    state.editorFocusListener = vscode.window.onDidChangeActiveTextEditor(ed => {
      if (ed && ed !== editor && state.panel) {
        const newPath = ed.document.uri.fsPath
        if (this.isCRJsonFile(newPath)) {
          this.setupCRPreview(ed)
        } else {
          const isMd = ed.document.languageId === 'markdown'
          const isAsn = newPath.endsWith('.asn')
          if ((isMd || isAsn) && this.config.isInsideSpecRoot(newPath)) {
            this.setupPreview(ed)
          }
        }
      }
    })
  }

  /**
   * Builds and displays a multi-file preview (also the static comparison of a followed
   * commit-vs-commit diff) in the side bar view.
   * Delegates to multiFilePreviewBuilder.
   * @param {boolean} [reveal=false] - Open the side bar if it is hidden (explicit commands).
   */
  async previewMultiple(uris, commitRef, baselineRef, reveal = false) {
    if (!(await this.ensurePanel(reveal))) return
    await previewMultiple(
      this.state, this.config,
      (specRoot) => this.ensureHandler(specRoot),
      () => this.registerMessageHandler(),
      () => this.buildResourceRoots(),
      uris, commitRef, baselineRef
    )
    this.refreshOutline()
  }
}

module.exports = { PreviewManager, scrollSyncScript }
