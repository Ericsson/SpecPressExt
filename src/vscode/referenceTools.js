/**
 * Cross references in the editor (markdown files of the specification):
 *
 * - Hover: on a reference link like [x](03%20Diagrams.md#Figure-x.x.1-2) the tooltip shows
 *   the derived number and the heading/caption text of the target, e.g.
 *   "Figure 5.3.1-2: Message flow (03 Diagrams.md)".
 * - Live check: the link check (lib/common/linkChecker.js: missing images, JsonTables,
 *   linked files, and references whose target does not exist) runs for a markdown file
 *   when it is opened, saved, or after typing, and shows its problems in the editor and the
 *   Problems panel (same diagnostics as "SpecPress: Check Linked Files").
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { parseReferenceFragment, checkLinks } = require('../../lib')
const { collectFileReferences } = require('../../lib/common/references')
const { publishDiagnostics } = require('./linkCheck')

const LINK_RE = /\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const LIVE_DELAY_MS = 800

const pathKey = (p) => process.platform === 'win32' ? path.normalize(p).toLowerCase() : path.normalize(p)

/** Text of a file: the open (possibly unsaved) document, else the file on disk. */
function readText(p) {
  const doc = vscode.workspace.textDocuments.find(d => d.uri.scheme === 'file' && pathKey(d.uri.fsPath) === pathKey(p))
  return doc ? doc.getText() : fs.readFileSync(p, 'utf8')
}

/**
 * Resolves a reference link to its target.
 * @returns {{ref: {kind, key}, file: string, target: object|null}|null} null = no reference link
 */
function resolveReference(linkTarget, fromFile, numberingRoot) {
  const hash = linkTarget.indexOf('#')
  if (hash < 0) return null
  const ref = parseReferenceFragment(linkTarget.slice(hash + 1))
  if (!ref) return null
  let rel = linkTarget.slice(0, hash)
  try { rel = decodeURIComponent(rel) } catch (e) { /* keep as written */ }
  const file = rel ? path.resolve(path.dirname(fromFile), rel) : fromFile
  let target = null
  try {
    target = collectFileReferences(readText(file), file, numberingRoot).find(r => r.key === ref.key) || null
  } catch (e) { /* target file missing */ }
  return { ref, file, target }
}

class ReferenceHoverProvider {
  /** @param {import('./configLoader').ConfigLoader} config */
  constructor(config) {
    this.config = config
  }

  provideHover(document, position) {
    const fromFile = document.uri.fsPath
    const numberingRoot = this.config.getSpecRootForFile(fromFile)
    if (!numberingRoot) return null
    const line = document.lineAt(position.line).text
    LINK_RE.lastIndex = 0
    let m
    while ((m = LINK_RE.exec(line)) !== null) {
      const start = m.index
      const end = m.index + m[0].length
      if (position.character < start || position.character > end) continue
      const res = resolveReference(m[2], fromFile, numberingRoot)
      if (!res) return null
      const where = res.file === fromFile ? 'this file' : path.basename(res.file)
      const md = new vscode.MarkdownString()
      if (res.target) {
        const label = res.ref.kind === 'figure' ? `Figure ${res.target.number}` : res.ref.kind === 'table' ? `Table ${res.target.number}` : res.target.number
        const sep = res.ref.kind === 'heading' ? ' ' : ': '
        md.appendMarkdown(`**${escapeMd(label)}**${escapeMd(sep + (res.target.title || ''))}\n\n`)
        md.appendMarkdown(`_${escapeMd(where)}${res.target.line !== undefined && res.target.line !== null ? `, line ${res.target.line + 1}` : ''}_`)
      } else {
        const what = res.ref.kind === 'heading' ? 'Heading' : res.ref.kind === 'figure' ? 'Figure caption' : 'Table caption'
        md.appendMarkdown(`$(warning) Reference target not found: ${escapeMd(what)} \`${res.ref.key}\` in ${escapeMd(where)}`)
        md.supportThemeIcons = true
      }
      return new vscode.Hover(md, new vscode.Range(position.line, start, position.line, end))
    }
    return null
  }
}

function escapeMd(t) {
  return String(t).replace(/[\\`*_{}[\]<>|]/g, '\\$&')
}

/** Live link and reference check of open markdown files (see the module comment). */
class LiveLinkCheck {
  /** @param {import('./configLoader').ConfigLoader} config */
  constructor(config) {
    this.config = config
    this.timers = new Map()
  }

  register(context) {
    const consider = (doc) => {
      if (doc.languageId !== 'markdown' || doc.uri.scheme !== 'file') return false
      return this.config.isInsideSpecRoot(doc.uri.fsPath)
    }
    const schedule = (doc, delay) => {
      if (!consider(doc)) return
      const key = doc.uri.toString()
      clearTimeout(this.timers.get(key))
      this.timers.set(key, setTimeout(() => { this.timers.delete(key); this.check(doc) }, delay))
    }
    context.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument(doc => schedule(doc, 0)),
      vscode.workspace.onDidSaveTextDocument(doc => schedule(doc, 0)),
      vscode.workspace.onDidChangeTextDocument(e => schedule(e.document, LIVE_DELAY_MS)),
      { dispose: () => { for (const t of this.timers.values()) clearTimeout(t); this.timers.clear() } }
    )
    vscode.workspace.textDocuments.forEach(doc => schedule(doc, 0))
  }

  /** Checks one file and replaces its link diagnostics. */
  check(doc) {
    const file = doc.uri.fsPath
    const specRoot = this.config.findSpecRootFor(file) || path.dirname(file)
    try {
      const result = checkLinks({
        files: [file],
        specRoot,
        numberingRoot: this.config.getSpecRootForFile(file),
        readFile: (p) => readText(p),
      })
      publishDiagnostics(result.problems, [file])
    } catch (e) {
      console.error('[SpecPress] live link check failed:', e)
    }
  }
}

module.exports = { ReferenceHoverProvider, LiveLinkCheck, resolveReference }
