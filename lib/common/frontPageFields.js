/**
 * Fields of the specification front page that SpecPress derives from git instead of the
 * front page data file (specFrontPage.json):
 *
 * - RELEASE ("Release 20"): the release branch of the rendered version:
 *   1. the branch name, if it is a release branch (the working copy's branch; CI: the
 *      branch of the pipeline, passed as `branch`; or the exported ref itself);
 *   2. the release branches that contain the commit: the lowest of them (a commit made on
 *      Rel-20 and merged into Rel-21 belongs to Release 20);
 *   3. otherwise (a CR branch): the release branch it was created from, i.e. the one with
 *      the most recent merge-base (the lowest on a tie);
 *   unknown (no git, no release branch, or the branch main/master): "??".
 * - VERSION ("V20.2.0"): on a release branch (cases 1 and 2), the latest version tag
 *   (x.y.z) reachable from the commit; on a CR branch (case 3), the latest version tag of
 *   its release branch (as "Current version" of the CR cover page). Unknown: "??".
 * - DATE ("2026-12"): the month of the rendered commit (the working copy: HEAD). Unknown: "??".
 *
 * The file's INITIAL_RELEASE (the release in which the specification was introduced) is
 * not shown on the front page; VERSION, DATE and RELEASE of the file are replaced.
 */
const { git } = require('./gitHelpers')
const { RELEASE_BRANCH_RE, MAIN_BRANCH_RE, refsFromList, versionBranchOf, bestVersionTag } = require('./crVersion')

const UNKNOWN = '??'
const TAG_FORMAT = '--format=%(refname:short)%09%(*objectname)%09%(objectname)'

/** Release number of a branch name ("Rel-20", "origin/Rel-20", "refs/heads/Rel-20"), or null. */
function releaseOfBranch(name) {
  const short = String(name || '').replace(/^refs\/(heads|remotes\/[^/]+)\//, '').replace(/^origin\//, '')
  const m = short.match(RELEASE_BRANCH_RE)
  return m ? parseInt(m[1], 10) : null
}

const isMainBranch = (name) => MAIN_BRANCH_RE.test(String(name || '').replace(/^refs\/(heads|remotes\/[^/]+)\//, '').replace(/^origin\//, ''))

/**
 * Derives RELEASE, VERSION and DATE for a version of the specification (see the module comment).
 * @param {object} o
 * @param {string|null} o.repoRoot
 * @param {string|null} [o.revision] - Exported commit/ref; null or 'local': the working copy (HEAD).
 * @param {string|null} [o.branch] - Branch of the version, if known (CI: CI_COMMIT_BRANCH).
 * @returns {Promise<{release: number|null, version: string|null, date: string|null, branch: string|null}>}
 */
async function deriveFrontPageFields({ repoRoot, revision = null, branch = null }) {
  const none = { release: null, version: null, date: null, branch: null }
  if (!repoRoot) return none
  const ref = revision && revision !== 'local' ? revision : 'HEAD'
  if (String(ref).startsWith('-') || (branch && String(branch).startsWith('-'))) return none
  const hash = (await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => '')).trim()
  if (!hash) return none // no commit yet

  const [iso, current, refList, containing] = await Promise.all([
    git(repoRoot, ['show', '-s', '--format=%cI', hash]).catch(() => ''),
    ref === 'HEAD' && !branch ? git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']).then(s => s.trim(), () => '') : Promise.resolve(''),
    git(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/']).catch(() => ''),
    git(repoRoot, ['for-each-ref', '--contains', hash, '--format=%(refname)', 'refs/heads/', 'refs/remotes/']).catch(() => ''),
  ])
  const date = /^\d{4}-\d{2}/.test(iso.trim()) ? iso.trim().slice(0, 7) : null
  const name = branch || current || (ref !== 'HEAD' ? ref : '')
  const refs = refsFromList(refList)
  const releases = [...refs].map(([n, r]) => ({ name: n, ref: r, release: releaseOfBranch(n) })).filter(b => b.release !== null)

  let release = releaseOfBranch(name)
  let onBranch = release !== null
  if (release === null && isMainBranch(name)) return { ...none, date }
  if (release === null) {
    const inside = containing.split('\n').map(releaseOfBranch).filter(n => n !== null)
    if (inside.length) { release = Math.min(...inside); onBranch = true }
  }
  if (release === null && releases.length) {
    // A CR branch: the release branch it was created from (the most recent merge-base)
    const points = await Promise.all(releases.map(async (b) => {
      try {
        const base = (await git(repoRoot, ['merge-base', hash, b.ref])).trim()
        const t = base ? parseInt((await git(repoRoot, ['show', '-s', '--format=%ct', base])).trim(), 10) || 0 : null
        return t === null ? null : { release: b.release, t }
      } catch (e) { return null } // unrelated history
    }))
    let best = null
    for (const p of points) if (p && (!best || p.t > best.t || (p.t === best.t && p.release < best.release))) best = p
    if (best) release = best.release
  }
  if (release === null) return { ...none, date }

  let version = null
  if (onBranch) {
    version = (bestVersionTag(await git(repoRoot, ['tag', '--merged', hash, TAG_FORMAT]).catch(() => '')) || {}).version || null
  } else {
    const vb = versionBranchOf(refs, release)
    if (vb) version = (bestVersionTag(await git(repoRoot, ['tag', '--merged', vb.ref, TAG_FORMAT]).catch(() => '')) || {}).version || null
  }
  const relBranch = releases.find(b => b.release === release)
  return { release, version, date, branch: relBranch ? relBranch.name : `Rel-${release}` }
}

/**
 * Front page data with the derived fields (a copy, for rendering): RELEASE, VERSION and
 * DATE as derived, "??" where unknown.
 * @param {object|null} frontPage
 * @param {{release: number|null, version: string|null, date: string|null}|null} derived
 */
function withFrontPageFields(frontPage, derived) {
  if (!frontPage) return frontPage
  const d = derived || {}
  return Object.assign({}, frontPage, {
    RELEASE: d.release !== null && d.release !== undefined ? `Release ${d.release}` : UNKNOWN,
    VERSION: d.version ? `V${d.version}` : UNKNOWN,
    DATE: d.date || UNKNOWN,
  })
}

/** The derived fields of rendered front page data (to apply them to another version's data); only those it has. */
function frontPageFieldsOf(frontPage) {
  const out = {}
  if (!frontPage) return out
  for (const key of ['RELEASE', 'VERSION', 'DATE']) if (frontPage[key] !== undefined) out[key] = frontPage[key]
  return out
}

module.exports = { deriveFrontPageFields, withFrontPageFields, frontPageFieldsOf, releaseOfBranch, UNKNOWN }
