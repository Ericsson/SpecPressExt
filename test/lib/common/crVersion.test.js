// "Current version" of a CR derived from the version tags of its release (lib/common/crVersion.js)
const { test, describe, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { deriveCurrentVersion, versionOfTag, releaseNumber, withCurrentVersion } = require('../../../lib/common/crVersion')

describe('versionOfTag / releaseNumber', () => {
  test('versions in tag names; TDoc numbers are no versions', () => {
    assert.deepStrictEqual(versionOfTag('20.2.0'), [20, 2, 0])
    assert.deepStrictEqual(versionOfTag('TS38.413-v18.5.0'), [18, 5, 0])
    assert.strictEqual(versionOfTag('R2-2501234'), null)
  })
  test('"Release" values', () => {
    assert.strictEqual(releaseNumber(20), 20)
    assert.strictEqual(releaseNumber('20'), 20)
    assert.strictEqual(releaseNumber('Rel-20'), 20)
    assert.strictEqual(releaseNumber(''), null)
    assert.strictEqual(releaseNumber(undefined), null)
  })
})

describe('deriveCurrentVersion', () => {
  let repo
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = (msg) => { fs.writeFileSync(path.join(repo, 'f.md'), msg); g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD') }

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'specpress-crversion-'))
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't')
    g('config', 'commit.gpgsign', 'false'); g('config', 'tag.gpgSign', 'false')
    commit('main start'); g('tag', '-a', '18.0.0', '-m', 'v')
    g('switch', '-q', '-c', 'Rel-19'); commit('19.0'); g('tag', '-a', '19.0.0', '-m', 'v'); commit('19.2'); g('tag', '-a', '19.2.0', '-m', 'v')
    g('switch', '-q', 'main'); g('switch', '-q', '-c', 'Rel-20'); commit('20.1'); g('tag', '-a', '20.1.0', '-m', 'v')
    commit('20.2'); g('tag', '-a', '20.2.0', '-m', 'v'); g('tag', '-a', 'R2-2500001', '-m', 'TDoc')
    // A release branch that exists only on the remote (remote-tracking ref)
    g('switch', '-q', 'main'); const h = commit('22.0'); g('tag', '-a', '22.0.0', '-m', 'v')
    g('update-ref', 'refs/remotes/origin/Rel-22', h)
  })

  after(() => { fs.rmSync(repo, { recursive: true, force: true }) })

  test('the latest version tag of the release branch (TDoc tags ignored)', () => {
    const d = deriveCurrentVersion(repo, 20)
    assert.strictEqual(d.version, '20.2.0')
    assert.strictEqual(d.branch, 'Rel-20')
  })

  test('a release without a branch yet: the previous release', () => {
    const d = deriveCurrentVersion(repo, '21')
    assert.strictEqual(d.version, '20.2.0')
    assert.strictEqual(d.branch, 'Rel-20')
  })

  test('earlier releases: their own branch ("Rel-19")', () => {
    assert.strictEqual(deriveCurrentVersion(repo, 'Rel-19').version, '19.2.0')
  })

  test('no release branch at or below the release: main', () => {
    const d = deriveCurrentVersion(repo, 17)
    assert.strictEqual(d.branch, 'main')
    assert.strictEqual(d.version, '22.0.0', 'the latest version tag reachable from main')
  })

  test('a release branch that exists only on the remote is used', () => {
    const d = deriveCurrentVersion(repo, 22)
    assert.strictEqual(d.branch, 'Rel-22')
    assert.strictEqual(d.version, '22.0.0')
  })

  test('withCurrentVersion replaces the field of the file; null keeps it', () => {
    assert.strictEqual(withCurrentVersion({ 'Current version': '1.0.0' }, '20.2.0')['Current version'], '20.2.0')
    assert.strictEqual(withCurrentVersion({ 'Current version': '1.0.0' }, null)['Current version'], '1.0.0')
  })

  test('deriveCurrentVersionAsync gives the same results', async () => {
    const { deriveCurrentVersionAsync } = require('../../../lib/common/crVersion')
    for (const release of [20, '21', 'Rel-19', 17, 22]) {
      assert.deepStrictEqual(await deriveCurrentVersionAsync(repo, release), deriveCurrentVersion(repo, release), String(release))
    }
  })
})
