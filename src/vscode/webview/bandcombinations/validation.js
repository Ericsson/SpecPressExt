/*
 * Band combination validation view (side bar).
 * Runs in the webview; bcValidationViewProvider.js getHtmlContent() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

    const vscode = acquireVsCodeApi();

    // Notify extension that webview is ready
    window.addEventListener('load', () => {
      vscode.postMessage({ command: 'ready' });
    });

    document.getElementById('validateBtn').addEventListener('click', () => {
      const scope = document.getElementById('scope').value;
      const skipContent = !document.getElementById('contentValidation').checked;
      const skipSchema = !document.getElementById('schemaValidation').checked;

      vscode.postMessage({
        command: 'validate',
        scope: scope,
        skipContent: skipContent,
        skipSchema: skipSchema
      });
    });

    document.getElementById('refreshBtn').addEventListener('click', () => {
      vscode.postMessage({ command: 'refresh' });
    });

    window.addEventListener('message', event => {
      const message = event.data;
      if (message.command === 'updateLogs') {
        const logList = document.getElementById('logList');

        if (message.logs.length === 0) {
          logList.innerHTML = '<div class="no-logs">No logs available</div>';
        } else {
          logList.innerHTML = message.logs.map(log =>
            `<div class="log-item" data-path="${encodeURIComponent(log.path)}">${log.label}</div>`
          ).join('');

          document.querySelectorAll('.log-item').forEach(item => {
            item.addEventListener('click', () => {
              vscode.postMessage({
                command: 'openLog',
                logPath: decodeURIComponent(item.getAttribute('data-path'))
              });
            });
          });
        }
      }
    });
  