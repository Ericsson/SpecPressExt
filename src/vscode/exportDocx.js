const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { getRepoRoot, createCommitResolver, cleanupDiagramCache, collectFiles, concatenateFiles, formatExportMessage, Md2Docx, ensureMermaidBundle, mergeDocxVersions, detectBackends, omitUnchangedSections, loadCRCoverPageData } = require('../../lib')
const { collectFilesFromUris, collectFilesFromCommitUris, insertOmittedMarkers, makeMermaidRenderer, formatExportTimestamp, showExportNotification, warnIfMscgenMissing, resolveGitRef } = require('./helpers')
const { resolveCoverPage } = require('./coverPageSelector')
const { confirmLinksBeforeExport } = require('./linkCheck')
const { withDerivedCRFields } = require('./crClauses')

const DEBUG_MODE = false

/** True for a CR meta data file (history/CRxxxx.json). */
function isCRJsonPath(p) {
  return path.basename(path.dirname(p)).toLowerCase() === 'history' && /^CR[x\d]{4}\.json$/i.test(path.basename(p))
}

/** Repository root of the selection, or null without git. */
function repoRootOf(uris) {
  try {
    const p = uris[0].fsPath
    return getRepoRoot(fs.statSync(p).isDirectory() ? p : path.dirname(p))
  } catch (e) {
    return null
  }
}

/**
 * Version objects for the export workers from the form's versions ({ref, author}).
 * ref '' = local files. Returns null (with an error message) for an unknown reference.
 */
function toVersions(repoRoot, formVersions) {
  const out = []
  for (const v of formVersions) {
    if (!v.ref) { out.push({ commitInput: null, shortHash: null, label: 'local', authorName: v.author || null }); continue }
    const r = repoRoot ? resolveGitRef(repoRoot, v.ref) : null
    if (!r) {
      vscode.window.showErrorMessage(`SpecPress: Unknown version "${v.ref}".`)
      return null
    }
    out.push({ commitInput: r.ref, shortHash: r.shortHash, label: r.shortHash, authorName: v.author || null })
  }
  return out
}

/**
 * DOCX export with the settings of the export form (side bar).
 * One version: normal DOCX export. Several versions: DOCX DIFF with tracked changes
 * (Word: up to 5 versions, LibreOffice: 2).
 *
 * @param {import('./stateManager').StateManager} state
 * @param {import('./configLoader').ConfigLoader} config
 * @param {import('vscode').ExtensionContext} context
 * @param {object} o
 * @param {vscode.Uri[]} o.uris - Files/folders to export.
 * @param {{ref: string, author?: string}[]} o.versions - First = exported version / base of the DIFF.
 * @param {'none'|'standard'|'cr'} o.coverPage
 * @param {boolean} o.onlyChanged - DIFF: only the changed sections.
 * @param {string} o.outputPath
 * @returns {Promise<boolean>} true if a file was written.
 */
async function runDocxExport(state, config, context, o) {
  const uris = o.uris
  // A single CR JSON file: export just its cover page
  if (uris.length === 1 && isCRJsonPath(uris[0].fsPath)) {
    return exportCRCoverOnly(config, uris[0].fsPath, o.outputPath)
  }

  const repoRoot = repoRootOf(uris)
  const versions = toVersions(repoRoot, o.versions.length ? o.versions : [{ ref: '' }])
  if (!versions) return false
  const isDiff = versions.length > 1

  if (isDiff) {
    const backends = detectBackends()
    const max = backends.word ? 5 : backends.libreoffice ? 2 : 1
    if (max === 1) {
      vscode.window.showErrorMessage('No merge backend available for a DOCX DIFF. Install Microsoft Word (Windows) or LibreOffice.')
      return false
    }
    if (versions.length > max) {
      vscode.window.showErrorMessage(`SpecPress: LibreOffice compares only 2 versions (Microsoft Word: up to 5).`)
      return false
    }
  }

  const firstFiles = versions[0].commitInput
    ? collectFilesFromCommitUris(repoRoot, uris, versions[0].commitInput)
    : collectFilesFromUris(uris)
  if (firstFiles.length === 0) {
    vscode.window.showErrorMessage('No markdown or ASN.1 files found in selection')
    return false
  }

  const specRoot = config.getSpecRootForFile(firstFiles[0])
  // CR cover page: the CR meta data of the exported (newest) version, also of another branch
  const cover = await resolveCoverPage(config, specRoot || config.findSpecRootFor(firstFiles[0]), o.coverPage,
    { repoRoot, ref: versions[versions.length - 1].commitInput || '' })
  if (!cover) return false
  const { frontPageData } = cover
  // CR cover page: derived Clauses affected and Current version (crClauses.js)
  const crCoverPageData = cover.crCoverPageData && await withDerivedCRFields(cover.crCoverPageData, {
    repoRoot, specRoot: specRoot || config.findSpecRootFor(firstFiles[0]), revision: versions[versions.length - 1].commitInput || null,
  })

  // Omitted-section placeholders are inserted unless the entire specification is exported
  const withMarkers = !config.isSpecRootSelection(uris)

  // Missing linked files (images, JsonTables, ...) would make the export incomplete
  const checkVersions = versions.map(v => ({ commit: v.commitInput || null, label: v.label }))
  if (!await confirmLinksBeforeExport({ config, uris, repoRoot, versions: checkVersions })) return false

  if (isDiff) {
    return _exportDiff(state, config, context, uris, versions, repoRoot, specRoot, crCoverPageData, o.outputPath, withMarkers, !!o.onlyChanged)
  }
  return _exportSingle(state, config, context, uris, versions[0], repoRoot, specRoot, firstFiles, frontPageData, crCoverPageData, o.outputPath)
}


async function _exportSingle(state, config, context, uris, version, repoRoot, specRoot, files, frontPageData, crCoverPageData, outputPath) {
  const { commitInput, shortHash, label } = version
  try {
    let imageCount = 0
    warnIfMscgenMissing()
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Exporting DOCX from ${label}...`, cancellable: false },
      async () => {
        let fileResolver = null
        let resolver = null
        if (shortHash && specRoot) {
          resolver = createCommitResolver(repoRoot, specRoot, commitInput)
          fileResolver = (f) => resolver.readFile(f)
        }

        const readFile = shortHash ? (f) => resolver.readFile(f, 'utf8') : undefined
        let content = concatenateFiles(files, readFile, specRoot)
        if (specRoot && !config.isSpecRootSelection(uris)) {
          const allFiles = collectFiles([specRoot])
          if (files.length < allFiles.length) content = insertOmittedMarkers(content, files, allFiles)
        }

        const mermaidConfig = config.loadMermaidConfig()
        const mermaidBundlePath = await ensureMermaidBundle(context.globalStorageUri.fsPath)
        const converterOpts = { mermaidConfig, specRootPath: specRoot, mermaidRenderer: makeMermaidRenderer(mermaidConfig, mermaidBundlePath, specRoot) }
        if (fileResolver) converterOpts.fileResolver = fileResolver
        const converter = new Md2Docx(converterOpts)

        await converter.convert(content, outputPath, path.dirname(files[0]), frontPageData, { crCoverPageData })
        imageCount = converter.imageCount

        if (!shortHash && specRoot) {
          try { cleanupDiagramCache(specRoot, { mermaidConfig: config.loadMermaidConfig() }) } catch (e) {}
        }
      }
    )
    showExportNotification(formatExportMessage('DOCX', files.length, imageCount, version.shortHash ? `hash: ${version.shortHash}` : undefined), path.dirname(outputPath), outputPath)
    return true
  } catch (e) {
    vscode.window.showErrorMessage(`DOCX export failed: ${e.message}`)
    return false
  }
}

async function _exportDiff(state, config, context, uris, versions, repoRoot, specRoot, crCoverPageData, outputPath, withMarkers, onlyChanged) {
  const tmpDir = require('os').tmpdir()
  const timestamp = Date.now()

  // Clean up old temp files
  try {
    for (const f of fs.readdirSync(tmpDir)) {
      if (f.startsWith('specpress_diff_') && f.endsWith('.docx')) {
        try { fs.unlinkSync(path.join(tmpDir, f)) } catch (e) {}
      }
    }
  } catch (e) {}

  try {
    warnIfMscgenMissing()
    let nothingChanged = false
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Generating DOCX comparison...', cancellable: false },
      async (progress) => {
        const mermaidConfig = config.loadMermaidConfig()
        const mermaidBundlePath = await ensureMermaidBundle(context.globalStorageUri.fsPath)

        // Pass 1: concatenated markdown of every version
        const prepared = []
        for (let i = 0; i < versions.length; i++) {
          const v = versions[i]
          const files = v.commitInput
            ? collectFilesFromCommitUris(repoRoot, uris, v.commitInput)
            : collectFilesFromUris(uris)

          let readFile = undefined
          let fileResolver = null
          let cacheDir = undefined
          if (v.commitInput) {
            const resolver = createCommitResolver(repoRoot, specRoot, v.commitInput)
            readFile = (f) => resolver.readFile(f, 'utf8')
            fileResolver = (f) => resolver.readFile(f)
            // Cache mermaid/mscgen renders into the commit resolver's own unpacked
            // temp directory instead of the real local cached/ folder — otherwise
            // rendering this historical revision's diagrams would leak cache
            // artifacts into the local working tree as spurious untracked files.
            cacheDir = resolver.cacheDir
          }

          let content = concatenateFiles(files, readFile, specRoot)
          if (withMarkers && specRoot) {
            const allFiles = collectFiles([specRoot])
            content = insertOmittedMarkers(content, files, allFiles)
          }
          prepared.push({ v, files, content, fileResolver, cacheDir })
        }

        // Only the (sub-)sections that differ between the versions
        if (onlyChanged) {
          progress.report({ message: 'Determining changed sections...' })
          const reduced = omitUnchangedSections(prepared.map(p => p.content), { specRoot })
          if (reduced.keptSections === 0) { nothingChanged = true; return }
          reduced.contents.forEach((c, i) => { prepared[i].content = c })
        }

        // Pass 2: one DOCX per version
        const docxFiles = []
        for (let i = 0; i < prepared.length; i++) {
          const { v, files, content, fileResolver, cacheDir } = prepared[i]
          progress.report({ message: `Generating DOCX for version ${i + 1} (${v.label})...` })
          const docxPath = path.join(tmpDir, `specpress_diff_v${i + 1}_${v.label}_${timestamp}.docx`)
          const converter = new Md2Docx({
            updateFields: false,
            mermaidConfig,
            specRootPath: specRoot,
            mermaidRenderer: makeMermaidRenderer(mermaidConfig, mermaidBundlePath, specRoot),
            fileResolver: fileResolver || undefined,
            cacheDir
          })
          await converter.convert(content, docxPath, path.dirname(files[0]), null, { crCoverPageData })
          docxFiles.push(docxPath)
        }

        progress.report({ message: 'Starting document comparison...' })
        const revisions = versions.slice(1).map((v, i) => ({ docxPath: docxFiles[i + 1], authorName: v.authorName }))
        await mergeDocxVersions(docxFiles[0], revisions, outputPath, {
          backend: 'auto',
          debug: DEBUG_MODE,
          onProgress: (msg) => progress.report({ message: msg })
        })

        if (!DEBUG_MODE) {
          for (const f of docxFiles) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f) } catch (e) {}
          }
        }
      }
    )

    if (nothingChanged) {
      vscode.window.showWarningMessage('SpecPress: The selected versions do not differ in the selected sections — no DOCX comparison was created.')
      return false
    }
    const versionSummary = versions.map((v, i) => `v${i + 1}: ${v.label}`).join(', ')
    showExportNotification(`DOCX comparison completed: ${versionSummary}`, path.dirname(outputPath), outputPath)
    return true
  } catch (e) {
    vscode.window.showErrorMessage(`DOCX comparison failed: ${e.message}`)
    return false
  }
}

/**
 * Exports a standalone DOCX containing only the rendered CR cover page.
 */
async function exportCRCoverOnly(config, crFilePath, outputPath) {
  const tdocPattern = config.getTdocPattern()
  const crResult = loadCRCoverPageData(crFilePath, tdocPattern ? { tdocPattern } : {})
  if (!crResult.valid) {
    const action = await vscode.window.showErrorMessage(
      `CR cover page validation failed:\n${crResult.errors.join('\n')}`, 'Open CR File')
    if (action === 'Open CR File') await vscode.window.showTextDocument(vscode.Uri.file(crFilePath))
    return false
  }

  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Exporting CR cover page DOCX...', cancellable: false },
      async () => {
        const { exportCRCoverPageDocx } = require('../../lib')
        await exportCRCoverPageDocx(crFilePath, outputPath)
      }
    )
    showExportNotification('CR cover page exported to DOCX.', path.dirname(outputPath), outputPath)
    return true
  } catch (e) {
    vscode.window.showErrorMessage(`CR cover page DOCX export failed: ${e.message}`)
    return false
  }
}

module.exports = { runDocxExport, isCRJsonPath, repoRootOf, toVersions }
