/**
 * File types of the specification body: the files that are collected for previews and
 * exports (local files and git commits), in one place so that all listings agree.
 */

/** Extensions of specification source files (without dot) */
const SPEC_FILE_EXTENSIONS = ['md', 'markdown', 'asn']

/** Matches the path of a specification source file */
const SPEC_FILE_RE = new RegExp(`\\.(${SPEC_FILE_EXTENSIONS.join('|')})$`)

/** Matches the path of a markdown file (may contain mermaid/MSC-Gen diagrams) */
const MARKDOWN_FILE_RE = /\.(md|markdown)$/i

/** Whether a path names a specification source file. */
function isSpecFile(filePath) {
  return SPEC_FILE_RE.test(filePath)
}

module.exports = { SPEC_FILE_EXTENSIONS, SPEC_FILE_RE, MARKDOWN_FILE_RE, isSpecFile }
