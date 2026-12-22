/**
 * "Releases and CRs" section of the preview side bar (extension side).
 *
 * Shows the branch of the working copy and its target release, the protected branches
 * (main, Rel-20, Rel-21, ...) and, per release, its CR branches. "Switch to" fetches from
 * the remote and switches the working copy to the latest version of the chosen branch.
 * Uncommitted changes are explained first, with the choice to commit, stash or discard them.
 * "Create new CR branch" creates a CR branch (CR####_COMPANY_TITLE) from the latest version
 * of the chosen release and prepares its CR meta data (history/CRxxxx.json).
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { git, listBranches, targetOf, workingCopyChanges, checkCRVersion, RELEASE_RE } = require('./gitBranches')
const crSchema = require('../../lib/templates/crCoverPageSchema.json')

const TARGET_CACHE_KEY = 'specpress.crTargets'
const MAX_TARGETS = 80 // CR branches whose target release is determined (newest first)
const CR_DRAFT_FILE = 'CRxxxx.json'
const MAX_TITLE_PART = 60 // characters of the title in the branch name

/** Company in a branch name: words joined by '-', only letters, digits, '.' and '-'. */
function companyPart(company) {
  return String(company || '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9.-]+/g, '')
    .replace(/\.{2,}/g, '.').replace(/-{2,}/g, '-').replace(/^[.-]+|[.-]+$/g, '')
}

/** Title in a branch name: words joined by '_', at most MAX_TITLE_PART characters. */
function titlePart(title) {
  let t = String(title || '').trim().replace(/[^A-Za-z0-9.-]+/g, '_')
    .replace(/\.{2,}/g, '.').replace(/_{2,}/g, '_').replace(/^[_.-]+|[_.-]+$/g, '')
  if (t.length > MAX_TITLE_PART) t = t.slice(0, MAX_TITLE_PART).replace(/[_.-]+$/, '')
  return t
}

/**
 * Name of a new CR branch: CR####_COMPANY_TITLE (e.g. CR0042_Ericsson_Correction_of_the_handover).
 * @param {number|string} number - CR number (1-9999).
 */
function crBranchName(number, company, title) {
  return `CR${String(parseInt(number, 10)).padStart(4, '0')}_${companyPart(company)}_${titlePart(title)}`
}

/**
 * CR meta data of a new CR with the known fields (in the order of the CR cover page).
 * "Specification" is not written: SpecPress takes it from the front page data.
 * @param {{number: number, company: string, title: string, release: string}} o
 */
function newCRData({ number, company, title, release }) {
  const data = {}
  data['CR'] = number
  data['Title'] = title
  data['Source to WG'] = [company]
  const rel = String(release).match(RELEASE_RE)
  if (rel) data['Release'] = parseInt(rel[1], 10)
  return data
}

/**
 * Fields still to be filled in: the required ones of the schema, and the TDoc Number
 * ("Specification", "Current version", "Clauses affected" and "Date" are derived by SpecPress).
 */
function missingCRFields(data) {
  return [...crSchema.required, 'TDoc Number'].filter(f => data[f] === undefined)
}

class ReleaseForm {
  /**
   * @param {object} deps
   * @param {vscode.ExtensionContext} deps.context
   * @param {() => string|null} deps.repoRoot
   * @param {() => string} deps.specRoot
   * @param {(message: object) => void} deps.post
   * @param {() => void} [deps.onSwitched] - after a successful switch
   */
  constructor({ context, repoRoot, specRoot, post, onSwitched }) {
    this.context = context
    this.repoRoot = repoRoot
    this.specRoot = specRoot
    this.post = post
    this.onSwitched = onSwitched || (() => {})
    this.branches = null
    this.busy = false
    this._targetRun = 0
  }

  get targetCache() {
    if (!this._cache) this._cache = new Map(Object.entries(this.context.workspaceState.get(TARGET_CACHE_KEY, {})))
    return this._cache
  }

  saveTargetCache() {
    const entries = [...this.targetCache.entries()].slice(-500)
    this.context.workspaceState.update(TARGET_CACHE_KEY, Object.fromEntries(entries))
  }

  relSpec(repoRoot) {
    const spec = this.specRoot()
    return spec ? path.relative(repoRoot, spec).replace(/\\/g, '/') : ''
  }

  /** Branches, working copy state and (asynchronously, see sendTargets) the CR targets. */
  async sendData() {
    const repoRoot = this.repoRoot()
    if (!repoRoot) {
      this.post({ type: 'spRelData', data: { hasGit: false } })
      return
    }
    try {
      const spec = this.specRoot()
      // Independent steps in parallel (each git process takes 0.1-0.5 s on Windows)
      const changesP = workingCopyChanges(repoRoot).catch(() => [])
      const crCheckP = spec ? checkCRVersion(repoRoot, spec).catch(() => null) : Promise.resolve(null)
      const b = await listBranches(repoRoot)
      this.branches = b
      const relSpec = this.relSpec(repoRoot)
      const cur = b.current ? [...b.crs, ...b.protected].find(x => x.name === b.current) : null
      const [changes, currentTarget, crCheck] = await Promise.all([
        changesP,
        cur && !b.protected.some(p => p.name === cur.name)
          ? targetOf(repoRoot, relSpec, cur, b.protected, this.targetCache).catch(() => null)
          : null,
        crCheckP,
      ])
      const targets = {}
      for (const c of b.crs) if (this.targetCache.has(c.hash)) targets[c.name] = this.targetCache.get(c.hash)
      this.post({
        type: 'spRelData',
        data: {
          hasGit: true,
          remote: b.remote,
          current: b.current,
          currentTarget,
          changes: changes.length,
          protected: b.protected.map(p => ({ name: p.name, date: p.date })),
          crs: b.crs.map(c => ({ name: c.name, date: c.date, local: c.local, remote: c.remote })),
          targets,
          crCheck,
          busy: this.busy,
        }
      })
      this.targetsDone = this.sendTargets(repoRoot, relSpec, b)
    } catch (e) {
      this.post({ type: 'spRelData', data: { hasGit: true, error: e.message } })
    }
  }

  /** Target releases of the newest CR branches, sent in small batches as they are known. */
  async sendTargets(repoRoot, relSpec, b) {
    const run = ++this._targetRun
    let batch = {}
    let n = 0
    for (const c of b.crs.slice(0, MAX_TARGETS)) {
      if (run !== this._targetRun) return
      if (this.targetCache.has(c.hash)) continue
      const t = await targetOf(repoRoot, relSpec, c, b.protected, this.targetCache).catch(() => null)
      batch[c.name] = t
      if (++n % 5 === 0) { this.post({ type: 'spRelTargets', targets: batch }); batch = {} }
    }
    if (Object.keys(batch).length) this.post({ type: 'spRelTargets', targets: batch })
    if (n) this.saveTargetCache()
  }

  async handle(msg) {
    if (msg.type === 'spRelInit' || msg.type === 'spRelRefresh') return this.sendData()
    if (msg.type === 'spRelSwitch') return this.switchTo(String(msg.branch || ''))
    if (msg.type === 'spRelCreateCR') return this.createCR(String(msg.release || ''))
  }

  status(text, extra = {}) {
    this.post(Object.assign({ type: 'spRelStatus', text, busy: this.busy }, extra))
  }

  /**
   * Explains uncommitted changes and lets the user commit, stash or discard them.
   * @param {string} branch - Branch to switch to.
   * @param {string} [targetText] - How the switch target is named in the dialog (default: the branch in quotes).
   * @returns {Promise<boolean>} true if the working copy is clean now.
   */
  async resolveChanges(repoRoot, changes, current, branch, targetText) {
    const shown = changes.slice(0, 6).join(', ') + (changes.length > 6 ? `, and ${changes.length - 6} more` : '')
    const here = current ? `the branch "${current}"` : 'the current version (no branch)'
    const detail =
      `Git can only switch to ${targetText || `"${branch}"`} after these changes have been put somewhere safe. You can:\n\n` +
      `\u2022 Commit: save the changes as a new version of ${here} in your local repository. ` +
      `They are not published until you push (sync) the branch.\n\n` +
      `\u2022 Stash: put the changes aside without publishing them. You can get them back later on any branch ` +
      `(Source Control view \u203a Stashes, or "git stash pop").\n\n` +
      `\u2022 Discard: throw the changes away. This cannot be undone.\n\n` +
      `Changed files: ${shown}`
    const choice = await vscode.window.showWarningMessage(
      `Your working copy has ${changes.length} changed file(s) that are not committed yet.`,
      { modal: true, detail }, 'Commit', 'Stash', 'Discard')
    if (!choice) return false

    try {
      if (choice === 'Commit') {
        const message = await vscode.window.showInputBox({
          prompt: `Commit message for the changes on ${current || 'the current version'}`,
          value: `Work in progress on ${current || 'the specification'}`,
        })
        if (!message) return false
        await git(repoRoot, ['add', '-A'])
        await git(repoRoot, ['commit', '-m', message])
        vscode.window.showInformationMessage(`SpecPress: Your changes are committed on "${current}" (local repository, not pushed yet).`)
      } else if (choice === 'Stash') {
        await git(repoRoot, ['stash', 'push', '--include-untracked', '-m', `SpecPress: changes on ${current || 'detached HEAD'} before switching to ${branch}`])
        vscode.window.showInformationMessage('SpecPress: Your changes are stashed. Get them back with Source Control \u203a Stashes \u203a Pop Stash (or "git stash pop").')
      } else if (choice === 'Discard') {
        const sure = await vscode.window.showWarningMessage(
          `Discard the changes of ${changes.length} file(s)? This cannot be undone.`,
          { modal: true, detail: 'New files that git does not track yet are kept.' }, 'Discard changes')
        if (sure !== 'Discard changes') return false
        await git(repoRoot, ['reset', '--hard', 'HEAD'])
      }
    } catch (e) {
      vscode.window.showErrorMessage(`SpecPress: ${choice} failed: ${e.message}`)
      return false
    }
    return (await workingCopyChanges(repoRoot).catch(() => ['?'])).length === 0
  }

  /** Fetches and switches the working copy to the latest version of a branch. */
  async switchTo(branch) {
    const repoRoot = this.repoRoot()
    if (!repoRoot || this.busy) return
    const b = this.branches || await listBranches(repoRoot)
    const known = [...b.protected, ...b.crs].find(x => x.name === branch)
    if (!known) {
      vscode.window.showErrorMessage(`SpecPress: Unknown branch "${branch}".`)
      return
    }

    const changes = await workingCopyChanges(repoRoot).catch(() => [])
    if (changes.length && !(await this.resolveChanges(repoRoot, changes, b.current, branch))) {
      this.status('Not switched: the working copy has uncommitted changes.')
      return
    }

    this.busy = true
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Switching to ${branch}` }, async (progress) => {
        if (b.remote) {
          progress.report({ message: `fetching from ${b.remote}...` })
          this.status(`Fetching from ${b.remote} ...`)
          try {
            await git(repoRoot, ['fetch', b.remote, '--prune'], { timeout: 180000 })
          } catch (e) {
            vscode.window.showWarningMessage(`SpecPress: Could not fetch from ${b.remote} (offline?). Switching to the version known locally. ${e.message}`)
          }
        }
        progress.report({ message: 'switching...' })
        const fresh = await listBranches(repoRoot)
        const target = [...fresh.protected, ...fresh.crs].find(x => x.name === branch) || known
        if (target.local) {
          if (fresh.current !== branch) await git(repoRoot, ['switch', branch])
          if (target.remote && fresh.remote) {
            try {
              await git(repoRoot, ['merge', '--ff-only', `${fresh.remote}/${branch}`])
            } catch (e) {
              vscode.window.showWarningMessage(
                `SpecPress: "${branch}" has local commits that are not on ${fresh.remote}, so it was not updated to the latest published version. ` +
                'Use Sync (pull/push) in the Source Control view to combine them.')
            }
          }
        } else if (target.remote && fresh.remote) {
          await git(repoRoot, ['switch', '--track', `${fresh.remote}/${branch}`])
        }
      })
      const head = (await git(repoRoot, ['log', '-1', '--format=%h %s']).catch(() => '')).trim()
      vscode.window.showInformationMessage(`SpecPress: Switched to "${branch}" (latest version: ${head}).`)
      this.busy = false
      this.status(`Switched to ${branch}.`)
      this.onSwitched()
    } catch (e) {
      this.busy = false
      vscode.window.showErrorMessage(`SpecPress: Could not switch to "${branch}": ${e.message}`)
      this.status('Not switched (see the message).')
    }
    await this.sendData()
  }

  /**
   * "Create new CR branch": asks for CR number, source company and title, creates the
   * branch CR####_COMPANY_TITLE from the latest version of `release`, switches to it and
   * writes history/CRxxxx.json with the known fields.
   * @param {string} release - Release branch the CR is based on (Rel-20, Rel-21, ...).
   */
  async createCR(release) {
    const repoRoot = this.repoRoot()
    if (!repoRoot || this.busy) return
    const spec = this.specRoot()
    if (!spec) {
      vscode.window.showErrorMessage('SpecPress: No specification root is configured (specpress.specificationRootPath).')
      return
    }
    const b = this.branches || await listBranches(repoRoot)
    if (!RELEASE_RE.test(release) || !b.protected.some(p => p.name === release)) {
      vscode.window.showErrorMessage(`SpecPress: "${release}" is not a release branch (Rel-20, Rel-21, ...). A new CR is based on a release branch.`)
      return
    }
    const relHistory = path.relative(repoRoot, path.join(spec, 'history', CR_DRAFT_FILE)).replace(/\\/g, '/')

    const start = await vscode.window.showInformationMessage(
      `Create a new CR for "${release}"?`,
      { modal: true, detail: `SpecPress asks for the CR number, the source company and the title, creates a CR branch from the latest version of ${release}, switches the working copy to it and prepares the CR meta data (${relHistory}).` },
      'Create CR')
    if (start !== 'Create CR') return

    const changes = await workingCopyChanges(repoRoot).catch(() => [])
    if (changes.length && !(await this.resolveChanges(repoRoot, changes, b.current, `new CR branch of ${release}`, `a new CR branch of ${release}`))) {
      this.status('No CR branch created: the working copy has uncommitted changes.')
      return
    }

    const number = await vscode.window.showInputBox({
      title: `New CR for ${release} (1/3)`,
      prompt: 'CR number (1-9999)',
      placeHolder: 'e.g. 42',
      ignoreFocusOut: true,
      validateInput: (v) => /^\s*\d{1,4}\s*$/.test(v) && parseInt(v, 10) > 0 ? null : 'Enter a number from 1 to 9999.',
    })
    if (number === undefined) return
    const company = await vscode.window.showInputBox({
      title: `New CR for ${release} (2/3)`,
      prompt: 'Source company ("Source to WG" of the cover page)',
      placeHolder: 'e.g. Ericsson',
      ignoreFocusOut: true,
      validateInput: (v) => companyPart(v) ? null : 'Enter the name of the company (letters or digits).',
    })
    if (company === undefined) return
    const title = await vscode.window.showInputBox({
      title: `New CR for ${release} (3/3)`,
      prompt: 'Title of the CR',
      placeHolder: 'e.g. Correction of the handover procedure',
      ignoreFocusOut: true,
      validateInput: (v) => !titlePart(v) ? 'Enter the title of the CR (letters or digits).'
        : v.trim().length > crSchema.properties.Title.maxLength ? `At most ${crSchema.properties.Title.maxLength} characters.` : null,
    })
    if (title === undefined) return

    const crNum = parseInt(number, 10)
    const name = crBranchName(crNum, company, title)
    try {
      await git(repoRoot, ['check-ref-format', '--branch', name])
    } catch (e) {
      vscode.window.showErrorMessage(`SpecPress: "${name}" is not a valid branch name.`)
      return
    }

    this.busy = true
    try {
      // The latest published branches: the new name must not exist, and the CR starts from
      // the latest version of the release
      let fresh = b
      if (b.remote) {
        this.status(`Fetching from ${b.remote} ...`)
        try {
          await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Fetching from ${b.remote}` },
            () => git(repoRoot, ['fetch', b.remote, '--prune'], { timeout: 180000 }))
        } catch (e) {
          vscode.window.showWarningMessage(`SpecPress: Could not fetch from ${b.remote} (offline?). The CR branch is created from the version of ${release} known locally. ${e.message}`)
        }
        fresh = await listBranches(repoRoot)
      }
      const exists = [...fresh.protected, ...fresh.crs].find(x => x.name === name)
      if (exists) {
        this.busy = false
        this.status('')
        const where = exists.local ? 'in your local repository' : `on ${fresh.remote}`
        const choice = await vscode.window.showErrorMessage(`SpecPress: The branch "${name}" already exists ${where}.`, 'Switch to it')
        if (choice === 'Switch to it') await this.switchTo(name)
        return
      }
      const base = fresh.protected.find(p => p.name === release)
      const baseRef = base && base.remote && fresh.remote ? `${fresh.remote}/${release}` : release

      this.busy = false
      const ok = await vscode.window.showInformationMessage(
        `Create the CR branch "${name}"?`,
        { modal: true, detail: `The branch starts from the latest version of ${release} (${baseRef}). The working copy is switched to it, and ${relHistory} is created with the CR number, title, source company and release. The branch is not published until you push it.` },
        'Create branch')
      if (ok !== 'Create branch') { this.status(''); return }
      this.busy = true

      await git(repoRoot, ['switch', '--no-track', '-c', name, baseRef])
    } catch (e) {
      this.busy = false
      vscode.window.showErrorMessage(`SpecPress: Could not create the CR branch "${name}": ${e.message}`)
      this.status('No CR branch created (see the message).')
      await this.sendData()
      return
    }

    // CR meta data of the new branch (front page data of the new working copy)
    const file = path.join(spec, 'history', CR_DRAFT_FILE)
    let data = null
    try {
      if (fs.existsSync(file)) {
        vscode.window.showWarningMessage(`SpecPress: ${relHistory} already exists; it is not overwritten.`)
        data = JSON.parse(fs.readFileSync(file, 'utf8'))
      } else {
        data = newCRData({ number: crNum, company: company.trim(), title: title.trim(), release })
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify(data, null, '\t') + '\n', 'utf8')
      }
    } catch (e) {
      vscode.window.showErrorMessage(`SpecPress: The CR branch "${name}" was created, but ${relHistory} could not be written: ${e.message}`)
    }

    this.busy = false
    this.status(`Created and switched to ${name}.`)
    this.onSwitched()
    await this.sendData()
    try {
      await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false })
    } catch (e) { /* not written */ }
    const missing = data ? missingCRFields(data) : []
    vscode.window.showInformationMessage(
      `CR branch "${name}" created. Please complete the CR cover page before writing the actual CR.`,
      {
        modal: true,
        detail: `${relHistory} is open in the editor.` +
          (missing.length ? ` Still to be filled in: ${missing.join(', ')}.` : '') +
          ' The editor proposes the fields and their values (Ctrl+Space) and explains them on hover; right-click > "SpecPress: Open Preview" shows the cover page.' +
          ' The file is not committed yet.',
      })
  }
}

module.exports = { ReleaseForm, crBranchName, companyPart, titlePart, newCRData, missingCRFields }
