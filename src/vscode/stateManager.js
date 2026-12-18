/**
 * Consolidated state manager for the SpecPress extension.
 *
 * Replaces the scattered module-level variables with a single state object
 * that can be passed between command handlers.
 */
class StateManager {
  constructor() {
    /** @type {import('vscode').WebviewPanel|null} Singleton webview panel for preview */
    this.panel = null
    /** @type {Object|null} Lazily initialized Md2Html handler */
    this.handler = null
    /** @type {import('vscode').TextEditor|null} Currently previewed editor */
    this.currentEditor = null
    /** @type {import('vscode').Disposable|null} Listener for document text changes */
    this.updatePreview = null
    /** @type {import('vscode').Disposable|null} Listener for editor scroll position changes */
    this.scrollSync = null
    /** @type {import('vscode').Disposable|null} Listener for editor selection (cursor) changes */
    this.selectionSync = null
    /** @type {import('vscode').Disposable|null} Listener for active-editor changes (file switching) */
    this.editorFocusListener = null
    /** @type {import('vscode').Disposable|null} Listener for file saves (JSON changes) */
    this.fileSaveListener = null
    /** @type {boolean} Whether the current preview shows multiple files */
    this.isMultiFilePreview = false
    /** @type {string|null} Concatenated markdown content for multi-file export */
    this.multiFileContent = null
    /** @type {string|null} Base directory of the first file in multi-file preview */
    this.multiFileBaseDir = null
    /** @type {string[]|null} Markdown file paths used in multi-file preview for image resolution */
    this.multiFilePaths = null
    /** @type {string[]|null} All source file paths (md + asn) used in multi-file preview */
    this.multiFileAllFiles = null
    /** @type {number} Start index of rendered context window */
    this.contextStartIdx = -1
    /** @type {number} End index of rendered context window */
    this.contextEndIdx = -1
    /** @type {boolean} Tracks whether the editor or preview was last focused */
    this.lastFocusedIsEditor = true
    /** @type {import('vscode').Uri[]|null} URIs from the most recent multi-file preview */
    this.lastMultiFileUris = null
    /** @type {object|null} CommitRef from the most recent multi-file preview */
    this.lastMultiFileCommitRef = null
    /** @type {object|string|null} Baseline ref from the most recent multi-file preview */
    this.lastMultiFileBaselineRef = null
    /** @type {boolean} Whether the current multi-file preview covers a spec root */
    this.isSpecRootPreview = false
    /** @type {{file: string, line: number}|null} Last single-file position for scroll restore */
    this.restoreScrollTarget = null
    /** @type {{file: string, line: number}|null} Target to position the single-file preview at
     *  once the webview reports it is ready (deterministic replacement for racy timers). */
    this.pendingScrollTarget = null
    /** @type {{file: string|null, line: number}|null} Last right-clicked element's source info */
    this.lastContextTarget = null
    /** @type {string|null} Last folder chosen for export, remembered across exports within a session */
    this.lastExportFolder = null
    /** @type {boolean} Whether auto-preview is active */
    this.autoPreviewActive = false
    /** @type {string|null} Baseline commit for change tracking (null = disabled) */
    this.changeTrackingCommit = null
    /** @type {string|null} Short hash of the change tracking baseline commit */
    this.changeTrackingShortHash = null
    /** @type {string|null} Repo root for change tracking */
    this.changeTrackingRepoRoot = null
    /** @type {import('../../lib/common/fileResolver').FileResolver|null} Resolver for baseline files */
    this.changeTrackingResolver = null
    /** @type {string|null} Key of the git diff editor the preview follows (specpress.followDiffEditor) */
    this._diffFollowKey = null
    /** @type {string|null} Key of a shown diff for which the user chose change tracking manually */
    this._diffOverrideKey = null
    /** @type {object|null} The followed commit-vs-commit diff (for scroll sync of the static comparison) */
    this._staticDiff = null
    /** @type {boolean} Next setupPreview() must re-render even if the followed diff did not change */
    this._forcePreviewRefresh = false
    /** @type {boolean} True while the preview is the static comparison of a commit-vs-commit diff */
    this._diffStatic = false
    /** @type {{commit, shortHash, repoRoot, resolver}|null} Change tracking from before the diff editor was followed */
    this._savedTracking = null
    /** @type {Function|null} Called after onPanelDisposed() restored the saved change tracking */
    this.onTrackingRestored = null
    /** @type {string[]} Files in current preview context (current + neighbors) */
    this.contextFiles = []
    /** @type {number} Index of current editor file in contextFiles */
    this.currentFileIndex = -1
    /** @type {Map<string,string>} Cache of rendered HTML for adjacent files */
    this.adjacentFileCache = new Map()
    /** @type {import('vscode').ViewColumn|null} Last known editor column of the preview
     *  panel. Tracked while the panel is visible because WebviewPanel.viewColumn becomes
     *  undefined once the panel is hidden (e.g. covered by a text editor in its group). */
    this.previewViewColumn = null

    // --- Transient runtime flags (set/cleared during scroll & preview operations) ------
    /** @type {number} >0 while the preview is being scrolled programmatically by the
     *  editor→preview sync (suppresses the reverse sync). */
    this.editorScrollingCount = 0
    /** @type {number} >0 while the editor is being scrolled programmatically by the
     *  preview→editor sync (suppresses the reverse sync). */
    this.previewScrollingCount = 0
    /** @type {boolean} True while a context-window reload is in flight (serializes slides). */
    this._loadingContext = false
    /** @type {boolean} True while relocating an editor out of the preview column. */
    this._relocatingEditor = false
    /** @type {boolean} True while intentionally replacing the panel (suppresses reset). */
    this._replacingPanel = false
    /** @type {boolean} True while a preview→editor switch is opening a doc (suppresses rebuild). */
    this._suppressPreviewRebuild = false
    /** @type {{file: string, line: number}|null} Debounced preview→editor cross-file target. */
    this._pendingCrossFileSwitch = null
    /** @type {ReturnType<typeof setTimeout>|null} Debounce timer for the cross-file switch. */
    this._crossFileSwitchTimer = null
    /** @type {ReturnType<typeof setTimeout>|null} Debounce timer for cursor-driven preview sync. */
    this._cursorSyncTimer = null
    /** @type {number} Date.now()-based deadline until which cursor-driven sync takes
     *  priority over the plain scroll-driven sync (see previewManager.js). */
    this._cursorSyncActiveUntil = 0
  }

  /** Disposes listeners and resets preview-related state. */
  disposeListeners() {
    if (this.updatePreview) this.updatePreview.dispose()
    if (this.scrollSync) this.scrollSync.dispose()
    if (this.selectionSync) this.selectionSync.dispose()
    if (this.editorFocusListener) this.editorFocusListener.dispose()
    if (this.fileSaveListener) this.fileSaveListener.dispose()
    if (this._crossFileSwitchTimer) {
      clearTimeout(this._crossFileSwitchTimer)
      this._crossFileSwitchTimer = null
      this._pendingCrossFileSwitch = null
    }
    if (this._cursorSyncTimer) {
      clearTimeout(this._cursorSyncTimer)
      this._cursorSyncTimer = null
    }
    this.updatePreview = null
    this.scrollSync = null
    this.selectionSync = null
    this.editorFocusListener = null
    this.fileSaveListener = null
  }

  /** Resets all multi-file state. */
  resetMultiFileState() {
    this.multiFileContent = null
    this.multiFileBaseDir = null
    this.multiFilePaths = null
    this.multiFileAllFiles = null
    this.contextFiles = []
    this.currentFileIndex = -1
    this.adjacentFileCache.clear()
  }

  /** Called when the panel is disposed. */
  onPanelDisposed() {
    // If we are intentionally replacing the panel, don't reset state —
    // the new panel is already being set up by the caller.
    if (this._replacingPanel) return
    this.panel = null
    this.autoPreviewActive = false
    this.disposeListeners()
    this.resetMultiFileState()
    this._diffFollowKey = null
    this._diffStatic = false
    this._diffOverrideKey = null
    this._staticDiff = null
    if (this.restoreTrackingAfterDiff() && this.onTrackingRestored) this.onTrackingRestored()
  }

  /** Saves the current change tracking before a diff editor's versions are applied (once per diff). */
  saveTrackingForDiff() {
    if (this._savedTracking) return
    this._savedTracking = {
      commit: this.changeTrackingCommit,
      shortHash: this.changeTrackingShortHash,
      repoRoot: this.changeTrackingRepoRoot,
      resolver: this.changeTrackingResolver
    }
  }

  /**
   * Restores the change tracking saved by saveTrackingForDiff().
   * @returns {boolean} true if something was restored.
   */
  restoreTrackingAfterDiff() {
    const saved = this._savedTracking
    if (!saved) return false
    this._savedTracking = null
    this.changeTrackingCommit = saved.commit
    this.changeTrackingShortHash = saved.shortHash
    this.changeTrackingRepoRoot = saved.repoRoot
    this.changeTrackingResolver = saved.resolver
    return true
  }
}

module.exports = { StateManager }
