const fs = require('fs')
const path = require('path')
const { buildCRCoverViewModel } = require('../common/crCoverPageLoader')
const { crMarkdownToHtml, CR_MARKDOWN_CSS } = require('../common/crMarkdown')
const { escapeHtml } = require('../common/htmlEscape')

const TEMPLATE_PATH = path.join(__dirname, '../templates/cr_cover_template.htm')
let templateCache = null

/**
 * Renders CR cover page data to HTML using the template.
 *
 * The values come from buildCRCoverViewModel() (shared with the DOCX renderer); plain text
 * values are escaped, the long text fields are rendered as markdown (crMarkdown.js).
 *
 * @param {object} crData - CR cover page data from JSON file
 * @returns {string} - HTML string for CR cover page
 */
function renderCRCoverPageHTML(crData) {
  try {
    if (templateCache === null) {
      if (!fs.existsSync(TEMPLATE_PATH)) {
        console.error('CR cover page template not found:', TEMPLATE_PATH)
        return ''
      }
      templateCache = fs.readFileSync(TEMPLATE_PATH, 'utf8')
    }
    let html = templateCache

    const vm = buildCRCoverViewModel(crData)
    const x = (flag) => (flag ? 'X' : '')
    const specLines = (lines) => (lines.length ? lines : [vm.otherSpecsPlaceholder]).map(escapeHtml).join('<br>')

    const replacements = {
      '{{TDOC_NUMBER}}': escapeHtml(vm.tdocNumber),
      '{{SPEC_NUMBER}}': escapeHtml(vm.specification),
      '{{CR_NUMBER}}': escapeHtml(vm.crNumber),
      '{{REV_NUMBER}}': escapeHtml(vm.revNumber),
      '{{VERSION}}': escapeHtml(vm.currentVersion),
      '{{TITLE}}': escapeHtml(vm.title),
      '{{SOURCE_WG}}': escapeHtml(vm.sourceToWG),
      '{{SOURCE_TSG}}': escapeHtml(vm.sourceToTSG),
      '{{WORK_ITEM}}': escapeHtml(vm.workItemCode),
      '{{DATE}}': escapeHtml(vm.date),
      '{{CATEGORY}}': escapeHtml(vm.category),
      '{{RELEASE}}': escapeHtml(vm.release),
      '{{REASON}}': crMarkdownToHtml(vm.reasonForChange),
      '{{SUMMARY}}': buildSummaryHtml(vm),
      '{{CONSEQUENCES}}': crMarkdownToHtml(vm.consequences),
      '{{CLAUSES}}': escapeHtml(vm.clausesAffected),
      '{{OTHER_COMMENTS}}': crMarkdownToHtml(vm.otherComments),
      '{{FORGE_ATTACHMENTS}}': escapeHtml(vm.forgeAttachments),
      '{{AFFECTED_UICC}}': x(vm.affected.uicc),
      '{{AFFECTED_ME}}': x(vm.affected.me),
      '{{AFFECTED_RAN}}': x(vm.affected.ran),
      '{{AFFECTED_CN}}': x(vm.affected.cn),
      '{{OTHER_SPECS_YES}}': x(vm.otherSpecs.any),
      '{{OTHER_SPECS_NO}}': x(!vm.otherSpecs.any),
      '{{OTHER_CORE}}': specLines(vm.otherSpecs.core),
      '{{TEST_SPECS_YES}}': x(vm.otherSpecs.test.length),
      '{{TEST_SPECS_NO}}': x(!vm.otherSpecs.test.length),
      '{{TEST_SPECS}}': specLines(vm.otherSpecs.test),
      '{{OAM_SPECS_YES}}': x(vm.otherSpecs.oam.length),
      '{{OAM_SPECS_NO}}': x(!vm.otherSpecs.oam.length),
      '{{OAM_SPECS}}': specLines(vm.otherSpecs.oam),
    }

    for (const [placeholder, value] of Object.entries(replacements)) {
      html = html.split(placeholder).join(value)
    }

    // Styles of the markdown fields (compact paragraphs, lists and tables in the cells)
    return CR_MARKDOWN_CSS + html
  } catch (e) {
    console.error('Error rendering CR cover page:', e)
    return ''
  }
}

/**
 * Builds the summary HTML (markdown, see crMarkdown.js) with impact analysis appended (bold field names).
 */
function buildSummaryHtml(vm) {
  let html = crMarkdownToHtml(vm.summaryOfChange)
  if (vm.impactAnalysis.length === 0) return html
  html += '<div class="cr-md"><p><b>Impact analysis:</b>'
  for (const [key, value] of vm.impactAnalysis) {
    html += `<br><b>${escapeHtml(key)}:</b> ${escapeHtml(value)}`
  }
  return html + '</p></div>'
}

module.exports = {
  renderCRCoverPageHTML
}
