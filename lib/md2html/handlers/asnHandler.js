/**
 * Extracts the first identifier (word) from ASN.1 source text, which is
 * typically the module name (e.g. "NR-RRC-Definitions"). Skips blank
 * lines, line comments (--), and text inside block comments.
 *
 * @param {string} content - Raw ASN.1 source text.
 * @returns {string|null} The first identifier, or null if none found.
 */
function extractFirstAsnWord(content) {
  const lines = content.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('--')) continue;
    const blockCommentStart = trimmed.indexOf('/*');
    const textBeforeComment = blockCommentStart !== -1 ? trimmed.substring(0, blockCommentStart) : trimmed;
    const match = textBeforeComment.match(/\b([a-zA-Z][a-zA-Z0-9-]*)\b/);
    if (match) return match[1];
  }
  return null;
}

/**
 * Extracts leading comment lines from the top of an ASN.1 file.
 *
 * Collects consecutive line comments (-- ...) and block comments
 * (/* ... *\/), stopping at the first non-comment, non-blank line.
 * Returns both the collected comment strings and the remaining
 * ASN.1 content after the comments.
 *
 * @param {string} content - Raw ASN.1 source text.
 * @returns {{ comments: string[], remainingContent: string }}
 *   comments — array of extracted comment text strings (without markers).
 *   remainingContent — the ASN.1 source after the leading comments.
 */
function extractAsnLeadingComments(content) {
  const lines = content.split('\n');
  const comments = [];
  let i = 0;
  let inBlockComment = false;
  let blockCommentText = [];

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed && !inBlockComment) {
      i++;
      continue;
    }

    if (inBlockComment) {
      const endIdx = lines[i].indexOf('*/');
      if (endIdx !== -1) {
        blockCommentText.push(lines[i].substring(0, endIdx).trim());
        comments.push(blockCommentText.filter(t => t).join(' '));
        blockCommentText = [];
        inBlockComment = false;
      } else {
        blockCommentText.push(lines[i].trim());
      }
      i++;
    } else if (trimmed.startsWith('/*')) {
      const endIdx = lines[i].indexOf('*/');
      if (endIdx !== -1) {
        const commentContent = lines[i].substring(lines[i].indexOf('/*') + 2, endIdx).trim();
        if (commentContent) comments.push(commentContent);
      } else {
        blockCommentText.push(lines[i].substring(lines[i].indexOf('/*') + 2).trim());
        inBlockComment = true;
      }
      i++;
    } else if (trimmed.startsWith('--')) {
      comments.push(trimmed.substring(2).trim());
      i++;
    } else {
      break;
    }
  }

  const remainingContent = lines.slice(i).join('\n');
  return { comments, remainingContent };
}

/**
 * Wraps each line of highlighted ASN.1 HTML in a <span> with a hanging
 * indent class based on the leading whitespace. Indentation is measured
 * in multiples of 4 spaces, capped at level 6.
 *
 * @param {string} html - Already-highlighted ASN.1 HTML string.
 * @returns {string} HTML with each line wrapped in a hang-class span.
 */
function applyHangingIndent(html) {
  return html.split('\n').map(line => {
    if (!line) return line
    const leadingSpaces = line.match(/^( *)/)[1].length
    const level = Math.min(Math.floor(leadingSpaces / 4), 6)
    return `<span class="hang${level}">${line.substring(leadingSpaces)}</span>`
  }).join('\n')
}

/**
 * Renders inline markdown bold/italic within ASN.1 comment text.
 *
 * Uses markdown-it's inline parser for correct handling of nested
 * bold/italic, consistent with the DOCX output. Raw HTML is shown as text.
 *
 * @param {string} text - Raw comment text (may include -- or /* markers).
 * @returns {string} HTML with bold/italic tags.
 */
function renderCommentMarkdown(text) {
  if (!renderCommentMarkdown._md) {
    renderCommentMarkdown._md = new (require('markdown-it'))({ html: false })
  }
  return renderCommentMarkdown._md.renderInline(text)
}

const ASN_KEYWORDS = new Set(['DEFINITIONS', 'AUTOMATIC', 'TAGS', 'BEGIN', 'END', 'IMPORTS', 'EXPORTS', 'OPTIONAL', 'DEFAULT', 'SIZE', 'CONTAINING', 'INTEGER', 'NULL', 'SEQUENCE', 'BOOLEAN', 'ENUMERATED', 'SET', 'CHOICE', 'OF', 'FROM'])
const ASN_MULTI_WORD_KEYWORDS = ['OCTET STRING', 'BIT STRING']

function escapeText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Applies syntax highlighting to ASN.1 source code for HTML rendering.
 *
 * The raw source is split into tokens first and each token is escaped on its own, so
 * that escaped characters (`&lt;`) are never highlighted as words:
 * - comments: line comments (-- ... to the end of the line) and block comments
 *   (/* ... *\/, also over several lines) → asn-comment, with inline markdown;
 *   each line of a block comment gets its own span, so spans never cross lines
 * - ASN.1 keywords → asn-keyword
 * - Uppercase-initial words (type names) → asn-type
 * - Lowercase-initial words (field names) → asn-field
 * Finally, hanging-indent spans are applied based on leading whitespace.
 *
 * @param {string} code - Raw ASN.1 source text.
 * @returns {string} HTML string with syntax-highlighting spans.
 */
function highlightAsn(code) {
  let inBlockComment = false
  const comment = (text) => `<span class="asn-comment">${renderCommentMarkdown(text)}</span>`

  const processedLines = code.split('\n').map(line => {
    let out = ''
    let pos = 0
    while (pos < line.length) {
      if (inBlockComment) {
        // Leading whitespace stays outside the span (hanging indent, see applyHangingIndent)
        if (pos === 0) {
          const indent = line.match(/^[ \t]*/)[0]
          out += indent
          pos = indent.length
          if (pos >= line.length) break
        }
        const close = line.indexOf('*/', pos)
        const endPos = close === -1 ? line.length : close + 2
        out += comment(line.substring(pos, endPos))
        if (close !== -1) inBlockComment = false
        pos = endPos
        continue
      }
      const lineComment = line.indexOf('--', pos)
      const blockComment = line.indexOf('/*', pos)
      const next = [lineComment, blockComment].filter(i => i !== -1).sort((a, b) => a - b)[0]
      if (next === undefined) {
        out += highlightCode(line.substring(pos))
        break
      }
      out += highlightCode(line.substring(pos, next))
      if (next === lineComment) {
        out += comment(line.substring(next))
        break
      }
      inBlockComment = true
      pos = next
    }
    return out
  })

  return applyHangingIndent(processedLines.join('\n'))
}

/**
 * Highlights ASN.1 code without comments: wraps keywords, type names and field names in
 * CSS-class spans and escapes everything else.
 *
 * @param {string} text - Raw (not escaped) code of one line.
 * @returns {string} HTML.
 */
function highlightCode(text) {
  const tokens = []
  let currentPos = 0
  const wordRegex = /\b([a-zA-Z][a-zA-Z0-9-]*)\b/g
  let match
  while ((match = wordRegex.exec(text)) !== null) {
    if (match.index > currentPos) tokens.push(escapeText(text.substring(currentPos, match.index)))
    const word = match[1]

    // Multi-word keywords (OCTET STRING, BIT STRING)
    const multi = ASN_MULTI_WORD_KEYWORDS.find(mw => text.startsWith(mw, match.index))
    if (multi) {
      tokens.push(`<span class="asn-keyword">${multi}</span>`)
      currentPos = match.index + multi.length
      wordRegex.lastIndex = currentPos
      continue
    }

    if (ASN_KEYWORDS.has(word)) tokens.push(`<span class="asn-keyword">${word}</span>`)
    else if (/^[A-Z]/.test(word)) tokens.push(`<span class="asn-type">${word}</span>`)
    else tokens.push(`<span class="asn-field">${word}</span>`)
    currentPos = match.index + word.length
  }
  if (currentPos < text.length) tokens.push(escapeText(text.substring(currentPos)))
  return tokens.join('')
}
/**
 * Converts ASN.1 source text to markdown by extracting leading comments and
 * module name, then wrapping the remaining content in a fenced code block.
 *
 * When specRootPath and filePath are provided, the heading level and
 * x-placeholder are derived from the file path so that section number
 * injection works correctly.
 *
 * @param {string} content - Raw ASN.1 source text.
 * @param {string} [specRootPath=''] - Specification root for deriving heading level.
 * @param {string} [filePath=''] - Absolute path to the ASN file.
 * @returns {string} Markdown representation of the ASN.1 content.
 */
function asnToMarkdown(content, specRootPath, filePath) {
  const { comments, remainingContent } = extractAsnLeadingComments(content)
  const firstWord = extractFirstAsnWord(content)

  let heading = ''
  if (firstWord) {
    let hashes = '####'
    let placeholder = ''
    if (specRootPath && filePath) {
      const { extractSectionNumber } = require('../../common/specProcessor')
      const { sectionNumber } = extractSectionNumber(filePath, specRootPath)
      if (sectionNumber) {
        const level = sectionNumber.split('.').length
        hashes = '#'.repeat(level)
        placeholder = Array(level).fill('x').join('.') + ' '
      }
    }
    heading = `${hashes} ${placeholder}ASN.1 Module: ${firstWord}\n\n`
  }

  const commentParagraphs = comments.length > 0 ? comments.join('\n\n') + '\n\n' : ''
  return heading + commentParagraphs + '```asn\n' + remainingContent + '\n```'
}

module.exports = { highlightAsn, extractFirstAsnWord, extractAsnLeadingComments, asnToMarkdown }
