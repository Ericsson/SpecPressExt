/**
 * "Next/previous tracked change" beyond the part of the specification that the live
 * preview shows: instead of moving the preview window file by file (one render each),
 * the files with changes are determined for the entire specification root (specpress
 * changedFiles: the same section matching as the tracked changes), and the preview jumps
 * to the next of them with a single render.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { concatenateFiles, specContent, changedFiles } = require('../../lib')
const { logger } = require('./logger')

const norm = (f) => path.normalize(f).toLowerCase()

/** commit|specRoot → concatenated baseline (a commit does not change) */
const baselineCache = new Map()
/** commit|specRoot|hash of the working copy → normalised paths of the changed files */
let filesCache = { key: null, files: null }

/** Working copy text of a file: the unsaved editor content if open, else the file. */
function reader() {
  const open = new Map()
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.uri.scheme === 'file' && doc.isDirty) open.set(norm(doc.uri.fsPath), doc)
  }
  return (f) => {
    const doc = open.get(norm(f))
    return doc ? doc.getText() : fs.readFileSync(f, 'utf8')
  }
}

/**
 * Normalised paths of the working copy files that contain tracked changes against the
 * change tracking baseline, or null if they cannot be determined.
 * @param {object} state - Extension state (changeTrackingCommit, changeTrackingRepoRoot, contextFiles).
 * @param {string} specRoot
 * @returns {Set<string>|null}
 */
function changedFileSet(state, specRoot) {
  const commit = state.changeTrackingCommit
  const repoRoot = state.changeTrackingRepoRoot
  if (!commit || !repoRoot || !specRoot || !state.contextFiles || !state.contextFiles.length) return null
  try {
    const current = concatenateFiles(state.contextFiles, reader(), specRoot)
    const key = `${commit}|${specRoot}|${crypto.createHash('sha1').update(current).digest('hex')}`
    if (filesCache.key !== key) {
      const bKey = `${commit}|${specRoot}`
      if (!baselineCache.has(bKey)) {
        if (baselineCache.size > 4) baselineCache.clear()
        baselineCache.set(bKey, specContent(repoRoot, specRoot, commit))
      }
      filesCache = { key, files: new Set(changedFiles([baselineCache.get(bKey), current], { specRoot }).map(norm)) }
    }
    return filesCache.files
  } catch (e) {
    logger.log('Changed files could not be determined: ' + e.message)
    return null
  }
}

/**
 * Index (in state.contextFiles) of the next file with tracked changes outside the
 * preview window, in the given direction.
 * @param {object} state
 * @param {string} specRoot
 * @param {1|-1} direction
 * @returns {number|null} -1: there is none; null: unknown (fall back to moving the window).
 */
function nextChangedFileIndex(state, specRoot, direction) {
  const files = changedFileSet(state, specRoot)
  if (!files) return null
  const list = state.contextFiles
  if (direction > 0) {
    for (let i = state.contextEndIdx + 1; i < list.length; i++) if (files.has(norm(list[i]))) return i
  } else {
    for (let i = state.contextStartIdx - 1; i >= 0; i--) if (files.has(norm(list[i]))) return i
  }
  return -1
}

module.exports = { nextChangedFileIndex, changedFileSet }
