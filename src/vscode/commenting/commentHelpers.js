const vscode = require('vscode')

/**
 * Shared helper functions for comment operations
 */

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Finds and selects a comment in the tree view. A reply is revealed below its expanded
 * parent; a comment with replies is expanded. The tree does not refresh meanwhile, so
 * that the expansion state is kept.
 * @returns {Promise<boolean>} Whether the comment was found.
 */
async function selectCommentInTree(treeProvider, treeView, comment, specRoot) {
  treeProvider.suppressRefresh = true
  try {
    await delay(100)
    const rootItems = await treeProvider.getChildren()
    for (const fileItem of rootItems) {
      if (fileItem.comment.fileUri !== comment.fileUri || fileItem.comment.specRoot !== specRoot) continue
      await treeView.reveal(fileItem, { expand: true, select: false, focus: false })
      await delay(50)
      const commentItems = await treeProvider.getChildren(fileItem)

      if (comment.replyTo) {
        const parentItem = commentItems.find(item => item.comment.commentId === comment.replyTo)
        if (!parentItem) continue
        await treeView.reveal(parentItem, { expand: true, select: false, focus: false })
        await delay(150)
        const replyItems = await treeProvider.getChildren(parentItem)
        const replyItem = replyItems.find(item => item.comment.commentId === comment.commentId)
        if (replyItem) {
          await treeView.reveal(replyItem, { select: true, focus: true })
          return true
        }
        continue
      }

      const commentItem = commentItems.find(item => item.comment.commentId === comment.commentId)
      if (commentItem) {
        const hasReplies = treeProvider.hasReplies && treeProvider.hasReplies(comment.commentId, specRoot)
        await treeView.reveal(commentItem, { expand: hasReplies ? 3 : false, select: true, focus: true })
        return true
      }
    }
    return false
  } catch (e) {
    console.error('Failed to select comment in tree:', e)
    return false
  } finally {
    await delay(200)
    treeProvider.suppressRefresh = false
  }
}
/**
 * Show comment in sidebar and select in tree
 */
async function showCommentInSidebar(comment, specRoot, commentDetailViewProvider, commentTreeProvider, treeView) {
  await vscode.commands.executeCommand('specpressComments.focus')
  commentDetailViewProvider.showComment(comment, specRoot)
  await selectCommentInTree(commentTreeProvider, treeView, comment, specRoot)
}

module.exports = {
  selectCommentInTree,
  showCommentInSidebar
}
