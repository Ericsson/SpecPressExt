const vscode = require('vscode')
const { NONCE, withCsp, webviewAsset } = require('./webviewUtils')
const path = require('path')
const fs = require('fs')
const MarkdownIt = require('markdown-it')
const texmath = require('markdown-it-texmath')
const katex = require('katex')
const { buildSpanMap, normalizeJsonTable, preprocessLatex, useSpecPressMarkdown } = require('../../lib')

/**
 * Custom editor provider for JsonTable files.
 *
 * Renders a WYSIWYG table view in a webview. Cells display rendered markdown
 * by default. Double-clicking a cell opens an inline editor for the raw
 * markdown content. Supports row/column management, cell merging, and
 * a rich text toolbar.
 */
const ALIGNMENTS = new Set(['left', 'center', 'right'])

/** A column key that can be used as a property name of the row objects */
function isSafeKey(key) {
  return typeof key === 'string' && key !== '' && !['__proto__', 'constructor', 'prototype'].includes(key)
}

class JsonTableEditorProvider {
  static viewType = 'specpress.jsonTableEditor'

  constructor(context) {
    this.context = context
    // No raw HTML: cell content comes from the JSON file (line breaks: see renderCell)
    this.md = new MarkdownIt({ html: false })
    const katexEngine = {
      renderToString: (latex, opts) => katex.renderToString(preprocessLatex(latex, opts && opts.displayMode), opts)
    }
    this.md.use(texmath, { engine: katexEngine, delimiters: 'dollars' })
    // Same syntax as the preview and exports: ^sup^, ~sub~, straight quotes
    useSpecPressMarkdown(this.md)
  }

  async resolveCustomTextEditor(document, webviewPanel) {
    webviewPanel.webview.options = { enableScripts: true }

    const updateWebview = () => {
      try {
        const data = JSON.parse(document.getText())
        webviewPanel.webview.html = withCsp(this.getHtml(data), webviewPanel.webview)
      } catch (e) {
        webviewPanel.webview.html = withCsp(this.getErrorHtml(e.message), webviewPanel.webview)
      }
    }

    // Rebuild on document changes, but not while a cell is being edited
    let isEditing = false
    const changeSubscription = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document.uri.toString() === document.uri.toString() && !isEditing) {
        updateWebview()
      }
    })
    webviewPanel.onDidDispose(() => changeSubscription.dispose())

    webviewPanel.webview.onDidReceiveMessage(async msg => {
      if (msg.type === 'editStart') { isEditing = true; return }
      if (msg.type === 'editEnd') { isEditing = false }
      await this.handleMessage(document, msg)
      if (!isEditing) updateWebview()
    })
    updateWebview()
  }

  // ── Message handling ────────────────────────────────────────────

  async handleMessage(document, msg) {
    // Messages come from the webview: integer indices, column keys that are safe property names
    if (!msg || typeof msg !== 'object') return
    for (const k of ['row', 'from', 'to', 'after']) {
      if (msg[k] !== undefined && !Number.isInteger(msg[k])) return
    }
    for (const k of ['key', 'oldKey', 'newKey']) {
      if (msg[k] !== undefined && !isSafeKey(msg[k])) return
    }
    if (msg.align !== undefined && !ALIGNMENTS.has(msg.align)) return
    const handlers = {
      updateCell: () => this.editData(document, data => {
        if (msg.value === '' || msg.value === undefined) delete data.rows[msg.row][msg.key]
        else data.rows[msg.row][msg.key] = msg.value
      }),
      addRow: () => this.editData(document, data => {
        data.rows.splice(msg.after !== undefined ? msg.after + 1 : data.rows.length, 0, {})
      }),
      deleteRow: () => this.editData(document, data => {
        data.rows.splice(msg.row, 1)
      }),
      moveRow: () => this.editData(document, data => {
        const [row] = data.rows.splice(msg.from, 1)
        data.rows.splice(msg.to, 0, row)
      }),
      addColumn: () => this.promptAddColumn(document, msg.after),
      deleteColumn: () => this.editData(document, data => {
        data.columns = data.columns.filter(c => c.key !== msg.key)
        if (data.rows) data.rows.forEach(row => { delete row[msg.key] })
      }),
      moveColumn: () => this.editData(document, data => {
        const [col] = data.columns.splice(msg.from, 1)
        data.columns.splice(msg.to, 0, col)
      }),
      mergeCells: () => this.editData(document, data => {
        data.rows[msg.row][msg.key] = msg.direction === 'above' ? '^' : '<'
      }),
      unmergeCells: () => this.editData(document, data => {
        delete data.rows[msg.row][msg.key]
      }),
      updateColumnAlign: () => this.editData(document, data => {
        const col = data.columns.find(c => c.key === msg.key)
        if (col) col.align = msg.align
      }),
      updateColumn: () => this.editData(document, data => {
        const col = data.columns.find(c => c.key === msg.oldKey)
        if (!col) return
        // Update key in all rows if key changed
        if (msg.newKey && msg.newKey !== msg.oldKey) {
          if (data.rows) {
            data.rows.forEach(row => {
              if (msg.oldKey in row) {
                row[msg.newKey] = row[msg.oldKey]
                delete row[msg.oldKey]
              }
            })
          }
          col.key = msg.newKey
        }
        if (msg.name !== undefined) col.name = msg.name
        if (msg.mergeOnAbsence !== undefined) {
          if (msg.mergeOnAbsence === 'no') delete col.mergeOnAbsence
          else col.mergeOnAbsence = msg.mergeOnAbsence
        }
      }),
    }
    if (handlers[msg.type]) await handlers[msg.type]()
  }

  // ── Data editing helpers ────────────────────────────────────────

  async editData(document, mutator) {
    try {
      const data = JSON.parse(document.getText())
      if (!data.rows) data.rows = []
      if (!data.columns) data.columns = []
      mutator(data)
      const edit = new vscode.WorkspaceEdit()
      edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0),
        JSON.stringify(data, null, 4) + '\n')
      await vscode.workspace.applyEdit(edit)
      await document.save()
    } catch (e) { /* ignore */ }
  }

  async promptAddColumn(document, afterIndex) {
    const key = await vscode.window.showInputBox({
      prompt: 'Column key (used in row objects)',
      validateInput: (v) => (!v || isSafeKey(v)) ? null : 'This name cannot be used as a column key',
    })
    if (!key || !isSafeKey(key)) return
    const name = await vscode.window.showInputBox({ prompt: 'Column header name', value: key })
    if (name === undefined) return
    await this.editData(document, data => {
      const idx = afterIndex !== undefined ? afterIndex + 1 : data.columns.length
      data.columns.splice(idx, 0, { key, name: name || key })
    })
  }

  // ── Rendering ───────────────────────────────────────────────────

  renderCell(value) {
    if (value === null || value === undefined) return '<span class="empty">(empty)</span>'
    const str = String(value)
    if (str === '') return '&nbsp;'
    if (str === '^') return '<span class="merge-marker">↑ merge above</span>'
    if (str === '<') return '<span class="merge-marker">← merge left</span>'
    return str.split('\n').map(line => this.md.renderInline(line)).join('<br>')
  }

  escapeAttr(str) {
    return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }

  getHtml(data) {
    const columns = data.columns || []
    const rows = data.rows || []
    const katexCss = fs.readFileSync(require.resolve('katex/dist/katex.min.css'), 'utf8')
    const specCss = fs.readFileSync(require.resolve('../../lib/css/3gpp.css'), 'utf8')

    const headerCells = columns.map((col, c) => {
      const moa = col.mergeOnAbsence || 'no'
      return `<th data-col="${c}" data-key="${this.escapeAttr(col.key || '')}" data-name="${this.escapeAttr(col.name || '')}" data-moa="${this.escapeAttr(moa)}" draggable="true">
        <div class="col-header">
          <span class="col-name">${this.escapeAttr(col.name || col.key || '')}</span>
          <span class="col-key">${this.escapeAttr(col.key || '')}</span>
          <div class="col-actions">
            <select class="align-select" data-key="${this.escapeAttr(col.key || '')}" title="Alignment">
              <option value="left"${col.align === 'left' || !col.align ? ' selected' : ''}>Left</option>
              <option value="center"${col.align === 'center' ? ' selected' : ''}>Center</option>
              <option value="right"${col.align === 'right' ? ' selected' : ''}>Right</option>
            </select>
            <select class="moa-select" data-key="${this.escapeAttr(col.key || '')}" title="Merge on absence">
              <option value="no"${moa === 'no' ? ' selected' : ''}>No merge</option>
              <option value="above"${moa === 'above' ? ' selected' : ''}>Merge \u2191</option>
              <option value="left"${moa === 'left' ? ' selected' : ''}>Merge \u2190</option>
            </select>
            <button class="icon-btn delete-col-btn" data-key="${this.escapeAttr(col.key || '')}" title="Delete column">×</button>
          </div>
        </div>
      </th>`
    }).join('')

    // Normalize and build span map for merged cell rendering
    const normalized = normalizeJsonTable({ columns, rows })
    const normRows = normalized.rows || []
    const colCount = columns.length
    const spanMap = normRows.length > 0 ? buildSpanMap(normRows, normRows.length, colCount) : []

    const bodyRows = rows.map((row, r) => {
      const cells = columns.map((col, c) => {
        const span = spanMap[r] ? spanMap[r][c] : null
        if (span && span.skip) return '' // skip cells consumed by a span
        const val = row[col.key]
        const raw = val !== undefined ? String(val) : ''
        const rendered = this.renderCell(val)
        const absent = val === undefined ? ' absent' : ''
        const align = ALIGNMENTS.has(col.align) ? col.align : 'left'
        const rowspanAttr = span && span.rowspan > 1 ? ` rowspan="${span.rowspan}"` : ''
        const colspanAttr = span && span.colspan > 1 ? ` colspan="${span.colspan}"` : ''
        return `<td class="cell${absent}" style="text-align:${align}"${rowspanAttr}${colspanAttr} data-row="${r}" data-col="${c}" data-key="${this.escapeAttr(col.key || '')}" data-raw="${this.escapeAttr(raw)}" data-absent="${val === undefined}">${rendered}</td>`
      }).join('')
      return `<tr data-row="${r}" draggable="true">${cells}<td class="row-actions">
        <button class="icon-btn delete-row-btn" data-row="${r}" title="Delete row">×</button>
      </td></tr>`
    }).join('')

    return `<!DOCTYPE html>
<html><head>
<style>${katexCss}</style>
<style>${specCss}</style>
<style>${webviewAsset('jsonTable/editor.css')}</style>
</head><body>
  <div class="toolbar">
    <button id="addRow">+ Row</button>
    <button id="addCol">+ Column</button>
  </div>
  <table>
    <thead><tr>${headerCells}<th class="row-actions"></th></tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
  <div id="contextMenu" class="context-menu" style="display:none;"></div>
<script nonce="${NONCE}">${webviewAsset('jsonTable/editor.js')}</script>
</body></html>`
  }

  getErrorHtml(message) {
    return `<!DOCTYPE html>
<html><body style="font-family: var(--vscode-font-family); padding: 20px; color: var(--vscode-foreground); background: var(--vscode-editor-background);">
  <h3 style="color: var(--vscode-errorForeground);">Invalid JsonTable</h3>
  <p>${this.escapeAttr(message)}</p>
  <p>Fix the JSON in the text editor and this view will update automatically.</p>
</body></html>`
  }

  /**
   * Opens a JSON file in the JsonTable editor after validating it has a columns array.
   *
   * @param {Object} vscode - The vscode module.
   * @param {Object} uri - File URI, or null to use the active editor.
   */
  static async openEditor(vscode, uri) {
    const fileUri = uri || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri)
    if (!fileUri) {
      vscode.window.showErrorMessage('No JSON file selected.')
      return
    }
    try {
      const content = require('fs').readFileSync(fileUri.fsPath, 'utf8')
      const data = JSON.parse(content)
      if (!data.columns || !Array.isArray(data.columns)) {
        vscode.window.showWarningMessage('This file does not appear to be a JsonTable (no "columns" array found).')
        return
      }
      await vscode.commands.executeCommand('vscode.openWith', fileUri, JsonTableEditorProvider.viewType)
    } catch (e) {
      vscode.window.showErrorMessage(`Cannot open as JsonTable: ${e.message}`)
    }
  }

  /**
   * Creates a new JsonTable file from a [JsonTable](*.json) link in a markdown file
   * and opens it in the editor. If the file already exists, opens it directly.
   *
   * @param {Object} vscode - The vscode module.
   */
  static async openOrCreate(vscode) {
    const editor = vscode.window.activeTextEditor
    if (!editor || editor.document.languageId !== 'markdown') {
      vscode.window.showErrorMessage('Place the cursor on a [JsonTable](*.json) link in a markdown file.')
      return
    }
    const line = editor.document.lineAt(editor.selection.active.line).text
    const match = line.match(/\[JsonTable\]\(([^)]+\.json)\)/)
    if (!match) {
      vscode.window.showErrorMessage('No [JsonTable](*.json) link found on the current line.')
      return
    }
    const jsonRelPath = match[1]
    const mdDir = path.dirname(editor.document.uri.fsPath)
    const jsonPath = path.isAbsolute(jsonRelPath) ? jsonRelPath : path.join(mdDir, jsonRelPath)
    const jsonUri = vscode.Uri.file(jsonPath)

    if (!fs.existsSync(jsonPath)) {
      const dir = path.dirname(jsonPath)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      const template = {
        columns: [
          { key: 'col1', name: 'Column 1' },
          { key: 'col2', name: 'Column 2' }
        ],
        rows: [
          { col1: '', col2: '' }
        ]
      }
      fs.writeFileSync(jsonPath, JSON.stringify(template, null, 4) + '\n')
      vscode.window.showInformationMessage(`Created new JsonTable: ${jsonRelPath}`)
    }

    await vscode.commands.executeCommand('vscode.openWith', jsonUri, JsonTableEditorProvider.viewType)
  }
}

module.exports = { JsonTableEditorProvider }
