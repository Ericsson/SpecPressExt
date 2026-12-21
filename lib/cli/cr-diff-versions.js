#!/usr/bin/env node
/**
 * CLI: the versions of the DIFF of a CR (see lib/common/crDiffVersions.js).
 *
 * Usage:
 *   node lib/cli/cr-diff-versions.js --spec-root <dir> (--cr <CR json> | --release <n> | --target <ref>)
 *     [--head <ref>] [--name <CR branch name>] [--json]
 *
 * Prints shell assignments (for `eval` in a CI job), values in single quotes:
 *   CR_DIFF_MODE='virtual-merge'   (virtual-merge | conflict | merged | same | unavailable)
 *   CR_DIFF_BASE='<hash>'          base version of the DIFF ('' if there is none)
 *   CR_DIFF_REVISION='<hash>'      1st revision
 *   CR_DIFF_TARGET='Rel-20'        target branch
 *   CR_DIFF_CONFLICTS='a.md b.md'  conflicting files (mode conflict)
 *   CR_DIFF_MESSAGE='...'
 * With --json: the result as JSON. The explanation goes to stderr.
 *
 * Exit code: 0 on success, 1 on errors (e.g. no target branch, unknown ref).
 */
const fs = require('fs')
const path = require('path')
const { getRepoRoot } = require('../common/gitHelpers')
const { crDiffVersions } = require('../common/crDiffVersions')

function parseArgs(argv) {
  const args = argv.slice(2)
  const opts = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const value = () => {
      const v = args[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`Missing value for ${a}`)
      return v
    }
    if (a === '--spec-root') opts.specRoot = value()
    else if (a === '--cr') opts.cr = value()
    else if (a === '--release') opts.release = value()
    else if (a === '--target') opts.target = value()
    else if (a === '--head') opts.head = value()
    else if (a === '--name') opts.name = value()
    else if (a === '--json') opts.json = true
    else throw new Error(`Unknown option: ${a}`)
  }
  return opts
}

/** KEY='value' with single quotes escaped for POSIX shells. */
const shellAssign = (key, value) => `${key}='${String(value == null ? '' : value).replace(/'/g, "'\\''")}'`

async function run() {
  let opts
  try {
    opts = parseArgs(process.argv)
    if (!opts.specRoot) throw new Error('--spec-root is required')
  } catch (e) {
    console.error(e.message)
    console.error('Usage: node lib/cli/cr-diff-versions.js --spec-root <dir> (--cr <CR json> | --release <n> | --target <ref>) [--head <ref>] [--name <CR branch>] [--json]')
    process.exitCode = 1
    return
  }
  try {
    const repoRoot = getRepoRoot(path.resolve(opts.specRoot))
    let release = opts.release
    if (release === undefined && opts.cr) release = JSON.parse(fs.readFileSync(path.resolve(opts.cr), 'utf8')).Release
    const r = await crDiffVersions({ repoRoot, head: opts.head || 'HEAD', target: opts.target, release, headName: opts.name })
    console.error(r.message)
    if (opts.json) { console.log(JSON.stringify(r, null, 2)); return }
    console.log([
      shellAssign('CR_DIFF_MODE', r.mode),
      shellAssign('CR_DIFF_BASE', r.base),
      shellAssign('CR_DIFF_REVISION', r.revision),
      shellAssign('CR_DIFF_TARGET', r.target),
      shellAssign('CR_DIFF_CONFLICTS', r.conflicts.join(' ')),
      shellAssign('CR_DIFF_MESSAGE', r.message),
    ].join('\n'))
  } catch (e) {
    console.error(`CR DIFF versions could not be determined: ${e.message}`)
    process.exitCode = 1
  }
}

module.exports = { parseArgs, shellAssign }
if (require.main === module) run()
