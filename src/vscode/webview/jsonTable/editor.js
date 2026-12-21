/*
 * JsonTable editor (custom editor for JsonTable .json files): table editing, rows/columns, messages to the extension.
 * Runs in the webview; jsonTableEditor.js getHtml() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

const vscode = acquireVsCodeApi();
const menu = document.getElementById('contextMenu');

const BT = String.fromCharCode(96);

// ── Cell editing (delegated) ──────────────────────────────────
document.querySelector('table').addEventListener('dblclick', (e) => {
  const td = e.target.closest('.cell');
  if (td) startEdit(td);
});

function startEdit(td) {
  if (td.classList.contains('editing')) return;
  const row = parseInt(td.dataset.row);
  const key = td.dataset.key;
  const raw = td.dataset.absent === 'true' ? '' : td.dataset.raw;
  td.classList.add('editing');
  vscode.postMessage({ type: 'editStart' });
  const originalHtml = td.innerHTML;
  td.innerHTML = '';

  const container = document.createElement('div');
  container.className = 'edit-container';

  const toolbar = document.createElement('div');
  toolbar.className = 'edit-toolbar';
  [['B', '**', '**'], ['I', '*', '*'], ['Code', BT, BT], ['\n', '\n', '']].forEach(([label, before, after]) => {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.title = label === 'B' ? 'Bold' : label === 'I' ? 'Italic' : label === 'Code' ? 'Inline code' : 'Line break';
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      insertAround(textarea, before, after);
    });
    toolbar.appendChild(btn);
  });

  const commitBtn = document.createElement('button');
  commitBtn.textContent = '✓ Save';
  commitBtn.title = 'Save (Ctrl+Enter)';
  commitBtn.style.marginLeft = '8px';
  commitBtn.style.color = 'var(--vscode-terminal-ansiGreen, #0a0)';
  commitBtn.addEventListener('mousedown', (e) => { e.preventDefault(); doCommit(); });
  toolbar.appendChild(commitBtn);

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '✗ Cancel';
  cancelBtn.title = 'Cancel';
  cancelBtn.style.color = 'var(--vscode-errorForeground, #c00)';
  cancelBtn.addEventListener('mousedown', (e) => { e.preventDefault(); doCancel(); });
  toolbar.appendChild(cancelBtn);

  container.appendChild(toolbar);

  const textarea = document.createElement('textarea');
  textarea.value = raw;
  container.appendChild(textarea);
  td.appendChild(container);
  textarea.focus();

  function doCommit() {
    if (!td.classList.contains('editing')) return;
    const newValue = textarea.value;
    td.classList.remove('editing');
    // Update DOM directly
    td.dataset.raw = newValue;
    td.dataset.absent = 'false';
    td.className = 'cell';
    td.innerHTML = renderCellInline(newValue);
    // Save to file and signal edit end
    vscode.postMessage({ type: 'editEnd' });
    vscode.postMessage({ type: 'updateCell', row, key, value: newValue });
  }
  function doCancel() {
    if (!td.classList.contains('editing')) return;
    td.classList.remove('editing');
    td.innerHTML = originalHtml;
    vscode.postMessage({ type: 'editEnd' });
  }
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); doCommit(); }
  });
}

function renderCellInline(str) {
  if (str === '') return '&nbsp;';
  if (str === '^') return '<span class="merge-marker">↑ merge above</span>';
  if (str === '<') return '<span class="merge-marker">← merge left</span>';
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\\n/g, '<br>')
    .replace(/\n/g, '<br>');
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

// ── Toolbar ───────────────────────────────────────────────────
document.getElementById('addRow').addEventListener('click', () => {
  vscode.postMessage({ type: 'addRow' });
});
document.getElementById('addCol').addEventListener('click', () => {
  vscode.postMessage({ type: 'addColumn' });
});

// Delete buttons + alignment (delegated)
document.querySelector('table').addEventListener('click', (e) => {
  const rowBtn = e.target.closest('.delete-row-btn');
  if (rowBtn) return vscode.postMessage({ type: 'deleteRow', row: parseInt(rowBtn.dataset.row) });
  const colBtn = e.target.closest('.delete-col-btn');
  if (colBtn) return vscode.postMessage({ type: 'deleteColumn', key: colBtn.dataset.key });
});
document.querySelector('table').addEventListener('change', (e) => {
  const sel = e.target.closest('.align-select');
  if (sel) vscode.postMessage({ type: 'updateColumnAlign', key: sel.dataset.key, align: sel.value });
  const moa = e.target.closest('.moa-select');
  if (moa) vscode.postMessage({ type: 'updateColumn', oldKey: moa.dataset.key, mergeOnAbsence: moa.value });
});

// Double-click column header to edit name/key
document.querySelector('thead').addEventListener('dblclick', (e) => {
  const th = e.target.closest('th[data-key]');
  if (!th || e.target.closest('select') || e.target.closest('button')) return;
  const oldKey = th.dataset.key;
  const oldName = th.dataset.name;
  vscode.postMessage({ type: 'editStart' });
  th.innerHTML = '';
  const form = document.createElement('div');
  form.className = 'edit-container';
  form.innerHTML = '<label style="font-size:10px">Name:</label>' +
    '<input type="text" class="col-edit-input" value="' + oldName.replace(/"/g,'&quot;') + '" placeholder="Column name">' +
    '<label style="font-size:10px;margin-top:4px">Key:</label>' +
    '<input type="text" class="col-edit-input" value="' + oldKey.replace(/"/g,'&quot;') + '" placeholder="Column key">';
  const toolbar = document.createElement('div');
  toolbar.className = 'edit-toolbar';
  const saveBtn = document.createElement('button');
  saveBtn.textContent = '✓ Save';
  saveBtn.style.color = 'var(--vscode-terminal-ansiGreen, #0a0)';
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '✗ Cancel';
  cancelBtn.style.color = 'var(--vscode-errorForeground, #c00)';
  toolbar.appendChild(saveBtn);
  toolbar.appendChild(cancelBtn);
  form.appendChild(toolbar);
  th.appendChild(form);
  const inputs = form.querySelectorAll('input');
  inputs[0].focus();
  saveBtn.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    vscode.postMessage({ type: 'editEnd' });
    vscode.postMessage({ type: 'updateColumn', oldKey, name: inputs[0].value, newKey: inputs[1].value });
  });
  cancelBtn.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    vscode.postMessage({ type: 'editEnd' });
  });
});

// ── Context menu ──────────────────────────────────────────────
document.addEventListener('contextmenu', (e) => {
  const td = e.target.closest('.cell');
  const th = e.target.closest('th[data-col]');
  const tr = e.target.closest('tr[data-row]');
  if (!td && !th && !tr) { hideMenu(); return; }
  e.preventDefault();

  const items = [];
  if (td) {
    const row = parseInt(td.dataset.row);
    const key = td.dataset.key;
    const col = parseInt(td.dataset.col);
    const hasRowspan = td.hasAttribute('rowspan') && parseInt(td.getAttribute('rowspan')) > 1;
    const hasColspan = td.hasAttribute('colspan') && parseInt(td.getAttribute('colspan')) > 1;
    items.push({ label: 'Edit cell', action: () => startEdit(td) });
    items.push({ separator: true });
    // Merge: set the next row's/column's cell to ^ or <
    items.push({ label: 'Merge cell below (↓)', action: () => {
      const targetRow = row + (hasRowspan ? parseInt(td.getAttribute('rowspan')) : 1);
      vscode.postMessage({ type: 'mergeCells', row: targetRow, key, direction: 'above' });
    }});
    items.push({ label: 'Merge cell right (→)', action: () => {
      const cols = document.querySelectorAll('th[data-col]');
      const targetCol = col + (hasColspan ? parseInt(td.getAttribute('colspan')) : 1);
      if (targetCol < cols.length) {
        const targetKey = cols[targetCol].dataset.key;
        vscode.postMessage({ type: 'mergeCells', row, key: targetKey, direction: 'left' });
      }
    }});
    if (hasRowspan || hasColspan) {
      items.push({ label: 'Unmerge (remove last span)', action: () => {
        // Find the last ^ or < that points to this cell
        if (hasRowspan) {
          const lastRow = row + parseInt(td.getAttribute('rowspan')) - 1;
          vscode.postMessage({ type: 'unmergeCells', row: lastRow, key });
        } else {
          const cols = document.querySelectorAll('th[data-col]');
          const lastCol = col + parseInt(td.getAttribute('colspan')) - 1;
          if (lastCol < cols.length) vscode.postMessage({ type: 'unmergeCells', row, key: cols[lastCol].dataset.key });
        }
      }});
    }
    items.push({ separator: true });
    items.push({ label: 'Insert row above', action: () => vscode.postMessage({ type: 'addRow', after: row - 1 }) });
    items.push({ label: 'Insert row below', action: () => vscode.postMessage({ type: 'addRow', after: row }) });
    items.push({ label: 'Delete row', action: () => vscode.postMessage({ type: 'deleteRow', row }) });
    items.push({ separator: true });
    items.push({ label: 'Insert column after', action: () => vscode.postMessage({ type: 'addColumn', after: col }) });
    items.push({ label: 'Delete column', action: () => vscode.postMessage({ type: 'deleteColumn', key }) });
  } else if (tr) {
    const row = parseInt(tr.dataset.row);
    items.push({ label: 'Insert row above', action: () => vscode.postMessage({ type: 'addRow', after: row - 1 }) });
    items.push({ label: 'Insert row below', action: () => vscode.postMessage({ type: 'addRow', after: row }) });
    items.push({ label: 'Delete row', action: () => vscode.postMessage({ type: 'deleteRow', row }) });
  }
  showMenu(e.clientX, e.clientY, items);
});

function showMenu(x, y, items) {
  menu.innerHTML = '';
  items.forEach(item => {
    if (item.separator) {
      const sep = document.createElement('div');
      sep.className = 'separator';
      menu.appendChild(sep);
    } else {
      const div = document.createElement('div');
      div.textContent = item.label;
      div.addEventListener('click', () => { hideMenu(); item.action(); });
      menu.appendChild(div);
    }
  });
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.display = 'block';
}

function hideMenu() { menu.style.display = 'none'; }
document.addEventListener('click', hideMenu);

// ── Drag & drop rows ─────────────────────────────────────────
let dragRow = null;
document.querySelectorAll('tbody tr[draggable]').forEach(tr => {
  tr.addEventListener('dragstart', (e) => {
    dragRow = parseInt(tr.dataset.row);
    e.dataTransfer.effectAllowed = 'move';
    tr.style.opacity = '0.4';
  });
  tr.addEventListener('dragend', () => { tr.style.opacity = '1'; dragRow = null; clearDragStyles(); });
  tr.addEventListener('dragover', (e) => {
    e.preventDefault();
    clearDragStyles();
    tr.classList.add('drag-over');
  });
  tr.addEventListener('drop', (e) => {
    e.preventDefault();
    const to = parseInt(tr.dataset.row);
    if (dragRow !== null && dragRow !== to) {
      vscode.postMessage({ type: 'moveRow', from: dragRow, to });
    }
    clearDragStyles();
  });
});

// ── Drag & drop columns ──────────────────────────────────────
let dragCol = null;
document.querySelectorAll('th[draggable]').forEach(th => {
  th.addEventListener('dragstart', (e) => {
    dragCol = parseInt(th.dataset.col);
    e.dataTransfer.effectAllowed = 'move';
    th.style.opacity = '0.4';
  });
  th.addEventListener('dragend', () => { th.style.opacity = '1'; dragCol = null; clearDragStyles(); });
  th.addEventListener('dragover', (e) => {
    e.preventDefault();
    clearDragStyles();
    th.classList.add('drag-over');
  });
  th.addEventListener('drop', (e) => {
    e.preventDefault();
    const to = parseInt(th.dataset.col);
    if (dragCol !== null && dragCol !== to) {
      vscode.postMessage({ type: 'moveColumn', from: dragCol, to });
    }
    clearDragStyles();
  });
});

function clearDragStyles() {
  document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
}
