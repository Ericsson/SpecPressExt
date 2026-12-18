/**
 * Document outline of the preview: the numbered headings (derived section numbers) of all
 * files, in document order. Shown by the preview header's "Outline" button (previewView.js).
 */
const { collectReferenceTargets, referenceAnchor } = require('../../lib')
const { generateFolderHeadings } = require('../../lib/common/specProcessor')

const FOLDER_HEADING_RE = /^(#+)\s+(\S+)\s+(.*)$/

/** Heading level from its section number ("5" → 1, "5.1.2" → 3, "A.1" → 2). */
function levelOf(number) {
  return String(number).split('.').length
}

/**
 * Collects the headings of the given files. Per file, the result is cached by its text, so
 * a live update while typing only parses the edited file again.
 */
class OutlineCache {
  constructor() {
    this.files = new Map()
  }

  /**
   * @param {string} specRoot
   * @param {string[]} files - Files in document order.
   * @param {(file: string) => string} readFile
   * @returns {{level: number, number: string, title: string, file: string, line: number, anchor: string}[]}
   */
  headings(specRoot, files, readFile) {
    const out = []
    // Folders without a file of their own get a heading from their name (as in the
    // preview, see generateFolderHeadings): listed before the folder's first file.
    const emittedFolders = new Set()
    for (const f of files) {
      for (const line of generateFolderHeadings(f, specRoot, emittedFolders).split('\n')) {
        const m = line.match(FOLDER_HEADING_RE)
        if (!m) continue
        out.push({ level: levelOf(m[2]), number: m[2], title: m[3].trim(), file: f, line: 0, anchor: referenceAnchor('heading', m[2]) })
      }
      let text
      try { text = String(readFile(f)) } catch (e) { continue }
      const key = specRoot + '|' + f
      let cached = this.files.get(key)
      if (!cached || cached.text !== text) {
        const items = collectReferenceTargets(specRoot, { files: [f], readFile: () => text })
          .filter(r => r.kind === 'heading' && r.number)
          .map(r => ({
            level: levelOf(r.number),
            number: String(r.number),
            title: r.title || '',
            file: r.file || f,
            line: r.line || 0,
            anchor: referenceAnchor('heading', r.number),
          }))
        cached = { text, items }
        this.files.set(key, cached)
      }
      out.push(...cached.items)
    }
    return out
  }
}

module.exports = { OutlineCache, levelOf }
