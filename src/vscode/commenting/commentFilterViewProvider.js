const vscode = require('vscode')
const { NONCE, withCsp, webviewAsset } = require('../webviewUtils')

/**
 * Webview provider for comment filter inputs
 */
class CommentFilterViewProvider {
  constructor(commentTreeProvider) {
    this.commentTreeProvider = commentTreeProvider
    this._view = null
  }

  resolveWebviewView(webviewView) {
    this._view = webviewView

    webviewView.webview.options = {
      enableScripts: true
    }

    webviewView.webview.onDidReceiveMessage(message => {
      if (message.type === 'filter') {
        this.commentTreeProvider.setFilters(message.text, message.author, message.unresolvedOnly)
      }
    })

    this.updateView()
  }

  updateView() {
    if (!this._view) return
    this._view.webview.html = withCsp(this.getHtml(), this._view.webview)
  }

  getHtml() {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>${webviewAsset('comments/filter.css')}</style>
</head>
<body>
  <div class="filter-group">
    <label for="filterText">Filter by comment text:</label>
    <input type="text" id="filterText" placeholder="Search in comments...">
  </div>
  <div class="filter-group">
    <label for="filterAuthor">Filter by author ID:</label>
    <input type="text" id="filterAuthor" placeholder="Author ID...">
  </div>
  <div class="checkbox-group">
    <input type="checkbox" id="unresolvedOnly">
    <label for="unresolvedOnly">Unresolved only</label>
  </div>

  <script nonce="${NONCE}">${webviewAsset('comments/filter.js')}</script>
</body>
</html>`
  }
}

module.exports = { CommentFilterViewProvider }
