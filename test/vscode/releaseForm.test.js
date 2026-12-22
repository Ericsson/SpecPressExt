// Tests for src/vscode/gitBranches.js and src/vscode/releaseForm.js on temporary git
// repositories (a bare "origin" and two clones), with a mocked vscode module.
const { test } = require('node:test')
const { installVscodeMock } = require('./support/vscode')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const dialogs = []          // [message, options, buttons]
let answers = []            // queued answers of showWarningMessage
let infoAnswers = []        // queued answers of showInformationMessage
let inputs = []             // queued answers of showInputBox (else its value)
const opened = []           // documents shown in the editor
const vscodeMock = {
  ProgressLocation: { Notification: 15 },
  Uri: { file: (p) => ({ fsPath: p }) },
  window: {
    showWarningMessage: async (m, o, ...b) => { dialogs.push([m, o, b]); return answers.shift() },
    showInformationMessage: async (m, o, ...b) => { dialogs.push(['INFO ' + m, o, b]); return infoAnswers.shift() },
    showErrorMessage: async (m) => { dialogs.push(['ERROR ' + m]) },
    showInputBox: async (o) => {
      if (!inputs.length) return o.value
      const v = inputs.shift()
      if (v !== undefined && o.validateInput && o.validateInput(v)) throw new Error(`input "${v}" rejected: ${o.validateInput(v)}`)
      return v
    },
    showTextDocument: async (uri) => { opened.push(uri.fsPath) },
    withProgress: async (o, fn) => fn({ report() {} }),
  },
}
installVscodeMock(vscodeMock)
const { listBranches, targetOf, workingCopyChanges } = require('../../src/vscode/gitBranches')
const { ReleaseForm, crBranchName, newCRData, missingCRFields } = require('../../src/vscode/releaseForm')

// ── Repositories ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-release-'))
const origin = path.join(tmp, 'origin.git')
const a = path.join(tmp, 'a')
const b = path.join(tmp, 'b')
const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const cfg = (cwd) => { g(cwd, 'config', 'user.email', 't@t'); g(cwd, 'config', 'user.name', 't'); g(cwd, 'config', 'commit.gpgsign', 'false') }
const write = (repo, rel, text) => { const p = path.join(repo, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
let clock = 1700000000
const commit = (repo, msg) => { clock += 100; execFileSync('git', ['commit', '-q', '-m', msg], { cwd: repo, env: Object.assign({}, process.env, { GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` }), stdio: 'ignore' }) }

g(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
g(tmp, 'clone', '-q', origin, a)
cfg(a)
g(a, 'checkout', '-q', '-b', 'main')
write(a, 'spec/01 Intro.md', '# x Intro\n')
g(a, 'add', '-A'); commit(a, 'start')
g(a, 'branch', 'Rel-20'); g(a, 'branch', 'Rel-21')
g(a, 'checkout', '-q', 'Rel-21'); write(a, 'spec/01 Intro.md', '# x Intro 21\n'); g(a, 'add', '-A'); commit(a, 'rel 21')
// CR with CR meta data (Release 20), branched from main
g(a, 'checkout', '-q', '-b', 'CR0001-fix', 'main')
write(a, 'spec/history/CRxxxx.json', JSON.stringify({ Release: '20' })); g(a, 'add', '-A'); commit(a, 'CR 1')
// CR without CR meta data, branched from Rel-21
g(a, 'checkout', '-q', '-b', 'CR0002-new', 'Rel-21')
write(a, 'spec/02 New.md', '# x New\n'); g(a, 'add', '-A'); commit(a, 'CR 2')
g(a, 'push', '-q', 'origin', 'main', 'Rel-20', 'Rel-21', 'CR0001-fix', 'CR0002-new')
// A CR branch that exists only on the remote
g(a, 'checkout', '-q', '-b', 'CR0003-remote', 'main'); write(a, 'spec/03 R.md', '# x R\n'); g(a, 'add', '-A'); commit(a, 'CR 3')
g(a, 'push', '-q', 'origin', 'CR0003-remote'); g(a, 'checkout', '-q', 'main'); g(a, 'branch', '-q', '-D', 'CR0003-remote')

const store = new Map()
const context = { workspaceState: { get: (k, d) => store.has(k) ? store.get(k) : d, update: (k, v) => { store.set(k, v); return Promise.resolve() } } }
function makeForm(repo) {
  const posted = []
  const form = new ReleaseForm({ context, repoRoot: () => repo, specRoot: () => path.join(repo, 'spec'), post: (m) => posted.push(m) })
  return { form, posted }
}

;(async () => {

  await test('protected branches main, Rel-20, Rel-21; CR branches (local and remote-only) newest first', async () => {
    const br = await listBranches(a)
    assert.strictEqual(br.current, 'main')
    assert.deepStrictEqual(br.protected.map(p => p.name), ['main', 'Rel-20', 'Rel-21'])
    assert.deepStrictEqual(br.crs.map(c => c.name), ['CR0003-remote', 'CR0002-new', 'CR0001-fix'])
    assert.deepStrictEqual(br.crs.map(c => [c.local, c.remote]), [[false, true], [true, true], [true, true]])
  })

  await test('target release: Release field of the CR meta data, else the branch point', async () => {
    const br = await listBranches(a)
    const t = async (n) => targetOf(a, 'spec', br.crs.find(c => c.name === n), br.protected, new Map())
    assert.strictEqual(await t('CR0001-fix'), 'Rel-20', 'Release: "20" in history/CRxxxx.json')
    assert.strictEqual(await t('CR0002-new'), 'Rel-21', 'created from Rel-21')
  })

  await test('only the draft CRxxxx.json counts; CR####.json of merged CRs are ignored', async () => {
    // A release branch with the meta data of an earlier, merged CR (Release 20) and a CR
    // branch created from Rel-21 that inherited it: the target is Rel-21 (branch point)
    g(a, 'checkout', '-q', '-b', 'CR0004-inherit', 'Rel-21')
    write(a, 'spec/history/CR0001.json', JSON.stringify({ Release: 20, 'Current version': '20.0.0' }))
    g(a, 'add', '-A'); commit(a, 'old merged CR')
    const br = await listBranches(a)
    assert.strictEqual(await targetOf(a, 'spec', br.crs.find(c => c.name === 'CR0004-inherit'), br.protected, new Map()), 'Rel-21')
    const { checkCRVersion } = require('../../src/vscode/gitBranches')
    assert.strictEqual(await checkCRVersion(a, path.join(a, 'spec')), null, 'no draft CR meta data: no version check')
    g(a, 'checkout', '-q', 'main')
  })

  await test('section data: working copy, releases, CRs; targets follow asynchronously', async () => {
    const { form, posted } = makeForm(a)
    await form.sendData()
    const data = posted.find(m => m.type === 'spRelData').data
    assert.strictEqual(data.current, 'main')
    assert.strictEqual(data.changes, 0)
    assert.deepStrictEqual(data.protected.map(p => p.name), ['main', 'Rel-20', 'Rel-21'])
    await form.targetsDone
    const targets = Object.assign({}, data.targets, ...posted.filter(m => m.type === 'spRelTargets').map(m => m.targets))
    assert.strictEqual(targets['CR0001-fix'], 'Rel-20')
    assert.strictEqual(targets['CR0002-new'], 'Rel-21')
  })

  await test('switch to a release: fetch, switch and update to the latest published version', async () => {
    // Somebody else publishes a new version of Rel-20
    g(tmp, 'clone', '-q', origin, b); cfg(b)
    g(b, 'checkout', '-q', 'Rel-20'); write(b, 'spec/01 Intro.md', '# x Intro 20.1\n'); g(b, 'add', '-A'); commit(b, 'Rel-20 v2'); g(b, 'push', '-q', 'origin', 'Rel-20')
    const { form } = makeForm(a)
    await form.switchTo('Rel-20')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'Rel-20')
    assert.strictEqual(g(a, 'log', '-1', '--format=%s'), 'Rel-20 v2')
  })

  await test('switch to a CR branch that exists only on the remote creates the local branch', async () => {
    const { form } = makeForm(a)
    await form.switchTo('CR0003-remote')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'CR0003-remote')
    assert.strictEqual(g(a, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/CR0003-remote')
  })

  await test('uncommitted changes: explained (commit, stash, discard); "Stash" puts them aside and switches', async () => {
    write(a, 'spec/03 R.md', '# x R changed\n')
    dialogs.length = 0
    answers = ['Stash']
    const { form } = makeForm(a)
    await form.switchTo('main')
    const [msg, opts, buttons] = dialogs[0]
    assert.ok(/1 changed file\(s\) that are not committed/.test(msg), msg)
    assert.deepStrictEqual(buttons, ['Commit', 'Stash', 'Discard'])
    assert.ok(/Commit: save the changes as a new version of the branch "CR0003-remote"/.test(opts.detail))
    assert.ok(/Stash: put the changes aside without publishing/.test(opts.detail))
    assert.ok(/Discard: throw the changes away/.test(opts.detail))
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'main')
    assert.ok(g(a, 'stash', 'list').includes('before switching to main'))
    assert.deepStrictEqual(await workingCopyChanges(a), [])
  })

  await test('uncommitted changes: "Commit" commits them on the current branch; cancel does not switch', async () => {
    write(a, 'spec/01 Intro.md', '# x Intro edited\n')
    answers = [undefined]
    const { form } = makeForm(a)
    await form.switchTo('Rel-21')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'main', 'cancelled: no switch')
    answers = ['Commit']
    await form.switchTo('Rel-21')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'Rel-21')
    assert.strictEqual(g(a, 'log', '-1', '--format=%s', 'main'), 'Work in progress on main')
  })

  await test('unknown branch names are rejected', async () => {
    dialogs.length = 0
    const { form } = makeForm(a)
    await form.switchTo('--orphan=x')
    assert.ok(dialogs.some(d => /Unknown branch/.test(d[0])))
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'Rel-21')
  })

  await test('CR "Current version": derived from "Release" (latest version tag, fallback to earlier releases and main); warned if not merged', async () => {
    const { checkCRVersion, versionOfTag } = require('../../src/vscode/gitBranches')
    assert.deepStrictEqual(versionOfTag('20.2.0'), [20, 2, 0])
    assert.deepStrictEqual(versionOfTag('TS38.413-v18.5.0'), [18, 5, 0])
    assert.strictEqual(versionOfTag('R2-2501234'), null)

    const c = path.join(tmp, 'c')
    fs.mkdirSync(c)
    g(c, 'init', '-q', '-b', 'main'); cfg(c); g(c, 'config', 'tag.gpgSign', 'false')
    write(c, 'spec/01 Intro.md', '# x Intro\n'); g(c, 'add', '-A'); commit(c, 'start')
    g(c, 'tag', '-a', '19.0.0', '-m', 'v')
    g(c, 'branch', 'Rel-20')
    g(c, 'checkout', '-q', 'Rel-20'); write(c, 'spec/01 Intro.md', '# x Intro 20\n'); g(c, 'add', '-A'); commit(c, 'v 20.1.0')
    g(c, 'tag', '-a', '20.1.0', '-m', 'v'); g(c, 'tag', '-a', 'R2-2500001', '-m', 'TDoc')
    g(c, 'checkout', '-q', '-b', 'CR0007-x')
    const crJson = (o) => { write(c, 'spec/history/CRxxxx.json', JSON.stringify(o)); g(c, 'add', '-A'); commit(c, 'CR data') }
    const spec = path.join(c, 'spec')

    crJson({ 'Current version': '1.0.0' })
    let r = await checkCRVersion(c, spec)
    assert.strictEqual(r.current, null)
    assert.ok(/has no "Release"/.test(r.problems[0]), r.problems.join(' | '))

    crJson({ Release: 20, 'Current version': '1.0.0' })
    r = await checkCRVersion(c, spec)
    assert.strictEqual(r.target, 'Rel-20')
    assert.strictEqual(r.current, '20.1.0', 'derived, the file value is ignored; TDoc tags are ignored')
    assert.deepStrictEqual(r.problems, [])

    // A new specification version is published on Rel-20
    g(c, 'checkout', '-q', 'Rel-20'); write(c, 'spec/01 Intro.md', '# x Intro v2\n'); g(c, 'add', '-A'); commit(c, 'v 20.2.0'); g(c, 'tag', '-a', '20.2.0', '-m', 'v')
    g(c, 'checkout', '-q', 'CR0007-x')
    r = await checkCRVersion(c, spec)
    assert.strictEqual(r.current, '20.2.0')
    assert.strictEqual(r.problems.length, 1, r.problems.join(' | '))
    assert.ok(/not merged into this branch yet\. Merge Rel-20 into it/.test(r.problems[0]))
    g(c, 'merge', '-q', '--no-edit', 'Rel-20')
    r = await checkCRVersion(c, spec)
    assert.deepStrictEqual(r.problems, [])

    // Rel-22 and Rel-21 do not exist yet: fall back to Rel-20
    crJson({ Release: 22 })
    r = await checkCRVersion(c, spec)
    assert.strictEqual(r.target, 'Rel-20')
    assert.strictEqual(r.current, '20.2.0')

    // No release branch at or below Rel-18: fall back to main
    crJson({ Release: 18 })
    r = await checkCRVersion(c, spec)
    assert.strictEqual(r.target, 'main')
    assert.strictEqual(r.current, '19.0.0')

    // The CR branch was merged into main: only that is reported (do not continue on it)
    crJson({ Release: 18, CR: 7 })
    g(c, 'checkout', '-q', 'main'); g(c, 'merge', '-q', '--no-ff', '--no-edit', 'CR0007-x'); g(c, 'checkout', '-q', 'CR0007-x')
    r = await checkCRVersion(c, spec)
    assert.deepStrictEqual(r.merged, { into: 'main', how: 'merge', cr: 'CR0007' })
    assert.strictEqual(r.problems.length, 1, r.problems.join(' | '))
    assert.ok(/already been merged into main \(CR0007\)\. Do not continue on it/.test(r.problems[0]), r.problems[0])

    // Squash merge: main has the finalized history/CR0008.json, the branch is no ancestor
    g(c, 'checkout', '-q', '-b', 'CR0008-y', 'Rel-20')
    crJson({ Release: 20, CR: 8 })
    g(c, 'checkout', '-q', 'main'); write(c, 'spec/history/CR0008.json', JSON.stringify({ CR: 8 })); g(c, 'add', '-A'); commit(c, 'finalize CR0008')
    g(c, 'checkout', '-q', 'CR0008-y')
    r = await checkCRVersion(c, spec)
    assert.deepStrictEqual(r.merged, { into: 'main', how: 'number', cr: 'CR0008' })
    assert.ok(/main already has history\/CR0008\.json/.test(r.problems[0]), r.problems[0])

    // Not merged: no such notice
    crJson({ Release: 20, CR: 9 })
    r = await checkCRVersion(c, spec)
    assert.strictEqual(r.merged, null)

    // "Release" against the branch the CR branch was created from
    g(c, 'checkout', '-q', '-b', 'Rel-21', 'Rel-20'); write(c, 'spec/01 Intro.md', '# x Intro 21\n'); g(c, 'add', '-A'); commit(c, 'v 21.0.0'); g(c, 'tag', '-a', '21.0.0', '-m', 'v')
    g(c, 'checkout', '-q', '-b', 'CR0011-from21', 'Rel-21')
    crJson({ Release: 20, CR: 11 })
    r = await checkCRVersion(c, spec)
    assert.ok(r.problems.some(p => /created from Rel-21, but spec\/history\/CRxxxx\.json says "Release": 20\. Correct "Release", or create the CR branch from Rel-20/.test(p)), r.problems.join(' | '))
    crJson({ Release: 21, CR: 11 })
    r = await checkCRVersion(c, spec)
    assert.deepStrictEqual(r.problems, [], 'matches')
    crJson({ Release: 22, CR: 11 })
    r = await checkCRVersion(c, spec)
    assert.ok(!r.problems.some(p => /created from/.test(p)), 'no branch Rel-22 yet: a CR for Rel-22 starts from Rel-21')
  })

  await test('CR branch name CR####_COMPANY_TITLE; CR meta data of a new CR', () => {
    assert.strictEqual(crBranchName(42, ' Some  Company Inc. ', 'Correction of the handover (HO) procedure!'),
      'CR0042_Some-Company-Inc_Correction_of_the_handover_HO_procedure')
    assert.strictEqual(crBranchName('7', 'Ericsson', 'A'.repeat(80)), 'CR0007_Ericsson_' + 'A'.repeat(60))
    assert.deepStrictEqual(newCRData({ number: 42, company: 'Ericsson', title: 'Fix', release: 'Rel-20' }),
      { CR: 42, Title: 'Fix', 'Source to WG': ['Ericsson'], Release: 20 }, 'no "Specification": taken from the front page data')
    assert.deepStrictEqual(missingCRFields(newCRData({ number: 1, company: 'X', title: 'Y', release: 'Rel-20' })),
      ['Source to TSG', 'Work item code', 'Category', 'Reason for change', 'Summary of change', 'Consequences if not approved', 'TDoc Number'])
  })

  await test('create a new CR branch: confirm, clean working copy, number/company/title, branch from the latest release, CRxxxx.json', async () => {
    // Somebody publishes a newer version of Rel-20 that the local Rel-20 does not have yet
    g(b, 'checkout', '-q', 'Rel-20'); write(b, 'spec/01 Intro.md', '# x Intro 20.2\n'); g(b, 'add', '-A'); commit(b, 'Rel-20 v3'); g(b, 'push', '-q', 'origin', 'Rel-20')
    write(a, 'spec/01 Intro.md', '# x Intro uncommitted\n')
    dialogs.length = 0; opened.length = 0
    // Answers: start, the notice that the changes are stashed, the final confirmation
    infoAnswers = ['Create CR', undefined, 'Create branch']
    answers = ['Stash']
    inputs = ['42', 'Ericsson', 'Fix of the handover']
    const posted = []
    const form = new ReleaseForm({ context, repoRoot: () => a, specRoot: () => path.join(a, 'spec'), post: (m) => posted.push(m) })
    await form.createCR('Rel-20')
    const name = 'CR0042_Ericsson_Fix_of_the_handover'
    assert.ok(/INFO Create a new CR for "Rel-20"\?/.test(dialogs[0][0]), dialogs[0][0])
    assert.ok(/switch to a new CR branch of Rel-20 after these changes/.test(dialogs[1][1].detail), 'the dialog of the branch switch')
    assert.ok(dialogs.some(d => d[0] === `INFO Create the CR branch "${name}"?`), dialogs.map(d => d[0]).join(' | '))
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), name)
    assert.strictEqual(g(a, 'log', '-1', '--format=%s'), 'Rel-20 v3', 'starts from the latest published version of Rel-20')
    assert.throws(() => g(a, 'rev-parse', '--abbrev-ref', '@{u}'), 'no upstream: a push does not go to Rel-20')
    const file = path.join(a, 'spec', 'history', 'CRxxxx.json')
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')),
      { CR: 42, Title: 'Fix of the handover', 'Source to WG': ['Ericsson'], Release: 20 })
    assert.deepStrictEqual(opened, [file])
    const last = dialogs[dialogs.length - 1]
    assert.ok(/created\. Please complete the CR cover page before writing the actual CR/.test(last[0]), last[0])
    assert.ok(/Still to be filled in: Source to TSG, Work item code, Category/.test(last[1].detail), last[1].detail)
  })

  await test('create a new CR branch: an existing name is reported (offer to switch); cancel creates nothing', async () => {
    fs.rmSync(path.join(a, 'spec', 'history', 'CRxxxx.json'))
    g(a, 'checkout', '-q', 'main')
    dialogs.length = 0
    infoAnswers = ['Create CR']
    inputs = ['42', 'Ericsson', 'Fix of the handover']
    const { form } = makeForm(a)
    await form.createCR('Rel-20')
    assert.ok(dialogs.some(d => /ERROR SpecPress: The branch "CR0042_Ericsson_Fix_of_the_handover" already exists in your local repository/.test(d[0])))
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'main')
    infoAnswers = [undefined]
    inputs = []
    await form.createCR('Rel-21')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'main')
    assert.ok(!fs.existsSync(path.join(a, 'spec', 'history', 'CRxxxx.json')))
  })

  await test('create a new CR branch: only from a release branch, not from main', async () => {
    dialogs.length = 0
    infoAnswers = []
    inputs = []
    const { form } = makeForm(a)
    await form.createCR('main')
    assert.ok(dialogs.some(d => /ERROR SpecPress: "main" is not a release branch/.test(d[0])), dialogs.map(d => d[0]).join(' | '))
    assert.ok(!dialogs.some(d => /^INFO Create a new CR/.test(d[0])), 'no confirmation asked')
    assert.strictEqual(g(a, 'symbolic-ref', '--short', 'HEAD'), 'main')
  })

  fs.rmSync(tmp, { recursive: true, force: true })
})()
