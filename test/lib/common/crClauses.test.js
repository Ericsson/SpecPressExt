// "Clauses affected" computed from two versions of the specification root (lib/common/crClauses.js, lib/cli/cr-fields.js)
const { test, describe, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { computeClausesAffected, withClausesAffected } = require('../../../lib/common/crClauses')

describe('computeClausesAffected', () => {
  let tmp, repo, spec, baseCommit, crCommit
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const write = (rel, text) => { const p = path.join(spec, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }

  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'specpress-crclauses-'))
    repo = path.join(tmp, 'repo')
    spec = path.join(repo, 'spec')
    fs.mkdirSync(spec, { recursive: true })
    g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'tag.gpgSign', 'false'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
    write('01_Scope.md', '# x Scope\n\nScope.\n')
    write('02_Proc.md', '# x Proc\n\n## x.1 One\n\nOne.\n\n## x.2 Two\n\nTwo.\n\n## x.3 Three\n\nThree.\n')
    g('add', '-A'); g('commit', '-q', '-m', 'base')
    baseCommit = g('rev-parse', 'HEAD')
    write('02_Proc.md', '# x Proc\n\n## x.1 One\n\nOne changed.\n\n## x.2 Two\n\nTwo.\n\n## x.3 Three\n\nThree changed.\n')
    g('add', '-A'); g('commit', '-q', '-m', 'CR')
    crCommit = g('rev-parse', 'HEAD')
  })

  after(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

  test('between two commits', () => {
    assert.deepStrictEqual(computeClausesAffected({ repoRoot: repo, specRoot: spec, base: baseCommit, revision: crCommit }), ['2.1', '2.3'])
  })

  test('async variant: same content of a commit and same clauses, without unpacking it', async () => {
    const { specContent, specContentAsync, computeClausesAffectedAsync } = require('../../../lib/common/crClauses')
    assert.strictEqual(await specContentAsync(repo, spec, baseCommit), specContent(repo, spec, baseCommit))
    assert.deepStrictEqual(await computeClausesAffectedAsync({ repoRoot: repo, specRoot: spec, base: baseCommit, revision: crCommit }), ['2.1', '2.3'])
    const unsaved = (f) => f.endsWith('01_Scope.md') ? '# x Scope\n\nUnsaved.\n' : fs.readFileSync(f, 'utf8')
    assert.deepStrictEqual(await computeClausesAffectedAsync({ repoRoot: repo, specRoot: spec, base: baseCommit, readLocal: unsaved }), ['1', '2.1', '2.3'])
  })

  test('against the working copy (revision null)', () => {
    write('01_Scope.md', '# x Scope\n\nScope changed locally.\n')
    try {
      assert.deepStrictEqual(computeClausesAffected({ repoRoot: repo, specRoot: spec, base: baseCommit }), ['1', '2.1', '2.3'])
    } finally {
      write('01_Scope.md', '# x Scope\n\nScope.\n')
    }
  })

  test('withClausesAffected replaces the field of the file; null keeps it', () => {
    assert.deepStrictEqual(withClausesAffected({ Title: 'T', 'Clauses affected': ['9'] }, ['2.1'])['Clauses affected'], ['2.1'])
    assert.deepStrictEqual(withClausesAffected({ 'Clauses affected': ['9'] }, null)['Clauses affected'], ['9'])
  })

  test('cr-fields CLI prints Current version and Clauses affected and writes them into the CR file', () => {
    g('tag', '-a', '1.2.0', '-m', 'v', baseCommit)
    const crFile = path.join(spec, 'history', 'CR0001.json')
    fs.mkdirSync(path.dirname(crFile), { recursive: true })
    fs.writeFileSync(crFile, '{\n    "CR": 1,\n    "Release": 1,\n    "Title": "T"\n}\n')
    const cli = path.join(__dirname, '../../../lib/cli/cr-fields.js')
    const out = execFileSync(process.execPath, [cli, '--spec-root', spec, '--cr', crFile, '--base', baseCommit, '--revision', crCommit, '--write'], { encoding: 'utf8' })
    assert.ok(/Current version: 1\.2\.0/.test(out), out)
    assert.ok(/Clauses affected: 2\.1, 2\.3/.test(out), out)
    const written = fs.readFileSync(crFile, 'utf8')
    assert.deepStrictEqual(JSON.parse(written)['Clauses affected'], ['2.1', '2.3'])
    assert.strictEqual(JSON.parse(written)['Current version'], '1.2.0')
    assert.ok(written.includes('\n    "CR": 1'), 'indentation kept')
    const head = g('show', '-s', '--format=%cI', crCommit).slice(0, 10)
    assert.ok(new RegExp(`Date: ${head} \\(last commit, ${crCommit}\\)`).test(out), out)
    assert.strictEqual(JSON.parse(written).Date, head, 'no Date in the file: the date of the last commit')
  })

  test('cr-fields CLI keeps a "Date" given in the CR file', () => {
    const crFile = path.join(spec, 'history', 'CR0002.json')
    fs.writeFileSync(crFile, '{\n  "CR": 2,\n  "Release": 1,\n  "Date": "2020-01-01"\n}\n')
    const cli = path.join(__dirname, '../../../lib/cli/cr-fields.js')
    const out = execFileSync(process.execPath, [cli, '--spec-root', spec, '--cr', crFile, '--date-of', baseCommit, '--write'], { encoding: 'utf8' })
    assert.ok(/Date: 2020-01-01 \(given in the CR file\)/.test(out), out)
    assert.strictEqual(JSON.parse(fs.readFileSync(crFile, 'utf8')).Date, '2020-01-01')
  })

  test('cr-fields CLI writes "Specification" from SPEC_NUMBER of --front-page-data; without a number only a warning', () => {
    const crFile = path.join(spec, 'history', 'CR0003.json')
    fs.writeFileSync(crFile, '{\n  "CR": 3,\n  "Release": 1\n}\n')
    const front = path.join(spec, 'assets', 'specFrontPage.json')
    fs.mkdirSync(path.dirname(front), { recursive: true })
    fs.writeFileSync(front, JSON.stringify({ SPEC_NUMBER: 'TS 38.101-1', TITLE: 'T' }))
    const cli = path.join(__dirname, '../../../lib/cli/cr-fields.js')
    const out = execFileSync(process.execPath, [cli, '--spec-root', spec, '--cr', crFile, '--front-page-data', front, '--write'], { encoding: 'utf8' })
    assert.ok(/Specification: 38\.101-1 \(front page data\)/.test(out), out)
    assert.strictEqual(JSON.parse(fs.readFileSync(crFile, 'utf8')).Specification, '38.101-1')

    fs.writeFileSync(crFile, '{\n  "CR": 3,\n  "Release": 1\n}\n')
    fs.writeFileSync(front, JSON.stringify({ SPEC_NUMBER: 'TS xx.xxx' }))
    execFileSync(process.execPath, [cli, '--spec-root', spec, '--cr', crFile, '--front-page-data', front, '--write'], { stdio: 'pipe' })
    const written = JSON.parse(fs.readFileSync(crFile, 'utf8'))
    assert.strictEqual(written.Specification, undefined)
    assert.strictEqual(written['Current version'], '1.2.0', 'the other fields are still written')
  })

  test('cr-fields CLI fails for an unknown ref', () => {
    const cli = path.join(__dirname, '../../../lib/cli/cr-fields.js')
    assert.throws(() => execFileSync(process.execPath, [cli, '--spec-root', spec, '--release', '1', '--base', 'no-such-ref'], { stdio: 'pipe' }))
  })
})
