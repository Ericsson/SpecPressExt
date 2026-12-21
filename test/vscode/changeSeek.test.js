// Tests for src/vscode/changeSeek.js: the next file with tracked changes outside the live
// preview window, on a temporary git repository, with a mocked vscode module.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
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

const openDocs = []
const vscodeMock = { workspace: { get textDocuments() { return openDocs } } }
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}
const { nextChangedFileIndex } = require('../../src/vscode/changeSeek')
const { collectFiles } = require('../../lib')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-changeseek-'))
const spec = path.join(tmp, 'spec')
const g = (...args) => execFileSync('git', args, { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const write = (rel, text) => { const p = path.join(spec, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }

g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
for (let i = 1; i <= 8; i++) write(`0${i}_F.md`, `# x File ${i}\n\nText ${i}.\n`)
g('add', '-A'); g('commit', '-q', '-m', 'base')
const base = g('rev-parse', 'HEAD')
write('06_F.md', '# x File 6\n\nText 6 changed.\n')
write('02_F.md', '# x File 2\n\nText 2 changed.\n')

const files = collectFiles([spec])
const state = { changeTrackingCommit: base, changeTrackingRepoRoot: tmp, contextFiles: files, contextStartIdx: 3, contextEndIdx: 4 }
const name = (i) => path.basename(files[i])

console.log('changeSeek')
test('next/previous file with changes outside the window', () => {
  assert.strictEqual(name(nextChangedFileIndex(state, spec, 1)), '06_F.md')
  assert.strictEqual(name(nextChangedFileIndex(state, spec, -1)), '02_F.md')
})

test('none in that direction: -1', () => {
  assert.strictEqual(nextChangedFileIndex(Object.assign({}, state, { contextStartIdx: 6, contextEndIdx: 7 }), spec, 1), -1)
  assert.strictEqual(nextChangedFileIndex(Object.assign({}, state, { contextStartIdx: 0, contextEndIdx: 1 }), spec, -1), -1)
})

test('unsaved editor content counts', () => {
  const f8 = files.find(f => path.basename(f) === '08_F.md')
  openDocs.push({ uri: { scheme: 'file', fsPath: f8 }, isDirty: true, getText: () => '# x File 8\n\nUnsaved change.\n' })
  assert.strictEqual(name(nextChangedFileIndex(Object.assign({}, state, { contextStartIdx: 5, contextEndIdx: 6 }), spec, 1)), '08_F.md')
  openDocs.length = 0
})

test('without change tracking: null (move the window as before)', () => {
  assert.strictEqual(nextChangedFileIndex(Object.assign({}, state, { changeTrackingCommit: null }), spec, 1), null)
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
