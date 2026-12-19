const { CR_HISTORY_HEADERS, crHistoryRows } = require('../common/crHistory')
const { escapeHtml } = require('../common/htmlEscape')

/**
 * Renders the CR history table as HTML (table only, no heading).
 * Place a {ChangeHistory} placeholder in your markdown to insert this table.
 * Returns an empty string if no approved CRs exist.
 *
 * @param {string} specRoot - Path to specification root folder
 * @returns {string} - HTML string
 */
function renderCRHistoryTableHTML(specRoot) {
  const rows = crHistoryRows(specRoot)
  if (rows.length === 0) return ''

  const body = rows.map(row => `    <tr>
${row.map(value => `      <td>${escapeHtml(value)}</td>`).join('\n')}
    </tr>`).join('\n')

  return `<table class="spec-table">
  <thead>
    <tr>
      ${CR_HISTORY_HEADERS.map(h => `<th>${h}</th>`).join('')}
    </tr>
  </thead>
  <tbody>
${body}
  </tbody>
</table>\n`
}

module.exports = { renderCRHistoryTableHTML }
