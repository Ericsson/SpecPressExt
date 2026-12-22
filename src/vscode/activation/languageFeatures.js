/**
 * Activation: editor features for the specification files: section numbers (Explorer
 * tooltips, Outline view, hovers, diagnostics with quick fixes, completion), cross
 * references, the live link check, curly quotation marks (warnings, quick fixes, fix on save),
 * the JsonTable editor and the band combination pane.
 */
const vscode = require('vscode')
const { JsonTableEditorProvider } = require('../jsonTableEditor')
const { initializeBandCombinationPane } = require('../bandcombinations/bcInitializer')
const { SectionDecorationProvider } = require('../sectionDecorationProvider')
const { SectionSymbolProvider } = require('../sectionSymbolProvider')
const { SectionHoverProvider } = require('../sectionHoverProvider')
const { SectionDiagnostics } = require('../sectionDiagnostics')
const { CurlyQuoteCheck } = require('../curlyQuotes')
const { ReferenceHoverProvider, LiveLinkCheck } = require('../referenceTools')
const { HeadingCompletionProvider, TRIGGER_CHARACTERS: HeadingCompletionTriggers } = require('../headingCompletionProvider')

/**
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {import('../configLoader').ConfigLoader} o.config
 * @param {import('../stateManager').StateManager} o.state
 * @returns {{sectionDecorationProvider: SectionDecorationProvider, sectionDiagnostics: SectionDiagnostics}}
 *   Refreshed when the settings change (see workspaceSetup.js).
 */
function registerLanguageFeatures({ context, config, state }) {
  // Register JsonTable custom editor
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      JsonTableEditorProvider.viewType,
      new JsonTableEditorProvider(context),
      { supportsMultipleEditorsPerDocument: false }
    )
  )

  // Initialize Band Combination pane
  initializeBandCombinationPane(context, state, config)

  // Register section number tooltip decorations for the explorer
  const sectionDecorationProvider = new SectionDecorationProvider(config)
  context.subscriptions.push(
    vscode.window.registerFileDecorationProvider(sectionDecorationProvider),
    sectionDecorationProvider
  )

  // Register document symbol provider to show resolved headings in the Outline view
  context.subscriptions.push(
    vscode.languages.registerDocumentSymbolProvider(
      { language: 'markdown' },
      new SectionSymbolProvider(config),
      { label: 'SpecPress' }
    )
  )

  // Register hover provider to show resolved section headings on x-placeholder lines
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(
      { language: 'markdown' },
      new SectionHoverProvider(config)
    ),
    // Cross references: derived number and heading/caption text of the target as tooltip
    vscode.languages.registerHoverProvider({ language: 'markdown' }, new ReferenceHoverProvider(config))
  )

  // Linked files and cross references of open markdown files, checked while editing (Problems panel)
  new LiveLinkCheck(config).register(context)

  // Section numbering problems as diagnostics (Problems panel) with quick fixes
  const sectionDiagnostics = new SectionDiagnostics(config)
  sectionDiagnostics.register(context)

  // Curly quotation marks: warnings, quick fixes and source.fixAll.specpress (e.g. on save)
  const curlyQuoteCheck = new CurlyQuoteCheck(config)
  curlyQuoteCheck.register(context)

  // Heading and figure/table caption auto-completion with x-placeholders and numbers
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      { language: 'markdown' },
      new HeadingCompletionProvider(config),
      ...HeadingCompletionTriggers
    )
  )

  return { sectionDecorationProvider, sectionDiagnostics }
}

module.exports = { registerLanguageFeatures }
