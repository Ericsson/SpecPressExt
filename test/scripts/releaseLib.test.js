const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const {
  checkChangelog,
  githubActionsUrl,
  parseAheadBehind,
  tagName,
  describeAudit,
  isValidVersion,
  parseAudit,
  parseOutdated,
  readVersion,
  setLockVersionInText,
  setVersionInText,
  suggestNextVersion,
  vsixFileName,
} = require('../../scripts/releaseLib')

describe('release script — versions', () => {
  it('accepts plain and pre-release versions, rejects the rest', () => {
    for (const v of ['0.7.13', '1.0.0', '10.20.30', '1.2.3-beta.1']) assert.ok(isValidVersion(v), v)
    for (const v of ['', '1', '1.2', '1.2.3.4', 'v1.2.3', '1.2.x', '1.2.3-', undefined]) assert.ok(!isValidVersion(v), String(v))
  })

  it('readVersion reads the version and throws if there is none', () => {
    assert.equal(readVersion('{ "name": "x", "version": "0.7.13" }'), '0.7.13')
    assert.throws(() => readVersion('{ "name": "x" }'), /no "version"/)
    assert.throws(() => readVersion('{ "version": "" }'), /no "version"/)
  })

  it('setVersionInText changes only the version (formatting, line endings, key order kept)', () => {
    const text = '{\r\n  "name": "specpressext",\r\n  "version": "0.7.13",\r\n  "scripts": {  "a": "b" }\r\n}\r\n'
    const out = setVersionInText(text, '0.7.14')
    assert.equal(out, text.replace('0.7.13', '0.7.14'))
    assert.equal(readVersion(out), '0.7.14')
  })

  it('setVersionInText rejects an invalid version', () => {
    assert.throws(() => setVersionInText('{ "version": "0.7.13" }', 'nope'), /not a valid version/)
  })

  it('setLockVersionInText updates both root versions and leaves dependency versions alone', () => {
    const lock = JSON.stringify({
      name: 'specpressext', version: '0.7.12', lockfileVersion: 3, requires: true,
      packages: {
        '': { name: 'specpressext', version: '0.7.12', dependencies: { a: '1.0.0' } },
        'node_modules/a': { version: '1.0.0' },
      },
    }, null, 2) + '\n'
    const out = setLockVersionInText(lock, '0.7.14')
    const data = JSON.parse(out)
    assert.equal(data.version, '0.7.14')
    assert.equal(data.packages[''].version, '0.7.14')
    assert.equal(data.packages['node_modules/a'].version, '1.0.0')
    assert.equal(out, lock.replace(/0\.7\.12/g, '0.7.14'))
  })

  it('setLockVersionInText throws when the root entries cannot be found', () => {
    assert.throws(() => setLockVersionInText('{ "name": "x", "lockfileVersion": 3 }', '0.7.14'), /package-lock/)
  })

  it('suggestNextVersion bumps the patch number', () => {
    assert.equal(suggestNextVersion('0.7.13'), '0.7.14')
    assert.equal(suggestNextVersion('0.7.9'), '0.7.10')
    assert.equal(suggestNextVersion('1.0.0-beta.1'), '1.0.1')
    assert.equal(suggestNextVersion('bad'), null)
  })

  it('vsixFileName follows the vsce naming', () => {
    assert.equal(vsixFileName('specpressext', '0.7.14'), 'specpressext-0.7.14.vsix')
  })
})

describe('release script — npm output parsing', () => {
  it('parseOutdated: empty output means nothing outdated', () => {
    assert.deepEqual(parseOutdated(''), [])
    assert.deepEqual(parseOutdated('  \n'), [])
  })

  it('parseOutdated lists packages not at the latest version, sorted, once per name@current', () => {
    const json = JSON.stringify({
      typescript: { current: '5.3.0', wanted: '5.3.3', latest: '5.9.0' },
      katex: [{ current: '0.19.0', wanted: '0.19.0', latest: '0.19.0' }],
      '@types/node': [
        { current: '20.1.0', wanted: '20.1.0', latest: '22.0.0' },
        { current: '20.1.0', wanted: '20.1.0', latest: '22.0.0' },
      ],
    })
    const out = parseOutdated(json)
    assert.deepEqual(out.map(p => p.name), ['@types/node', 'typescript'])
    assert.equal(out[1].latest, '5.9.0')
  })

  it('parseAudit: clean, vulnerable, error and garbage outputs', () => {
    const clean = parseAudit(JSON.stringify({ metadata: { vulnerabilities: { total: 0, high: 0 } } }))
    assert.deepEqual(clean, { total: 0, counts: {}, error: null })

    const bad = parseAudit(JSON.stringify({ metadata: { vulnerabilities: { total: 3, low: 1, high: 2, moderate: 0 } } }))
    assert.equal(bad.total, 3)
    assert.deepEqual(bad.counts, { low: 1, high: 2 })
    assert.equal(describeAudit(bad), '2 high, 1 low')

    assert.equal(parseAudit(JSON.stringify({ error: { summary: 'offline' } })).error, 'offline')
    assert.match(parseAudit('').error, /nothing/)
    assert.match(parseAudit('<html>').error, /not JSON/)
  })
})

describe('release script — CHANGELOG check', () => {
  const head = '# Changelog\n\nAll notable changes ...\n\n'
  const released = '## [0.7.13] - 2026-10-19\n\n### Changed\n\n- Something\n'

  it('passes when "Unreleased" is absent and the version section exists', () => {
    const r = checkChangelog(head + '## [0.7.14] - 2026-12-17\n\n### Added\n\n- New\n\n' + released, '0.7.14')
    assert.equal(r.unreleased, 'absent')
    assert.equal(r.versionHeading, '## [0.7.14] - 2026-12-17')
    assert.equal(r.ok, true)
    assert.deepEqual(r.problems, [])
  })

  it('counts an "Unreleased" section with only sub-headings, blank lines and comments as empty', () => {
    const text = head + '## [Unreleased]\n\n### Added\n\n<!-- nothing yet -->\n\n### Fixed\n\n## [0.7.14]\n\n- New\n\n' + released
    const r = checkChangelog(text, '0.7.14')
    assert.equal(r.unreleased, 'empty')
    assert.equal(r.ok, true)
  })

  it('fails when "Unreleased" still has entries', () => {
    const text = head + '## [Unreleased]\n\n### Added\n\n- Pending\n\n## [0.7.14]\n\n- New\n\n' + released
    const r = checkChangelog(text, '0.7.14')
    assert.equal(r.unreleased, 'notEmpty')
    assert.equal(r.ok, false)
    assert.match(r.problems[0], /Unreleased/)
  })

  it('fails when the section for the version is missing (no prefix match: 0.7.1 is not 0.7.13)', () => {
    const r = checkChangelog(head + released, '0.7.1')
    assert.equal(r.versionHeading, null)
    assert.equal(r.ok, false)
    assert.match(r.problems[0], /no section for version 0\.7\.1/)
  })

  it('reports both problems, accepts headings without brackets and CRLF line endings', () => {
    const crlf = (head + '## Unreleased\n\n- Pending\n\n' + released).replace(/\n/g, '\r\n')
    assert.equal(checkChangelog(crlf, '0.7.14').problems.length, 2)
    assert.equal(checkChangelog(crlf, '0.7.13').versionHeading, '## [0.7.13] - 2026-10-19')
    assert.equal(checkChangelog('## 0.7.14\n- x\n', '0.7.14').ok, true)
  })

  it('ignores "## " lines that are not at the start of a line and the text before the first section', () => {
    const r = checkChangelog('# Changelog\nSee ## [0.7.14] below\n', '0.7.14')
    assert.equal(r.unreleased, 'absent')
    assert.equal(r.versionHeading, null)
  })
})

describe('deploy script — helpers', () => {
  it('tagName prefixes the version with v', () => {
    assert.equal(tagName('0.7.14'), 'v0.7.14')
  })

  it('parseAheadBehind reads "git rev-list --left-right --count" output', () => {
    assert.deepEqual(parseAheadBehind('0\t0\n'), { ahead: 0, behind: 0 })
    assert.deepEqual(parseAheadBehind('2 5'), { ahead: 2, behind: 5 })
    assert.equal(parseAheadBehind(''), null)
    assert.equal(parseAheadBehind('fatal: bad revision'), null)
  })

  it('githubActionsUrl handles https, git+https and ssh URLs', () => {
    const expected = 'https://github.com/Ericsson/SpecPressExt/actions'
    assert.equal(githubActionsUrl('https://github.com/Ericsson/SpecPressExt.git'), expected)
    assert.equal(githubActionsUrl('git+https://github.com/Ericsson/SpecPressExt'), expected)
    assert.equal(githubActionsUrl('git@github.com:Ericsson/SpecPressExt.git'), expected)
    assert.equal(githubActionsUrl('https://gitlab.com/x/y.git'), null)
    assert.equal(githubActionsUrl(undefined), null)
  })
})
