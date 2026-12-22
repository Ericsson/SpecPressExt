/**
 * "Specification" of the CR cover page: not written by the authors into CRxxxx.json, but
 * taken from SPEC_NUMBER of the specification's front page data (specFrontPage.json), e.g.
 * "TS 38.331" → "38.331", "TR 38.101-1" → "38.101-1". The finalize-cr CI job writes it into
 * the approved CR (CR####.json, see lib/cli/cr-fields.js).
 */
const fs = require('fs')

const SPEC_NUMBER_RE = /\b(\d{2}\.\d{3}(?:-\d)?)\b/

/**
 * The specification number of front page data.
 * @param {object|null} frontPage - Parsed front page data.
 * @returns {string|null} e.g. "38.331"; null if SPEC_NUMBER has no number (e.g. "TS xx.xxx").
 */
function specificationOf(frontPage) {
  const m = String((frontPage && frontPage.SPEC_NUMBER) || '').match(SPEC_NUMBER_RE)
  return m ? m[1] : null
}

/**
 * The specification number from a front page data file.
 * @param {string|null} file - Path of the front page data JSON file.
 * @returns {string|null} null if the file is missing, unreadable or has no number.
 */
function specificationFromFile(file) {
  if (!file) return null
  try {
    return specificationOf(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (e) {
    return null
  }
}

/**
 * CR meta data with the derived "Specification" (a copy, for rendering the cover page).
 * @param {object} crData
 * @param {string|null} specification - null: not derived (keeps the value of the file).
 */
function withSpecification(crData, specification) {
  if (!crData || !specification) return crData
  return Object.assign({}, crData, { Specification: specification })
}

module.exports = { specificationOf, specificationFromFile, withSpecification }
