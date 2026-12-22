// Tests for src/vscode/initWorkspace.js: files of a new specification workspace and the git
// setup with Rel-<release> as the first branch (no "main"), with a mocked vscode module.
const { test } = require('node:test')
const { installVscodeMock, createVscodeMock } = require('./support/vscode')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

installVscodeMock(createVscodeMock())
const { createWorkspace, initGit, contentEntries } = require('../../src/vscode/initWorkspace')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-initws-'))
const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d); return d }

;(async () => {

  await test('front page data: INITIAL_RELEASE; no RELEASE, VERSION, DATE (derived from git)', () => {
    const d = dir('files')
    createWorkspace(d, 21)
    const front = JSON.parse(fs.readFileSync(path.join(d, 'specification', 'assets', 'specFrontPage.json'), 'utf8'))
    assert.strictEqual(front.INITIAL_RELEASE, 21)
    for (const key of ['RELEASE', 'VERSION', 'DATE']) assert.strictEqual(front[key], undefined, key)
    // markdownlint rules and fix-on-save of curly quotes in settings.json; no JavaScript in the repository
    const settings = JSON.parse(fs.readFileSync(path.join(d, '.vscode', 'settings.json'), 'utf8'))
    assert.strictEqual(settings['markdownlint.config'].default, true)
    assert.strictEqual(settings['markdownlint.config'].MD041, false)
    assert.strictEqual(settings['markdownlint.customRules'], undefined, 'deprecated in the markdownlint extension')
    assert.deepStrictEqual(settings['[markdown]']['editor.codeActionsOnSave'], { 'source.fixAll.specpress': 'explicit' })
    assert.ok(!fs.existsSync(path.join(d, '.markdownlint')))
    assert.ok(!fs.existsSync(path.join(d, '.markdownlint-cli2.jsonc')))
    assert.throws(() => createWorkspace(d), /EEXIST/, 'existing files are not overwritten')
  })

  await test('no repository: git init with Rel-<release> as the first branch, no main', async () => {
    const d = dir('fresh')
    const r = await initGit(d, 20)
    assert.strictEqual(r.status, 'created')
    assert.strictEqual(g(d, 'symbolic-ref', '--short', 'HEAD'), 'Rel-20')
    assert.strictEqual(g(d, 'branch', '--list'), '', 'no branch exists before the first commit')
    assert.ok(/no "main" branch/.test(r.message), r.message)
  })

  await test('empty clone (unborn "main"): HEAD is pointed to Rel-<release>; .git does not count as content', async () => {
    const origin = path.join(tmp, 'origin.git')
    g(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
    g(tmp, 'clone', '-q', origin, path.join(tmp, 'clone'))
    const d = path.join(tmp, 'clone')
    assert.deepStrictEqual(contentEntries(d), [])
    const r = await initGit(d, 22)
    assert.strictEqual(r.status, 'switched')
    assert.strictEqual(g(d, 'symbolic-ref', '--short', 'HEAD'), 'Rel-22')
  })

  await test('repository with commits: left as it is', async () => {
    const d = dir('used')
    g(d, 'init', '-q', '-b', 'main')
    g(d, 'config', 'user.email', 't@t'); g(d, 'config', 'user.name', 't'); g(d, 'config', 'commit.gpgsign', 'false')
    fs.writeFileSync(path.join(d, 'a.txt'), 'a')
    g(d, 'add', '-A'); g(d, 'commit', '-q', '-m', 'a')
    const r = await initGit(d, 20)
    assert.strictEqual(r.status, 'kept')
    assert.strictEqual(g(d, 'symbolic-ref', '--short', 'HEAD'), 'main')
  })

  fs.rmSync(tmp, { recursive: true, force: true })
})()
