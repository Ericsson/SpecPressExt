const { test } = require('node:test')
const { installVscodeMock } = require('./support/vscode')
const assert = require('assert')
const path = require('path')

// ── Mock vscode module ──
installVscodeMock({
  window: { showInformationMessage: () => Promise.resolve(null) },
  env: { openExternal: () => {} },
  Uri: { file: (p) => ({ fsPath: p }) },
})

const { formatExportTimestamp } = require('../../src/vscode/helpers')

test('returns string in YYYY-MM-DD HH-MM-SS format', () => {
  const ts = formatExportTimestamp()
  assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}$/.test(ts), `Got: ${ts}`)
})

test('returns current date', () => {
  const ts = formatExportTimestamp()
  const year = new Date().getFullYear().toString()
  assert.ok(ts.startsWith(year))
})
