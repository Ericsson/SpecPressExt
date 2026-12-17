#!/usr/bin/env node
/**
 * `npm run release` - builds a new SpecPressExt .vsix locally.
 *
 *  1. package.json must have a valid version (else: warning, stop).
 *  2. If vsix/<name>-<version>.vsix exists already: override it, or enter a new version number (e.g. 0.7.13 -> 0.7.14).
 *  3. CHANGELOG.md: checks that the "Unreleased" section is empty or absent and that a section for the version
 *     exists, then asks whether the CHANGELOG is up to date (default answer: yes if both checks pass, else no).
 *  4. One more confirmation.
 *  5. Dependencies: lists what is outdated (nothing is upgraded - the versions are pinned on purpose), runs
 *     `npm audit` and `npm audit fix` (non-breaking fixes only, never --force).
 *  6. All tests (`npm test`, which builds dist/ first). Any failure: warning, stop.
 *  7. Writes the new version (if one was chosen; package.json and package-lock.json) and runs `npm run package`.
 *
 * Nothing is committed, tagged, pushed or published. The helpers live in scripts/releaseLib.js (tested).
 */
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { createInterface } = require('node:readline/promises')
const {
  checkChangelog,
  describeAudit,
  isValidVersion,
  parseAudit,
  parseOutdated,
  readVersion,
  setLockVersionInText,
  setVersionInText,
  suggestNextVersion,
  vsixFileName,
} = require('./releaseLib')

const root = join(__dirname, '..')
const packageJsonPath = join(root, 'package.json')
const lockPath = join(root, 'package-lock.json')
const changelogPath = join(root, 'CHANGELOG.md')
const vsixDir = join(root, 'vsix')

const useColor = process.stdout.isTTY === true
const paint = (code, text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text)
const bold = t => paint(1, t)
const red = t => paint(31, t)
const green = t => paint(32, t)
const yellow = t => paint(33, t)

const rl = createInterface({ input: process.stdin, output: process.stdout })
let inputClosed = false
rl.on('close', () => { inputClosed = true })

function stop(message) {
  console.error(`\n${red(bold('WARNING:'))} ${message}\nNo release was built.`)
  rl.close()
  process.exit(1)
}

async function ask(question) {
  if (inputClosed) stop('No more input available (the release script needs an interactive terminal).')
  try {
    return (await rl.question(question)).trim()
  } catch {
    return stop('Input was closed.')
  }
}

/**
 * Yes/no question. Without `defaultYes`, anything but y/yes is a no ([y/N]); with it, Enter means yes and only
 * n/no is a no ([Y/n]).
 */
async function confirm(question, defaultYes = false) {
  const answer = await ask(`${question} ${defaultYes ? '[Y/n]' : '[y/N]'} `)
  return defaultYes ? !/^n(o)?$/i.test(answer) : /^y(es)?$/i.test(answer)
}

/**
 * The command line for `npm <args>`. A single string with `shell: true` (npm is npm.cmd on Windows, which needs a
 * shell): passing an args array together with `shell: true` is deprecated in Node (DEP0190). The arguments are
 * fixed words from this file - nothing typed by the user ends up in the command.
 */
function npmCommand(args) {
  return ['npm', ...args].join(' ')
}

/** Runs `npm <args>` in the repository root; the output goes to the terminal. True if it succeeded. */
function npmVisible(args) {
  return spawnSync(npmCommand(args), { cwd: root, stdio: 'inherit', shell: true }).status === 0
}

/** Runs `npm <args>` and returns its output (npm outdated / audit exit with 1 when they find something, so the status is not an error here). */
function npmCaptured(args) {
  const result = spawnSync(npmCommand(args), { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
  return { stdout: result.stdout ?? '', status: result.status }
}

function step(title) {
  console.log(`\n${bold(`== ${title}`)}`)
}

async function main() {
  // 1. Version
  step('1. Version number')
  const packageText = readFileSync(packageJsonPath, 'utf8')
  const currentVersion = readVersion(packageText)
  const extensionName = JSON.parse(packageText).name
  console.log(`package.json: ${currentVersion}`)
  if (!isValidVersion(currentVersion)) stop(`"${currentVersion}" is not a valid version number (expected e.g. 0.7.13).`)
  console.log(green(`Version is ${currentVersion}.`))

  // 2. Existing vsix
  step('2. Existing package')
  let version = currentVersion
  let overriding = false
  for (;;) {
    const file = join(vsixDir, vsixFileName(extensionName, version))
    if (!existsSync(file)) break
    console.log(yellow(`vsix/${vsixFileName(extensionName, version)} exists already.`))
    const suggestion = suggestNextVersion(version) ?? ''
    const answer = await ask(`[o] override it, [n] enter a new version number (e.g. ${suggestion}), [c] cancel: `)
    if (/^c(ancel)?$/i.test(answer)) stop('Cancelled.')
    if (/^o(verride)?$/i.test(answer)) {
      overriding = true
      break
    }
    let candidate = isValidVersion(answer) ? answer : ''
    if (!candidate && /^n(ew)?$/i.test(answer)) {
      const typed = await ask(`New version number (current ${version}${suggestion ? `, Enter = ${suggestion}` : ''}): `)
      candidate = typed || suggestion
    }
    if (!isValidVersion(candidate)) {
      console.log(red('That is not a valid version number (expected e.g. 0.7.14).'))
      continue
    }
    version = candidate
    overriding = false
  }
  if (version === currentVersion && !overriding) console.log(green(`No package for ${version} yet.`))

  // 3. CHANGELOG
  step('3. CHANGELOG')
  let changelogOk = false
  if (!existsSync(changelogPath)) {
    console.log(red('CHANGELOG.md not found.'))
  } else {
    const check = checkChangelog(readFileSync(changelogPath, 'utf8'), version)
    console.log(
      check.unreleased === 'notEmpty' ? red('"Unreleased" section: has entries.')
        : green(`"Unreleased" section: ${check.unreleased}.`),
    )
    console.log(check.versionHeading ? green(`Section for ${version}: ${check.versionHeading}`) : red(`Section for ${version}: missing.`))
    for (const problem of check.problems) console.log(yellow(`  ${problem}`))
    changelogOk = check.ok
  }
  if (!(await confirm('Is CHANGELOG.md up to date?', changelogOk))) stop('Update CHANGELOG.md, then run the release again.')
  if (!changelogOk) console.log(yellow('Continuing although the CHANGELOG checks did not pass.'))

  // 4. Confirmation
  step('4. Confirmation')
  const target = `vsix/${vsixFileName(extensionName, version)}`
  console.log(
    `Version ${bold(version)}${version !== currentVersion ? ` (package.json and package-lock.json will be changed from ${currentVersion})` : ''}` +
      `\nResult: ${target}${overriding ? yellow('  (replaces the existing file)') : ''}`,
  )
  if (!(await confirm('Continue?'))) stop('Cancelled.')

  // 5. Dependencies
  step('5. Dependencies')
  let outdated = null
  try {
    outdated = parseOutdated(npmCaptured(['outdated', '--json']).stdout)
  } catch {
    console.log(yellow('Could not read the list of outdated packages (no network?) - skipped.'))
  }
  if (outdated && outdated.length === 0) {
    console.log(green('All dependencies are up to date.'))
  } else if (outdated) {
    console.log(yellow(`${outdated.length} dependenc${outdated.length === 1 ? 'y is' : 'ies are'} not at the latest version (not changed - versions are pinned on purpose):`))
    for (const p of outdated) console.log(`  ${p.name.padEnd(28)} ${p.current}  ->  latest ${p.latest}`)
  }

  console.log('\nSecurity audit:')
  let audit = parseAudit(npmCaptured(['audit', '--json']).stdout)
  if (audit.error) {
    console.log(yellow(`The audit could not be run: ${audit.error}.`))
    if (!(await confirm('Continue without the audit?'))) stop('Stopped because the audit could not be run.')
  } else if (audit.total === 0) {
    console.log(green('No known vulnerabilities.'))
  } else {
    console.log(yellow(`Vulnerable packages: ${describeAudit(audit)}. Applying the non-breaking fixes (npm audit fix, no --force)...`))
    if (!npmVisible(['audit', 'fix'])) console.log(yellow('npm audit fix did not finish cleanly.'))
    audit = parseAudit(npmCaptured(['audit', '--json']).stdout)
    if (audit.error) {
      console.log(yellow(`The audit could not be repeated: ${audit.error}.`))
    } else if (audit.total === 0) {
      console.log(green('All vulnerabilities fixed. package-lock.json (and maybe package.json) changed - review and commit them.'))
    } else {
      console.log(red(`Still vulnerable (fixes would be breaking): ${describeAudit(audit)}`))
      npmVisible(['audit'])
      if (!(await confirm('Release anyway?'))) stop('Stopped because of remaining vulnerabilities.')
    }
  }

  // 6. Tests
  step('6. Tests')
  if (!npmVisible(['test'])) stop('Tests failed (see above).')
  console.log(green('All tests passed.'))

  // 7. Package
  step('7. Package')
  const changedFiles = []
  if (version !== currentVersion) {
    for (const [path, setVersion] of [[packageJsonPath, setVersionInText], [lockPath, setLockVersionInText]]) {
      const original = readFileSync(path, 'utf8') // read now: npm audit fix may have rewritten it
      changedFiles.push({ path, original })
      writeFileSync(path, setVersion(original, version))
    }
    console.log(`Version set to ${version} in package.json and package-lock.json.`)
  }
  mkdirSync(vsixDir, { recursive: true })
  if (!npmVisible(['run', 'package']) || !existsSync(join(root, target))) {
    for (const { path, original } of changedFiles) writeFileSync(path, original)
    stop(`Packaging failed (see above).${changedFiles.length ? ' The version numbers were set back.' : ''}`)
  }

  console.log(`\n${green(bold('Done:'))} ${join(root, target)}`)
  if (version !== currentVersion) console.log(`The version in package.json and package-lock.json is now ${version}.`)
  console.log('Nothing was committed, tagged, pushed or published.')
  console.log(`Try it: code --install-extension "${join(root, target)}"`)
  rl.close()
}

main().catch(error => {
  stop(error instanceof Error ? error.message : String(error))
})
