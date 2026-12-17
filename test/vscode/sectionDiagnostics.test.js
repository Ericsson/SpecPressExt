const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const Module = require('module')

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
    passed++
  } catch (e) {
    console.log(`  ✗ ${name}`)
    console.log(`    ${e.message}`)
    failed++
  }
}

// ── Mock vscode module ──────────────────────────────────────────

class Range {
  constructor(sl, sc, el, ec) {
    this.start = { line: sl, character: sc }
    this.end = { line: el, character: ec }
  }
}
class Diagnostic {
  constructor(range, message, severity) { Object.assign(this, { range, message, severity }) }
}
class CodeAction {
  constructor(title, kind) { Object.assign(this, { title, kind }) }
}
class WorkspaceEdit {
  constructor() { this.edits = [] }
  replace(uri, range, newText) { this.edits.push({ uri, range, newText }) }
}

/** Diagnostic collection mock: fsPath → diagnostics */
const published = new Map()
const collection = {
  set: (uri, diags) => published.set(uri.fsPath, diags),
  delete: (uri) => published.delete(uri.fsPath),
  dispose: () => {}
}

const vscodeMock = {
  Range, Diagnostic, CodeAction, WorkspaceEdit,
  DiagnosticSeverity: { Error: 0 },
  CodeActionKind: { QuickFix: 'quickfix' },
  Uri: { file: (p) => ({ fsPath: p, scheme: 'file' }) },
  languages: {
    createDiagnosticCollection: () => collection,
    registerCodeActionsProvider: () => ({ dispose: () => {} })
  },
  workspace: {
    textDocuments: [],
    createFileSystemWatcher: () => ({ onDidCreate: () => ({}), onDidDelete: () => ({}), dispose: () => {} }),
    onDidOpenTextDocument: () => ({}),
    onDidChangeTextDocument: () => ({}),
    onDidCloseTextDocument: () => ({})
  }
}

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock }

const { SectionDiagnostics } = require('../../src/vscode/sectionDiagnostics')

// ── Fixtures ────────────────────────────────────────────────────

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-diag-'))
const specRoot = path.join(tmp, 'spec')

function writeSpec(rel, content) {
  const full = path.join(specRoot, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
  return full
}

function makeConfig(enabled = true) {
  return {
    deriveSectionNumbers: enabled,
    resolveSpecRoots: () => [specRoot],
    getSpecRootForFile: (f) => enabled && f.startsWith(specRoot) ? specRoot : ''
  }
}

function makeDoc(fsPath, text) {
  return { uri: vscodeMock.Uri.file(fsPath), languageId: 'markdown', getText: () => text }
}

async function run() {
  console.log('SectionDiagnostics')

  const apiFile = writeSpec('05_Arch/03_Interfaces/01_API.md', '')   // derives 5.3.1

  await test('publishes heading level mismatch with range and code', () => {
    published.clear()
    const sd = new SectionDiagnostics(makeConfig())
    sd.validateDocument(makeDoc(apiFile, '### x.x.x API\n\n### x.x.x.1 Wrong'))
    const diags = published.get(apiFile)
    assert.strictEqual(diags.length, 1)
    assert.strictEqual(diags[0].code, 'headingLevelMismatch')
    assert.strictEqual(diags[0].source, 'SpecPress')
    assert.deepStrictEqual([diags[0].range.start.line, diags[0].range.start.character, diags[0].range.end.character], [2, 0, 3])
    assert.match(diags[0].message, /'###' \(3\) does not match .* 'x\.x\.x\.1' \(4\)/)
  })

  await test('quick fix replaces the heading hashes', () => {
    published.clear()
    const sd = new SectionDiagnostics(makeConfig())
    const doc = makeDoc(apiFile, '### x.x.x API\n\n### x.x.x.1 Wrong')
    sd.validateDocument(doc)
    const actions = sd.provideCodeActions(doc, null, { diagnostics: published.get(apiFile) })
    assert.strictEqual(actions.length, 1)
    assert.strictEqual(actions[0].title, "Change heading level to '####'")
    assert.strictEqual(actions[0].edit.edits[0].newText, '####')
    assert.strictEqual(actions[0].isPreferred, true)
  })

  await test('fixing the document clears its diagnostics', () => {
    published.clear()
    const sd = new SectionDiagnostics(makeConfig())
    sd.validateDocument(makeDoc(apiFile, '### x.x.x.1 Wrong'))
    assert.ok(published.has(apiFile))
    sd.validateDocument(makeDoc(apiFile, '### x.x.x API'))
    assert.ok(!published.has(apiFile))
  })

  await test('nothing reported when section numbering is disabled', () => {
    published.clear()
    const sd = new SectionDiagnostics(makeConfig(false))
    sd.validateDocument(makeDoc(apiFile, '### x.x.x.1 Wrong'))
    assert.ok(!published.has(apiFile))
  })

  await test('non-markdown documents are ignored', () => {
    published.clear()
    const sd = new SectionDiagnostics(makeConfig())
    sd.validateDocument({ uri: vscodeMock.Uri.file(apiFile.replace('.md', '.asn')), languageId: 'asn', getText: () => '### 1 x' })
    assert.strictEqual(published.size, 0)
  })

  await test('sibling number conflict reported on both files, folder on its first file', () => {
    published.clear()
    const fileA = writeSpec('06_Proc/02_Topic.md', '## x.x Topic')
    const folderHeading = writeSpec('06_Proc/02_Topic/00_Heading.md', '## x.x Topic')
    writeSpec('06_Proc/02_Topic/01_Sub.md', '### x.x.x Sub')
    const sd = new SectionDiagnostics(makeConfig())
    sd.checkConflicts()
    const onFile = published.get(fileA)
    const onFolder = published.get(folderHeading)
    assert.ok(onFile && onFile[0].code === 'duplicateSectionNumber', 'file diagnostic')
    assert.ok(onFolder && onFolder[0].code === 'duplicateSectionNumber', 'folder diagnostic')
    assert.match(onFile[0].message, /Section number 6\.2 of '02_Topic\.md' is also derived from '02_Topic\/'/)

    // Removing the stale file clears both diagnostics
    fs.rmSync(fileA)
    sd.checkConflicts()
    assert.ok(!published.has(fileA))
    assert.ok(!published.has(folderHeading))
  })

  await test('text and conflict diagnostics are combined per file', () => {
    published.clear()
    const x = writeSpec('07_X/01_One.md', '')
    writeSpec('07_X/01_Two.md', '')
    const sd = new SectionDiagnostics(makeConfig())
    sd.checkConflicts()
    sd.validateDocument(makeDoc(x, '## x Wrong'))
    const codes = published.get(x).map(d => d.code).sort()
    assert.ok(codes.includes('duplicateSectionNumber'), codes.join())
    assert.ok(codes.includes('placeholderDepth'), codes.join())
  })

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run()
