/**
 * Test runner for the extension and the bundled SpecPress library.
 *
 *   1. Library unit tests (test/lib, incl. RAN4 TypeScript) and release-script
 *      tests (test/scripts) in one `node --import tsx --test` batch.
 *   2. Extension tests (test/vscode), each run as its own node process
 *      (they print "N passed, M failed" and exit with their own status).
 *   3. Library e2e tests, run individually (skipped with --quick).
 *
 * Usage: node scripts/run-tests.js [--quick]
 */
const { execSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

// Ensure UTF-8 output on Windows
if (process.platform === 'win32') {
  try { execSync('chcp 65001', { stdio: 'ignore' }) } catch (e) {}
}

const repoRoot = path.join(__dirname, '..')
const testDir = path.join(repoRoot, 'test')
const libTestDir = path.join(testDir, 'lib')
const extTestDir = path.join(testDir, 'vscode')
const quick = process.argv.includes('--quick')

// Library tests excluded from the node --test batch: they manage their own
// skip/exit logic (process.exit). docxExport-e2e also starts MS Word.
const LIB_E2E_TESTS = [
  path.join(libTestDir, 'docx-diff', 'docx-diff-e2e.test.js'),
  path.join(libTestDir, 'docx-diff', 'docx-diff-libre-e2e.test.js'),
  path.join(libTestDir, 'docx-diff', 'docx-diff-diagrams-e2e.test.js'),
  path.join(libTestDir, 'md2docx', 'handlers', 'mermaidBrowserKill.test.js'),
  path.join(libTestDir, 'md2docx', 'docxExport-e2e.test.js'),
]
const LIB_E2E_SET = new Set(LIB_E2E_TESTS)

/** Recursively lists files below `dir` ending with one of `exts`, sorted. */
function findTests(dir, exts) {
  if (!fs.existsSync(dir)) return []
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...findTests(full, exts))
    else if (exts.some(ext => entry.name.endsWith(ext))) files.push(full)
  }
  return files.sort()
}

const rel = f => path.relative(testDir, f).replace(/\\/g, '/')
const failures = []

// 1. Library unit tests (JS + RAN4 TypeScript) and the release-script tests in a single node --test run
const libUnitTests = [
  ...findTests(libTestDir, ['.test.js', '.test.ts']).filter(f => !LIB_E2E_SET.has(f)),
  ...findTests(path.join(testDir, 'scripts'), ['.test.js']),
]
console.log(`Running ${libUnitTests.length} library/script test file(s)...\n`)
const libResult = spawnSync(
  `"${process.execPath}" --import tsx --test --test-reporter=spec ${libUnitTests.map(f => `"${f}"`).join(' ')}`,
  { cwd: repoRoot, stdio: 'inherit', shell: true }
)
if (libResult.status !== 0) failures.push('library unit tests')

// 2. Extension tests, one process each
const extTests = findTests(extTestDir, ['.test.js'])
for (const file of extTests) {
  console.log(`\n── ${rel(file)} ──`)
  const r = spawnSync(process.execPath, [file], { cwd: repoRoot, stdio: 'inherit' })
  if (r.status !== 0) failures.push(rel(file))
}

// 3. Library e2e tests, individually
const e2eTests = quick ? [] : LIB_E2E_TESTS.filter(f => fs.existsSync(f))
for (const file of e2eTests) {
  console.log(`\n── ${rel(file)} ──\n`)
  const r = spawnSync(process.execPath, [file], { cwd: path.dirname(file), stdio: 'inherit' })
  if (r.status !== 0) failures.push(rel(file))
}

console.log(`\n${'═'.repeat(50)}`)
console.log(`Library unit tests: ${libResult.status === 0 ? 'passed' : 'FAILED'} (${libUnitTests.length} file(s))`)
console.log(`Extension tests: ${extTests.length} file(s)`)
console.log(quick ? 'Library e2e tests: skipped (--quick)' : `Library e2e tests: ${e2eTests.length} file(s)`)
if (failures.length) {
  console.log(`\nFailed (${failures.length}):`)
  for (const f of failures) console.log(`  - ${f}`)
} else {
  console.log('\nAll tests passed.')
}
process.exit(failures.length ? 1 : 0)
