/**
 * Activation: the preview side bar (webview view) with its preview manager, the export
 * form and the "Releases and CRs" section, and the watcher of .git/HEAD and the refs.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { PreviewManager } = require('../previewManager')
const { PreviewViewProvider, VIEW_ID: PREVIEW_VIEW_ID } = require('../previewView')
const { ExportForm } = require('../exportForm')
const { ReleaseForm } = require('../releaseForm')
const { NOT_CONFIGURED_MSG, prefetchBranchStep, invalidateBranchStep, getCurrentBranch } = require('../helpers')
const { collectFiles } = require('../../../lib')
const { invalidateLatestFrontPage } = require('../frontPageFields')
const { logger } = require('../logger')

/**
 * Creates and registers the preview side bar and its forms.
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {import('../configLoader').ConfigLoader} o.config
 * @param {import('../stateManager').StateManager} o.state
 * @param {string} o.extensionDir
 * @returns {{previewView: PreviewViewProvider, previewMgr: PreviewManager, exportForm: ExportForm,
 *   releaseForm: ReleaseForm, openExportForm: (uri?: vscode.Uri, allUris?: vscode.Uri[], format?: string) => Promise<void>,
 *   refreshAfterInit: () => Promise<void>}}
 */
function setupPreviewSideBar({ context, config, state, extensionDir }) {
  /** @type {PreviewManager} */
  let previewMgr = null
  /** @type {ExportForm} */
  let exportForm = null
  /** @type {ReleaseForm} */
  let releaseForm = null

  // The preview lives in a webview view in the secondary side bar (see previewView.js)
  // Files the preview can show: markdown and ASN.1 in the spec root, and CR JSON files (history/CR*.json)
  const isSpecEditor = (ed) => !!ed && (previewMgr.isCRJsonFile(ed.document.uri.fsPath)
    || ((ed.document.languageId === 'markdown' || ed.document.fileName.endsWith('.asn')) && config.isInsideSpecRoot(ed.document.uri.fsPath)))
  // "Enable preview" without a specification file in the editor: open the first file of
  // the (first) specification root in the editor, and the preview with it
  const openFirstSpecFile = async () => {
    const hint = 'Open a specification file (markdown or ASN.1) in the editor; the preview follows it.'
    const roots = config.resolveSpecRoots()
    let first = null
    try { first = roots.length ? collectFiles([roots[0]])[0] : null } catch (e) { /* unreadable root */ }
    if (!first) { previewView.showStartPage(hint); return }
    try {
      const ed = await vscode.window.showTextDocument(vscode.Uri.file(first), { preview: false })
      // The editor listener of an open preview may have switched it already
      if (!state.currentEditor || state.currentEditor.document !== ed.document) previewMgr.setupPreview(ed)
    } catch (e) {
      previewView.showStartPage(`${hint} (${e.message})`)
    }
  }
  const previewView = new PreviewViewProvider({
    isConfigured: () => config.resolveSpecRoots().length > 0,
    onEnable: () => {
      state.autoPreviewActive = true
      const editor = isSpecEditor(vscode.window.activeTextEditor)
        ? vscode.window.activeTextEditor
        : vscode.window.visibleTextEditors.find(isSpecEditor)
      if (editor) previewMgr.setupPreview(editor)
      else openFirstSpecFile()
    },
    // "Outline" opened (or the preview reloaded with an open outline): send the headings
    onOutlineOpen: () => previewMgr.refreshOutline(),
    // Messages of the export form
    onExportMessage: (m) => exportForm && exportForm.handle(m),
    // Messages of the "Releases and CRs" section
    onReleaseMessage: (m) => releaseForm && releaseForm.handle(m),
    // Branch of the working copy for the section's heading (read from .git/HEAD, no git process)
    getSelectedBranch: () => {
      const repoRoot = releaseForm && releaseForm.repoRoot()
      return repoRoot ? getCurrentBranch(repoRoot) : undefined
    },
    // "Live" in the multi-page preview: live preview of a spec file open in the editor
    onLive: () => {
      const isLocal = (ed) => isSpecEditor(ed) && ed.document.uri.scheme === 'file'
      const editor = [vscode.window.activeTextEditor, ...vscode.window.visibleTextEditors].find(isLocal)
      if (!editor) {
        vscode.window.showInformationMessage('SpecPress: open a specification file in the editor to see its live preview.')
        return
      }
      if (state._diffFollowKey) previewMgr.leaveDiffEditor()
      state.isMultiFilePreview = false
      state.autoPreviewActive = true
      state.contextStartIdx = -1
      state.contextEndIdx = -1
      previewMgr.setupPreview(editor)
    },
    getHeaderState: () => {
      const tracking = !!state.changeTrackingCommit && !state.isMultiFilePreview
      return {
        tracking,
        canNavigate: tracking || (state.isMultiFilePreview && !!state.lastMultiFileBaselineRef),
        isMulti: state.isMultiFilePreview,
        followDiff: config.followDiffEditor,
      }
    },
  })
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(PREVIEW_VIEW_ID, previewView, { webviewOptions: { retainContextWhenHidden: true } })
  )
  previewMgr = new PreviewManager(state, config, extensionDir, previewView)

  // Export form in the preview side bar
  exportForm = new ExportForm({ state, config, context, extensionDir, post: (m) => previewView.postExport(m) })
  // "Releases and CRs": switch the working copy to a release or a CR branch
  releaseForm = new ReleaseForm({
    context,
    repoRoot: () => exportForm.repoRoot(),
    specRoot: () => exportForm.specRoot(),
    post: (m) => previewView.postToView(m),
    onSwitched: () => {
      // Other files on disk now: fresh version lists and preview
      exportForm._candidates = null
      exportForm.sendData(true).catch(e => logger.log('export form: ' + e.message))
      if (state.panel && state.currentEditor && !state.isMultiFilePreview) {
        state.contextStartIdx = -1
        state.contextEndIdx = -1
        previewMgr.setupPreview(state.currentEditor)
      }
    },
  })

  watchGitRefs({ context, exportForm, releaseForm })

  // Spec root set or removed: the start page switches between "Enable preview" and
  // "Initialize new specification"
  const refreshStartPage = () => {
    config.invalidate()
    state.handler = null
    if (!previewView.panel) previewView.showStartPage()
    if (config.resolveSpecRoots().length) {
      exportForm._candidates = null
      exportForm.sendData(true).catch(e => logger.log('export form: ' + e.message))
    }
  }
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('specpress.specificationRootPath')) refreshStartPage()
  }))
  // After "Initialize New Specification Workspace": VS Code reads the new
  // .vscode/settings.json with a delay, so wait (up to 5 s) until the spec root is known
  const refreshAfterInit = async () => {
    for (let i = 0; i < 20; i++) {
      config.invalidate()
      if (config.resolveSpecRoots().length) break
      await new Promise(r => setTimeout(r, 250))
    }
    refreshStartPage()
  }

  const openExportForm = async (uri, allUris, format) => {
    if (!config.resolveSpecRoots().length) {
      vscode.window.showWarningMessage(NOT_CONFIGURED_MSG)
      return
    }
    const uris = allUris && allUris.length ? allUris : (uri && uri.fsPath ? [uri] : null)
    if (!(await previewView.reveal())) return
    if (uris) await exportForm.showForSelection(uris, format)
    else {
      const s = exportForm.settings
      if (format) s.format = format
      exportForm.saveSettings(s)
      exportForm.post({ type: 'spExportShow', data: await exportForm.data(true) })
    }
  }

  return { previewView, previewMgr, exportForm, releaseForm, openExportForm, refreshAfterInit }
}

/**
 * A branch switch outside SpecPress (status bar, Source Control, terminal) changes .git/HEAD:
 * fresh branch and version lists for the export form and "Releases and CRs".
 * Commits and branch changes (.git/refs/heads, packed-refs) also renew the branch list of
 * the version picker ("Changes"), which is prepared in the background (prefetchBranchStep).
 */
function watchGitRefs({ context, exportForm, releaseForm }) {
  const headWatchers = new Set()
  const watchGitHead = () => {
    const repoRoot = exportForm.repoRoot()
    if (!repoRoot || headWatchers.has(repoRoot)) return
    const gitDir = path.join(repoRoot, '.git')
    if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return // worktree/submodule: .git is a file
    headWatchers.add(repoRoot)
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(gitDir), '{HEAD,packed-refs,refs/heads/**}'))
    let headTimer = null
    let refsTimer = null
    const onGitChange = (uri) => {
      invalidateBranchStep(repoRoot)
      invalidateLatestFrontPage() // RELEASE/VERSION/DATE of the live preview's front page
      clearTimeout(refsTimer)
      refsTimer = setTimeout(() => prefetchBranchStep(repoRoot), 2000)
      if (path.normalize(uri.fsPath).toLowerCase() !== path.join(gitDir, 'HEAD').toLowerCase()) return
      clearTimeout(headTimer)
      headTimer = setTimeout(() => {
        exportForm._candidates = null
        exportForm.sendData(true).catch(e => logger.log('export form: ' + e.message))
        releaseForm.sendData().catch(e => logger.log('release section: ' + e.message))
      }, 300)
    }
    watcher.onDidChange(onGitChange)
    watcher.onDidCreate(onGitChange)
    watcher.onDidDelete(onGitChange)
    // First preparation after the start has settled
    refsTimer = setTimeout(() => prefetchBranchStep(repoRoot), 5000)
    context.subscriptions.push(watcher, { dispose: () => { clearTimeout(headTimer); clearTimeout(refsTimer) } })
  }
  watchGitHead()
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('specpress.specificationRootPath')) watchGitHead()
  }))
}

module.exports = { setupPreviewSideBar }
