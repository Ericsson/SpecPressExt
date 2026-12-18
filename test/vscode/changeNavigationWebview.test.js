/**
 * Tests the tracked-change navigation of the preview webview script (scrollSync.js)
 * in a vm sandbox with a minimal fake DOM (no layout engine available in node).
 */
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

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

// ── Minimal fake DOM ──

/** Matches a simple selector list: tag, .class, [attr] (comma separated). */
function matches(el, selector) {
  return selector.split(',').map(s => s.trim()).some(s => {
    if (s.startsWith('.')) return el.classes.has(s.slice(1))
    if (s.startsWith('[')) return el.attrs[s.slice(1, -1)] !== undefined
    return el.tag === s
  })
}

class FakeElement {
  constructor(tag, { cls = [], top = 0, height = 20, text = 'x', attrs = {}, parent = null } = {}) {
    this.tag = tag
    this.classes = new Set(cls)
    this.docTop = top
    this.height = height
    this.textContent = text
    this.attrs = attrs
    this.parentElement = parent
    this.children = []
    if (parent) parent.children.push(this)
    this.classList = {
      contains: (c) => this.classes.has(c),
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
    }
  }
  getAttribute(a) { return this.attrs[a] !== undefined ? String(this.attrs[a]) : null }
  getBoundingClientRect() {
    const top = this.docTop - win.scrollY
    return { top, bottom: top + this.height, width: 100, height: this.height }
  }
  closest(sel) {
    for (let e = this; e; e = e.parentElement) if (matches(e, sel)) return e
    return null
  }
  querySelector(sel) {
    const stack = [...this.children]
    while (stack.length) { const e = stack.shift(); if (matches(e, sel)) return e; stack.push(...e.children) }
    return null
  }
}

let elements = []
const posted = []
const listeners = {}
const win = {
  scrollY: 0,
  pageYOffset: 0,
  innerHeight: 1000,
  maxScroll: 100000,
  scrollTo(x, y) { this.scrollY = this.pageYOffset = Math.max(0, Math.min(this.maxScroll, y)) },
  addEventListener(type, fn) { listeners[type] = fn },
}
const doc = {
  querySelectorAll: (sel) => elements.filter(e => matches(e, sel)),
  documentElement: { get scrollTop() { return win.scrollY }, scrollHeight: 100000 },
  images: [],
}

let webviewState = null
const sandbox = {
  window: win, document: doc, console, setTimeout, clearTimeout,
  requestAnimationFrame: (fn) => fn(),
  acquireVsCodeApi: () => ({
    postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))),
    getState: () => webviewState,
    setState: (s) => { webviewState = JSON.parse(JSON.stringify(s)) },
  }),
}
const script = fs.readFileSync(path.join(__dirname, '../../src/vscode/scrollSync.js'), 'utf8')

/** Sends a message to the webview script like the extension does. */
const send = (data) => listeners.message({ data })
const lastPost = () => posted[posted.length - 1]

/**
 * Builds a page (paragraphs with source lines plus change markup) and loads a fresh
 * instance of the webview script, as a preview reload does.
 */
function page(changes) {
  elements = []
  for (let y = 0; y < 5000; y += 100) elements.push(new FakeElement('p', { top: y, attrs: { 'data-source-line': y / 10, 'data-source-file': '/spec/a.md' } }))
  for (const c of changes) elements.push(new FakeElement(c.tag, { top: c.top, cls: c.cls || [], text: c.text !== undefined ? c.text : 'changed', parent: c.parent }))
  win.scrollTo(0, 0)
  posted.length = 0
  vm.runInNewContext(script, { ...sandbox })
}

console.log('webview change navigation')

test('next jumps to the first change and places it at 30% of the viewport', () => {
  page([{ tag: 'ins', top: 1500 }, { tag: 'del', top: 3000 }])
  send({ type: 'gotoChange', direction: 1 })
  assert.deepStrictEqual(lastPost(), { type: 'changeNavigated', index: 1, total: 2 })
  assert.strictEqual(win.scrollY, 1500 - 300)
})

test('a change already visible at the top of the viewport is found first', () => {
  page([{ tag: 'ins', top: 100 }, { tag: 'ins', top: 2000 }])
  send({ type: 'gotoChange', direction: 1 })
  assert.strictEqual(lastPost().index, 1)
})

test('del+ins of one modification and adjacent markup form one change', () => {
  page([{ tag: 'del', top: 1500 }, { tag: 'ins', top: 1500 }, { tag: 'ins', top: 1515 }, { tag: 'ins', top: 2500 }])
  send({ type: 'gotoChange', direction: 1 })
  assert.deepStrictEqual(lastPost(), { type: 'changeNavigated', index: 1, total: 2 })
  send({ type: 'gotoChange', direction: 1 })
  assert.deepStrictEqual(lastPost(), { type: 'changeNavigated', index: 2, total: 2 })
})

test('previous goes back; whitespace-only and nested markup is ignored', () => {
  const block = new FakeElement('div', { top: 4000, cls: ['diff-ins-block'], text: '' })
  page([{ tag: 'ins', top: 1000 }, { tag: 'ins', top: 2000, text: '  ' }, { tag: 'ins', top: 3000 }])
  elements.push(block, new FakeElement('ins', { top: 4010, parent: block }))
  win.scrollTo(0, 4500)
  send({ type: 'gotoChange', direction: -1 })
  assert.deepStrictEqual(lastPost(), { type: 'changeNavigated', index: 3, total: 3 }, 'image/diagram block counts once')
  send({ type: 'gotoChange', direction: -1 })
  assert.strictEqual(lastPost().index, 2)
  send({ type: 'gotoChange', direction: -1 })
  assert.strictEqual(lastPost().index, 1)
})

test('stepping works when the last change cannot be scrolled to 30% (end of page)', () => {
  page([{ tag: 'ins', top: 4800 }, { tag: 'ins', top: 4900 }])
  win.maxScroll = 4200
  send({ type: 'gotoChange', direction: 1 })
  assert.strictEqual(lastPost().index, 1)
  send({ type: 'gotoChange', direction: 1 })
  assert.strictEqual(lastPost().index, 2)
  win.maxScroll = 100000
})

test('no further change: reports noMoreChanges with the viewport source position', () => {
  page([{ tag: 'ins', top: 500 }])
  win.scrollTo(0, 2000)
  send({ type: 'gotoChange', direction: 1 })
  assert.deepStrictEqual(lastPost(), { type: 'noMoreChanges', direction: 1, total: 1, sourceFile: '/spec/a.md', sourceLine: 200 })
})

test('the target change is briefly highlighted', () => {
  page([{ tag: 'ins', top: 1500 }])
  send({ type: 'gotoChange', direction: 1 })
  const ins = elements.find(e => e.tag === 'ins')
  assert.ok(ins.classes.has('sp-change-flash'))
})

test('scrolling the preview with the mouse wheel tells the extension that the preview is driven (editor follows)', () => {
  page([])
  listeners.wheel({})
  assert.deepStrictEqual(lastPost(), { type: 'focus' })
})

test('a fixed header shifts the change anchor below it', () => {
  page([{ tag: 'ins', top: 2000 }])
  win.__spHeaderHeight = () => 40
  try {
    send({ type: 'gotoChange', direction: 1 })
    // 2000 - 40 - (1000 - 40) * 0.3 = 1672
    assert.strictEqual(win.scrollY, 1672)
  } finally {
    delete win.__spHeaderHeight
  }
})

test('a live update while typing returns to the stored position instead of jumping', () => {
  page([])
  send({ type: 'scrollTo', sourceLine: 0, sourceFile: '/spec/a.md' }) // positioned
  win.scrollTo(0, 1230)
  listeners.scroll({})
  page([]) // reload (webview.html reassigned): the page starts at the top again
  // Edited line 130 (y = 1300) is visible at the stored position (1230..2230)
  send({ type: 'scrollToCursor', sourceLine: 130, sourceFile: '/spec/a.md', viewportFraction: 0.8, settle: true })
  assert.strictEqual(win.scrollY, 1230)
})

test('typing in the same line does not scroll while the line is visible', () => {
  page([])
  win.scrollTo(0, 1000)
  send({ type: 'scrollToCursor', sourceLine: 150, sourceFile: '/spec/a.md', viewportFraction: 0.1, sameLine: true })
  assert.strictEqual(win.scrollY, 1000)
  send({ type: 'scrollToCursor', sourceLine: 150, sourceFile: '/spec/a.md', viewportFraction: 0.1 })
  assert.strictEqual(win.scrollY, 1400, 'a new line is placed at its relative height')
})

test('cursor moves within the tolerance do not scroll (no up and down through short/long paragraphs)', () => {
  page([])
  win.scrollTo(0, 1000)
  // Line 160 (y = 1600) is 600 px below the top; target at 0.5 = 500 px: 100 px off, within 20 % of 1000 px
  send({ type: 'scrollToCursor', sourceLine: 160, sourceFile: '/spec/a.md', viewportFraction: 0.5 })
  assert.strictEqual(win.scrollY, 1000)
  // Line 180 (y = 1800) is 800 px below the top: 300 px off the target, so the preview scrolls
  send({ type: 'scrollToCursor', sourceLine: 180, sourceFile: '/spec/a.md', viewportFraction: 0.5 })
  assert.strictEqual(win.scrollY, 1300)
})

test('the preview element of the cursor line is highlighted while the editor drives, cleared when the preview is used', () => {
  // Minimal DOM for the highlight bar
  const byId = {}
  doc.getElementById = (id) => byId[id] || null
  doc.createElement = () => ({ style: {} })
  doc.body = { appendChild: (el) => { byId[el.id] = el } }
  try {
    page([])
    send({ type: 'scrollToCursor', sourceLine: 123, sourceFile: '/spec/a.md', viewportFraction: 0.5 })
    const hl = () => elements.filter(e => e.classes.has('sp-cursor-line'))
    assert.deepStrictEqual(hl().map(e => e.attrs['data-source-line']), [120], 'the element starting at or before the line')
    const bar = byId['sp-cursor-hl']
    assert.ok(bar && bar.style.display === 'block', 'bar shown')
    assert.strictEqual(bar.style.top, (1200 - 2) + 'px', 'bar over the element (document coordinates)')
    assert.strictEqual(bar.style.height, (20 + 4) + 'px')
    send({ type: 'scrollToCursor', sourceLine: 140, sourceFile: '/spec/a.md', viewportFraction: 0.5 })
    assert.deepStrictEqual(hl().map(e => e.attrs['data-source-line']), [140], 'moves with the cursor')
    assert.strictEqual(bar.style.top, (1400 - 2) + 'px')
    listeners.wheel({})
    assert.strictEqual(hl().length, 0)
    assert.strictEqual(bar.style.display, 'none', 'bar hidden when the preview is used')
  } finally {
    delete doc.getElementById; delete doc.createElement; delete doc.body
  }
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
