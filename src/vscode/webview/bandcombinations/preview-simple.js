/*
 * Band combination preview of several entries (links to referenced band combinations).
 * Runs in the webview; bcPreviewManager.js wrapInSimpleHtml() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

    const vscode = acquireVsCodeApi();
    document.addEventListener('click', (e) => {
      if (e.target.classList.contains('bc-ref-link')) {
        e.preventDefault();
        const ref = e.target.getAttribute('data-ref');
        const bcs = e.target.getAttribute('data-bcs');
        vscode.postMessage({ command: 'openRef', ref, bcs });
      }
    });
  