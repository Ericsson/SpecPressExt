/**
 * Command "SpecPress: Initialize New Specification Workspace" (specpress.initWorkspace):
 * populates an empty workspace folder with the folders and files of a new SpecPress
 * specification repository (specification tree with preface, front page data, workspace
 * settings, README, git attributes).
 *
 * The command is meant to be run once, right after creating a new repository. It aborts if
 * the workspace folder is not empty (a `.git` folder is ignored) and asks for confirmation
 * before writing anything. Existing files are never overwritten.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { logger } = require('./logger')

/** Folder name of the specification root inside the workspace. */
const SPEC_ROOT = 'specification'

/** Entries of the workspace folder that do not count as content. */
const IGNORED_ENTRIES = new Set(['.git'])

/** Folders created by the command, relative to the workspace folder. */
const FOLDERS = [
  SPEC_ROOT,
  `${SPEC_ROOT}/history`,
  `${SPEC_ROOT}/assets`,
  `${SPEC_ROOT}/00 preface`,
  'comments',
  'cached',
  '.vscode',
  'export',
]

/**
 * Contents of the files created by the command.
 *
 * @param {Date} [now=new Date()] - Date used for the DATE field of the front page.
 * @returns {Record<string, string>} Relative file path (forward slashes) → file content.
 */
function buildWorkspaceFiles(now = new Date()) {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  const settings = {
    'specpress.specificationRootPath': SPEC_ROOT,
    'specpress.multiPagePreviewDefaultPath': SPEC_ROOT,
    'specpress.deriveSectionNumbers': true,
    'specpress.frontPageData': `${SPEC_ROOT}/assets/specFrontPage.json`,
    'specpress.commentFolder': 'comments',
    'specpress.defaultExportFolder': 'export',
    'explorer.sortOrder': 'mixed',
    'editor.wordWrap': 'bounded',
    'editor.wordWrapColumn': 240,
    'editor.wrappingIndent': 'indent',
    '[markdown]': {
      'editor.tabSize': 2,
      'editor.wrappingIndent': 'indent',
    },
  }

  const frontPage = {
    SPEC_NUMBER: 'TS xx.xxx',
    VERSION: 'V0.0.1',
    DATE: date,
    TSG: 'Technical Specification Group Radio Access Network',
    TITLE: 'Title of the specification',
    DOC_TYPE: 'Technical Specification',
    RELEASE: 'Release 20',
    KEYWORDS: '6G',
  }

  return {
    '.vscode/settings.json': JSON.stringify(settings, null, 4) + '\n',

    [`${SPEC_ROOT}/assets/specFrontPage.json`]: JSON.stringify(frontPage, null, 2) + '\n',

    [`${SPEC_ROOT}/00 preface/02 Contents.md`]: [
      '# Contents',
      '',
      '{TableOfContent(1-4)}',
      '',
      '<!-- SpecPress renders the table of contents in the multi-page preview and in the HTML/DOCX exports. -->',
      '',
    ].join('\n'),

    [`${SPEC_ROOT}/00 preface/03 Foreword.md`]: [
      '# Foreword',
      '',
      'This Technical Specification has been produced by the 3rd Generation Partnership Project (3GPP).',
      '',
      'The contents of the present document are subject to continuing work within the TSG and may change following formal TSG approval. Should the TSG modify the contents of the present document, it will be re-released by the TSG with an identifying change of release date and an increase in version number as follows:',
      '',
      '- Version x.y.z, where:',
      '  - x the first digit:',
      '    - 1 presented to TSG for information;',
      '    - 2 presented to TSG for approval;',
      '    - 3 or greater indicates TSG approved document under change control.',
      '  - y the second digit is incremented for all changes of substance, i.e. technical enhancements, corrections, updates, etc.',
      '  - z the third digit is incremented when editorial only changes have been incorporated in the document.',
      '',
    ].join('\n'),

    [`${SPEC_ROOT}/00 preface/04 References.md`]: [
      '# References',
      '',
      'The following documents contain provisions which, through reference in this text, constitute provisions of the present document.',
      '',
      '- References are either specific (identified by date of publication, edition number, version number, etc.) or non-specific.',
      '- For a specific reference, subsequent revisions do not apply.',
      '- For a non-specific reference, the latest version applies. In the case of a reference to a 3GPP document (including a GSM document), a non-specific reference implicitly refers to the latest version of that document *in the same Release as the present document*.',
      '',
      'The references of the present document:',
      '',
      '- [1] 3GPP TR 21.905: "Vocabulary for 3GPP Specifications".',
      '',
    ].join('\n'),

    [`${SPEC_ROOT}/01 Introduction.md`]: [
      '# x Introduction',
      '',
      'Describe the scope of the present document here.',
      '',
      '<!-- With "specpress.deriveSectionNumbers", the "x" in the heading is replaced by the section number derived from the leading numbers of the folder and file names. -->',
      '',
    ].join('\n'),

    'README.md': [
      '# Specification repository',
      '',
      'This repository contains a specification authored as a set of Markdown, ASN.1 and JSON files. It is edited and rendered with the [SpecPress extension for VS Code](https://github.com/Ericsson/SpecPressExt).',
      '',
      '## Structure',
      '',
      `- [${SPEC_ROOT}](${SPEC_ROOT}/) - the specification itself. Folders and files are sorted by their leading numbers, which also give the section numbers.`,
      `  - [00 preface](${encodeURI(`${SPEC_ROOT}/00 preface`)}/) - unnumbered sections: contents, foreword, references.`,
      `  - [assets](${SPEC_ROOT}/assets/) - images, tables and other files used by the specification, and the front page data \`specFrontPage.json\`.`,
      `  - [history](${SPEC_ROOT}/history/) - meta data of the change requests (\`CRxxxx.json\`).`,
      '- `comments` - review comments created with SpecPress.',
      '- `cached` - rendered diagrams (generated by SpecPress).',
      '- `export` - HTML and DOCX exports (not under version control).',
      '- `.vscode/settings.json` - SpecPress settings of this workspace.',
      '',
    ].join('\n'),

    '.gitignore': [
      'export/',
      '.DS_Store',
      'Thumbs.db',
      '',
    ].join('\n'),

    '.gitattributes': [
      '# Force LF line endings for all text content, regardless of platform or local',
      '# core.autocrlf settings. This keeps diagram cache hashes and committed bytes',
      '# identical across Windows/macOS/Linux contributors and across git checkout vs.',
      '# git archive (used by SpecPress DOCX/HTML diff exports).',
      '* text=auto eol=lf',
      '',
      '# Binary formats are never modified or diffed as text.',
      '*.png  binary',
      '*.jpg  binary',
      '*.jpeg binary',
      '*.gif  binary',
      '*.docx binary',
      '*.pdf  binary',
      '*.zip  binary',
      '',
    ].join('\n'),
  }
}

/**
 * Entries of a folder that count as content (everything except `.git`).
 *
 * @param {string} dir - Absolute folder path.
 * @returns {string[]}
 */
function contentEntries(dir) {
  return fs.readdirSync(dir).filter(name => !IGNORED_ENTRIES.has(name))
}

/**
 * Creates the folders and files of a new specification workspace in `rootDir`.
 * Fails (without overwriting) if one of the files already exists.
 *
 * @param {string} rootDir - Absolute path of the workspace folder.
 * @param {Date} [now]
 * @returns {string[]} Relative paths of the created files.
 */
function createWorkspace(rootDir, now) {
  for (const folder of FOLDERS) fs.mkdirSync(path.join(rootDir, folder), { recursive: true })
  const files = buildWorkspaceFiles(now)
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(rootDir, rel), content, { encoding: 'utf8', flag: 'wx' })
  }
  return Object.keys(files)
}

/** Picks the workspace folder to initialize (asks if there are several). */
async function pickWorkspaceFolder() {
  const folders = vscode.workspace.workspaceFolders || []
  if (folders.length === 0) return undefined
  if (folders.length === 1) return folders[0]
  return vscode.window.showWorkspaceFolderPick({ placeHolder: 'Workspace folder for the new SpecPress specification' })
}

/**
 * The command handler.
 *
 * @param {() => (void|Promise<void>)} [onCreated] - Called after the files were written
 *   (refreshes the preview side bar).
 */
async function initWorkspace(onCreated) {
  const folder = await pickWorkspaceFolder()
  if (!folder) {
    if (!(vscode.workspace.workspaceFolders || []).length) {
      vscode.window.showErrorMessage('SpecPress: Open an empty folder first (File > Open Folder), then run this command again.')
    }
    return
  }
  const rootDir = folder.uri.fsPath

  let entries
  try {
    entries = contentEntries(rootDir)
  } catch (e) {
    vscode.window.showErrorMessage(`SpecPress: Cannot read the workspace folder "${rootDir}": ${e.message}`)
    return
  }
  if (entries.length) {
    const shown = entries.slice(0, 5).join(', ') + (entries.length > 5 ? ', ...' : '')
    vscode.window.showErrorMessage(
      `SpecPress: The workspace folder "${rootDir}" is not empty (${shown}). A new SpecPress workspace can only be created in an empty folder.`
    )
    return
  }

  const choice = await vscode.window.showInformationMessage(
    `Create a new SpecPress workspace in "${rootDir}"?`,
    {
      modal: true,
      detail: `Creates the specification tree "${SPEC_ROOT}" (with preface, assets and history), the folders comments, cached and export, `
        + '.vscode/settings.json with the SpecPress settings, README.md, .gitignore and .gitattributes.',
    },
    'Create'
  )
  if (choice !== 'Create') return

  let created
  try {
    created = createWorkspace(rootDir)
  } catch (e) {
    logger.log('initWorkspace: ' + e.message)
    vscode.window.showErrorMessage(`SpecPress: Creating the workspace failed: ${e.message}`)
    return
  }
  logger.log(`initWorkspace: created ${created.length} files in ${rootDir}`)
  await vscode.commands.executeCommand('setContext', 'specpress.workspaceEmpty', false)
  if (onCreated) Promise.resolve(onCreated()).catch(e => logger.log('initWorkspace: refresh failed: ' + e.message))

  const frontPage = vscode.Uri.file(path.join(rootDir, SPEC_ROOT, 'assets', 'specFrontPage.json'))
  try {
    await vscode.window.showTextDocument(frontPage)
  } catch (e) {
    logger.log('initWorkspace: cannot open specFrontPage.json: ' + e.message)
  }
  vscode.window.showInformationMessage(
    'SpecPress: New specification workspace created. Please fill in the missing information of the front page.',
    {
      modal: true,
      detail: `${SPEC_ROOT}/assets/specFrontPage.json is now open in the editor. Replace the placeholder values, `
        + 'in particular SPEC_NUMBER (e.g. "TS 38.331"), TITLE, VERSION, TSG, DOC_TYPE, RELEASE and KEYWORDS, and save the file.',
    }
  )
}

/** Sets the context key `specpress.workspaceEmpty` (shows the command in the Explorer context menu). */
function updateEmptyContext() {
  const folders = vscode.workspace.workspaceFolders || []
  let empty = false
  try {
    empty = folders.length > 0 && folders.some(f => contentEntries(f.uri.fsPath).length === 0)
  } catch (e) {}
  vscode.commands.executeCommand('setContext', 'specpress.workspaceEmpty', empty)
}

/**
 * Registers the command specpress.initWorkspace.
 *
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {() => (void|Promise<void>)} [o.onCreated] - Called after a workspace was created.
 */
function registerInitWorkspace({ context, onCreated }) {
  context.subscriptions.push(
    vscode.commands.registerCommand('specpress.initWorkspace', () => initWorkspace(onCreated)),
    vscode.workspace.onDidChangeWorkspaceFolders(updateEmptyContext),
    vscode.workspace.onDidCreateFiles(updateEmptyContext),
    vscode.workspace.onDidDeleteFiles(updateEmptyContext)
  )
  updateEmptyContext()
}

module.exports = { registerInitWorkspace, buildWorkspaceFiles, createWorkspace, contentEntries, FOLDERS, SPEC_ROOT }
