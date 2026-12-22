// RELEASE, VERSION and DATE of the specification front page derived from git (lib/common/frontPageFields.js)
const { test, describe, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { deriveFrontPageFields, withFrontPageFields, releaseOfBranch } = require('../../../lib/common/frontPageFields')

describe('deriveFrontPageFields', () => {
  let repo
  let clock = 1767225600 // 2026-01-01
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = (file, text, msg, days = 40) => {
    clock += days * 86400
    fs.writeFileSync(path.join(repo, file), text)
    g('add', '-A')
    execFileSync('git', ['commit', '-q', '-m', msg], { cwd: repo, env: Object.assign({}, process.env, { GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` }), stdio: 'ignore' })
    return g('rev-parse', 'HEAD')
  }
  const derive = (o = {}) => deriveFrontPageFields({ repoRoot: repo, ...o })
  let rel20v1, rel20wip, crHead

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-frontpage-'))
    g('init', '-q')
    g('symbolic-ref', 'HEAD', 'refs/heads/Rel-20')
    g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false'); g('config', 'tag.gpgSign', 'false')
    rel20v1 = commit('a.md', '# x A\n', '20.0.0')            // 2026-02
    g('tag', '-a', '20.0.0', '-m', 'v')
    commit('a.md', '# x A 2\n', '20.1.0')                      // 2026-03
    g('tag', '-a', '20.1.0', '-m', 'v'); g('tag', '-a', 'R2-2600001', '-m', 'TDoc')
    rel20wip = commit('a.md', '# x A 3\n', 'work after 20.1.0') // 2026-05
    g('checkout', '-q', '-b', 'CR0007_Ericsson_Fix', '20.0.0')
    crHead = commit('b.md', '# x B\n', 'CR 7')                 // 2026-06
    g('checkout', '-q', '-b', 'Rel-21', 'Rel-20')
    commit('c.md', '# x C\n', 'Rel-21 work')                   // 2026-07
    g('checkout', '-q', 'Rel-20')
  })

  after(() => fs.rmSync(repo, { recursive: true, force: true }))

  test('branch names of release branches', () => {
    assert.strictEqual(releaseOfBranch('Rel-20'), 20)
    assert.strictEqual(releaseOfBranch('origin/Rel-21'), 21)
    assert.strictEqual(releaseOfBranch('refs/remotes/origin/Rel-19'), 19)
    assert.strictEqual(releaseOfBranch('CR0007_Ericsson_Fix'), null)
    assert.strictEqual(releaseOfBranch('main'), null)
  })

  test('working copy on a release branch: its release, the latest version tag reachable, the date of HEAD', async () => {
    const d = await derive()
    assert.deepStrictEqual(d, { release: 20, version: '20.1.0', date: '2026-05', branch: 'Rel-20' })
  })

  test('an older commit of the release branch: the version tag of that commit, its date', async () => {
    const d = await derive({ revision: rel20v1 })
    assert.strictEqual(d.release, 20, 'the lowest release branch that contains it (also part of Rel-21)')
    assert.strictEqual(d.version, '20.0.0')
    assert.strictEqual(d.date, '2026-02')
  })

  test('the branch given explicitly (CI) wins; a ref name of a release branch, too', async () => {
    assert.strictEqual((await derive({ revision: rel20wip, branch: 'Rel-21' })).release, 21)
    assert.strictEqual((await derive({ revision: 'Rel-21' })).release, 21)
  })

  test('CR branch: the release branch it was created from, the latest version tag of that release', async () => {
    const d = await derive({ revision: crHead })
    assert.strictEqual(d.release, 20)
    assert.strictEqual(d.version, '20.1.0', 'as "Current version" of the CR cover page, not the older 20.0.0 it branched from')
    assert.strictEqual(d.date, '2026-06')
  })

  test('main, no commits, no git: unknown ("??" on the front page)', async () => {
    assert.strictEqual((await derive({ revision: rel20wip, branch: 'main' })).release, null)
    assert.deepStrictEqual(await deriveFrontPageFields({ repoRoot: null }), { release: null, version: null, date: null, branch: null })
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-frontpage-empty-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: empty, stdio: 'ignore' })
      assert.deepStrictEqual(await deriveFrontPageFields({ repoRoot: empty }), { release: null, version: null, date: null, branch: null })
    } finally {
      fs.rmSync(empty, { recursive: true, force: true })
    }
  })

  test('withFrontPageFields: RELEASE, VERSION, DATE replaced; "??" where unknown; other fields kept', () => {
    const front = { SPEC_NUMBER: 'TS 38.331', INITIAL_RELEASE: 20, RELEASE: 'Release 19', VERSION: 'V1.0.0', DATE: '2020-01' }
    assert.deepStrictEqual(withFrontPageFields(front, { release: 21, version: '21.0.0', date: '2026-12' }),
      { SPEC_NUMBER: 'TS 38.331', INITIAL_RELEASE: 20, RELEASE: 'Release 21', VERSION: 'V21.0.0', DATE: '2026-12' })
    assert.deepStrictEqual(withFrontPageFields({ TITLE: 'T' }, null), { TITLE: 'T', RELEASE: '??', VERSION: '??', DATE: '??' })
    assert.strictEqual(withFrontPageFields(null, null), null)
  })
})
