const vscode = require('vscode')
const path = require('path')
const { detectCRCoverPage, loadCRCoverPageData, loadCRCoverPageDataFromCommit } = require('../../lib')
const { withDerivedFrontPage } = require('./frontPageFields')
/**
 * Prompts the user to select a cover page type for export.
 * Detects available options (CR cover page, standard front page) and presents them.
 *
 * @param {import('./configLoader').ConfigLoader} config - Configuration loader
 * @param {string} specRoot - Specification root path (or empty string if none)
 * @param {{repoRoot?: string|null, ref?: string}} [source] - Shown version (see findCRSource)
 * @returns {Promise<{type: 'cr'|'standard'|'none', crData?: Object, frontPage?: Object}|null>}
 *   Returns null if user cancelled or dismissed the CR validation warning,
 *   otherwise an object with type and optional data
 */
async function selectCoverPage(config, specRoot, source = {}) {
  // The CR meta data of the shown version (working copy, or a commit of e.g. a CR branch)
  const cr = await findCRSource(config, source.repoRoot || null, specRoot, source.ref || '').catch(() => null)
  const hasFrontPageData = config.loadFrontPageData() !== null

  const options = []

  if (cr && cr.data) {
    options.push({
      label: `$(file) ${cr.label.replace(/^CR cover page/, 'CR Cover Page')}`,
      description: '',
      value: 'cr',
      crData: cr.data,
      errors: cr.errors,
      crFilePath: cr.filePath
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
      const action = await vscode.window.showWarningMessage(msg, { modal: true }, ...(choice.crFilePath ? ['Continue', 'Open CR meta data'] : ['Continue']))
      if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(choice.crFilePath))
      if (!action || action === 'Open CR meta data') return null
    }
    return { type: 'cr', crData: choice.crData, crFilePath: choice.crFilePath }
  }
  if (choice.value === 'standard') {
    // RELEASE, VERSION and DATE of the shown version (derived from git)
    const data = await withDerivedFrontPage(config.loadFrontPageData(), { repoRoot: source.repoRoot || null, specRoot, revision: source.ref || null })
    if (data) return { type: 'standard', frontPage: data }
  }
  return { type: 'none' }
}

/**
 * The draft CR meta data (history/CRxxxx.json) of the exported version: of the working
 * copy, or of a commit (e.g. the last version of a CR branch, exported from another
 * branch without switching to it).
 * @param {object} config
 * @param {string|null} repoRoot
 * @param {string} specRoot
 * @param {string} [ref] - Commit of the exported version; ''/'local' = working copy.
 * @returns {Promise<null|{label: string, data: object|null, errors: string[], filePath: string|null, ref: string}>}
 */
async function findCRSource(config, repoRoot, specRoot, ref = '') {
  if (!specRoot) return null
  const tdocPattern = config.getTdocPattern()
  const opts = tdocPattern ? { tdocPattern } : {}
  if (!ref || ref === 'local') {
    const crFilePath = detectCRCoverPage(specRoot)
    if (!crFilePath) return null
    const r = loadCRCoverPageData(crFilePath, opts)
    return { label: `CR cover page (${path.basename(crFilePath)})`, data: r.data, errors: r.errors || [], filePath: crFilePath, ref: '' }
  }
  const r = await loadCRCoverPageDataFromCommit(repoRoot, specRoot, ref, opts)
  if (!r) return null
  const short = /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
  return { label: `CR cover page (${path.basename(r.file)} of ${short})`, data: r.data, errors: r.errors || [], filePath: null, ref }
}

/**
 * Cover page options available for a specification root (for the export form).
 * @param {object} [cr] - See findCRSource(); undefined: the working copy's CR meta data.
 * @returns {{value: 'none'|'standard'|'cr', label: string}[]}
 */
function coverPageOptions(config, specRoot, cr) {
  const options = [{ value: 'none', label: 'No cover page' }]
  if (config.loadFrontPageData() !== null) options.push({ value: 'standard', label: 'Standard front page' })
  if (cr === undefined) {
    const crFilePath = specRoot ? detectCRCoverPage(specRoot) : null
    if (crFilePath) options.push({ value: 'cr', label: `CR cover page (${path.basename(crFilePath)})` })
  } else if (cr) {
    options.push({ value: 'cr', label: cr.label })
  }
  return options
}

/**
 * Loads the data of the chosen cover page without asking (export form). A CR cover page
 * with validation issues asks once whether to continue, as the former picker did.
 * @param {'none'|'standard'|'cr'} type
 * @param {{repoRoot?: string|null, ref?: string}} [source] - Exported (newest) version: its
 *   CR meta data is used (see findCRSource).
 * @returns {Promise<{frontPageData: object|null, crCoverPageData: object|null}|null>} null = cancelled
 */
async function resolveCoverPage(config, specRoot, type, source = {}) {
  if (type === 'standard') {
    // RELEASE, VERSION and DATE of the exported version (derived from git)
    const data = await withDerivedFrontPage(config.loadFrontPageData(), { repoRoot: source.repoRoot || null, specRoot, revision: source.ref || null })
    return { frontPageData: data || null, crCoverPageData: null }
  }
  if (type === 'cr') {
    const ref = source.ref && source.ref !== 'local' ? source.ref : ''
    const cr = await findCRSource(config, source.repoRoot || null, specRoot, ref)
    if (!cr || !cr.data) {
      const where = ref ? ` in the exported version (${ref.slice(0, 12)})` : ''
      if (cr && cr.errors.length) vscode.window.showWarningMessage(`SpecPress: The CR meta data cannot be read: ${cr.errors.join('; ')}. Exporting without cover page.`)
      else vscode.window.showWarningMessage(`SpecPress: No CR meta data file (history/CRxxxx.json) found${where}; exporting without cover page.`)
      return { frontPageData: null, crCoverPageData: null }
    }
    const buttons = cr.filePath ? ['Continue', 'Open CR meta data'] : ['Continue']
    if (cr.errors.length > 0) {
      const msg = `CR cover page has validation issues:\n\n${cr.errors.join('\n')}\n\nThe cover page will be included as-is.`
      const action = await vscode.window.showWarningMessage(msg, { modal: true }, ...buttons)
      if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(cr.filePath))
      if (action !== 'Continue') return null
    }
    // The current version of the CR's release (derived) must be merged into this branch.
    // Checked for the working copy (its branch); an exported commit of another branch is shown as it is.
    if (!ref) {
      const versionProblems = await crVersionProblems(specRoot)
      if (versionProblems.length) {
        const action = await vscode.window.showWarningMessage('The CR has problems with its release.',
          { modal: true, detail: versionProblems.join('\n\n') },
          'Export anyway', 'Open CR meta data')
        if (action === 'Open CR meta data') await vscode.window.showTextDocument(vscode.Uri.file(cr.filePath))
        if (action !== 'Export anyway') return null
      }
    }
    return { frontPageData: null, crCoverPageData: cr.data }
  }
  return { frontPageData: null, crCoverPageData: null }
}
/** Problems of the CR against the current version of its release (see gitBranches.checkCRVersion). */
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

module.exports = { selectCoverPage, coverPageOptions, resolveCoverPage, crVersionProblems, findCRSource }
