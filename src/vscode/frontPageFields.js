/**
 * Specification front page with the fields SpecPress derives from git (RELEASE, VERSION,
 * DATE; see lib/common/frontPageFields.js) for the previews and exports of the extension.
 *
 * - Exports and the multi-page preview: derived for the shown version (withDerivedFrontPage).
 * - Live preview (rendered synchronously): the values last derived for the working copy,
 *   updated in the background at most every few seconds (withLatestFrontPage,
 *   updateLatestFrontPage); "??" until the first result.
 */
const { getRepoRoot, deriveFrontPageFields, withFrontPageFields } = require('../../lib')
const { logger } = require('./logger')

const REFRESH_MS = 5000

/** Repository root of a specification root, or null (no git). */
function repoOf(specRoot) {
  try { return specRoot ? getRepoRoot(specRoot) : null } catch (e) { return null }
}

/**
 * Front page data with the derived fields of a version.
 * @param {object|null} frontPage
 * @param {{repoRoot?: string|null, specRoot?: string, revision?: string|null}} opts - revision:
 *   the shown commit; null/'local': the working copy.
 * @returns {Promise<object|null>}
 */
async function withDerivedFrontPage(frontPage, { repoRoot = null, specRoot = null, revision = null } = {}) {
  if (!frontPage) return frontPage
  let derived = null
  try {
    derived = await deriveFrontPageFields({ repoRoot: repoRoot || repoOf(specRoot), revision: revision && revision !== 'local' ? revision : null })
  } catch (e) {
    logger.log('Front page fields could not be derived: ' + e.message)
  }
  return withFrontPageFields(frontPage, derived)
}

// ── Live preview: the last result for the working copy, updated in the background ──

/** specRoot → { derived, at } */
const latest = new Map()
const pending = new Set()

/** Front page data with the fields last derived for this specification root (working copy). */
function withLatestFrontPage(frontPage, specRoot) {
  if (!frontPage) return frontPage
  const entry = latest.get(specRoot)
  return withFrontPageFields(frontPage, entry ? entry.derived : null)
}

/**
 * Derives the fields of the working copy in the background (after the current render), at
 * most every REFRESH_MS.
 * @param {string} specRoot
 * @param {() => void} [onChange] - Called when the result differs from the last one.
 */
function updateLatestFrontPage(specRoot, onChange) {
  if (!specRoot || pending.has(specRoot)) return
  const entry = latest.get(specRoot)
  if (entry && Date.now() - entry.at < REFRESH_MS) return
  pending.add(specRoot)
  setTimeout(async () => {
    try {
      const derived = await deriveFrontPageFields({ repoRoot: repoOf(specRoot) })
      const changed = !entry || JSON.stringify(entry.derived) !== JSON.stringify(derived)
      latest.set(specRoot, { derived, at: Date.now() })
      if (changed && onChange) onChange()
    } catch (e) {
      logger.log('Front page fields could not be derived: ' + e.message)
    } finally {
      pending.delete(specRoot)
    }
  }, 0)
}

/** Derive again on the next render (e.g. after a branch switch or a commit). */
function invalidateLatestFrontPage() {
  latest.clear()
}

module.exports = { withDerivedFrontPage, withLatestFrontPage, updateLatestFrontPage, invalidateLatestFrontPage }
