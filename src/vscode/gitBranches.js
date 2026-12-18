/**
 * Git helpers of the "Release, Version, CR" section in the preview side bar.
 *
 * Protected branches: main/master and the release branches (Rel-20, Rel-21, ...).
 * CR branches: all other branches (local and on the remote), newest first.
 * Target release of a CR branch: the "Release" field of its CR meta data
 * (history/CRxxxx.json, as the CI pipeline uses it), else the release branch it was created
 * from (latest merge-base), else main.
 *
 * All git calls run without a shell (execFile) and, for the lists, asynchronously.
 */
const { execFile } = require('child_process')

const RELEASE_RE = /^rel(?:ease)?[-_/ ]?(\d+)/i
const MAIN_RE = /^(main|master)$/i
// Only the draft CR meta data of the CR being prepared (placeholder number). CR####.json files
// with real numbers belong to earlier CRs already merged into the release branch.
const CR_FILE_RE = /(^|\/)CRxxxx\.json$/i

/** Runs git; resolves with stdout, rejects with an Error carrying stderr. */
function git(repoRoot, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, windowsHide: true, timeout: opts.timeout || 120000 },
      (err, stdout, stderr) => {
        if (err) {
          const e = new Error((stderr || err.message || '').trim())
          e.code = err.code
          reject(e)
        } else resolve(stdout)
      })
  })
}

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
  const remote = await remoteName(repoRoot)
  const current = (await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim() || null
  const refs = ['refs/heads/']
  if (remote) refs.push(`refs/remotes/${remote}/`)
  const out = await git(repoRoot, ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(committerdate:unix)', ...refs])
  const byName = new Map()
  for (const line of out.split('\n').filter(Boolean)) {
    const [ref, hash, date] = line.split('\t')
    let name, isLocal
    if (ref.startsWith('refs/heads/')) { name = ref.slice(11); isLocal = true }
    else {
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
    const listing = await git(repoRoot, ['ls-tree', '--name-only', branch.hash, '--', dir])
    const crFile = listing.split('\n').map(s => s.trim()).find(f => CR_FILE_RE.test(f))
    if (crFile) {
      const data = JSON.parse(await git(repoRoot, ['show', `${branch.hash}:${crFile}`]))
      if (data && data.Release !== undefined) target = branchForRelease(data.Release, names)
    }
  } catch (e) { /* no CR file: branch point below */ }
  if (!target) {
    // Branch point: the protected branch with the most recent merge-base
    let best = null
    for (const p of protectedBranches) {
      try {
        const base = (await git(repoRoot, ['merge-base', branch.hash, p.hash])).trim()
        if (!base) continue
        const date = parseInt((await git(repoRoot, ['show', '-s', '--format=%ct', base])).trim(), 10) || 0
        if (!best || date > best.date) best = { name: p.name, date }
      } catch (e) { /* unrelated history */ }
    }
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

/** Specification version (x.y.z) contained in a tag name ("18.5.0", "v18.5.0", "TS38.413-v18.5.0"), or null. */
function versionOfTag(tag) {
  const m = String(tag).match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d.])/)
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)] : null
}

const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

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
 * Checks the CR meta data of the working copy (history/CRxxxx.json) against its target
 * release branch: "Current version" must be the latest version tagged on that branch, and
 * that version must be merged into the working copy's branch.
 *
 * Target release: the "Release" field, else the major number of "Current version"
 * (2.0.6 → Rel-2, 18.5.0 → Rel-18).
 *
 * @param {string} repoRoot
 * @param {string} specRoot - Absolute path of the specification root.
 * @returns {Promise<null|{file: string, current: string, target: string|null, latest: string|null, latestTag: string|null, problems: string[]}>}
 *   null if there is no CR meta data file (no CR branch).
 */
async function checkCRVersion(repoRoot, specRoot) {
  const fs = require('fs')
  const path = require('path')
  const dir = path.join(specRoot, 'history')
  let file = null
  try { file = fs.readdirSync(dir).find(f => /^CRxxxx\.json$/i.test(f)) || null } catch (e) { return null }
  if (!file) return null
  const relFile = path.relative(repoRoot, path.join(dir, file)).replace(/\\/g, '/')
  let data
  try { data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) } catch (e) {
    return { file: relFile, current: '', target: null, latest: null, latestTag: null, problems: [`${relFile} cannot be read: ${e.message}`] }
  }
  const current = String(data['Current version'] || '').trim()
  const v = versionOfTag(current)
  const problems = []
  const releaseField = data.Release !== undefined && data.Release !== null && String(data.Release).trim() !== ''
    ? parseInt(String(data.Release).replace(/^\D+/, ''), 10) : null
  if (releaseField !== null && v && v[0] !== releaseField) {
    problems.push(`"Current version" ${current} belongs to Rel-${v[0]}, but "Release" is ${releaseField}.`)
  }
  const releaseNum = releaseField !== null ? releaseField : (v ? v[0] : null)
  if (releaseNum === null) {
    return { file: relFile, current, target: null, latest: null, latestTag: null, problems: [`${relFile} has neither "Release" nor a valid "Current version" (x.y.z).`] }
  }

  const branches = await listBranches(repoRoot)
  const target = branchForRelease(releaseNum, branches.protected.map(p => p.name))
  if (!target) {
    problems.push(`No branch Rel-${releaseNum} found, so "Current version" cannot be checked.`)
    return { file: relFile, current, target: null, latest: null, latestTag: null, problems }
  }
  const t = branches.protected.find(p => p.name === target)
  const latest = await latestVersionTag(repoRoot, t.hash)
  if (!latest) return { file: relFile, current, target, latest: null, latestTag: null, problems }

  if (!v) {
    problems.push(`"Current version" is missing in ${relFile}; the latest version on ${target} is ${latest.version} (tag ${latest.tag}).`)
  } else if (compareVersions(v, versionOfTag(latest.version)) !== 0) {
    problems.push(`"Current version" is ${current}, but the latest version on ${target} is ${latest.version} (tag ${latest.tag}). ` +
      `Update "Current version" in ${relFile}.`)
  }
  const merged = await git(repoRoot, ['merge-base', '--is-ancestor', latest.hash, 'HEAD']).then(() => true, () => false)
  if (!merged) {
    problems.push(`The latest version of ${target} (${latest.tag}) is not merged into this branch yet. ` +
      `Merge ${target} into it (Source Control view \u203a \u22ef \u203a Branch \u203a Merge...), so the CR is based on the latest specification.`)
  }
  return { file: relFile, current, target, latest: latest.version, latestTag: latest.tag, problems }
}

module.exports = { git, listBranches, targetOf, workingCopyChanges, remoteName, isProtected, branchForRelease, versionOfTag, compareVersions, latestVersionTag, checkCRVersion, RELEASE_RE, MAIN_RE }
