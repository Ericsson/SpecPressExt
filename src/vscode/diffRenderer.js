const path = require('path')
const { concatenateFiles, diffHtml, selectBaselineWindow, frontPageFieldsOf } = require('../../lib')

/** Normalised map key for a file path (separators and case). */
const normalizePath = (p) => path.normalize(p).replace(/\\/g, '/').toLowerCase()

/**
 * Splits concatenated markdown (with `<!-- FILE: path -->` markers) into the text of
 * each file, without the auto-generated folder headings.
 * @param {string} content
 * @returns {Map<string, string>} normalised path → markdown
 */
function splitByFileMarkers(content) {
  const texts = new Map()
  const re = /<!-- FILE: (.+?) -->\n/g
  const marks = []
  let m
  while ((m = re.exec(content || '')) !== null) marks.push({ file: m[1], start: m.index + m[0].length, at: m.index })
  marks.forEach((mk, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].at : content.length
    const text = content.substring(mk.start, end).replace(/<!-- AUTO-HEADING -->\n#+ [^\n]*\n\n/g, '')
    texts.set(normalizePath(mk.file), text)
  })
  return texts
}

/**
 * Applies change tracking by diffing baseline vs current rendered HTML.
 * Delegates the actual diffing to specpress's diffHtml() function.
 *
 * @param {Object} state - StateManager instance.
 * @param {Object} handler - Md2Html handler instance.
 * @param {Object} config - ConfigLoader instance.
 * @param {string} currentHtml - Full rendered HTML of the current version.
 * @param {string} content - Current markdown content.
 * @param {string} filePath - Source file path (for single-file mode).
 * @param {string[]} [files] - All files (for multi-file mode).
 * @param {Object} renderOpts - { baseDir, specRoot, frontPageData, crCoverPageData }.
 * @returns {string} HTML with tracked changes, or original HTML if tracking disabled.
 */
function applyDiff(state, handler, config, currentHtml, content, filePath, files, renderOpts) {
  if (!state.changeTrackingCommit || !state.changeTrackingResolver) return currentHtml

  const resolver = state.changeTrackingResolver

  // -- Step 1: Retrieve baseline content --
  let baselineContent = ''
  let trimUnmatchedBaselineEdges = false
  if (filePath) {
    baselineContent = resolver.readFileOrNull(filePath, 'utf8') || ''
  } else if (files) {
    // Select the baseline files that correspond to the current window. The selection is
    // range-based (document order) so renamed, added, removed and split files are found,
    // and it crawls outwards to the window's first/last headings to cover renumbering.
    // Baseline sections that end up outside the window are trimmed by diffHtml.
    const currentRoot = state.currentResolver.specRoot
    const rel = (f) => path.relative(currentRoot, f)
    const next = state.contextFiles && state.contextEndIdx >= 0 ? state.contextFiles[state.contextEndIdx + 1] : null
    const currentTexts = splitByFileMarkers(content)
    const baselineFiles = selectBaselineWindow({
      windowFiles: files.map(rel),
      nextFile: next ? rel(next) : null,
      baselineFiles: resolver.listSpecFiles(true, true),
      readCurrent: (r) => currentTexts.get(normalizePath(path.join(currentRoot, r))) || '',
      readBaseline: (r) => resolver.readFileOrNull(path.join(resolver.specRootAbsLocal, r), 'utf8') || '',
    })
    trimUnmatchedBaselineEdges = true

    // Concatenate baseline files (as they existed in the baseline commit):
    const baselineFilesAbsLocal = baselineFiles.map(f => path.join(resolver.specRootAbsLocal, f))

    // Concatenate and pre-process the selected baseline files of the specification
    baselineContent = concatenateFiles(baselineFilesAbsLocal, (f) => resolver.readFile(f, 'utf8'), resolver.specRootAbsLocal)
  }

  if (!baselineContent) return currentHtml

  // -- Step 2: Normalize line endings --
  // [JsonTable](….json) links need no special handling here: the renderer reads the
  // linked JSON through the render's FileResolver, i.e. from the baseline version for
  // the baseline render. (A former textual replacement of such links also hit link
  // text inside inline code and corrupted the following markdown.)
  baselineContent = baselineContent.replace(/\r\n/g, '\n')

  // -- Step 3: Resolve baseline front page data --
  const frontPageData = renderOpts.frontPageData || null
  const crCoverPageData = renderOpts.crCoverPageData || null
  let baselineFrontPageData = frontPageData
  if (frontPageData && !crCoverPageData) {
    // The baseline's own front page data, with the derived RELEASE, VERSION and DATE of the
    // shown version (they are no part of the file; no change is shown for them)
    const baselineFront = buildBaselineFrontPage(resolver, config)
    if (baselineFront !== null) baselineFrontPageData = Object.assign(baselineFront, frontPageFieldsOf(frontPageData))
  }

  // -- Step 4: Call specpress diffHtml --
  // Pass handler.fileResolver as currentFileResolver so diffHtml renders both
  // sides with absolute paths for hashing, then applies resolveImageUri at
  // restore time (webview URIs for preview, absolute paths for export).
  const bodyMatch = currentHtml.match(/<body>([\s\S]*)<\/body>/)
  if (!bodyMatch) return currentHtml

  const diffBody = diffHtml({
    baselineContent,
    currentContent: content,
    handler,
    baselineFileResolver: resolver,
    currentFileResolver: handler.fileResolver || null,
    frontPageData: baselineFrontPageData,
    crCoverPageData,
    trimUnmatchedBaselineEdges,
  })

  // -- Step 6: Re-inject data-source-file attributes for scroll sync --
  let finalBody = diffBody
  const fileMarkerRe = /<!-- FILE: (.+?) -->/g
  let match
  let lastFileEndPos = 0
  const fileSegments = []
  while ((match = fileMarkerRe.exec(finalBody)) !== null) {
    if (lastFileEndPos > 0) {
      fileSegments.push({ start: lastFileEndPos, end: match.index, file: fileSegments[fileSegments.length - 1].file })
    }
    lastFileEndPos = match.index + match[0].length
    fileSegments.push({ start: lastFileEndPos, end: finalBody.length, file: match[1] })
  }
  for (let i = fileSegments.length - 1; i >= 0; i--) {
    const seg = fileSegments[i]
    let segment = finalBody.substring(seg.start, seg.end)
    segment = segment.replace(/(<(?:h[1-6]|p|li|td|th|div|pre)[^>]*)(>)/g, (m, tag, close) => {
      if (tag.includes('data-source-file=')) return m
      return `${tag} data-source-file="${seg.file}"${close}`
    })
    finalBody = finalBody.substring(0, seg.start) + segment + finalBody.substring(seg.end)
  }

  return currentHtml.replace(bodyMatch[0], '<body>' + finalBody + '</body>')
}

/**
 * Retrieves baseline front page data from the resolver.
 */
function buildBaselineFrontPage(resolver, config) {
  const dataFile = config.frontPageData
  if (!dataFile) return null
  const baselineDataJson = resolver.readFileOrNull(dataFile, 'utf8')
  if (!baselineDataJson) return null
  try {
    return JSON.parse(baselineDataJson)
  } catch (e) {
    return null
  }
}

module.exports = { applyDiff }
