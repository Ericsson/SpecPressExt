const vscode = require('vscode')
const path = require('path')
const { exportHtml: exportHtmlCore, formatExportMessage } = require('../../lib')
const { collectFilesFromUris, collectFilesFromCommitUris, showExportNotification, warnIfMscgenMissing } = require('./helpers')
const { resolveCoverPage } = require('./coverPageSelector')
const { confirmLinksBeforeExport } = require('./linkCheck')
const { withDerivedCRFields } = require('./crClauses')
const { repoRootOf, toVersions } = require('./exportDocx')

/**
 * HTML export with the settings of the export form (side bar): one version, or an HTML
 * diff of two versions (first = old, second = new). All file I/O and rendering is
 * delegated to specpress exportHtml().
 *
 * @param {import('./stateManager').StateManager} state
 * @param {import('./configLoader').ConfigLoader} config
 * @param {string} extensionDir
 * @param {object} o
 * @param {vscode.Uri[]} o.uris - Files/folders to export.
 * @param {{ref: string}[]} o.versions - One or two versions ('' = local files).
 * @param {'none'|'standard'|'cr'} o.coverPage
 * @param {boolean} o.onlyChanged - Diff: only the changed sections.
 * @param {string} o.outputPath
 * @returns {Promise<boolean>} true if a file was written.
 */
async function runHtmlExport(state, config, extensionDir, o) {
  const uris = o.uris
  const repoRoot = repoRootOf(uris)
  const versions = toVersions(repoRoot, (o.versions.length ? o.versions : [{ ref: '' }]).slice(0, 2))
  if (!versions) return false
  const base = versions[0]
  const compare = versions[1] || null
  const isDiff = !!compare

  const specRoot = config.findSpecRootFor(uris[0].fsPath)
  const sectionSpecRoot = config.getSpecRootForFile(uris[0].fsPath)

  // CR cover page: the CR meta data of the exported (newest) version, also of another branch
  const cover = await resolveCoverPage(config, specRoot, o.coverPage, { repoRoot, ref: versions[versions.length - 1].commitInput || '' })
  if (!cover) return false
  const { frontPageData } = cover
  // CR cover page: derived Clauses affected, Current version and Date (crClauses.js), for the exported version
  const crCoverPageData = cover.crCoverPageData && await withDerivedCRFields(cover.crCoverPageData, {
    repoRoot, specRoot: sectionSpecRoot || specRoot, revision: versions[versions.length - 1].commitInput || null,
  })

  // Missing linked files (images, JsonTables, ...) would make the export incomplete
  const checkVersions = versions.map(v => ({ commit: v.commitInput || null, label: v.label }))
  if (!await confirmLinksBeforeExport({ config, uris, repoRoot, versions: checkVersions })) return false

  const files = base.commitInput
    ? collectFilesFromCommitUris(repoRoot, uris, base.commitInput)
    : collectFilesFromUris(uris)
  if (files.length === 0) {
    vscode.window.showErrorMessage(base.commitInput
      ? `No markdown or ASN.1 files found in ${base.shortHash}`
      : 'No markdown or ASN.1 files found in selection')
    return false
  }

  warnIfMscgenMissing()

  try {
    let result
    const label = base.shortHash || 'local files'
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Exporting HTML from ${label}...`, cancellable: false },
      async () => {
        result = exportHtmlCore({
          inputPaths: uris.map(u => u.fsPath),
          outputPath: o.outputPath,
          specRoot: sectionSpecRoot || specRoot,
          repoRoot,
          baseCommit: base.commitInput || 'local',
          compareCommit: isDiff ? (compare.commitInput || 'local') : null,
          css: config.loadCss(extensionDir),
          mermaidConfig: config.loadMermaidConfig(),
          mscgenConfig: config.loadMscgenConfig ? config.loadMscgenConfig() : null,
          frontPageData,
          crCoverPageData,
          insertOmitted: !config.isSpecRootSelection(uris),
          omitUnchangedSections: isDiff && !!o.onlyChanged,
        })
      }
    )

    if (isDiff && o.onlyChanged && result.keptSections === 0) {
      vscode.window.showWarningMessage('SpecPress: The selected versions do not differ in the selected sections — the HTML diff contains no changes.')
    }

    const exportLabel = isDiff ? `HTML diff (${base.label} vs ${compare.label})` : 'HTML'
    showExportNotification(
      formatExportMessage(exportLabel, result.fileCount, result.imageCount, base.shortHash ? `hash: ${base.shortHash}` : undefined),
      path.dirname(o.outputPath)
    )
    return true
  } catch (e) {
    vscode.window.showErrorMessage(`HTML export failed: ${e.message}`)
    return false
  }
}

module.exports = { runHtmlExport }
