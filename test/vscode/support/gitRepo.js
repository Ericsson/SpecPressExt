/**
 * Temporary git repositories for the extension tests.
 *
 *   const repo = makeTempRepo('sp-release-')
 *   repo.write('spec/a.md', '# x A\n'); repo.commit('start')
 *   repo.g('branch', 'Rel-20')
 *   after(() => repo.remove())
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

/**
 * @param {string} [prefix='sp-test-'] - Prefix of the temp folder.
 * @param {object} [opts]
 * @param {string} [opts.branch='main'] - Initial branch.
 * @param {string} [opts.dir] - Use this (empty or new) folder instead of a new temp folder.
 * @returns {{dir: string, g: (...args: string[]) => string, write: (rel: string, text: string) => string,
 *   commit: (msg: string, opts?: {date?: number|string}) => string, remove: () => void}}
 *   g(): git output (trimmed); write(): absolute path; commit(): hash of the new commit.
 */
function makeTempRepo(prefix = 'sp-test-', opts = {}) {
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  fs.mkdirSync(dir, { recursive: true })
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  g('init', '-q', '-b', opts.branch || 'main')
  configure(dir)
  const write = (rel, text) => {
    const p = path.join(dir, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text)
    return p
  }
  const commit = (msg, o = {}) => {
    g('add', '-A')
    const env = o.date !== undefined ? Object.assign({}, process.env, { GIT_AUTHOR_DATE: String(o.date), GIT_COMMITTER_DATE: String(o.date) }) : process.env
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', msg], { cwd: dir, env, stdio: 'ignore' })
    return g('rev-parse', 'HEAD')
  }
  const remove = () => fs.rmSync(dir, { recursive: true, force: true })
  return { dir, g, write, commit, remove }
}

/** Identity and no signing (the user's git config may sign commits and tags). */
function configure(dir) {
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['tag.gpgSign', 'false']]) {
    execFileSync('git', ['config', k, v], { cwd: dir, stdio: 'ignore' })
  }
}

module.exports = { makeTempRepo, configure }
