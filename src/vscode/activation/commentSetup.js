/**
 * Activation: the comment system (comment manager, decorations, Comments tree, detail and
 * filter views, comment hovers) and its commands.
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const { CommentManager } = require('../commenting/commentManager')
const { CommentDecorationManager } = require('../commenting/commentDecorations')
const { CommentHoverProvider } = require('../commenting/commentHoverProvider')
const { CommentTreeProvider } = require('../commenting/commentTreeProvider')
const { CommentDetailViewProvider } = require('../commenting/commentDetailViewProvider')
const { CommentFilterViewProvider } = require('../commenting/commentFilterViewProvider')
const { addComment } = require('../commenting/addComment')
const { handleCommentClick } = require('../commenting/handleCommentClick')
const { validateCommentPositions } = require('../commenting/validateCommentPositions')
const { selectCommentInTree, showCommentInSidebar } = require('../commenting/commentHelpers')
const { extractSnippet } = require('../commenting/snippetExtractor')
const { logger } = require('../logger')

/**
 * @param {object} o
 * @param {vscode.ExtensionContext} o.context
 * @param {import('../configLoader').ConfigLoader} o.config
 * @param {string} o.extensionDir
 */
function setupComments({ context, config, extensionDir }) {
  let commentMgr = null
  let decorationMgr = null
  let commentTreeProvider = null
  let commentDetailViewProvider = null
  let commentFilterViewProvider = null
  // Initialize comment system
  commentMgr = new CommentManager(config)
  commentMgr.startWatching()
  decorationMgr = new CommentDecorationManager(commentMgr, extensionDir)
  commentTreeProvider = new CommentTreeProvider(commentMgr, config)
  commentDetailViewProvider = new CommentDetailViewProvider(commentMgr, config, extensionDir)
  commentFilterViewProvider = new CommentFilterViewProvider(commentTreeProvider)

  // Connect tree provider to detail view provider for bold styling
  commentDetailViewProvider.setTreeProvider(commentTreeProvider)

  // Subscribe views to CommentManager changes
  context.subscriptions.push(
    commentMgr.onDidChange(() => {
      // Clear and refresh decorations for active editor
      const editor = vscode.window.activeTextEditor
      if (editor) {
        decorationMgr.clear()
        decorationMgr.updateDecorations(editor, config)
      }

      // Refresh tree view
      commentTreeProvider.refresh()

      // Refresh detail view if showing a comment
      if (commentDetailViewProvider.currentComment && commentDetailViewProvider.currentSpecRoot) {
        commentDetailViewProvider.updateView()
      }
    })
  )
  context.subscriptions.push(commentMgr)

  // Register tree view for comments
  const treeView = vscode.window.createTreeView('specpressComments', {
    treeDataProvider: commentTreeProvider,
    showCollapseAll: true,
    canSelectMany: false
  })
  context.subscriptions.push(treeView)

  // Listen to selection changes to prevent unwanted collapses
  context.subscriptions.push(
    treeView.onDidChangeSelection(e => {
      logger.log('Tree selection changed', { selectionCount: e.selection.length })
      if (e.selection.length > 0) {
        const selected = e.selection[0]
        if (selected && selected.comment) {
          logger.log('Selected comment', {
            commentId: selected.comment.commentId,
            isReply: !!selected.comment.replyTo,
            suppressRefresh: commentTreeProvider.suppressRefresh
          })

          // Update the selected comment indicator WITHOUT refreshing
          commentTreeProvider.setSelectedComment(selected.comment.commentId, false)

          // Show in detail view
          const specRoot = selected.specRoot || selected.comment.specRoot
          if (specRoot) {
            commentDetailViewProvider.showComment(selected.comment, specRoot)
          }

            }
      }
    })
  )

  // Register filter view
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'specpressCommentFilter',
      commentFilterViewProvider
    )
  )

  // Register webview for comment details in sidebar
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'specpressCommentDetail',
      commentDetailViewProvider
    )
  )

  // Register hover provider for comment tooltips
  const hoverProvider = new CommentHoverProvider(commentMgr, config)
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(
      [{ language: 'markdown' }, { pattern: '**/*.asn' }],
      hoverProvider
    )
  )

  // Update decorations when editor changes
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(async editor => {
      if (editor) {
        decorationMgr.clear()
        await decorationMgr.updateDecorations(editor, config)
      }
    })
  )

  // Update decorations when document is saved
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(async doc => {
      const editor = vscode.window.activeTextEditor
      if (editor && editor.document === doc) {
        const filePath = doc.uri.fsPath
        if (config.isInsideSpecRoot(filePath)) {
          const specRoot = config.getSpecRootForFile(filePath)

          // Auto-update comment positions if safe (fires onDidChange if updates occur)
          const result = await commentMgr.autoUpdateOnSave(doc, specRoot)

          if (result.count > 0) {
            const details = result.details.join(', ')
            vscode.window.showInformationMessage(
              `Auto-updated ${result.count} comment position(s): ${details}`,
              'OK'
            )
          }

        }

        // Update decorations and tree (onDidChange already handled this if auto-update occurred)
        decorationMgr.clear()
        await decorationMgr.updateDecorations(editor, config)
        commentTreeProvider.refresh()
      }
    })
  )

  // Update decorations and tree when document content changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(async e => {
      const editor = vscode.window.activeTextEditor
      if (editor && editor.document === e.document) {
        await decorationMgr.updateDecorations(editor, config)
        // Refresh tree to update moved status icons
        commentTreeProvider.refresh()
      }
    })
  )

  // Initial decoration for active editor
  if (vscode.window.activeTextEditor) {
    decorationMgr.clear()
    decorationMgr.updateDecorations(vscode.window.activeTextEditor, config)
  }

  context.subscriptions.push(decorationMgr)

  context.subscriptions.push(
    vscode.commands.registerCommand('specpress.addComment', async () => {
      await addComment(commentMgr, decorationMgr, commentDetailViewProvider, commentTreeProvider, treeView, config)
    }),

    vscode.commands.registerCommand('specpress.validateCommentPositions', async () => {
      await validateCommentPositions(commentMgr, decorationMgr, config)
    }),

    vscode.commands.registerCommand('specpress.setCommentAnchor', async (comment, specRoot) => {
      // If called from detail view with comment object, use it directly
      if (comment && specRoot) {
        const editor = vscode.window.activeTextEditor
        if (!editor) {
          vscode.window.showErrorMessage('No active editor')
          return
        }

        const userId = config.userId
        if (comment.authorId !== userId) {
          const confirm = await vscode.window.showWarningMessage(
            `Set anchor position for comment by ${comment.authorName}?`,
            { modal: true, detail: 'This will update the comment\'s anchor position to your current cursor location.' },
            'Set Anchor'
          )
          if (confirm !== 'Set Anchor') return
        }

        try {
          const oldLine = comment.lineNumber
          const oldCol = comment.columnNumber !== undefined ? comment.columnNumber : 0
          const lineNumber = editor.selection.active.line
          const columnNumber = editor.selection.active.character

          // Show confirmation with old and new positions
          const oldSnippet = (comment.lineSnippet || '').substring(0, 40).replace(/[\r\n]/g, '↵')
          const confirm = await vscode.window.showInformationMessage(
            `Move comment "${oldSnippet}${comment.lineSnippet && comment.lineSnippet.length > 40 ? '...' : ''}" from Line ${oldLine + 1}, Col ${oldCol} to Line ${lineNumber + 1}, Col ${columnNumber}?`,
            { modal: true },
            'Move'
          )
          if (confirm !== 'Move') return

          // Extract snippet using centralized function
          const snippet = extractSnippet(editor.document, editor.selection.active)

          const commentPath = path.join(commentMgr.getCommentFolder(specRoot), comment.commentId)
          const content = JSON.parse(fs.readFileSync(commentPath, 'utf8'))

          content.lineNumber = lineNumber
          content.columnNumber = columnNumber
          content.lineSnippet = snippet
          content.updatedAt = new Date().toISOString()

          fs.writeFileSync(commentPath, JSON.stringify(content, null, 2))
          commentMgr.invalidateCache(specRoot)

          await decorationMgr.updateDecorations(editor, config)

          // Refresh detail view
          const updatedComment = commentMgr.getAllComments(specRoot).find(c => c.commentId === comment.commentId)
          if (updatedComment) {
            commentDetailViewProvider.showComment(updatedComment, specRoot)
          }

          vscode.window.showInformationMessage(
            `Comment anchor moved to Line ${lineNumber + 1}, Column ${columnNumber}`
          )
        } catch (e) {
          vscode.window.showErrorMessage(`Failed to update position: ${e.message}`)
        }
      } else {
        // Called from the Command Palette (no comment): check the positions of all comments
        await validateCommentPositions(commentMgr, decorationMgr, config)
      }
    }),

    vscode.commands.registerCommand('specpress.handleCommentClick', async (uri, lineNum) => {
      await handleCommentClick(commentDetailViewProvider, commentTreeProvider, treeView, uri, lineNum)
    }),

    vscode.commands.registerCommand('specpress.refreshCommentTree', () => {
      commentTreeProvider.refresh()
      const editor = vscode.window.activeTextEditor
      if (editor) decorationMgr.updateDecorations(editor, config)
    }),

    vscode.commands.registerCommand('specpress.expandAllComments', async () => {
      const fileItems = await commentTreeProvider.getFileItems()
      for (const fileItem of fileItems) {
        await treeView.reveal(fileItem, { expand: true })
      }
    }),

    vscode.commands.registerCommand('specpress.expandCurrentFile', async () => {
      const editor = vscode.window.activeTextEditor
      if (!editor) return

      const filePath = editor.document.uri.fsPath
      if (!config.isInsideSpecRoot(filePath)) return

      const specRoot = config.getSpecRootForFile(filePath)
      const relativeUri = path.relative(specRoot, filePath).replace(/\\/g, '/')

      const fileItems = await commentTreeProvider.getFileItems()

      // Collapse all items first
      for (const fileItem of fileItems) {
        try {
          await treeView.reveal(fileItem, { expand: false })
        } catch (e) {
          // Ignore errors
        }
      }

      // Small delay to ensure collapse completes
      await new Promise(resolve => setTimeout(resolve, 100))

      // Then expand only the current file (without expanding child comments)
      for (const fileItem of fileItems) {
        if (fileItem.comment.fileUri === relativeUri && fileItem.comment.specRoot === specRoot) {
          await treeView.reveal(fileItem, { expand: 1, select: true })
          break
        }
      }
    }),

    vscode.commands.registerCommand('specpress.jumpToComment', async (comment, specRoot) => {
      const filePath = path.isAbsolute(comment.fileUri)
        ? comment.fileUri
        : path.join(specRoot, comment.fileUri)

      try {
        const doc = await vscode.workspace.openTextDocument(filePath)
        const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One)
        const col = comment.columnNumber !== undefined ? comment.columnNumber : 0
        const pos = new vscode.Position(comment.lineNumber, col)
        editor.selection = new vscode.Selection(pos, pos)
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter)

        // Show comment details in sidebar
        commentDetailViewProvider.showComment(comment, specRoot)

        // Select in tree (which will handle expansion)
        await selectCommentInTree(commentTreeProvider, treeView, comment, specRoot)
      } catch (e) {
        vscode.window.showErrorMessage(`Failed to open file: ${e.message}`)
      }
    }),

    vscode.commands.registerCommand('specpress.showCommentFromHover', async (commentId, specRoot) => {
      // Arguments come from a command link in the hover: a comment file of a spec root
      if (typeof commentId !== 'string' || path.basename(commentId) !== commentId
        || !config.resolveSpecRoots().some(r => path.resolve(r) === path.resolve(String(specRoot || '')))) return
      // Find the comment by ID
      const commentFolder = commentMgr.getCommentFolder(specRoot)
      const commentPath = path.join(commentFolder, commentId)

      if (!fs.existsSync(commentPath)) {
        vscode.window.showErrorMessage('Comment not found')
        return
      }

      try {
        const content = fs.readFileSync(commentPath, 'utf8')
        const comment = JSON.parse(content)

        // Show in sidebar and select in tree
        await showCommentInSidebar(comment, specRoot, commentDetailViewProvider, commentTreeProvider, treeView)
      } catch (e) {
        vscode.window.showErrorMessage(`Failed to load comment: ${e.message}`)
      }
    }),
  )
}

module.exports = { setupComments }
