/**
 * "Current version" of a CR, derived instead of maintained by hand: the latest
 * specification version (a tag x.y.z) of the CR's release.
 *
 * Release: the "Release" field of the CR meta data (20, "20" or "Rel-20"). Its branch is
 * Rel-20; if that branch does not exist yet (work on a new release started, nothing of it
 * released), the previous release branches are tried (Rel-19, Rel-18, ...), and finally
 * main. The latest version tag reachable from the first existing branch is the current
 * version. Tags without a version number (e.g. TDoc numbers) are ignored.
 */
const { gitSync } = require('./gitHelpers')

/** Release branches: Rel-20, rel-21, release/21, Release-19 ... */
const RELEASE_BRANCH_RE = /^rel(?:ease)?[-_/ ]?(\d+)/i
const MAIN_BRANCH_RE = /^(main|master)$/i

/** Specification version (x.y.z) in a tag name ("18.5.0", "v18.5.0", "TS38.413-v18.5.0"), or null. */
function versionOfTag(tag) {
  const m = String(tag).match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d.])/)
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)] : null
}

const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** Release number of a "Release" value (20, "20", "Rel-20"), or null. */
function releaseNumber(value) {
  if (value === null || value === undefined) return null
  const n = parseInt(String(value).trim().replace(/^\D+/, ''), 10)
  return Number.isFinite(n) ? n : null
}

/**
 * Branches by name from `git for-each-ref --format=%(refname) refs/heads/ refs/remotes/`
 * (a local branch wins over origin/<name>).
 * @returns {Map<string, string>} branch name → ref to use with git
 */
function refsFromList(out) {
  const lines = String(out || '').split('\n').filter(Boolean)
  const refs = new Map()
  for (const ref of lines) {
    if (ref.startsWith('refs/heads/')) refs.set(ref.slice(11), ref.slice(11))
  }
  for (const ref of lines) {
    const m = ref.match(/^refs\/remotes\/([^/]+)\/(.+)$/)
    if (m && m[2] !== 'HEAD' && !refs.has(m[2])) refs.set(m[2], `${m[1]}/${m[2]}`)
  }
  return refs
}

/** Local and remote-tracking branches by name (see refsFromList). */
function branchRefs(repoRoot) {
  return refsFromList(gitSync(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/']))
}

/**
 * The branch whose latest version tag is the current version of a release: Rel-<n>, else
 * the previous release branches, else main/master.
 * @param {Map<string, string>} refs - See refsFromList().
 * @param {number|string} release
 * @returns {{name: string, ref: string}|null}
 */
function versionBranchOf(refs, release) {
  const n = releaseNumber(release)
  if (n !== null) {
    for (let r = n; r >= 0; r--) {
      for (const [name, ref] of refs) {
        const m = name.match(RELEASE_BRANCH_RE)
        if (m && parseInt(m[1], 10) === r) return { name, ref }
      }
    }
  }
  for (const [name, ref] of refs) if (MAIN_BRANCH_RE.test(name)) return { name, ref }
  return null
}

/** versionBranchOf() for the branches of a repository. */
function versionBranch(repoRoot, release) {
  return versionBranchOf(branchRefs(repoRoot), release)
}

/**
 * The highest version tag (x.y.z) in the output of
 * `git tag --merged <ref> --format=%(refname:short)%09%(*objectname)%09%(objectname)`.
 * @returns {{tag: string, version: string, hash: string}|null}
 */
function bestVersionTag(out) {
  let best = null
  for (const line of String(out || '').split('\n').filter(Boolean)) {
    const [tag, peeled, obj] = line.split('\t')
    const v = versionOfTag(tag)
    if (v && (!best || compareVersions(v, best.v) > 0)) best = { tag, v, hash: peeled || obj }
  }
  return best ? { tag: best.tag, version: best.v.join('.'), hash: best.hash } : null
}

/**
 * The highest version tag (x.y.z) reachable from a ref.
 * @returns {{tag: string, version: string, hash: string}|null}
 */
function latestVersionTagSync(repoRoot, ref) {
  try {
    return bestVersionTag(gitSync(repoRoot, ['tag', '--merged', ref, '--format=%(refname:short)%09%(*objectname)%09%(objectname)']))
  } catch (e) { return null }
}

/**
 * The current version of a CR's release (see the module comment).
 * @param {string} repoRoot
 * @param {number|string} release - The "Release" field.
 * @returns {{version: string, tag: string, branch: string, hash: string}|null} null: no branch or no version tag.
 */
function deriveCurrentVersion(repoRoot, release) {
  const branch = versionBranch(repoRoot, release)
  if (!branch) return null
  const latest = latestVersionTagSync(repoRoot, branch.ref)
  return latest ? { version: latest.version, tag: latest.tag, branch: branch.name, hash: latest.hash } : null
}

/**
 * deriveCurrentVersion() with asynchronous git calls (does not block the VS Code extension host).
 * @returns {Promise<{version: string, tag: string, branch: string, hash: string}|null>}
 */
async function deriveCurrentVersionAsync(repoRoot, release) {
  const { git } = require('./gitHelpers')
  const branch = versionBranchOf(refsFromList(await git(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/'])), release)
  if (!branch) return null
  const tags = await git(repoRoot, ['tag', '--merged', branch.ref, '--format=%(refname:short)%09%(*objectname)%09%(objectname)']).catch(() => '')
  const latest = bestVersionTag(tags)
  return latest ? { version: latest.version, tag: latest.tag, branch: branch.name, hash: latest.hash } : null
}

/**
 * CR meta data with the derived "Current version" (a copy, for rendering the cover page).
 * @param {object} crData
 * @param {string|null} version - null: not derived (keeps the value of the file).
 */
function withCurrentVersion(crData, version) {
  if (!crData || !version) return crData
  return Object.assign({}, crData, { 'Current version': version })
}

module.exports = {
  RELEASE_BRANCH_RE, MAIN_BRANCH_RE, versionOfTag, compareVersions, releaseNumber,
  refsFromList, branchRefs, versionBranchOf, versionBranch, bestVersionTag, latestVersionTagSync,
  deriveCurrentVersion, deriveCurrentVersionAsync, withCurrentVersion,
}
