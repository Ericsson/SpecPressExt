// "Date" of a CR: the date of the last commit if the CR meta data has none (lib/common/crDate.js)
const { test, describe, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { commitDateSync, withDate } = require('../../../lib/common/crDate')

describe('commitDateSync / withDate', () => {
  let repo, first
  const g = (env, ...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', env: Object.assign({}, process.env, env), stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = (msg, date) => {
    fs.writeFileSync(path.join(repo, 'f.md'), msg)
    g({}, 'add', '-A')
    g({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, 'commit', '-q', '-m', msg)
    return g({}, 'rev-parse', 'HEAD')
  }

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'specpress-crdate-'))
    g({}, 'init', '-q', '-b', 'main'); g({}, 'config', 'user.email', 't@t'); g({}, 'config', 'user.name', 't'); g({}, 'config', 'commit.gpgsign', 'false')
    first = commit('one', '2026-03-01T10:00:00+00:00')
    // Late evening in UTC-5 is the next day in UTC: the commit's own time zone counts
    commit('two', '2026-03-15T23:30:00-05:00')
  })

  after(() => { fs.rmSync(repo, { recursive: true, force: true }) })

  test('date of HEAD and of a given commit, in the commit\'s time zone', () => {
    assert.strictEqual(commitDateSync(repo), '2026-03-15')
    assert.strictEqual(commitDateSync(repo, first), '2026-03-01')
  })

  test('unknown ref or no repository: null', () => {
    assert.strictEqual(commitDateSync(repo, 'no-such-ref'), null)
    assert.strictEqual(commitDateSync(null), null)
  })

  test('withDate fills a missing or empty "Date"; a date in the file is kept', () => {
    assert.strictEqual(withDate({ Title: 'T' }, '2026-03-15').Date, '2026-03-15')
    assert.strictEqual(withDate({ Date: '' }, '2026-03-15').Date, '2026-03-15')
    assert.strictEqual(withDate({ Date: '2026-01-01' }, '2026-03-15').Date, '2026-01-01')
    assert.strictEqual(withDate({ Title: 'T' }, null).Date, undefined)
  })
})
