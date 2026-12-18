// Tests for src/vscode/exportForm.js (export form in the preview side bar) with a mocked vscode module.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const Module = require('module')

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    console.log(`  \u2713 ${name}`)
    passed++
  } catch (e) {
    console.log(`  \u2717 ${name}`)
    console.log(`    ${e.message}`)
    failed++
  }
}

const uri = (p) => ({ fsPath: p, scheme: 'file', toString: () => 'file://' + p })
const vscodeMock = {
  Uri: { file: uri },
  window: { activeTextEditor: null, showErrorMessage: async () => {}, showWarningMessage: async () => {} },
  QuickPickItemKind: { Separator: -1 },
}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}
const { ExportForm, authorSuggestion } = require('../../src/vscode/exportForm')

// Small git repository with a tag
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-exportform-'))
const spec = path.join(root, 'spec')
const file = path.join(spec, '05 Arch', '01 Overview.md')
fs.mkdirSync(path.dirname(file), { recursive: true })
fs.writeFileSync(file, '## x.x Overview\n')
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
git('init'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
git('config', 'commit.gpgsign', 'false'); git('config', 'tag.gpgSign', 'false')
git('add', '-A'); git('commit', '-m', 'Add the overview: first draft')
git('tag', '-a', 'v1', '-m', 'v1')
const short = git('rev-parse', '--short', 'HEAD')

const config = {
  resolveSpecRoots: () => [spec],
  findSpecRootFor: () => spec,
  isInsideSpecRoot: (p) => p.startsWith(spec),
  loadFrontPageData: () => ({ title: 'x' }),
  getExportFolder: (last) => last || path.join(root, 'out'),
  wsRoot: root,
}
function makeForm() {
  const store = new Map()
  const posted = []
  const context = { workspaceState: { get: (k, d) => store.has(k) ? store.get(k) : d, update: (k, v) => { store.set(k, v); return Promise.resolve() } } }
  const state = { currentEditor: { document: { uri: uri(file) } }, lastExportFolder: null }
  const form = new ExportForm({ state, config, context, extensionDir: root, post: (m) => posted.push(m) })
  return { form, posted, store }
}

;(async () => {
  console.log('exportForm')

  await test('defaults: DOCX of the entire specification, local files, no cover page', () => {
    const { form } = makeForm()
    const s = form.settings
    assert.strictEqual(s.format, 'docx')
    assert.strictEqual(s.scope, 'spec')
    assert.deepStrictEqual(s.versions.map(v => v.ref), [''])
    assert.deepStrictEqual(form.targetUris('spec').map(u => u.fsPath), [spec])
    assert.deepStrictEqual(form.targetUris('selection').map(u => u.fsPath), [file], 'without Explorer selection: the file in the editor')
  })

  await test('settings are kept per workspace (cleaned); an empty version list falls back to local files', () => {
    const { form } = makeForm()
    form.saveSettings({ format: 'html', coverPage: 'standard', versions: [{ ref: 'v1', label: 'v1' }, { ref: '', author: 'Rev1' }] })
    const s = form.settings
    assert.strictEqual(s.format, 'html')
    assert.strictEqual(s.coverPage, 'standard')
    assert.deepStrictEqual(s.versions, [{ ref: 'v1', label: 'v1', author: '', branch: '' }, { ref: '', label: 'Local files', author: 'Rev1', branch: '' }])
    form.saveSettings({ versions: [] })
    assert.deepStrictEqual(form.settings.versions.map(v => v.ref), [''])
  })

  await test('"SpecPress: Export" from the Explorer preselects "Selected files" and shows the form', () => {
    const { form, posted } = makeForm()
    form.showForSelection([uri(path.join(spec, '05 Arch'))], 'html')
    const show = posted.find(m => m.type === 'spExportShow')
    assert.ok(show, 'form shown')
    assert.strictEqual(show.data.settings.scope, 'selection')
    assert.strictEqual(show.data.settings.format, 'html')
    assert.deepStrictEqual(show.data.selection, { text: path.join('spec', '05 Arch'), fromExplorer: true })
    assert.deepStrictEqual(form.targetUris('selection').map(u => u.fsPath), [path.join(spec, '05 Arch')])
  })

  await test('form data: branches (this branch first), cover page options, folder and proposed file name', () => {
    const { form } = makeForm()
    const d = form.data(true)
    assert.strictEqual(d.hasGit, true)
    assert.strictEqual(d.branches[0].kind, 'current')
    assert.ok(/^This branch \(.+\)$/.test(d.branches[0].label), d.branches[0].label)
    assert.deepStrictEqual(d.coverOptions.map(o => o.value), ['none', 'standard'])
    assert.strictEqual(d.folder, path.join(root, 'out'))
    assert.ok(/^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d Export\.docx$/.test(d.suggestedName), d.suggestedName)
  })

  await test('step 2: the versions of a branch with their tags; unknown branch names are not passed to git', async () => {
    const { form, posted } = makeForm()
    const branch = form.data(true).branches[0].name
    await form.handle({ type: 'spExportBranch', branch })
    const m = posted.pop()
    assert.strictEqual(m.type, 'spExportVersions')
    assert.deepStrictEqual(m.versions.map(v => [v.shortHash, v.tags, v.latest]), [[short, ['v1'], true]])
    await form.handle({ type: 'spExportBranch', branch: '--all' })
    assert.deepStrictEqual(posted.pop().versions, [])
  })

  await test('branch order: this branch, main branch, release branches by number, then the others', () => {
    git('branch', 'main'); git('branch', 'Rel-21'); git('branch', 'Rel-20'); git('branch', 'feature-x')
    const { listBranchChoices } = require('../../src/vscode/helpers')
    const names = listBranchChoices(root).map(b => [b.kind, b.label])
    const current = git('rev-parse', '--abbrev-ref', 'HEAD')
    assert.deepStrictEqual(names.slice(0, 1), [['current', `This branch (${current})`]])
    const rest = names.slice(1).map(n => n[1])
    assert.deepStrictEqual(rest.slice(0, 3), current === 'main' ? ['Rel-20', 'Rel-21', 'feature-x'] : ['Main branch (main)', 'Rel-20', 'Rel-21'])
  })

  await test('proposed file names as before: single version with hash, DIFF with both versions', () => {
    const { form } = makeForm()
    form.data(true)
    assert.ok(form.suggestName({ format: 'docx', versions: [{ ref: 'v1' }], coverPage: 'none' }).endsWith(` Export_${short}.docx`))
    assert.ok(form.suggestName({ format: 'html', versions: [{ ref: 'v1' }, { ref: '' }], coverPage: 'none' }).endsWith(` DIFF_${short}_vs_local.html`))
    assert.ok(form.suggestName({ format: 'docx', versions: [{ ref: 'v1' }, { ref: '' }], coverPage: 'none' }).endsWith(` DIFF_${short}_local.docx`))
  })

  await test('"A" (auto prefill) proposes hash and commit message as author', async () => {
    assert.strictEqual(authorSuggestion(root, 'v1', 1), `${short}_Add_the_overview_first_draft`)
    assert.strictEqual(authorSuggestion(root, '', 2), 'Author2')
    const { form, posted } = makeForm()
    await form.handle({ type: 'spExportAuthor', index: 1, revision: 1, ref: 'v1' })
    assert.deepStrictEqual(posted.pop(), { type: 'spExportAuthor', index: 1, author: `${short}_Add_the_overview_first_draft` })
  })

  await test('a change of the form saves the settings and answers with a new file name proposal', async () => {
    const { form, posted } = makeForm()
    await form.handle({ type: 'spExportChange', settings: Object.assign(form.settings, { format: 'html' }) })
    assert.strictEqual(form.settings.format, 'html')
    assert.ok(posted.pop().name.endsWith('Export.html'))
  })

  await test('"Choose ..." opens the folder dialog in the entered folder, or its nearest existing parent', async () => {
    const { form } = makeForm()
    const starts = []
    vscodeMock.window.showOpenDialog = async (o) => { starts.push(o.defaultUri.fsPath); return [uri(path.join(root, 'picked'))] }
    await form.handle({ type: 'spExportPickFolder', folder: spec })
    await form.handle({ type: 'spExportPickFolder', folder: path.join(spec, 'not', 'there') })
    assert.deepStrictEqual(starts, [spec, spec])
    assert.strictEqual(form.settings.folder, path.join(root, 'picked'), 'the chosen folder is kept')
  })

  fs.rmSync(root, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
