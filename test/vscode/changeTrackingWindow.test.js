const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const Module = require('module')
const { execFileSync } = require('child_process')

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

// ── Mock vscode (required by parts of specpress) ──
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'vscode') return 'vscode'
  return origResolve.call(this, request, ...args)
}
require.cache['vscode'] = { id: 'vscode', filename: 'vscode', loaded: true, exports: {} }

const { Md2Html, concatenateFiles, collectFiles, createLocalResolver, createCommitResolver } = require('../../lib')
const { applyDiff } = require('../../src/vscode/diffRenderer')

// ── Helpers ──

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function writeFiles(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(root, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, text)
  }
}

/** Texts inside <ins>/<del> elements. */
function changes(html, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g')
  const out = []
  let m
  while ((m = re.exec(html)) !== null) {
    const t = m[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
    if (t) out.push(t)
  }
  return out
}

/**
 * Creates a repo with a committed baseline spec, applies `edit` to the working tree
 * and renders the live-preview diff for the window [startIdx, endIdx] of the current files.
 */
function liveDiff(baseline, edit, startIdx, endIdx) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ct-'))
  try {
    git(repoRoot, ['init', '-q', '-b', 'main'])
    git(repoRoot, ['config', 'user.email', 't@t.com'])
    git(repoRoot, ['config', 'user.name', 't'])
    git(repoRoot, ['config', 'commit.gpgsign', 'false'])
    git(repoRoot, ['config', 'core.autocrlf', 'false'])
    const specRoot = path.join(repoRoot, 'spec')
    writeFiles(specRoot, baseline)
    git(repoRoot, ['add', '.'])
    git(repoRoot, ['commit', '-q', '-m', 'baseline'])
    const commit = git(repoRoot, ['rev-parse', 'HEAD'])

    edit(specRoot)

    const currentResolver = createLocalResolver(repoRoot, specRoot)
    const contextFiles = collectFiles([specRoot])
    const state = {
      changeTrackingCommit: commit,
      changeTrackingResolver: createCommitResolver(repoRoot, specRoot, commit),
      currentResolver,
      contextFiles,
      contextStartIdx: startIdx,
      contextEndIdx: Math.min(endIdx, contextFiles.length - 1),
    }
    const windowFiles = contextFiles.slice(state.contextStartIdx, state.contextEndIdx + 1)
    const handler = new Md2Html({ specRootPath: specRoot, fileResolver: currentResolver })
    const content = concatenateFiles(windowFiles, (f) => fs.readFileSync(f, 'utf8'), specRoot)
    const currentHtml = handler.renderMarkdown(content, specRoot, null, specRoot)
    const html = applyDiff(state, handler, { frontPageData: null }, currentHtml, content, null, windowFiles, { baseDir: specRoot, specRoot })
    return { html, ins: changes(html, 'ins'), del: changes(html, 'del') }
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true })
  }
}

const BASE = {
  '05_Arch/01_Overview.md': '## x.x Overview\n\nOverview text.\n',
  '05_Arch/02_Topic.md': '## x.x Topic\n\nIntro text.\n\n### x.x.1 Alpha\n\nAlpha text.\n\n### x.x.2 Beta\n\nBeta text.\n',
  '05_Arch/03_Next.md': '## x.x Next\n\nNext text.\n',
  '05_Arch/04_Later.md': '## x.x Later\n\nLater text.\n',
  '06_Proc/01_First.md': '## x.x First\n\nFirst text.\n',
  '06_Proc/02_Second.md': '## x.x Second\n\nSecond text.\n',
}

function splitTopic(specRoot) {
  fs.rmSync(path.join(specRoot, '05_Arch/02_Topic.md'))
  writeFiles(specRoot, {
    '05_Arch/02_Topic/00_Topic.md': '## x.x Topic\n\nIntro text.\n',
    '05_Arch/02_Topic/01_Alpha.md': '### x.x.x Alpha\n\nAlpha text.\n',
    '05_Arch/02_Topic/02_Beta.md': '### x.x.x Beta\n\nBeta text, now edited.\n',
  })
}

console.log('change tracking — live preview window')

test('unchanged spec: no tracked changes in a middle window', () => {
  const r = liveDiff(BASE, () => {}, 1, 3)
  assert.deepStrictEqual([r.ins, r.del], [[], []])
})

test('file split into a folder: only the real edit is tracked', () => {
  // current files: 01_Overview, 02_Topic/00, 02_Topic/01, 02_Topic/02, 03_Next, 04_Later, 06/01, 06/02
  const r = liveDiff(BASE, splitTopic, 1, 4)
  assert.deepStrictEqual(r.del, [])
  assert.deepStrictEqual(r.ins, [', now edited'])
})

test('window starting inside the split folder: neighbours outside the window are not shown as deleted', () => {
  const r = liveDiff(BASE, splitTopic, 2, 3) // 02_Topic/01_Alpha .. 02_Topic/02_Beta
  assert.deepStrictEqual(r.del, [], `deleted: ${r.del}`)
  assert.deepStrictEqual(r.ins, [', now edited'])
})

test('renamed file (title change) is tracked as a title change only', () => {
  const r = liveDiff(BASE, (root) => {
    fs.rmSync(path.join(root, '05_Arch/03_Next.md'))
    writeFiles(root, { '05_Arch/03_Following.md': '## x.x Following\n\nNext text.\n' })
  }, 1, 3)
  assert.deepStrictEqual(r.del, ['Next'])
  assert.deepStrictEqual(r.ins, ['Following'])
})

test('added section with letter suffix is the only insertion', () => {
  const r = liveDiff(BASE, (root) => {
    writeFiles(root, { '05_Arch/02a_Inserted.md': '## x.x Inserted\n\nInserted text.\n' })
  }, 1, 3)
  assert.deepStrictEqual(r.del, [])
  assert.ok(r.ins.join(' ').includes('5.2a Inserted') && r.ins.join(' ').includes('Inserted text.'), `${r.ins}`)
  assert.ok(!/Topic|Alpha|Next/.test(r.ins.join(' ')), `${r.ins}`)
})

test('deleted file inside the window is tracked as deleted', () => {
  const r = liveDiff(BASE, (root) => fs.rmSync(path.join(root, '05_Arch/03_Next.md')), 1, 3)
  assert.deepStrictEqual(r.ins, [])
  assert.ok(r.del.join(' ').includes('Next text.'), `${r.del}`)
})

test('renumbering before the freeze: only the changed numbers are tracked, no content', () => {
  // A new section 5.2 shifts Topic/Next/Later from 5.2/5.3/5.4 to 5.3/5.4/5.5
  const r = liveDiff(BASE, (root) => {
    for (const [from, to] of [['04_Later', '05_Later'], ['03_Next', '04_Next'], ['02_Topic', '03_Topic']]) {
      fs.renameSync(path.join(root, `05_Arch/${from}.md`), path.join(root, `05_Arch/${to}.md`))
    }
    writeFiles(root, { '05_Arch/02_New.md': '## x.x New\n\nNew text.\n' })
  }, 3, 4) // window: 04_Next, 05_Later
  const text = (arr) => arr.join(' ')
  assert.ok(!/text/.test(text(r.del)) && !/text/.test(text(r.ins)), `del=${r.del} ins=${r.ins}`)
  assert.deepStrictEqual([r.del, r.ins], [['3', '4'], ['4', '5']])
})

const TABLE = (cell) => JSON.stringify({ columns: [{ key: 'a', name: 'Col' }], rows: [{ a: cell }] }, null, 2)
const WITH_TABLE = {
  ...BASE,
  '05_Arch/03_Next.md': '## x.x Next\n\nTable x.x-1: Values\n\n[JsonTable](assets/values.json)\n\n' +
    'Open it via a link like `[JsonTable](assets/values.json)` in your file.\n\n### x.x.1 After\n\nAfter text.\n',
  '05_Arch/assets/values.json': TABLE('old value'),
}

test('JsonTable link mentioned in inline code: no false changes in that or following sections', () => {
  const r = liveDiff(WITH_TABLE, () => {}, 1, 3)
  assert.deepStrictEqual([r.ins, r.del], [[], []])
})

test('changed JsonTable file: the baseline table comes from the baseline version', () => {
  const r = liveDiff(WITH_TABLE, (root) => writeFiles(root, { '05_Arch/assets/values.json': TABLE('new value') }), 1, 3)
  assert.deepStrictEqual([r.del, r.ins], [['old'], ['new']])
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
