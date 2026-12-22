// Tests for src/vscode/curlyQuotes.js: warnings, quick fixes and source.fixAll.specpress
// (editor.codeActionsOnSave) for curly quotation marks, with a mocked vscode module.
const { test } = require('node:test')
const assert = require('assert')
const path = require('path')
const { installVscodeMock, createVscodeMock, uri } = require('./support/vscode')

class CodeActionKind {
  constructor(value) { this.value = value }
  append(part) { return new CodeActionKind(`${this.value}.${part}`) }
  intersects(other) { return this.value === other.value || this.value.startsWith(other.value + '.') || other.value.startsWith(this.value + '.') }
}
CodeActionKind.QuickFix = new CodeActionKind('quickfix')
CodeActionKind.SourceFixAll = new CodeActionKind('source.fixAll')
class CodeAction { constructor(title, kind) { this.title = title; this.kind = kind } }
class WorkspaceEdit {
  constructor() { this.edits = [] }
  replace(u, range, text) { this.edits.push({ uri: u, range, text }) }
}
const published = new Map()
const vscode = installVscodeMock(createVscodeMock({
  CodeActionKind, CodeAction, WorkspaceEdit,
  languages: {
    createDiagnosticCollection: () => ({
      set: (u, d) => published.set(u.fsPath, d), delete: (u) => published.delete(u.fsPath), dispose() {},
    }),
  },
}))
const { CurlyQuoteCheck } = require('../../src/vscode/curlyQuotes')

const specRoot = path.resolve('/ws/specification')
const config = { getSpecRootForFile: (f) => (path.resolve(f).startsWith(specRoot) ? specRoot : null) }
const doc = (file, text) => ({ uri: uri(path.resolve(file)), languageId: 'markdown', getText: () => text })
const text = 'He said \u201Chi\u201D.\nCode `\u201Cx\u201D` ok, it\u2019s fine.\n'

;(async () => {

  await test('warnings for curly quotes outside code, only in files of the specification', () => {
    const check = new CurlyQuoteCheck(config)
    const d = doc('/ws/specification/01 Intro.md', text)
    check.check(d)
    const diags = published.get(d.uri.fsPath)
    assert.deepStrictEqual(diags.map(x => `${x.range.start.line}:${x.range.start.character}`), ['0:8', '0:11', '1:17'])
    assert.ok(/Curly quotation mark "\u201C" \(U\+201C\): 3GPP specifications use the straight "/.test(diags[0].message), diags[0].message)
    assert.strictEqual(diags[0].severity, vscode.DiagnosticSeverity.Warning)
    const readme = doc('/ws/README.md', text)
    check.check(readme)
    assert.ok(!published.has(readme.uri.fsPath), 'README outside the specification root: not checked')
  })

  await test('quick fix for one quote, and "replace all" in the file', () => {
    const check = new CurlyQuoteCheck(config)
    const d = doc('/ws/specification/01 Intro.md', text)
    check.check(d)
    const diag = published.get(d.uri.fsPath)[1]
    const actions = check.provideCodeActions(d, diag.range, { diagnostics: [diag] })
    assert.deepStrictEqual(actions.map(a => a.title), ['Replace "\u201D" by "', 'Replace all 3 curly quotation marks in this file'])
    assert.deepStrictEqual(actions[0].edit.edits.map(e => e.text), ['"'])
    assert.deepStrictEqual(actions[1].edit.edits.map(e => e.text), ['"', '"', "'"])
  })

  await test('source.fixAll.specpress (on save): one action replacing all; nothing without quotes or outside the spec', () => {
    const check = new CurlyQuoteCheck(config)
    const only = CodeActionKind.SourceFixAll
    const d = doc('/ws/specification/01 Intro.md', text)
    const actions = check.provideCodeActions(d, null, { diagnostics: [], only })
    assert.strictEqual(actions.length, 1)
    assert.strictEqual(actions[0].kind.value, 'source.fixAll.specpress')
    assert.strictEqual(actions[0].edit.edits.length, 3)
    assert.deepStrictEqual(check.provideCodeActions(doc('/ws/specification/02.md', 'straight "quotes"'), null, { diagnostics: [], only }), [])
    assert.deepStrictEqual(check.provideCodeActions(doc('/ws/README.md', text), null, { diagnostics: [], only }), [])
  })
})()
