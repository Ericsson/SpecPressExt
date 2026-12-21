/**
 * Helpers shared by the extension's webviews: Content-Security-Policy, HTML escaping, and the
 * scripts and styles of the webviews (files in src/vscode/webview/).
 *
 * Every webview HTML document gets a CSP that allows only the extension's own scripts.
 * The generators write their script elements as `<script nonce="${NONCE}">`; withCsp()
 * replaces the placeholder with a fresh nonce on every load. The placeholder is random per
 * session, so content shown in a webview (markdown with raw HTML, JSON tables, comments)
 * cannot carry it, and scripts or inline event handlers in such content do not run.
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { escapeHtml } = require('../../lib')

/** Placeholder for the nonce of the extension's own <script> elements */
const NONCE = 'sp-nonce-' + crypto.randomBytes(12).toString('hex')

/**
 * Returns the CSP for a webview.
 * @param {string} cspSource - `webview.cspSource` (local resources of the webview).
 * @param {string} nonce
 * @param {object} [opts]
 * @param {boolean} [opts.remoteImages=false] - Allow images from https: URLs (preview of markdown).
 * @returns {string}
 */
function buildCsp(cspSource, nonce, opts = {}) {
  const src = cspSource || ''
  return [
    "default-src 'none'",
    `img-src ${src} data: blob:${opts.remoteImages ? ' https:' : ''}`,
    `style-src ${src} 'unsafe-inline'`,
    `font-src ${src} data:`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ')
}

/**
 * Adds the CSP to a webview HTML document and sets the nonce of the extension's scripts.
 * @param {string} html - Document with `<script nonce="${NONCE}">` elements.
 * @param {{cspSource?: string}} webview
 * @param {object} [opts] - See buildCsp().
 * @returns {string}
 */
function withCsp(html, webview, opts = {}) {
  const nonce = crypto.randomBytes(16).toString('base64')
  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(webview && webview.cspSource, nonce, opts)}">`
  const out = String(html).split(NONCE).join(nonce)
  return /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, m => m + meta) : meta + out
}

/** Folder of the webview scripts and styles (see webviewAsset) */
const WEBVIEW_DIR = path.join(__dirname, 'webview')
const assets = new Map()

/**
 * A script or style of a webview, from src/vscode/webview/ (read once). The generators put
 * it into the page inside their nonce'd <script> / <style> elements.
 * @param {string} name - Path below src/vscode/webview/, e.g. 'comments/detail.js'.
 * @returns {string}
 */
function webviewAsset(name) {
  if (!assets.has(name)) assets.set(name, fs.readFileSync(path.join(WEBVIEW_DIR, name), 'utf8'))
  return assets.get(name)
}

module.exports = { NONCE, buildCsp, withCsp, escapeHtml, webviewAsset }
