/**
 * Markdown in the long text fields of the CR cover page ("Reason for change", "Summary of
 * change", "Consequences if not approved", "Other comments").
 *
 * The JSON strings may contain line breaks ("\n") and markdown: paragraphs (blank line),
 * line breaks (single "\n"), **bold**, *italic*, `code`, bullet and numbered lists and
 * tables. Raw HTML is not interpreted (shown as text).
 */
const MarkdownIt = require('markdown-it')

/** Long text fields of the CR cover page that are rendered as markdown. */
const CR_MARKDOWN_FIELDS = ['Reason for change', 'Summary of change', 'Consequences if not approved', 'Other comments']

let md = null
/** markdown-it instance for the CR fields: no raw HTML, single newlines are line breaks. */
function crMarkdownIt() {
  if (!md) md = new MarkdownIt({ html: false, breaks: true, linkify: false, typographer: false })
  return md
}

/** Text of a field value (strings; arrays of strings are joined by line breaks). */
function fieldText(value) {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.map(String).join('\n')
  return String(value)
}

/** Compact styles for markdown inside the cells of the CR cover page (HTML). */
const CR_MARKDOWN_CSS = `<style>
.cr-md p { margin: 0 0 4pt 0; }
.cr-md > :last-child { margin-bottom: 0; }
.cr-md ul, .cr-md ol { margin: 0 0 4pt 0; padding-left: 16pt; }
.cr-md table { border-collapse: collapse; margin: 2pt 0 4pt 0; width: auto; }
.cr-md th, .cr-md td { border: 1px solid #000; padding: 1pt 4pt; background: transparent; font-size: inherit; }
.cr-md code { font-family: 'Courier New', monospace; }
</style>`

/**
 * Renders a CR field as HTML (block content for a table cell).
 * @param {*} value
 * @returns {string} '' for an empty value
 */
function crMarkdownToHtml(value) {
  const text = fieldText(value).replace(/\r\n/g, '\n').trim()
  if (!text) return ''
  return `<div class="cr-md">${crMarkdownIt().render(text).trim()}</div>`
}

module.exports = { CR_MARKDOWN_FIELDS, CR_MARKDOWN_CSS, crMarkdownIt, crMarkdownToHtml, fieldText }
