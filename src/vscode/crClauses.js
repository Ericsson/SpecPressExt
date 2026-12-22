/**
 * Fields of the CR cover page that specpress derives instead of the authors:
 *
 * - "Clauses affected" (computeClausesAffected): the clauses that differ between the branch
 *   point of the CR branch with its target release and the CR's version (an exported
 *   version or the working copy). Target release: the "Release" field, else the release of
 *   "Current version", else main; its branch point is the merge-base with that branch (as
 *   in the CI template, also after merging the release into the CR branch).
 * - "Current version" (deriveCurrentVersion): the latest version tag of Rel-<Release>, else
 *   of an earlier release branch, else of main.
 * - "Date" (only if the file has none): the date of the last commit of the CR's version (the
 *   exported revision, else HEAD).
 * - "Specification": the number in SPEC_NUMBER of the front page data (specpress.frontPageData)
 *   of the CR's version (the exported revision, else the working copy).
 *
 * Results for the working copy are cached until a specification file is saved (previews).
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { git, computeClausesAffectedAsync, withClausesAffected, deriveCurrentVersionAsync, withCurrentVersion, withDate, specificationOf, withSpecification } = require('../../lib')
const { listBranches, branchForRelease, versionOfTag, MAIN_RE } = require('./gitBranches')
const { logger } = require('./logger')

/** specRoot|base|revision → clauses (working copy entries are dropped on saves) */
const cache = new Map()
/** Increased on every save of a specification file (see invalidate) */
let generation = 0

/** Drops the cached results for the working copy (a specification file was saved). */
function invalidate() {
  generation++
}

/**
 * Target branch of a CR: the branch of its release, else main.
 * @returns {Promise<{name: string, hash: string}|null>}
 */
async function targetBranch(repoRoot, crData) {
  const branches = await listBranches(repoRoot)
  const names = branches.protected.map(b => b.name)
  const release = crData && crData.Release !== undefined && String(crData.Release).trim() !== ''
    ? crData.Release
    : (versionOfTag(String((crData && crData['Current version']) || '')) || [])[0]
  const name = (release !== undefined && branchForRelease(release, names)) || names.find(n => MAIN_RE.test(n)) || null
  const b = name ? branches.protected.find(p => p.name === name) : null
  return b ? { name: b.name, hash: b.hash } : null
}

/**
 * The clauses changed by the CR, or null if they cannot be computed (no git, no target
 * branch, git error; the cover page then shows the value of the file, if any).
 * @param {object} crData - CR meta data.
 * @param {object} opts
 * @param {string|null} opts.repoRoot
 * @param {string} opts.specRoot - Absolute path of the specification root.
 * @param {string|null} [opts.revision] - Commit of the CR version; null = working copy.
 * @returns {Promise<string[]|null>}
 */
async function clausesAffected(crData, { repoRoot, specRoot, revision = null }) {
  if (!crData || !repoRoot || !specRoot) return null
  try {
    const target = await targetBranch(repoRoot, crData)
    if (!target) return null
    const base = (await git(repoRoot, ['merge-base', revision || 'HEAD', target.hash])).trim()
    if (!base) return null
    const key = `${specRoot}|${base}|${revision || `local@${generation}`}`
    if (!cache.has(key)) {
      if (cache.size > 20) cache.clear()
      // A promise: concurrent requests share one computation (dropped again if it fails)
      const p = computeClausesAffectedAsync({ repoRoot, specRoot, base, revision })
      p.catch(() => cache.delete(key))
      cache.set(key, p)
    }
    return await cache.get(key)
  } catch (e) {
    logger.log('Clauses affected could not be computed: ' + e.message)
    return null
  }
}

/** The current version of the CR's release, or null (no git, no branch, no version tag). */
async function currentVersion(crData, repoRoot) {
  if (!crData || !repoRoot) return null
  try {
    const derived = await deriveCurrentVersionAsync(repoRoot, crData.Release)
    return derived ? derived.version : null
  } catch (e) {
    logger.log('Current version could not be derived: ' + e.message)
    return null
  }
}

/** Date (YYYY-MM-DD) of the last commit of the CR's version (revision, else HEAD), or null. */
async function commitDate(repoRoot, revision = null) {
  if (!repoRoot) return null
  try {
    const iso = (await git(repoRoot, ['show', '-s', '--format=%cI', `${revision || 'HEAD'}^{commit}`])).trim()
    return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null
  } catch (e) {
    return null
  }
}

/** Absolute path of the front page data file (specpress.frontPageData), or null. */
function frontPageFile() {
  try {
    const cfg = vscode.workspace.getConfiguration('specpress')
    const file = cfg.get('frontPageData', '') || cfg.get('coverPageData', '')
    const folders = vscode.workspace.workspaceFolders
    if (!file) return null
    if (path.isAbsolute(file)) return file
    return folders && folders.length ? path.join(folders[0].uri.fsPath, file) : null
  } catch (e) {
    return null
  }
}

/**
 * "Specification" of the CR: the number in SPEC_NUMBER of the front page data of the CR's
 * version (revision: that commit, falling back to the working copy; null: the working copy).
 * @returns {Promise<string|null>}
 */
async function specification(repoRoot, revision = null) {
  const file = frontPageFile()
  if (!file) return null
  let text = null
  if (revision && repoRoot) {
    const rel = path.relative(repoRoot, file).replace(/\\/g, '/')
    if (!rel.startsWith('..')) text = await git(repoRoot, ['show', `${revision}:${rel}`]).catch(() => null)
  }
  if (text === null) {
    try { text = fs.readFileSync(file, 'utf8') } catch (e) { return null }
  }
  try { return specificationOf(JSON.parse(text)) } catch (e) { return null }
}

/** CR meta data with the derived fields applied (values that could not be derived stay as in the file). */
function applyDerived(crData, derived) {
  if (!derived) return crData
  return withSpecification(withDate(withCurrentVersion(withClausesAffected(crData, derived.clauses), derived.currentVersion), derived.date), derived.specification)
}

/**
 * CR meta data with the derived "Clauses affected", "Current version", "Date" and
 * "Specification" (for rendering the cover page).
 * @param {object} crData
 * @param {object} opts - See clausesAffected().
 * @returns {Promise<object>}
 */
async function withDerivedCRFields(crData, opts) {
  if (!crData) return crData
  return applyDerived(crData, {
    clauses: await clausesAffected(crData, opts),
    currentVersion: await currentVersion(crData, opts.repoRoot),
    date: await commitDate(opts.repoRoot, opts.revision),
    specification: await specification(opts.repoRoot, opts.revision),
  })
}

// ── Previews (rendered synchronously): the last result, updated in the background ──

/** specRoot → { clauses, currentVersion, date } of the working copy, as last derived */
const latest = new Map()
const pending = new Set()

/** CR meta data with the fields last derived for this specification root (working copy). */
function withLatestDerived(crData, specRoot) {
  return applyDerived(crData, latest.get(specRoot))
}

/**
 * Derives the fields for the working copy in the background (after the current render).
 * @param {object} crData
 * @param {{repoRoot: string|null, specRoot: string}} opts
 * @param {() => void} [onChange] - Called when the result differs from the last one.
 */
function updateLatestDerived(crData, opts, onChange) {
  const specRoot = opts && opts.specRoot
  if (!crData || !specRoot || pending.has(specRoot)) return
  pending.add(specRoot)
  setTimeout(async () => {
    try {
      const derived = {
        clauses: await clausesAffected(crData, { repoRoot: opts.repoRoot, specRoot }),
        currentVersion: await currentVersion(crData, opts.repoRoot),
        date: await commitDate(opts.repoRoot),
        specification: await specification(opts.repoRoot),
      }
      const changed = JSON.stringify(latest.get(specRoot)) !== JSON.stringify(derived)
      latest.set(specRoot, derived)
      if (changed && onChange) onChange()
    } finally {
      pending.delete(specRoot)
    }
  }, 0)
}

module.exports = { clausesAffected, currentVersion, commitDate, specification, withDerivedCRFields, invalidate, withLatestDerived, updateLatestDerived }
