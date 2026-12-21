/**
 * "Date" of a CR: optional in the CR meta data. If the file has none, it is the date of the
 * last commit of the CR branch (the commit's own time zone, YYYY-MM-DD).
 */
const { gitSync } = require('./gitHelpers')

/**
 * Date of a commit (committer date, in the commit's time zone).
 * @param {string} repoRoot
 * @param {string} [ref='HEAD']
 * @returns {string|null} YYYY-MM-DD, or null (no git, unknown ref).
 */
function commitDateSync(repoRoot, ref = 'HEAD') {
  if (!repoRoot) return null
  try {
    const iso = gitSync(repoRoot, ['show', '-s', '--format=%cI', `${ref}^{commit}`]).trim()
    return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null
  } catch (e) {
    return null
  }
}

/**
 * CR meta data with the derived "Date" (a copy, for rendering the cover page). A date
 * given in the file is kept.
 * @param {object} crData
 * @param {string|null} date - null: not derived.
 */
function withDate(crData, date) {
  if (!crData || !date || (crData.Date !== undefined && String(crData.Date).trim() !== '')) return crData
  return Object.assign({}, crData, { Date: date })
}

module.exports = { commitDateSync, withDate }
