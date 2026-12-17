/**
 * Pure helpers of the release script (scripts/release.js), kept free of prompts and child processes so that they
 * can be unit-tested (test/scripts/releaseLib.test.js).
 */

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]*[0-9A-Za-z])?$/

/** True for "1.2.3" and "1.2.3-beta.1". */
function isValidVersion(version) {
  return typeof version === 'string' && VERSION_RE.test(version)
}

/** The "version" of a package.json given as text. Throws if there is none. */
function readVersion(packageJsonText) {
  const version = JSON.parse(packageJsonText).version
  if (typeof version !== 'string' || version.length === 0) throw new Error('package.json has no "version".')
  return version
}

/**
 * The package.json text with its top-level "version" replaced - nothing else is touched (formatting, line endings
 * and key order stay as they are, which JSON.stringify would not guarantee). Throws if the result does not parse
 * back to the new version.
 */
function setVersionInText(packageJsonText, newVersion) {
  if (!isValidVersion(newVersion)) throw new Error(`"${newVersion}" is not a valid version (expected e.g. 0.7.14).`)
  const updated = packageJsonText.replace(/("version"\s*:\s*")[^"]*(")/, `$1${newVersion}$2`)
  if (readVersion(updated) !== newVersion) throw new Error('Could not update the version in package.json.')
  return updated
}

/**
 * The package-lock.json text with the root package's version replaced - the top-level "version" and the one of
 * `packages[""]` (npm keeps both) - and nothing else. Throws if either does not read back as the new version.
 */
function setLockVersionInText(lockText, newVersion) {
  if (!isValidVersion(newVersion)) throw new Error(`"${newVersion}" is not a valid version (expected e.g. 0.7.14).`)
  const updated = lockText
    .replace(/("version"\s*:\s*")[^"]*(")/, `$1${newVersion}$2`)
    .replace(/("packages"\s*:\s*\{\s*""\s*:\s*\{[^}]*?"version"\s*:\s*")[^"]*(")/, `$1${newVersion}$2`)
  const data = JSON.parse(updated)
  if (data.version !== newVersion || !data.packages || !data.packages[''] || data.packages[''].version !== newVersion) {
    throw new Error('Could not update the version in package-lock.json.')
  }
  return updated
}

/** "0.7.13" -> "0.7.14": the patch number plus one (a pre-release suffix is dropped). Null if not a valid version. */
function suggestNextVersion(version) {
  if (!isValidVersion(version)) return null
  const [major, minor, patch] = version.split('-')[0].split('.').map(Number)
  return `${major}.${minor}.${patch + 1}`
}

/** File name vsce gives the package: "<name>-<version>.vsix". */
function vsixFileName(packageName, version) {
  return `${packageName}-${version}.vsix`
}

/**
 * Reads the output of `npm outdated --json` (empty output = nothing outdated).
 * @returns {Array<{name: string, current: string, wanted: string, latest: string}>}
 */
function parseOutdated(jsonText) {
  const text = jsonText.trim()
  if (!text) return []
  const data = JSON.parse(text)
  const found = new Map()
  for (const [name, value] of Object.entries(data)) {
    for (const e of Array.isArray(value) ? value : [value]) {
      const pkg = { name, current: e.current ?? '(not installed)', wanted: e.wanted ?? '?', latest: e.latest ?? '?' }
      if (pkg.current !== pkg.latest) found.set(`${name}@${pkg.current}`, pkg)
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Reads the output of `npm audit --json`.
 * @returns {{total: number, counts: Record<string, number>, error: string|null}} number of vulnerable packages
 *   (total and by severity); `error` is set when npm could not audit at all (typically: no network).
 */
function parseAudit(jsonText) {
  const text = jsonText.trim()
  if (!text) return { total: 0, counts: {}, error: 'npm audit returned nothing' }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { total: 0, counts: {}, error: 'npm audit returned something that is not JSON' }
  }
  if (data.error) return { total: 0, counts: {}, error: data.error.summary ?? data.error.code ?? 'npm audit failed' }
  const { total = 0, ...counts } = (data.metadata && data.metadata.vulnerabilities) || {}
  return { total, counts: Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0)), error: null }
}

/** "2 high, 1 moderate" */
function describeAudit(summary) {
  const order = ['critical', 'high', 'moderate', 'low', 'info']
  const parts = Object.entries(summary.counts)
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([sev, n]) => `${n} ${sev}`)
  return parts.length ? parts.join(', ') : `${summary.total}`
}

/**
 * The level-2 sections ("## ...") of a changelog: heading text and the lines below it up to the next "## ".
 * @returns {Array<{heading: string, body: string[]}>}
 */
function changelogSections(changelogText) {
  const sections = []
  for (const line of changelogText.split(/\r?\n/)) {
    const m = /^##\s+(.*?)\s*$/.exec(line)
    if (m) sections.push({ heading: m[1], body: [] })
    else if (sections.length) sections[sections.length - 1].body.push(line)
  }
  return sections
}

/** True if a section body has entries: anything but blank lines, "###" sub-headings and HTML comments. */
function hasEntries(body) {
  return body.some(line => {
    const s = line.trim()
    return s !== '' && !/^###\s/.test(s) && !/^<!--.*-->$/.test(s)
  })
}

/**
 * Checks a CHANGELOG (Keep a Changelog format) before releasing `version`:
 * - the "## [Unreleased]" section must be absent or empty (sub-headings without entries count as empty),
 * - a "## [<version>]" section (brackets optional, e.g. "## [0.7.14] - 2026-12-17") must exist.
 * @returns {{unreleased: 'absent'|'empty'|'notEmpty', versionHeading: string|null, ok: boolean, problems: string[]}}
 */
function checkChangelog(changelogText, version) {
  const sections = changelogSections(changelogText)
  const unreleasedSection = sections.find(s => /^\[?unreleased\]?(\s|$)/i.test(s.heading))
  const unreleased = !unreleasedSection ? 'absent' : hasEntries(unreleasedSection.body) ? 'notEmpty' : 'empty'
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const versionRe = new RegExp(`^\\[?v?${escaped}\\]?(\\s|$)`)
  const versionSection = sections.find(s => versionRe.test(s.heading))
  const problems = []
  if (unreleased === 'notEmpty') problems.push('The "Unreleased" section still has entries (move them to the section of the new version).')
  if (!versionSection) problems.push(`There is no section for version ${version} (e.g. "## [${version}] - YYYY-MM-DD").`)
  return { unreleased, versionHeading: versionSection ? `## ${versionSection.heading}` : null, ok: problems.length === 0, problems }
}

/** Git tag of a release: "v0.7.14" (the GitHub workflow runs on tags "v*"). */
function tagName(version) {
  return `v${version}`
}

/**
 * Reads the output of `git rev-list --left-right --count main...origin/main` ("<ahead> <behind>").
 * @returns {{ahead: number, behind: number}|null} null if the output is not two numbers
 */
function parseAheadBehind(text) {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(text)
  return m ? { ahead: Number(m[1]), behind: Number(m[2]) } : null
}

/**
 * The GitHub Actions page of a repository URL from package.json ("https://github.com/Ericsson/SpecPressExt.git",
 * "git+https://...", "git@github.com:Ericsson/SpecPressExt.git"). Null if it is not a GitHub URL.
 */
function githubActionsUrl(repositoryUrl) {
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(repositoryUrl || '')
  return m ? `https://github.com/${m[1]}/${m[2]}/actions` : null
}
module.exports = {
  checkChangelog,
  githubActionsUrl,
  parseAheadBehind,
  tagName,
  describeAudit,
  isValidVersion,
  parseAudit,
  parseOutdated,
  readVersion,
  setLockVersionInText,
  setVersionInText,
  suggestNextVersion,
  vsixFileName,
}
