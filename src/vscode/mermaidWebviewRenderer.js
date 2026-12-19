const vscode = require('vscode')
const path = require('path')
const { buildMermaidPageScript } = require('../../lib')
const { NONCE, withCsp } = require('./webviewUtils')

/**
 * Renders mermaid diagrams via a hidden VS Code webview panel.
 *
 * Uses buildMermaidPageScript from specpress to share the render logic with
 * the headless browser path, differing only in the result transport
 * (postMessage instead of fetch POST).
 *
 * @param {string[]} codes - Mermaid source strings.
 * @param {string} mermaidConfig - Mermaid init config JSON string.
 * @param {string} mermaidBundlePath - Absolute path to the cached mermaid.min.js.
 * @returns {Promise<{svg: string|null, png: Buffer|null}[]>}
 */
function renderMermaidViaWebview(codes, mermaidConfig, mermaidBundlePath) {
  if (!codes || codes.length === 0) return Promise.resolve([])
  const config = mermaidConfig || '{}'

  return new Promise((resolve) => {
    const previousEditor = vscode.window.activeTextEditor
    const localRoot = vscode.Uri.file(path.dirname(mermaidBundlePath))
    const panel = vscode.window.createWebviewPanel(
      'specpressMermaid', 'Mermaid Render',
      { viewColumn: vscode.ViewColumn.Two, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [localRoot] }
    )
    if (previousEditor) {
      vscode.window.showTextDocument(previousEditor.document, previousEditor.viewColumn, false)
    }

    // The page script imports mermaid from the CDN as an ES module; here the local bundle
    // (loaded by the first script element) provides the global `mermaid` instead, and the
    // import declaration would be a syntax error inside the async function.
    const pageScript = buildMermaidPageScript(codes, config).replace(/^import mermaid from [^;]*;\n/, '')
    const mermaidUri = panel.webview.asWebviewUri(vscode.Uri.file(mermaidBundlePath))

    panel.webview.html = withCsp(`<!DOCTYPE html>
<html><head>
<script nonce="${NONCE}" src="${mermaidUri}"></script>
</head><body>
<script nonce="${NONCE}">
const vscodeApi = acquireVsCodeApi();
(async () => {
${pageScript}
vscodeApi.postMessage({ type: 'mermaidResults', results });
})();
</script>
</body></html>`, panel.webview)

    const timeout = setTimeout(() => {
      panel.dispose()
      resolve(codes.map(() => ({ svg: null, png: null })))
    }, 30000)

    panel.webview.onDidReceiveMessage(msg => {
      if (msg && msg.type === 'mermaidResults' && Array.isArray(msg.results)) {
        clearTimeout(timeout)
        panel.dispose()
        resolve(msg.results.map(r => r && typeof r === 'object'
          ? { svg: r.svg, png: r.png ? Buffer.from(r.png, 'base64') : null }
          : { svg: null, png: null }
        ))
      }
    })

    panel.onDidDispose(() => clearTimeout(timeout))
  })
}

module.exports = { renderMermaidViaWebview }
