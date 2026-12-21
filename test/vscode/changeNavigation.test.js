const assert = require('assert')
const Module = require('module')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
    passed++
  } catch (e) {
    console.log(`  ✗ ${name}`)
    console.log(`    ${e.message}`)
    failed++
  }
}

// ── Mock vscode ──
const statusMessages = []
const vscodeMock = {
  window: { setStatusBarMessage: (msg) => statusMessages.push(msg) },
  commands: { executeCommand: () => {} },
  Uri: { file: (p) => ({ fsPath: p }) },
}
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscodeMock }

// changeSeek stub: the next file with changes outside the window (null: unknown)
let seekResult = null
const seekPath = require.resolve('../../src/vscode/changeSeek')
require.cache[seekPath] = { id: seekPath, filename: seekPath, loaded: true, exports: { nextChangedFileIndex: () => seekResult } }

const { PreviewManager } = require('../../src/vscode/previewManager')

// ── Helpers ──

/** PreviewManager with a fake panel; returns the manager, its state and the posted messages. */
function setup(stateOverrides = {}) {
  const posted = []
  let onMessage = null
  const state = {
    panel: {
      webview: {
        postMessage: (m) => posted.push(m),
        onDidReceiveMessage: (fn) => { onMessage = fn }
      }
    },
    isMultiFilePreview: false,
    currentEditor: { document: { uri: { fsPath: '/spec/a.md' } } },
    contextFiles: ['/spec/a.md', '/spec/b.md', '/spec/c.md', '/spec/d.md', '/spec/e.md', '/spec/f.md'],
    contextStartIdx: 0,
    contextEndIdx: 1,
    _loadingContext: false,
    ...stateOverrides
  }
  const mgr = new PreviewManager(state, {}, '/ext')
  const renders = []
  mgr.renderContextPreview = () => renders.push([state.contextStartIdx, state.contextEndIdx])
  mgr.registerMessageHandler()
  statusMessages.length = 0
  return { mgr, state, posted, renders, send: (m) => onMessage(m) }
}

console.log('tracked change navigation')

test('next/previous post a gotoChange message to the webview', () => {
  const { mgr, posted } = setup()
  mgr.gotoChange(1)
  mgr.gotoChange(-1)
  assert.deepStrictEqual(posted, [{ type: 'gotoChange', direction: 1 }, { type: 'gotoChange', direction: -1 }])
})

test('found change: status bar shows its position', () => {
  const { send } = setup()
  send({ type: 'changeNavigated', index: 3, total: 7 })
  assert.match(statusMessages[0], /change 3 of 7/)
})

test('no further change in the rendered window: the window slides and the search continues after the reload', () => {
  const { send, state, posted, renders } = setup()
  send({ type: 'noMoreChanges', direction: 1, sourceFile: '/spec/b.md', sourceLine: 4 })
  assert.deepStrictEqual(renders, [[0, 5]], 'window extended downwards')
  assert.strictEqual(state._changeSeek, 1)
  assert.deepStrictEqual(state.pendingScrollTarget, { file: '/spec/b.md', line: 4 })

  // Reload finished: preview is re-anchored, then the search is repeated
  send({ type: 'webviewReady' })
  assert.deepStrictEqual(posted.slice(-2), [
    { type: 'scrollToFile', file: '/spec/b.md', line: 4 },
    { type: 'gotoChange', direction: 1 }
  ])

  // Change found → search finished
  send({ type: 'changeNavigated', index: 1, total: 2 })
  assert.strictEqual(state._changeSeek, null)
})

test('end of the specification reached: search stops with a message', () => {
  const { send, state, renders } = setup({ contextStartIdx: 2, contextEndIdx: 5 })
  send({ type: 'noMoreChanges', direction: 1, sourceFile: '/spec/f.md', sourceLine: 0 })
  assert.deepStrictEqual(renders, [])
  assert.strictEqual(state._changeSeek, null)
  assert.match(statusMessages.pop(), /no further tracked changes below/)
})

test('searching upwards slides the window up', () => {
  const { send, renders } = setup({ contextStartIdx: 4, contextEndIdx: 5 })
  send({ type: 'noMoreChanges', direction: -1, sourceFile: '/spec/e.md', sourceLine: 0 })
  assert.deepStrictEqual(renders, [[0, 5]])
})

test('change tracking: jumps directly to the next file with changes (one render)', () => {
  const { send, state, posted, renders, mgr } = setup({ changeTrackingCommit: 'abc' })
  mgr.config = { getSpecRootForFile: () => '/spec' }
  seekResult = 4
  send({ type: 'noMoreChanges', direction: 1, sourceFile: '/spec/b.md', sourceLine: 4 })
  assert.strictEqual(renders.length, 1)
  assert.ok(state.contextStartIdx <= 3 && state.contextEndIdx >= 5, 'window around e.md')
  assert.deepStrictEqual(state.pendingScrollTarget, { file: '/spec/d.md', line: 0 }, 'search starts in the unchanged file before it')
  send({ type: 'webviewReady' })
  assert.deepStrictEqual(posted.slice(-1), [{ type: 'gotoChange', direction: 1 }])
  seekResult = null
})

test('change tracking: upwards, the search starts in the file after the target', () => {
  const { send, state, mgr } = setup({ changeTrackingCommit: 'abc', contextStartIdx: 4, contextEndIdx: 5 })
  mgr.config = { getSpecRootForFile: () => '/spec' }
  seekResult = 1
  send({ type: 'noMoreChanges', direction: -1, sourceFile: '/spec/e.md', sourceLine: 0 })
  assert.deepStrictEqual(state.pendingScrollTarget, { file: '/spec/c.md', line: 0 })
  seekResult = null
})

test('change tracking: no further file with changes: stops at once', () => {
  const { send, state, renders, mgr } = setup({ changeTrackingCommit: 'abc' })
  mgr.config = { getSpecRootForFile: () => '/spec' }
  seekResult = -1
  send({ type: 'noMoreChanges', direction: 1, sourceFile: '/spec/b.md', sourceLine: 4 })
  assert.deepStrictEqual(renders, [])
  assert.strictEqual(state._changeSeek, null)
  assert.match(statusMessages.pop(), /no further tracked changes below/)
  seekResult = null
})

test('change tracking: the next file with changes is adjacent: the window slides as before', () => {
  const { send, renders, mgr } = setup({ changeTrackingCommit: 'abc' })
  mgr.config = { getSpecRootForFile: () => '/spec' }
  seekResult = 2
  send({ type: 'noMoreChanges', direction: 1, sourceFile: '/spec/b.md', sourceLine: 4 })
  assert.deepStrictEqual(renders, [[0, 5]])
  seekResult = null
})

test('static multi-file comparison: no sliding, just the message', () => {
  const { send, renders } = setup({ isMultiFilePreview: true, currentEditor: null })
  send({ type: 'noMoreChanges', direction: -1, sourceFile: null, sourceLine: 0 })
  assert.deepStrictEqual(renders, [])
  assert.match(statusMessages.pop(), /no further tracked changes above/)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
