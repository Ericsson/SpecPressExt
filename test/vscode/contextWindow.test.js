// Tests for src/vscode/contextWindow.js (content-sized context window of the live preview).
const assert = require('assert')
const { initialWindow, slideWindow, MIN_SIDE_FILES, MAX_SIDE_FILES, SIDE_BYTES, MAX_WINDOW_BYTES } = require('../../src/vscode/contextWindow')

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

const files = (n) => Array.from({ length: n }, (_, i) => `f${i}`)
const sizes = (fn) => (f) => fn(parseInt(f.slice(1)))

console.log('contextWindow')

test('normal-sized files: the minimum number of neighbours on each side', () => {
  const w = initialWindow(files(50), 20, sizes(() => SIDE_BYTES))
  assert.deepStrictEqual(w, { start: 20 - MIN_SIDE_FILES, end: 20 + MIN_SIDE_FILES })
})

test('short files: more neighbours until enough content, at most MAX_SIDE_FILES', () => {
  const small = initialWindow(files(200), 100, sizes(() => 1000))
  assert.strictEqual(100 - small.start, Math.ceil(SIDE_BYTES / 1000))
  assert.strictEqual(small.end - 100, Math.ceil(SIDE_BYTES / 1000))
  const tiny = initialWindow(files(200), 100, sizes(() => 10))
  assert.strictEqual(100 - tiny.start, MAX_SIDE_FILES)
  assert.strictEqual(tiny.end - 100, MAX_SIDE_FILES)
})

test('the window stops at the start and end of the specification', () => {
  assert.deepStrictEqual(initialWindow(files(5), 1, sizes(() => 10)), { start: 0, end: 4 })
})

test('sliding up adds short files until enough content and keeps the files where the user is', () => {
  const sizeOf = sizes(() => 1000)
  const moved = slideWindow(files(200), 100, 130, 'up', sizeOf)
  assert.strictEqual(100 - moved.start, Math.ceil(SIDE_BYTES / 1000))
  assert.ok(moved.end >= 100 + MIN_SIDE_FILES, 'files below the old top are kept')
  let bytes = 0
  for (let i = moved.start; i <= moved.end; i++) bytes += 1000
  assert.ok(bytes <= MAX_WINDOW_BYTES || moved.end === 100 + MIN_SIDE_FILES, 'far end trimmed to the size limit')
})

test('sliding down mirrors sliding up; null at the end', () => {
  const sizeOf = sizes(() => 1000)
  const moved = slideWindow(files(200), 70, 100, 'down', sizeOf)
  assert.strictEqual(moved.end - 100, Math.ceil(SIDE_BYTES / 1000))
  assert.ok(moved.start <= 100 - MIN_SIDE_FILES)
  assert.strictEqual(slideWindow(files(10), 2, 9, 'down', sizeOf), null)
  assert.strictEqual(slideWindow(files(10), 0, 5, 'up', sizeOf), null)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
