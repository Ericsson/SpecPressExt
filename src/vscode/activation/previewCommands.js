/**
 * Activation: the commands of the preview, the multi-page preview, change tracking, the
 * export form and the link check.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { NOT_CONFIGURED_MSG, pickCommit, pickVersions, resolveGitRef } = require('../helpers')
const { getRepoRoot, createCommitResolver } = require('../../../lib')
const { JsonTableEditorProvider } = require('../jsonTableEditor')
const { checkLinksCommand } = require('../linkCheck')
const { insertReference } = require('../insertReference')

/**
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {import('../configLoader').ConfigLoader} o.config
 * @param {import('../stateManager').StateManager} o.state
 * @param {import('../previewManager').PreviewManager} o.previewMgr
 * @param {import('../exportForm').ExportForm} o.exportForm
 * @param {(uri?: vscode.Uri, allUris?: vscode.Uri[], format?: string) => Promise<void>} o.openExportForm
 */
function registerPreviewCommands({ context, config, state, previewMgr, exportForm, openExportForm }) {
  /** Short label of a multi-page preview scope: the selected files/folders. */
  const scopeLabel = (scope) => {
    const roots = config.resolveSpecRoots()
    return scope.paths.map(p => {
      const root = roots.find(r => p.toLowerCase().startsWith(r.toLowerCase()))
      const rel = root ? path.relative(path.dirname(root), p) : path.basename(p)
      return rel || path.basename(p)
    }).join(', ')
  }

  /** Versions of a multi-page preview scope, e.g. "local", "abc1234", "abc1234 vs local". */
  const scopeVersions = (scope) => {
    const base = scope.commitRef ? scope.commitRef.shortHash : 'local'
    if (!scope.baselineRef) return base
    return `${base} vs ${scope.baselineRef === 'local' ? 'local' : scope.baselineRef.shortHash}`
  }
  // Recently used scopes of the multi-page preview (files/folders and versions), newest first.
  // Only previews started by the user; static comparisons of followed git diffs are not kept.
  const RECENT_SCOPES_KEY = 'specpress.recentMultiPreviewScopes'
  const recentMultiScopes = () => context.workspaceState.get(RECENT_SCOPES_KEY, [])
  const rememberMultiScope = (uris, commitRef, baselineRef) => {
    const entry = { paths: uris.map(u => u.fsPath), commitRef: commitRef || null, baselineRef: baselineRef || null }
    const key = JSON.stringify(entry)
    const list = [entry, ...recentMultiScopes().filter(e => JSON.stringify(e) !== key)].slice(0, 6)
    context.workspaceState.update(RECENT_SCOPES_KEY, list)
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('specpress.preview', () => {
      if (!config.resolveSpecRoots().length) {
        vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
        return
      }
      const editor = vscode.window.activeTextEditor
      if (!editor) {
        vscode.window.showErrorMessage('Open a markdown or ASN.1 file first')
        return
      }
      const isMarkdown = editor.document.languageId === 'markdown'
      const isAsn = editor.document.fileName.endsWith('.asn')
      const isCR = previewMgr.isCRJsonFile(editor.document.uri.fsPath)
      if (!isMarkdown && !isAsn && !isCR) {
        vscode.window.showErrorMessage('Open a markdown or ASN.1 file first')
        return
      }
      if (!isCR && !config.isInsideSpecRoot(editor.document.uri.fsPath)) {
        vscode.window.showWarningMessage('SpecPress: This file is outside the configured specificationRootPath.')
        return
      }
      state.autoPreviewActive = true
      // Open the side bar view, then show the preview of this file in it
      previewMgr.ensurePanel(true).then(ok => { if (ok) previewMgr.setupPreview(editor) })
    }),

    vscode.commands.registerCommand('specpress.previewMultiple', async (uri, allUris, options) => {
      if (!config.resolveSpecRoots().length) {
        vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
        return
      }
      const uris = allUris || (uri ? [uri] : await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders: true,
        filters: { 'Markdown': ['md', 'markdown', 'asn'] }
      }))
      if (!uris) return
      // A manually started multi-file preview ends following a diff editor
      if (state._diffFollowKey) previewMgr.leaveDiffEditor()

      let commitRef = null
      let baselineRef = null

      if (!options || !options.skipCommitPicker) {
        let repoRoot
        try {
          repoRoot = getRepoRoot(fs.statSync(uris[0].fsPath).isDirectory() ? uris[0].fsPath : path.dirname(uris[0].fsPath))
        } catch (e) { /* not a git repo */ }

        if (repoRoot) {
          // Guard against the global auto-preview listener firing while pickers are open
          state.isMultiFilePreview = true
          const versions = await pickVersions(
            repoRoot,
            'Select base version to preview',
            'Compare against (select to show tracked changes, or choose None to skip)'
          )
          if (versions === null) {
            state.isMultiFilePreview = false
            return
          }
          // commitRef: null = local, otherwise { repoRoot, commit, shortHash }
          const base = versions[0]
          commitRef = base.shortHash ? { repoRoot, commit: base.commitInput, shortHash: base.shortHash } : null
          const compare = versions.length > 1 ? versions[1] : null
          if (compare) {
            baselineRef = compare.shortHash
              ? { repoRoot, commit: compare.commitInput, shortHash: compare.shortHash }
              : 'local'
          }
        }
      } else if (options.restoreBaselineRef !== undefined) {
        baselineRef = options.restoreBaselineRef
        commitRef = options.restoreCommitRef || null
      }

      await previewMgr.previewMultiple(uris, commitRef, baselineRef, true)
      rememberMultiScope(uris, commitRef, baselineRef)
      state.autoPreviewActive = true
    }),

    // Export: the form in the preview side bar (exportForm.js). From the Explorer, the
    // selected files/folders are preselected ("Selected files").
    vscode.commands.registerCommand('specpress.export', (uri, allUris) => openExportForm(uri, allUris)),
    // Former commands (keybindings), now the export form with the format preset; hidden from the Command Palette
    vscode.commands.registerCommand('specpress.exportSelectedAsDocx', (uri, allUris) => openExportForm(uri, allUris, 'docx')),
    vscode.commands.registerCommand('specpress.exportHtml', (uri, allUris) => openExportForm(uri, allUris, 'html')),
    vscode.commands.registerCommand('specpress.exportSelectedAsHtml', (uri, allUris) => openExportForm(uri, allUris, 'html')),

    vscode.commands.registerCommand('specpress.checkLinks', async (uri, allUris) => {
      if (!config.resolveSpecRoots().length) {
        vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
        return
      }
      await checkLinksCommand(config, uri, allUris)
    }),

    // Header button "Check": linked files and cross references of the entire specification root
    vscode.commands.registerCommand('specpress.checkSpecLinks', async () => {
      const root = exportForm && exportForm.specRoot()
      if (!root) {
        vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
        return
      }
      await checkLinksCommand(config, vscode.Uri.file(root))
    }),

    vscode.commands.registerCommand('specpress.insertReference', () => insertReference(config)),

    vscode.commands.registerCommand('specpress.editSection', () => {
      if (!state.lastContextTarget) return
      const filePath = state.lastContextTarget.file || (state.currentEditor && state.currentEditor.document.uri.fsPath)
      if (!filePath) return
      const line = state.lastContextTarget.line || 0
      vscode.workspace.openTextDocument(vscode.Uri.file(filePath)).then(doc => {
        vscode.window.showTextDocument(doc, vscode.ViewColumn.One).then(editor => {
          const pos = new vscode.Position(line, 0)
          editor.selection = new vscode.Selection(pos, pos)
          editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter)
          state.autoPreviewActive = true
          previewMgr.setupPreview(editor)
        })
      })
    }),

    vscode.commands.registerCommand('specpress.openJsonTableEditor', async (uri) => {
      await JsonTableEditorProvider.openEditor(vscode, uri)
    }),

    vscode.commands.registerCommand('specpress.openOrCreateJsonTable', async () => {
      await JsonTableEditorProvider.openOrCreate(vscode)
    }),

    vscode.commands.registerCommand('specpress.toggleChangeTracking', async () => {
      let repoRoot
      const specRoots = config.resolveSpecRoots()
      const searchPath = specRoots.length > 0 ? specRoots[0] : (config.wsRoot || '')
      try {
        repoRoot = getRepoRoot(searchPath)
      } catch (e) {
        vscode.window.showErrorMessage('Change tracking requires a git repository.')
        return
      }

      const picked = await pickCommit(repoRoot, 'Select baseline commit for change tracking')
      if (!picked) return
      // Typed refs are resolved to the commit hash (no shell; the hash names the cache folder)
      const resolved = resolveGitRef(repoRoot, picked)
      if (!resolved) {
        vscode.window.showErrorMessage(`Invalid commit reference: ${picked}`)
        return
      }
      const baselineCommit = resolved.ref
      // The manual choice wins over a git diff that is currently shown (and stays after it)
      previewMgr.prepareManualTrackingChange()

      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Loading baseline for change tracking...' },
        async () => {
          const specRoot = specRoots.length > 0 ? specRoots[0] : (config.wsRoot || '')
          const resolver = createCommitResolver(repoRoot, specRoot, baselineCommit)

          // Set resolveImageUri on the resolver so baseline images resolve in the preview
          if (state.panel) {
            resolver.resolveImageUri = (absPath) =>
              state.panel.webview.asWebviewUri(vscode.Uri.file(resolver.getAbsPath(absPath))).toString()
          }

          const shortHash = resolved.shortHash

          state.changeTrackingCommit = baselineCommit
          state.changeTrackingRepoRoot = repoRoot
          state.changeTrackingShortHash = shortHash
          state.changeTrackingResolver = resolver
          vscode.commands.executeCommand('setContext', 'specpress.changeTrackingActive', true)

          vscode.window.showInformationMessage(`SpecPress: Change tracking enabled (baseline: ${shortHash}).`)
        }
      )

      // Refresh current preview with diff
      if (state.panel && state.currentEditor) {
        previewMgr.setupPreview(state.currentEditor)
      } else if (state.panel && state.lastMultiFileUris) {
        await previewMgr.previewMultiple(state.lastMultiFileUris, null)
      }
    }),

    vscode.commands.registerCommand('specpress.disableChangeTracking', async () => {
      previewMgr.prepareManualTrackingChange()
      state.changeTrackingCommit = null
      state.changeTrackingRepoRoot = null
      state.changeTrackingShortHash = null
      state.changeTrackingResolver = null
      vscode.commands.executeCommand('setContext', 'specpress.changeTrackingActive', false)
      vscode.window.showInformationMessage('SpecPress: Change tracking disabled.')
      // Refresh current preview without diff
      if (state.panel && state.currentEditor) {
        previewMgr.setupPreview(state.currentEditor)
      } else if (state.panel && state.lastMultiFileUris) {
        await previewMgr.previewMultiple(state.lastMultiFileUris, null)
      }
    }),

    vscode.commands.registerCommand('specpress.restoreMultiPreview', () => {
      // The last multi-page preview started by the user (not a static comparison opened by
      // following a git diff), else specpress.multiPagePreviewDefaultPath
      const last = recentMultiScopes()[0]
      let uris = last ? last.paths.map(p => vscode.Uri.file(p)) : null
      if (!uris) {
        const defaultPath = config.multiPagePreviewDefaultPath
        if (!defaultPath) {
          vscode.window.showErrorMessage('No previous multi-file preview to restore.')
          return
        }
        const abs = path.isAbsolute(defaultPath) ? defaultPath
          : config.wsRoot ? path.join(config.wsRoot, defaultPath)
          : defaultPath
        uris = [vscode.Uri.file(abs)]
      }
      const editor = vscode.window.activeTextEditor
      if (editor) {
        const visibleLine = editor.visibleRanges[0]?.start.line || 0
        state.restoreScrollTarget = { file: editor.document.uri.fsPath, line: visibleLine }
      }
      vscode.commands.executeCommand('specpress.previewMultiple', uris[0], uris, {
        skipCommitPicker: true,
        restoreCommitRef: last ? last.commitRef : null,
        restoreBaselineRef: last ? last.baselineRef : null
      })
    }),

    // Header button "Multi": choose the scope of the multi-page preview
    vscode.commands.registerCommand('specpress.chooseMultiPreview', async () => {
      const specRoots = config.resolveSpecRoots()
      if (!specRoots.length) {
        vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
        return
      }
      const items = [
        ...specRoots.map(root => ({
          label: '$(book) Entire specification',
          description: specRoots.length > 1 ? path.basename(root) : 'local files',
          scope: { paths: [root], commitRef: null, baselineRef: null },
        })),
        ...recentMultiScopes().map(e => ({ label: '$(history) ' + scopeLabel(e), description: scopeVersions(e), scope: e })),
      ]
      const pick = await vscode.window.showQuickPick(items, {
        placeHolder: 'Multi-page preview of ... (other selections: Explorer context menu "SpecPress: Preview Selected")'
      })
      if (!pick) return
      const uris = pick.scope.paths.map(p => vscode.Uri.file(p))
      vscode.commands.executeCommand('specpress.previewMultiple', uris[0], uris, {
        skipCommitPicker: true,
        restoreCommitRef: pick.scope.commitRef,
        restoreBaselineRef: pick.scope.baselineRef,
      })
    }),
    vscode.commands.registerCommand('specpress.nextChange', () => previewMgr.gotoChange(1)),
    vscode.commands.registerCommand('specpress.previousChange', () => previewMgr.gotoChange(-1)),
  )
}

module.exports = { registerPreviewCommands }
