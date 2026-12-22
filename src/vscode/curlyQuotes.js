/**
 * Curly quotation marks in the markdown files of the specification: 3GPP specifications use
 * only the straight " and '. They are marked as warnings (Problems panel) with quick fixes
 * (this quote, all in the file), and "source.fixAll.specpress" replaces them all, e.g. on save:
 *
 *   "[markdown]": { "editor.codeActionsOnSave": { "source.fixAll.specpress": "explicit" } }
 *
 * Quotes in code blocks and inline code are left alone (lib/common/curlyQuotes.js). The check
 * ships with the extension, so the repository needs no custom markdownlint rule (JavaScript).
 */
const vscode = require('vscode')
const path = require('path')
const { findCurlyQuotes } = require('../../lib')

const SOURCE = 'SpecPress'
const CODE = 'curlyQuote'
const DEBOUNCE_MS = 300

const pathKey = (p) => (process.platform === 'win32' ? path.normalize(p).toLowerCase() : path.normalize(p))
const isMarkdown = (doc) => doc.languageId === 'markdown' || /\.(md|markdown)$/i.test(doc.uri.fsPath)

/** Code action kind of "replace all curly quotes" for editor.codeActionsOnSave. */
function fixAllKind() {
  return vscode.CodeActionKind.SourceFixAll.append('specpress')
}

class CurlyQuoteCheck {
  /** @param {import('./configLoader').ConfigLoader} config */
  constructor(config) {
    this._config = config
    this.collection = vscode.languages.createDiagnosticCollection('specpress-quotes')
    this._timers = new Map()
  }

  /** @param {vscode.ExtensionContext} context */
  register(context) {
    context.subscriptions.push(
      this.collection,
      vscode.workspace.onDidOpenTextDocument(doc => this.check(doc)),
      vscode.workspace.onDidChangeTextDocument(e => this._schedule(e.document)),
      vscode.workspace.onDidCloseTextDocument(doc => { this._clearTimer(doc); this.collection.delete(doc.uri) }),
      // Other specification roots: check again (after the config cache was reset, see workspaceSetup.js)
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('specpress.specificationRootPath')) setTimeout(() => this.refreshAll(), 0)
      }),
      vscode.languages.registerCodeActionsProvider({ language: 'markdown' }, this, {
        providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, fixAllKind()],
      }),
      { dispose: () => { for (const t of this._timers.values()) clearTimeout(t); this._timers.clear() } }
    )
    this.refreshAll()
  }

  /** Checks all open documents again (e.g. after the spec root changed). */
  refreshAll() {
    for (const doc of vscode.workspace.textDocuments) this.check(doc)
  }

  /** Whether the document is a markdown file of the specification. */
  applies(doc) {
    return doc.uri.scheme === 'file' && isMarkdown(doc) && !!this._config.getSpecRootForFile(doc.uri.fsPath)
  }

  /** @param {vscode.TextDocument} doc */
  check(doc) {
    if (doc.uri.scheme !== 'file' || !isMarkdown(doc)) return
    if (!this.applies(doc)) { this.collection.delete(doc.uri); return }
    const diagnostics = findCurlyQuotes(doc.getText()).map(q => {
      const range = new vscode.Range(q.line, q.column, q.line, q.column + 1)
      const code = q.char.codePointAt(0).toString(16).toUpperCase()
      const d = new vscode.Diagnostic(range,
        `Curly quotation mark "${q.char}" (U+${code}): 3GPP specifications use the straight ${q.replacement}`,
        vscode.DiagnosticSeverity.Warning)
      d.source = SOURCE
      d.code = CODE
      return d
    })
    if (diagnostics.length) this.collection.set(doc.uri, diagnostics)
    else this.collection.delete(doc.uri)
  }

  /**
   * Quick fixes for the marked quotes, and "replace all" (also as source.fixAll.specpress,
   * used by editor.codeActionsOnSave). The edits are computed from the current text.
   */
  provideCodeActions(document, range, context) {
    if (!this.applies(document)) return []
    const only = context && context.only
    const fixAll = fixAllKind()
    const found = findCurlyQuotes(document.getText())
    if (!found.length) return []
    const replaceAll = (title, kind) => {
      const action = new vscode.CodeAction(title, kind)
      action.edit = new vscode.WorkspaceEdit()
      for (const q of found) action.edit.replace(document.uri, new vscode.Range(q.line, q.column, q.line, q.column + 1), q.replacement)
      return action
    }
    // On save / "Fix All": all of them, nothing else
    if (only && fixAll.intersects(only) && !vscode.CodeActionKind.QuickFix.intersects(only)) {
      return [replaceAll(`Replace ${found.length} curly quotation mark(s) by straight ones`, fixAll)]
    }
    const ours = ((context && context.diagnostics) || []).filter(d => d.source === SOURCE && d.code === CODE)
    if (!ours.length) return []
    const actions = []
    for (const d of ours) {
      const q = found.find(f => f.line === d.range.start.line && f.column === d.range.start.character)
      if (!q) continue
      const action = new vscode.CodeAction(`Replace "${q.char}" by ${q.replacement}`, vscode.CodeActionKind.QuickFix)
      action.edit = new vscode.WorkspaceEdit()
      action.edit.replace(document.uri, d.range, q.replacement)
      action.diagnostics = [d]
      action.isPreferred = true
      actions.push(action)
    }
    if (found.length > 1) actions.push(replaceAll(`Replace all ${found.length} curly quotation marks in this file`, vscode.CodeActionKind.QuickFix))
    return actions
  }

  _schedule(doc) {
    if (doc.uri.scheme !== 'file' || !isMarkdown(doc)) return
    this._clearTimer(doc)
    this._timers.set(pathKey(doc.uri.fsPath), setTimeout(() => {
      this._timers.delete(pathKey(doc.uri.fsPath))
      this.check(doc)
    }, DEBOUNCE_MS))
  }

  _clearTimer(doc) {
    const k = pathKey(doc.uri.fsPath)
    if (this._timers.has(k)) { clearTimeout(this._timers.get(k)); this._timers.delete(k) }
  }
}

module.exports = { CurlyQuoteCheck, SOURCE, CODE }
