const vscode = require('vscode')
const path = require('path')
const { checkLinks, createCommitResolver } = require('../../lib')
const { collectFilesFromUris, collectFilesFromCommitUris } = require('./helpers')

/** Diagnostic source shown in the Problems panel. */
const SOURCE = 'SpecPress links'
/** Number of problems listed in the export confirmation dialog. */
const MAX_LISTED = 8

let collection = null
function diagnosticsCollection() {
  if (!collection) collection = vscode.languages.createDiagnosticCollection('specpress-links')
  return collection
}

/**
 * Checks the linked files (images, JsonTables, other relative links) of the given
 * explorer selection, for the working tree or for a git commit.
 *
 * @param {object} opts
 * @param {import('./configLoader').ConfigLoader} opts.config
 * @param {vscode.Uri[]} opts.uris - Selected files/folders.
 * @param {string|null} [opts.repoRoot] - Repository root (required for commits).
 * @param {string|null} [opts.commit] - Commit to check; null = working tree.
 * @param {string} [opts.label] - Version label used in messages (e.g. "local", "abc1234").
 * @returns {{ problems: object[], files: number, links: number, label: string, commit: string|null }}
 */
function checkSelection({ config, uris, repoRoot = null, commit = null, label = 'local' }) {
  const specRoot = config.findSpecRootFor(uris[0].fsPath) || config.wsRoot || path.dirname(uris[0].fsPath)
  let files, readFile, exists
  if (commit && repoRoot) {
    files = collectFilesFromCommitUris(repoRoot, uris, commit)
    const resolver = createCommitResolver(repoRoot, specRoot, commit)
    readFile = (p) => resolver.readFile(p, 'utf8')
    exists = (p) => resolver.exists(p)
  } else {
    files = collectFilesFromUris(uris)
  }
  const result = checkLinks({ files, specRoot, readFile, exists })
  return { ...result, label, commit }
}

/**
 * Shows problems of working-tree checks in the Problems panel (replacing earlier
 * link-check diagnostics of the checked files).
 * @param {object[]} problems
 * @param {string[]} [checkedFiles] - Files whose old diagnostics are cleared.
 */
function publishDiagnostics(problems, checkedFiles = []) {
  const coll = diagnosticsCollection()
  for (const f of checkedFiles) coll.delete(vscode.Uri.file(f))
  const byFile = new Map()
  for (const p of problems) {
    if (!byFile.has(p.file)) byFile.set(p.file, [])
    const range = new vscode.Range(p.line, p.column, p.line, p.column + p.target.length)
    const d = new vscode.Diagnostic(range, p.message, vscode.DiagnosticSeverity.Error)
    d.source = SOURCE
    d.code = p.problem
    byFile.get(p.file).push(d)
  }
  for (const [file, diags] of byFile) coll.set(vscode.Uri.file(file), diags)
}

/**
 * Runs the link check for the versions of an export and, if problems were found,
 * asks whether to export anyway (like the CR cover page validation).
 *
 * @param {object} opts
 * @param {import('./configLoader').ConfigLoader} opts.config
 * @param {vscode.Uri[]} opts.uris
 * @param {string|null} opts.repoRoot
 * @param {{ commit: string|null, label: string }[]} opts.versions - Versions that will be exported.
 * @returns {Promise<boolean>} true = continue with the export, false = cancelled.
 */
async function confirmLinksBeforeExport({ config, uris, repoRoot, versions }) {
  let results
  try {
    results = versions.map(v => checkSelection({ config, uris, repoRoot, commit: v.commit, label: v.label }))
  } catch (e) {
    console.error('[SpecPress] link check failed:', e)
    return true // never block an export because the check itself failed
  }
  const withProblems = results.filter(r => r.problems.length)
  // Working-tree problems are always shown in the Problems panel
  const local = results.find(r => !r.commit)
  if (local) publishDiagnostics(local.problems, collectFilesFromUris(uris))
  if (!withProblems.length) return true

  const total = withProblems.reduce((n, r) => n + r.problems.length, 0)
  const listed = []
  for (const r of withProblems) {
    for (const p of r.problems) {
      if (listed.length >= MAX_LISTED) break
      const version = versions.length > 1 ? `[${r.label}] ` : ''
      listed.push(`${version}${p.relFile}, line ${p.line + 1}: ${p.message}`)
    }
  }
  if (total > listed.length) listed.push(`… and ${total - listed.length} more`)

  const hint = local && local.problems.length ? '\n\nThe problems of the local files are listed in the Problems panel.' : ''
  const msg = `${total} linked file(s) are missing or invalid, the export will be incomplete:\n\n${listed.join('\n')}${hint}`
  const action = await vscode.window.showWarningMessage(msg, { modal: true }, 'Export anyway', 'Show problems')
  if (action === 'Show problems') vscode.commands.executeCommand('workbench.actions.view.problems')
  return action === 'Export anyway'
}

/**
 * Explorer context menu command: checks the linked files of the selection (working
 * tree) and shows the problems in the Problems panel.
 */
async function checkLinksCommand(config, uri, allUris) {
  const uris = allUris && allUris.length ? allUris : (uri ? [uri] : null)
  if (!uris) {
    vscode.window.showErrorMessage('Select files or folders in the Explorer to check their linked files.')
    return
  }
  const result = checkSelection({ config, uris })
  publishDiagnostics(result.problems, collectFilesFromUris(uris))
  if (!result.problems.length) {
    vscode.window.showInformationMessage(`SpecPress: All ${result.links} linked file(s) in ${result.files} markdown file(s) found.`)
    return
  }
  const action = await vscode.window.showWarningMessage(
    `SpecPress: ${result.problems.length} linked file(s) are missing or invalid (${result.links} link(s) in ${result.files} markdown file(s) checked).`,
    'Show problems')
  if (action === 'Show problems') vscode.commands.executeCommand('workbench.actions.view.problems')
}

module.exports = { checkSelection, confirmLinksBeforeExport, checkLinksCommand, publishDiagnostics }
