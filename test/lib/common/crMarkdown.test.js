const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const JSZip = require('jszip')
const { crMarkdownToHtml } = require('../../../lib/common/crMarkdown')
const { renderCRCoverPageHTML } = require('../../../lib/md2html/crCoverPageRenderer')
const { packCRCoverPageDocx } = require('../../../lib/md2docx/crCoverPageRenderer')

const LONG = 'First line\nsecond line\n\n**Bold** and *italic* text.\n\n- item A\n- item B\n\n| Spec | Change |\n|---|---|\n| 38.413 | new IE |'

describe('CR cover page: markdown in the long text fields', () => {
  test('HTML: line breaks, paragraphs, formatting, lists and tables', () => {
    const html = crMarkdownToHtml(LONG)
    assert.ok(html.includes('First line<br>\nsecond line'), html)
    assert.ok(html.includes('<strong>Bold</strong>') && html.includes('<em>italic</em>'))
    assert.ok(/<ul>\s*<li>item A<\/li>/.test(html))
    assert.ok(/<table>[\s\S]*<th>Spec<\/th>[\s\S]*<td>38\.413<\/td>/.test(html))
  })

  test('HTML: raw HTML is shown as text, empty values give nothing', () => {
    assert.ok(crMarkdownToHtml('<script>x</script>').includes('&lt;script&gt;'))
    assert.strictEqual(crMarkdownToHtml(''), '')
    assert.strictEqual(crMarkdownToHtml(undefined), '')
  })

  test('HTML cover page: the fields are rendered as markdown; "$" in a value is kept', () => {
    const html = renderCRCoverPageHTML({ 'Reason for change': LONG, 'Summary of change': 'Costs $& and $1', 'Impact analysis': { 'Impacted 5G architecture': 'gNB' } })
    assert.ok(html.includes('<strong>Bold</strong>'))
    assert.ok(html.includes('<table>'))
    assert.ok(html.includes('Costs $&amp; and $1') || html.includes('Costs $& and $1'), 'no regex replacement artefacts')
    assert.ok(html.includes('<b>Impact analysis:</b>'))
  })

  test('DOCX cover page: paragraphs with line breaks, bold/italic runs, bullets and a nested table', async () => {
    const buf = await packCRCoverPageDocx({ 'Reason for change': LONG, 'Summary of change': 'Summary\nnext line', 'Other comments': 'A *note*' })
    const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string')
    assert.ok(/First line<\/w:t><\/w:r><w:r>(<w:rPr\/>)?<w:br\/><\/w:r><w:r>(<w:rPr\/>)?<w:t[^>]*>second line/.test(xml) || (xml.includes('First line') && xml.includes('<w:br/>') && xml.includes('second line')), 'line break')
    assert.ok(/<w:b\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>Bold<\/w:t>/.test(xml), 'bold run')
    assert.ok(/<w:i\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>italic<\/w:t>/.test(xml), 'italic run')
    assert.ok(xml.includes('\u2022') && xml.includes('item A'), 'bullet')
    // The field's table is nested in the cover page table cell, followed by a paragraph
    assert.ok(/<w:tc>(?:(?!<\/w:tc>)[\s\S])*<w:tbl>[\s\S]*38\.413/.test(xml), 'nested table')
    assert.ok(xml.includes('Summary') && xml.includes('next line'))
  })
})
