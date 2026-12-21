// Tests for src/vscode/exportForm.js (export form in the preview side bar) with a mocked vscode module.
const { test } = require('node:test')
const { installVscodeMock } = require('./support/vscode')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const uri = (p) => ({ fsPath: p, scheme: 'file', toString: () => 'file://' + p })
const vscodeMock = {
  Uri: { file: uri },
  window: { activeTextEditor: null, showErrorMessage: async () => {}, showWarningMessage: async () => {} },
  QuickPickItemKind: { Separator: -1 },
}
installVscodeMock(vscodeMock)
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
  getTdocPattern: () => null,
  getExportFolder: (last) => last || path.join(root, 'out'),
  wsRoot: root,
}
/**
 * Export form with a fixed DOCX backend, so that the tests do not depend on the programs of
 * the machine (Word: 5 versions, LibreOffice: 2, none: 1, e.g. on a CI runner).
 */
function makeForm(backends = { word: false, libreoffice: true }) {
  const store = new Map()
  const posted = []
  const context = { workspaceState: { get: (k, d) => store.has(k) ? store.get(k) : d, update: (k, v) => { store.set(k, v); return Promise.resolve() } } }
  const state = { currentEditor: { document: { uri: uri(file) } }, lastExportFolder: null }
  const form = new ExportForm({ state, config, context, extensionDir: root, post: (m) => posted.push(m) })
  form._backends = backends
  return { form, posted, store }
}

;(async () => {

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

  await test('"SpecPress: Export" from the Explorer preselects "Selected files" and shows the form', async () => {
    const { form, posted } = makeForm()
    await form.showForSelection([uri(path.join(spec, '05 Arch'))], 'html')
    const show = posted.find(m => m.type === 'spExportShow')
    assert.ok(show, 'form shown')
    assert.strictEqual(show.data.settings.scope, 'selection')
    assert.strictEqual(show.data.settings.format, 'html')
    assert.deepStrictEqual(show.data.selection, { text: path.join('spec', '05 Arch'), fromExplorer: true })
    assert.deepStrictEqual(form.targetUris('selection').map(u => u.fsPath), [path.join(spec, '05 Arch')])
  })

  await test('form data: branches (this branch first), cover page options, folder and proposed file name', async () => {
    const { form } = makeForm()
    const d = await form.data(true)
    assert.strictEqual(d.hasGit, true)
    assert.strictEqual(d.branches[0].kind, 'current')
    assert.ok(/^This branch \(.+\)$/.test(d.branches[0].label), d.branches[0].label)
    assert.deepStrictEqual(d.coverOptions.map(o => o.value), ['none', 'standard'])
    assert.strictEqual(d.folder, path.join(root, 'out'))
    assert.ok(/^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d Export\.docx$/.test(d.suggestedName), d.suggestedName)
  })

  await test('step 2: the versions of a branch with their tags; unknown branch names are not passed to git', async () => {
    const { form, posted } = makeForm()
    const branch = (await form.data(true)).branches[0].name
    await form.handle({ type: 'spExportBranch', branch })
    const m = posted.pop()
    assert.strictEqual(m.type, 'spExportVersions')
    assert.deepStrictEqual(m.versions.map(v => [v.shortHash, v.tags, v.latest]), [[short, ['v1'], true]])
    await form.handle({ type: 'spExportBranch', branch: '--all' })
    assert.deepStrictEqual(posted.pop().versions, [])
  })

  await test('versions of a branch: only its own commits (first parent), or also those merged in', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-exportform-merge-'))
    const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const commitFile = (name, msg) => { fs.writeFileSync(path.join(repo, name), msg); g('add', '-A'); g('commit', '-q', '-m', msg) }
    try {
      g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
      commitFile('a.md', 'main 1')
      g('switch', '-q', '-c', 'feature')
      commitFile('f.md', 'feature 1')
      g('switch', '-q', 'main')
      commitFile('b.md', 'main 2')
      g('switch', '-q', 'feature')
      g('merge', '-q', '--no-edit', 'main')
      commitFile('g.md', 'feature 2')
      const { listBranchVersions } = require('../../src/vscode/helpers')
      const subjects = async (firstParent) => (await listBranchVersions(repo, 'feature', 200, { firstParent })).map(v => v.subject)
      const own = await subjects(true)
      const all = await subjects(false)
      assert.ok(!own.includes('main 2'), 'commit merged in from main left out: ' + own.join(' | '))
      assert.ok(own.includes('feature 1') && own.includes('feature 2'), own.join(' | '))
      assert.ok(own.some(s => s.startsWith('Merge')), 'the merge commit itself is listed')
      assert.ok(all.includes('main 2'), 'all commits: ' + all.join(' | '))
      // Created from main: the list ends at the branch point ("main 1"), older commits of main are left out
      commitFile('c.md', 'main 0') // (just another file on feature, to have more history)
      const withBase = await listBranchVersions(repo, 'feature', 200, { firstParent: true, baseBranches: ['main'] })
      const last = withBase[withBase.length - 1]
      assert.strictEqual(last.subject, 'main 1')
      assert.strictEqual(last.branchPoint, true)
      assert.ok(!withBase.some(v => v.subject === 'main 2'), withBase.map(v => v.subject).join(' | '))
      assert.strictEqual(withBase.filter(v => v.branchPoint).length, 1)
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })

  await test('branch order: this branch, main branch, release branches by number, then the others', async () => {
    git('branch', 'main'); git('branch', 'Rel-21'); git('branch', 'Rel-20'); git('branch', 'feature-x')
    const { listBranchChoices } = require('../../src/vscode/helpers')
    const names = (await listBranchChoices(root)).map(b => [b.kind, b.label])
    const current = git('rev-parse', '--abbrev-ref', 'HEAD')
    assert.deepStrictEqual(names.slice(0, 1), [['current', `This branch (${current})`]])
    const rest = names.slice(1).map(n => n[1])
    assert.deepStrictEqual(rest.slice(0, 3), current === 'main' ? ['Rel-20', 'Rel-21', 'feature-x'] : ['Main branch (main)', 'Rel-20', 'Rel-21'])
  })

  await test('proposed file names as before: single version with hash, DIFF with both versions', async () => {
    const { form } = makeForm()
    await form.data(true)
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

  await test('CR cover page from the exported version: a CR branch exported from another branch', async () => {
    // A CR branch with CRxxxx.json; the working copy stays on the other branch
    git('switch', '-q', '-c', 'CR0007-x')
    fs.mkdirSync(path.join(spec, 'history'), { recursive: true })
    fs.writeFileSync(path.join(spec, 'history', 'CRxxxx.json'), JSON.stringify({ CR: 7, Title: 'T', Release: 20, Specification: '38.413' }))
    git('add', '-A'); git('commit', '-q', '-m', 'CR data')
    const crCommit = git('rev-parse', 'HEAD')
    git('switch', '-q', '-')
    assert.ok(!fs.existsSync(path.join(spec, 'history', 'CRxxxx.json')))

    const { form, posted } = makeForm()
    let d = await form.data(true)
    assert.deepStrictEqual(d.coverOptions.map(o => o.value), ['none', 'standard'], 'working copy: no CR meta data')
    const s = form.settings
    s.versions = [{ ref: crCommit, label: 'CR' }]
    await form.handle({ type: 'spExportChange', settings: s })
    const cover = posted.filter(m => m.type === 'spExportCover').pop()
    assert.deepStrictEqual(cover.options.map(o => o.value), ['none', 'standard', 'cr'])
    assert.ok(/CR cover page \(CRxxxx\.json of [0-9a-f]{7}\)/.test(cover.options[2].label), cover.options[2].label)
    d = await form.data()
    assert.ok(d.coverOptions.some(o => o.value === 'cr'), 'also in the form data')

    // DIFF from the working copy to the CR branch: the newest version counts
    s.versions = [{ ref: '', label: 'Local files' }, { ref: crCommit, label: 'CR' }]
    s.coverPage = 'cr'
    posted.length = 0
    await form.handle({ type: 'spExportChange', settings: s })
    assert.ok(!posted.some(m => m.type === 'spExportCover'), 'same newest version: options unchanged, not sent again')
    const name = posted.find(m => m.type === 'spExportName').name
    assert.ok(/_R20-38\.413_CR0007_T\.docx$/.test(name), 'file name from the CR meta data of the commit: ' + name)

    // Back to the working copy only
    s.versions = [{ ref: '', label: 'Local files' }]
    await form.handle({ type: 'spExportChange', settings: s })
    assert.deepStrictEqual(posted.filter(m => m.type === 'spExportCover').pop().options.map(o => o.value), ['none', 'standard'])

    // Without Word and LibreOffice a DOCX has one version only (no DIFF): the first one counts;
    // as HTML (two versions) the newest one
    const bare = makeForm({ word: false, libreoffice: false })
    const s2 = bare.form.settings
    s2.versions = [{ ref: '', label: 'Local files' }, { ref: crCommit, label: 'CR' }]
    assert.ok(!(await bare.form.data()).coverOptions.some(o => o.value === 'cr'), 'DOCX without backend: the working copy is exported')
    s2.format = 'html'
    await bare.form.handle({ type: 'spExportChange', settings: s2 })
    assert.deepStrictEqual(bare.posted.filter(m => m.type === 'spExportCover').pop().options.map(o => o.value), ['none', 'standard', 'cr'], 'HTML DIFF: the CR commit')
  })

  await test('"CR DIFF against its target": the latest target as base, the CR branch merged into it as 1st revision', async () => {
    const mainName = git('symbolic-ref', '--short', 'HEAD')
    // The target (Rel-20: "Release" of the CR meta data, branch created by a test above) moves on;
    // the CR branch (CR0007-x, from the test before) is checked out
    git('switch', '-q', 'Rel-20')
    fs.writeFileSync(path.join(spec, '05 Arch', '02 Other.md'), '## x.x Other\n')
    git('add', '-A'); git('commit', '-q', '-m', 'target newer')
    const targetHead = git('rev-parse', 'HEAD')
    git('switch', '-q', 'CR0007-x')
    try {
      const { form, posted } = makeForm()
      assert.deepStrictEqual((await form.data()).crDiff, { branch: 'CR0007-x' }, 'offered on a CR branch')
      await form.handle({ type: 'spExportCrDiff' })
      const s = form.settings
      assert.strictEqual(s.versions.length, 2)
      assert.strictEqual(s.versions[0].ref, targetHead, 'base: HEAD of the target')
      assert.ok(/CR0007-x merged into Rel-20/.test(s.versions[1].label), s.versions[1].label)
      assert.strictEqual(s.versions[1].author, 'CR0007')
      assert.strictEqual(git('cat-file', '-t', s.versions[1].ref), 'commit', 'the virtual merge is a commit')
      assert.ok(posted.some(m => m.type === 'spExportData'), 'the form shows the new versions')
      assert.ok(/as merged into the latest/.test(posted.filter(m => m.type === 'spExportStatus').pop().text))
    } finally {
      git('switch', '-q', mainName)
    }
    const { form } = makeForm()
    assert.strictEqual((await form.data()).crDiff, null, 'not offered on main')
  })

  fs.rmSync(root, { recursive: true, force: true })
})()
