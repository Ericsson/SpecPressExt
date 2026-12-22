#!/usr/bin/env node
/**
 * CLI for generating a tracked-changes HTML from two git versions.
 *
 * Usage:
 *   node lib/cli/export-html-diff.js <inputPaths...> --output <file>
 *     --base <commit>
 *     --revision <commit>
 *     [--spec-root <dir>]
 *     [--css <file>]
 *     [--mermaid-config <file>]
 *     [--mscgen-config <file>]
 *     [--front-page-data <file>]
 *     [--branch <name>]        (front page: branch of the exported version, e.g. CI_COMMIT_BRANCH)
 *     [--cr-cover-page-data <file>]
 *     [--show-tdoc-number]
 *     [--no-embed-images]
 *
 * By default images are embedded as base64 data URIs (self-contained file).
 * Use --no-embed-images to copy images to a media/ directory instead.
 * Use "local" as a commit identifier to use the current working copy.
 *
 * --show-tdoc-number
 *   Include the TDoc Number from the CR cover page data in the rendered output.
 *   By default the TDoc Number is suppressed so that artifacts produced for
 *   every commit on a CR branch do not all carry the same TDoc number.
 *   Pass this flag only for the commit that has been officially tagged with
 *   the TDoc number (e.g. via `git tag RP-251234`).
 */
const fs = require('fs')
const path = require('path')
const { loadMermaidConfig } = require('../common/mermaidConfig')
const { loadMscgenConfig } = require('../common/mscgenConfig')
const { exportHtml } = require('../md2html/exportHtml')
const { getRepoRoot } = require('../common/gitHelpers')
const { checkBrowser, loadCrCoverPage, loadFrontPage, loadCss, addDerivedCRFields, addDerivedFrontPageFields } = require('./cli-utils')

function parseArgs(argv) {
  const args = argv.slice(2)
  const opts = { inputPaths: [] }
  let i = 0
  while (i < args.length) {
    const a = args[i]
    if (a === '--output') { opts.output = args[++i]; i++; continue }
    if (a === '--base') { opts.base = args[++i]; i++; continue }
    if (a === '--revision') { opts.revision = args[++i]; i++; continue }
    if (a === '--spec-root') { opts.specRoot = args[++i]; i++; continue }
    if (a === '--css') { opts.css = args[++i]; i++; continue }
    if (a === '--mermaid-config') { opts.mermaidConfig = args[++i]; i++; continue }
    if (a === '--mscgen-config') { opts.mscgenConfig = args[++i]; i++; continue }
    if (a === '--front-page-data') { opts.frontPageData = args[++i]; i++; continue }
    if (a === '--branch') { opts.branch = args[++i]; i++; continue }
    if (a === '--cr-cover-page-data') { opts.crCoverPageData = args[++i]; i++; continue }
    if (a === '--embed-images') { opts.embedImages = true; i++; continue }
    if (a === '--no-embed-images') { opts.embedImages = false; i++; continue }
    if (a === '--show-tdoc-number') { opts.showTdocNumber = true; i++; continue }
    if (!a.startsWith('--')) { opts.inputPaths.push(a); i++; continue }
    console.error(`Unknown option: ${a}`)
    process.exit(1)
  }
  return opts
}

function validate(opts) {
  const errors = []
  if (!opts.inputPaths.length) errors.push('At least one input path is required')
  if (!opts.output) errors.push('--output is required')
  if (!opts.base) errors.push('--base is required')
  if (!opts.revision) errors.push('--revision is required')
  return errors
}

async function run() {
  const opts = parseArgs(process.argv)
  const errors = validate(opts)
  if (errors.length) {
    console.error('Usage: node lib/cli/export-html-diff.js <inputPaths...> --output <file> --base <commit> --revision <commit> [--spec-root <dir>] [--css <file>] [--mermaid-config <file>] [--mscgen-config <file>] [--front-page-data <file>] [--branch <name>] [--cr-cover-page-data <file>] [--show-tdoc-number] [--no-embed-images]')
    errors.forEach(e => console.error(`  ERROR: ${e}`))
    process.exit(1)
  }

  checkBrowser()

  const inputPaths = opts.inputPaths.map(p => path.resolve(p))
  const outputPath = path.resolve(opts.output)
  const specRoot = opts.specRoot ? path.resolve(opts.specRoot) : ''
  const repoRoot = (() => { try { return getRepoRoot(inputPaths[0]) } catch (e) { return null } })()

  let crCoverPageData = loadCrCoverPage(opts.crCoverPageData, { strict: false })
  if (crCoverPageData && !opts.showTdocNumber) crCoverPageData = { ...crCoverPageData, 'TDoc Number': '' }
  // Clauses affected: the clauses changed between --base and --revision
  crCoverPageData = addDerivedCRFields(crCoverPageData, { specRoot, base: opts.base, revision: opts.revision, frontPageData: opts.frontPageData })
  // Front page: RELEASE, VERSION and DATE derived from git (--branch: the branch of the exported version, e.g. in CI)
  const frontPageData = crCoverPageData ? null : await addDerivedFrontPageFields(loadFrontPage(opts.frontPageData, { strict: false }), { specRoot, revision: opts.revision, branch: opts.branch })

  try {
    console.log(`Loading base from "${opts.base}"...`)
    console.log(`Loading revision from "${opts.revision}"...`)
    console.log('Computing HTML diff...')

    const result = exportHtml({
      inputPaths,
      outputPath,
      specRoot,
      repoRoot,
      baseCommit: opts.base,
      compareCommit: opts.revision,
      css: loadCss(opts.css),
      mermaidConfig: loadMermaidConfig(opts.mermaidConfig),
      mscgenConfig: loadMscgenConfig(opts.mscgenConfig),
      frontPageData,
      crCoverPageData,
      embedImages: opts.embedImages !== false,
    })
    console.log(`✓ Output: ${outputPath} (${result.fileCount} file(s), ${result.imageCount} image(s))`)
  } catch (e) {
    console.error(`HTML DIFF failed: ${e.message}`)
    process.exit(1)
  }
}

module.exports = { parseArgs }
if (require.main === module) run()
