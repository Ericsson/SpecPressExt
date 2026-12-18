// Tests for src/vscode/diffEditorFollower.js (git diff detection) with a mocked vscode module.
const assert = require('assert')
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
const specRoot = path.resolve('/repo/spec')
const specFile = path.join(specRoot, '01 Intro.md')

function makeUri(scheme, fsPath, query = '') {
  return { scheme, fsPath, query, toString: () => `${scheme}:${fsPath}?${query}` }
}
const fileUri = (p) => makeUri('file', p)
const gitUri = (p, ref) => makeUri('git', p, JSON.stringify({ path: p, ref }))

class TabInputText { constructor(uri) { this.uri = uri } }
class TabInputTextDiff { constructor(original, modified) { this.original = original; this.modified = modified } }

const vscodeMock = {
  TabInputText,
  TabInputTextDiff,
  window: {
    visibleTextEditors: [],
    tabGroups: { all: [], activeTabGroup: null },
  },
}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}

const { getActiveDiff, parseSide, UNKNOWN } = require('../../src/vscode/diffEditorFollower')
const config = { isInsideSpecRoot: (f) => path.resolve(f).startsWith(specRoot) }

const editorFor = (uri, viewColumn = 1) => ({ document: { uri }, viewColumn })
function setScene({ editors = [], groups = [], active = 0 }) {
  vscodeMock.window.visibleTextEditors = editors
  const all = groups.map(input => ({ activeTab: input ? { input } : null }))
  vscodeMock.window.tabGroups = { all, activeTabGroup: all[active] || null }
}

console.log('diffEditorFollower')

test('parseSide: file, index ("~" and ""), commit, other schemes', () => {
  assert.deepStrictEqual(parseSide(fileUri(specFile)), { kind: 'local', fsPath: specFile })
  assert.strictEqual(parseSide(gitUri(specFile, '~')).kind, 'index')
  assert.strictEqual(parseSide(gitUri(specFile, '')).kind, 'index')
  assert.deepStrictEqual(parseSide(gitUri(specFile, 'abc123')), { kind: 'commit', ref: 'abc123', fsPath: specFile })
  assert.strictEqual(parseSide(makeUri('gitlens', specFile)), null)
})

test('working-copy diff: both sides of the active diff tab are detected', () => {
  const o = gitUri(specFile, '~')
  const m = fileUri(specFile)
  setScene({ editors: [editorFor(o), editorFor(m)], groups: [new TabInputTextDiff(o, m)] })
  for (const uri of [o, m]) {
    const diff = getActiveDiff(config, editorFor(uri))
    assert.ok(diff && diff !== UNKNOWN, 'diff expected')
    assert.strictEqual(diff.original.kind, 'index')
    assert.strictEqual(diff.modified.kind, 'local')
    assert.strictEqual(diff.filePath, specFile)
  }
})

test('commit-vs-commit diff', () => {
  const o = gitUri(specFile, 'aaa111')
  const m = gitUri(specFile, 'bbb222')
  setScene({ editors: [editorFor(o), editorFor(m)], groups: [new TabInputTextDiff(o, m)] })
  const diff = getActiveDiff(config, editorFor(m))
  assert.ok(diff && diff !== UNKNOWN)
  assert.strictEqual(diff.original.ref, 'aaa111')
  assert.strictEqual(diff.modified.ref, 'bbb222')
})

test('an editor that does not belong to the active diff tab is UNKNOWN', () => {
  const o = gitUri(specFile, '~')
  const m = fileUri(specFile)
  setScene({ groups: [new TabInputTextDiff(o, m)] })
  assert.strictEqual(getActiveDiff(config, editorFor(fileUri(path.join(specRoot, '02 Other.md')))), UNKNOWN)
})

test('files outside the spec root are ignored', () => {
  const outside = path.resolve('/repo/README.md')
  const o = gitUri(outside, '~')
  const m = fileUri(outside)
  setScene({ groups: [new TabInputTextDiff(o, m)] })
  assert.strictEqual(getActiveDiff(config, editorFor(m)), null)
})

test('a non-text tab (e.g. the preview) is UNKNOWN, a plain text tab is no diff', () => {
  const plain = editorFor(fileUri(specFile))
  setScene({ editors: [plain], groups: [{}] })
  assert.strictEqual(getActiveDiff(config, null), UNKNOWN)
  setScene({ editors: [plain], groups: [new TabInputText(fileUri(specFile))] })
  assert.strictEqual(getActiveDiff(config, plain), null)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
