/**
 * "Releases and CRs" section of the preview side bar (extension side).
 *
 * Shows the branch of the working copy and its target release, the protected branches
 * (main, Rel-20, Rel-21, ...) and, per release, its CR branches. "Switch to" fetches from
 * the remote and switches the working copy to the latest version of the chosen branch.
 * Uncommitted changes are explained first, with the choice to commit, stash or discard them.
 */
const vscode = require('vscode')
const path = require('path')
const { git, listBranches, targetOf, workingCopyChanges, checkCRVersion } = require('./gitBranches')

const TARGET_CACHE_KEY = 'specpress.crTargets'
const MAX_TARGETS = 80 // CR branches whose target release is determined (newest first)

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
  }

  status(text, extra = {}) {
    this.post(Object.assign({ type: 'spRelStatus', text, busy: this.busy }, extra))
  }

  /**
   * Explains uncommitted changes and lets the user commit, stash or discard them.
   * @returns {Promise<boolean>} true if the working copy is clean now.
   */
  async resolveChanges(repoRoot, changes, current, branch) {
    const shown = changes.slice(0, 6).join(', ') + (changes.length > 6 ? `, and ${changes.length - 6} more` : '')
    const here = current ? `the branch "${current}"` : 'the current version (no branch)'
    const detail =
      `Git can only switch to "${branch}" after these changes have been put somewhere safe. You can:\n\n` +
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
}

module.exports = { ReleaseForm }
