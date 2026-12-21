/**
 * Activation: debug logging, and the listeners of the workspace: the live preview follows
 * the editor and git diff tabs, settings and saved configuration files reset the renderer,
 * and stale diagram cache files are removed after saves.
 */
const vscode = require('vscode')
const path = require('path')
const { getActiveDiff, UNKNOWN: DIFF_UNKNOWN } = require('../diffEditorFollower')
const { cleanupDiagramCache } = require('../../../lib')
const { invalidate: invalidateClauses } = require('../crClauses')
const { logger } = require('../logger')

/** specRoot â†’ timer of the debounced diagram cache cleanup */
const _cleanupTimers = new Map()

/** Debug log on (setting specpress.enableDebugLogging or VSCODE_SPECPRESS_DEBUG=true), and its command. */
function setupLogging({ context, config }) {
  // Initialize logger based on configuration or environment variable
  const enableLogging = process.env.VSCODE_SPECPRESS_DEBUG === 'true' || config.raw.get('enableDebugLogging', false)
  logger.setEnabled(enableLogging)
  context.subscriptions.push(
    vscode.commands.registerCommand('specpress.showDebugLog', async () => {
      const logPath = logger.getLogPath()
      vscode.window.showInformationMessage(`Debug log: ${logPath}`, 'Open Log', 'Copy Path').then(choice => {
        if (choice === 'Open Log') {
          vscode.workspace.openTextDocument(logPath).then(doc => {
            vscode.window.showTextDocument(doc)
          })
        } else if (choice === 'Copy Path') {
          vscode.env.clipboard.writeText(logPath)
          vscode.window.showInformationMessage('Log path copied to clipboard')
        }
      })
    })
  )
}

/**
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {import('../configLoader').ConfigLoader} o.config
 * @param {import('../stateManager').StateManager} o.state
 * @param {import('../previewManager').PreviewManager} o.previewMgr
 * @param {import('../exportForm').ExportForm} o.exportForm
 * @param {{refresh: () => void}} o.sectionDecorationProvider
 * @param {{refreshAll: () => void}} o.sectionDiagnostics
 */
function registerWorkspaceListeners({ context, config, state, previewMgr, exportForm, sectionDecorationProvider, sectionDiagnostics }) {
  // Debounced cleanup of stale diagram cache SVGs (5s after the last save of a specification
  // file in the active editor)
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(doc => {
      const editor = vscode.window.activeTextEditor
      const filePath = doc.uri.fsPath
      if (!editor || editor.document !== doc || !config.isInsideSpecRoot(filePath) || !/\.(md|asn)$/i.test(filePath)) return
      const specRoot = config.getSpecRootForFile(filePath)
      if (_cleanupTimers.has(specRoot)) clearTimeout(_cleanupTimers.get(specRoot))
      _cleanupTimers.set(specRoot, setTimeout(() => {
        _cleanupTimers.delete(specRoot)
        try { cleanupDiagramCache(specRoot, { mermaidConfig: config.loadMermaidConfig() }) } catch (e) {}
      }, 5000))
    })
  )
  // Auto preview when switching editors — only when live preview (not multi-file) is active
  let hintShown = false
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(editor => {
      if (!editor) return
      // The preview opened this file itself while the user scrolls in it (applyCrossFileSwitch):
      // do not rebuild the preview around the editor's position.
      if (state._suppressPreviewRebuild) return
      // never interrupt an active multi-file preview (but leave the static view of a followed diff)
      if (state.isMultiFilePreview && !state._diffStatic) return
      if (state.autoPreviewActive) {
        if (config.resolveSpecRoots().length) previewMgr.setupPreview(editor)
        return
      }
      if (!hintShown && !state.panel && config.resolveSpecRoots().length) {
        const isSpec = previewMgr.isCRJsonFile(editor.document.uri.fsPath)
          || ((editor.document.languageId === 'markdown' || editor.document.fileName.endsWith('.asn'))
            && config.isInsideSpecRoot(editor.document.uri.fsPath))
        if (isSpec) {
          hintShown = true
          vscode.window.showInformationMessage(
            'SpecPress: Show the live preview of this file in the side bar?',
            'Open Preview'
          ).then(choice => {
            if (choice === 'Open Preview') {
              state.autoPreviewActive = true
              const ed = vscode.window.activeTextEditor
              if (ed) previewMgr.ensurePanel(true).then(ok => { if (ok) previewMgr.setupPreview(ed) })
            }
          })
        }
      }
    })
  )

  // Follow git diff editors (specpress.followDiffEditor). The active-editor events above
  // usually cover this; tab changes catch the cases where the active tab changes later.
  // Export form: "Selected files" without Explorer selection = the file in the editor
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(ed => {
    if (ed && exportForm && !exportForm.selection && ed.document.uri.scheme === 'file') exportForm.sendData().catch(e => logger.log('export form: ' + e.message))
  }))
  state.onTrackingRestored = () =>
    vscode.commands.executeCommand('setContext', 'specpress.changeTrackingActive', !!state.changeTrackingCommit)
  if (vscode.window.tabGroups) {
    let tabTimer = null
    context.subscriptions.push(
      vscode.window.tabGroups.onDidChangeTabs(() => {
        if (tabTimer) clearTimeout(tabTimer)
        tabTimer = setTimeout(() => {
          if (!state.panel || !state.autoPreviewActive || !config.followDiffEditor) return
          if (state.isMultiFilePreview && !state._diffStatic) return
          const editor = vscode.window.activeTextEditor
          if (!editor) return
          const diff = getActiveDiff(config, editor)
          if (diff === DIFF_UNKNOWN) return
          const key = diff ? diff.key : null
          if (key !== (state._diffFollowKey || null) && key !== (state._diffOverrideKey || null)) {
            state.contextStartIdx = -1
            state.contextEndIdx = -1
            previewMgr.setupPreview(editor)
          }
        }, 100)
      })
    )
  }

  // Re-initialize handler when settings change
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('specpress')) {
        config.invalidate()
        state.handler = null

        // Update logger enabled state
        if (e.affectsConfiguration('specpress.enableDebugLogging')) {
          const enableLogging = config.raw.get('enableDebugLogging', false)
          logger.setEnabled(enableLogging)
        }

        // Refresh section decorations if relevant settings changed
        if (e.affectsConfiguration('specpress.deriveSectionNumbers') ||
            e.affectsConfiguration('specpress.specificationRootPath')) {
          sectionDecorationProvider.refresh()
          sectionDiagnostics.refreshAll()
        }

      }
    })
  )

  // Re-initialize handler when config-referenced files are saved
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(doc => {
      // Clauses affected of the CR cover page are computed from the working copy
      if (config.isInsideSpecRoot(doc.uri.fsPath)) invalidateClauses()
      const wsRoot = config.wsRoot
      if (!wsRoot) return
      const saved = doc.uri.fsPath
      const configFiles = ['cssFile', 'mermaidConfigFile', 'frontPageData', 'coverPageData']
        .map(key => config.raw.get(key, ''))
        .filter(f => f)
        .map(f => path.isAbsolute(f) ? f : path.join(wsRoot, f))
      if (configFiles.some(f => path.resolve(f) === path.resolve(saved))) {
        config.invalidate()
        state.handler = null
      }
    })
  )
}

/** Stops the pending diagram cache cleanups (deactivate). */
function stopCleanupTimers() {
  for (const timer of _cleanupTimers.values()) clearTimeout(timer)
  _cleanupTimers.clear()
}

module.exports = { setupLogging, registerWorkspaceListeners, stopCleanupTimers }