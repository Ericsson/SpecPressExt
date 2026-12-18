// Tests for src/vscode/referenceTools.js (reference tooltip, live link check) with a mocked vscode module.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

let passed = 0
let failed = 0
function test(name, fn) {
  try {
    fn()
    console.log(`  \u2713 ${name}`)
    passed++
  } catch (e) {
    console.log(`  \u2717 ${name}`)
    console.log(`    ${e.message}`)
    failed++
  }
}

// ── Mock vscode ──
const diagnostics = new Map()
class MarkdownString { constructor() { this.value = '' } appendMarkdown(t) { this.value += t; return this } }
class Range { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d } } }
class Hover { constructor(contents, range) { this.contents = contents; this.range = range } }
class Diagnostic { constructor(range, message, severity) { this.range = range; this.message = message; this.severity = severity } }
const vscodeMock = {
  MarkdownString, Range, Hover, Diagnostic,
  DiagnosticSeverity: { Error: 0 },
  Uri: { file: (p) => ({ fsPath: p, toString: () => p }) },
  workspace: { textDocuments: [] },
  languages: { createDiagnosticCollection: () => ({ set: (u, d) => diagnostics.set(u.fsPath, d), delete: (u) => diagnostics.delete(u.fsPath) }) },
}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}
const { ReferenceHoverProvider, LiveLinkCheck } = require('../../src/vscode/referenceTools')

// ── Fixture spec ──
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-reftools-'))
const spec = path.join(root, 'spec')
const write = (rel, text) => { const p = path.join(spec, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p }
const diagrams = write('04 Blocks/03 Diagrams.md', '## x.x Diagrams\n\n### x.x.1 Mermaid\n\n![a](a.png)\n\nFigure x.x.x-1: Message flow\n')
const from = write('04 Blocks/01 Text.md', '## x.x Text\n\nSee [x](03%20Diagrams.md#Figure-x.x.1-1) and [x](03%20Diagrams.md#x.x.1).\nBroken: [x](03%20Diagrams.md#Table-x.x.1-9)\n')
write('04 Blocks/a.png', 'png')
const config = { getSpecRootForFile: () => spec, findSpecRootFor: () => spec, isInsideSpecRoot: () => true }
const doc = {
  uri: { fsPath: from, scheme: 'file', toString: () => from },
  languageId: 'markdown',
  lineAt: (n) => ({ text: fs.readFileSync(from, 'utf8').split('\n')[n] }),
}
const hover = (line, col) => new ReferenceHoverProvider(config).provideHover(doc, { line, character: col })

console.log('referenceTools')

test('tooltip of a figure reference: derived number, caption and file', () => {
  const h = hover(2, 8)
  assert.ok(h, 'hover expected')
  assert.ok(h.contents.value.startsWith('**Figure 4.3.1-1**: Message flow'), h.contents.value)
  assert.ok(h.contents.value.includes('03 Diagrams.md, line 7'), h.contents.value)
})

test('tooltip of a heading reference: derived number and heading text', () => {
  const line = fs.readFileSync(from, 'utf8').split('\n')[2]
  const h = hover(2, line.indexOf('#x.x.1'))
  assert.ok(h.contents.value.startsWith('**4.3.1** Mermaid'), h.contents.value)
})

test('tooltip of a reference whose target does not exist', () => {
  const h = hover(3, 12)
  assert.ok(/Reference target not found: Table caption `Table-x.x.1-9` in 03 Diagrams\.md/.test(h.contents.value), h.contents.value)
})

test('no tooltip outside reference links', () => {
  assert.strictEqual(hover(0, 3), null)
})

test('live check: missing reference targets are reported in the Problems panel', () => {
  new LiveLinkCheck(config).check(doc)
  const d = diagnostics.get(from)
  assert.ok(d && d.length === 1, JSON.stringify(d && d.map(x => x.message)))
  assert.ok(/Reference target not found: Table caption 'Table-x\.x\.1-9'/.test(d[0].message))
  assert.strictEqual(d[0].range.start.line, 3)
})

fs.rmSync(root, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
