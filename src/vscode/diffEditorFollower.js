/**
 * Follow VS Code's git diff editor (setting specpress.followDiffEditor).
 *
 * When the active tab is a diff of a spec file, the preview shows the same two versions:
 *  - working copy (or index) vs. a commit → live preview with change tracking against that commit
 *  - commit vs. commit (e.g. from the Timeline) → static comparison of this one file
 *
 * The git extension opens the old side as a `git:` URI whose query is JSON {path, ref}.
 * An empty ref or '~' denotes the index; it is compared as HEAD (the index is not a commit).
 */
const vscode = require('vscode')
const path = require('path')
const { execFileSync } = require('child_process')
const { getRepoRoot } = require('../../lib')

const SPEC_FILE_RE = /\.(md|markdown|asn)$/i

/** The active diff tab could not be evaluated (no text/diff tab active, or the editor belongs to another tab). */
const UNKNOWN = 'unknown'

/**
 * Parses one side of a diff editor.
 * @param {vscode.Uri} uri
 * @returns {{kind: 'local'|'index'|'commit', fsPath: string, ref?: string}|null}
 */
function parseSide(uri) {
  if (uri.scheme === 'file') return { kind: 'local', fsPath: uri.fsPath }
  if (uri.scheme !== 'git') return null
  let query
  try { query = JSON.parse(uri.query) } catch (e) { return null }
  const fsPath = query.path || uri.fsPath
  if (!query.ref || query.ref === '~') return { kind: 'index', fsPath }
  return { kind: 'commit', ref: String(query.ref), fsPath }
}

/**
 * Returns the git diff shown in the active tab, without running git.
 *
 * @param {import('./configLoader').ConfigLoader} config
 * @param {vscode.TextEditor} [editor] - The editor that triggered the update; must be one side of the diff.
 * @returns {null|'unknown'|{key: string, original: object, modified: object, originalUri: vscode.Uri, modifiedUri: vscode.Uri, filePath: string}}
 *   null when the active tab is a plain text editor (no diff), UNKNOWN when it cannot be decided.
 */
function getActiveDiff(config, editor) {
  if (typeof vscode.TabInputTextDiff !== 'function' || !vscode.window.tabGroups) return null
  const tab = vscode.window.tabGroups.activeTabGroup && vscode.window.tabGroups.activeTabGroup.activeTab
  const input = tab && tab.input
  if (!(input instanceof vscode.TabInputTextDiff)) {
    return input instanceof vscode.TabInputText ? null : UNKNOWN
  }
  if (editor) {
    const u = editor.document.uri.toString()
    if (u !== input.original.toString() && u !== input.modified.toString()) return UNKNOWN
  }
  return makeDiff(config, input.original, input.modified)
}

function makeDiff(config, originalUri, modifiedUri) {
  const original = parseSide(originalUri)
  const modified = parseSide(modifiedUri)
  if (!original || !modified || original.kind === 'local') return null
  const filePath = modified.fsPath
  if (!SPEC_FILE_RE.test(filePath) || !config.isInsideSpecRoot(filePath)) return null
  return {
    key: originalUri.toString() + '|' + modifiedUri.toString(),
    original, modified, originalUri, modifiedUri, filePath
  }
}

/**
 * Resolves a git ref to a commit.
 * @returns {{repoRoot: string, commit: string, shortHash: string}|null}
 */
function resolveRef(repoRoot, ref) {
  if (!ref || ref.startsWith('-')) return null
  try {
    const opts = { cwd: repoRoot, encoding: 'utf8', windowsHide: true }
    const commit = execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], opts).trim()
    const shortHash = execFileSync('git', ['rev-parse', '--short', commit], opts).trim()
    return commit ? { repoRoot, commit, shortHash } : null
  } catch (e) {
    return null
  }
}

/**
 * Resolves the versions of a diff returned by getActiveDiff().
 * @returns {{mode: 'live'|'static', repoRoot: string, base: object, compare: object|null}|null}
 */
function resolveDiff(diff) {
  let repoRoot
  try { repoRoot = getRepoRoot(path.dirname(diff.filePath)) } catch (e) { return null }
  const refOf = (side) => side.kind === 'index' ? 'HEAD' : side.ref
  const base = resolveRef(repoRoot, refOf(diff.original))
  if (!base) return null
  if (diff.modified.kind === 'commit') {
    const compare = resolveRef(repoRoot, diff.modified.ref)
    return compare ? { mode: 'static', repoRoot, base, compare } : null
  }
  return { mode: 'live', repoRoot, base, compare: null }
}

/** Returns the visible text editor showing the given URI (e.g. the right side of a diff). */
function findEditorFor(uri) {
  const s = uri.toString()
  return vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === s) || null
}

module.exports = { getActiveDiff, resolveDiff, findEditorFor, parseSide, UNKNOWN }
