/**
 * Change history of a specification: the approved CRs (history/CR####.json) as table
 * rows, shared by the HTML and DOCX renderers of the {ChangeHistory} placeholder.
 */
const fs = require('fs')
const { collectApprovedCRs } = require('./crCoverPageDetector')
const { formatCRNumber, formatList } = require('./crCoverPageLoader')

/** Column headers of the change history table */
const CR_HISTORY_HEADERS = ['CR', 'Rev', 'Cat', 'Title', 'Clauses affected', 'Source']

/**
 * Loads and parses all approved CR JSON files from the history folder.
 * Returns them sorted by CR number; invalid files are skipped.
 *
 * @param {string} specRoot - Path to specification root folder
 * @returns {object[]} - Array of parsed CR data objects
 */
function loadApprovedCRs(specRoot) {
  const crs = []
  for (const p of collectApprovedCRs(specRoot)) {
    try {
      crs.push(JSON.parse(fs.readFileSync(p, 'utf8')))
    } catch (e) { /* skip invalid files */ }
  }
  crs.sort((a, b) => (a.CR || 0) - (b.CR || 0))
  return crs
}

/**
 * The rows of the change history table (plain text, one value per column of
 * CR_HISTORY_HEADERS), or an empty array if there are no approved CRs.
 *
 * @param {string} specRoot
 * @returns {string[][]}
 */
function crHistoryRows(specRoot) {
  return loadApprovedCRs(specRoot).map(cr => [
    formatCRNumber(cr.CR),
    cr.rev ? String(cr.rev) : '-',
    String(cr.Category || ''),
    String(cr.Title || ''),
    formatList(cr['Clauses affected']) || '',
    formatList(cr['Source to WG']) || formatList(cr['Source to TSG']) || '',
  ])
}

module.exports = { CR_HISTORY_HEADERS, loadApprovedCRs, crHistoryRows }
