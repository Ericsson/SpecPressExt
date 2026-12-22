/**
 * Shared CLI utilities used by all export scripts (HTML and DOCX).
 *
 * Contains functions that interact with the console and may call
 * process.exit() on failure. Pure library logic lives in lib/md2html/
 * and lib/md2docx/.
 */
const fs = require('fs')
const path = require('path')

// ---------------------------------------------------------------------------
// Browser detection
// ---------------------------------------------------------------------------

/**
 * Checks for a Chromium-based browser and prints a warning if none is found.
 * Mermaid diagrams require Chrome/Edge for rendering.
 * @returns {boolean} true if a browser was found.
 */
function checkBrowser() {
  const { findBrowser } = require('../common/mermaidRenderer')
  if (!findBrowser()) {
    console.warn('Warning: No Chromium-based browser found. Mermaid diagrams will not be rendered.')
    console.warn('  Install Chrome/Chromium or set the CHROME_BIN environment variable.')
    return false
  }
  return true
}

/**
 * Checks for the msc-gen executable and prints a warning if not found.
 * MSC-Gen diagrams require msc-gen to be installed.
 * @returns {boolean} true if msc-gen was found.
 */
function checkMscgen() {
  const { findMscgen } = require('../common/mscgenRenderer')
  if (!findMscgen()) {
    console.warn('Warning: msc-gen not found. MSC-Gen diagrams will not be rendered.')
    console.warn('  Install msc-gen from: https://gitlab.com/msc-generator/msc-generator/#download-and-install')
    return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Cover page / front page loading
// ---------------------------------------------------------------------------

/**
 * Loads CR cover page data from a JSON file.
 * @param {string} crCoverPageDataFile - Path to the CR JSON file.
 * @param {object} [opts]
 * @param {boolean} [opts.strict=true] - If true, exit on validation failure. If false, log and return null;
 *   in lenient mode a schema-conformant CR that merely lacks CR and/or TDoc Number is still returned (with a warning).
 * @returns {object|null} Validated CR data, or null on failure.
 */
function loadCrCoverPage(crCoverPageDataFile, opts = {}) {
  const strict = opts.strict !== false
  if (!crCoverPageDataFile || !fs.existsSync(crCoverPageDataFile)) {
    if (strict && crCoverPageDataFile) {
      console.error(`Warning: CR cover page file not found: ${crCoverPageDataFile}`)
    }
    return null
  }
  const { loadCRCoverPageData } = require('../common/crCoverPageLoader')
  try {
    const result = loadCRCoverPageData(crCoverPageDataFile)
    if (result.valid) return result.data
    if (!strict && result.incompleteOnly) {
      // Schema-conformant draft with missing CR and/or TDoc Number: render it anyway.
      console.error(`Warning: CR cover page is incomplete (rendered as draft): ${result.errors.join(', ')}`)
      return result.data
    }
    if (strict) {
      console.error('CR cover page validation failed:')
      result.errors.forEach(err => console.error(`  - ${err}`))
      process.exit(1)
    } else {
      console.error(`Warning: CR cover page not loaded: ${result.errors.join(', ')}`)
      return null
    }
  } catch (e) {
    if (strict) { console.error(`Failed to load CR cover page data: ${e.message}`); process.exit(1) }
    return null
  }
}

/**
 * Loads front page data from a JSON file.
 * @param {string} frontPageDataFile - Path to front page JSON file.
 * @param {object} [opts]
 * @param {boolean} [opts.strict=true] - If true, exit on error. If false, return null.
 * @returns {object|null} Front page JSON data object, or null on failure.
 */
function loadFrontPage(frontPageDataFile, opts = {}) {
  const strict = opts.strict !== false
  if (!frontPageDataFile || !fs.existsSync(frontPageDataFile)) return null
  try {
    return JSON.parse(fs.readFileSync(frontPageDataFile, 'utf8'))
  } catch (e) {
    if (strict) { console.error(`Failed to load front page data: ${e.message}`); process.exit(1) }
    return null
  }
}

/**
 * Loads CSS from a user-specified file or falls back to the specpress default.
 * @param {string|null} cssFile
 * @returns {string}
 */
function loadCss(cssFile) {
  if (cssFile && fs.existsSync(cssFile)) return fs.readFileSync(cssFile, 'utf8')
  const defaultPath = path.join(__dirname, '../css/3gpp.css')
  return fs.existsSync(defaultPath) ? fs.readFileSync(defaultPath, 'utf8') : ''
}

// ---------------------------------------------------------------------------
// Derived CR fields: Clauses affected, Current version, Date, Specification
// ---------------------------------------------------------------------------

/**
 * Sets the derived fields of the CR cover page data:
 * - "Current version": the latest version tag of the CR's release (see lib/common/crVersion.js);
 * - "Clauses affected": the clauses that differ between `base` and `revision` of the
 *   specification root (see lib/common/crClauses.js); only with a base;
 * - "Date" (only if the file has none): the date of the last commit (`revision`, else HEAD);
 * - "Specification": from SPEC_NUMBER of the front page data (see lib/common/crSpecification.js);
 *   only with `frontPageData`.
 * Fields that cannot be derived (no git, no tag, no base, no front page data) keep the value of the file.
 * @param {object|null} crData
 * @param {object} opts
 * @param {string} opts.specRoot - Absolute path of the specification root.
 * @param {string|null} [opts.base] - Git ref of the base ('local' or empty: no clauses).
 * @param {string|null} [opts.revision] - Git ref of the CR version ('local' or empty: working copy).
 * @param {string|null} [opts.frontPageData] - Path of the front page data JSON file.
 * @returns {object|null}
 */
function addDerivedCRFields(crData, { specRoot, base = null, revision = null, frontPageData = null }) {
  if (!crData || !specRoot) return crData
  let out = crData
  if (frontPageData) {
    const { specificationFromFile, withSpecification } = require('../common/crSpecification')
    const spec = specificationFromFile(frontPageData)
    if (spec) { console.log(`Specification: ${spec} (front page data)`); out = withSpecification(out, spec) }
    else console.warn(`WARNING: No specification number in SPEC_NUMBER of ${frontPageData}.`)
  }
  const { getRepoRoot } = require('../common/gitHelpers')
  let repoRoot
  try { repoRoot = getRepoRoot(specRoot) } catch (e) { return out }
  try {
    const { deriveCurrentVersion, withCurrentVersion } = require('../common/crVersion')
    const derived = deriveCurrentVersion(repoRoot, crData.Release)
    if (derived) {
      console.log(`Current version: ${derived.version} (latest version on ${derived.branch}, tag ${derived.tag})`)
      out = withCurrentVersion(out, derived.version)
    } else {
      console.warn('WARNING: Current version could not be derived (no version tag on the release branches or main).')
    }
  } catch (e) {
    console.warn(`WARNING: Current version could not be derived: ${e.message}`)
  }
  if (base && base !== 'local') {
    try {
      const { computeClausesAffected, withClausesAffected } = require('../common/crClauses')
      const clauses = computeClausesAffected({ repoRoot, specRoot, base, revision: revision === 'local' ? null : revision })
      console.log(`Clauses affected (changes against ${base}): ${clauses.join(', ') || '(none)'}`)
      out = withClausesAffected(out, clauses)
    } catch (e) {
      console.warn(`WARNING: Clauses affected could not be computed: ${e.message}`)
    }
  }
  if (!out.Date || !String(out.Date).trim()) {
    const { commitDateSync, withDate } = require('../common/crDate')
    const date = commitDateSync(repoRoot, revision && revision !== 'local' ? revision : 'HEAD')
    if (date) { console.log(`Date: ${date} (last commit)`); out = withDate(out, date) }
  }
  return out
}

/**
 * Sets the derived fields of the specification front page (RELEASE, VERSION, DATE; see
 * lib/common/frontPageFields.js), "??" where they cannot be derived.
 * @param {object|null} frontPage - Front page data (null: nothing to do).
 * @param {object} opts
 * @param {string} opts.specRoot - Absolute path of the specification root.
 * @param {string|null} [opts.revision] - Exported commit/ref ('local' or empty: the working copy).
 * @param {string|null} [opts.branch] - Branch of the exported version (CI: CI_COMMIT_BRANCH).
 * @returns {Promise<object|null>}
 */
async function addDerivedFrontPageFields(frontPage, { specRoot, revision = null, branch = null }) {
  if (!frontPage) return frontPage
  const { deriveFrontPageFields, withFrontPageFields } = require('../common/frontPageFields')
  const { getRepoRoot } = require('../common/gitHelpers')
  let repoRoot = null
  try { repoRoot = getRepoRoot(specRoot) } catch (e) { /* no git: "??" */ }
  let derived = null
  try {
    derived = await deriveFrontPageFields({ repoRoot, revision: revision && revision !== 'local' ? revision : null, branch: branch || null })
  } catch (e) {
    console.warn(`WARNING: Front page fields could not be derived: ${e.message}`)
  }
  const out = withFrontPageFields(frontPage, derived)
  console.log(`Front page: ${out.RELEASE}, ${out.VERSION}, ${out.DATE}${derived && derived.branch ? ` (${derived.branch})` : ''}`)
  return out
}

module.exports = { checkBrowser, checkMscgen, loadCrCoverPage, loadFrontPage, loadCss, addDerivedCRFields, addDerivedFrontPageFields }
