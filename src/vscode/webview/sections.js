/*
 * Foldable sections of the options area ("Releases and CRs", "Export"): one open at a time.
 * Runs in the preview webview (side bar). previewView.js reads this file and puts it into the page
 * inside a nonce'd <script>. Provides: __spSectionOpen, __spOpenSection.
 */
(function () {
  const api = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
  const secs = Array.from(document.querySelectorAll('.sp-sec'));
  const saved = ((api.getState && api.getState()) || {}).sections || {};
  const save = () => {
    if (!api.getState) return;
    const st = api.getState() || {};
    st.sections = {};
    secs.forEach(s => { st.sections[s.dataset.sec] = s.classList.contains('sp-open'); });
    api.setState(st);
  };
  const opened = (name) => {
    if (name === 'rel') api.postMessage({ type: 'spRelInit' });
    if (name === 'export') api.postMessage({ type: 'spExportInit', refresh: true });
  };
  // Restore the open section (only one, also if an older state had several open)
  const savedOpen = secs.find(s => saved[s.dataset.sec])
  secs.forEach(s => {
    if (s === savedOpen) s.classList.add('sp-open');
    s.querySelector('.sp-sec-head').addEventListener('click', () => {
      s.classList.toggle('sp-open');
      // One section at a time: opening one folds the others
      if (s.classList.contains('sp-open')) secs.forEach(o => { if (o !== s) o.classList.remove('sp-open'); });
      save();
      if (s.classList.contains('sp-open')) opened(s.dataset.sec);
    });
  });
  window.__spOpenSection = (name) => {
    const s = secs.find(x => x.dataset.sec === name);
    if (s && !s.classList.contains('sp-open')) {
      s.classList.add('sp-open');
      secs.forEach(o => { if (o !== s) o.classList.remove('sp-open'); });
      save();
    }
  };
  window.__spSectionOpen = (name) => { const s = secs.find(x => x.dataset.sec === name); return !!(s && s.classList.contains('sp-open')); };
})();
