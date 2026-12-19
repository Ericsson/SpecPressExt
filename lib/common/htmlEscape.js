/**
 * HTML escaping for values inserted into generated HTML (element content and quoted
 * attribute values). Use it for every value that is not rendered markdown.
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * Escapes `& < > " '`. null and undefined give an empty string; other values are
 * converted with String().
 * @param {*} value
 * @returns {string}
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/[&<>"']/g, c => HTML_ESCAPES[c])
}

module.exports = { escapeHtml }
