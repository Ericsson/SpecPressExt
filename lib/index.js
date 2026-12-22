/**
 * SpecPress core library — CJS entry point.
 *
 * Exposes all symbols used by the SpecPress VS Code extension (SpecPressExt).
 * Internal library modules (CLI scripts, handlers, converters) import directly
 * from their respective files and do not go through this entry point.
 */

const { Md2Html } = require('./md2html/md2html')
const { Md2Docx } = require('./md2docx/md2docx')
const { ensureMermaidBundle } = require('./common/mermaidRenderer')
const { exportHtml } = require('./md2html/exportHtml')
const { diffHtml } = require('./md2html/htmlDiff')
const { renderCRCoverPageHTML } = require('./md2html/crCoverPageRenderer')
const { exportCRCoverPageDocx } = require('./md2docx/crCoverPageRenderer')
const { buildMermaidPageScript } = require('./common/mermaidRenderer')
const { renderMermaidCached } = require('./common/diagramRenderers')
const { findMscgen } = require('./common/mscgenRenderer')
const { cleanupDiagramCache } = require('./common/diagramCache')
const { createLocalResolver, createCommitResolver } = require('./common/fileResolver')
const { mergeDocxVersions, detectBackends, findWinword } = require('./common/docxMerge')
const { detectCRCoverPage } = require('./common/crCoverPageDetector')
const { loadCRCoverPageData, loadCRCoverPageDataFromCommit } = require('./common/crCoverPageLoader')
const { insertOmittedMarkers, collectFiles, concatenateFiles, formatExportMessage, parseSegmentNumber, extractSectionNumber, parsePlaceholder, parseCaptionPlaceholder, validateSectionNumbers, findSectionNumberConflicts } = require('./common/specProcessor')
const { collectFilesFromCommit, getRepoRoot, getGitLog, getGitLogAsync, resolveCommit, describeCommit, git, gitSync } = require('./common/gitHelpers')
const { escapeHtml } = require('./common/htmlEscape')
const { computeClausesAffected, computeClausesAffectedAsync, withClausesAffected, specContent, specContentAsync } = require('./common/crClauses')
const { deriveCurrentVersion, deriveCurrentVersionAsync, withCurrentVersion, refsFromList, versionBranchOf, bestVersionTag, versionOfTag, compareVersions, releaseNumber } = require('./common/crVersion')
const { commitDateSync, withDate } = require('./common/crDate')
const { specificationOf, specificationFromFile, withSpecification } = require('./common/crSpecification')
const { findCurlyQuotes, replaceCurlyQuotes } = require('./common/curlyQuotes')
const { deriveFrontPageFields, withFrontPageFields, frontPageFieldsOf } = require('./common/frontPageFields')
const { crDiffVersions, crTargetBranch } = require('./common/crDiffVersions')
const { changedClauses, changedFiles } = require('./common/changedSections')
const { suggestHeadings, suggestCaptions } = require('./common/headingSuggestions')
const { useSpecPressMarkdown } = require('./common/markdownExtensions')
const { selectBaselineWindow } = require('./common/baselineWindow')
const { omitUnchangedSections } = require('./common/changedSections')
const { checkLinks, formatLinkCheck } = require('./common/linkChecker')
const { parseReferenceFragment, referenceAnchor, collectReferenceTargets, buildReferenceLink } = require('./common/references')
const { buildSpanMap, normalizeJsonTable } = require('./common/buildSpanMap')
const { preprocessLatex } = require('./common/latexHelpers')

module.exports = {
  // HTML conversion
  Md2Html,
  exportHtml,
  diffHtml,
  renderCRCoverPageHTML,

  // DOCX conversion
  Md2Docx,
  ensureMermaidBundle,
  exportCRCoverPageDocx,

  // Diagram rendering
  buildMermaidPageScript,
  renderMermaidCached,
  findMscgen,
  cleanupDiagramCache,

  // File access
  createLocalResolver,
  createCommitResolver,

  // DOCX merge
  mergeDocxVersions,
  detectBackends,
  findWinword,

  // CR cover page
  detectCRCoverPage,
  loadCRCoverPageData,
  loadCRCoverPageDataFromCommit,

  // Common utilities
  insertOmittedMarkers,
  collectFiles,
  concatenateFiles,
  formatExportMessage,
  parseSegmentNumber,
  extractSectionNumber,
  parsePlaceholder,
  parseCaptionPlaceholder,
  validateSectionNumbers,
  findSectionNumberConflicts,
  suggestHeadings,
  suggestCaptions,
  selectBaselineWindow,
  omitUnchangedSections,
  checkLinks,
  formatLinkCheck,
  parseReferenceFragment,
  referenceAnchor,
  collectReferenceTargets,
  buildReferenceLink,
  useSpecPressMarkdown,
  buildSpanMap,
  normalizeJsonTable,
  preprocessLatex,
  getRepoRoot,
  resolveCommit,
  describeCommit,
  git,
  gitSync,
  collectFilesFromCommit,
  escapeHtml,
  computeClausesAffected,
  computeClausesAffectedAsync,
  withClausesAffected,
  specContent,
  specContentAsync,
  changedFiles,
  deriveCurrentVersion,
  deriveCurrentVersionAsync,
  refsFromList,
  versionBranchOf,
  bestVersionTag,
  withCurrentVersion,
  commitDateSync,
  crDiffVersions,
  crTargetBranch,
  withDate,
  specificationOf,
  specificationFromFile,
  withSpecification,
  findCurlyQuotes,
  replaceCurlyQuotes,
  deriveFrontPageFields,
  withFrontPageFields,
  frontPageFieldsOf,
  versionOfTag,
  compareVersions,
  releaseNumber,
  changedClauses,
  getGitLog,
  getGitLogAsync,
}
