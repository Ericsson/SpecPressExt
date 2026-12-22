// Curly quotation marks in the markdown source (lib/common/curlyQuotes.js)
const { test, describe } = require('node:test')
const assert = require('assert')
const { findCurlyQuotes, replaceCurlyQuotes } = require('../../../lib/common/curlyQuotes')

describe('curlyQuotes', () => {
  const text = [
    'He said \u201Chello\u201D and it\u2019s \u201Efine\u201C.',
    'Inline `\u201Ccode\u201D` stays, but not \u2018this\u2019.',
    '```js',
    'const s = \u201Cin a fence\u201D',
    '```',
    '~~~',
    '\u2019 in a tilde fence',
    '~~~',
    'After the fences: \u201B\u201F\u201A',
  ].join('\r\n')

  test('positions and replacements outside code', () => {
    const found = findCurlyQuotes(text)
    assert.deepStrictEqual(found.map(f => `${f.line}:${f.column}${f.replacement}`), [
      '0:8"', '0:14"', '0:22\'', '0:25"', '0:30"',
      '1:31\'', '1:36\'',
      '8:18\'', '8:19"', '8:20\'',
    ])
    assert.strictEqual(found[0].char, '\u201C')
  })

  test('replaceCurlyQuotes keeps code, line endings and everything else', () => {
    const out = replaceCurlyQuotes(text)
    assert.strictEqual(out, [
      'He said "hello" and it\'s "fine".',
      'Inline `\u201Ccode\u201D` stays, but not \'this\'.',
      '```js',
      'const s = \u201Cin a fence\u201D',
      '```',
      '~~~',
      '\u2019 in a tilde fence',
      '~~~',
      'After the fences: \'"\'',
    ].join('\r\n'))
    assert.deepStrictEqual(findCurlyQuotes(out), [])
    assert.strictEqual(replaceCurlyQuotes('plain "text"\n'), 'plain "text"\n')
  })

  test('an unclosed fence hides the rest; a fence of the other kind does not close it', () => {
    assert.deepStrictEqual(findCurlyQuotes('```\n~~~\n\u201Cx\u201D\n'), [])
  })
})
