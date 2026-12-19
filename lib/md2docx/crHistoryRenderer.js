const {
  Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  BorderStyle
} = require('docx')
const { CR_HISTORY_HEADERS, loadApprovedCRs, crHistoryRows } = require('../common/crHistory')
const { renderCRHistoryTableHTML } = require('../md2html/crHistoryRenderer')

const BORDER = { style: BorderStyle.SINGLE, size: 1, color: '000000' }

/**
 * Renders the CR history table as DOCX elements (table only, no heading).
 * Place a {ChangeHistory} placeholder in your markdown to insert this table.
 * Returns an empty array if no approved CRs exist.
 *
 * @param {string} specRoot - Path to specification root folder
 * @returns {Object[]} - Array of docx Table elements
 */
function renderCRHistoryTableDOCX(specRoot) {
  const crRows = crHistoryRows(specRoot)
  if (crRows.length === 0) return []

  const headerCells = CR_HISTORY_HEADERS.map(text =>
    new TableCell({
      children: [new Paragraph({ children: [new TextRun({ text, bold: true })], style: 'TAH' })],
      borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER }
    })
  )

  const rows = [new TableRow({ children: headerCells })]

  for (const row of crRows) {
    rows.push(new TableRow({ children: row.map(textCell) }))
  }

  return [new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE }
  })]
}

function textCell(text) {
  return new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text })], style: 'TAL' })],
    borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER }
  })
}

// loadApprovedCRs and the HTML renderer are re-exported for existing imports
module.exports = { loadApprovedCRs, renderCRHistoryTableDOCX, renderCRHistoryTableHTML }
