// DIFF versions of a CR: virtual merge into the latest target, conflicts, merged CRs (lib/common/crDiffVersions.js)
const { test, describe, beforeEach, afterEach } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { crDiffVersions, crTargetBranch } = require('../../../lib/common/crDiffVersions')

describe('crTargetBranch', () => {
  const refs = ['refs/heads/main', 'refs/heads/Rel-20', 'refs/remotes/origin/Rel-20', 'refs/remotes/origin/Rel-21', 'refs/remotes/origin/HEAD'].join('\n')
  test('Rel-<Release> (remote-tracking preferred), else main', () => {
    assert.deepStrictEqual(crTargetBranch(refs, 20), { name: 'Rel-20', ref: 'origin/Rel-20' })
    assert.deepStrictEqual(crTargetBranch(refs, 21), { name: 'Rel-21', ref: 'origin/Rel-21' })
    assert.deepStrictEqual(crTargetBranch(refs, 22), { name: 'main', ref: 'main' }, 'no recursive fallback: main')
    assert.deepStrictEqual(crTargetBranch(refs, undefined), { name: 'main', ref: 'main' })
  })
})

describe('crDiffVersions', () => {
  let repo
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const write = (rel, text) => { const p = path.join(repo, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
  const commit = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD') }
  const show = (rev, file) => g('show', `${rev}:${file}`)

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'specpress-crdiff-'))
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
    write('spec/a.md', '# x A\n\nText A.\n')
    write('spec/b.md', '# x B\n\nText B.\n')
    commit('base')
    g('branch', 'Rel-20')
    g('switch', '-q', '-c', 'CR0007', 'Rel-20')
    write('spec/a.md', '# x A\n\nText A changed by the CR.\n')
    commit('CR change')
  })
  afterEach(() => { fs.rmSync(repo, { recursive: true, force: true }) })

  test('target moved on: DIFF of the CR merged into the latest target (virtual merge, on no branch)', async () => {
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nText B newer on Rel-20.\n'); const rel = commit('Rel-20 newer'); g('switch', '-q', 'CR0007')
    const branchesBefore = g('for-each-ref', '--format=%(refname)')
    const r = await crDiffVersions({ repoRoot: repo, release: 20, headName: 'CR0007' })
    assert.strictEqual(r.mode, 'virtual-merge')
    assert.strictEqual(r.target, 'Rel-20')
    assert.strictEqual(r.base, rel, 'base: HEAD of the target')
    assert.strictEqual(show(r.revision, 'spec/a.md'), '# x A\n\nText A changed by the CR.', 'the CR change')
    assert.strictEqual(show(r.revision, 'spec/b.md'), '# x B\n\nText B newer on Rel-20.', 'the newer target content is not shown as removed')
    assert.strictEqual(g('rev-list', '--parents', '-n', '1', r.revision).split(' ').length, 3, 'a merge commit')
    assert.strictEqual(g('for-each-ref', '--format=%(refname)'), branchesBefore, 'no branch or ref created')
    assert.strictEqual(g('status', '--porcelain'), '', 'working copy untouched')
    const again = await crDiffVersions({ repoRoot: repo, release: 20, headName: 'CR0007' })
    assert.strictEqual(again.revision, r.revision, 'same inputs, same commit (export cache)')
    assert.ok(/CR0007 merged into Rel-20/.test(r.revisionLabel), r.revisionLabel)
  })

  test('conflict with the target: branch point and CR HEAD, with the conflicting files', async () => {
    const bp = g('merge-base', 'CR0007', 'Rel-20')
    g('switch', '-q', 'Rel-20'); write('spec/a.md', '# x A\n\nText A changed on Rel-20.\n'); commit('Rel-20 conflicting'); g('switch', '-q', 'CR0007')
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'conflict')
    assert.deepStrictEqual(r.conflicts, ['spec/a.md'])
    assert.strictEqual(r.base, bp)
    assert.strictEqual(r.revision, g('rev-parse', 'HEAD'))
    assert.ok(/merge Rel-20 into the CR branch/.test(r.message), r.message)
  })

  test('merged into the target: the target before the merge and the merge commit', async () => {
    const crHead = g('rev-parse', 'HEAD')
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nOther.\n'); const before = commit('Rel-20 before')
    g('merge', '-q', '--no-ff', '--no-edit', 'CR0007'); const mergeCommit = g('rev-parse', 'HEAD')
    write('spec/b.md', '# x B\n\nLater.\n'); commit('Rel-20 later')
    g('switch', '-q', 'CR0007')
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'merged')
    assert.strictEqual(r.base, before)
    assert.strictEqual(r.revision, mergeCommit)
    assert.ok(g('rev-parse', 'HEAD') === crHead)
  })

  test('squash merge: the target before the squash commit and the squash commit (not main after it)', async () => {
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nOther.\n'); const before = commit('Rel-20 before')
    g('merge', '-q', '--squash', 'CR0007'); const squash = commit('Squashed CR0007')
    write('spec/b.md', '# x B\n\nLater.\n'); commit('Rel-20 later')
    write('spec/b.md', '# x B\n\nEven later.\n'); commit('Rel-20 even later')
    g('switch', '-q', 'CR0007')
    const r = await crDiffVersions({ repoRoot: repo, release: 20, headName: 'CR0007' })
    assert.strictEqual(r.mode, 'merged')
    assert.strictEqual(r.base, before)
    assert.strictEqual(r.revision, squash)
    assert.ok(/squashed or rebased/.test(r.message), r.message)
  })

  test('rebase with a merge commit (semi-linear history): the target before the merge and the merge commit', async () => {
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nOther.\n'); const before = commit('Rel-20 before')
    g('switch', '-q', '-c', 'CR0007-rebased', 'CR0007'); g('rebase', '-q', 'Rel-20')
    g('switch', '-q', 'Rel-20'); g('merge', '-q', '--no-ff', '--no-edit', 'CR0007-rebased'); const mergeCommit = g('rev-parse', 'HEAD')
    g('switch', '-q', 'CR0007') // the local CR branch as before the rebase
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'merged')
    assert.strictEqual(r.base, before)
    assert.strictEqual(r.revision, mergeCommit)
  })
  test('GitLab: squashed commit, merge commit, then finalize-cr renames CRxxxx.json (the local branch is not part of the target)', async () => {
    write('spec/history/CRxxxx.json', '{"CR": 2}\n'); commit('CR meta data')
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nOther.\n'); const before = commit('Rel-20 before')
    // The server squashes the CR into one commit on top of the target and merges it
    g('switch', '-q', '-c', 'squashed', 'Rel-20'); g('merge', '-q', '--squash', 'CR0007'); commit('Squashed')
    g('switch', '-q', 'Rel-20'); g('merge', '-q', '--no-ff', '--no-edit', 'squashed'); const mergeCommit = g('rev-parse', 'HEAD')
    g('mv', 'spec/history/CRxxxx.json', 'spec/history/CR0002.json'); commit('Finalize CR0002')
    g('branch', '-q', '-D', 'squashed')
    g('switch', '-q', 'CR0007')
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'merged', r.message)
    assert.strictEqual(r.base, before)
    assert.strictEqual(r.revision, mergeCommit)
  })
  test('a just started CR (only CRxxxx.json, no text changes) is not taken as merged', async () => {
    g('switch', '-q', '-c', 'CR0009', 'Rel-20')
    write('spec/history/CRxxxx.json', '{"CR": 9}\n'); commit('CR meta data only')
    g('switch', '-q', 'Rel-20'); write('spec/b.md', '# x B\n\nNewer.\n'); const rel = commit('Rel-20 newer'); g('switch', '-q', 'CR0009')
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'virtual-merge')
    assert.strictEqual(r.base, rel)
  })
  test('no own changes: nothing to compare; an unknown target fails', async () => {
    g('switch', '-q', '-c', 'CR0008', 'Rel-20')
    const r = await crDiffVersions({ repoRoot: repo, release: 20 })
    assert.strictEqual(r.mode, 'same')
    await assert.rejects(crDiffVersions({ repoRoot: repo, target: 'no-such-branch' }))
    await assert.rejects(crDiffVersions({ repoRoot: repo, target: '--output=x' }))
  })

  test('without a Release: main', async () => {
    const r = await crDiffVersions({ repoRoot: repo })
    assert.strictEqual(r.target, 'main')
    assert.strictEqual(r.mode, 'virtual-merge')
  })
})

describe('cr-diff-versions CLI', () => {
  const { shellAssign } = require('../../../lib/cli/cr-diff-versions')

  test('shell assignments with quoted values', () => {
    assert.strictEqual(shellAssign('A', "it's"), "A='it'\\''s'")
    assert.strictEqual(shellAssign('B', null), "B=''")
  })

  test('prints the versions for the CR meta data of the working copy', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'specpress-crdiff-cli-'))
    const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    try {
      g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
      fs.mkdirSync(path.join(repo, 'spec/history'), { recursive: true })
      fs.writeFileSync(path.join(repo, 'spec/a.md'), '# x A\n'); g('add', '-A'); g('commit', '-q', '-m', 'a')
      g('branch', 'Rel-20'); const rel = g('rev-parse', 'HEAD')
      g('switch', '-q', '-c', 'CR0001')
      fs.writeFileSync(path.join(repo, 'spec/a.md'), '# x A changed\n')
      fs.writeFileSync(path.join(repo, 'spec/history/CRxxxx.json'), JSON.stringify({ CR: 1, Release: 20 }))
      g('add', '-A'); g('commit', '-q', '-m', 'cr')
      const cli = path.join(__dirname, '../../../lib/cli/cr-diff-versions.js')
      const out = execFileSync(process.execPath, [cli, '--spec-root', path.join(repo, 'spec'), '--cr', path.join(repo, 'spec/history/CRxxxx.json'), '--name', 'CR0001'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      assert.ok(out.includes("CR_DIFF_MODE='virtual-merge'"), out)
      assert.ok(out.includes(`CR_DIFF_BASE='${rel}'`), out)
      assert.ok(/CR_DIFF_REVISION='[0-9a-f]{40}'/.test(out), out)
      assert.ok(out.includes("CR_DIFF_TARGET='Rel-20'"), out)
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})
