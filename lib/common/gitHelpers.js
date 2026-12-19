const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { isSpecFile } = require('./specFiles')

/**
 * Git utility functions for specification processing.
 *
 * These are VSCode-independent and can be used in CLI tools and CI pipelines.
 */

/**
 * Returns the git repository root for a given path.
 *
 * @param {string} filePath - Any path inside the repository.
 * @returns {string} Absolute path to the repository root.
 */
function getRepoRoot(filePath) {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: filePath, encoding: 'utf8' }).trim()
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
      const listing = execFileSync('git', ['ls-tree', '-r', '--name-only', commit, '--', prefix], { cwd: repoRoot, encoding: 'utf8' })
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
  const raw = execFileSync(
    'git', ['log', '--all', `--format=%H%x09%h%x09%s%x09%D`, '-n', String(maxCount)],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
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
  return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repoRoot, encoding: 'utf8' }).trim()
}

/** Whether a string is a full commit hash (SHA-1 or SHA-256). */
function isFullCommitHash(s) {
  return typeof s === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(s)
}

module.exports = {
  getRepoRoot,
  resolveCommit,
  isFullCommitHash,
  collectFilesFromCommit,
  getGitLog
}
