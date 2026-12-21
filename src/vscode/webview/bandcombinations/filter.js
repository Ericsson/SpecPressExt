/*
 * Band combination filter view (side bar): filter fields, results, messages to the extension.
 * Runs in the webview; bcFilterViewProvider.js getHtmlContent() puts it into the page inside a nonce'd <script>
 * (webviewAsset, see webviewUtils.js).
 */

    const vscode = acquireVsCodeApi();

    const filterBcIdInput = document.getElementById('filterBcId');
    const filterBandInput = document.getElementById('filterBandInput');
    const filterBandChips = document.getElementById('filterBandChips');
    const filterBandAutocomplete = document.getElementById('filterBandAutocomplete');
    const filterUlNotesInput = document.getElementById('filterUlNotesInput');
    const filterUlNotesChips = document.getElementById('filterUlNotesChips');
    const filterUlNotesAutocomplete = document.getElementById('filterUlNotesAutocomplete');
    const filterDlNotesInput = document.getElementById('filterDlNotesInput');
    const filterDlNotesChips = document.getElementById('filterDlNotesChips');
    const filterDlNotesAutocomplete = document.getElementById('filterDlNotesAutocomplete');
    const bandModeAnyOf = document.getElementById('bandModeAnyOf');
    const bandModeAtLeast = document.getElementById('bandModeAtLeast');
    const bandModeOnly = document.getElementById('bandModeOnly');
    const filterCarriersInput = document.getElementById('filterCarriers');
    const carrierModeExactly = document.getElementById('carrierModeExactly');
    const carrierModeAtLeast = document.getElementById('carrierModeAtLeast');
    const carrierModeUpTo = document.getElementById('carrierModeUpTo');
    const filterNumBandsInput = document.getElementById('filterNumBands');
    const numBandsModeExactly = document.getElementById('numBandsModeExactly');
    const numBandsModeAtLeast = document.getElementById('numBandsModeAtLeast');
    const numBandsModeUpTo = document.getElementById('numBandsModeUpTo');
    const actionFilterBtn = document.getElementById('actionFilterBtn');
    const actionClearBtn = document.getElementById('actionClearBtn');

    let typeState = { CA: true, DC: false, Bands: true };
    let propState = { intraBand: true, interBand: true, fr1: true, fr2: true, cont: true, nonCont: true, nr: false, sul: true };
    let modifiedOnly = false;
    let selectedBands = [];
    let selectedUlNotes = [];
    let selectedDlNotes = [];
    let bandsMode = 'atLeast';
    let carriersMode = 'exactly';
    let numBandsMode = 'exactly';
    let availableBands = [];
    let availableUlNotes = ['fLim3450_3700', 'n5A-n8A_restrictions', 'n26_DualPA', 'pc1p5', 'pc1p5_2tx', 'pc1p5_3tx', 'pc2', 'pc2_2tx', 'pc2_3tx', 'Rel-18_800MHzUL', 'ul_n5', 'ul_n26_opt'];
    let availableDlNotes = ['intraReq', 'lowBandSwitchingAllowed', 'lowBandSwitchingOnly', 'n7_n38', 'n28_703U_758D', 'n28_718U_773D', 'n77_RxTx', 'noSimRxTx', 'noSimRxTx_noRxSensitivitySection', 'psdi_6dB', 'psdi_6dB_r19', 'Rel-18_1600MHzDL', 'ul_n28'];
    let ulNotesSelectedIndex = -1;
    let dlNotesSelectedIndex = -1;
    const typeToggleCA = document.getElementById('typeToggleCA');
    const typeToggleDC = document.getElementById('typeToggleDC');
    const typeToggleBands = document.getElementById('typeToggleBands');
    const propIntraBand = document.getElementById('propIntraBand');
    const propInterBand = document.getElementById('propInterBand');
    const propFr1 = document.getElementById('propFr1');
    const propFr2 = document.getElementById('propFr2');
    const propCont = document.getElementById('propCont');
    const propNonCont = document.getElementById('propNonCont');
    const propNR = document.getElementById('propNR');
    const propSUL = document.getElementById('propSUL');
    const gitModifiedOnly = document.getElementById('gitModifiedOnly');

    function updateToggleState(button, isActive) {
      if (isActive) {
        button.classList.remove('inactive');
        button.classList.add('active');
      } else {
        button.classList.remove('active');
        button.classList.add('inactive');
      }
    }

    function handleToggle(button, type) {
      typeState[type] = !typeState[type];
      updateToggleState(button, typeState[type]);

      vscode.postMessage({
        command: 'toggleType',
        loadCA: typeState.CA,
        loadDC: typeState.DC,
        loadBands: typeState.Bands
      });
    }

    typeToggleCA.addEventListener('click', () => handleToggle(typeToggleCA, 'CA'));
    typeToggleDC.addEventListener('click', () => handleToggle(typeToggleDC, 'DC'));
    typeToggleBands.addEventListener('click', () => handleToggle(typeToggleBands, 'Bands'));

    function handlePropToggle(button, prop) {
      propState[prop] = !propState[prop];
      updateToggleState(button, propState[prop]);
      applyFilter();
    }

    propIntraBand.addEventListener('click', () => handlePropToggle(propIntraBand, 'intraBand'));
    propInterBand.addEventListener('click', () => handlePropToggle(propInterBand, 'interBand'));
    propFr1.addEventListener('click', () => handlePropToggle(propFr1, 'fr1'));
    propFr2.addEventListener('click', () => handlePropToggle(propFr2, 'fr2'));
    propCont.addEventListener('click', () => handlePropToggle(propCont, 'cont'));
    propNonCont.addEventListener('click', () => handlePropToggle(propNonCont, 'nonCont'));
    propNR.addEventListener('click', () => handlePropToggle(propNR, 'nr'));
    propSUL.addEventListener('click', () => handlePropToggle(propSUL, 'sul'));

    gitModifiedOnly.addEventListener('click', () => {
      modifiedOnly = !modifiedOnly;
      updateToggleState(gitModifiedOnly, modifiedOnly);
      applyFilter();
    });

    function renderBandChips() {
      filterBandChips.innerHTML = selectedBands.map(band =>
        `<div class="band-chip">
          <span>${band}</span>
          <span class="band-chip-remove" data-band="${band}">×</span>
        </div>`
      ).join('');

      filterBandChips.querySelectorAll('.band-chip-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const band = e.target.getAttribute('data-band');
          selectedBands = selectedBands.filter(b => b !== band);
          renderBandChips();
        });
      });
    }

    function renderUlNotesChips() {
      filterUlNotesChips.innerHTML = selectedUlNotes.map(note =>
        `<div class="band-chip">
          <span>${note}</span>
          <span class="band-chip-remove" data-note="${note}">×</span>
        </div>`
      ).join('');

      filterUlNotesChips.querySelectorAll('.band-chip-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const note = e.target.getAttribute('data-note');
          selectedUlNotes = selectedUlNotes.filter(n => n !== note);
          renderUlNotesChips();
        });
      });
    }

    function renderDlNotesChips() {
      filterDlNotesChips.innerHTML = selectedDlNotes.map(note =>
        `<div class="band-chip">
          <span>${note}</span>
          <span class="band-chip-remove" data-note="${note}">×</span>
        </div>`
      ).join('');

      filterDlNotesChips.querySelectorAll('.band-chip-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const note = e.target.getAttribute('data-note');
          selectedDlNotes = selectedDlNotes.filter(n => n !== note);
          renderDlNotesChips();
        });
      });
    }

    function addBand(band) {
      if (band && !selectedBands.includes(band)) {
        selectedBands.push(band);
        renderBandChips();
      }
      filterBandInput.value = '';
      filterBandAutocomplete.classList.remove('show');
    }

    function addUlNote(note) {
      if (note && !selectedUlNotes.includes(note)) {
        selectedUlNotes.push(note);
        renderUlNotesChips();
      }
      filterUlNotesInput.value = '';
      ulNotesSelectedIndex = -1;
      filterUlNotesAutocomplete.classList.remove('show');
    }

    function updateUlNotesSelection(options) {
      options.forEach((opt, idx) => {
        if (idx === ulNotesSelectedIndex) {
          opt.classList.add('selected');
        } else {
          opt.classList.remove('selected');
        }
      });
    }

    function addDlNote(note) {
      if (note && !selectedDlNotes.includes(note)) {
        selectedDlNotes.push(note);
        renderDlNotesChips();
      }
      filterDlNotesInput.value = '';
      dlNotesSelectedIndex = -1;
      filterDlNotesAutocomplete.classList.remove('show');
    }

    function updateDlNotesSelection(options) {
      options.forEach((opt, idx) => {
        if (idx === dlNotesSelectedIndex) {
          opt.classList.add('selected');
        } else {
          opt.classList.remove('selected');
        }
      });
    }

    function updateAutocomplete(query) {
      if (!query) {
        filterBandAutocomplete.classList.remove('show');
        return;
      }

      vscode.postMessage({ command: 'getBands', query });
    }

    function updateUlNotesAutocomplete(query) {
      const lowerQuery = (query || '').toLowerCase();
      const filtered = availableUlNotes.filter(n => !selectedUlNotes.includes(n) && n.toLowerCase().includes(lowerQuery));

      if (filtered.length > 0) {
        filterUlNotesAutocomplete.innerHTML = filtered.map((note, idx) =>
          `<div class="band-option" data-note="${note}" data-index="${idx}">${note}</div>`
        ).join('');

        filterUlNotesAutocomplete.querySelectorAll('.band-option').forEach(opt => {
          opt.addEventListener('click', (e) => {
            addUlNote(e.target.getAttribute('data-note'));
          });
        });

        filterUlNotesAutocomplete.classList.add('show');
      } else {
        filterUlNotesAutocomplete.classList.remove('show');
      }
    }

    function updateDlNotesAutocomplete(query) {
      const lowerQuery = (query || '').toLowerCase();
      const filtered = availableDlNotes.filter(n => !selectedDlNotes.includes(n) && n.toLowerCase().includes(lowerQuery));

      if (filtered.length > 0) {
        filterDlNotesAutocomplete.innerHTML = filtered.map((note, idx) =>
          `<div class="band-option" data-note="${note}" data-index="${idx}">${note}</div>`
        ).join('');

        filterDlNotesAutocomplete.querySelectorAll('.band-option').forEach(opt => {
          opt.addEventListener('click', (e) => {
            addDlNote(e.target.getAttribute('data-note'));
          });
        });

        filterDlNotesAutocomplete.classList.add('show');
      } else {
        filterDlNotesAutocomplete.classList.remove('show');
      }
    }

    window.addEventListener('message', event => {
      const message = event.data;
      if (message.command === 'bandsResult') {
        availableBands = message.bands.filter(b => !selectedBands.includes(b));

        if (availableBands.length > 0) {
          filterBandAutocomplete.innerHTML = availableBands.slice(0, 10).map(band =>
            `<div class="band-option" data-band="${band}">${band}</div>`
          ).join('');

          filterBandAutocomplete.querySelectorAll('.band-option').forEach(opt => {
            opt.addEventListener('click', (e) => {
              addBand(e.target.getAttribute('data-band'));
            });
          });

          filterBandAutocomplete.classList.add('show');
        } else {
          filterBandAutocomplete.classList.remove('show');
        }
      } else if (message.command === 'filterStart') {
        actionFilterBtn.disabled = true;
        actionFilterBtn.classList.add('processing');
        actionFilterBtn.textContent = 'Processing...';
      } else if (message.command === 'filterComplete') {
        actionFilterBtn.disabled = false;
        actionFilterBtn.classList.remove('processing');
        actionFilterBtn.textContent = 'Filter';
      }
    });

    filterBandInput.addEventListener('input', (e) => {
      updateAutocomplete(e.target.value);
    });

    filterBandInput.addEventListener('focus', () => {
      updateAutocomplete(filterBandInput.value);
    });

    filterBandInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (availableBands.length > 0) {
          addBand(availableBands[0]);
        } else {
          addBand(filterBandInput.value.trim());
        }
      }
    });

    filterBandInput.addEventListener('blur', () => {
      setTimeout(() => filterBandAutocomplete.classList.remove('show'), 200);
    });

    filterUlNotesInput.addEventListener('input', (e) => {
      ulNotesSelectedIndex = -1;
      updateUlNotesAutocomplete(e.target.value);
    });

    filterUlNotesInput.addEventListener('focus', () => {
      ulNotesSelectedIndex = -1;
      updateUlNotesAutocomplete(filterUlNotesInput.value);
    });

    filterUlNotesInput.addEventListener('keydown', (e) => {
      const options = filterUlNotesAutocomplete.querySelectorAll('.band-option');
      if (options.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        ulNotesSelectedIndex = Math.min(ulNotesSelectedIndex + 1, options.length - 1);
        updateUlNotesSelection(options);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        ulNotesSelectedIndex = Math.max(ulNotesSelectedIndex - 1, -1);
        updateUlNotesSelection(options);
      }
    });

    filterUlNotesInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const options = filterUlNotesAutocomplete.querySelectorAll('.band-option');
        if (ulNotesSelectedIndex >= 0 && ulNotesSelectedIndex < options.length) {
          addUlNote(options[ulNotesSelectedIndex].getAttribute('data-note'));
        } else if (options.length > 0) {
          addUlNote(options[0].getAttribute('data-note'));
        }
      }
    });

    filterUlNotesInput.addEventListener('blur', () => {
      setTimeout(() => filterUlNotesAutocomplete.classList.remove('show'), 200);
    });

    filterDlNotesInput.addEventListener('input', (e) => {
      dlNotesSelectedIndex = -1;
      updateDlNotesAutocomplete(e.target.value);
    });

    filterDlNotesInput.addEventListener('focus', () => {
      dlNotesSelectedIndex = -1;
      updateDlNotesAutocomplete(filterDlNotesInput.value);
    });

    filterDlNotesInput.addEventListener('keydown', (e) => {
      const options = filterDlNotesAutocomplete.querySelectorAll('.band-option');
      if (options.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        dlNotesSelectedIndex = Math.min(dlNotesSelectedIndex + 1, options.length - 1);
        updateDlNotesSelection(options);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        dlNotesSelectedIndex = Math.max(dlNotesSelectedIndex - 1, -1);
        updateDlNotesSelection(options);
      }
    });

    filterDlNotesInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const options = filterDlNotesAutocomplete.querySelectorAll('.band-option');
        if (dlNotesSelectedIndex >= 0 && dlNotesSelectedIndex < options.length) {
          addDlNote(options[dlNotesSelectedIndex].getAttribute('data-note'));
        } else if (options.length > 0) {
          addDlNote(options[0].getAttribute('data-note'));
        }
      }
    });

    filterDlNotesInput.addEventListener('blur', () => {
      setTimeout(() => filterDlNotesAutocomplete.classList.remove('show'), 200);
    });

    bandModeAnyOf.addEventListener('click', () => {
      bandsMode = 'anyOf';
      bandModeAnyOf.classList.add('active');
      bandModeAtLeast.classList.remove('active');
      bandModeOnly.classList.remove('active');
      if (selectedBands.length > 0) applyFilter();
    });

    bandModeAtLeast.addEventListener('click', () => {
      bandsMode = 'atLeast';
      bandModeAtLeast.classList.add('active');
      bandModeAnyOf.classList.remove('active');
      bandModeOnly.classList.remove('active');
      if (selectedBands.length > 0) applyFilter();
    });

    bandModeOnly.addEventListener('click', () => {
      bandsMode = 'only';
      bandModeOnly.classList.add('active');
      bandModeAnyOf.classList.remove('active');
      bandModeAtLeast.classList.remove('active');
      if (selectedBands.length > 0) applyFilter();
    });

    carrierModeExactly.addEventListener('click', () => {
      carriersMode = 'exactly';
      carrierModeExactly.classList.add('active');
      carrierModeAtLeast.classList.remove('active');
      carrierModeUpTo.classList.remove('active');
      if (filterCarriersInput.value) applyFilter();
    });

    carrierModeAtLeast.addEventListener('click', () => {
      carriersMode = 'atLeast';
      carrierModeAtLeast.classList.add('active');
      carrierModeExactly.classList.remove('active');
      carrierModeUpTo.classList.remove('active');
      if (filterCarriersInput.value) applyFilter();
    });

    carrierModeUpTo.addEventListener('click', () => {
      carriersMode = 'upTo';
      carrierModeUpTo.classList.add('active');
      carrierModeExactly.classList.remove('active');
      carrierModeAtLeast.classList.remove('active');
      if (filterCarriersInput.value) applyFilter();
    });

    numBandsModeExactly.addEventListener('click', () => {
      numBandsMode = 'exactly';
      numBandsModeExactly.classList.add('active');
      numBandsModeAtLeast.classList.remove('active');
      numBandsModeUpTo.classList.remove('active');
      if (filterNumBandsInput.value) applyFilter();
    });

    numBandsModeAtLeast.addEventListener('click', () => {
      numBandsMode = 'atLeast';
      numBandsModeAtLeast.classList.add('active');
      numBandsModeExactly.classList.remove('active');
      numBandsModeUpTo.classList.remove('active');
      if (filterNumBandsInput.value) applyFilter();
    });

    numBandsModeUpTo.addEventListener('click', () => {
      numBandsMode = 'upTo';
      numBandsModeUpTo.classList.add('active');
      numBandsModeExactly.classList.remove('active');
      numBandsModeAtLeast.classList.remove('active');
      if (filterNumBandsInput.value) applyFilter();
    });

    function applyFilter() {
      const activeProps = Object.keys(propState).filter(k => propState[k]);
      vscode.postMessage({
        command: 'filter',
        bcId: filterBcIdInput.value,
        bands: selectedBands,
        bandsMode: bandsMode,
        carriers: filterCarriersInput.value,
        carriersMode: carriersMode,
        numBands: filterNumBandsInput.value,
        numBandsMode: numBandsMode,
        properties: activeProps,
        modifiedOnly: modifiedOnly,
        ulNotes: selectedUlNotes,
        dlNotes: selectedDlNotes
      });
    }

    actionFilterBtn.addEventListener('click', applyFilter);
    actionClearBtn.addEventListener('click', () => {
      filterBcIdInput.value = '';
      selectedBands = [];
      selectedUlNotes = [];
      selectedDlNotes = [];
      bandsMode = 'atLeast';
      bandModeAtLeast.classList.add('active');
      bandModeAnyOf.classList.remove('active');
      bandModeOnly.classList.remove('active');
      carriersMode = 'exactly';
      carrierModeExactly.classList.add('active');
      carrierModeAtLeast.classList.remove('active');
      carrierModeUpTo.classList.remove('active');
      filterCarriersInput.value = '';
      numBandsMode = 'exactly';
      numBandsModeExactly.classList.add('active');
      numBandsModeAtLeast.classList.remove('active');
      numBandsModeUpTo.classList.remove('active');
      filterNumBandsInput.value = '';
      propState = { intraBand: true, interBand: true, fr1: true, fr2: true, cont: true, nonCont: true, nr: false, sul: true };
      updateToggleState(propIntraBand, true);
      updateToggleState(propInterBand, true);
      updateToggleState(propFr1, true);
      updateToggleState(propFr2, true);
      updateToggleState(propCont, true);
      updateToggleState(propNonCont, true);
      updateToggleState(propNR, false);
      updateToggleState(propSUL, true);
      modifiedOnly = false;
      updateToggleState(gitModifiedOnly, false);
      renderBandChips();
      renderUlNotesChips();
      renderDlNotesChips();
      vscode.postMessage({ command: 'clear' });
    });

    filterBcIdInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') applyFilter();
    });
    filterCarriersInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') applyFilter();
    });
    filterNumBandsInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') applyFilter();
    });
  