/**
 * Test runner for the extension and the bundled SpecPress library.
 *
 *   1. Library unit tests (test/lib, incl. RAN4 TypeScript) and release-script
 *      tests (test/scripts) in one `node --import tsx --test` batch.
 *   2. Extension tests (test/vscode) in one `node --test` batch; they mock the vscode
 *      module (test/vscode/support/vscode.js), each file in its own process.
 *   3. Library e2e tests, run individually (skipped with --quick).
 *
 * Usage: node scripts/run-tests.js [--quick]
 *
 * Local runs yield to other work: the runner lowers its process priority ("below normal"
 * on Windows, nice 10 elsewhere; all test processes, browsers and Word/LibreOffice started
 * by tests inherit it) and runs half of the CPU cores' worth of test files in parallel.
 * In CI (CI environment variable set) both stay at their defaults. Overrides:
 *   SPECPRESS_TEST_PRIORITY=normal|low      process priority
 *   SPECPRESS_TEST_CONCURRENCY=<n>          test files in parallel (library batch)
 */
const { execSync, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const inCI = !!process.env.CI
const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length

// Lower priority for local runs; child processes inherit it
const priority = process.env.SPECPRESS_TEST_PRIORITY || (inCI ? 'normal' : 'low')
if (priority === 'low') {
  try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch (e) { /* not permitted: keep the priority */ }
}
// Test files in parallel: node's default (cores - 1) in CI, half the cores locally
const concurrency = parseInt(process.env.SPECPRESS_TEST_CONCURRENCY, 10) || (inCI ? 0 : Math.max(1, Math.floor(cores / 2)))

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
console.log(`Running ${libUnitTests.length} library/script test file(s)...`)
console.log(`(priority: ${priority === 'low' ? 'below normal' : 'normal'}, test files in parallel: ${concurrency || `default (${Math.max(1, cores - 1)})`})\n`)
const libResult = spawnSync(
  `"${process.execPath}" --import tsx --test --test-reporter=spec${concurrency ? ` --test-concurrency=${concurrency}` : ''} ${libUnitTests.map(f => `"${f}"`).join(' ')}`,
  { cwd: repoRoot, stdio: 'inherit', shell: true }
)
if (libResult.status !== 0) failures.push('library unit tests')

// 2. Extension tests (test/vscode, node:test with the mocked vscode module of
//    test/vscode/support/vscode.js): one batch; each file runs in its own process
const extTests = findTests(extTestDir, ['.test.js'])
console.log(`\nRunning ${extTests.length} extension test file(s)...\n`)
const extResult = spawnSync(
  `"${process.execPath}" --test --test-reporter=spec${concurrency ? ` --test-concurrency=${concurrency}` : ''} ${extTests.map(f => `"${f}"`).join(' ')}`,
  { cwd: repoRoot, stdio: 'inherit', shell: true }
)
if (extResult.status !== 0) failures.push('extension tests')

// 3. Library e2e tests, individually
const e2eTests = quick ? [] : LIB_E2E_TESTS.filter(f => fs.existsSync(f))
for (const file of e2eTests) {
  console.log(`\n── ${rel(file)} ──\n`)
  const r = spawnSync(process.execPath, [file], { cwd: path.dirname(file), stdio: 'inherit' })
  if (r.status !== 0) failures.push(rel(file))
}

console.log(`\n${'═'.repeat(50)}`)
console.log(`Library unit tests: ${libResult.status === 0 ? 'passed' : 'FAILED'} (${libUnitTests.length} file(s))`)
console.log(`Extension tests: ${extResult.status === 0 ? 'passed' : 'FAILED'} (${extTests.length} file(s))`)
console.log(quick ? 'Library e2e tests: skipped (--quick)' : `Library e2e tests: ${e2eTests.length} file(s)`)
if (failures.length) {
  console.log(`\nFailed (${failures.length}):`)
  for (const f of failures) console.log(`  - ${f}`)
} else {
  console.log('\nAll tests passed.')
}
process.exit(failures.length ? 1 : 0)
