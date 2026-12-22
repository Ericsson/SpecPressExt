#!/usr/bin/env node
/**
 * CLI: the fields of a CR that SpecPress derives ("Current version", "Clauses affected", "Date",
 * "Specification").
 *
 * Usage:
 *   node lib/cli/cr-fields.js --spec-root <dir> --release <n> [--base <ref>] [--revision <ref>] [--date-of <ref>] [--front-page-data <file>] [--write <CR json>]
 *   node lib/cli/cr-fields.js --spec-root <dir> --cr <CR json> [--base <ref>] [--revision <ref>] [--date-of <ref>] [--front-page-data <file>] [--write]
 *
 * - Current version: the latest version tag (x.y.z) of Rel-<release>, else of an earlier
 *   release branch, else of main (see lib/common/crVersion.js). The release comes from
 *   --release or from the "Release" field of --cr.
 * - Clauses affected (only with --base): the clauses that differ between --base and
 *   --revision (default: the working copy), see lib/common/crClauses.js.
 * - Date: the date of the last commit of the CR branch: --date-of (finalize-cr: the CR branch's
 *   tip, i.e. the second parent of the merge commit), else --revision, else HEAD. Only if the CR
 *   file has no "Date" (a date given by the author is kept).
 * - Specification (only with --front-page-data): the number in SPEC_NUMBER of the front page
 *   data, e.g. "TS 38.331" → "38.331" (see lib/common/crSpecification.js).
 *
 * Prints them. With --write, they are stored in the CR meta data file (--write <file>, or
 * the --cr file); used by the finalize-cr CI job for the approved CR (CR####.json).
 *
 * Exit code: 0 on success, 1 on errors (e.g. unknown ref, no version tag). A front page
 * without a specification number only gives a warning.
 */
const fs = require('fs')
const path = require('path')
const { getRepoRoot } = require('../common/gitHelpers')
const { computeClausesAffected } = require('../common/crClauses')
const { deriveCurrentVersion } = require('../common/crVersion')
const { commitDateSync } = require('../common/crDate')
const { specificationFromFile } = require('../common/crSpecification')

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
    else if (a === '--release') opts.release = value()
    else if (a === '--cr') opts.cr = value()
    else if (a === '--base') opts.base = value()
    else if (a === '--revision') opts.revision = value()
    else if (a === '--date-of') opts.dateOf = value()
    else if (a === '--front-page-data') opts.frontPageData = value()
    else if (a === '--write') {
      // --write <file>, or --write alone (with --cr)
      if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) opts.write = args[++i]
      else opts.write = true
    } else throw new Error(`Unknown option: ${a}`)
  }
  return opts
}

/** Writes the fields into the CR file, keeping its indentation (and a "Date" given in it). */
function writeFields(file, fields) {
  const text = fs.readFileSync(file, 'utf8')
  const data = JSON.parse(text)
  const add = Object.assign({}, fields)
  if (data.Date && String(data.Date).trim()) delete add.Date
  Object.assign(data, add)
  const indent = (text.match(/\n([ \t]+)"/) || [null, '  '])[1]
  fs.writeFileSync(file, JSON.stringify(data, null, indent) + '\n')
}

function run() {
  let opts
  try {
    opts = parseArgs(process.argv)
    if (!opts.specRoot) throw new Error('--spec-root is required')
    if (opts.release === undefined && !opts.cr) throw new Error('--release or --cr is required')
    if (opts.write === true && !opts.cr) throw new Error('--write without a file requires --cr')
  } catch (e) {
    console.error(e.message)
    console.error('Usage: node lib/cli/cr-fields.js --spec-root <dir> (--release <n> | --cr <CR json>) [--base <ref>] [--revision <ref>] [--date-of <ref>] [--front-page-data <file>] [--write [<CR json>]]')
    process.exitCode = 1
    return
  }
  try {
    const specRoot = path.resolve(opts.specRoot)
    const repoRoot = getRepoRoot(specRoot)
    const cr = opts.cr ? JSON.parse(fs.readFileSync(path.resolve(opts.cr), 'utf8')) : null
    const release = opts.release !== undefined ? opts.release : cr.Release
    const fields = {}
    const derived = deriveCurrentVersion(repoRoot, release)
    if (!derived) throw new Error(`no version tag (x.y.z) found on Rel-${release}, an earlier release branch or main`)
    fields['Current version'] = derived.version
    console.log(`Current version: ${derived.version} (${derived.branch}, tag ${derived.tag})`)
    if (opts.base) {
      fields['Clauses affected'] = computeClausesAffected({ repoRoot, specRoot, base: opts.base, revision: opts.revision || null })
      console.log(`Clauses affected: ${fields['Clauses affected'].join(', ')}`)
    }
    if (cr && cr.Date && String(cr.Date).trim()) {
      console.log(`Date: ${cr.Date} (given in the CR file)`)
    } else {
      const dateRef = opts.dateOf || opts.revision || 'HEAD'
      const date = commitDateSync(repoRoot, dateRef)
      if (!date) throw new Error(`unknown ref for the date: ${dateRef}`)
      fields.Date = date
      console.log(`Date: ${date} (last commit, ${dateRef})`)
    }
    if (opts.frontPageData) {
      // A warning only: the other fields are still written
      const spec = specificationFromFile(path.resolve(opts.frontPageData))
      if (spec) {
        fields.Specification = spec
        console.log(`Specification: ${spec} (front page data)`)
      } else {
        console.warn(`WARNING: no specification number (e.g. "TS 38.331") in SPEC_NUMBER of ${opts.frontPageData}; "Specification" is not set.`)
      }
    }
    const target = opts.write === true ? opts.cr : opts.write
    if (target) writeFields(path.resolve(target), fields)
  } catch (e) {
    console.error(`CR fields could not be derived: ${e.message}`)
    process.exitCode = 1
  }
}

module.exports = { parseArgs, writeFields }
if (require.main === module) run()
