const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { execFile, spawn } = require('child_process')
const { getGitLogAsync, getRepoRoot, git, gitSync, describeCommit, collectFiles, collectFilesFromCommit, insertOmittedMarkers, findWinword } = require('../../lib')
const { RELEASE_RE: RELEASE_BRANCH_RE, MAIN_RE: MAIN_BRANCH_RE } = require('./gitBranches')

const NOT_CONFIGURED_MSG = 'SpecPress: specpress.specificationRootPath is not configured. Set it in workspace settings to enable SpecPress features.'

/**
 * Returns a timestamp string formatted as "YYYY-MM-DD HH-MM-SS".
 * @returns {string}
 */
function formatExportTimestamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
}

/**
 * Shows an info notification with an "Open Folder" button.
 * @param {string} message - Notification text.
 * @param {string} folderPath - Directory to open on button click.
 */
async function showExportNotification(message, folderPath, filePath) {
  const buttons = ['Open Folder']
  let winwordPath = null
  if (filePath && filePath.endsWith('.docx')) {
    winwordPath = findWinword()
    if (winwordPath) buttons.unshift('Open in Word')
  }
  const choice = await vscode.window.showInformationMessage(message, ...buttons)
  // No shell: paths are passed as arguments
  if (choice === 'Open in Word') {
    spawn(winwordPath, [filePath], { detached: true, stdio: 'ignore' }).unref()
  } else if (choice === 'Open Folder') {
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : process.platform === 'linux' ? 'xdg-open' : null
    if (cmd) execFile(cmd, [folderPath], () => { /* explorer.exe returns 1 even on success */ })
    else vscode.env.openExternal(vscode.Uri.file(folderPath))
  }
}

/**
 * Resolves the "repo root" used to build a local FileResolver for a specification root.
 *
 * The resolver's rootDir must cover both the spec tree and the "cached/" diagram
 * directory, which specpress always places as a *sibling* of the spec root (see
 * svgCacheDir in lib/common/diagramCache.js) — regardless of git. When the
 * folder is a git repository, the actual repo root (via `git rev-parse --show-toplevel`)
 * almost always covers that sibling directory too, since the spec root is normally a
 * subfolder of the repo. But without git (a plain local folder, no .git present), there
 * is no repo root to query — falling back to specRoot itself (as earlier code did) is
 * wrong: it excludes the sibling "cached/" directory from the resolver's rootDir and
 * from the webview's localResourceRoots, so cached mermaid/MSC-Gen SVGs silently fail to
 * load in the live preview (broken image / empty placeholder), with no error message.
 *
 * Falling back to specRoot's *parent* directory instead keeps the sibling "cached/" dir
 * covered, matching the convention, and works whether or not the folder is a git repo.
 *
 * @param {string} specRoot - Absolute path to the specification root.
 * @param {string} [fallbackIfNoParent] - Used if specRoot has no parent to fall back to
 *   (e.g. specRoot is itself a filesystem root). Defaults to specRoot.
 * @returns {string} Absolute path to use as the FileResolver's rootDir.
 */
function resolveRepoRootForSpec(specRoot, fallbackIfNoParent) {
  if (!specRoot) return fallbackIfNoParent || specRoot
  try {
    return getRepoRoot(specRoot)
  } catch (e) {
    // Not a git repository (or git is not installed) — fall back to the spec root's
    // parent so the sibling "cached/" directory stays covered.
    const parent = path.dirname(specRoot)
    return (parent && parent !== specRoot) ? parent : (fallbackIfNoParent || specRoot)
  }
}

/**
 * Returns the current branch name, or null on detached HEAD / failure.
 *
 * Reads `.git/HEAD` directly instead of spawning `git rev-parse` — on most machines a
 * single process spawn costs 200-600ms (process creation / AV scanning overhead, not
 * git's own work), and this function is called on every version picker invocation, so
 * avoiding the spawn matters for responsiveness. `.git/HEAD` is a plain text file with
 * a stable, documented format (`ref: refs/heads/<name>`, or a raw hash when detached)
 * used by git itself and widely relied upon by other tooling. Falls back to the git CLI
 * for worktrees/submodules, where `.git` is a file rather than a directory, or if the
 * file is missing/malformed for any reason.
 * @param {string} repoRoot
 * @returns {string|null}
 */
function getCurrentBranch(repoRoot) {
  try {
    const gitDir = path.join(repoRoot, '.git')
    if (fs.statSync(gitDir).isDirectory()) {
      const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim()
      const match = head.match(/^ref:\s*refs\/heads\/(.+)$/)
      if (match) return match[1]
      if (/^[0-9a-f]{40}$/i.test(head)) return null // detached HEAD
      // Unexpected format — fall through to the CLI.
    }
  } catch (e) { /* .git/HEAD not readable this way (worktree/submodule) — fall through */ }

  try {
    const name = gitSync(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    return (name && name !== 'HEAD') ? name : null
  } catch (e) {
    return null
  }
}

/**
 * Shows a failed git call of the version pickers (instead of an empty list without reason).
 * Repeated messages within a few seconds are shown once.
 */
let lastGitError = { text: '', at: 0 }
function reportGitError(what, e) {
  const text = `SpecPress: ${what}: ${(e && e.message) || e}`
  if (text === lastGitError.text && Date.now() - lastGitError.at < 5000) return
  lastGitError = { text, at: Date.now() }
  vscode.window.showWarningMessage(text)
}

/**
 * Returns all local branches (name, tip hash, last-commit date), sorted by most
 * recent commit first. Single git invocation regardless of branch count.
 * @param {string} repoRoot
 * @returns {Promise<{name: string, hash: string, date: number}[]>}
 */
async function getAllBranchesInfo(repoRoot, gitOpts = {}) {
  try {
    const raw = await git(repoRoot,
      ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%09%(objectname)%09%(committerdate:unix)', 'refs/heads/'], gitOpts)
    return raw.trim().split('\n').filter(Boolean).map(line => {
      const [name, hash, date] = line.split('\t')
      return { name, hash, date: parseInt(date, 10) || 0 }
    })
  } catch (e) {
    reportGitError('The branches could not be listed', e)
    return []
  }
}

/**
 * Returns {name, hash} for the current branch using a single pre-fetched branch list
 * (see getAllBranchesInfo), avoiding an extra git spawn to resolve HEAD's hash — the
 * current branch's tip is already present in that list.
 * @param {string} repoRoot
 * @param {{name: string, hash: string, date: number}[]} allBranches
 * @returns {{name: string, hash: string}|null}
 */
function getCurrentBranchInfo(repoRoot, allBranches) {
  const name = getCurrentBranch(repoRoot)
  if (!name) return null
  const match = allBranches.find(b => b.name === name)
  return { name, hash: match ? match.hash : name }
}

/**
 * Returns local branch names (excluding the current branch), most-recently-committed first.
 * @param {string} repoRoot
 * @param {string|null} currentBranch
 * @returns {Promise<string[]>}
 */
async function listOtherBranches(repoRoot, currentBranch) {
  return (await getAllBranchesInfo(repoRoot)).map(b => b.name).filter(b => b && b !== currentBranch)
}

// Candidate branches tried for the merge-base ("fork point") heuristic, in order of
// recent activity. Kept tiny (not every branch) because each candidate costs one git
// spawn — process-creation overhead (not git's own work) dominates on most machines, so
// the goal is a small, constant number of spawns regardless of how many branches the
// repository has. The single most-recently-active other branch is overwhelmingly likely
// to be the real parent; the extra candidates are only a fallback for unrelated-history
// branches (where merge-base fails outright).
const PARENT_BRANCH_CANDIDATE_LIMIT = 2

/**
 * Best-effort, low-cost guess at the branch the current branch was created from: tries
 * the most recently active other branches (capped at PARENT_BRANCH_CANDIDATE_LIMIT) and
 * returns the first one for which a merge-base can be computed. This trades a small
 * amount of accuracy (vs. checking every branch and comparing fork-point dates) for a
 * bounded, small number of git spawns — see PARENT_BRANCH_CANDIDATE_LIMIT.
 * @param {string} repoRoot
 * @param {string} currentBranch
 * @param {string[]} candidateBranches - Already sorted by recency (most recent first).
 * @returns {Promise<{branch: string, mergeBase: string}|null>}
 */
async function findParentBranch(repoRoot, currentBranch, candidateBranches, gitOpts = {}) {
  for (const branch of candidateBranches.slice(0, PARENT_BRANCH_CANDIDATE_LIMIT)) {
    try {
      const mergeBase = (await git(repoRoot, ['merge-base', currentBranch, branch], gitOpts)).trim()
      if (mergeBase) return { branch, mergeBase }
    } catch (e) { /* unrelated history: merge-base fails — try the next candidate */ }
  }
  return null
}

/**
 * Returns commit log entries for a branch (or range), newest first. Includes ref
 * decorations (other branches/tags also pointing at that commit) so the user can see
 * which commits are shared with other branches while picking one.
 * @param {string} repoRoot
 * @param {string} ref - Branch name, or a range like "base..tip".
 * @param {number} maxCount
 * @param {object} [opts]
 * @param {boolean} [opts.firstParent=false] - Only the branch's own line of history
 *   (git log --first-parent): commits that came in by merging other branches are left out,
 *   the merge commits themselves are listed.
 * @param {string[]} [opts.exclude] - Leave out the commits reachable from these branches.
 * @returns {Promise<{hash: string, shortHash: string, subject: string, refNames: string}[]>}
 */
async function getBranchLog(repoRoot, ref, maxCount, opts = {}) {
  if (!ref || String(ref).startsWith('-')) return []
  const exclude = (opts.exclude || []).filter(b => b && !String(b).startsWith('-'))
  try {
    const raw = await git(repoRoot, ['log', ...(opts.firstParent ? ['--first-parent'] : []), '--format=%H%x09%h%x09%s%x09%D', '-n', String(maxCount),
      ref, ...(exclude.length ? ['--not', ...exclude] : []), '--'])
    return raw.trim().split('\n').filter(Boolean).map(line => {
      const [hash, shortHash, subject, refNames] = line.split('\t')
      return { hash, shortHash, subject, refNames: refNames || '' }
    })
  } catch (e) {
    reportGitError(`The versions of "${ref}" could not be listed`, e)
    return []
  }
}

// Branch name patterns commonly protected in hosted git platforms (GitHub/GitLab/etc).
// There is no local, platform-agnostic way to query actual branch protection rules via
// the git CLI, so this is a naming-convention heuristic used only to prioritize likely
// release/mainline branches in the branch list — it does not affect correctness.
const PROTECTED_BRANCH_PATTERN = /^(main|master|develop|development|release|trunk)$|^release\//i

/** True if a branch name matches a common protected/mainline naming convention. */
function isLikelyProtectedBranch(name) {
  return PROTECTED_BRANCH_PATTERN.test(name)
}

/**
 * Builds the step-1 QuickPick entry set for selecting a git version: quick picks for
 * the current branch's HEAD and its detected fork point, followed by a prioritized list
 * of branches (current, parent, protected-looking, then up to BRANCH_LIST_LIMIT more by
 * recent activity). Selecting a branch item leads to step 2 (picking a specific commit
 * from within that branch) — see pickCommit.
 *
 * Cheap by construction: only a handful of git invocations regardless of repository
 * size (see getCurrentBranchInfo, getAllBranchesInfo, findParentBranch).
 *
 * @param {string} repoRoot
 * @returns {Promise<{items: object[], current: {name:string,hash:string}|null, parent: {branch:string,mergeBase:string}|null}>}
 */
const BRANCH_LIST_LIMIT = 20
// Max commits shown when the user drills into a single branch (step 2).
const BRANCH_COMMIT_LIMIT = 100

async function buildBranchStepItems(repoRoot, gitOpts = {}) {
  const items = []
  const allBranches = await getAllBranchesInfo(repoRoot, gitOpts)
  const current = getCurrentBranchInfo(repoRoot, allBranches)

  // No branches at all is unusual (detached HEAD in a repo with no local branches, a
  // bare clone, etc.) — fall back to a flat recent-commits list so the picker still
  // offers something useful.
  if (!current && allBranches.length === 0) {
    try {
      const log = await getGitLogAsync(repoRoot, 200, gitOpts)
      log.forEach(entry => {
        const refs = entry.refNames ? ` (${entry.refNames})` : ''
        items.push({
          label: `$(git-commit) ${entry.shortHash}`,
          description: `${entry.subject}${refs}`,
          commitRef: entry.hash
        })
      })
    } catch (e) { /* git log failed */ }
    return { items, current: null, parent: null }
  }

  const otherBranches = allBranches.map(b => b.name).filter(b => current ? b !== current.name : true)
  const parent = current ? await findParentBranch(repoRoot, current.name, otherBranches, gitOpts) : null

  if (current) {
    items.push({
      label: `$(git-commit) HEAD of current branch (${current.name})`,
      description: '',
      commitRef: current.hash,
      alwaysShow: true
    })
  }
  if (parent) {
    items.push({
      label: `$(git-branch) BRANCH POINT from branch '${parent.branch}'`,
      description: '',
      commitRef: parent.mergeBase,
      alwaysShow: true
    })
  }

  items.push({ label: 'Branches', kind: vscode.QuickPickItemKind.Separator })

  const branchOrder = []
  const addedBranches = new Set()
  const addBranch = (name) => {
    if (!name || addedBranches.has(name)) return
    addedBranches.add(name)
    branchOrder.push(name)
  }

  if (current) addBranch(current.name)
  if (parent) addBranch(parent.branch)
  allBranches.filter(b => isLikelyProtectedBranch(b.name)).forEach(b => addBranch(b.name))
  allBranches.forEach(b => addBranch(b.name)) // remaining, by recency (already sorted)

  branchOrder.slice(0, BRANCH_LIST_LIMIT).forEach(name => {
    const tags = []
    if (current && name === current.name) tags.push('current')
    if (parent && name === parent.branch) tags.push('BRANCH POINT parent')
    if (isLikelyProtectedBranch(name)) tags.push('protected')
    items.push({
      label: `$(git-branch) ${name}`,
      description: tags.length ? `(${tags.join(', ')})` : '',
      branchRef: name
    })
  })

  return { items, current, parent }
}

/** repoRoot → Promise of buildBranchStepItems(), prepared in the background */
const branchStepCache = new Map()

/**
 * Reads the branch list of the version picker (pickCommit step 1) in the background, with
 * low priority, so the picker opens at once. Only for repositories whose ref changes are
 * watched (see invalidateBranchStep): the list must be dropped when branches or commits change.
 * @param {string} repoRoot
 * @returns {Promise<object>|undefined} The preparation (for tests)
 */
function prefetchBranchStep(repoRoot) {
  if (!repoRoot) return
  const p = buildBranchStepItems(repoRoot, { lowPriority: true })
  p.catch(() => { if (branchStepCache.get(repoRoot) === p) branchStepCache.delete(repoRoot) })
  branchStepCache.set(repoRoot, p)
  return p
}

/** Drops the prepared branch list (a branch, commit or HEAD changed). */
function invalidateBranchStep(repoRoot) {
  branchStepCache.delete(repoRoot)
}

/**
 * True if the typed/pasted text plausibly refers to the given QuickPick item (i.e. the
 * user filtered down to it), as opposed to being an unrelated commit hash pasted while
 * an unrelated item (e.g. "Local files", which uses alwaysShow) happens to still be the
 * default-highlighted one.
 * @param {object} item
 * @param {string} typed
 * @returns {boolean}
 */
function matchesTyped(item, typed) {
  const needle = typed.toLowerCase()
  const label = (item.label || '').toLowerCase()
  const description = (item.description || '').toLowerCase()
  return label.includes(needle) || description.includes(needle)
}

/**
 * Shows a vscode.QuickPick built from `items` and resolves with either the typed/pasted
 * text (if present and not just a filter query matching the active item) or the active
 * item itself. Shared by both steps of pickCommit.
 * @param {object[]} items
 * @param {string} prompt
 * @returns {Promise<object|string|null>} The selected item object, the typed string, or
 *   null if cancelled.
 */
function showPickerWithTypedFallback(items, prompt) {
  return new Promise(resolve => {
    let resolved = false
    const qp = vscode.window.createQuickPick()
    qp.items = items
    qp.placeholder = prompt
    qp.matchOnDescription = true

    qp.onDidAccept(() => {
      if (resolved) return
      // Prefer typed/pasted text over the default-highlighted item: pinned
      // (alwaysShow) items stay visible and remain the default active item even
      // while filtering, which otherwise shadows a pasted commit hash that doesn't
      // happen to match anything in the visible list.
      const typed = qp.value.trim()
      const active = qp.activeItems[0]
      if (typed && (!active || !matchesTyped(active, typed))) {
        resolved = true
        qp.dispose()
        resolve(typed)
      } else if (active) {
        resolved = true
        qp.dispose()
        resolve(active)
      } else if (typed) {
        resolved = true
        qp.dispose()
        resolve(typed)
      }
    })

    qp.onDidHide(() => {
      qp.dispose()
      if (!resolved) resolve(null)
    })

    qp.show()
  })
}

/**
 * Shows a two-step QuickPick for selecting a git version:
 *
 * Step 1 offers "Local files"/"None" (if requested), quick picks for the current
 * branch's HEAD and its detected fork point ("BRANCH POINT"), then a prioritized list
 * of branches (current, fork-point parent, protected-looking, then up to
 * BRANCH_LIST_LIMIT more by recent activity). Typing/pasting a commit hash at this
 * step resolves immediately without a second step.
 *
 * Step 2 (only reached by picking a branch item) lists commits within that single
 * branch for the user to pick a specific one from.
 *
 * @param {string} repoRoot - Absolute path to the repository root.
 * @param {string} prompt - Placeholder text for the step-1 QuickPick.
 * @param {{localFilesOption?: boolean, noneOption?: boolean}} [options] - If localFilesOption is true, adds a "Local files" item. If noneOption is true, adds a "None" item at the top.
 * @returns {Promise<string|null>} The selected commit reference, empty string for local files, 'NONE' for none option, or null if cancelled.
 */
async function pickCommit(repoRoot, prompt, options = {}) {
  const pinnedItems = []

  if (options.noneOption) {
    pinnedItems.push({ label: '$(circle-slash) None (finish with current versions)', description: '', commitRef: 'NONE', alwaysShow: true })
  }

  if (options.localFilesOption) {
    pinnedItems.push({ label: '$(file-directory) Local files (current workspace)', description: '', commitRef: '', alwaysShow: true })
  }

  // Prepared in the background (see prefetchBranchStep), else read now
  const prepared = branchStepCache.get(repoRoot)
  const { items: branchStepItems } = await (prepared ? prepared.catch(() => buildBranchStepItems(repoRoot)) : buildBranchStepItems(repoRoot))

  while (true) {
    const picked = await showPickerWithTypedFallback([...pinnedItems, ...branchStepItems], prompt)
    if (picked === null) return null
    if (typeof picked === 'string') return picked // typed/pasted commit ref
    if (picked.commitRef !== undefined) return picked.commitRef // pinned HEAD / BRANCH POINT / Local files / None

    if (picked.branchRef) {
      // Step 2: pick a specific commit from within the chosen branch only.
      const branchLog = await getBranchLog(repoRoot, picked.branchRef, BRANCH_COMMIT_LIMIT)
      const commitItems = branchLog.map((entry, i) => {
        // refNames (from %D) lists every ref at this exact commit, including the
        // branch being browsed itself — drop that one so only *other* branches/tags
        // sharing this commit are shown (what the user actually wants to see).
        const otherRefs = entry.refNames
          .split(', ')
          .filter(r => r && r !== picked.branchRef && r !== `HEAD -> ${picked.branchRef}`)
          .join(', ')
        return {
          label: `$(git-commit) ${entry.shortHash}${i === 0 ? ' (latest)' : ''}`,
          description: otherRefs ? `${entry.subject}  [${otherRefs}]` : entry.subject,
          commitRef: entry.hash
        }
      })
      const commitPicked = await showPickerWithTypedFallback(
        commitItems,
        `Select a commit from '${picked.branchRef}'`
      )
      if (commitPicked === null) continue // Escape from step 2 returns to step 1, not full cancel
      if (typeof commitPicked === 'string') return commitPicked
      if (commitPicked.commitRef !== undefined) return commitPicked.commitRef
    }
  }
}

/**
 * Collects markdown and ASN.1 files from the given URIs.
 * @param {vscode.Uri[]} uris - Array of file or folder URIs.
 * @returns {string[]} Sorted array of absolute file paths.
 */
function collectFilesFromUris(uris) {
  return collectFiles(uris.map(u => u.fsPath))
}

/**
 * Collects files from a git commit, mapping VSCode URIs to paths.
 * @param {string} repoRoot - Absolute path to the repository root.
 * @param {vscode.Uri[]} uris - Array of file or folder URIs.
 * @param {string} commit - Git commit reference.
 * @returns {string[]} Sorted array of absolute file paths.
 */
function collectFilesFromCommitUris(repoRoot, uris, commit) {
  return collectFilesFromCommit(repoRoot, uris.map(u => u.fsPath), commit)
}

/**
 * Creates a mermaid renderer function that uses a hidden VS Code webview
 * with content-addressed SVG caching in the spec root.
 * @param {string} mermaidConfig - Mermaid config JSON string.
 * @param {string} mermaidBundlePath - Absolute path to the cached mermaid.min.js.
 * @param {string} specRoot - Absolute path to the specification root.
 * @returns {Function} Async function `(codes) => svgs[]`.
 */
function makeMermaidRenderer(mermaidConfig, mermaidBundlePath, specRoot) {
  const { renderMermaidCached } = require('../../lib')
  const { renderMermaidViaWebview } = require('./mermaidWebviewRenderer')
  return (codes) => renderMermaidCached(
    codes, mermaidConfig, specRoot,
    (uncachedCodes) => renderMermaidViaWebview(uncachedCodes, mermaidConfig, mermaidBundlePath)
  )
}

/**
 * Generates a filename from CR cover page data.
 * Format: YYYY-MM-DD_HH-MM-SS_R{release}-{spec}_CR{number}[r{rev}]_{title}.docx
 * Example: 2024-03-15_14-30-45_R19-38.413_CR1234r2_Correction_to_handover.docx
 * 
 * The date/time is the current UTC time, not from the CR data.
 * The revision suffix (r{rev}) is only included if rev > 0.
 * 
 * @param {object} crData - CR cover page data with Release, Specification, CR, rev, Title
 * @returns {string|null} - Generated filename or null if data is incomplete
 */
function generateCRFilename(crData) {
  if (!crData) return null
  
  try {
    // Extract fields
    const release = crData.Release || null
    const spec = crData.Specification || null
    const crNumber = crData.CR || null
    const rev = crData.rev || 0
    const title = crData.Title || null
    
    // Validate required fields (Release, Specification, CR, Title must be present and non-zero)
    if (!release || !spec || !crNumber || !title) return null
    if (typeof title !== 'string' || title.trim() === '') return null
    
    // Generate current timestamp (YYYY-MM-DD_HH-MM-SS)
    const timestamp = formatExportTimestamp().replace(/ /g, '_')
    
    // Format release-spec (e.g., R19-38.413)
    const releaseSpec = `R${release}-${spec}`
    
    // Format CR number with leading zeros (e.g., 0123)
    const crFormatted = crNumber.toString().padStart(4, '0')
    
    // Format revision (e.g., r2, or empty for rev 0 or undefined)
    const revFormatted = (rev && rev > 0) ? `r${rev}` : ''
    
    // Sanitize title for filename (replace invalid chars with underscore)
    const titleSanitized = title
      .replace(/[<>:"/\\|?*]/g, '_')  // Replace invalid filename chars
      .replace(/\s+/g, '_')            // Replace spaces with underscore
      .replace(/_+/g, '_')             // Collapse multiple underscores
      .replace(/^_|_$/g, '')           // Trim leading/trailing underscores
      .substring(0, 50)                // Limit length
    
    // Build filename: YYYY-MM-DD_HH-MM-SS_R{release}-{spec}_CR{number}[r{rev}]_{title}.docx
    const filename = `${timestamp}_${releaseSpec}_CR${crFormatted}${revFormatted}_${titleSanitized}.docx`
    
    return filename
  } catch (e) {
    return null
  }
}

/**
 * Prompts the user to pick a base version and up to (maxVersions-1) additional versions.
 * Returns a uniform array of version objects: [{ commitInput, shortHash, label, authorName }]
 *
 * - commitInput: commit hash string, '' for local files, or null for local (no git)
 * - shortHash: short hash string or null for local
 * - label: display string ('local' or short hash)
 * - authorName: author string for tracked-changes attribution, or null for base/HTML
 *
 * @param {string} repoRoot
 * @param {string} basePrompt - Prompt for the base version picker.
 * @param {string} comparePrompt - Prompt for the compare version picker(s).
 * @param {number} [maxVersions=2] - Maximum number of versions (1 = no diff possible).
 * @param {boolean} [askAuthors=false] - If true, prompt for author name for each additional version.
 * @returns {Promise<Array|null>} Array of version objects, or null if user cancelled.
 */
async function pickVersions(repoRoot, basePrompt, comparePrompt, maxVersions = 2, askAuthors = false) {
  const vscode = require('vscode')

  const makeVersion = (commitInput, shortHash, authorName = null) => ({
    commitInput,
    shortHash,
    label: shortHash || 'local',
    authorName
  })

  // Step 1: base version
  const basePicked = await pickCommit(repoRoot, basePrompt, { localFilesOption: true })
  if (basePicked === null) return null

  // Typed refs are resolved to the commit hash (no shell, see resolveGitRef)
  let base = null
  if (basePicked) {
    base = resolveGitRef(repoRoot, basePicked)
    if (!base) {
      vscode.window.showErrorMessage(`Invalid commit reference: ${basePicked}`)
      return null
    }
  }

  const versions = [makeVersion(base ? base.ref : null, base ? base.shortHash : null)]

  // Step 2+: optional additional versions
  while (versions.length < maxVersions) {
    const versionNum = versions.length + 1
    const prompt = versions.length === 1
      ? comparePrompt
      : `${comparePrompt} (version ${versionNum}, or None to finish)`
    const picked = await pickCommit(repoRoot, prompt, { localFilesOption: true, noneOption: true })
    if (picked === null) return null  // Escape = cancel entirely
    if (picked === 'NONE') break

    let shortHash = null
    let subject = ''
    let commitInput = picked  // '' for local, commit hash otherwise
    if (picked) {
      const resolved = resolveGitRef(repoRoot, picked)
      if (!resolved) {
        vscode.window.showErrorMessage(`Invalid commit reference: ${picked}`)
        return null
      }
      commitInput = resolved.ref
      shortHash = resolved.shortHash
      subject = resolved.subject
    }

    let authorName = null
    if (askAuthors) {
      let defaultAuthor
      if (shortHash) {
        const msgSanitized = subject.substring(0, 40)
          .replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
        defaultAuthor = `${shortHash}_${msgSanitized}`
      } else {
        defaultAuthor = `Author${versions.length}`
      }
      authorName = await vscode.window.showInputBox({
        prompt: `Author name for changes introduced by version ${versionNum} (${shortHash || 'local'})`,
        value: defaultAuthor,
        placeHolder: 'Author name for tracked changes'
      })
      if (!authorName) return null
    }

    versions.push(makeVersion(commitInput || null, shortHash, authorName))
  }

  return versions
}

/**
 * Shows a VS Code warning message if msc-gen is not installed.
 * Called before HTML or DOCX export to inform the user that MSC-Gen diagrams
 * will be skipped. The message includes a link to the installation page.
 */
function warnIfMscgenMissing() {
  const { findMscgen } = require('../../lib')
  if (!findMscgen()) {
    vscode.window.showWarningMessage(
      'msc-gen not found — MSC-Gen diagrams will not be rendered. ' +
      'See installation instructions.',
      'Install msc-gen'
    ).then(choice => {
      if (choice === 'Install msc-gen') {
        vscode.env.openExternal(vscode.Uri.parse('https://gitlab.com/msc-generator/msc-generator/#download-and-install'))
      }
    })
  }
}


/**
 * Branches offered by the export form's version selection (step 1), in this order:
 * "This branch (name)", "Main branch", the release branches (Rel-20, Rel-21, ...), then the
 * other branches by recent activity.
 * @param {string} repoRoot
 * @returns {Promise<{name: string, label: string, kind: 'current'|'main'|'release'|'other', hash: string}[]>}
 */
async function listBranchChoices(repoRoot) {
  const all = await getAllBranchesInfo(repoRoot)
  const current = getCurrentBranchInfo(repoRoot, all)
  const out = []
  const used = new Set()
  const add = (b, label, kind) => {
    if (!b || used.has(b.name)) return
    used.add(b.name)
    out.push({ name: b.name, label, kind, hash: b.hash })
  }
  if (current) add(all.find(b => b.name === current.name) || current, `This branch (${current.name})`, 'current')
  all.filter(b => MAIN_BRANCH_RE.test(b.name)).forEach(b => add(b, `Main branch (${b.name})`, 'main'))
  all.filter(b => RELEASE_BRANCH_RE.test(b.name))
    .sort((a, b) => parseInt(a.name.match(RELEASE_BRANCH_RE)[1]) - parseInt(b.name.match(RELEASE_BRANCH_RE)[1]) || a.name.localeCompare(b.name))
    .forEach(b => add(b, b.name, 'release'))
  all.forEach(b => add(b, b.name, 'other'))
  return out
}

/**
 * Versions (commits) of a branch for the export form's version selection (step 2), newest
 * first, with their tags (e.g. TDoc numbers on feature branches, specification versions on
 * Rel-x branches).
 * @param {string} repoRoot
 * @param {string} branch
 * @param {number} [max=200]
 * @param {object} [opts]
 * @param {boolean} [opts.firstParent] - See getBranchLog.
 * @param {string[]} [opts.baseBranches] - Branches the branch was created from (main, Rel-x).
 *   When given, the list ends at the branch point: the commits of those branches before it
 *   are left out, the branch point itself is the last entry (`branchPoint: true`).
 * @returns {Promise<{ref: string, shortHash: string, subject: string, tags: string[], latest: boolean, branchPoint?: boolean}[]>}
 */
async function listBranchVersions(repoRoot, branch, max = 200, opts = {}) {
  const base = (opts.baseBranches || []).filter(b => b !== branch)
  const entry = (e, i) => ({
    ref: e.hash,
    shortHash: e.shortHash,
    subject: e.subject,
    tags: (e.refNames || '').split(', ').filter(r => r.startsWith('tag: ')).map(r => r.slice(5)),
    latest: i === 0,
  })
  if (!base.length) return (await getBranchLog(repoRoot, branch, max, opts)).map(entry)

  const own = await getBranchLog(repoRoot, branch, max, { firstParent: opts.firstParent, exclude: base })
  const list = own.map(entry)
  if (own.length >= max) return list // truncated: the branch point is further down
  // Branch point: the first parent of the oldest own commit on the branch's first-parent line
  // (without own commits: the branch tip itself)
  const line = opts.firstParent ? own : await getBranchLog(repoRoot, branch, max, { firstParent: true, exclude: base })
  const pointRef = line.length ? line[line.length - 1].hash + '^1' : branch
  const [point] = await getBranchLog(repoRoot, pointRef, 1)
  if (point && !list.some(v => v.ref === point.hash)) list.push(Object.assign(entry(point, list.length), { branchPoint: true }))
  return list
}

/**
 * Resolves a typed git reference (hash, tag, branch) to a commit.
 * @returns {{ref: string, shortHash: string, subject: string}|null}
 */
function resolveGitRef(repoRoot, ref) {
  return describeCommit(repoRoot, ref)
}

/**
 * Asks which sections a DIFF export should contain.
 * @returns {Promise<boolean|null>} true = only the changed (sub-)sections,
 *   false = all selected sections, null = cancelled.
 */
async function pickDiffSectionScope() {
  const choice = await vscode.window.showQuickPick([
    {
      label: 'Only changed sections',
      description: 'Unchanged (sub-)sections are replaced by "=== unmodified sections omitted ==="',
      value: true
    },
    {
      label: 'All selected sections',
      description: 'Changed and unchanged sections',
      value: false
    }
  ], { placeHolder: 'Sections to include in the DIFF' })
  return choice ? choice.value : null
}

module.exports = {
  NOT_CONFIGURED_MSG,
  prefetchBranchStep,
  invalidateBranchStep,
  formatExportTimestamp,
  showExportNotification,
  pickCommit,
  pickVersions,
  pickDiffSectionScope,
  collectFilesFromUris,
  collectFilesFromCommitUris,
  insertOmittedMarkers,
  makeMermaidRenderer,
  warnIfMscgenMissing,
  findWinword,
  generateCRFilename,
  getCurrentBranch,
  getCurrentBranchInfo,
  listOtherBranches,
  getAllBranchesInfo,
  findParentBranch,
  getBranchLog,
  buildBranchStepItems,
  isLikelyProtectedBranch,
  matchesTyped,
  resolveRepoRootForSpec,
  listBranchChoices,
  listBranchVersions,
  resolveGitRef
}
