// Tests of the test support modules (test/vscode/support/): the vscode mock, temporary git
// repositories and the fake DOM for webview scripts.
const { test, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { createVscodeMock, installVscodeMock } = require('./support/vscode')
const { makeTempRepo } = require('./support/gitRepo')
const { createFakeDom, scriptsOf } = require('./support/fakeDom')

const mock = installVscodeMock(createVscodeMock({ window: { activeTextEditor: { id: 'ed' } } }, { deriveSectionNumbers: true }))

test('require("vscode") returns the installed mock; overrides and settings apply', async () => {
  const vscode = require('vscode')
  assert.strictEqual(vscode, mock)
  assert.deepStrictEqual(vscode.window.activeTextEditor, { id: 'ed' })
  assert.strictEqual(typeof vscode.window.showQuickPick, 'function', 'defaults kept next to the overrides')
  assert.strictEqual(vscode.workspace.getConfiguration('specpress').get('deriveSectionNumbers', false), true)
  assert.strictEqual(vscode.workspace.getConfiguration('specpress').get('other', 'x'), 'x')
  await vscode.window.showWarningMessage('careful')
  vscode.commands.registerCommand('a.b', () => {})
  await vscode.commands.executeCommand('a.c', 1)
  assert.deepStrictEqual(mock.recorded.messages.map(m => [m.kind, m.text]), [['warning', 'careful']])
  assert.deepStrictEqual(mock.recorded.commands, ['a.b'])
  assert.deepStrictEqual(mock.recorded.executed, [['a.c', 1]])
})

test('extension modules load against the mock', () => {
  const { StateManager } = require('../../src/vscode/stateManager')
  assert.ok(new StateManager())
  const pos = new mock.Position(1, 2)
  assert.ok(new mock.Range(pos, pos.translate(0, 3)).end.character === 5)
})

const repo = makeTempRepo('sp-support-')
after(() => repo.remove())

test('temporary git repositories: commits on main, no signing', () => {
  repo.write('spec/a.md', '# x A\n')
  const first = repo.commit('first', { date: '2026-03-01T10:00:00+00:00' })
  assert.match(first, /^[0-9a-f]{40}$/)
  assert.strictEqual(repo.g('symbolic-ref', '--short', 'HEAD'), 'main')
  assert.strictEqual(repo.g('show', '-s', '--format=%cs', first), '2026-03-01', 'the given commit date')
  assert.ok(fs.existsSync(path.join(repo.dir, 'spec/a.md')))
})

test('fake DOM: scripts run, clicks and messages reach them, posted messages are recorded', () => {
  const dom = createFakeDom()
  const html = `<html><body><script nonce="n">
    const api = acquireVsCodeApi();
    document.getElementById('b').addEventListener('click', () => api.postMessage({ type: 'clicked' }));
    window.addEventListener('message', (e) => api.setState({ got: e.data.type }));
  </script></body></html>`
  dom.run(scriptsOf(html))
  dom.byId('b').click()
  dom.send({ type: 'hello' })
  // Objects from the sandbox have its own prototypes: compare their JSON
  assert.strictEqual(JSON.stringify(dom.posted), JSON.stringify([{ type: 'clicked' }]))
  assert.strictEqual(JSON.stringify(dom.state), JSON.stringify({ got: 'hello' }))
})
