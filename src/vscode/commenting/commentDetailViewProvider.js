const vscode = require('vscode')
const path = require('path')
const fs = require('fs')
const { statusHtml, STATUS } = require('./commentStyles')
const { NONCE, withCsp, escapeHtml, webviewAsset } = require('../webviewUtils')

/**
 * Webview provider for comment details in the sidebar
 */
class CommentDetailViewProvider {
  constructor(commentManager, config, extensionPath) {
    this.commentManager = commentManager
    this.config = config
    this.extensionPath = extensionPath
    this._view = null
    this.currentComment = null
    this.currentSpecRoot = null
    this.commentTreeProvider = null
  }

  setTreeProvider(treeProvider) {
    this.commentTreeProvider = treeProvider
  }

  resolveWebviewView(webviewView) {
    this._view = webviewView

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: []
    }

    webviewView.webview.onDidReceiveMessage(async message => {
      switch (message.type) {
        case 'resolve':
          await this.resolveCommentById(message.commentId, message.resolved)
          break
        case 'delete':
          await this.deleteCommentById(message.commentId)
          break
        case 'openJson':
          await this.openCommentJsonById(message.commentId)
          break
        case 'reply':
          await this.handleReplyToParent(message.parentCommentId)
          break
        case 'setAnchor':
          await this.setCommentAnchor(message.commentId)
          break
        case 'saveEdit':
          await this.saveCommentEdit(message.commentId, message.newText)
          break
      }
    })

    this.updateView()
  }

  showComment(comment, specRoot) {
    // If this is a reply, find and show its parent instead
    if (comment.replyTo) {
      const allComments = this.commentManager.getAllComments(specRoot)
      const parent = allComments.find(c => c.commentId === comment.replyTo)
      if (parent) {
        this.currentComment = parent
        this.currentSpecRoot = specRoot
        this.updateView()

        if (this.commentTreeProvider) {
          this.commentTreeProvider.setSelectedComment(parent.commentId)
        }
        return
      }
    }

    this.currentComment = comment
    this.currentSpecRoot = specRoot
    this.updateView()

    if (this.commentTreeProvider) {
      this.commentTreeProvider.setSelectedComment(comment.commentId)
    }
  }

  updateView() {
    if (!this._view) return

    const html = this.currentComment ? this.getCommentHtml(this.currentComment) : this.getEmptyStateHtml()
    this._view.webview.html = withCsp(html, this._view.webview)
  }

  async saveCommentEdit(commentId, newText) {
    if (!this.currentSpecRoot) {
      this.sendMessageToWebview({ type: 'editComplete' })
      return
    }

    const userId = this.config.userId
    const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
    const comment = allComments.find(c => c.commentId === commentId)
    
    if (!comment) {
      this.sendMessageToWebview({ type: 'editComplete' })
      return
    }

    // Warn when editing another author's comment
    if (comment.authorId !== userId) {
      const confirm = await vscode.window.showWarningMessage(
        `Edit comment by ${comment.authorName}?`,
        { modal: true, detail: 'Editing another author\'s comment may cause merge conflicts.' },
        'Edit'
      )
      if (confirm !== 'Edit') {
        this.sendMessageToWebview({ type: 'editComplete' })
        return
      }
    }

    if (!newText || newText.trim().length === 0) {
      vscode.window.showErrorMessage('Comment text cannot be empty')
      this.sendMessageToWebview({ type: 'editComplete' })
      return
    }

    if (newText === comment.commentText) {
      this.sendMessageToWebview({ type: 'editComplete' })
      return
    }

    try {
      await this.commentManager.updateComment(commentId, this.currentSpecRoot, newText)

      // Reload the current comment from disk
      const updatedComments = this.commentManager.getAllComments(this.currentSpecRoot)
      const updatedCurrent = updatedComments.find(c => c.commentId === this.currentComment.commentId)
      if (updatedCurrent) {
        this.currentComment = updatedCurrent
      }

      vscode.window.showInformationMessage('Comment updated')
      
      // Refresh tree in background (don't wait)
      vscode.commands.executeCommand('specpress.refreshCommentTree')
      
      // Tell webview to exit edit mode and refresh
      this.updateView()
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to update: ${e.message}`)
      this.sendMessageToWebview({ type: 'editComplete' })
    }
  }

  sendMessageToWebview(message) {
    if (this._view) {
      this._view.webview.postMessage(message)
    }
  }

  async resolveCommentById(commentId, resolved) {
    if (!this.currentSpecRoot) return

    try {
      const userName = this.config.userName
      const userId = this.config.userId
      const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
      const comment = allComments.find(c => c.commentId === commentId)

      if (!comment) return

      // Only parent comments can be resolved
      if (comment.replyTo) {
        vscode.window.showErrorMessage('Reply comments cannot be resolved')
        return
      }

      // Warn when modifying another author's comment
      if (comment.authorId !== userId) {
        const action = resolved ? 'Resolve' : 'Unresolve'
        const confirm = await vscode.window.showWarningMessage(
          `${action} comment by ${comment.authorName}?`,
          { modal: true, detail: 'Modifying another author\'s comment may cause merge conflicts.' },
          action
        )
        if (confirm !== action) return
      }

      await this.commentManager.resolveComment(
        commentId,
        this.currentSpecRoot,
        resolved,
        resolved ? userName : null
      )

      // Reload the current comment from disk to get fresh data
      const updatedComments = this.commentManager.getAllComments(this.currentSpecRoot)
      const updatedCurrent = updatedComments.find(c => c.commentId === this.currentComment.commentId)
      if (updatedCurrent) {
        this.currentComment = updatedCurrent
      }

      // Refresh the detail view with updated data
      this.updateView()

      vscode.window.showInformationMessage(resolved ? 'Comment resolved' : 'Comment reopened')
      vscode.commands.executeCommand('specpress.refreshCommentTree')
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to update: ${e.message}`)
    }
  }

  async deleteCommentById(commentId) {
    if (!this.currentSpecRoot) return

    const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
    const comment = allComments.find(c => c.commentId === commentId)
    if (!comment) return

    const confirm = await vscode.window.showWarningMessage(
      `Delete comment by ${comment.authorName}?`,
      { modal: true, detail: 'This action cannot be undone.' },
      'Delete'
    )

    if (confirm !== 'Delete') return

    try {
      const commentPath = path.join(
        this.commentManager.getCommentFolder(this.currentSpecRoot),
        commentId
      )
      fs.unlinkSync(commentPath)

      // Invalidate cache after delete
      this.commentManager.invalidateCache(this.currentSpecRoot)

      vscode.window.showInformationMessage('Comment deleted')

      // If we deleted the current parent, clear the view
      if (this.currentComment && this.currentComment.commentId === commentId) {
        this.currentComment = null
        this.currentSpecRoot = null
      }

      this.updateView()
      vscode.commands.executeCommand('specpress.refreshCommentTree')
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to delete: ${e.message}`)
    }
  }

  async openCommentJsonById(commentId) {
    if (!this.currentSpecRoot) return
    // Only comments that exist (the ID comes from the webview)
    const known = this.commentManager.getAllComments(this.currentSpecRoot).some(c => c.commentId === commentId)
    if (!known || path.basename(String(commentId)) !== commentId) return

    try {
      const commentPath = path.join(
        this.commentManager.getCommentFolder(this.currentSpecRoot),
        commentId
      )

      if (!fs.existsSync(commentPath)) {
        vscode.window.showErrorMessage(`Comment file not found`)
        return
      }

      const doc = await vscode.workspace.openTextDocument(commentPath)
      await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside)
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to open JSON file: ${e.message}`)
    }
  }

  async setCommentAnchor(commentId) {
    if (!this.currentSpecRoot) return

    const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
    const comment = allComments.find(c => c.commentId === commentId)
    if (!comment) return

    // Trigger the set anchor command which will show the UI
    vscode.commands.executeCommand('specpress.setCommentAnchor', comment, this.currentSpecRoot)
  }

  async handleReplyToParent(parentCommentId) {
    if (!this.currentComment || !this.currentSpecRoot) return

    const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
    const parentComment = allComments.find(c => c.commentId === parentCommentId)
    if (!parentComment) return

    const replyText = await vscode.window.showInputBox({
      prompt: `Reply to ${parentComment.authorName}'s comment`,
      placeHolder: 'Type your reply here...',
      validateInput: (value) => {
        if (!value || value.trim().length === 0) {
          return 'Reply text cannot be empty'
        }
        return null
      }
    })

    if (!replyText) return

    try {
      await this.commentManager.createReply(
        parentCommentId,
        replyText,
        this.currentSpecRoot
      )

      vscode.window.showInformationMessage('Reply added')
      this.updateView()
      vscode.commands.executeCommand('specpress.refreshCommentTree')
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to add reply: ${e.message}`)
    }
  }

  getEmptyStateHtml() {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>${webviewAsset('comments/detail-empty.css')}</style>
</head>
<body>
  <div class="empty-state">
    <div class="icon">💬</div>
    <p>Select a comment from the tree above to view details</p>
  </div>
</body>
</html>`
  }

  getCommentHtml(comment) {
    // Get all replies for this parent comment (including nested replies)
    // Use single call to getAllComments and reuse throughout rendering
    const allComments = this.commentManager.getAllComments(this.currentSpecRoot)
    const replies = this.buildReplyTree(comment.commentId, allComments)

    const MarkdownIt = require('markdown-it')
    const md = new MarkdownIt()

    // Extract full line snippet and replace line breaks with visible symbol
    let contextSnippet = comment.lineSnippet || ''
    contextSnippet = contextSnippet.replace(/\r\n/g, '↵').replace(/[\r\n]/g, '↵')
    
    // Add column marker if column number is defined
    if (comment.columnNumber !== undefined && contextSnippet) {
      const col = comment.columnNumber
      if (col >= 0 && col <= contextSnippet.length) {
        contextSnippet = contextSnippet.substring(0, col) + '|' + contextSnippet.substring(col)
      }
    }

    // Build HTML for parent comment
    const id = escapeHtml(comment.commentId)
    let html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>${webviewAsset('comments/detail.css')}</style>
</head>
<body>
  <div class="location">
    📍 Line ${comment.lineNumber + 1}, Col ${comment.columnNumber !== undefined ? comment.columnNumber : 0} — <code>${this.escapeHtml(contextSnippet)}</code>
    <div class="location-buttons">
      ${comment.resolved ? `
        <button data-action="resolve" data-resolved="false" data-id="${id}">🔄 Unresolve</button>
      ` : `
        <button class="primary" data-action="resolve" data-resolved="true" data-id="${id}">✅ Resolve</button>
      `}
      <button data-action="reply" data-id="${id}">↩️ Reply</button>
      <button data-action="setAnchor" data-id="${id}">📍 Set Anchor Position</button>
    </div>
  </div>
`

    // Parent comment
    html += this.renderCommentBlock(comment, md, 0, allComments)

    // Replies (nested)
    html += this.renderReplies(replies, md, 1, allComments)

    html += `
  <script nonce="${NONCE}">${webviewAsset('comments/detail.js')}</script>
</body>
</html>`

    return html
  }

  buildReplyTree(parentId, allComments) {
    const directReplies = allComments.filter(c => c.replyTo === parentId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())

    return directReplies.map(reply => ({
      comment: reply,
      replies: this.buildReplyTree(reply.commentId, allComments)
    }))
  }

  renderReplies(replyTree, md, depth, allComments) {
    let html = ''
    for (const node of replyTree) {
      html += this.renderCommentBlock(node.comment, md, depth, allComments)
      if (node.replies.length > 0) {
        html += this.renderReplies(node.replies, md, depth + 1, allComments)
      }
    }
    return html
  }

  renderCommentBlock(comment, md, depth, allComments) {
    const isReply = !!comment.replyTo
    const hasReplies = allComments.some(c => c.replyTo === comment.commentId)

    // Only parent comments have status
    let statusKey = null
    let resolvedIcon = ''
    let cssClass = ''
    
    if (!isReply) {
      statusKey = comment._statusKey || (comment.resolved ? 'resolved' : 'unresolved')
      resolvedIcon = statusHtml(statusKey)
      cssClass = statusKey === 'resolved' ? ' resolved' : ''
    } else {
      cssClass = ' reply'
    }

    const createdDate = new Date(comment.createdAt).toLocaleString()
    const renderedText = md.render(comment.commentText)
    const marginLeft = depth * 20
    const escapedForAttr = this.escapeForAttribute(comment.commentText)
    const id = escapeHtml(comment.commentId)

    return `
  <div class="comment-block${cssClass}" style="margin-left: ${marginLeft}px;" data-comment-id="${id}" data-original-text="${escapedForAttr}">
    <div class="comment-header">
      ${!isReply ? `<span class="status-icon">${resolvedIcon}</span> ` : ''}<strong>${escapeHtml(comment.authorName)}</strong> — ${createdDate}
    </div>
    <div class="comment-content" id="content-${id}" title="Double-click to edit">
      ${renderedText}
    </div>
    <div class="buttons" id="buttons-${id}">
      <button data-action="reply" data-id="${id}">↩️ Reply</button>
      <button data-action="openJson" data-id="${id}">📄 JSON</button>
      ${!hasReplies ? `<button data-action="delete" data-id="${id}">🗑️ Delete</button>` : ''}
    </div>
  </div>
`
  }

  escapeHtml(text) {
    return escapeHtml(text)
  }

  escapeForAttribute(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
      .replace(/\n/g, '&#10;')
      .replace(/\r/g, '&#13;')
  }
}

module.exports = { CommentDetailViewProvider }
