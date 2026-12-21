// Tests for src/vscode/outline.js (headings with derived section numbers for the preview outline).
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { OutlineCache, levelOf } = require('../../src/vscode/outline')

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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-outline-test-'))
const spec = path.join(root, 'spec')
const write = (rel, text) => {
  const p = path.join(spec, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text)
  return p
}
const a = write('05 Arch/01 Overview.md', '## x.x Overview\n\ntext\n\n### x.x.1 Details\n\n#### x.x.1.1 More\n')
const b = write('05 Arch/02 Parts.md', '## x.x Parts\n\nNo number here:\n\n### Plain\n')

console.log('outline')

test('levelOf counts the parts of the section number', () => {
  assert.strictEqual(levelOf('5'), 1)
  assert.strictEqual(levelOf('5.1.2'), 3)
  assert.strictEqual(levelOf('A.1'), 2)
})

test('numbered headings of all files in document order, with level, line and anchor', () => {
  const items = new OutlineCache().headings(spec, [a, b], (f) => fs.readFileSync(f, 'utf8'))
  assert.deepStrictEqual(items.map(i => [i.number, i.title, i.level, i.line, i.anchor]), [
    ['5', 'Arch', 1, 0, 'sec_5'], // folder heading (no file of its own)
    ['5.1', 'Overview', 2, 0, 'sec_5_1'],
    ['5.1.1', 'Details', 3, 4, 'sec_5_1_1'],
    ['5.1.1.1', 'More', 4, 6, 'sec_5_1_1_1'],
    ['5.2', 'Parts', 2, 0, 'sec_5_2'],
  ])
  assert.strictEqual(items[1].file, a)
})

test('unchanged files are taken from the cache; edited text (unsaved) is parsed again', () => {
  const cache = new OutlineCache()
  let reads = 0
  const texts = new Map([[a, fs.readFileSync(a, 'utf8')], [b, fs.readFileSync(b, 'utf8')]])
  const readFile = (f) => { reads++; return texts.get(f) }
  const first = cache.headings(spec, [a, b], readFile)
  const again = cache.headings(spec, [a, b], readFile)
  assert.deepStrictEqual(again, first)
  texts.set(b, '## x.x Parts renamed\n')
  const edited = cache.headings(spec, [a, b], readFile)
  assert.strictEqual(edited[edited.length - 1].title, 'Parts renamed')
  assert.strictEqual(reads, 6)
})

test('folders without a file of their own get their heading from the folder name, before their first file', () => {
  const c = write('06 Procedures/01 Setup/01 Steps.md', '### x.x.x Steps\n')
  const intro = write('07 Annex/00 Intro.md', '# x Annex\n') // folder heading written in a 00 file: not doubled
  const items = new OutlineCache().headings(spec, [a, b, c, intro], (f) => fs.readFileSync(f, 'utf8'))
  assert.deepStrictEqual(items.map(i => [i.number, i.title, i.level]), [
    ['5', 'Arch', 1],
    ['5.1', 'Overview', 2],
    ['5.1.1', 'Details', 3],
    ['5.1.1.1', 'More', 4],
    ['5.2', 'Parts', 2],
    ['6', 'Procedures', 1],
    ['6.1', 'Setup', 2],
    ['6.1.1', 'Steps', 3],
    ['7', 'Annex', 1],
  ])
  assert.strictEqual(items[5].file, c, 'a folder heading opens the folder\'s first file')
})

;(async () => {
  // Background variant (outline closed): same result; stops when a newer request came in
  const files = [a, b]
  const read = (f) => fs.readFileSync(f, 'utf8')
  try {
    const items = await new OutlineCache().headingsInBackground(spec, files, read)
    assert.deepStrictEqual(items, new OutlineCache().headings(spec, files, read))
    const many = Array.from({ length: 400 }, () => a)
    let current = true
    const slow = (f) => { const s = Date.now(); while (Date.now() - s < 1) { /* 1 ms per file */ } current = false; return read(f) }
    assert.strictEqual(await new OutlineCache().headingsInBackground(spec, many, slow, () => current), null)
    console.log('  \u2713 background variant: same headings; a newer request stops it')
    passed++
  } catch (e) {
    console.log('  \u2717 background variant: same headings; a newer request stops it')
    console.log(`    ${e.message}`)
    failed++
  }
  fs.rmSync(root, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
