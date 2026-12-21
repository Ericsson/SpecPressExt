const vscode = require('vscode')
const { NONCE, withCsp, webviewAsset } = require('../webviewUtils')

class BcFilterViewProvider {
  constructor(bcTreeProvider) {
    this.bcTreeProvider = bcTreeProvider
  }

  resolveWebviewView(webviewView, context, token) {
    this.view = webviewView

    webviewView.webview.options = {
      enableScripts: true
    }

    webviewView.webview.html = withCsp(this.getHtmlContent(), webviewView.webview)
    webviewView.webview.onDidReceiveMessage(message => {
      switch (message.command) {
        case 'filter':
          // Disable filter button and show processing state
          webviewView.webview.postMessage({ command: 'filterStart' })

          // Use setTimeout to allow UI to update before heavy operation
          setTimeout(async () => {
            await this.bcTreeProvider.setFilters(
              message.bcId,
              message.bands,
              message.bandsMode,
              message.carriers,
              message.carriersMode,
              message.properties,
              message.modifiedOnly,
              message.ulNotes,
              message.dlNotes,
              message.numBands,
              message.numBandsMode
            )

            // Re-enable filter button
            webviewView.webview.postMessage({ command: 'filterComplete' })
          }, 10)
          break
        case 'clear':
          this.bcTreeProvider.setFilters('', [], 'atLeast', '', 'exactly', [], false, [], [], '', 'exactly')
          webviewView.webview.html = withCsp(this.getHtmlContent(), webviewView.webview)
          break
        case 'toggleType':
          this.bcTreeProvider.setTypeFilters(
            message.loadCA,
            message.loadDC,
            message.loadBands
          )
          break
        case 'getBands':
          const bands = this.bcTreeProvider.getAllBands()
          const query = (message.query || '').toLowerCase()
          const filtered = bands.filter(b => b.toLowerCase().includes(query))
          webviewView.webview.postMessage({ command: 'bandsResult', bands: filtered })
          break
      }
    })
  }

  getHtmlContent() {
    return `<!DOCTYPE html>
<html>
<head>
  <style>${webviewAsset('bandcombinations/filter.css')}</style>
</head>
<body>
  <div class="toggle-group">
    <label>File Types:</label>
    <div class="toggle-buttons">
      <div class="toggle-btn active" id="typeToggleCA" data-type="CA">CA</div>
      <div class="toggle-btn inactive" id="typeToggleDC" data-type="DC">DC</div>
      <div class="toggle-btn active" id="typeToggleBands" data-type="Bands">Bands</div>
    </div>
  </div>

  <div class="git-status-line">
    <label>Git Status:</label>
    <div class="toggle-btn inactive" id="gitModifiedOnly" data-git="modifiedOnly">Modified only</div>
  </div>

  <div class="filter-group">
    <label for="filterBcId">BC ID (exact):</label>
    <input type="text" id="filterBcId" placeholder="e.g., CA_n1A-n78C" />
  </div>

  <div class="filter-group">
    <label>Band Numbers:</label>
    <div class="inline-filter-row">
      <div class="band-mode-btn" id="bandModeAnyOf" title="BC contains at least one of the listed bands">Any of</div>
      <div class="band-mode-btn active" id="bandModeAtLeast" title="BC contains all listed bands (and possibly more)">At Least</div>
      <div class="band-mode-btn" id="bandModeOnly" title="BC contains only bands from this list (no other bands)">Only</div>
    </div>
    <div class="band-chips" id="filterBandChips"></div>
    <div class="band-input-container">
      <input type="text" id="filterBandInput" placeholder="Type band number (e.g., n78)" />
      <div class="band-autocomplete" id="filterBandAutocomplete"></div>
    </div>
  </div>

  <div class="filter-group">
    <label title="Show only configurations that contain at least one of the listed UL notes.">UL Notes:</label>
    <div class="band-chips" id="filterUlNotesChips"></div>
    <div class="band-input-container">
      <input type="text" id="filterUlNotesInput" placeholder="Type UL note (e.g., pc2)" />
      <div class="band-autocomplete" id="filterUlNotesAutocomplete"></div>
    </div>
  </div>

  <div class="filter-group">
    <label title="Show only configurations that contain at least one of the listed DL notes.">DL Notes:</label>
    <div class="band-chips" id="filterDlNotesChips"></div>
    <div class="band-input-container">
      <input type="text" id="filterDlNotesInput" placeholder="Type DL note (e.g., intraReq)" />
      <div class="band-autocomplete" id="filterDlNotesAutocomplete"></div>
    </div>
  </div>

  <div class="filter-group">
    <label>Number of Carriers:</label>
    <div class="inline-filter-row">
      <div class="band-mode-btn active" id="carrierModeExactly" title="BC has exactly this many carriers">Exactly</div>
      <div class="band-mode-btn" id="carrierModeAtLeast" title="BC has at least this many carriers">At Least</div>
      <div class="band-mode-btn" id="carrierModeUpTo" title="BC has at most this many carriers">Up To</div>
      <input type="number" id="filterCarriers" placeholder="-" min="1" />
    </div>
  </div>

  <div class="filter-group">
    <label>Number of Bands:</label>
    <div class="inline-filter-row">
      <div class="band-mode-btn active" id="numBandsModeExactly" title="BC has exactly this many distinct bands">Exactly</div>
      <div class="band-mode-btn" id="numBandsModeAtLeast" title="BC has at least this many distinct bands">At Least</div>
      <div class="band-mode-btn" id="numBandsModeUpTo" title="BC has at most this many distinct bands">Up To</div>
      <input type="number" id="filterNumBands" placeholder="-" min="1" />
    </div>
  </div>

  <div class="toggle-group">
    <label>Properties:</label>
    <div class="toggle-buttons">
      <div class="toggle-btn active" id="propIntraBand" data-prop="intraBand" title="Single-band BCs">Intra</div>
      <div class="toggle-btn active" id="propInterBand" data-prop="interBand" title="Multi-band BCs">Inter</div>
      <div class="toggle-btn active" id="propFr1" data-prop="fr1" title="Show BCs with FR1">FR1</div>
      <div class="toggle-btn active" id="propFr2" data-prop="fr2" title="Show BCs with FR2">FR2</div>
      <div class="toggle-btn active" id="propCont" data-prop="cont" title="Intra-band BCs">Cont</div>
      <div class="toggle-btn active" id="propNonCont" data-prop="nonCont" title="Inter-band BCs">Non-C</div>
      <div class="toggle-btn" id="propNR" data-prop="nr" title="NR only (no EUTRA components)">NR only</div>
      <div class="toggle-btn active" id="propSUL" data-prop="sul" title="Include SUL configurations">SUL</div>
    </div>
  </div>

  <div class="button-group">
    <button id="actionFilterBtn">Filter</button>
    <button id="actionClearBtn" class="secondary">Clear</button>
  </div>

  <script nonce="${NONCE}">${webviewAsset('bandcombinations/filter.js')}</script>
</body>
</html>`
  }
}

module.exports = { BcFilterViewProvider }
