/**
 * Versions of the DIFF of a CR (base version → 1st revision), as the CR would change its
 * target branch:
 *
 * - not merged yet: base = HEAD of the target branch, revision = the "virtual merge" of the
 *   CR into it (git merge-tree computes the merge without a working copy; git commit-tree
 *   stores it as a commit object that is on no branch). The DIFF shows exactly what the CR
 *   changes on top of the latest target, whether or not the target was merged into the CR;
 * - conflicts with the target: base = branch point (merge-base), revision = HEAD of the CR,
 *   plus the conflicting files (merge the target into the CR branch to resolve them);
 * - merged already: base = the target just before the merge, revision = the commit on the
 *   target that brought the CR in: the merge commit; after a squash or rebase merge (the CR's
 *   own commits are not part of the target) the first commit of the target's main line that
 *   contains all changes of the CR (binary search with merge-tree). A rebase merge of several
 *   commits gives the DIFF of the last of them only.
 *
 * Target branch: Rel-<Release> of the CR meta data, else main/master (as the CI pipeline);
 * the remote-tracking branch (origin/Rel-20) is preferred, since merges happen on the server.
 * Requires git 2.38 or later (merge-tree --write-tree); older git: branch point.
 */
const { git } = require('./gitHelpers')
const { refsFromList, releaseNumber, RELEASE_BRANCH_RE, MAIN_BRANCH_RE } = require('./crVersion')

/** Identity of the virtual merge commit (a CI clone usually has no user.name / user.email) */
const VIRTUAL_MERGE_IDENTITY = { name: 'SpecPress', email: 'specpress@localhost' }

/**
 * Target branch of a CR: Rel-<release> if it exists, else main/master.
 * @param {string} refList - Output of `git for-each-ref --format=%(refname) refs/heads/ refs/remotes/`.
 * @param {number|string|undefined} release - "Release" of the CR meta data.
 * @returns {{name: string, ref: string}|null} `ref`: the remote-tracking branch if there is one.
 */
function crTargetBranch(refList, release) {
  const lines = String(refList || '').split('\n').filter(Boolean)
  const remoteOf = (name) => {
    const r = lines.find(l => /^refs\/remotes\/[^/]+\//.test(l) && l.replace(/^refs\/remotes\/[^/]+\//, '') === name)
    return r ? r.replace(/^refs\/remotes\//, '') : null
  }
  const names = [...refsFromList(refList).keys()]
  const n = releaseNumber(release)
  let name = null
  if (n !== null) name = names.find(b => { const m = b.match(RELEASE_BRANCH_RE); return m && parseInt(m[1], 10) === n }) || null
  if (!name) name = names.find(b => MAIN_BRANCH_RE.test(b)) || null
  if (!name) return null
  return { name, ref: remoteOf(name) || name }
}

const short = (h) => String(h || '').slice(0, 7)

/** CR meta data (history/CRxxxx.json, CR####.json): renamed by finalize-cr after the merge */
const CR_META_RE = /(^|\/)history\/CR[^/]*\.json$/i

/**
 * Whether two trees differ only in CR meta data files. After a merge, finalize-cr renames
 * CRxxxx.json to CR####.json on the target: merging the CR again would add CRxxxx.json back,
 * although all changes of the specification are in the target.
 */
async function sameExceptCRMeta(repoRoot, treeA, treeB) {
  if (treeA === treeB) return true
  const out = await git(repoRoot, ['diff-tree', '-r', '--name-only', treeA, treeB])
  return out.split('\n').map(s => s.trim()).filter(Boolean).every(f => CR_META_RE.test(f))
}
/**
 * The first commit on the target's main line (first parents, after the branch point) that
 * contains all changes of the CR: merging the CR into it changes nothing (except the CR meta
 * data, see sameExceptCRMeta). Found by binary
 * search (a few merge-tree calls); assumes the changes stay once they are in (no revert).
 * A rebase merge of several commits gives the last of them.
 * @returns {Promise<{commit: string, parent: string}|null>}
 */
async function commitThatContains(repoRoot, headHash, targetHash, branchPointHash) {
  const range = branchPointHash ? `${branchPointHash}..${targetHash}` : targetHash
  const line = (await git(repoRoot, ['log', '--first-parent', '--reverse', '--format=%H %T %P', range]))
    .split('\n').filter(Boolean).map(l => { const [commit, tree, parent] = l.split(' '); return { commit, tree, parent } })
  const contains = async (c) => {
    try {
      const out = await git(repoRoot, ['merge-tree', '--write-tree', '--name-only', '--no-messages', c.commit, headHash])
      return await sameExceptCRMeta(repoRoot, out.split('\n')[0].trim(), c.tree)
    } catch (e) { return false } // conflicts: not (yet) contained
  }
  let lo = 0
  let hi = line.length - 1
  if (hi < 0 || !(await contains(line[hi]))) return null
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (await contains(line[mid])) hi = mid
    else lo = mid + 1
  }
  return line[lo].parent ? { commit: line[lo].commit, parent: line[lo].parent } : null
}

/**
 * @param {object} o
 * @param {string} o.repoRoot
 * @param {string} [o.head='HEAD'] - The CR's version (its branch).
 * @param {string} [o.target] - Target branch/ref; default: from `release`.
 * @param {number|string} [o.release] - "Release" of the CR meta data.
 * @param {string} [o.headName] - Name of the CR branch (labels).
 * @returns {Promise<{mode: 'virtual-merge'|'conflict'|'merged'|'same'|'unavailable',
 *   base: string|null, revision: string|null, target: string|null, targetRef: string|null,
 *   conflicts: string[], baseLabel: string, revisionLabel: string, message: string}>}
 *   base/revision: full commit hashes (null for 'same': nothing to compare).
 */
async function crDiffVersions({ repoRoot, head = 'HEAD', target, release, headName }) {
  if (typeof head !== 'string' || head.startsWith('-') || (target && String(target).startsWith('-'))) {
    throw new Error('Invalid git reference')
  }
  let targetName = target || null
  let targetRef = target || null
  if (!targetRef) {
    const t = crTargetBranch(await git(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/']), release)
    if (!t) throw new Error('No target branch (Rel-<Release>, main or master) found')
    targetName = t.name
    targetRef = t.ref
  }
  const rev = async (ref) => (await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim()
  const [headHash, targetHash] = await Promise.all([rev(head), rev(targetRef)])
  const cr = headName || short(headHash)
  const base = { target: targetName, targetRef, conflicts: [] }

  // Merged already: the CR's version is part of the target branch
  const merged = await git(repoRoot, ['merge-base', '--is-ancestor', headHash, targetHash]).then(() => true, () => false)
  if (merged) {
    if (headHash === targetHash) {
      return { ...base, mode: 'same', base: null, revision: null, baseLabel: '', revisionLabel: '', message: `${cr} has no changes against ${targetName}.` }
    }
    // The first commit on the target's main line that contains the CR: the merge
    const path = (await git(repoRoot, ['rev-list', '--first-parent', '--ancestry-path', `${headHash}..${targetHash}`])).split('\n').filter(Boolean)
    const mergeCommit = path[path.length - 1]
    const parents = mergeCommit ? (await git(repoRoot, ['rev-list', '--parents', '-n', '1', mergeCommit])).trim().split(/\s+/).slice(1) : []
    if (mergeCommit && parents.length >= 2) {
      return {
        ...base, mode: 'merged', base: parents[0], revision: mergeCommit,
        baseLabel: `${targetName} before ${cr} (${short(parents[0])})`, revisionLabel: `${cr} merged into ${targetName} (${short(mergeCommit)})`,
        message: `${cr} is merged into ${targetName}: DIFF of the merge commit ${short(mergeCommit)}.`,
      }
    }
    // Fast-forward (no merge commit): the target before the CR is not known
    return {
      ...base, mode: 'merged', base: null, revision: headHash, baseLabel: '', revisionLabel: cr,
      message: `${cr} is part of ${targetName} without a merge commit (fast-forward); the version before it is not known.`,
    }
  }

  const branchPoint = async () => (await git(repoRoot, ['merge-base', headHash, targetHash])).trim()
  // Virtual merge of the CR into the target
  let out = ''
  let conflict = false
  try {
    out = await git(repoRoot, ['merge-tree', '--write-tree', '--name-only', '--no-messages', targetHash, headHash])
  } catch (e) {
    if (e.code === 1) { conflict = true; out = e.stdout || '' } else {
      const bp = await branchPoint()
      return {
        ...base, mode: 'unavailable', base: bp, revision: headHash,
        baseLabel: `branch point (${short(bp)})`, revisionLabel: cr,
        message: `The virtual merge is not available (git 2.38 or later needed: ${e.message}); DIFF against the branch point.`,
      }
    }
  }
  if (conflict) {
    const conflicts = out.split('\n').slice(1).map(s => s.trim()).filter(Boolean)
    const bp = await branchPoint()
    return {
      ...base, mode: 'conflict', conflicts, base: bp, revision: headHash,
      baseLabel: `branch point (${short(bp)})`, revisionLabel: cr,
      message: `${cr} conflicts with ${targetName}${conflicts.length ? ` (${conflicts.join(', ')})` : ''}: merge ${targetName} into the CR branch and resolve the conflicts. DIFF against the branch point.`,
    }
  }
  const tree = out.split('\n')[0].trim()
  // The target contains the CR's changes already: merged by squash or rebase (the CR's own
  // commits are not part of the target). The DIFF of the commit that brought them in.
  const targetTree = (await git(repoRoot, ['rev-parse', `${targetHash}^{tree}`])).trim()
  // (A CR that changes nothing but its meta data, e.g. just started, is not "contained")
  const bpHash = await branchPoint()
  const crChangesSpec = !(await sameExceptCRMeta(repoRoot, `${bpHash}^{tree}`, `${headHash}^{tree}`))
  if (crChangesSpec && await sameExceptCRMeta(repoRoot, tree, targetTree)) {
    const found = await commitThatContains(repoRoot, headHash, targetHash, bpHash)
    if (found) {
      return {
        ...base, mode: 'merged', base: found.parent, revision: found.commit,
        baseLabel: `${targetName} before ${cr} (${short(found.parent)})`, revisionLabel: `${cr} merged into ${targetName} (${short(found.commit)})`,
        message: `${cr} is merged into ${targetName} (its commits were squashed or rebased; brought in by ${short(found.commit)}): DIFF of that commit against ${targetName} before it.`,
      }
    }
    return {
      ...base, mode: 'merged', base: null, revision: null, baseLabel: '', revisionLabel: '',
      message: `${targetName} contains the changes of ${cr} already, but the commit that brought them in was not found.`,
    }
  }
  // Same inputs, same commit (date and identity fixed): exports reuse their cache
  const date = (await git(repoRoot, ['show', '-s', '--format=%cI', headHash])).trim()
  const env = {
    GIT_AUTHOR_NAME: VIRTUAL_MERGE_IDENTITY.name, GIT_AUTHOR_EMAIL: VIRTUAL_MERGE_IDENTITY.email, GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: VIRTUAL_MERGE_IDENTITY.name, GIT_COMMITTER_EMAIL: VIRTUAL_MERGE_IDENTITY.email, GIT_COMMITTER_DATE: date,
  }
  const mergeCommit = (await git(repoRoot, ['commit-tree', tree, '-p', targetHash, '-p', headHash, '-m', `SpecPress: virtual merge of ${cr} into ${targetName}`], { env })).trim()
  return {
    ...base, mode: 'virtual-merge', base: targetHash, revision: mergeCommit,
    baseLabel: `${targetName} (latest, ${short(targetHash)})`, revisionLabel: `${cr} merged into ${targetName}`,
    message: `DIFF of ${cr} as merged into the latest ${targetName} (${short(targetHash)}).`,
  }
}

module.exports = { crDiffVersions, crTargetBranch }
