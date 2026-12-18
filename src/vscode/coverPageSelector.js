const vscode = require('vscode')
const path = require('path')
const { detectCRCoverPage, loadCRCoverPageData } = require('../../lib')
/**
 * Prompts the user to select a cover page type for export.
 * Detects available options (CR cover page, standard front page) and presents them.
 *
 * @param {import('./configLoader').ConfigLoader} config - Configuration loader
 * @param {string} specRoot - Specification root path (or empty string if none)
 * @returns {Promise<{type: 'cr'|'standard'|'none', crData?: Object, frontPage?: Object}|null>}
 *   Returns null if user cancelled or dismissed the CR validation warning,
 *   otherwise an object with type and optional data
 */
async function selectCoverPage(config, specRoot) {
  const crFilePath = specRoot ? detectCRCoverPage(specRoot) : null
  const hasFrontPageData = config.loadFrontPageData() !== null

  const options = []

  if (crFilePath) {
    const tdocPattern = config.getTdocPattern()
    const crResult = loadCRCoverPageData(crFilePath, tdocPattern ? { tdocPattern } : {})
    options.push({
      label: `$(file) CR Cover Page (${path.basename(crFilePath)})`,
      description: '',
      value: 'cr',
      crData: crResult.data,
      errors: crResult.errors,
      crFilePath
    })
  }

  options.push({ label: '$(circle-slash) No Cover Page', description: '', value: 'none' })

  if (hasFrontPageData) {
    options.push({ label: '$(book) Standard Front Page', description: '', value: 'standard' })
  }

  if (options.length === 1) return { type: 'none' }

  const choice = await vscode.window.showQuickPick(options, { placeHolder: 'Select cover page type for export' })
  if (!choice) return null

  if (choice.value === 'cr') {
    if (choice.errors && choice.errors.length > 0) {
      const msg = `CR cover page has validation issues:\n\n${choice.errors.join('\n')}\n\nThe cover page will be included as-is.`
      const action = await vscode.window.showWarningMessage(msg, { modal: true }, 'Continue', 'Open CR meta data')
      if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(choice.crFilePath))
      if (!action || action === 'Open CR meta data') return null
    }
    return { type: 'cr', crData: choice.crData, crFilePath: choice.crFilePath }
  }
  if (choice.value === 'standard') {
    const data = config.loadFrontPageData()
    if (data) return { type: 'standard', frontPage: data }
  }
  return { type: 'none' }
}

/**
 * Cover page options available for a specification root (for the export form).
 * @returns {{value: 'none'|'standard'|'cr', label: string}[]}
 */
function coverPageOptions(config, specRoot) {
  const options = [{ value: 'none', label: 'No cover page' }]
  if (config.loadFrontPageData() !== null) options.push({ value: 'standard', label: 'Standard front page' })
  const crFilePath = specRoot ? detectCRCoverPage(specRoot) : null
  if (crFilePath) options.push({ value: 'cr', label: `CR cover page (${path.basename(crFilePath)})` })
  return options
}

/**
 * Loads the data of the chosen cover page without asking (export form). A CR cover page
 * with validation issues asks once whether to continue, as the former picker did.
 * @param {'none'|'standard'|'cr'} type
 * @returns {Promise<{frontPageData: object|null, crCoverPageData: object|null}|null>} null = cancelled
 */
async function resolveCoverPage(config, specRoot, type) {
  if (type === 'standard') {
    const data = config.loadFrontPageData()
    return { frontPageData: data || null, crCoverPageData: null }
  }
  if (type === 'cr') {
    const crFilePath = specRoot ? detectCRCoverPage(specRoot) : null
    if (!crFilePath) {
      vscode.window.showWarningMessage('SpecPress: No CR meta data file (history/CRxxxx.json) found; exporting without cover page.')
      return { frontPageData: null, crCoverPageData: null }
    }
    const tdocPattern = config.getTdocPattern()
    const crResult = loadCRCoverPageData(crFilePath, tdocPattern ? { tdocPattern } : {})
    if (crResult.errors && crResult.errors.length > 0) {
      const msg = `CR cover page has validation issues:\n\n${crResult.errors.join('\n')}\n\nThe cover page will be included as-is.`
      const action = await vscode.window.showWarningMessage(msg, { modal: true }, 'Continue', 'Open CR meta data')
      if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(crFilePath))
      if (action !== 'Continue') return null
    }
    // "Current version" must be the latest version of the target release, merged into this branch
    const versionProblems = await crVersionProblems(specRoot)
    if (versionProblems.length) {
      const action = await vscode.window.showWarningMessage('The CR is not based on the latest version of its release.',
        { modal: true, detail: versionProblems.join('\n\n') + '\n\nThe CR cover page shows "Current version" as written in the CR meta data.' },
        'Export anyway', 'Open CR meta data')
      if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(crFilePath))
      if (action !== 'Export anyway') return null
    }
    return { frontPageData: null, crCoverPageData: crResult.data }
  }
  return { frontPageData: null, crCoverPageData: null }
}

/** Problems of "Current version" against the target release branch (see gitBranches.checkCRVersion). */
async function crVersionProblems(specRoot) {
  try {
    const { getRepoRoot } = require('../../lib')
    const { checkCRVersion } = require('./gitBranches')
    const result = await checkCRVersion(getRepoRoot(specRoot), specRoot)
    return result ? result.problems : []
  } catch (e) {
    return [] // no git repository, or git failed: no check
  }
}

module.exports = { selectCoverPage, coverPageOptions, resolveCoverPage, crVersionProblems }
