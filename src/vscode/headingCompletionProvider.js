const vscode = require('vscode')
const { suggestHeadings, suggestCaptions } = require('../../lib')

/** Text before the cursor that triggers heading suggestions: only `#` characters. */
const HASHES_BEFORE_CURSOR_RE = /^(\s{0,3})(#{1,6})$/
/** Text before the cursor that triggers caption suggestions: a (partial) caption keyword. */
const CAPTION_WORD_BEFORE_CURSOR_RE = /^(\s{0,3})([A-Za-z]+) ?$/
const CAPTION_KEYWORDS = ['Figure', 'Table']

/** Trigger characters: `#` for headings, space after `Figure`/`Table` for captions. */
const TRIGGER_CHARACTERS = ['#', ' ']

/**
 * Completes markdown headings and figure/table captions with the correct
 * x-placeholder and number. Only active when specpress.deriveSectionNumbers is enabled.
 *
 * Headings — when `#` is typed at the start of an otherwise empty line:
 * - First heading of a file: the file's level and placeholder derived from its path
 *   (e.g. `## x.x ` in `05_Arch/01_Overview.md`), optionally with the file-derived name.
 * - Later headings: the next sibling at each level of the heading above and its first
 *   sub-section, e.g. `### x.x.2 `, `#### x.x.1.1 `. When the next number already
 *   exists below (frozen specification), a letter suffix is proposed (`x.x.1a`).
 *   Typing further `#`s narrows the list to deeper levels.
 *
 * Captions — after `Figure ` / `Table ` at the start of an otherwise empty line (or
 * Ctrl+Space on a partial keyword such as `Fig`): the placeholder of the nearest
 * numbered heading above and the next running number of that caption type in its
 * section, e.g. `Figure x.x.1-2: ` (`Figure 5.1.1-2`), with a letter suffix when
 * inserting between existing captions (`Table x.x-1a: `).
 *
 * The suggestions come from specpress (suggestHeadings, suggestCaptions).
 */
class HeadingCompletionProvider {
  /** @param {import('./configLoader').ConfigLoader} config */
  constructor(config) {
    this._config = config
  }

  provideCompletionItems(document, position) {
    const fsPath = document.uri.fsPath
    const specRoot = this._config.getSpecRootForFile(fsPath)
    if (!specRoot) return undefined

    const lineText = document.lineAt(position.line).text
    if (lineText.slice(position.character).trim()) return undefined
    const before = lineText.slice(0, position.character)

    const hashes = before.match(HASHES_BEFORE_CURSOR_RE)
    if (hashes) {
      const suggestions = this._safe(() => suggestHeadings(document.getText(), position.line, fsPath, specRoot))
      const range = new vscode.Range(position.line, hashes[1].length, position.line, position.character)
      return suggestions.map((s, i) => this._item(s.insertText, s.sectionNumber, s.description, range, i))
    }

    const word = before.match(CAPTION_WORD_BEFORE_CURSOR_RE)
    if (word) {
      const typed = word[2]
      const hasSpace = before.endsWith(' ')
      const keywords = CAPTION_KEYWORDS.filter(k => hasSpace ? k === typed : k.startsWith(typed))
      if (!keywords.length) return undefined
      const suggestions = this._safe(() => suggestCaptions(document.getText(), position.line, fsPath, specRoot))
        .filter(s => keywords.includes(s.keyword))
      const range = new vscode.Range(position.line, word[1].length, position.line, position.character)
      return suggestions.map((s, i) => this._item(s.insertText, s.captionNumber, s.description, range, i))
    }

    return undefined
  }

  // -- Private --

  _safe(fn) {
    try {
      return fn()
    } catch (e) {
      console.error('[SpecPress] numbering suggestions failed:', e)
      return []
    }
  }

  /** Builds a completion item replacing `range` (the typed `#`s or keyword) with `insertText`. */
  _item(insertText, number, description, range, index) {
    const item = new vscode.CompletionItem(
      { label: insertText.trimEnd(), description: number },
      vscode.CompletionItemKind.Snippet
    )
    item.insertText = insertText
    item.range = range
    item.filterText = insertText
    item.sortText = String(index).padStart(3, '0')
    item.detail = description
    item.preselect = index === 0
    return item
  }
}

module.exports = { HeadingCompletionProvider, TRIGGER_CHARACTERS }
