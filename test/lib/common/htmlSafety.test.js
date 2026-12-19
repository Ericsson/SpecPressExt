// Escaping of values in generated HTML, the mermaid page script, and git refs for commit resolvers.
const { test, describe, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { execSync } = require('child_process')
const { escapeHtml } = require('../../../lib/common/htmlEscape')
const { Md2Html } = require('../../../lib/md2html/md2html')
const { jsonToHtmlTable } = require('../../../lib/md2html/handlers/jsonTableHandler')
const { renderCRCoverPageHTML } = require('../../../lib/md2html/crCoverPageRenderer')
const { buildFrontPageHtml } = require('../../../lib/md2html/frontPage')
const { buildMermaidPageScript } = require('../../../lib/common/mermaidRenderer')
const { resolveCommit, collectFilesFromCommit } = require('../../../lib/common/gitHelpers')
const { createCommitResolver } = require('../../../lib/common/fileResolver')

describe('escapeHtml', () => {
  test('escapes & < > " \'', () => {
    assert.strictEqual(escapeHtml(`<a title="x" alt='y'>&`), '&lt;a title=&quot;x&quot; alt=&#39;y&#39;&gt;&amp;')
  })
  test('null/undefined → empty string, numbers converted', () => {
    assert.strictEqual(escapeHtml(null), '')
    assert.strictEqual(escapeHtml(undefined), '')
    assert.strictEqual(escapeHtml(0), '0')
  })
})

describe('HTML rendering escapes values that are not markdown', () => {
  test('TOC entries', () => {
    const html = new Md2Html().renderBody('# A \\<img src=x onerror=alert(1)\\>\n\n{TableOfContent(1-1)}\n', false)
    const toc = html.match(/<nav class="toc">[\s\S]*?<\/nav>/)
    assert.ok(toc, 'TOC rendered')
    assert.ok(!toc[0].includes('<img'), toc[0])
    assert.ok(toc[0].includes('&lt;img src=x onerror=alert(1)&gt;'))
  })

  test('invalid jsonTable fence shows its content as text', () => {
    const html = new Md2Html().renderBody('```jsonTable\n<img src=x onerror=alert(1)>\n```\n', false)
    assert.ok(!html.includes('<img src=x'))
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  })

  test('JsonTable alignments other than left/center/right are dropped', () => {
    const html = jsonToHtmlTable({ columns: [{ key: 'a', name: 'A', align: 'left"><script>x</script>' }, { key: 'b', name: 'B', align: 'right' }], rows: [{ a: '1', b: '2' }] })
    assert.ok(!html.includes('<script>'))
    assert.ok(html.includes('text-align:right'))
  })

  test('JsonTable cells without markdown renderer are escaped', () => {
    const html = jsonToHtmlTable({ columns: [{ key: 'a', name: 'A' }], rows: [{ a: '<b>x</b>' }] })
    assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'))
  })

  test('CR cover page fields', () => {
    const html = renderCRCoverPageHTML({
      'TDoc Number': '<i>R2</i>', Specification: '<x>', 'Current version': '1.0.0"', Date: '<d>', Category: '<c>', Release: '<r>', Title: 'T',
    })
    for (const raw of ['<i>R2</i>', '<x>', '<d>', '<c>', '<r>']) assert.ok(!html.includes(raw), raw)
    assert.ok(html.includes('&lt;i&gt;R2&lt;/i&gt;'))
    assert.ok(html.includes('Rel-&lt;r&gt;'))
  })

  test('front page values', () => {
    const html = buildFrontPageHtml({ SPEC_NUMBER: '<script>x</script>', TITLE: 'A & B', DATE: '2026-01-01' })
    assert.ok(!html.includes('<script>x</script>'))
    assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'))
    assert.ok(html.includes('A &amp; B'))
  })
})

describe('mermaid page script', () => {
  test('</script> in a diagram cannot end the script element', () => {
    const script = buildMermaidPageScript(['graph TD; A["</script><script>alert(1)"]-->B'], '{}')
    assert.ok(!script.includes('</script>'))
    // Still the same diagram source once the JavaScript string is parsed
    const codes = JSON.parse(script.match(/const codes=(.*);/)[1])
    assert.strictEqual(codes[0], 'graph TD; A["</script><script>alert(1)"]-->B')
  })

  test('no port placeholder that diagram text could contain', () => {
    const script = buildMermaidPageScript(['graph TD; PORT-->B'], '{}')
    assert.ok(script.includes('PORT-->B'))
    const src = fs.readFileSync(path.join(__dirname, '../../../lib/common/mermaidRenderer.js'), 'utf8')
    assert.ok(!src.includes(".replace('PORT'"))
  })
})

describe('git refs of commit resolvers', () => {
  let tmpBase, repoDir, specRoot, commitHash

  before(() => {
    tmpBase = path.join(os.tmpdir(), 'specpress-ref-test-' + Date.now())
    repoDir = path.join(tmpBase, 'repo')
    specRoot = path.join(repoDir, 'spec')
    fs.mkdirSync(specRoot, { recursive: true })
    fs.writeFileSync(path.join(specRoot, '01.md'), '# One\n')
    execSync('git init', { cwd: repoDir, stdio: 'pipe' })
    execSync('git config commit.gpgsign false', { cwd: repoDir, stdio: 'pipe' })
    execSync('git add -A', { cwd: repoDir, stdio: 'pipe' })
    execSync('git -c user.email="t@t" -c user.name="T" commit -m init', { cwd: repoDir, stdio: 'pipe' })
    commitHash = execSync('git rev-parse HEAD', { cwd: repoDir, encoding: 'utf8' }).trim()
  })

  after(() => {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }) } catch (e) {}
  })

  test('resolveCommit resolves symbolic refs and rejects option-like refs', () => {
    assert.strictEqual(resolveCommit(repoDir, 'HEAD'), commitHash)
    assert.throws(() => resolveCommit(repoDir, '--output=x'))
    assert.throws(() => resolveCommit(repoDir, '..'))
  })

  test('createCommitResolver names its directory after the commit hash', () => {
    const r = createCommitResolver(repoDir, specRoot, 'HEAD')
    assert.strictEqual(path.basename(r.rootDir), commitHash)
    assert.ok(r.readFile(path.join(specRoot, '01.md'), 'utf8').includes('# One'))
  })

  test('createCommitResolver rejects refs that are not commits (no directory outside the cache)', () => {
    assert.throws(() => createCommitResolver(repoDir, specRoot, '..'))
    assert.throws(() => createCommitResolver(repoDir, specRoot, '-x'))
    assert.ok(fs.existsSync(os.tmpdir()), 'temp directory still exists')
  })

  test('collectFilesFromCommit ignores option-like refs', () => {
    assert.deepStrictEqual(collectFilesFromCommit(repoDir, [specRoot], '--output=x'), [])
  })
})
