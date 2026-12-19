/**
 * Helpers shared by the extension's webviews: Content-Security-Policy and HTML escaping.
 *
 * Every webview HTML document gets a CSP that allows only the extension's own scripts.
 * The generators write their script elements as `<script nonce="${NONCE}">`; withCsp()
 * replaces the placeholder with a fresh nonce on every load. The placeholder is random per
 * session, so content shown in a webview (markdown with raw HTML, JSON tables, comments)
 * cannot carry it, and scripts or inline event handlers in such content do not run.
 */
const crypto = require('crypto')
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

module.exports = { NONCE, buildCsp, withCsp, escapeHtml }
