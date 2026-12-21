/*
 * Comment detail view (side bar): resolve, reply, set anchor, edit and delete buttons, messages to the extension.
 * Runs in the webview; commentDetailViewProvider.js getCommentHtml() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

    const vscode = acquireVsCodeApi();

    // Buttons carry their action and comment in data attributes (no inline handlers: CSP)
    document.addEventListener('click', function(e) {
      const b = e.target.closest('button[data-action]');
      if (!b) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'resolve': resolveComment(id, b.dataset.resolved === 'true'); break;
        case 'reply': replyToComment(id); break;
        case 'setAnchor': setAnchor(id); break;
        case 'openJson': openJson(id); break;
        case 'delete': deleteComment(id); break;
      }
    });
    let editingCommentId = null;
    let originalText = '';
    
    // Attach double-click listeners after DOM is loaded
    document.addEventListener('DOMContentLoaded', function() {
      const contentDivs = document.querySelectorAll('.comment-content');
      contentDivs.forEach(function(div) {
        div.addEventListener('dblclick', function() {
          const commentId = div.id.replace('content-', '');
          startEdit(commentId);
        });
      });
    });
    
    function blockOf(commentId) {
      return Array.from(document.querySelectorAll('[data-comment-id]')).find(function(el) { return el.dataset.commentId === commentId; });
    }

    function resolveComment(commentId, resolved) {
      vscode.postMessage({ type: 'resolve', commentId, resolved });
    }
    
    function replyToComment(commentId) {
      vscode.postMessage({ type: 'reply', parentCommentId: commentId });
    }
    
    function setAnchor(commentId) {
      vscode.postMessage({ type: 'setAnchor', commentId });
    }
    
    function openJson(commentId) {
      vscode.postMessage({ type: 'openJson', commentId });
    }
    
    function deleteComment(commentId) {
      vscode.postMessage({ type: 'delete', commentId });
    }
    
    function startEdit(commentId) {
      if (editingCommentId) return; // Already editing another comment
      
      editingCommentId = commentId;
      const contentDiv = document.getElementById('content-' + commentId);
      const buttonsDiv = document.getElementById('buttons-' + commentId);
      const block = blockOf(commentId);
      
      // Store original HTML for restoration
      block.setAttribute('data-rendered-html', contentDiv.innerHTML);
      block.setAttribute('data-buttons-html', buttonsDiv.innerHTML);
      
      // Get original text from the block's data attribute
      originalText = block.getAttribute('data-original-text');
      
      // Replace content with toolbar + textarea
      contentDiv.className = 'comment-content editing';
      contentDiv.innerHTML = '';
      
      // Create toolbar
      const toolbar = document.createElement('div');
      toolbar.className = 'edit-toolbar';
      const BT = String.fromCharCode(96);
      [['B', '**', '**'], ['I', '*', '*'], ['Code', BT, BT], ['\n', '\n', '']].forEach(function(item) {
        const btn = document.createElement('button');
        btn.className = 'toolbar-btn';
        btn.textContent = item[0];
        btn.title = item[0] === 'B' ? 'Bold' : item[0] === 'I' ? 'Italic' : item[0] === 'Code' ? 'Inline code' : 'Line break';
        btn.dataset.before = item[1];
        btn.dataset.after = item[2];
        toolbar.appendChild(btn);
      });
      contentDiv.appendChild(toolbar);
      
      // Create textarea
      const textarea = document.createElement('textarea');
      textarea.className = 'edit-textarea';
      textarea.id = 'edit-textarea-' + commentId;
      textarea.value = originalText;
      contentDiv.appendChild(textarea);
      
      // Attach toolbar button handlers
      toolbar.querySelectorAll('.toolbar-btn').forEach(function(btn) {
        btn.addEventListener('mousedown', function(e) {
          e.preventDefault();
          insertAround(textarea, btn.dataset.before, btn.dataset.after);
        });
      });
      
      // Replace buttons with edit controls
      const saveBtn = document.createElement('button');
      saveBtn.className = 'primary';
      saveBtn.textContent = '✔ Save';
      saveBtn.onclick = function() { saveEdit(commentId); };
      
      const cancelBtn = document.createElement('button');
      cancelBtn.textContent = '✖ Cancel';
      cancelBtn.onclick = function() { cancelEdit(commentId); };
      
      const editButtonsDiv = document.createElement('div');
      editButtonsDiv.className = 'edit-buttons';
      editButtonsDiv.appendChild(saveBtn);
      editButtonsDiv.appendChild(cancelBtn);
      
      buttonsDiv.innerHTML = '';
      buttonsDiv.appendChild(editButtonsDiv);
      
      // Focus textarea
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
    
    function insertAround(textarea, before, after) {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = textarea.value;
      const selected = text.substring(start, end);
      textarea.value = text.substring(0, start) + before + selected + after + text.substring(end);
      textarea.selectionStart = start + before.length;
      textarea.selectionEnd = start + before.length + selected.length;
      textarea.focus();
    }
    
    function saveEdit(commentId) {
      const textarea = document.getElementById('edit-textarea-' + commentId);
      if (!textarea) {
        console.error('Textarea not found for comment:', commentId);
        restoreView(commentId);
        return;
      }
      const newText = textarea.value;
      editingCommentId = null;
      vscode.postMessage({ type: 'saveEdit', commentId, newText });
    }
    
    function cancelEdit(commentId) {
      editingCommentId = null;
      restoreView(commentId);
    }
    
    function restoreView(commentId) {
      const contentDiv = document.getElementById('content-' + commentId);
      const buttonsDiv = document.getElementById('buttons-' + commentId);
      const block = blockOf(commentId);
      
      if (!contentDiv || !buttonsDiv || !block) return;
      
      // Restore original content
      contentDiv.className = 'comment-content';
      contentDiv.innerHTML = block.getAttribute('data-rendered-html');
      
      // Restore original buttons
      buttonsDiv.innerHTML = block.getAttribute('data-buttons-html');
    }
  