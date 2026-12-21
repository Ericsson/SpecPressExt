/*
 * Comment filter view (side bar).
 * Runs in the webview; commentFilterViewProvider.js getHtml() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

    const vscode = acquireVsCodeApi();
    const filterText = document.getElementById('filterText');
    const filterAuthor = document.getElementById('filterAuthor');
    const unresolvedOnly = document.getElementById('unresolvedOnly');

    let timeout = null;

    function sendFilter() {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        vscode.postMessage({
          type: 'filter',
          text: filterText.value,
          author: filterAuthor.value,
          unresolvedOnly: unresolvedOnly.checked
        });
      }, 300);
    }

    filterText.addEventListener('input', sendFilter);
    filterAuthor.addEventListener('input', sendFilter);
    unresolvedOnly.addEventListener('change', sendFilter);
  