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
const { git } = require('../../lib')

/** Folder name of the specification root inside the workspace. */
const SPEC_ROOT = 'specification'

/** Release proposed for a new specification (first git branch Rel-<release>). */
const DEFAULT_RELEASE = 20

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
 * @param {number} [release=DEFAULT_RELEASE] - Release in which the specification is introduced
 *   (INITIAL_RELEASE of the front page data; RELEASE, VERSION and DATE of the front page are
 *   derived from git).
 * @returns {Record<string, string>} Relative file path (forward slashes) → file content.
 */
function buildWorkspaceFiles(release = DEFAULT_RELEASE) {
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
      // SpecPress replaces curly quotation marks by straight ones on save
      'editor.codeActionsOnSave': { 'source.fixAll.specpress': 'explicit' },
    },
    // markdownlint (VS Code extension DavidAnson.vscode-markdownlint): the standard rules,
    // except those that do not fit the specification files
    'markdownlint.config': {
      default: true,
      MD029: false, // numbered list bullets with explicit numbering
      MD041: false, // files that do not start with a level 1 heading
      MD025: false, // several level 1 headings in one file
      MD007: false, // unordered lists that begin/continue at another level than one
      MD051: false, // links to sections of other files (cross references)
    },
  }

  const frontPage = {
    SPEC_NUMBER: 'TS xx.xxx',
    TSG: 'Technical Specification Group Radio Access Network',
    TITLE: 'Title of the specification',
    DOC_TYPE: 'Technical Specification',
    INITIAL_RELEASE: release,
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
      '- `.vscode/settings.json` - SpecPress and markdownlint settings of this workspace (curly quotation marks are replaced on save).',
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
 * @param {number} [release] - Release in which the specification is introduced.
 * @returns {string[]} Relative paths of the created files.
 */
function createWorkspace(rootDir, release = DEFAULT_RELEASE) {
  for (const folder of FOLDERS) fs.mkdirSync(path.join(rootDir, folder), { recursive: true })
  const files = buildWorkspaceFiles(release)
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
        + '.vscode/settings.json with the SpecPress settings, the markdownlint settings in it, README.md, .gitignore and .gitattributes. '
        + 'It also sets up git with the release branch (e.g. Rel-20) as the first branch; no "main" branch is created.',
    },
    'Create'
  )
  if (choice !== 'Create') return

  const releaseInput = await vscode.window.showInputBox({
    title: 'New SpecPress workspace',
    prompt: 'Release in which the specification is introduced: the first git branch is Rel-<release> (INITIAL_RELEASE of the front page data)',
    value: String(DEFAULT_RELEASE),
    ignoreFocusOut: true,
    validateInput: (v) => /^\s*\d{1,3}\s*$/.test(v) && parseInt(v, 10) >= 8 ? null : 'Enter a release number (e.g. 20).',
  })
  if (releaseInput === undefined) return
  const release = parseInt(releaseInput, 10)

  let created
  try {
    created = createWorkspace(rootDir, release)
  } catch (e) {
    logger.log('initWorkspace: ' + e.message)
    vscode.window.showErrorMessage(`SpecPress: Creating the workspace failed: ${e.message}`)
    return
  }
  logger.log(`initWorkspace: created ${created.length} files in ${rootDir}`)
  const repo = await initGit(rootDir, release)
  logger.log(`initWorkspace: git ${repo.status}: ${repo.message}`)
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
      detail: `${SPEC_ROOT}/assets/specFrontPage.json is now open in the editor. Replace the placeholder values `
        + '(SPEC_NUMBER, e.g. "TS 38.331", TITLE, TSG, DOC_TYPE and KEYWORDS) and save the file. '
        + 'RELEASE, VERSION and DATE of the front page are not part of the file: SpecPress derives them from the release branch, its version tags and the date of the commit.\n\n'
        + repo.message,
    }
  )
}

/**
 * Sets up git for a new workspace with `Rel-<release>` as the first branch (no "main"):
 * - no repository yet: `git init`, then HEAD points to Rel-<release>;
 * - a repository without commits (e.g. a freshly cloned empty project, whose unborn branch is
 *   "main"): HEAD is pointed to Rel-<release> instead;
 * - a repository with commits: left as it is.
 * Nothing is committed.
 *
 * @param {string} rootDir
 * @param {number} release
 * @returns {Promise<{status: 'created'|'switched'|'kept'|'failed', branch: string|null, message: string}>}
 */
async function initGit(rootDir, release) {
  const branch = `Rel-${release}`
  const firstPush = `When you commit and push for the first time, ${branch} becomes the default branch of the (empty) project on the server; otherwise set it in the project settings.`
  try {
    if (!fs.existsSync(path.join(rootDir, '.git'))) {
      await git(rootDir, ['init', '-q'])
      await git(rootDir, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      return { status: 'created', branch, message: `Git repository created; its first branch is ${branch} (there is no "main" branch). ${firstPush}` }
    }
    const hasCommits = await git(rootDir, ['rev-parse', '--verify', '-q', 'HEAD']).then(() => true, () => false)
    if (!hasCommits) {
      await git(rootDir, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      return { status: 'switched', branch, message: `The (empty) git repository now starts with the branch ${branch} instead of "main". ${firstPush}` }
    }
    const current = (await git(rootDir, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim() || null
    return { status: 'kept', branch: current, message: `The git repository already has commits; its branch${current ? ` "${current}"` : ''} is left as it is.` }
  } catch (e) {
    return { status: 'failed', branch: null, message: `Git could not be set up (${e.message.trim()}). Create the repository with the branch ${branch} yourself, e.g. "git init -b ${branch}".` }
  }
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

module.exports = { registerInitWorkspace, buildWorkspaceFiles, createWorkspace, initGit, contentEntries, FOLDERS, SPEC_ROOT, DEFAULT_RELEASE }
