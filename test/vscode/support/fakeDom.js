/**
 * A minimal fake DOM for running webview scripts (src/vscode/webview/) in node: every element
 * exists, records its classes and event handlers, and can be clicked. No layout or HTML
 * parsing: enough for the logic of the scripts (state, messages, classes, labels).
 *
 *   const dom = createFakeDom()
 *   dom.run(script)                                   // in a vm sandbox
 *   dom.byId('sp-outline-btn').click()
 *   dom.send({ type: 'spRelData', data })             // message from the extension
 *   dom.posted                                        // messages to the extension
 */
const vm = require('vm')

/** A fake element. `click()` runs its click handlers; `fire(type, event)` any handlers. */
function makeElement(id) {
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
    fire: (type, event = {}) => (handlers[type] || []).forEach(fn => fn(Object.assign({ preventDefault() {}, stopPropagation() {}, target: el }, event))),
    click: () => el.fire('click'),
    querySelector: () => makeElement('q'), querySelectorAll: () => [], appendChild() {}, setAttribute() {}, getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 0, bottom: 30, left: 0, right: 300, width: 300, height: 30 }),
    scrollIntoView() {}, focus() {}, blur() {}, closest: () => null, contains: () => false,
  }
  return el
}

/**
 * @param {object} [opts]
 * @param {(selector: string) => object[]} [opts.querySelectorAll] - Elements for document.querySelectorAll.
 * @param {object} [opts.state] - Initial state of the webview API (getState()).
 */
function createFakeDom(opts = {}) {
  const els = new Map()
  const byId = (id) => { if (!els.has(id)) els.set(id, makeElement(id)); return els.get(id) }
  const posted = []
  const listeners = []
  let saved = opts.state || {}
  const sandbox = {
    acquireVsCodeApi: () => ({ postMessage: (m) => posted.push(m), getState: () => saved, setState: (s) => { saved = s } }),
    document: {
      getElementById: byId, body: makeElement('body'), documentElement: makeElement('html'),
      querySelector: () => makeElement('q'), querySelectorAll: opts.querySelectorAll || (() => []),
      createElement: () => makeElement('c'), addEventListener() {},
    },
    setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, console,
    getComputedStyle: () => ({ getPropertyValue: () => '', maxWidth: '750px', paddingLeft: '0px', paddingRight: '0px' }),
  }
  sandbox.window = Object.assign(sandbox, {
    innerWidth: 1200, innerHeight: 800, scrollY: 0, scrollTo() {},
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn) },
  })
  return {
    sandbox, byId, posted,
    /** The webview state (setState) */
    get state() { return saved },
    /** Runs webview scripts in the sandbox. */
    run: (script) => vm.runInNewContext(script, sandbox),
    /** Delivers a message from the extension to the scripts. */
    send: (data) => listeners.forEach(fn => fn({ data })),
  }
}

/** The contents of the <script> elements of a webview page, joined. */
function scriptsOf(html) {
  return [...String(html).matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n')
}

module.exports = { createFakeDom, makeElement, scriptsOf }
