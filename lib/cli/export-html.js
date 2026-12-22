#!/usr/bin/env node
/**
 * CLI for exporting a specification directory to a standalone HTML file.
 *
 * Usage:
 *   node lib/cli/export-html.js <inputDir> <outputFile>
 *     [--spec-root <dir>]
 *     [--commit <ref>]
 *     [--css <file>]
 *     [--mermaid-config <file>]
 *     [--mscgen-config <file>]
 *     [--front-page-data <file>]
 *     [--branch <name>]        (front page: branch of the exported version, e.g. CI_COMMIT_BRANCH)
 *     [--cr-cover-page-data <file>]
 *     [--clauses-base <ref>]
 *     [--no-embed-images]
 *
 * By default images are embedded as base64 data URIs (self-contained file).
 * Use --no-embed-images to copy images to a media/ directory instead.
 * Use --commit to export from a specific git commit/branch/tag instead of
 * the local working copy.
 */
const fs = require('fs')
const path = require('path')
const { loadMermaidConfig } = require('../common/mermaidConfig')
const { loadMscgenConfig } = require('../common/mscgenConfig')
const { exportHtml } = require('../md2html/exportHtml')
const { getRepoRoot } = require('../common/gitHelpers')
const { checkBrowser, checkMscgen, loadCrCoverPage, loadFrontPage, loadCss, addDerivedCRFields, addDerivedFrontPageFields } = require('./cli-utils')

function parseArgs(argv) {
  const args = argv.slice(2)
  const opts = { inputPaths: [] }
  let i = 0
  while (i < args.length) {
    const a = args[i]
    if (a === '--spec-root') { opts.specRoot = args[++i]; i++; continue }
    if (a === '--commit') { opts.commit = args[++i]; i++; continue }
    if (a === '--css') { opts.css = args[++i]; i++; continue }
    if (a === '--mermaid-config') { opts.mermaidConfig = args[++i]; i++; continue }
    if (a === '--mscgen-config') { opts.mscgenConfig = args[++i]; i++; continue }
    if (a === '--front-page-data') { opts.frontPageData = args[++i]; i++; continue }
    if (a === '--branch') { opts.branch = args[++i]; i++; continue }
    if (a === '--cr-cover-page-data') { opts.crCoverPageData = args[++i]; i++; continue }
    if (a === '--clauses-base') { opts.clausesBase = args[++i]; i++; continue }
    if (a === '--embed-images') { opts.embedImages = true; i++; continue }
    if (a === '--no-embed-images') { opts.embedImages = false; i++; continue }
    if (!a.startsWith('--')) { opts.inputPaths.push(a); i++; continue }
    console.error(`Unknown option: ${a}`)
    process.exit(1)
  }
  opts.inputDir = opts.inputPaths[0] || null
  opts.output = opts.inputPaths[1] || null
  return opts
}

function validate(opts) {
  const errors = []
  if (!opts.inputDir) errors.push('Input directory is required')
  if (!opts.output) errors.push('Output file is required')
  if (opts.inputDir && !fs.existsSync(path.resolve(opts.inputDir))) {
    errors.push(`Input directory not found: ${path.resolve(opts.inputDir)}`)
  }
  return errors
}

async function run() {
  const opts = parseArgs(process.argv)
  const errors = validate(opts)
  if (errors.length) {
    console.error('Usage: node lib/cli/export-html.js <inputDir> <outputFile> [--spec-root <dir>] [--commit <ref>] [--css <file>] [--mermaid-config <file>] [--mscgen-config <file>] [--front-page-data <file>] [--branch <name>] [--cr-cover-page-data <file>] [--clauses-base <ref>] [--no-embed-images]')
    errors.forEach(e => console.error(`  ERROR: ${e}`))
    process.exit(1)
  }

  checkBrowser()
  checkMscgen()

  const inputDir = path.resolve(opts.inputDir)
  const outputPath = path.resolve(opts.output)
  const specRoot = opts.specRoot ? path.resolve(opts.specRoot) : inputDir
  const baseCommit = opts.commit || 'local'
  const repoRoot = (() => { try { return getRepoRoot(inputDir) } catch (e) { return null } })()

  // Clauses affected: the clauses changed between --clauses-base (e.g. the branch point) and the exported version
  const crCoverPageData = addDerivedCRFields(loadCrCoverPage(opts.crCoverPageData, { strict: true }), { specRoot, base: opts.clausesBase, revision: baseCommit, frontPageData: opts.frontPageData })
  // Front page: RELEASE, VERSION and DATE derived from git (--branch: the branch of the exported version, e.g. in CI)
  const frontPageData = crCoverPageData ? null : await addDerivedFrontPageFields(loadFrontPage(opts.frontPageData, { strict: true }), { specRoot, revision: baseCommit, branch: opts.branch })

  try {
    const result = exportHtml({
      inputPaths: [inputDir],
      outputPath,
      specRoot,
      repoRoot,
      baseCommit,
      css: loadCss(opts.css),
      mermaidConfig: loadMermaidConfig(opts.mermaidConfig),
      mscgenConfig: loadMscgenConfig(opts.mscgenConfig),
      embedImages: opts.embedImages !== undefined ? opts.embedImages : true,
      frontPageData,
      crCoverPageData,
    })
    if (result.fileCount === 0) {
      console.error(`No .md / .markdown / .asn files found in ${inputDir}`)
      process.exit(1)
    }
    console.log(`Exported ${result.fileCount} file(s) → ${outputPath} (${result.imageCount} image(s))`)
  } catch (e) {
    console.error(`HTML export failed: ${e.message}`)
    process.exit(1)
  }
}

module.exports = { parseArgs }
if (require.main === module) run()
