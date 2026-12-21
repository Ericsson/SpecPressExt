// Tests for src/vscode/webviewUtils.js (CSP of the webviews) and the escaping in webview HTML.
const assert = require('assert')
const Module = require('module')

let passed = 0
let failed = 0
// Tests (and section titles) run one after the other, also async ones
let chain = Promise.resolve()
function test(name, fn) {
  chain = chain.then(() => run(name, fn))
}
function section(title) {
  chain = chain.then(() => console.log(title))
}
async function run(name, fn) {
  try {
    await fn()
    console.log(`  \u2713 ${name}`)
    passed++
  } catch (e) {
    console.log(`  \u2717 ${name}`)
    console.log(`    ${e.message}`)
    failed++
  }
}

// ── Mock vscode (only what the tested modules touch at load time) ──
const vscodeMock = {
  window: {}, workspace: {}, commands: {},
  MarkdownString: class { constructor(v) { this.value = v } },
  Hover: class { constructor(c) { this.contents = c } },
}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}
const { NONCE, withCsp, buildCsp, escapeHtml } = require('../../src/vscode/webviewUtils')

section('withCsp')

test('adds the CSP meta tag right after <head>', () => {
  const html = withCsp('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>', { cspSource: 'vscode-webview://x' })
  assert.ok(/<head><meta http-equiv="Content-Security-Policy" content="[^"]+">/.test(html))
  assert.ok(html.includes("default-src 'none'"))
  assert.ok(html.includes('img-src vscode-webview://x data: blob:'))
})

test('replaces the nonce placeholder of the own scripts with the nonce of the CSP', () => {
  const html = withCsp(`<html><head></head><body><script nonce="${NONCE}">a()</script><script nonce="${NONCE}">b()</script></body></html>`, {})
  const m = html.match(/script-src 'nonce-([^']+)'/)
  assert.ok(m, 'script-src with nonce')
  assert.ok(!html.includes(NONCE), 'placeholder replaced')
  assert.strictEqual(html.split(`nonce="${m[1]}"`).length - 1, 2)
})

test('scripts without the placeholder (rendered content) get no nonce', () => {
  const html = withCsp(`<html><head></head><body><script nonce="${NONCE}">own()</script><p><script>evil()</script></p></body></html>`, {})
  assert.ok(html.includes('<script>evil()</script>'), 'unchanged, so the CSP blocks it')
})

test('a fresh nonce on every call', () => {
  const a = withCsp('<head></head>', {}).match(/nonce-([^']+)/)[1]
  const b = withCsp('<head></head>', {}).match(/nonce-([^']+)/)[1]
  assert.notStrictEqual(a, b)
})

test('remote images only on request (preview)', () => {
  assert.ok(!buildCsp('src', 'n').includes('https:'))
  assert.ok(buildCsp('src', 'n', { remoteImages: true }).includes('img-src src data: blob: https:'))
})

test('the placeholder differs from a fixed string (random per session)', () => {
  assert.ok(/^sp-nonce-[0-9a-f]{24}$/.test(NONCE))
})

section('webview scripts and styles (src/vscode/webview/)')

test('every webviewAsset() name used in src/ exists, and every file in webview/ is used', () => {
  const fs = require('fs')
  const path = require('path')
  const srcDir = path.join(__dirname, '../../src')
  const assetDir = path.join(srcDir, 'vscode/webview')
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
  const used = new Set()
  for (const f of walk(srcDir).filter(f => f.endsWith('.js') && !f.startsWith(assetDir))) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/webviewAsset\('([^']+)'\)/g)) used.add(m[1])
  }
  const files = walk(assetDir).map(f => path.relative(assetDir, f).replace(/\\/g, '/'))
  assert.deepStrictEqual([...used].filter(n => !files.includes(n)), [], 'referenced but missing')
  assert.deepStrictEqual(files.filter(n => !used.has(n)), [], 'files that no generator uses')
  assert.ok(used.size >= 20, `assets: ${used.size}`)
})

test('the webview scripts are valid JavaScript; webviewAsset() reads them once', () => {
  const fs = require('fs')
  const path = require('path')
  const vm = require('vm')
  const { webviewAsset } = require('../../src/vscode/webviewUtils')
  const assetDir = path.join(__dirname, '../../src/vscode/webview')
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
  for (const f of walk(assetDir).filter(f => f.endsWith('.js'))) new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f })
  assert.strictEqual(webviewAsset('comments/filter.js'), webviewAsset('comments/filter.js'))
  assert.throws(() => webviewAsset('no-such-file.js'))
})

section('escapeHtml')

test('escapes & < > " \'', () => {
  assert.strictEqual(escapeHtml(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;')
})

test('null and undefined give an empty string, numbers are converted', () => {
  assert.strictEqual(escapeHtml(null), '')
  assert.strictEqual(escapeHtml(undefined), '')
  assert.strictEqual(escapeHtml(3), '3')
})

section('comment detail view')

{
  const { CommentDetailViewProvider } = require('../../src/vscode/commenting/commentDetailViewProvider')
  const comment = {
    commentId: `c1"><img src=x>.json`,
    authorName: '<b>Mallory</b>',
    commentText: 'Hello <script>alert(1)</script>',
    createdAt: '2026-01-01T00:00:00Z',
    lineNumber: 0, columnNumber: 0, lineSnippet: 'line',
  }
  const provider = new CommentDetailViewProvider({ getAllComments: () => [comment] }, {}, '')
  provider.currentSpecRoot = '/spec'
  const html = provider.getCommentHtml(comment)

  test('author name and comment ID are escaped', () => {
    assert.ok(html.includes('<strong>&lt;b&gt;Mallory&lt;/b&gt;</strong>'))
    assert.ok(!html.includes('<img src=x>'))
    assert.ok(html.includes('data-id="c1&quot;&gt;&lt;img src=x&gt;.json"'))
  })

  test('raw HTML in the comment text is not rendered', () => {
    assert.ok(!html.includes('<script>alert(1)</script>'))
  })

  test('no inline event handlers; own script carries the nonce placeholder', () => {
    assert.ok(!/\son[a-z]+="/.test(html), 'no onclick= etc.')
    assert.ok(html.includes(`<script nonce="${NONCE}">`))
  })
}

section('comment hover')

{
  const { CommentHoverProvider } = require('../../src/vscode/commenting/commentHoverProvider')
  const comment = {
    commentId: 'c1.json', authorName: 'Eve](command:evil)', commentText: '[x](command:workbench.action.terminal.sendSequence)',
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', lineNumber: 0, columnNumber: 0,
  }
  const provider = new CommentHoverProvider({ findCommentsForFile: async () => [comment] }, {
    isInsideSpecRoot: () => true, getSpecRootForFile: () => '/spec',
  })

  test('only the command of the comment headers is trusted', async () => {
    const hover = await provider.provideHover({ uri: { fsPath: '/spec/a.md' } }, { line: 0, character: 0 })
    assert.deepStrictEqual(hover.contents.isTrusted, { enabledCommands: ['specpress.showCommentFromHover'] })
    assert.ok(hover.contents.value.includes('Eve\\]\\(command:evil\\)'), 'author name escaped')
  })
}

chain.then(() => {
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})
