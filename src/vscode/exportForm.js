/**
 * Export form in the preview side bar (extension side).
 *
 * The form (previewView.js, EXPORT_* parts) collects all options of a DOCX or HTML export
 * side by side and remembers them per workspace: format, entire specification vs. selected
 * files, cover page, versions (first = exported version / base of the DIFF, then 1st, 2nd,
 * ... revision with author), only changed vs. all sections, target folder and file name.
 * It replaces the former sequence of quick picks and the save dialog.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { execFile, execFileSync } = require('child_process')
const { detectBackends, getRepoRoot } = require('../../lib')
const { listBranchChoices, listBranchVersions, resolveGitRef, formatExportTimestamp, generateCRFilename } = require('./helpers')
const { coverPageOptions } = require('./coverPageSelector')
const { runDocxExport } = require('./exportDocx')
const { runHtmlExport } = require('./exportHtml')

const SETTINGS_KEY = 'specpress.exportForm'

const DEFAULT_SETTINGS = {
  format: 'docx',             // 'docx' | 'html'
  scope: 'spec',              // 'spec' | 'selection'
  coverPage: 'none',          // 'none' | 'standard' | 'cr'
  onlyChanged: true,          // DIFF: only the changed sections
  versions: [{ ref: '', label: 'Local files', author: '' }],
  folder: '',
  fileName: '',
  fileNameEdited: false,      // the user typed a file name (no automatic suggestion then)
}

/** Opens a folder in the system's file manager (no shell). */
function openFolderInOS(folder) {
  const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  execFile(cmd, [folder], () => { /* explorer.exe returns 1 even on success */ })
}

/** Sanitized commit subject for author names (as the former input box suggested). */
function authorSuggestion(repoRoot, ref, index) {
  if (!ref) return `Author${index}`
  try {
    const r = resolveGitRef(repoRoot, ref)
    if (!r) return `Rev${index}`
    const msg = execFileSync('git', ['log', '-1', '--format=%s', r.ref], { cwd: repoRoot, encoding: 'utf8' }).trim()
    const sanitized = msg.substring(0, 40)
      .replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
    return `${r.shortHash}_${sanitized}`
  } catch (e) {
    return `Rev${index}`
  }
}

class ExportForm {
  /**
   * @param {object} deps
   * @param {import('./stateManager').StateManager} deps.state
   * @param {import('./configLoader').ConfigLoader} deps.config
   * @param {vscode.ExtensionContext} deps.context
   * @param {string} deps.extensionDir
   * @param {(message: object) => void} deps.post - Sends a message to the preview webview.
   */
  constructor({ state, config, context, extensionDir, post }) {
    this.state = state
    this.config = config
    this.context = context
    this.extensionDir = extensionDir
    this.post = post
    this.selection = null       // vscode.Uri[] from the Explorer ("SpecPress: Export"), else the current file
    this._candidates = null     // { repoRoot, items }
    this._backends = null
    this.running = false
  }

  get settings() {
    return Object.assign({}, DEFAULT_SETTINGS, this.context.workspaceState.get(SETTINGS_KEY, {}))
  }

  saveSettings(s) {
    const clean = Object.assign({}, DEFAULT_SETTINGS, s)
    clean.versions = (clean.versions || []).filter(Boolean).map(v => ({ ref: String(v.ref || ''), label: String(v.label || v.ref || 'Local files'), author: String(v.author || ''), branch: String(v.branch || '') }))
    if (!clean.versions.length) clean.versions = DEFAULT_SETTINGS.versions
    this.context.workspaceState.update(SETTINGS_KEY, clean)
    return clean
  }

  /** The spec file the form refers to for "selected files" without Explorer selection. */
  currentFile() {
    const ed = this.state.currentEditor || vscode.window.activeTextEditor
    if (!ed || ed.document.uri.scheme !== 'file') return null
    const p = ed.document.uri.fsPath
    return this.config.isInsideSpecRoot(p) || /[\\/]history[\\/]CR[x\d]{4}\.json$/i.test(p) ? p : null
  }

  /** Spec root for "entire specification": the one of the current file, else the first. */
  specRoot() {
    const f = this.currentFile()
    const roots = this.config.resolveSpecRoots()
    return (f && this.config.findSpecRootFor(f)) || roots[0] || ''
  }

  /** Files/folders to export for the scope. */
  targetUris(scope) {
    if (scope === 'spec') {
      const root = this.specRoot()
      return root ? [vscode.Uri.file(root)] : []
    }
    if (this.selection && this.selection.length) return this.selection
    const f = this.currentFile()
    return f ? [vscode.Uri.file(f)] : []
  }

  relLabel(p) {
    const root = this.config.resolveSpecRoots().find(r => p.toLowerCase().startsWith(r.toLowerCase()))
    return root ? (path.relative(path.dirname(root), p) || path.basename(p)) : path.basename(p)
  }

  selectionLabel() {
    if (this.selection && this.selection.length) {
      const names = this.selection.map(u => this.relLabel(u.fsPath))
      return { text: names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '), fromExplorer: true }
    }
    const f = this.currentFile()
    return { text: f ? this.relLabel(f) : 'no specification file open in the editor', fromExplorer: false }
  }

  repoRoot() {
    const uris = this.targetUris('spec')
    const p = uris[0] ? uris[0].fsPath : (this.config.wsRoot || '')
    try { return getRepoRoot(p) } catch (e) { return null }
  }

  /** Branches of the version selection (step 1); cached until the options area is opened again. */
  branches(refresh = false) {
    const repoRoot = this.repoRoot()
    if (!repoRoot) return { repoRoot: null, items: [] }
    if (refresh || !this._candidates || this._candidates.repoRoot !== repoRoot) {
      this._candidates = { repoRoot, items: listBranchChoices(repoRoot), versions: new Map() }
    }
    return this._candidates
  }

  /** Versions of a branch (step 2), with tags. */
  branchVersions(branch) {
    const c = this.branches()
    if (!c.repoRoot) return []
    if (!c.versions.has(branch)) c.versions.set(branch, listBranchVersions(c.repoRoot, branch))
    return c.versions.get(branch)
  }

  maxVersions() {
    if (!this._backends) this._backends = detectBackends()
    const b = this._backends
    return { html: 2, docx: b.word ? 5 : b.libreoffice ? 2 : 1, docxBackend: b.word ? 'Microsoft Word' : b.libreoffice ? 'LibreOffice' : '' }
  }

  defaultFolder() {
    return this.config.getExportFolder(this.state.lastExportFolder)
  }

  /** Default file name for the settings (as the former save dialog proposed). */
  suggestName(s) {
    const ts = formatExportTimestamp()
    const repoRoot = this.repoRoot()
    const labelOf = (v) => {
      if (!v.ref) return 'local'
      if (this._candidates) {
        for (const list of this._candidates.versions.values()) {
          const c = list.find(i => i.ref === v.ref)
          if (c) return c.shortHash
        }
      }
      const r = repoRoot ? resolveGitRef(repoRoot, v.ref) : null
      return r ? r.shortHash : String(v.ref).replace(/[<>:"/\\|?*\s]/g, '_')
    }
    const labels = s.versions.map(labelOf)
    const isDiff = s.versions.length > 1
    if (s.format === 'html') {
      return isDiff ? `${ts} DIFF_${labels[0]}_vs_${labels[1]}.html`
        : labels[0] !== 'local' ? `${ts} Export_${labels[0]}.html` : `${ts} Export.html`
    }
    if (isDiff && s.coverPage === 'cr') {
      try {
        const { detectCRCoverPage, loadCRCoverPageData } = require('../../lib')
        const crPath = detectCRCoverPage(this.specRoot())
        const crName = crPath ? generateCRFilename(loadCRCoverPageData(crPath).data) : null
        if (crName) return crName
      } catch (e) { /* fall back below */ }
    }
    return isDiff ? `${ts} DIFF_${labels.join('_')}.docx`
      : labels[0] !== 'local' ? `${ts} Export_${labels[0]}.docx` : `${ts} Export.docx`
  }

  /** Everything the webview needs to render the form. */
  data(refreshCandidates = false) {
    const s = this.settings
    const specRoot = this.specRoot()
    return {
      settings: s,
      branches: this.branches(refreshCandidates).items,
      hasGit: !!this.repoRoot(),
      maxVersions: this.maxVersions(),
      coverOptions: coverPageOptions(this.config, specRoot),
      selection: this.selectionLabel(),
      specLabel: specRoot ? path.basename(specRoot) : 'no specification root',
      folder: s.folder || this.defaultFolder(),
      suggestedName: this.suggestName(s),
      running: this.running,
    }
  }

  sendData(refresh = false) {
    this.post({ type: 'spExportData', data: this.data(refresh), refreshed: refresh })
  }

  /** "SpecPress: Export" from the Explorer: preselect the selected files and show the form. */
  showForSelection(uris, format) {
    this.selection = uris && uris.length ? uris : null
    const s = this.settings
    s.scope = 'selection'
    if (format) s.format = format
    this.saveSettings(s)
    this.post({ type: 'spExportShow', data: this.data(true) })
  }

  /** Messages of the form (types spExport*). */
  async handle(msg) {
    switch (msg.type) {
      case 'spExportInit':
        // Page (re)load: cached versions; opening the options area: fresh list
        this.sendData(!!msg.refresh)
        return
      case 'spExportChange': {
        const s = this.saveSettings(msg.settings || {})
        this.post({ type: 'spExportName', name: this.suggestName(s) })
        return
      }
      case 'spExportClearSelection':
        this.selection = null
        this.sendData()
        return
      case 'spExportBranch': {
        // Only known branch names reach git
        const branch = String(msg.branch || '')
        const known = this.branches().items.some(b => b.name === branch)
        this.post({ type: 'spExportVersions', branch, versions: known ? this.branchVersions(branch) : [] })
        return
      }
      case 'spExportAuthor': {
        const author = authorSuggestion(this.repoRoot(), msg.ref || '', msg.revision || 1)
        this.post({ type: 'spExportAuthor', index: msg.index, author })
        return
      }
      case 'spExportPickFolder': {
        const s = this.settings
        // Open in the folder entered in the form, else its nearest existing parent
        let start = String(msg.folder || s.folder || this.defaultFolder() || '')
        while (start && !fs.existsSync(start) && path.dirname(start) !== start) start = path.dirname(start)
        if (!start || !fs.existsSync(start)) start = this.defaultFolder()
        const picked = await vscode.window.showOpenDialog({
          canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
          defaultUri: vscode.Uri.file(start), openLabel: 'Export here'
        })
        if (!picked || !picked[0]) return
        s.folder = picked[0].fsPath
        this.saveSettings(s)
        this.sendData()
        return
      }
      case 'spExportOpenFolder': {
        const folder = this.settings.folder || this.defaultFolder()
        if (folder && fs.existsSync(folder)) openFolderInOS(folder)
        else vscode.window.showWarningMessage(`SpecPress: The export folder does not exist: ${folder}`)
        return
      }
      case 'spExportRun':
        await this.run(msg.settings || this.settings)
        return
    }
  }

  async run(settingsFromForm) {
    if (this.running) return
    const s = this.saveSettings(settingsFromForm)
    const uris = this.targetUris(s.scope)
    if (!uris.length) {
      vscode.window.showErrorMessage(s.scope === 'spec'
        ? 'SpecPress: No specification root configured (specpress.specificationRootPath).'
        : 'SpecPress: Open a specification file in the editor, or select files in the Explorer and choose "SpecPress: Export".')
      return
    }
    const folder = s.folder || this.defaultFolder()
    const ext = s.format === 'html' ? '.html' : '.docx'
    let name = (s.fileNameEdited && s.fileName ? s.fileName : this.suggestName(s)).trim()
    name = name.replace(/[<>:"/\\|?*]/g, '_')
    if (!name.toLowerCase().endsWith(ext)) name += ext
    const outputPath = path.join(folder, name)
    try { fs.mkdirSync(folder, { recursive: true }) } catch (e) { /* reported by the export */ }
    if (fs.existsSync(outputPath)) {
      const ok = await vscode.window.showWarningMessage(`"${name}" exists already in ${folder}. Overwrite it?`, { modal: true }, 'Overwrite')
      if (ok !== 'Overwrite') return
    }
    this.state.lastExportFolder = folder

    const max = s.format === 'html' ? 2 : this.maxVersions().docx
    const versions = s.versions.slice(0, Math.max(1, max)).map(v => ({ ref: v.ref, author: v.author }))
    this.running = true
    this.post({ type: 'spExportStatus', text: `Exporting ${name} ...`, running: true })
    let ok = false
    try {
      const o = { uris, versions, coverPage: s.coverPage, onlyChanged: s.onlyChanged, outputPath }
      ok = s.format === 'html'
        ? await runHtmlExport(this.state, this.config, this.extensionDir, o)
        : await runDocxExport(this.state, this.config, this.context, o)
    } finally {
      this.running = false
    }
    this.post({ type: 'spExportStatus', text: ok ? `Exported: ${name}` : 'Export not completed (see the message).', running: false, ok })
    // New timestamp for the next export (unless the user chose the name)
    this.post({ type: 'spExportName', name: this.suggestName(s) })
  }
}

module.exports = { ExportForm, DEFAULT_SETTINGS, authorSuggestion }
