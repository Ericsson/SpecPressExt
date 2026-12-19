const fs = require('fs')
const path = require('path')
const { execFileSync, spawn } = require('child_process')
const { findExecutable } = require('./diagramCache')

/**
 * Detects the path to winword.exe via the Windows registry.
 * @returns {string|null} Path if found, null otherwise.
 */
function findWinword() {
  if (process.platform !== 'win32') return null
  try {
    const result = execFileSync(
      'reg', ['query', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Winword.exe', '/ve'],
      { encoding: 'utf8', windowsHide: true }
    )
    const match = result.match(/REG_SZ\s+(.+)/)
    const p = match ? match[1].trim() : null
    return (p && fs.existsSync(p)) ? p : null
  } catch (e) {
    return null
  }
}

const LIBREOFFICE_PATHS = [
  '/usr/bin/soffice',
  '/usr/bin/libreoffice',
  '/usr/local/bin/soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
]

/**
 * Detects the path to LibreOffice's soffice executable: the environment variable
 * SOFFICE_BIN (like CHROME_BIN and MSCGEN_BIN for the other tools), else the usual paths.
 * @returns {string|null} Path if found, null otherwise.
 */
function findLibreOffice() {
  return findExecutable(['SOFFICE_BIN'], LIBREOFFICE_PATHS)
}

/**
 * Detects available merge backends on the current system.
 * @returns {{word: string|null, libreoffice: string|null}}
 */
function detectBackends() {
  return {
    word: findWinword(),
    libreoffice: findLibreOffice()
  }
}

/**
 * Merges a baseline DOCX with one or more revisions into a tracked-changes document
 * using Microsoft Word via VBScript.
 *
 * @param {string} baseDocx - Path to the baseline DOCX.
 * @param {Array<{docxPath: string, authorName: string}>} revisions - Ordered revisions.
 * @param {string} outputPath - Where to save the final merged DOCX.
 * @param {object} [options]
 * @param {boolean} [options.debug=false] - Keep intermediate temp files.
 * @param {function} [options.onProgress] - Progress callback.
 * @returns {Promise<void>}
 */
function mergeViaWord(baseDocx, revisions, outputPath, options = {}) {
  const vbsPath = path.join(__dirname, '..', 'scripts', 'merge-multi-version.vbs')
  const vbsArgs = ['//nologo', vbsPath, outputPath, baseDocx]
  for (const rev of revisions) {
    vbsArgs.push(rev.docxPath)
    vbsArgs.push(rev.authorName)
  }
  if (options.debug) vbsArgs.push('debug')

  return new Promise((resolve, reject) => {
    const proc = spawn('cscript', vbsArgs, { windowsHide: true })
    let output = ''
    let errorOutput = ''
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        proc.kill()
        reject(new Error('Word comparison timed out after 5 minutes'))
      }
    }, 300000)

    proc.stdout.on('data', (data) => {
      const text = data.toString().trim()
      output += text + '\n'
      if (options.onProgress && text.includes('Comparing')) {
        options.onProgress(text)
      }
    })

    proc.stderr.on('data', (data) => {
      errorOutput += data.toString()
    })

    proc.on('close', (code) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      if (code !== 0) {
        reject(new Error(errorOutput || output || `VBScript exited with code ${code}`))
      } else if (!output.includes('Success')) {
        reject(new Error(output || 'Word comparison failed'))
      } else {
        resolve()
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      reject(new Error(`Failed to start VBScript: ${err.message}`))
    })
  })
}

/**
 * Resolves the path to LibreOffice's bundled Python interpreter. On Debian/Ubuntu,
 * LibreOffice has no bundled Python; there the system's python3 has the UNO bindings
 * when the package python3-uno is installed (as in the CI template).
 * @param {string} sofficePath - Path to the soffice executable.
 * @returns {string|null}
 */
function findLibreOfficePython(sofficePath) {
  const programDir = path.dirname(sofficePath)
  const candidates = process.platform === 'win32'
    ? [path.join(programDir, 'python.exe')]
    : [path.join(programDir, 'python'), '/usr/bin/python3']
  return candidates.find(p => fs.existsSync(p)) || null
}

/**
 * Merges a baseline DOCX with one revision into a tracked-changes document
 * using LibreOffice via a Python-UNO script.
 *
 * @param {string} baseDocx - Path to the baseline DOCX.
 * @param {Array<{docxPath: string, authorName: string}>} revisions - Currently supports 1 revision.
 * @param {string} outputPath - Where to save the final merged DOCX.
 * @param {object} [options]
 * @param {string} [options.libreofficePath] - Explicit path to soffice.
 * @param {function} [options.onProgress] - Progress callback.
 * @returns {Promise<void>}
 */
function mergeViaLibreOffice(baseDocx, revisions, outputPath, options = {}) {
  if (revisions.length > 1) {
    return Promise.reject(new Error('LibreOffice backend currently supports only 1 revision'))
  }

  const soffice = options.libreofficePath || findLibreOffice()
  if (!soffice) {
    return Promise.reject(new Error('LibreOffice (soffice) not found'))
  }

  const scriptPath = path.join(__dirname, '..', 'scripts', 'merge_tracked_changes.py')
  if (!fs.existsSync(scriptPath)) {
    return Promise.reject(new Error('LibreOffice merge script not found: ' + scriptPath))
  }

  const rev = revisions[0]
  if (options.onProgress) options.onProgress('Starting LibreOffice comparison...')

  // Resolve symlinks (on Linux, /usr/bin/soffice -> /usr/lib/libreoffice/program/soffice)
  const resolvedSoffice = fs.realpathSync(soffice)
  const programDir = path.dirname(resolvedSoffice)
  const pythonPath = findLibreOfficePython(resolvedSoffice)

  if (!pythonPath) {
    return Promise.reject(new Error(
      'LibreOffice bundled Python not found. Expected at: ' +
      (process.platform === 'win32'
        ? path.join(programDir, 'python.exe')
        : path.join(programDir, 'python'))
    ))
  }

  // Use LibreOffice's bundled Python which has UNO bindings.
  // The script starts its own headless LibreOffice listener and connects via pipe.
  const cmd = pythonPath
  const args = [scriptPath, baseDocx, rev.docxPath, outputPath, rev.authorName, soffice]
  const fundamentalFile = process.platform === 'win32' ? 'fundamental.ini' : 'fundamentalrc'
  const fundamentalPath = path.join(programDir, fundamentalFile)
  const urePrefix = process.platform === 'win32' ? 'file:///' : 'file://'
  const env = Object.assign({}, process.env, {
    URE_BOOTSTRAP: urePrefix + fundamentalPath.replace(/\\/g, '/'),
    UNO_PATH: programDir,
    PATH: programDir + (process.platform === 'win32' ? ';' : ':') + (process.env.PATH || '')
  })

  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true, env })
    let output = ''
    let errorOutput = ''
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        proc.kill()
        reject(new Error('LibreOffice comparison timed out after 5 minutes'))
      }
    }, 300000)

    proc.stdout.on('data', (data) => { output += data.toString() })
    proc.stderr.on('data', (data) => {
      const text = data.toString()
      errorOutput += text
      if (options.onProgress) options.onProgress(text.trim())
    })

    proc.on('close', (code) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      if (code !== 0) {
        reject(new Error(errorOutput || output || `LibreOffice exited with code ${code}`))
      } else if (!output.includes('Success')) {
        reject(new Error(output || errorOutput || 'LibreOffice comparison produced no output'))
      } else {
        resolve()
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      reject(new Error(`Failed to start LibreOffice: ${err.message}`))
    })
  })
}

// Readable ASCII replacements for characters that commonly appear in commit messages.
const AUTHOR_REPLACEMENTS = [
  [/[\u2194\u21D4\u27F7]/g, '<->'],              // ↔ ⇔ ⟷
  [/[\u2192\u21D2\u27F6\u2794\u279C]/g, '->'],   // → ⇒ ⟶ ➔ ➜
  [/[\u2190\u21D0\u27F5]/g, '<-'],               // ← ⇐ ⟵
  [/[\u2013\u2014\u2212]/g, '-'],                // – — −
  [/[\u2018\u2019\u201A\u2032]/g, "'"],          // ‘ ’ ‚ ′
  [/[\u201C\u201D\u201E\u00AB\u00BB]/g, "'"],    // “ ” „ « »
  [/\u2026/g, '...'],                            // …
  [/\u00DF/g, 'ss'],                             // ß
]

/**
 * Makes an author name safe to pass to MS Word (VBScript/COM) and LibreOffice (Python/UNO).
 *
 * Word crashed when the author name contained non-ASCII characters such as "→" (e.g. in the
 * default author derived from the commit message "Finalize CR0002: rename CRxxxx.json → CR0002.json").
 * The result contains printable ASCII only: arrows, dashes and quotes are replaced by ASCII
 * equivalents, accents are removed (ö → o), double quotes and backslashes (which break the
 * cscript command line) become ' and /, and any other character becomes "_".
 *
 * @param {string} name
 * @returns {string} Sanitized name (at most 100 characters), or "SpecPress" if nothing is left.
 */
function sanitizeAuthorName(name) {
  let s = String(name == null ? '' : name)
  for (const [re, replacement] of AUTHOR_REPLACEMENTS) s = s.replace(re, replacement)
  s = s.normalize('NFKD').replace(/[\u0300-\u036F]/g, '')
  s = s.replace(/"/g, "'").replace(/\\/g, '/')
  s = s.replace(/[^\x20-\x7E]/g, '_')
  s = s.replace(/\s+/g, ' ').replace(/_+/g, '_').trim()
  return s.substring(0, 100).trim() || 'SpecPress'
}

/**
 * Merges a baseline DOCX with one or more revisions into a tracked-changes document.
 * Author names are passed through sanitizeAuthorName() for both backends.
 *
 * @param {string} baseDocx - Path to the baseline DOCX (the "original" version).
 * @param {Array<{docxPath: string, authorName: string}>} revisions
 *   Ordered array of revisions. Each entry introduces tracked changes attributed
 *   to the given author. MS Word supports N revisions; LibreOffice supports 1 initially.
 * @param {string} outputPath - Where to save the final merged DOCX.
 * @param {object} [options]
 * @param {'auto'|'word'|'libreoffice'} [options.backend='auto'] - Merge backend.
 * @param {string} [options.libreofficePath] - Explicit path to soffice executable.
 * @param {boolean} [options.debug=false] - Keep intermediate temp files.
 * @param {function} [options.onProgress] - Progress callback: (message: string) => void.
 * @returns {Promise<void>}
 */
async function mergeDocxVersions(baseDocx, revisions, outputPath, options = {}) {
  if (!revisions || revisions.length === 0) {
    throw new Error('At least one revision is required')
  }
  revisions = revisions.map(rev => Object.assign({}, rev, { authorName: sanitizeAuthorName(rev.authorName) }))

  const backend = options.backend || 'auto'

  if (backend === 'word') {
    // The VBScript drives Word via COM; this only checks that Word is installed
    if (!findWinword()) throw new Error('Microsoft Word (winword.exe) not found')
    return mergeViaWord(baseDocx, revisions, outputPath, options)
  }

  if (backend === 'libreoffice') {
    return mergeViaLibreOffice(baseDocx, revisions, outputPath, options)
  }

  // auto: try Word first on Windows, then LibreOffice
  if (process.platform === 'win32' && findWinword()) {
    return mergeViaWord(baseDocx, revisions, outputPath, options)
  }

  if (findLibreOffice()) {
    return mergeViaLibreOffice(baseDocx, revisions, outputPath, options)
  }

  throw new Error('No merge backend available. Install Microsoft Word (Windows) or LibreOffice.')
}

module.exports = { mergeDocxVersions, sanitizeAuthorName, detectBackends, findWinword, findLibreOffice, findLibreOfficePython }
