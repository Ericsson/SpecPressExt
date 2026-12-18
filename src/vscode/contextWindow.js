/**
 * Size of the live preview's context window: the neighbouring files rendered around the
 * current file, so the user can scroll into adjacent sections.
 *
 * The window is measured by content (file size in bytes, a cheap proxy for rendered height),
 * not by a fixed number of files: around many short files a fixed number of files covered
 * less than a screen height, and scrolling got stuck at the window's edge. At least
 * MIN_SIDE_FILES are rendered on each side; short files add more, up to MAX_SIDE_FILES.
 * When the user scrolls to an edge, the window slides by at least SLIDE_MIN_FILES /
 * SIDE_BYTES and the far end is trimmed to keep reloads fast (MAX_WINDOW_BYTES).
 */
const fs = require('fs')

const MIN_SIDE_FILES = 4      // neighbours at least rendered on each side
const MAX_SIDE_FILES = 30     // neighbours at most rendered on each side
const SIDE_BYTES = 12000      // content wanted on each side (roughly 200 lines)
const MAX_WINDOW_BYTES = 60000 // the far end is trimmed above this size
const SLIDE_MIN_FILES = 4     // files at least added per slide

/** Returns a size function with a cache (file sizes in bytes, 0 if unreadable). */
function makeSizeOf() {
  const cache = new Map()
  return (file) => {
    if (!cache.has(file)) {
      let size = 0
      try { size = fs.statSync(file).size } catch (e) { /* missing file */ }
      cache.set(file, size)
    }
    return cache.get(file)
  }
}

/** Adds files on one side until the wanted content is reached. Returns the new index. */
function grow(idx, step, limit, sizeOf, files, minFiles) {
  let n = 0
  let bytes = 0
  while (idx !== limit && n < MAX_SIDE_FILES && (n < minFiles || bytes < SIDE_BYTES)) {
    idx += step
    n++
    bytes += sizeOf(files[idx])
  }
  return idx
}

function windowBytes(files, start, end, sizeOf) {
  let sum = 0
  for (let i = start; i <= end; i++) sum += sizeOf(files[i])
  return sum
}

/**
 * Initial window around the current file.
 * @param {string[]} files - All spec files in document order.
 * @param {number} current - Index of the current file.
 * @param {(file: string) => number} sizeOf
 * @returns {{start: number, end: number}}
 */
function initialWindow(files, current, sizeOf) {
  if (!files.length || current < 0) return { start: 0, end: files.length - 1 }
  return {
    start: grow(current, -1, 0, sizeOf, files, MIN_SIDE_FILES),
    end: grow(current, 1, files.length - 1, sizeOf, files, MIN_SIDE_FILES),
  }
}

/**
 * Slides the window towards the start ('up') or end ('down') of the specification.
 * The files around the old edge (where the user is) are always kept.
 * @returns {{start: number, end: number}|null} null if the window is already at that end.
 */
function slideWindow(files, start, end, direction, sizeOf) {
  const last = files.length - 1
  if (direction === 'up') {
    if (start <= 0) return null
    const newStart = grow(start, -1, 0, sizeOf, files, SLIDE_MIN_FILES)
    let newEnd = end
    const keepUntil = Math.min(end, start + MIN_SIDE_FILES)
    while (newEnd > keepUntil && windowBytes(files, newStart, newEnd, sizeOf) > MAX_WINDOW_BYTES) newEnd--
    return { start: newStart, end: newEnd }
  }
  if (end >= last) return null
  const newEnd = grow(end, 1, last, sizeOf, files, SLIDE_MIN_FILES)
  let newStart = start
  const keepFrom = Math.max(start, end - MIN_SIDE_FILES)
  while (newStart < keepFrom && windowBytes(files, newStart, newEnd, sizeOf) > MAX_WINDOW_BYTES) newStart++
  return { start: newStart, end: newEnd }
}

module.exports = { initialWindow, slideWindow, makeSizeOf, MIN_SIDE_FILES, MAX_SIDE_FILES, SIDE_BYTES, MAX_WINDOW_BYTES }
