const assert = require('assert')
const fs = require('fs')
const os = require('os')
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

// ── Fixture spec ──
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-insref-'))
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
  return path.join(root, rel)
}
const fromFile = write('04 Blocks/01 Paragraphs.md', '## x.x Paragraphs\n\nSee \n')
const diagrams = write('04 Blocks/03 Diagrams.md', '## x.x Diagrams\n\n### x.x.1 Mermaid\n\n![a](a.png)\n\nFigure x.x.x-1: First\n\n![b](b.png)\n\nFigure x.x.x-2: Second\n')
write('05 Other/01 Tables.md', '## x.x Tables\n\nTable x.x-1: Values\n\n| A |\n|---|\n| 1 |\n')

// ── Mock vscode ──
const picks = []      // queued answers for showQuickPick: (items) => item
const shown = []      // [items, options] per showQuickPick call
const messages = []
let edits = []
let selectionText = ''
const editor = {
  document: {
    uri: { fsPath: fromFile },
    languageId: 'markdown',
    getText: (range) => range ? selectionText : fs.readFileSync(fromFile, 'utf8'),
  },
  selection: { isEmpty: true },
  edit: async (fn) => { fn({ replace: (sel, text) => edits.push(text) }); return true },
}
const vscodeMock = {
  window: {
    activeTextEditor: editor,
    showQuickPick: async (items, opts) => { shown.push([items, opts]); const f = picks.shift(); return f ? f(items) : undefined },
    showErrorMessage: (m) => messages.push(m),
    showWarningMessage: (m) => messages.push(m),
    showInformationMessage: (m) => messages.push(m),
  },
  workspace: { textDocuments: [] },
}
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock }

const { insertReference } = require('../../src/vscode/insertReference')
const config = { getSpecRootForFile: (f) => f.startsWith(root) ? root : '' }
const reset = () => { picks.length = 0; shown.length = 0; messages.length = 0; edits = []; selectionText = '' }

async function run() {
  console.log('insert reference')

  await test('kind picker shows counts; figure list shows resolved numbers; link uses placeholder form', async () => {
    reset()
    picks.push(items => items.find(i => i.kind === 'figure'))
    picks.push(items => items.find(i => i.label.startsWith('Figure 4.3.1-2')))
    await insertReference(config)
    assert.deepStrictEqual(shown[0][0].map(i => i.description), ['4 headings', '2 figures', '1 tables'])
    assert.deepStrictEqual(shown[1][0].map(i => i.label), ['Figure 4.3.1-1: First', 'Figure 4.3.1-2: Second'])
    assert.strictEqual(shown[1][0][0].description, '04 Blocks/03 Diagrams.md')
    assert.strictEqual(shown[1][1].matchOnDescription, true)
    assert.deepStrictEqual(edits, ['[x](03%20Diagrams.md#Figure-x.x.1-2)'])
  })

  await test('heading in this file and table in another folder', async () => {
    reset()
    picks.push(items => items.find(i => i.kind === 'heading'))
    picks.push(items => items.find(i => i.label === '4.1 Paragraphs'))
    await insertReference(config)
    assert.match(shown[1][0].find(i => i.label === '4.1 Paragraphs').description, /\(this file\)/)
    assert.deepStrictEqual(edits, ['[x](#x.x)'])

    reset()
    picks.push(items => items.find(i => i.kind === 'table'))
    picks.push(items => items[0])
    await insertReference(config)
    assert.strictEqual(shown[1][0][0].label, 'Table 5.1-1: Values')
    assert.deepStrictEqual(edits, ['[x](../05%20Other/01%20Tables.md#Table-x.x-1)'])
  })

  await test('selected text becomes the link text', async () => {
    reset()
    selectionText = 'the mermaid section'
    picks.push(items => items.find(i => i.kind === 'heading'))
    picks.push(items => items.find(i => i.label === '4.3.1 Mermaid'))
    await insertReference(config)
    assert.deepStrictEqual(edits, ['[the mermaid section](03%20Diagrams.md#x.x.1)'])
  })

  await test('unsaved changes of open documents are used', async () => {
    reset()
    vscodeMock.workspace.textDocuments = [{ uri: { fsPath: diagrams }, getText: () => '## x.x Diagrams\n\n### x.x.1 Renamed\n' }]
    picks.push(items => items.find(i => i.kind === 'heading'))
    picks.push(() => undefined)
    await insertReference(config)
    assert.ok(shown[1][0].some(i => i.label === '4.3.1 Renamed'))
    vscodeMock.workspace.textDocuments = []
  })

  await test('cancel inserts nothing; files outside the spec root get a warning', async () => {
    reset()
    await insertReference(config)
    assert.deepStrictEqual(edits, [])
    reset()
    editor.document.uri.fsPath = path.join(os.tmpdir(), 'elsewhere.md')
    await insertReference(config)
    assert.match(messages[0], /derived section numbers/)
    editor.document.uri.fsPath = fromFile
  })

  fs.rmSync(root, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run()
