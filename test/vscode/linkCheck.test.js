const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { execFileSync } = require('child_process')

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

// ── Mock vscode ──
class Range { constructor(sl, sc, el, ec) { this.start = { line: sl, character: sc }; this.end = { line: el, character: ec } } }
class Diagnostic { constructor(range, message, severity) { Object.assign(this, { range, message, severity }) } }
const published = new Map()
const dialogs = []
let nextAnswer = undefined
const commands = []
const vscodeMock = {
  Range, Diagnostic,
  DiagnosticSeverity: { Error: 0 },
  Uri: { file: (p) => ({ fsPath: p }) },
  languages: {
    createDiagnosticCollection: () => ({
      set: (uri, d) => published.set(uri.fsPath, d),
      delete: (uri) => published.delete(uri.fsPath),
    })
  },
  window: {
    showWarningMessage: async (msg, ...rest) => { dialogs.push({ type: 'warning', msg, rest }); return nextAnswer },
    showInformationMessage: async (msg) => { dialogs.push({ type: 'info', msg }) },
    showErrorMessage: async (msg) => { dialogs.push({ type: 'error', msg }) },
  },
  commands: { executeCommand: (c) => commands.push(c) },
}
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock }

const { confirmLinksBeforeExport, checkLinksCommand } = require('../../src/vscode/linkCheck')

// ── Fixture: git repo whose committed version misses an image, fixed locally ──
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-linkcheck-'))
const specRoot = path.join(repoRoot, 'spec')
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(specRoot, rel)), { recursive: true })
  fs.writeFileSync(path.join(specRoot, rel), text)
}
git(repoRoot, ['init', '-q', '-b', 'main'])
git(repoRoot, ['config', 'user.email', 't@t.com'])
git(repoRoot, ['config', 'user.name', 't'])
git(repoRoot, ['config', 'commit.gpgsign', 'false'])
write('01_A.md', '# x A\n\n![fig](assets/fig.png)\n')
git(repoRoot, ['add', '.'])
git(repoRoot, ['commit', '-q', '-m', 'image missing'])
const commit = git(repoRoot, ['rev-parse', 'HEAD'])

const config = {
  findSpecRootFor: () => specRoot,
  wsRoot: repoRoot,
}
const uris = [{ fsPath: specRoot }]
const reset = () => { dialogs.length = 0; commands.length = 0; nextAnswer = undefined }

async function run() {
  console.log('link check')

  await test('local export with a missing image: modal warning, diagnostics, cancel stops the export', async () => {
    reset()
    const ok = await confirmLinksBeforeExport({ config, uris, repoRoot, versions: [{ commit: null, label: 'local' }] })
    assert.strictEqual(ok, false)
    assert.strictEqual(dialogs.length, 1)
    assert.match(dialogs[0].msg, /1 linked file\(s\) are missing or invalid, the export will be incomplete:\n\n01_A\.md, line 3: Image not found: assets\/fig\.png/)
    assert.deepStrictEqual(dialogs[0].rest, [{ modal: true }, 'Export anyway', 'Show problems'])
    const diags = published.get(path.join(specRoot, '01_A.md'))
    assert.strictEqual(diags.length, 1)
    assert.deepStrictEqual([diags[0].range.start.line, diags[0].range.start.character], [2, 7])
  })

  await test('"Export anyway" continues, "Show problems" opens the Problems panel and stops', async () => {
    reset(); nextAnswer = 'Export anyway'
    assert.strictEqual(await confirmLinksBeforeExport({ config, uris, repoRoot, versions: [{ commit: null, label: 'local' }] }), true)
    reset(); nextAnswer = 'Show problems'
    assert.strictEqual(await confirmLinksBeforeExport({ config, uris, repoRoot, versions: [{ commit: null, label: 'local' }] }), false)
    assert.deepStrictEqual(commands, ['workbench.actions.view.problems'])
  })

  // Add the missing image locally (the committed version still lacks it)
  write('assets/fig.png', 'png')

  await test('fixed locally: no dialog for the local version, diagnostics cleared', async () => {
    reset()
    const ok = await confirmLinksBeforeExport({ config, uris, repoRoot, versions: [{ commit: null, label: 'local' }] })
    assert.strictEqual(ok, true)
    assert.strictEqual(dialogs.length, 0)
    assert.ok(!published.has(path.join(specRoot, '01_A.md')))
  })

  await test('DIFF export: the committed version is checked too and named in the message', async () => {
    reset()
    const short = commit.slice(0, 7)
    const ok = await confirmLinksBeforeExport({ config, uris, repoRoot, versions: [{ commit, label: short }, { commit: null, label: 'local' }] })
    assert.strictEqual(ok, false)
    assert.match(dialogs[0].msg, new RegExp(`\\[${short}\\] 01_A\\.md, line 3: Image not found: assets/fig\\.png`))
    assert.ok(!/Problems panel/.test(dialogs[0].msg), 'commit problems are not in the Problems panel')
  })

  await test('context menu command: all found → information message', async () => {
    reset()
    await checkLinksCommand(config, uris[0], uris)
    assert.deepStrictEqual(dialogs.map(d => d.type), ['info'])
    assert.match(dialogs[0].msg, /All 1 linked file\(s\) in 1 markdown file\(s\) found/)
  })

  await test('context menu command: problems → warning and diagnostics', async () => {
    reset()
    fs.rmSync(path.join(specRoot, 'assets/fig.png'))
    await checkLinksCommand(config, uris[0], uris)
    assert.deepStrictEqual(dialogs.map(d => d.type), ['warning'])
    assert.match(dialogs[0].msg, /1 linked file\(s\) are missing or invalid/)
    assert.ok(published.has(path.join(specRoot, '01_A.md')))
  })

  fs.rmSync(repoRoot, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run()
