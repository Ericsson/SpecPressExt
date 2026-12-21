// Smoke test of src/extension.js activate(): with a vscode mock that stubs every API, all
// commands declared in package.json are registered, and deactivate() runs.
const { test } = require('node:test')
const { installVscodeMock } = require('./support/vscode')
const assert = require('assert')
const path = require('path')

/** A value for any API: callable, constructible, and with stubs for every property. */
function auto() {
  const props = new Map()
  const fn = function () {}
  return new Proxy(fn, {
    get(target, prop) {
      if (prop === 'then') return undefined // not a promise
      if (prop === Symbol.toPrimitive) return () => ''
      if (prop === Symbol.iterator) return function* () {}
      if (prop === 'length') return 0
      if (!props.has(prop)) props.set(prop, auto())
      return props.get(prop)
    },
    set(target, prop, value) { props.set(prop, value); return true },
    apply() { return auto() },
    construct() { return auto() },
  })
}

const registered = []
const disposable = () => ({ dispose() {} })
const vscodeMock = auto()
Object.assign(vscodeMock, {
  commands: Object.assign(auto(), {
    registerCommand: (id) => { registered.push(id); return disposable() },
    executeCommand: async () => undefined,
  }),
  workspace: Object.assign(auto(), {
    workspaceFolders: undefined,
    textDocuments: [],
    getConfiguration: () => ({ get: (key, def) => def, has: () => false, inspect: () => undefined, update: async () => {} }),
  }),
  window: Object.assign(auto(), {
    activeTextEditor: undefined,
    visibleTextEditors: [],
  }),
})
installVscodeMock(vscodeMock)

const { activate, deactivate } = require('../../src/extension')
const pkg = require('../../package.json')

const subscriptions = []
const context = {
  subscriptions,
  extensionPath: path.join(__dirname, '../..'),
  extensionUri: { fsPath: path.join(__dirname, '../..') },
  workspaceState: { get: (k, d) => d, update: async () => {} },
  globalState: { get: (k, d) => d, update: async () => {}, setKeysForSync() {} },
  asAbsolutePath: (p) => path.join(__dirname, '../..', p),
}

test('activate() registers every command declared in package.json', () => {
  activate(context)
  const declared = pkg.contributes.commands.map(c => c.command)
  const missing = declared.filter(c => !registered.includes(c))
  assert.deepStrictEqual(missing, [], 'declared but not registered')
  const duplicates = registered.filter((c, i) => registered.indexOf(c) !== i)
  assert.deepStrictEqual(duplicates, [], 'registered twice')
  assert.ok(subscriptions.length > 20, `subscriptions: ${subscriptions.length}`)
})

test('deactivate() runs', () => {
  deactivate()
})
