#!/usr/bin/env node
/**
 * `npm run deploy` - publishes the current version by pushing the git tag v<version> to GitHub. The tag starts the
 * GitHub workflow (.github/workflows/release.yml), which builds and tests the VSIX on a clean runner, attaches it to
 * a GitHub Release and publishes it to Open VSX.
 *
 *  1. The current branch must be "main".
 *  2. The working tree must be clean (no modified, staged or untracked files).
 *  3. vsix/<name>-<version>.vsix must exist (the version was built and tried locally with `npm run release`);
 *     if it is older than the last commit: warning and question (default no).
 *  4. CHANGELOG.md must have a section for the version and no "Unreleased" entries; else question (default no).
 *  5. `git fetch`: main must be neither ahead of nor behind origin/main.
 *  6. The tag v<version> must not exist yet, neither locally nor on GitHub.
 *  7. Question whether to deploy (default no).
 *  8. All tests (`npm test`) at below-normal priority. Any failure: warning, stop.
 *  9. Creates the annotated tag v<version> on HEAD and pushes only this tag.
 *
 * The version is not changed (that is done by `npm run release`). Nothing else is committed or pushed.
 */
const { existsSync, readFileSync, statSync } = require('node:fs')
const { join } = require('node:path')
const { checkChangelog, githubActionsUrl, isValidVersion, parseAheadBehind, readVersion, tagName, vsixFileName } = require('./releaseLib')
const { bold, createPrompter, git, gitVisible, green, lowerPriority, npmVisible, red, root, step, yellow } = require('./scriptUtils')

const BRANCH = 'main'
const REMOTE = 'origin'

const { close, confirm, stop } = createPrompter('Nothing was deployed.')

/** Stops unless the working tree is clean. */
function requireCleanTree() {
  const status = git(['status', '--porcelain'])
  if (!status.ok) stop(`git status failed: ${status.stderr}`)
  if (status.stdout) stop(`The working tree is not clean - commit or remove these first:\n${status.stdout}`)
}

async function main() {
  // 1. Branch
  step('1. Branch')
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  if (!branch.ok) stop(`Not a git repository? ${branch.stderr}`)
  if (branch.stdout !== BRANCH) stop(`The current branch is "${branch.stdout}". Deploy from "${BRANCH}".`)
  console.log(green(`On branch ${BRANCH}.`))

  // 2. Working tree
  step('2. Working tree')
  requireCleanTree()
  console.log(green('No uncommitted or untracked files.'))

  // 3. Version and local package
  step('3. Version and local package')
  const packageText = readFileSync(join(root, 'package.json'), 'utf8')
  const version = readVersion(packageText)
  const { name, repository } = JSON.parse(packageText)
  if (!isValidVersion(version)) stop(`"${version}" in package.json is not a valid version number.`)
  const tag = tagName(version)
  const vsixRelative = `vsix/${vsixFileName(name, version)}`
  const vsixPath = join(root, vsixRelative)
  console.log(`Version ${bold(version)}, tag ${bold(tag)}.`)
  if (!existsSync(vsixPath)) stop(`${vsixRelative} does not exist. Build and try it with "npm run release" first.`)
  const headTime = Number(git(['log', '-1', '--format=%ct']).stdout) * 1000
  const vsixTime = statSync(vsixPath).mtimeMs
  if (headTime && vsixTime < headTime) {
    console.log(yellow(`${vsixRelative} is older than the last commit (${new Date(vsixTime).toLocaleString()} < ${new Date(headTime).toLocaleString()}),`))
    console.log(yellow('so it may not contain the latest changes. "npm run release" with [o] override rebuilds it.'))
    if (!(await confirm('Deploy anyway?'))) stop('Stopped: the local package is older than the last commit.')
  } else {
    console.log(green(`${vsixRelative} exists (${new Date(vsixTime).toLocaleString()}).`))
  }

  // 4. CHANGELOG
  step('4. CHANGELOG')
  const changelogPath = join(root, 'CHANGELOG.md')
  const check = existsSync(changelogPath)
    ? checkChangelog(readFileSync(changelogPath, 'utf8'), version)
    : { ok: false, versionHeading: null, problems: ['CHANGELOG.md not found.'] }
  if (check.ok) {
    console.log(green(`${check.versionHeading}, no "Unreleased" entries.`))
  } else {
    for (const problem of check.problems) console.log(yellow(problem))
    if (!(await confirm('Deploy anyway?'))) stop('Update CHANGELOG.md (release it again with "npm run release"), commit and push it.')
  }

  // 5. Up to date with GitHub
  step(`5. Up to date with ${REMOTE}/${BRANCH}`)
  console.log(`git fetch ${REMOTE} --tags ...`)
  if (!gitVisible(['fetch', REMOTE, '--tags'])) stop(`git fetch ${REMOTE} failed (see above).`)
  const counts = parseAheadBehind(git(['rev-list', '--left-right', '--count', `${BRANCH}...${REMOTE}/${BRANCH}`]).stdout)
  if (!counts) stop(`Could not compare ${BRANCH} with ${REMOTE}/${BRANCH}.`)
  if (counts.ahead > 0) stop(`${BRANCH} has ${counts.ahead} commit(s) that are not pushed yet. Push them first ("git push").`)
  if (counts.behind > 0) stop(`${REMOTE}/${BRANCH} has ${counts.behind} commit(s) that are not here yet. Pull them first ("git pull"), then release again.`)
  console.log(green(`${BRANCH} is the same as ${REMOTE}/${BRANCH}.`))

  // 6. Tag
  step(`6. Tag ${tag}`)
  if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) stop(`The tag ${tag} exists already locally. Version ${version} was deployed before? Release a new version with "npm run release".`)
  const remoteTag = git(['ls-remote', '--tags', REMOTE, `refs/tags/${tag}`])
  if (!remoteTag.ok) stop(`Could not read the tags on ${REMOTE}: ${remoteTag.stderr}`)
  if (remoteTag.stdout) stop(`The tag ${tag} exists already on ${REMOTE}. Release a new version with "npm run release".`)
  console.log(green(`${tag} does not exist yet.`))

  // 7. Confirmation
  step('7. Confirmation')
  const head = git(['rev-parse', 'HEAD']).stdout
  const subject = git(['log', '-1', '--format=%h %s']).stdout
  console.log(`Tag ${bold(tag)} on ${subject}`)
  console.log('Pushing it starts the GitHub workflow that builds and tests the VSIX, creates the GitHub Release and publishes to Open VSX.')
  if (!(await confirm(`Deploy ${version} to GitHub?`))) stop('Cancelled.')

  // 8. Tests
  step('8. Tests')
  lowerPriority()
  if (!npmVisible(['test'])) stop('Tests failed (see above).')
  console.log(green('All tests passed.'))
  if (git(['rev-parse', 'HEAD']).stdout !== head) stop('HEAD changed during the tests.')
  requireCleanTree()

  // 9. Tag and push
  step('9. Tag and push')
  if (!gitVisible(['tag', '-a', tag, '-m', `${name} ${version}`, head])) stop(`Could not create the tag ${tag}.`)
  if (!gitVisible(['push', REMOTE, `refs/tags/${tag}`])) {
    git(['tag', '-d', tag])
    stop(`Could not push the tag ${tag} (the local tag was deleted again, so the deploy can be repeated).`)
  }

  const actions = githubActionsUrl(repository && (repository.url || repository))
  console.log(`\n${green(bold('Done:'))} ${tag} was pushed to ${REMOTE}.`)
  console.log(`Follow the build${actions ? `: ${actions}` : ' in the GitHub Actions of the repository.'}`)
  close()
}

main().catch(error => {
  stop(error instanceof Error ? error.message : String(error))
})