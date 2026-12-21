/*
 * Header of the preview: title, buttons (outline, tracked changes, Changes, Multi/Live, Check,
 * close) and the options area (⋯).
 * Runs in the preview webview (side bar). previewView.js reads this file and puts it into the page
 * inside a nonce'd <script>. Initial state: window.__spHeaderInitial (from previewView.js).
 * Provides: __spHeaderHeight, __spExpandHeader, __spCollapseHeader (used by the other parts).
 */
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const header = document.getElementById('sp-header');
  const $ = (id) => document.getElementById(id);
  window.__spHeaderHeight = () => header ? header.offsetHeight : 0;
  const pad = () => {
    document.body.style.paddingTop = (header.offsetHeight + 8) + 'px';
    if (window.__spOutlineLayout) window.__spOutlineLayout();
  };
  let state = window.__spHeaderInitial || {};
  // The unfolded options area (export form) stays open across reloads (live update while typing)
  function saveExpanded() {
    if (!api.getState) return;
    const st = api.getState() || {};
    st.headerExpanded = header.classList.contains('sp-expanded');
    api.setState(st);
  }
  if (((api.getState && api.getState()) || {}).headerExpanded || window.__spExportExpand) header.classList.add('sp-expanded');
  if (window.__spExportExpand) saveExpanded();
  // Options area and outline exclude each other (both open crowd the view and overlap)
  window.__spExpandHeader = () => { header.classList.add('sp-expanded'); saveExpanded(); pad(); if (window.__spOutlineClose) window.__spOutlineClose(); };
  window.__spCollapseHeader = () => { if (!header.classList.contains('sp-expanded')) return; header.classList.remove('sp-expanded'); saveExpanded(); pad(); };
  function render() {
    $('sp-title').textContent = state.title || '';
    $('sp-title').title = state.title || '';
    $('sp-prev').disabled = !state.canNavigate;
    $('sp-next').disabled = !state.canNavigate;
    $('sp-track').classList.toggle('sp-on', !!state.tracking);
    $('sp-track').textContent = state.tracking ? 'Changes \u2713' : 'Changes';
    $('sp-track').disabled = !!state.isMulti;
    $('sp-multi').style.display = state.isMulti ? 'none' : '';
    $('sp-live').style.display = state.isMulti ? '' : 'none';
    $('sp-follow').checked = state.followDiff !== false;
    pad();
  }
  const cmd = (command) => api.postMessage({ type: 'spCommand', command });
  $('sp-prev').addEventListener('click', () => cmd('specpress.previousChange'));
  $('sp-next').addEventListener('click', () => cmd('specpress.nextChange'));
  $('sp-track').addEventListener('click', () => cmd(state.tracking ? 'specpress.disableChangeTracking' : 'specpress.toggleChangeTracking'));
  $('sp-multi').addEventListener('click', () => cmd('specpress.chooseMultiPreview'));
  $('sp-live').addEventListener('click', () => api.postMessage({ type: 'spLive' }));
  $('sp-check').addEventListener('click', () => cmd('specpress.checkSpecLinks'));
  $('sp-close').addEventListener('click', () => api.postMessage({ type: 'spClosePreview' }));
  $('sp-expand').addEventListener('click', () => {
    header.classList.toggle('sp-expanded');
    saveExpanded();
    pad();
    if (header.classList.contains('sp-expanded') && window.__spOutlineClose) window.__spOutlineClose();
    // Opening the options: fresh version list (tags, branches, commits) for the export form
    if (header.classList.contains('sp-expanded')) api.postMessage({ type: 'spExportInit', refresh: true });
  });
  $('sp-follow').addEventListener('change', (e) => api.postMessage({ type: 'spSetFollowDiff', value: e.target.checked }));
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'spHeader') { state = e.data.state || {}; render(); }
  });
  window.addEventListener('resize', pad);
  render();
})();
