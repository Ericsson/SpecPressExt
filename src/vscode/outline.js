/**
 * Document outline of the preview: the numbered headings (derived section numbers) of all
 * files, in document order. Shown by the preview header's "Outline" button (previewView.js).
 */
const { collectReferenceTargets, referenceAnchor } = require('../../lib')
const { generateFolderHeadings } = require('../../lib/common/specProcessor')

const FOLDER_HEADING_RE = /^(#+)\s+(\S+)\s+(.*)$/
/** Background work runs in slices of this length, then yields */
const BACKGROUND_SLICE_MS = 12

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
    const emittedFolders = new Set()
    for (const f of files) this._addFile(out, specRoot, f, readFile, emittedFolders)
    return out
  }

  /**
   * headings() as background work: yields to the event loop every few milliseconds, so
   * typing, scrolling and other extension work are not held up.
   * @param {() => boolean} [isCurrent] - false: a newer request came in; stop (result null).
   * @returns {Promise<object[]|null>}
   */
  async headingsInBackground(specRoot, files, readFile, isCurrent = () => true) {
    const out = []
    const emittedFolders = new Set()
    let sliceStart = Date.now()
    for (const f of files) {
      if (Date.now() - sliceStart > BACKGROUND_SLICE_MS) {
        await new Promise(resolve => setImmediate(resolve))
        if (!isCurrent()) return null
        sliceStart = Date.now()
      }
      this._addFile(out, specRoot, f, readFile, emittedFolders)
    }
    return isCurrent() ? out : null
  }

  /** Adds the headings of one file (and the folder headings before it) to `out`. */
  _addFile(out, specRoot, f, readFile, emittedFolders) {
    // Folders without a file of their own get a heading from their name (as in the
    // preview, see generateFolderHeadings): listed before the folder's first file.
    for (const line of generateFolderHeadings(f, specRoot, emittedFolders).split('\n')) {
      const m = line.match(FOLDER_HEADING_RE)
      if (!m) continue
      out.push({ level: levelOf(m[2]), number: m[2], title: m[3].trim(), file: f, line: 0, anchor: referenceAnchor('heading', m[2]) })
    }
    let text
    try { text = String(readFile(f)) } catch (e) { return }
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
}
module.exports = { OutlineCache, levelOf }
