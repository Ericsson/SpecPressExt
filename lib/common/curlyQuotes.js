/**
 * Curly (typographic) quotation marks in the markdown source of a specification. 3GPP
 * specifications use only the straight " and '. The renderers already straighten quotes in
 * the HTML/DOCX output (markdownExtensions.js, with the table below); this finds them in the
 * source so that the editor can mark and replace them (VS Code: src/vscode/curlyQuotes.js).
 *
 * Quotes in fenced code blocks (``` or ~~~) and inline code spans are ignored.
 * No dependencies (also for a lightweight CI check).
 */

/** Curly/typographic quotation marks and their straight replacements. */
const CURLY_QUOTES = {
  '\u201C': '"', // “ left double
  '\u201D': '"', // ” right double
  '\u201E': '"', // „ double low-9
  '\u201F': '"', // ‟ double high-reversed-9
  '\u2018': "'", // ‘ left single
  '\u2019': "'", // ’ right single / apostrophe
  '\u201A': "'", // ‚ single low-9
  '\u201B': "'", // ‛ single high-reversed-9
}

const CURLY_RE = /[\u201C\u201D\u201E\u201F\u2018\u2019\u201A\u201B]/g
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/

/**
 * @param {string} text - Markdown source.
 * @returns {{line: number, column: number, char: string, replacement: string}[]} 0-based
 *   line and column of each curly quote outside code, with its straight replacement.
 */
function findCurlyQuotes(text) {
  const found = []
  let fence = null
  String(text || '').split(/\r?\n/).forEach((line, index) => {
    const m = line.match(FENCE_RE)
    if (m) {
      if (!fence) fence = m[1][0]
      else if (m[1][0] === fence) fence = null
      return
    }
    if (fence) return
    // Inline code spans are blanked out (same length, so the columns stay)
    const outside = line.replace(/(`+)[\s\S]*?\1/g, (s) => ' '.repeat(s.length))
    for (const q of outside.matchAll(CURLY_RE)) {
      found.push({ line: index, column: q.index, char: q[0], replacement: CURLY_QUOTES[q[0]] })
    }
  })
  return found
}

/**
 * The text with all curly quotes outside code replaced by straight ones.
 * @param {string} text
 * @returns {string}
 */
function replaceCurlyQuotes(text) {
  const found = findCurlyQuotes(text)
  if (!found.length) return text
  const lines = String(text).split(/(\r?\n)/) // keeps the line endings (odd indices)
  for (const f of found) {
    const i = f.line * 2
    lines[i] = lines[i].slice(0, f.column) + f.replacement + lines[i].slice(f.column + 1)
  }
  return lines.join('')
}

module.exports = { findCurlyQuotes, replaceCurlyQuotes, CURLY_QUOTES }
