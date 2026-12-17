const assert = require('assert')
const path = require('path')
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
class CompletionItem {
  constructor(label, kind) { Object.assign(this, { label, kind }) }
}

const vscodeMock = { Range, CompletionItem, CompletionItemKind: { Snippet: 27 } }

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock }

const { HeadingCompletionProvider } = require('../../src/vscode/headingCompletionProvider')

// ── Helpers ─────────────────────────────────────────────────────

const specRoot = path.resolve('/ws/spec')
const file = path.join(specRoot, '05_Arch', '01_Overview.md') // derives 5.1

function makeConfig(enabled = true) {
  return { getSpecRootForFile: (f) => enabled && f.startsWith(specRoot) ? specRoot : '' }
}

function makeDoc(text) {
  const lines = text.split('\n')
  return {
    uri: { fsPath: file },
    getText: () => text,
    lineAt: (i) => ({ text: lines[i] })
  }
}

/** Completion items at the end of line `line` of `text`. */
function complete(text, line, enabled = true) {
  const doc = makeDoc(text)
  const character = text.split('\n')[line].length
  return new HeadingCompletionProvider(makeConfig(enabled)).provideCompletionItems(doc, { line, character })
}

async function run() {
  console.log('HeadingCompletionProvider')

  await test('first heading of the file gets level and placeholder from the path', () => {
    const items = complete('#', 0)
    assert.deepStrictEqual(items.map(i => i.insertText), ['## x.x ', '## x.x Overview'])
    assert.strictEqual(items[0].label.description, '5.1')
    assert.strictEqual(items[0].preselect, true)
    assert.deepStrictEqual([items[0].range.start.character, items[0].range.end.character], [0, 1])
  })

  await test('later heading: sibling, child and letter suffix between existing sections', () => {
    const text = '## x.x Overview\n### x.x.1 A\n\nText\n\n##\n### x.x.2 B'
    const items = complete(text, 5)
    assert.deepStrictEqual(items.map(i => i.insertText), ['### x.x.1a ', '#### x.x.1.1 '])
    assert.match(items[0].detail, /inserted between 5\.1\.1 and 5\.1\.2/)
    assert.deepStrictEqual([items[0].range.start.character, items[0].range.end.character], [0, 2])
    assert.ok(items[0].sortText < items[1].sortText)
  })

  await test('no completion when text follows the cursor or precedes the hashes', () => {
    const doc = makeDoc('## Existing heading')
    const p = new HeadingCompletionProvider(makeConfig())
    assert.strictEqual(p.provideCompletionItems(doc, { line: 0, character: 2 }), undefined)
    assert.strictEqual(complete('Text #', 0), undefined)
  })

  await test('no completion when section numbering is disabled', () => {
    assert.strictEqual(complete('#', 0, false), undefined)
  })

  await test('caption after "Figure " gets placeholder of the nearest heading and next number', () => {
    const text = '## x.x Overview\n### x.x.1 A\n\nFigure x.x.x-1: First\n\nFigure '
    const items = complete(text, 5)
    assert.deepStrictEqual(items.map(i => i.insertText), ['Figure x.x.x-2: '])
    assert.strictEqual(items[0].label.description, '5.1.1-2')
    assert.deepStrictEqual([items[0].range.start.character, items[0].range.end.character], [0, 7])
  })

  await test('partial keyword (Ctrl+Space) offers only matching caption types', () => {
    const text = '## x.x Overview\n\nTab'
    assert.deepStrictEqual(complete(text, 2).map(i => i.insertText), ['Table x.x-1: '])
    assert.deepStrictEqual(complete('## x.x Overview\n\nT', 2).map(i => i.insertText), ['Table x.x-1: '])
  })

  await test('no caption completion for other words or after a space following other words', () => {
    assert.strictEqual(complete('## x.x Overview\n\nThe ', 2), undefined)
    assert.strictEqual(complete('## x.x Overview\n\nFigures ', 2), undefined)
  })

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run()
