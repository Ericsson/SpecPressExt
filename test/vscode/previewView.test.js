// Tests for src/vscode/previewView.js (preview in the secondary side bar) with a mocked vscode module.
const assert = require('assert')
const Module = require('module')

let passed = 0
let failed = 0
async function test(name, fn) {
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

// ── Mock vscode ──
const executed = []
const configUpdates = []
const vscodeMock = {
  commands: { executeCommand: async (...args) => { executed.push(args) } },
  workspace: { getConfiguration: () => ({ update: (...args) => configUpdates.push(args) }) },
  ConfigurationTarget: { Global: 1 },
}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock
  return origLoad.call(this, request, parent, isMain)
}
const { PreviewViewProvider, VIEW_ID } = require('../../src/vscode/previewView')

function makeView() {
  const view = {
    visible: true,
    shown: 0,
    show() { this.shown++ },
    _msg: null, _dispose: null,
    onDidDispose(fn) { this._dispose = fn },
    webview: {
      html: '', options: null, posted: [],
      onDidReceiveMessage(fn) { view._msg = fn },
      postMessage(m) { this.posted.push(m); return Promise.resolve(true) },
      asWebviewUri: (u) => ({ webviewUri: u }),
      cspSource: 'csp',
    },
  }
  return view
}

let enabled = 0
const header = { tracking: true, canNavigate: true, isMulti: false, followDiff: true }
function makeProvider(configured = true) {
  return new PreviewViewProvider({ isConfigured: () => configured, onEnable: () => enabled++, getHeaderState: () => header })
}

;(async () => {
  console.log('previewView')

  await test('view id matches package.json', () => {
    const pkg = require('../../package.json')
    const views = pkg.contributes.views['specpress-preview']
    assert.strictEqual(views[0].id, VIEW_ID)
    assert.strictEqual(views[0].type, 'webview')
    assert.ok(pkg.contributes.viewsContainers.secondarySidebar.some(c => c.id === 'specpress-preview'))
  })

  await test('start page offers "Enable preview" when configured, otherwise explains the setting', () => {
    const p = makeProvider(true)
    const v = makeView()
    p.resolveWebviewView(v)
    assert.ok(v.webview.html.includes('Enable preview'))
    assert.ok(/<button id="enable" title="The preview shows the specification file/.test(v.webview.html), 'explanation as tooltip')
    assert.ok(!/<p>The preview shows/.test(v.webview.html), 'no explanation text on the page')
    v._msg({ type: 'spEnablePreview' })
    assert.strictEqual(enabled, 1)
    const p2 = makeProvider(false)
    const v2 = makeView()
    p2.resolveWebviewView(v2)
    assert.ok(v2.webview.html.includes('specpress.specificationRootPath'))
    assert.ok(!v2.webview.html.includes('id="enable"'))
  })

  await test('open() returns null before the view exists, an adapter afterwards', () => {
    const p = makeProvider()
    assert.strictEqual(p.open(), null)
    p.resolveWebviewView(makeView())
    const panel = p.open()
    assert.ok(panel && panel.webview)
    assert.strictEqual(p.open(), panel, 'the same adapter while the preview is shown')
  })

  await test('preview HTML gets the fixed header and its script, with the header state', () => {
    const p = makeProvider()
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    panel.title = 'Live (changes vs abc1234)'
    panel.webview.html = '<!DOCTYPE html><html><head><style>x{}</style></head><body><p>content</p></body></html>'
    const html = v.webview.html
    assert.ok(/<body><div id="sp-header">/.test(html), 'header right after <body>')
    assert.ok(html.indexOf('#sp-header {') < html.indexOf('</head>'), 'header CSS in <head>')
    assert.ok(html.indexOf('window.__spHeaderInitial') > html.indexOf('<p>content</p>'), 'header script after the content')
    assert.ok(html.includes('"title":"Live (changes vs abc1234)"'))
    assert.ok(html.includes('"tracking":true'))
    assert.ok(html.includes('id="sp-live"') && !html.includes('id="sp-edit"'), 'Live button, no Edit button')
  })

  await test('"Live" in the header calls the onLive hook', () => {
    let live = 0
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, onLive: () => live++, getHeaderState: () => header })
    const v = makeView()
    p.resolveWebviewView(v)
    p.open()
    v._msg({ type: 'spLive' })
    assert.strictEqual(live, 1)
  })

  await test('setting the title updates the header without a reload', () => {
    const p = makeProvider()
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    panel.webview.html = '<html><head></head><body></body></html>'
    const before = v.webview.html
    panel.title = 'Live: 5 Architecture'
    assert.strictEqual(v.webview.html, before)
    const last = v.webview.posted[v.webview.posted.length - 1]
    assert.strictEqual(last.type, 'spHeader')
    assert.strictEqual(last.state.title, 'Live: 5 Architecture')
  })

  await test('header commands are limited to the allowed ones; other messages go to the one preview handler', () => {
    const p = makeProvider()
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    const a = [], b = []
    panel.webview.onDidReceiveMessage(m => a.push(m))
    panel.webview.onDidReceiveMessage(m => b.push(m)) // replaces the first handler
    executed.length = 0
    v._msg({ type: 'spCommand', command: 'specpress.nextChange' })
    v._msg({ type: 'spCommand', command: 'workbench.action.closeAllEditors' })
    assert.deepStrictEqual(executed.map(e => e[0]), ['specpress.nextChange'])
    v._msg({ type: 'scroll', sourceLine: 3 })
    assert.strictEqual(a.length, 0)
    assert.strictEqual(b.length, 1)
    v._msg({ type: 'spSetFollowDiff', value: false })
    assert.deepStrictEqual(configUpdates[configUpdates.length - 1], ['followDiffEditor', false, 1])
  })

  await test('closing the preview fires onDidDispose once and shows the start page', () => {
    const p = makeProvider()
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    let disposed = 0
    panel.onDidDispose(() => disposed++)
    panel.webview.html = '<html><head></head><body>preview</body></html>'
    v._msg({ type: 'spClosePreview' })
    assert.strictEqual(disposed, 1)
    assert.ok(v.webview.html.includes('Enable preview'))
    assert.ok(/<button id="enable" title="The preview shows the specification file/.test(v.webview.html), 'explanation as tooltip')
    assert.ok(!/<p>The preview shows/.test(v.webview.html), 'no explanation text on the page')
    panel.dispose()
    assert.strictEqual(disposed, 1, 'no second dispose')
    assert.notStrictEqual(p.open(), panel, 'a new adapter after closing')
  })

  await test('webview options keep scripts enabled', () => {
    const p = makeProvider()
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    panel.webview.options = { localResourceRoots: ['root'] }
    assert.strictEqual(v.webview.options.enableScripts, true)
    assert.deepStrictEqual(v.webview.options.localResourceRoots, ['root'])
  })

  await test('reveal() opens the view via its focus command and waits for it', async () => {
    const p = makeProvider()
    executed.length = 0
    const pending = p.reveal()
    await Promise.resolve()
    assert.deepStrictEqual(executed[0], [`${VIEW_ID}.focus`])
    p.resolveWebviewView(makeView())
    assert.strictEqual(await pending, true)
  })

  await test('outline: opened by the webview, sent without reload, embedded after a reload', () => {
    let opened = 0
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, onOutlineOpen: () => opened++, getHeaderState: () => header })
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    v._msg({ type: 'spOutlineOpen', open: true })
    assert.strictEqual(p.outlineOpen, true)
    assert.strictEqual(opened, 1)
    const items = [{ level: 2, number: '5.1', title: 'Overview', file: '/s/a.md', line: 0, anchor: 'sec_5_1' }]
    v.webview.posted.length = 0
    p.setOutline(items)
    p.setOutline(items) // unchanged: not sent again
    assert.strictEqual(v.webview.posted.filter(m => m.type === 'spOutline').length, 1)
    panel.webview.html = '<html><head></head><body></body></html>'
    assert.ok(v.webview.html.includes('"anchor":"sec_5_1"'), 'outline embedded in the page')
    assert.ok(v.webview.html.includes('id="sp-outline"') && v.webview.html.includes('id="sp-outline-btn"'))
    assert.ok(v.webview.html.includes('window.__spOutlineOpen = true'), 'open outline stays open after a reload')
    v._msg({ type: 'spOutlineOpen', open: false })
    assert.strictEqual(p.outlineOpen, false)
    panel.webview.html = '<html><head></head><body>y</body></html>'
    assert.ok(v.webview.html.includes('window.__spOutlineOpen = false'), 'closed outline stays closed; a new provider (VS Code start) starts closed')
  })

  await test('export form: messages go to the export hook; its data is kept for the next page and the start page', async () => {
    const got = []
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, onExportMessage: (m) => got.push(m), getHeaderState: () => header })
    const v = makeView()
    p.resolveWebviewView(v)
    assert.ok(v.webview.html.includes('id="sp-export"'), 'form on the start page')
    v._msg({ type: 'spExportRun', settings: { format: 'docx' } })
    await Promise.resolve()
    assert.strictEqual(got[0].type, 'spExportRun')
    p.postExport({ type: 'spExportShow', data: { settings: { format: 'html' }, marker: 'XYZ' } })
    assert.strictEqual(v.webview.posted[v.webview.posted.length - 1].type, 'spExportShow')
    const panel = p.open()
    panel.webview.html = '<html><head></head><body></body></html>'
    assert.ok(v.webview.html.includes('"marker":"XYZ"'), 'form data embedded in the page')
    assert.ok(v.webview.html.includes('window.__spExportExpand = true'), 'options area opened after "SpecPress: Export"')
    assert.ok(/class="sp-more">[\s\S]*id="sp-export"/.test(v.webview.html), 'form in the options area')
  })

  await test('the scripts of the preview page and the start page are valid JavaScript', () => {
    const vm = require('vm')
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, getHeaderState: () => ({}) })
    const v = makeView()
    p.resolveWebviewView(v)
    const pages = [v.webview.html]
    const panel = p.open()
    panel.webview.html = '<!DOCTYPE html><html><head></head><body><p>x</p></body></html>'
    pages.push(v.webview.html)
    let count = 0
    for (const html of pages) {
      for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
        new vm.Script(m[1]) // throws on a syntax error
        count++
      }
    }
    assert.ok(count >= 3, `scripts found: ${count}`)
  })

  await test('"Releases and CRs": the heading shows the selected branch, also while folded', () => {
    for (const [branch, label] of [['main', 'selected: main'], ['Rel-20', 'selected: Rel-20'], ['app-_siro_glabtoken', "selected: CR 'app-_siro_glabtoken'"], [null, 'selected: no branch']]) {
      const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, getHeaderState: () => ({}), getSelectedBranch: () => branch })
      const v = makeView()
      p.resolveWebviewView(v)
      const start = v.webview.html
      const panel = p.open()
      panel.webview.html = '<html><head></head><body>x</body></html>'
      for (const html of [start, v.webview.html]) {
        assert.ok(html.includes('>Releases and CRs<span class="sp-sec-sel">' + label.replace(/'/g, '&#39;')) || html.includes('>Releases and CRs<span class="sp-sec-sel">' + label), label)
      }
    }
    // No git: no label
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, getHeaderState: () => ({}), getSelectedBranch: () => undefined })
    const v = makeView()
    p.resolveWebviewView(v)
    assert.ok(v.webview.html.includes('Releases and CRs<span class="sp-sec-sel"></span>'))
    assert.ok(!v.webview.html.includes('Release, Version, CR'))
  })
  await test('outline and options area (⋯) exclude each other; the heading label follows branch switches', () => {
    const vm = require('vm')
    const p = new PreviewViewProvider({ isConfigured: () => true, onEnable() {}, getHeaderState: () => ({}) })
    const v = makeView()
    p.resolveWebviewView(v)
    const panel = p.open()
    panel.webview.html = '<!DOCTYPE html><html><head></head><body><p>x</p></body></html>'
    const script = [...v.webview.html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n')

    // Minimal fake DOM: every element exists, records classes and click handlers
    const els = new Map()
    const make = (id) => {
      const classes = new Set()
      const handlers = {}
      const el = {
        id, style: { setProperty() {}, removeProperty() {} }, dataset: {}, textContent: '', innerHTML: '', title: '', value: '', checked: false, disabled: false,
        offsetHeight: 30, offsetWidth: 300, scrollTop: 0, children: [],
        classList: {
          add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
          toggle: (c, on) => { const want = on === undefined ? !classes.has(c) : !!on; if (want) classes.add(c); else classes.delete(c); return want },
        },
        addEventListener: (type, fn) => { (handlers[type] = handlers[type] || []).push(fn) },
        click: () => (handlers.click || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, target: el })),
        querySelector: () => make('q'), querySelectorAll: () => [], appendChild() {}, setAttribute() {}, getAttribute: () => null,
        getBoundingClientRect: () => ({ top: 0, bottom: 30, left: 0, right: 300, width: 300, height: 30 }),
        scrollIntoView() {}, focus() {}, blur() {}, closest: () => null, contains: () => false,
      }
      return el
    }
    const byId = (id) => { if (!els.has(id)) els.set(id, make(id)); return els.get(id) }
    const posted = []
    let saved = {}
    const sandbox = {
      acquireVsCodeApi: () => ({ postMessage: (m) => posted.push(m), getState: () => saved, setState: (s) => { saved = s } }),
      document: { getElementById: byId, body: make('body'), querySelector: () => make('q'), querySelectorAll: () => [], createElement: () => make('c'), addEventListener() {}, documentElement: make('html') },
      setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, console,
      getComputedStyle: () => ({ getPropertyValue: () => '', maxWidth: '750px', paddingLeft: '0px', paddingRight: '0px' }),
    }
    const listeners = []
    const selLabel = make('sel')
    sandbox.document.querySelectorAll = (sel) => sel.includes('sp-sec-sel') ? [selLabel] : []
    sandbox.window = Object.assign(sandbox, { innerWidth: 1200, innerHeight: 800, scrollY: 0, addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn) }, scrollTo() {} })
    vm.runInNewContext(script, sandbox)

    const header = byId('sp-header')
    const outlineOpen = () => posted.filter(m => m.type === 'spOutlineOpen').pop()
    byId('sp-outline-btn').click()
    assert.strictEqual(outlineOpen().open, true, 'outline opened')
    byId('sp-expand').click()
    assert.ok(header.classList.contains('sp-expanded'), 'options area opened')
    assert.strictEqual(outlineOpen().open, false, 'opening the options area closes the outline')
    byId('sp-outline-btn').click()
    assert.strictEqual(outlineOpen().open, true)
    assert.ok(!header.classList.contains('sp-expanded'), 'opening the outline folds the options area')

    // Branch switched: the section data updates the label of the (folded) heading
    const send = (data) => listeners.forEach(fn => fn({ data: { type: 'spRelData', data } }))
    send({ hasGit: true, current: 'Rel-21', protected: [], crs: [] })
    assert.strictEqual(selLabel.textContent, 'selected: Rel-21')
    send({ hasGit: true, current: 'CR0007-x', protected: [], crs: [] })
    assert.strictEqual(selLabel.textContent, "selected: CR 'CR0007-x'")
  })

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
