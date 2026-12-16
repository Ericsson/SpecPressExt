const vscode = require('vscode')
const path = require('path')
const { validateSectionNumbers, findSectionNumberConflicts, collectFiles } = require('specpress')

/** Diagnostic source shown in the Problems panel. */
const SOURCE = 'SpecPress'
/** Delay after the last keystroke before a document is re-validated. */
const VALIDATE_DEBOUNCE_MS = 300
/** Delay after file system changes before sibling number conflicts are re-checked. */
const CONFLICT_DEBOUNCE_MS = 500

/** Map key for a file path (case-insensitive on Windows). */
function pathKey(fsPath) {
  const p = path.normalize(fsPath)
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function isMarkdownDocument(doc) {
  return doc.languageId === 'markdown' || /\.(md|markdown)$/i.test(doc.uri.fsPath)
}

/**
 * Shows section numbering problems as editor diagnostics (squiggles and Problems
 * panel) and offers quick fixes for them.
 *
 * Two kinds of problems are reported, both detected by the specpress library so
 * that editor, preview and export always agree:
 * - Per-file heading/caption problems (validateSectionNumbers), e.g. heading level
 *   '###' not matching placeholder 'x.x.x.1'. Computed for open markdown documents.
 * - Sibling files/folders deriving the same section number
 *   (findSectionNumberConflicts). Computed for the whole spec tree and shown on the
 *   affected files even when they are not open.
 *
 * Only active when specpress.deriveSectionNumbers is enabled.
 */
class SectionDiagnostics {
  /** @param {import('./configLoader').ConfigLoader} config */
  constructor(config) {
    this._config = config
    this.collection = vscode.languages.createDiagnosticCollection('specpress-numbering')
    /** @type {Map<string, {uri: vscode.Uri, diagnostics: vscode.Diagnostic[]}>} */
    this._textDiagnostics = new Map()
    /** @type {Map<string, {uri: vscode.Uri, diagnostics: vscode.Diagnostic[]}>} */
    this._conflictDiagnostics = new Map()
    this._timers = new Map()
    this._conflictTimer = null
  }

  /**
   * Registers listeners, the quick-fix provider and a file watcher, then
   * validates all open documents.
   * @param {vscode.ExtensionContext} context
   */
  register(context) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{md,markdown,asn}')
    context.subscriptions.push(
      this.collection,
      watcher,
      watcher.onDidCreate(() => this.scheduleConflictCheck()),
      watcher.onDidDelete(() => this.scheduleConflictCheck()),
      vscode.workspace.onDidOpenTextDocument(doc => this.validateDocument(doc)),
      vscode.workspace.onDidChangeTextDocument(e => this._scheduleValidate(e.document)),
      vscode.workspace.onDidCloseTextDocument(doc => this._clearTextDiagnostics(doc.uri)),
      vscode.languages.registerCodeActionsProvider(
        { language: 'markdown' }, this,
        { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
      ),
      { dispose: () => this._clearTimers() }
    )
    this.refreshAll()
  }

  /** Re-validates all open documents and the spec tree (e.g. after a settings change). */
  refreshAll() {
    for (const doc of vscode.workspace.textDocuments) this.validateDocument(doc)
    this.checkConflicts()
  }

  /**
   * Validates the headings and captions of one document.
   * @param {vscode.TextDocument} doc
   */
  validateDocument(doc) {
    if (doc.uri.scheme !== 'file' || !isMarkdownDocument(doc)) return
    const fsPath = doc.uri.fsPath
    const specRoot = this._config.getSpecRootForFile(fsPath)
    let items = []
    if (specRoot) {
      try {
        items = validateSectionNumbers(doc.getText(), fsPath, specRoot)
      } catch (e) {
        console.error('[SpecPress] section number validation failed:', e)
      }
    }
    const diagnostics = items.map(item => {
      const range = new vscode.Range(item.line, item.startCol, item.line, item.endCol)
      const d = new vscode.Diagnostic(range, item.message, vscode.DiagnosticSeverity.Error)
      d.source = SOURCE
      d.code = item.code
      return d
    })
    this._store(this._textDiagnostics, doc.uri, diagnostics)
    this._publish(doc.uri)
  }

  /** Debounced conflict check (file system changes arrive in bursts, e.g. git checkout). */
  scheduleConflictCheck() {
    if (this._conflictTimer) clearTimeout(this._conflictTimer)
    this._conflictTimer = setTimeout(() => {
      this._conflictTimer = null
      this.checkConflicts()
    }, CONFLICT_DEBOUNCE_MS)
  }

  /** Detects sibling files/folders with the same section number in all spec roots. */
  checkConflicts() {
    const previous = this._conflictDiagnostics
    this._conflictDiagnostics = new Map()

    if (this._config.deriveSectionNumbers) {
      for (const root of this._config.resolveSpecRoots()) {
        let conflicts = []
        try {
          conflicts = findSectionNumberConflicts(collectFiles([root]), root)
        } catch (e) {
          continue // spec root missing or unreadable
        }
        for (const conflict of conflicts) {
          for (const entry of conflict.entries) {
            // A folder is reported on its first file (its 00_ heading file, if any)
            const target = entry.isFolder ? entry.files[0] : entry.path
            if (!target) continue
            const label = (e) => `'${path.basename(e.path)}${e.isFolder ? '/' : ''}'`
            const others = conflict.entries.filter(o => o !== entry).map(label).join(', ')
            const message = `Section number ${conflict.sectionNumber} of ${label(entry)} is also derived from ${others} in the same folder. ` +
              `Every file and folder needs a unique number; use a letter suffix (e.g. '02a_') for a section inserted after the freeze.`
            const d = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 10000), message, vscode.DiagnosticSeverity.Error)
            d.source = SOURCE
            d.code = 'duplicateSectionNumber'
            const uri = vscode.Uri.file(target)
            const existing = this._conflictDiagnostics.get(pathKey(target))
            this._store(this._conflictDiagnostics, uri, existing ? [...existing.diagnostics, d] : [d])
          }
        }
      }
    }

    const affected = new Map()
    for (const [k, v] of previous) affected.set(k, v.uri)
    for (const [k, v] of this._conflictDiagnostics) affected.set(k, v.uri)
    for (const uri of affected.values()) this._publish(uri)
  }

  /**
   * Quick fixes for numbering diagnostics. The fix is recomputed from the current
   * document text so it can never apply to stale positions.
   */
  provideCodeActions(document, range, context) {
    const ours = context.diagnostics.filter(d => d.source === SOURCE)
    if (!ours.length) return []
    const specRoot = this._config.getSpecRootForFile(document.uri.fsPath)
    if (!specRoot) return []
    const items = validateSectionNumbers(document.getText(), document.uri.fsPath, specRoot)

    const actions = []
    for (const d of ours) {
      const item = items.find(it => it.fix && it.code === d.code &&
        it.line === d.range.start.line && it.startCol === d.range.start.character && it.endCol === d.range.end.character)
      if (!item) continue
      const action = new vscode.CodeAction(item.fix.title, vscode.CodeActionKind.QuickFix)
      action.edit = new vscode.WorkspaceEdit()
      action.edit.replace(document.uri, d.range, item.fix.newText)
      action.diagnostics = [d]
      action.isPreferred = true
      actions.push(action)
    }
    return actions
  }

  // -- Private --

  _scheduleValidate(doc) {
    if (doc.uri.scheme !== 'file' || !isMarkdownDocument(doc)) return
    const k = pathKey(doc.uri.fsPath)
    if (this._timers.has(k)) clearTimeout(this._timers.get(k))
    this._timers.set(k, setTimeout(() => {
      this._timers.delete(k)
      this.validateDocument(doc)
    }, VALIDATE_DEBOUNCE_MS))
  }

  _clearTextDiagnostics(uri) {
    const k = pathKey(uri.fsPath)
    if (this._timers.has(k)) { clearTimeout(this._timers.get(k)); this._timers.delete(k) }
    this._textDiagnostics.delete(k)
    this._publish(uri)
  }

  _store(map, uri, diagnostics) {
    const k = pathKey(uri.fsPath)
    if (diagnostics.length) map.set(k, { uri, diagnostics })
    else map.delete(k)
  }

  _publish(uri) {
    const k = pathKey(uri.fsPath)
    const all = [
      ...((this._textDiagnostics.get(k) || {}).diagnostics || []),
      ...((this._conflictDiagnostics.get(k) || {}).diagnostics || []),
    ]
    if (all.length) this.collection.set(uri, all)
    else this.collection.delete(uri)
  }

  _clearTimers() {
    for (const t of this._timers.values()) clearTimeout(t)
    this._timers.clear()
    if (this._conflictTimer) clearTimeout(this._conflictTimer)
  }
}

module.exports = { SectionDiagnostics, SOURCE }
