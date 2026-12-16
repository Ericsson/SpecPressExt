const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { collectReferenceTargets, buildReferenceLink } = require('../../lib')

const KINDS = [
  { kind: 'heading', label: '$(list-tree) Heading', noun: 'headings' },
  { kind: 'figure', label: '$(file-media) Figure', noun: 'figures' },
  { kind: 'table', label: '$(table) Table', noun: 'tables' },
]

const pathKey = (p) => {
  const n = path.normalize(p)
  return process.platform === 'win32' ? n.toLowerCase() : n
}

/**
 * Picker label of a reference target with its resolved number.
 * @param {{kind: string, number: string, title: string}} t
 */
function targetLabel(t) {
  if (t.kind === 'figure') return `Figure ${t.number}: ${t.title}`
  if (t.kind === 'table') return `Table ${t.number}: ${t.title}`
  return `${t.number} ${t.title}`
}

/**
 * "SpecPress: Insert Reference" — inserts a cross reference to a heading, figure or
 * table of the specification at the cursor, e.g. `[x](../03%20Diagrams.md#Figure-x.x.1-2)`.
 * SpecPress replaces the link text `x` by the resolved number when rendering. If text
 * is selected, it is used as link text instead.
 *
 * @param {import('./configLoader').ConfigLoader} config
 */
async function insertReference(config) {
  const editor = vscode.window.activeTextEditor
  if (!editor || editor.document.languageId !== 'markdown') {
    vscode.window.showErrorMessage('SpecPress: Open a markdown file of the specification to insert a reference.')
    return
  }
  const fromFile = editor.document.uri.fsPath
  const specRoot = config.getSpecRootForFile(fromFile)
  if (!specRoot) {
    vscode.window.showWarningMessage('SpecPress: References need derived section numbers — the file must be inside "specpress.specificationRootPath" and "specpress.deriveSectionNumbers" must be enabled.')
    return
  }

  // Open (possibly unsaved) documents take precedence over the files on disk
  const openDocs = new Map(vscode.workspace.textDocuments.map(d => [pathKey(d.uri.fsPath), d]))
  const readFile = (p) => {
    const doc = openDocs.get(pathKey(p))
    return doc ? doc.getText() : fs.readFileSync(p, 'utf8')
  }
  let targets
  try {
    targets = collectReferenceTargets(specRoot, { readFile })
  } catch (e) {
    vscode.window.showErrorMessage(`SpecPress: Could not collect the headings, figures and tables: ${e.message}`)
    return
  }

  const kindItems = KINDS.map(k => {
    const count = targets.filter(t => t.kind === k.kind).length
    return { ...k, description: `${count} ${k.noun}` }
  })
  const kind = await vscode.window.showQuickPick(kindItems, { placeHolder: 'Insert a reference to a …' })
  if (!kind) return

  const items = targets.filter(t => t.kind === kind.kind).map(t => ({
    label: targetLabel(t),
    description: path.relative(specRoot, t.file).replace(/\\/g, '/') + (pathKey(t.file) === pathKey(fromFile) ? ' (this file)' : ''),
    target: t,
  }))
  if (!items.length) {
    vscode.window.showInformationMessage(`SpecPress: The specification has no numbered ${kind.noun}.`)
    return
  }
  const choice = await vscode.window.showQuickPick(items, {
    placeHolder: `Type to filter the ${kind.noun} (number, title or file)`,
    matchOnDescription: true,
  })
  if (!choice) return

  const selected = editor.document.getText(editor.selection)
  const text = selected && !/[\[\]\n]/.test(selected) ? selected : 'x'
  const link = buildReferenceLink(choice.target, fromFile, text)
  await editor.edit(eb => eb.replace(editor.selection, link))
}

module.exports = { insertReference, targetLabel }
