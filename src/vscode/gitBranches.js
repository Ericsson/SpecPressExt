/**
 * Git helpers of the "Releases and CRs" section in the preview side bar.
 *
 * Protected branches: main/master and the release branches (Rel-20, Rel-21, ...).
 * CR branches: all other branches (local and on the remote), newest first.
 * Target release of a CR branch: the "Release" field of its CR meta data
 * (history/CRxxxx.json, as the CI pipeline uses it), else the release branch it was created
 * from (latest merge-base), else main.
 *
 * All git calls run without a shell and asynchronously (specpress git()).
 */
const { git, versionOfTag, compareVersions, releaseNumber: crReleaseNumber, refsFromList, versionBranchOf, bestVersionTag, deriveFrontPageFields } = require('../../lib')

const RELEASE_RE = /^rel(?:ease)?[-_/ ]?(\d+)/i
const MAIN_RE = /^(main|master)$/i
// Only the draft CR meta data of the CR being prepared (placeholder number). CR####.json files
// with real numbers belong to earlier CRs already merged into the release branch.
const CR_FILE_RE = /(^|\/)CRxxxx\.json$/i

const isProtected = (name) => MAIN_RE.test(name) || RELEASE_RE.test(name)
const releaseNumber = (name) => { const m = name.match(RELEASE_RE); return m ? parseInt(m[1], 10) : null }

/** Name of the first remote (normally "origin"), or null. */
async function remoteName(repoRoot) {
  const out = await git(repoRoot, ['remote']).catch(() => '')
  const names = out.split('\n').map(s => s.trim()).filter(Boolean)
  return names.includes('origin') ? 'origin' : (names[0] || null)
}

/**
 * Local and remote branches, merged by name.
 * @returns {Promise<{current: string|null, remote: string|null,
 *   protected: {name, hash, date, local, remote}[], crs: {name, hash, date, local, remote}[]}>}
 */
async function listBranches(repoRoot) {
  // Independent calls in parallel (each git process takes 0.1-0.3 s on Windows)
  const [remote, current, out] = await Promise.all([
    remoteName(repoRoot),
    git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']).then(s => s.trim() || null, () => null),
    git(repoRoot, ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(committerdate:unix)', 'refs/heads/', 'refs/remotes/']),
  ])
  const byName = new Map()
  for (const line of out.split('\n').filter(Boolean)) {
    const [ref, hash, date] = line.split('\t')
    let name, isLocal
    if (ref.startsWith('refs/heads/')) { name = ref.slice(11); isLocal = true }
    else {
      if (!remote || !ref.startsWith(`refs/remotes/${remote}/`)) continue
      name = ref.slice(`refs/remotes/${remote}/`.length)
      isLocal = false
      if (name === 'HEAD') continue
    }
    const e = byName.get(name) || { name, hash, date: 0, local: false, remote: false }
    const d = parseInt(date, 10) || 0
    if (d >= e.date) { e.date = d; e.hash = hash }
    if (isLocal) e.local = true; else e.remote = true
    byName.set(name, e)
  }
  const all = [...byName.values()]
  const prot = all.filter(b => isProtected(b.name)).sort((a, b) => {
    if (MAIN_RE.test(a.name) !== MAIN_RE.test(b.name)) return MAIN_RE.test(a.name) ? -1 : 1
    return (releaseNumber(a.name) || 0) - (releaseNumber(b.name) || 0) || a.name.localeCompare(b.name)
  })
  const crs = all.filter(b => !isProtected(b.name)).sort((a, b) => b.date - a.date)
  return { current, remote, protected: prot, crs }
}

/** Protected branch for a CR "Release" value (20, "20", "Rel-20"), or null. */
function branchForRelease(release, protectedNames) {
  const n = parseInt(String(release).replace(/^\D+/, ''), 10)
  if (!isFinite(n)) return null
  return protectedNames.find(p => releaseNumber(p) === n) || null
}

/**
 * Target branch of a CR branch (see the module comment). Cached by commit hash.
 * @param {string} relSpec - Specification root relative to the repository root ('/' separators).
 * @param {Map<string, string>} cache - hash → target
 */
async function targetOf(repoRoot, relSpec, branch, protectedBranches, cache) {
  if (cache && cache.has(branch.hash)) return cache.get(branch.hash)
  const names = protectedBranches.map(p => p.name)
  let target = null
  try {
    const dir = (relSpec ? relSpec.replace(/\\/g, '/') + '/' : '') + 'history/'
    // Usually spelled CRxxxx.json: read it directly; otherwise find its spelling first
    let text = await git(repoRoot, ['show', `${branch.hash}:${dir}CRxxxx.json`]).catch(() => null)
    if (text === null) {
      const listing = await git(repoRoot, ['ls-tree', '--name-only', branch.hash, '--', dir])
      const crFile = listing.split('\n').map(s => s.trim()).find(f => CR_FILE_RE.test(f))
      if (crFile) text = await git(repoRoot, ['show', `${branch.hash}:${crFile}`])
    }
    if (text !== null) {
      const data = JSON.parse(text)
      if (data && data.Release !== undefined) target = branchForRelease(data.Release, names)
    }
  } catch (e) { /* no CR file: branch point below */ }
  if (!target) {
    // Branch point: the protected branch with the most recent merge-base (all in parallel)
    const dates = await Promise.all(protectedBranches.map(async (p) => {
      try {
        const base = (await git(repoRoot, ['merge-base', branch.hash, p.hash])).trim()
        if (!base) return null
        return { name: p.name, date: parseInt((await git(repoRoot, ['show', '-s', '--format=%ct', base])).trim(), 10) || 0 }
      } catch (e) { return null } // unrelated history
    }))
    let best = null
    for (const d of dates) if (d && (!best || d.date > best.date)) best = d
    target = best ? best.name : (names.find(n => MAIN_RE.test(n)) || null)
  }
  if (cache) cache.set(branch.hash, target)
  return target
}

/** Changes of tracked files in the working copy (untracked files do not block a switch). */
async function workingCopyChanges(repoRoot) {
  const out = await git(repoRoot, ['status', '--porcelain'])
  return out.split('\n').filter(l => l && !l.startsWith('??')).map(l => l.slice(3).trim())
}

/**
 * Latest specification version on a branch: the highest x.y.z among the tags reachable from
 * it (tags without a version, e.g. TDoc numbers of merged CRs, are ignored).
 * @returns {Promise<{tag: string, version: string, hash: string}|null>}
 */
async function latestVersionTag(repoRoot, branchHash) {
  const out = await git(repoRoot, ['tag', '--merged', branchHash, '--format=%(refname:short)%09%(*objectname)%09%(objectname)']).catch(() => '')
  let best = null
  for (const line of out.split('\n').filter(Boolean)) {
    const [tag, peeled, obj] = line.split('\t')
    const v = versionOfTag(tag)
    if (v && (!best || compareVersions(v, best.v) > 0)) best = { tag, v, hash: peeled || obj }
  }
  return best ? { tag: best.tag, version: best.v.join('.'), hash: best.hash } : null
}

/**
 * Checks the CR of the working copy (history/CRxxxx.json) against its release: the current
 * version of the release (derived by specpress deriveCurrentVersion: the latest version tag
 * of Rel-<Release>, else of an earlier release branch, else of main) must be merged into the
 * working copy's branch. A CR branch that has already been merged (see crMergedFrom) gets
 * only that problem: it should not be continued.
 *
 * @param {string} repoRoot
 * @param {string} specRoot - Absolute path of the specification root.
 * @returns {Promise<null|{file: string, current: string|null, target: string|null, latest: string|null, latestTag: string|null, merged: object|null, problems: string[]}>}
 *   null if there is no CR meta data file (no CR branch). `current`/`latest`: the derived
 *   current version; `target`: the branch it was taken from.
 */
async function checkCRVersion(repoRoot, specRoot) {
  const fs = require('fs')
  const path = require('path')
  const dir = path.join(specRoot, 'history')
  let file = null
  try { file = fs.readdirSync(dir).find(f => /^CRxxxx\.json$/i.test(f)) || null } catch (e) { return null }
  if (!file) return null
  const relFile = path.relative(repoRoot, path.join(dir, file)).replace(/\\/g, '/')
  const none = (problems) => ({ file: relFile, current: null, target: null, latest: null, latestTag: null, problems })
  let data
  try { data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) } catch (e) {
    return none([`${relFile} cannot be read: ${e.message}`])
  }
  if (crReleaseNumber(data.Release) === null) return none([`${relFile} has no "Release" (e.g. 20), so the current version cannot be derived.`])

  // Two rounds of parallel git calls (each git process takes 0.1-0.5 s on Windows, more
  // while several run at once)
  const [refList, containing, current, branchRelease] = await Promise.all([
    git(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/']).catch(() => ''),
    git(repoRoot, ['for-each-ref', '--contains', 'HEAD', '--format=%(refname)', 'refs/heads/', 'refs/remotes/']).catch(() => ''),
    git(repoRoot, ['symbolic-ref', '-q', '--short', 'HEAD']).then(s => s.trim(), () => ''),
    // The release branch the CR branch was created from (as for the front page)
    deriveFrontPageFields({ repoRoot }).then(d => d.release, () => null),
  ])
  const mismatch = releaseMismatch(data.Release, branchRelease, refsFromList(refList), relFile)
  const branch = versionBranchOf(refsFromList(refList), data.Release)
  const cr = crNumber(data)
  const candidates = mergeCandidates(refList, [branch && branch.name, 'main', 'master'], current)
  const finalized = cr ? relFile.replace(/[^/]+$/, `${cr}.json`) : null
  const objects = [`HEAD:${relFile}`, ...(finalized ? candidates.map(c => `${c.ref}:${finalized}`) : [])]
  const TAG_FORMAT = '--format=%(refname:short)%09%(*objectname)%09%(objectname)'
  const [tagsOfBranch, tagsOfHead, batch] = await Promise.all([
    branch ? git(repoRoot, ['tag', '--merged', branch.ref, TAG_FORMAT]).catch(() => '') : '',
    git(repoRoot, ['tag', '--merged', 'HEAD', '--format=%(refname:short)']).catch(() => ''),
    git(repoRoot, ['cat-file', '--batch-check'], { input: objects.join('\n') + '\n' }).catch(() => ''),
  ])
  const latest = bestVersionTag(tagsOfBranch)
  if (!branch || !latest) return none([...mismatch, `No version tag (x.y.z) found on Rel-${crReleaseNumber(data.Release)}, an earlier release branch or main, so "Current version" cannot be derived.`])
  const derived = { version: latest.version, tag: latest.tag, branch: branch.name, hash: latest.hash }
  const result = { file: relFile, current: derived.version, target: derived.branch, latest: derived.version, latestTag: derived.tag, merged: null, problems: [...mismatch] }

  // cat-file --batch-check: one line per object, "<spec> missing" if it does not exist
  const present = batch.split('\n').filter(Boolean).map(l => !/ missing$/.test(l))
  result.merged = crMergedFrom({ cr, candidates, draftCommitted: present[0] === true, contains: new Set(containing.split('\n').filter(Boolean)), finalizedIn: present.slice(1) })
  if (result.merged) {
    const m = result.merged
    // A merged CR branch: only this (it should not be continued)
    result.problems = [m.how === 'merge'
      ? `This CR branch has already been merged into ${m.into}${m.cr ? ` (${m.cr})` : ''}. Do not continue on it: for further changes, create a new CR branch from ${m.into}.`
      : `${m.into} already has history/${m.cr}.json: this CR seems to be merged already (e.g. squashed), or its CR number is taken. Do not continue on a merged CR branch: for further changes, create a new CR branch from ${m.into}.`]
    return result
  }
  const merged = tagsOfHead.split('\n').map(s => s.trim()).includes(derived.tag)
  if (!merged) {
    result.problems.push(`The latest version of ${derived.branch} (${derived.tag}) is not merged into this branch yet. ` +
      `Merge ${derived.branch} into it (Source Control view \u203a \u22ef \u203a Branch \u203a Merge...), so the CR is based on the latest specification.`)
  }
  return result
}

/**
 * The problem if the CR branch was created from another release branch than its "Release"
 * says. Only if the branch Rel-<Release> exists: a CR for a release whose branch has not been
 * created yet starts from an earlier release branch.
 * @param {number|string} release - "Release" of the CR meta data.
 * @param {number|null} branchRelease - Release of the branch the CR branch was created from.
 * @param {Map<string, string>} refs - See refsFromList().
 * @returns {string[]} The problem, or none.
 */
function releaseMismatch(release, branchRelease, refs, relFile) {
  const n = crReleaseNumber(release)
  if (n === null || branchRelease === null || branchRelease === undefined || branchRelease === n) return []
  const target = [...refs.keys()].find(name => releaseNumber(name) === n)
  if (!target) return []
  return [`This CR branch was created from Rel-${branchRelease}, but ${relFile} says "Release": ${n}. ` +
    `Correct "Release", or create the CR branch from ${target} ("Create new CR branch").`]
}

/** "CR0007" for the CR number of the CR meta data, or null. */
function crNumber(data) {
  const n = parseInt(String(data && data.CR !== undefined ? data.CR : '').trim(), 10)
  return Number.isFinite(n) && n > 0 ? 'CR' + String(n).padStart(4, '0') : null
}

/**
 * Refs of the branches a CR may have been merged into, in the order of the names: local
 * and remote-tracking (e.g. origin/main; merges happen on the server), not the working
 * copy's own branch.
 * @param {string} refList - Output of `git for-each-ref --format=%(refname) refs/heads/ refs/remotes/`.
 * @returns {{name: string, ref: string}[]}
 */
function mergeCandidates(refList, names, current) {
  const refs = refList.split('\n').filter(Boolean)
  const candidates = []
  const seen = new Set([current])
  for (const name of names) {
    if (!name || seen.has(name)) continue
    seen.add(name)
    for (const ref of refs) {
      if (ref === `refs/heads/${name}` || (ref.startsWith('refs/remotes/') && ref.endsWith(`/${name}`) && ref.split('/').length === 4)) candidates.push({ name, ref })
    }
  }
  return candidates
}

/**
 * Whether the CR of the working copy has been merged into one of the candidate branches:
 * - "merge": the current commit contains the draft (CRxxxx.json) and is part of the branch
 *   (merge commit or fast-forward);
 * - "number": the branch has the finalized history/CR####.json of the CR number (also after a
 *   squash merge; finalize-cr renames the draft).
 * @param {object} o
 * @param {string|null} o.cr - e.g. "CR0007"
 * @param {{name: string, ref: string}[]} o.candidates - See mergeCandidates().
 * @param {boolean} o.draftCommitted - HEAD contains CRxxxx.json.
 * @param {Set<string>} o.contains - Refs that contain HEAD.
 * @param {boolean[]} o.finalizedIn - Per candidate: it has the finalized CR####.json.
 * @returns {null|{into: string, how: 'merge'|'number', cr: string|null}}
 */
function crMergedFrom({ cr, candidates, draftCommitted, contains, finalizedIn }) {
  if (draftCommitted) {
    const hit = candidates.find(c => contains.has(c.ref))
    if (hit) return { into: hit.name, how: 'merge', cr }
  }
  const i = cr ? finalizedIn.indexOf(true) : -1
  return i >= 0 ? { into: candidates[i].name, how: 'number', cr } : null
}
module.exports = { git, listBranches, targetOf, workingCopyChanges, remoteName, isProtected, branchForRelease, versionOfTag, compareVersions, latestVersionTag, checkCRVersion, crMergedFrom, RELEASE_RE, MAIN_RE }
