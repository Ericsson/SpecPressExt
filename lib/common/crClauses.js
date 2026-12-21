/**
 * "Clauses affected" of a CR, computed instead of maintained by hand: the clauses of the
 * specification that differ between the base of the CR (the branch point with its target
 * release, see the CI template) and the CR's version (see changedSections.changedClauses).
 */
const fs = require('fs')
const { collectFiles, concatenateFiles } = require('./specProcessor')
const { collectFilesFromCommit } = require('./gitHelpers')
const { createCommitResolver } = require('./fileResolver')
const { changedClauses } = require('./changedSections')

/**
 * Concatenated markdown of the entire specification root in a version.
 * @param {string} repoRoot
 * @param {string} specRoot - Absolute path of the specification root.
 * @param {string|null} commit - Git ref, or null/'' /'local' for the working copy.
 * @returns {string}
 */
function specContent(repoRoot, specRoot, commit) {
  if (!commit || commit === 'local') {
    return concatenateFiles(collectFiles([specRoot]), (f) => fs.readFileSync(f, 'utf8'), specRoot)
  }
  const resolver = createCommitResolver(repoRoot, specRoot, commit)
  const files = collectFilesFromCommit(repoRoot, [specRoot], resolver.commit)
  return concatenateFiles(files, (f) => resolver.readFile(f, 'utf8'), specRoot)
}

/**
 * The clauses that differ between two versions of the specification root.
 * @param {object} opts
 * @param {string} opts.repoRoot
 * @param {string} opts.specRoot - Absolute path of the specification root.
 * @param {string} opts.base - Git ref of the base (e.g. the merge-base with the target release).
 * @param {string|null} [opts.revision] - Git ref of the CR version; null/'local' = working copy.
 * @returns {string[]} e.g. ['5.3', '6.1.2']
 */
function computeClausesAffected({ repoRoot, specRoot, base, revision = null }) {
  return changedClauses([specContent(repoRoot, specRoot, base), specContent(repoRoot, specRoot, revision)], { specRoot })
}

/**
 * specContent() with asynchronous git calls (does not block the VS Code extension host):
 * a commit is read with two git processes (ls-tree, cat-file --batch), without unpacking it.
 * @param {string} repoRoot
 * @param {string} specRoot
 * @param {string|null} commit - Git ref, or null/''/'local' for the working copy.
 * @param {(file: string) => string} [readLocal] - Reader for the working copy (default: from disk).
 * @returns {Promise<string>}
 */
async function specContentAsync(repoRoot, specRoot, commit, readLocal) {
  const path = require('path')
  if (!commit || commit === 'local') {
    return concatenateFiles(collectFiles([specRoot]), readLocal || ((f) => fs.readFileSync(f, 'utf8')), specRoot)
  }
  const { git } = require('./gitHelpers')
  const { isSpecFile } = require('./specFiles')
  if (typeof commit !== 'string' || commit.startsWith('-')) throw new Error(`Invalid git reference: ${commit}`)
  const rel = path.relative(repoRoot, specRoot).replace(/\\/g, '/')
  const listing = await git(repoRoot, ['ls-tree', '-r', '--name-only', commit, '--', rel ? rel + '/' : '.'])
  const names = listing.split('\n').filter(Boolean).filter(isSpecFile).sort()
  const texts = new Map()
  if (names.length) {
    // cat-file --batch: "<hash> blob <size>\n<content>\n" per object
    const out = await git(repoRoot, ['cat-file', '--batch'], { input: names.map(n => `${commit}:${n}`).join('\n') + '\n', encoding: 'buffer' })
    let pos = 0
    for (const name of names) {
      const eol = out.indexOf(0x0a, pos)
      const header = out.toString('utf8', pos, eol)
      const size = parseInt(header.split(' ')[2], 10)
      if (/ missing$/.test(header) || !Number.isFinite(size)) { pos = eol + 1; continue }
      texts.set(name, out.toString('utf8', eol + 1, eol + 1 + size))
      pos = eol + 1 + size + 1
    }
  }
  const files = names.filter(n => texts.has(n)).map(n => path.join(repoRoot, n))
  const relOf = (f) => path.relative(repoRoot, f).replace(/\\/g, '/')
  return concatenateFiles(files, (f) => texts.get(relOf(f)) || '', specRoot)
}

/**
 * computeClausesAffected() with asynchronous git calls (see specContentAsync).
 * @param {object} opts - See computeClausesAffected(); `readLocal`: reader for the working copy.
 * @returns {Promise<string[]>}
 */
async function computeClausesAffectedAsync({ repoRoot, specRoot, base, revision = null, readLocal }) {
  const [a, b] = await Promise.all([
    specContentAsync(repoRoot, specRoot, base),
    specContentAsync(repoRoot, specRoot, revision, readLocal),
  ])
  return changedClauses([a, b], { specRoot })
}

/**
 * CR meta data with the computed "Clauses affected" (a copy; the field of the file is
 * replaced). Used only for rendering the cover page, after the validation.
 * @param {object} crData
 * @param {string[]|null} clauses - null: not computed (keeps the value of the file, e.g. of an approved CR).
 * @returns {object}
 */
function withClausesAffected(crData, clauses) {
  if (!crData || !Array.isArray(clauses)) return crData
  return Object.assign({}, crData, { 'Clauses affected': clauses })
}

module.exports = { computeClausesAffected, computeClausesAffectedAsync, withClausesAffected, specContent, specContentAsync }
