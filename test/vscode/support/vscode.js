/**
 * A mocked `vscode` module for the extension tests (test/vscode). The tests run with
 * node:test outside VS Code; each test file is its own process, so a mock installed by one
 * file does not affect the others.
 *
 *   const { installVscodeMock, createVscodeMock } = require('./support/vscode')
 *   const vscode = installVscodeMock(createVscodeMock({ window: { activeTextEditor: null } }))
 *
 * installVscodeMock() must run before the extension modules are required.
 */
const Module = require('module')

const disposable = () => ({ dispose() {} })
/** An event function as vscode provides them (`onDidChange(listener)` → Disposable). */
const event = () => () => disposable()

class Position {
  constructor(line, character) { this.line = line; this.character = character }
  translate(dl = 0, dc = 0) { return new Position(this.line + dl, this.character + dc) }
  isBefore(o) { return this.line < o.line || (this.line === o.line && this.character < o.character) }
  isEqual(o) { return this.line === o.line && this.character === o.character }
}
class Range {
  constructor(a, b, c, d) {
    if (typeof a === 'number') { this.start = new Position(a, b); this.end = new Position(c, d) }
    else { this.start = a; this.end = b }
  }
}
class Selection extends Range {
  constructor(anchor, active) { super(anchor, active); this.anchor = anchor; this.active = active }
}
class EventEmitter {
  constructor() { this.listeners = [] }
  get event() { return (fn) => { this.listeners.push(fn); return { dispose: () => { this.listeners = this.listeners.filter(l => l !== fn) } } } }
  fire(value) { for (const fn of this.listeners) fn(value) }
  dispose() { this.listeners = [] }
}
class Disposable {
  constructor(fn) { this.fn = fn }
  dispose() { if (this.fn) this.fn() }
  static from(...items) { return new Disposable(() => items.forEach(i => i && i.dispose && i.dispose())) }
}
const uri = (fsPath) => ({ fsPath, path: String(fsPath).replace(/\\/g, '/'), scheme: 'file', toString: () => 'file://' + String(fsPath).replace(/\\/g, '/') })

/** Merges `overrides` into `base` (plain objects recursively; everything else replaced). */
function merge(base, overrides) {
  for (const [k, v] of Object.entries(overrides || {})) {
    const plain = v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
    if (plain && base[k] && typeof base[k] === 'object') merge(base[k], v)
    else base[k] = v
  }
  return base
}

/**
 * A vscode API with the parts the extension uses. Messages, registered commands and executed
 * commands are recorded in `mock.recorded` ({ messages, commands, executed }).
 * @param {object} [overrides] - Merged into the mock (e.g. `{ window: { showQuickPick: ... } }`).
 * @param {object} [settings] - Values of workspace.getConfiguration(...).get(key).
 */
function createVscodeMock(overrides = {}, settings = {}) {
  const recorded = { messages: [], commands: [], executed: [] }
  const message = (kind) => async (text, ...rest) => {
    recorded.messages.push({ kind, text, rest })
    return undefined
  }
  const mock = {
    recorded,
    Position, Range, Selection, EventEmitter, Disposable,
    Uri: { file: uri, parse: (s) => uri(String(s).replace(/^file:\/\//, '')), joinPath: (u, ...p) => uri([u.fsPath, ...p].join('/')) },
    ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
    ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    TreeItem: class TreeItem { constructor(label, collapsibleState) { this.label = label; this.collapsibleState = collapsibleState } },
    ThemeIcon: class ThemeIcon { constructor(id, color) { this.id = id; this.color = color } },
    ThemeColor: class ThemeColor { constructor(id) { this.id = id } },
    MarkdownString: class MarkdownString {
      constructor(value = '', supportThemeIcons = false) { this.value = value; this.supportThemeIcons = supportThemeIcons; this.isTrusted = false }
      appendMarkdown(s) { this.value += s; return this }
      appendText(s) { this.value += s; return this }
    },
    Hover: class Hover { constructor(contents, range) { this.contents = contents; this.range = range } },
    Diagnostic: class Diagnostic { constructor(range, message, severity) { this.range = range; this.message = message; this.severity = severity } },
    CompletionItem: class CompletionItem { constructor(label, kind) { this.label = label; this.kind = kind } },
    CompletionItemKind: { Text: 0, Snippet: 14, Reference: 17 },
    window: {
      activeTextEditor: undefined,
      visibleTextEditors: [],
      showInformationMessage: message('info'),
      showWarningMessage: message('warning'),
      showErrorMessage: message('error'),
      showQuickPick: async () => undefined,
      showInputBox: async () => undefined,
      showOpenDialog: async () => undefined,
      showTextDocument: async (doc) => ({ document: doc, selection: null, revealRange() {}, visibleRanges: [] }),
      setStatusBarMessage: (text) => { recorded.messages.push({ kind: 'status', text }); return disposable() },
      withProgress: async (opts, fn) => fn({ report() {} }, { isCancellationRequested: false, onCancellationRequested: event() }),
      createOutputChannel: () => ({ appendLine() {}, append() {}, show() {}, clear() {}, dispose() {} }),
      createTextEditorDecorationType: () => disposable(),
      registerWebviewViewProvider: () => disposable(),
      registerFileDecorationProvider: () => disposable(),
      registerCustomEditorProvider: () => disposable(),
      createTreeView: () => ({ reveal: async () => {}, onDidChangeSelection: event(), dispose() {} }),
      onDidChangeActiveTextEditor: event(),
      onDidChangeTextEditorSelection: event(),
      onDidChangeTextEditorVisibleRanges: event(),
      onDidChangeVisibleTextEditors: event(),
      tabGroups: { all: [], onDidChangeTabs: event() },
    },
    workspace: {
      workspaceFolders: undefined,
      textDocuments: [],
      getConfiguration: () => ({
        get: (key, def) => (Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : def),
        has: (key) => Object.prototype.hasOwnProperty.call(settings, key),
        inspect: () => undefined,
        update: async () => {},
      }),
      openTextDocument: async (p) => ({ uri: uri(typeof p === 'string' ? p : p.fsPath), getText: () => '', lineCount: 0 }),
      createFileSystemWatcher: () => ({ onDidChange: event(), onDidCreate: event(), onDidDelete: event(), dispose() {} }),
      onDidChangeConfiguration: event(),
      onDidChangeTextDocument: event(),
      onDidSaveTextDocument: event(),
      onDidOpenTextDocument: event(),
      onDidCloseTextDocument: event(),
      fs: { readFile: async () => new Uint8Array(), writeFile: async () => {} },
    },
    commands: {
      registerCommand: (id, fn) => { recorded.commands.push(id); return disposable() },
      executeCommand: async (id, ...args) => { recorded.executed.push([id, ...args]); return undefined },
    },
    languages: {
      createDiagnosticCollection: () => ({ set() {}, delete() {}, clear() {}, get: () => [], forEach() {}, dispose() {} }),
      registerHoverProvider: () => disposable(),
      registerDocumentSymbolProvider: () => disposable(),
      registerCompletionItemProvider: () => disposable(),
      registerCodeActionsProvider: () => disposable(),
    },
    env: { clipboard: { writeText: async () => {}, readText: async () => '' }, openExternal: async () => true },
  }
  return merge(mock, overrides)
}

let installed = null

/**
 * Makes `require('vscode')` return `mock` in this process (both through Module._load and
 * require.cache, as the former per-file hooks did).
 * @returns {object} the mock
 */
function installVscodeMock(mock = createVscodeMock()) {
  if (!installed) {
    const origLoad = Module._load
    Module._load = function (request, parent, isMain) {
      if (request === 'vscode') return installed
      return origLoad.call(this, request, parent, isMain)
    }
    const origResolve = Module._resolveFilename
    Module._resolveFilename = function (request, ...args) {
      if (request === 'vscode') return 'vscode'
      return origResolve.call(this, request, ...args)
    }
  }
  installed = mock
  require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: mock }
  return mock
}

module.exports = { createVscodeMock, installVscodeMock, Position, Range, Selection, EventEmitter, Disposable, uri, event, disposable }
