const fs = require('fs')
const path = require('path')
const os = require('os')
const { execFile, execFileSync } = require('child_process')
const { isSpecFile } = require('./specFiles')

/**
 * Git utility functions for specification processing.
 *
 * These are VSCode-independent and can be used in CLI tools and CI pipelines.
 * All git calls go through git() / gitSync(): no shell (arguments are passed as an array),
 * no console window on Windows, a timeout, and stderr is captured instead of printed.
 * Refs from user input must be checked first (see resolveCommit), so that they cannot be
 * read as git options.
 */

const GIT_MAX_BUFFER = 64 * 1024 * 1024
const GIT_TIMEOUT_MS = 120000

/**
 * Runs git synchronously.
 * @param {string} cwd - Working directory (repository).
 * @param {string[]} args - Arguments of git.
 * @param {object} [opts]
 * @param {string} [opts.encoding='utf8'] - 'buffer' returns a Buffer.
 * @param {number} [opts.maxBuffer] - Maximum size of stdout in bytes.
 * @param {number} [opts.timeout] - Milliseconds.
 * @returns {string|Buffer} stdout
 * @throws {Error} If git fails (`error.stderr` holds git's message).
 */
function gitSync(cwd, args, opts = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: opts.encoding || 'utf8',
    maxBuffer: opts.maxBuffer || GIT_MAX_BUFFER,
    timeout: opts.timeout || GIT_TIMEOUT_MS,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/**
 * Runs git asynchronously (does not block the VS Code extension host).
 * @param {string} cwd - Working directory (repository).
 * @param {string[]} args - Arguments of git.
 * @param {object} [opts] - See gitSync() (`timeout`, `maxBuffer`, `encoding`: 'buffer' for a Buffer); `input`: text for stdin;
 *   `lowPriority`: run git with a lower process priority (background work); `env`: additional
 *   environment variables.
 * @returns {Promise<string|Buffer>} stdout
 *   Rejects with an Error whose message is git's stderr (`code`: exit code).
 */
function git(cwd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      cwd,
      ...(opts.env ? { env: Object.assign({}, process.env, opts.env) } : {}),
      encoding: opts.encoding || 'utf8',
      maxBuffer: opts.maxBuffer || GIT_MAX_BUFFER,
      timeout: opts.timeout || GIT_TIMEOUT_MS,
      windowsHide: true,
    }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error(String(stderr || err.message || '').trim())
        e.code = err.code
        e.stdout = stdout // e.g. the conflicting files of merge-tree (exit code 1)
        reject(e)
      } else resolve(stdout)
    })
    if (opts.input !== undefined && child.stdin) child.stdin.end(opts.input)
    // Background work: the git process yields to what the user does (Windows: below normal)
    if (opts.lowPriority && child.pid) {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch (e) { /* not permitted or already finished */ }
    }
  })
}

/**
 * Returns the git repository root for a given path.
 *
 * @param {string} filePath - Any path inside the repository.
 * @returns {string} Absolute path to the repository root.
 */
/** folder → repository root (successful lookups only: a folder may become a repository later) */
const repoRootCache = new Map()

function getRepoRoot(filePath) {
  const key = path.resolve(String(filePath))
  if (repoRootCache.has(key)) return repoRootCache.get(key)
  const root = gitSync(filePath, ['rev-parse', '--show-toplevel']).trim()
  if (repoRootCache.size > 200) repoRootCache.clear()
  repoRootCache.set(key, root)
  return root
}

/**
 * Collects spec files that exist in a git commit, filtered to the given paths.
 *
 * For each path, lists tracked files under that path at the given commit.
 * Filters for the specification file types (see specFiles.js).
 *
 * @param {string} repoRoot - Absolute path to the repository root.
 * @param {string[]} paths - Absolute paths to files or directories.
 * @param {string} commit - Git commit reference.
 * @returns {string[]} Sorted array of absolute file paths that exist in the commit.
 */
function collectFilesFromCommit(repoRoot, paths, commit) {
  const files = []
  // A ref starting with "-" would be read as a git option
  if (typeof commit !== 'string' || commit.startsWith('-')) return files
  for (const p of paths) {
    const rel = path.relative(repoRoot, p).replace(/\\/g, '/')
    const isDir = fs.existsSync(p) && fs.statSync(p).isDirectory()
    const prefix = isDir ? (rel ? rel + '/' : '.') : (rel || '.')
    try {
      const listing = gitSync(repoRoot, ['ls-tree', '-r', '--name-only', commit, '--', prefix])
      listing.trim().split('\n').filter(Boolean).forEach(f => {
        if (isSpecFile(f)) {
          files.push(path.join(repoRoot, f))
        }
      })
    } catch (e) {
      // path may not exist in that commit — skip
    }
  }
  return [...new Set(files)].sort()
}

/**
 * Returns recent git log entries.
 *
 * @param {string} repoRoot - Absolute path to the repository root.
 * @param {number} [maxCount=200] - Maximum number of entries to return.
 * @returns {{hash: string, shortHash: string, subject: string, refNames: string}[]}
 */
function getGitLog(repoRoot, maxCount = 200) {
  return parseGitLog(gitSync(repoRoot, gitLogArgs(maxCount)))
}

/** Async variant of getGitLog() (does not block the VS Code extension host). */
async function getGitLogAsync(repoRoot, maxCount = 200, gitOpts = {}) {
  return parseGitLog(await git(repoRoot, gitLogArgs(maxCount), gitOpts))
}

const gitLogArgs = (maxCount) => ['log', '--all', '--format=%H%x09%h%x09%s%x09%D', '-n', String(maxCount)]

function parseGitLog(raw) {
  return raw.trim().split('\n').filter(Boolean).map(line => {
    const [hash, shortHash, subject, refNames] = line.split('\t')
    return { hash, shortHash, subject, refNames: refNames || '' }
  })
}

/**
 * Resolves a git ref (hash, tag, branch, HEAD) to the full hash of its commit.
 *
 * @param {string} repoRoot - Absolute path to the repository root.
 * @param {string} ref - Git ref to resolve. Refs starting with "-" are rejected, so that
 *   they cannot be read as git options.
 * @returns {string} Full commit hash.
 * @throws {Error} If the ref does not name a commit.
 */
function resolveCommit(repoRoot, ref) {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-')) throw new Error(`Invalid git reference: ${ref}`)
  return gitSync(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim()
}

/**
 * Resolves a git ref to its commit with short hash and subject, for user input (typed or
 * pasted refs).
 * @param {string} repoRoot
 * @param {string} ref
 * @returns {{ref: string, shortHash: string, subject: string}|null} `ref` is the full hash;
 *   null if the ref does not name a commit (or starts with `-`).
 */
function describeCommit(repoRoot, ref) {
  try {
    const hash = resolveCommit(repoRoot, ref)
    if (!hash) return null
    const [shortHash, subject] = gitSync(repoRoot, ['log', '-1', '--format=%h%x09%s', hash]).trim().split('\t')
    return { ref: hash, shortHash, subject: subject || '' }
  } catch (e) {
    return null
  }
}

/** Whether a string is a full commit hash (SHA-1 or SHA-256). */
function isFullCommitHash(s) {
  return typeof s === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(s)
}

module.exports = {
  git,
  gitSync,
  getRepoRoot,
  resolveCommit,
  describeCommit,
  isFullCommitHash,
  collectFilesFromCommit,
  getGitLog,
  getGitLogAsync
}
