/**
 * Entry point of the SpecPress extension: creates the shared configuration and state, and
 * activates the parts of the extension (see src/vscode/activation/):
 *
 * - previewSetup.js: the preview side bar with the export form and "Releases and CRs";
 * - previewCommands.js: commands of the preview, multi-page preview, change tracking, export;
 * - commentSetup.js: the comment system and its commands;
 * - languageFeatures.js: section numbers, cross references, link check, curly quotation marks,
 *   JsonTable editor, band combination pane;
 * - workspaceSetup.js: debug logging and the listeners of the workspace.
 *
 * The command that initializes a new specification workspace is in src/vscode/initWorkspace.js.
 */
const path = require('path')
const { ConfigLoader } = require('./vscode/configLoader')
const { StateManager } = require('./vscode/stateManager')
const { setupPreviewSideBar } = require('./vscode/activation/previewSetup')
const { registerPreviewCommands } = require('./vscode/activation/previewCommands')
const { setupComments } = require('./vscode/activation/commentSetup')
const { registerLanguageFeatures } = require('./vscode/activation/languageFeatures')
const { setupLogging, registerWorkspaceListeners, stopCleanupTimers } = require('./vscode/activation/workspaceSetup')
const { registerInitWorkspace } = require('./vscode/initWorkspace')

const config = new ConfigLoader()
const state = new StateManager()

/**
 * Activates the extension. Registers all commands and listeners.
 *
 * @param {import('vscode').ExtensionContext} context - The extension context provided by VSCode.
 */
function activate(context) {
  const extensionDir = path.join(__dirname, '..')
  const base = { context, config, state, extensionDir }

  const { previewMgr, exportForm, openExportForm, refreshAfterInit } = setupPreviewSideBar(base)
  setupLogging(base)
  registerInitWorkspace({ ...base, onCreated: refreshAfterInit })
  setupComments(base)
  const { sectionDecorationProvider, sectionDiagnostics } = registerLanguageFeatures(base)
  registerPreviewCommands({ ...base, previewMgr, exportForm, openExportForm })
  registerWorkspaceListeners({ ...base, previewMgr, exportForm, sectionDecorationProvider, sectionDiagnostics })
}

function deactivate() {
  // Pending diagram cache cleanups (debounced after saves)
  stopCleanupTimers()
}

module.exports = { activate, deactivate }
