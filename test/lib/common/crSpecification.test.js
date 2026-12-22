// "Specification" of the CR cover page from the front page data (lib/common/crSpecification.js)
const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { specificationOf, specificationFromFile, withSpecification } = require('../../../lib/common/crSpecification')
const { validateCRCoverPageData } = require('../../../lib/common/crCoverPageLoader')

describe('crSpecification', () => {
  test('the number of SPEC_NUMBER', () => {
    assert.strictEqual(specificationOf({ SPEC_NUMBER: 'TS 38.331' }), '38.331')
    assert.strictEqual(specificationOf({ SPEC_NUMBER: 'TR 38.101-1' }), '38.101-1')
    assert.strictEqual(specificationOf({ SPEC_NUMBER: '67.123' }), '67.123')
    assert.strictEqual(specificationOf({ SPEC_NUMBER: 'TS xx.xxx' }), null, 'placeholder of a new workspace')
    assert.strictEqual(specificationOf({}), null)
    assert.strictEqual(specificationOf(null), null)
  })

  test('from a file: missing or unreadable files give null', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-crspec-'))
    try {
      const file = path.join(dir, 'front.json')
      fs.writeFileSync(file, JSON.stringify({ SPEC_NUMBER: 'TS 38.413' }))
      assert.strictEqual(specificationFromFile(file), '38.413')
      fs.writeFileSync(file, '{ not json')
      assert.strictEqual(specificationFromFile(file), null)
      assert.strictEqual(specificationFromFile(path.join(dir, 'none.json')), null)
      assert.strictEqual(specificationFromFile(null), null)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('withSpecification replaces the value of the file; null keeps it', () => {
    const cr = { CR: 1, Specification: '11.111' }
    assert.deepStrictEqual(withSpecification(cr, '38.331'), { CR: 1, Specification: '38.331' })
    assert.strictEqual(cr.Specification, '11.111', 'a copy')
    assert.strictEqual(withSpecification(cr, null), cr)
  })

  test('"Specification" is no longer required in the CR meta data', () => {
    const result = validateCRCoverPageData({ Title: 'T' }, 'CRxxxx.json')
    assert.ok(!result.errors.some(e => /Specification/.test(e)), result.errors.join(' | '))
  })
})
