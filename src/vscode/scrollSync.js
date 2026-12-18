// acquireVsCodeApi() may only be called once per page; the preview header (previewView.js) shares it.
const vscode = window.__spVscode || (window.__spVscode = acquireVsCodeApi());
// Height of the fixed preview header (previewView.js) that covers the top of the viewport.
const headerH = () => (typeof window.__spHeaderHeight === 'function' ? window.__spHeaderHeight() : 0);
let scrollingCount = 0;  // counter instead of boolean to avoid stuck-scroll from re-entrant events
let scrollRafPending = false;
let lastScrollTop = 0;
let loadingPrevious = false;
// Suppresses edge-triggered lazy-loading (loadPrevious/loadNext) and scroll reporting
// until the preview has been positioned at its intended target after a (re)load. This
// stops the transient scrolls produced by a reload (reset-to-0 on load, and the anchor
// restore) from reaching the extension, where they would reset the cross-file debounce
// or schedule a switch to the wrong file. Resets to false on every reload because this
// whole script re-executes when webview.html is reassigned.
let initialPositioned = false;
// Set once we have asked the extension to load more following files because the target
// could not reach the top for lack of content below. Resets on reload (script re-runs).
let fillBelowRequested = false;

/**
 * Returns annotated elements for a given file (or all if sourceFile is null), in DOM order.
 */
function getAnnotatedElements(sourceFile) {
  const all = Array.from(document.querySelectorAll('[data-source-line]'));
  if (!sourceFile) return all;
  return all.filter(el => el.getAttribute('data-source-file') === sourceFile);
}

/**
 * Interpolates a pixel scroll-Y for a fractional line number using the two
 * annotated elements that bracket it. Returns null if no elements found.
 */
function lineToScrollY(fractionalLine, sourceFile) {
  const els = getAnnotatedElements(sourceFile);
  if (!els.length) return null;

  let before = null, after = null;
  for (const el of els) {
    const line = parseInt(el.getAttribute('data-source-line'));
    if (line <= fractionalLine) before = el;
    else { after = el; break; }
  }

  if (!before) return els[0].getBoundingClientRect().top + window.scrollY;

  const beforeLine = parseInt(before.getAttribute('data-source-line'));
  const afterLine = after ? parseInt(after.getAttribute('data-source-line')) : beforeLine + 1;
  const fraction = afterLine === beforeLine ? 0 : (fractionalLine - beforeLine) / (afterLine - beforeLine);
  const beforeY = before.getBoundingClientRect().top + window.scrollY;
  const afterY = after ? (after.getBoundingClientRect().top + window.scrollY) : beforeY + before.offsetHeight;
  return beforeY + fraction * (afterY - beforeY);
}

/** Scrolls the webview so that fractionalLine is at the top of the viewport (below the header). */
function scrollToLine(fractionalLine, sourceFile) {
  const y = lineToScrollY(fractionalLine, sourceFile);
  if (y !== null) {
    window.scrollTo(0, y - headerH());
    if (isClampedBelow(y - headerH())) requestFillBelow();
  }
}

/**
 * Scrolls the webview so that fractionalLine sits at a given fraction of the viewport
 * height (0 = top, 0.5 = vertically centered), clamped to the document's scrollable
 * range. Used for cursor-driven sync, where we want the corresponding preview content
 * visible "side-by-side" with the cursor rather than always pinned to the top — this
 * matters when a single source line (e.g. a large image) spans much more height in the
 * preview than in the editor.
 */
function scrollToLineAt(fractionalLine, sourceFile, viewportFraction) {
  const y = lineToScrollY(fractionalLine, sourceFile);
  if (y === null) return;
  const h = headerH();
  const target = y - h - (window.innerHeight - h) * viewportFraction;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  window.scrollTo(0, Math.min(maxScroll, Math.max(0, target)));
}

/** Re-applies a positioning function while the page's images load; stops when the user scrolls. */
function keepApplying(position) {
  let lastSet = -1;
  let cancelled = false;
  const apply = () => {
    if (cancelled) return;
    const cur = window.pageYOffset || document.documentElement.scrollTop;
    if (lastSet >= 0 && Math.abs(cur - lastSet) > 4) { cancelled = true; return; }
    scrollingCount++;
    position();
    positionCursorBar();
    lastSet = window.pageYOffset || document.documentElement.scrollTop;
    setTimeout(() => scrollingCount = Math.max(0, scrollingCount - 1), 30);
  };
  apply();
  Array.from(document.images || []).forEach(img => {
    if (!img.complete) {
      img.addEventListener('load', apply, { once: true });
      img.addEventListener('error', apply, { once: true });
    }
  });
  setTimeout(apply, 150);
  setTimeout(apply, 400);
}

/**
 * True if the preview of the source line is already roughly where the cursor sync wants
 * it: inside the visible area and within CURSOR_TOLERANCE of the target height. Moving the
 * cursor through short and long paragraphs (e.g. a bullet list) then does not shift the
 * preview a little up and down on every step; it only scrolls when the line drifts away.
 */
const CURSOR_TOLERANCE = 0.2;
function isNearCursorTarget(fractionalLine, sourceFile, viewportFraction) {
  const y = lineToScrollY(fractionalLine, sourceFile);
  if (y === null || !isLineVisible(fractionalLine, sourceFile)) return false;
  const h = headerH();
  const height = window.innerHeight - h;
  const current = y - window.scrollY - h;
  return Math.abs(current - height * viewportFraction) <= height * CURSOR_TOLERANCE;
}

/** True if the preview of the source line lies well inside the visible area (below the header). */
function isLineVisible(fractionalLine, sourceFile) {
  const y = lineToScrollY(fractionalLine, sourceFile);
  if (y === null) return false;
  const h = headerH();
  const top = window.scrollY + h;
  const height = window.innerHeight - h;
  return y >= top + height * 0.05 && y <= top + height * 0.9;
}

// ── Position anchor that survives reloads ───────────────────────────────────────────
// Reassigning webview.html (live update while typing) reloads the page at the top. The
// page stores the element at the top of its viewport (source file/line plus pixel offset)
// in the webview state, which survives the reload, so the preview can return to exactly
// where it was instead of jumping to a computed position.
const canStore = typeof vscode.getState === 'function' && typeof vscode.setState === 'function';
let anchorRafPending = false;
function saveAnchor() {
  if (!canStore || anchorRafPending || !initialPositioned) return;
  anchorRafPending = true;
  requestAnimationFrame(() => {
    anchorRafPending = false;
    const h = headerH();
    for (const el of document.querySelectorAll('[data-source-line]')) {
      const r = el.getBoundingClientRect();
      if (r.bottom > h) {
        const st = vscode.getState() || {};
        st.anchor = { file: el.getAttribute('data-source-file'), line: parseInt(el.getAttribute('data-source-line')) || 0, delta: r.top - h };
        vscode.setState(st);
        return;
      }
    }
  });
}
window.addEventListener('scroll', saveAnchor, { passive: true });

/** Scrolls so the stored anchor element is where it was. Returns false if not possible. */
function restoreAnchor(anchor) {
  if (!anchor) return false;
  let best = null, bestDist = Infinity;
  document.querySelectorAll('[data-source-line]').forEach(el => {
    if (el.getAttribute('data-source-file') !== anchor.file) return;
    const d = Math.abs((parseInt(el.getAttribute('data-source-line')) || 0) - anchor.line);
    if (d < bestDist) { bestDist = d; best = el; }
  });
  if (!best || bestDist > 3) return false;
  window.scrollTo(0, best.getBoundingClientRect().top + window.scrollY - headerH() - anchor.delta);
  return true;
}

/**
 * After a live update: return to the stored position; only if the edited line would then
 * not be visible, place it at its relative height (as the cursor sync does).
 */
function restoreAnchorOrCursor(fractionalLine, sourceFile, viewportFraction) {
  const anchor = canStore ? (vscode.getState() || {}).anchor : null;
  keepApplying(() => {
    if (!restoreAnchor(anchor) || !isLineVisible(fractionalLine, sourceFile)) {
      scrollToLineAt(fractionalLine, sourceFile, viewportFraction);
    }
  });
}

/**
 * True when the page cannot scroll far enough to place pixel offset `y` at the top of
 * the viewport, i.e. there is less than one viewport of content below `y`.
 */
function isClampedBelow(y) {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  return y > maxScroll + 2;
}

/**
 * Asks the extension to render more following files so a short target can reach the top.
 * Guarded to fire once per render (the flag resets when the webview reloads).
 */
function requestFillBelow() {
  if (fillBelowRequested) return;
  fillBelowRequested = true;
  vscode.postMessage({ type: 'ensureContentBelow' });
}

/**
 * Scrolls `el` to the top of the viewport and keeps it there while content below
 * finishes loading.
 *
 * A short section positioned at webviewReady can clamp partway down the page because
 * the subsequent files below it are still growing (their images / async layout haven't
 * settled yet), and the one-shot scroll is never re-applied once they expand. This
 * re-applies the scroll on each image load and via a few timed retries, so the target
 * ends up at the top using the real subsequent content — no blank spacer needed.
 *
 * Each re-apply is guarded: if the current scroll no longer matches the last value we
 * set, the user has scrolled manually and we stop, so we never fight the user.
 */
function scrollElementToTop(el) {
  let lastSet = -1;
  let cancelled = false;

  const apply = () => {
    if (cancelled || !el.isConnected) return;
    const cur = window.pageYOffset || document.documentElement.scrollTop;
    if (lastSet >= 0 && Math.abs(cur - lastSet) > 4) { cancelled = true; return; }
    const y = el.getBoundingClientRect().top + window.scrollY - headerH();
    scrollingCount++;
    window.scrollTo(0, y);
    lastSet = window.pageYOffset || document.documentElement.scrollTop;
    setTimeout(() => scrollingCount = Math.max(0, scrollingCount - 1), 30);
    // If the target can't reach the top for lack of content below, ask the extension
    // to load more following files (real content, not a blank spacer).
    if (isClampedBelow(y)) requestFillBelow();
  };

  apply();

  // Re-apply as images below the target finish loading (they grow the content and let
  // a short target reach the top).
  Array.from(document.images || []).forEach(img => {
    if (!img.complete) {
      img.addEventListener('load', apply, { once: true });
      img.addEventListener('error', apply, { once: true });
    }
  });
  // And a few timed retries for other late layout (fonts, reflow).
  setTimeout(apply, 150);
  setTimeout(apply, 400);
  setTimeout(apply, 800);
}

window.addEventListener('load', () => {
  // Wait for mermaid to finish rendering before reporting ready, so the extension's
  // scroll positioning measures the final layout.
  const ready = () => vscode.postMessage({ type: 'webviewReady' });
  if (typeof mermaid !== 'undefined') {
    mermaid.run().then(ready).catch(ready);
  } else {
    ready();
  }

  // Fallback: if no positioning message (scrollToFile/scrollTo) arrives shortly after
  // load, enable edge lazy-loading anyway so scroll-driven prepend/append still works
  // for plain reloads that don't reposition.
  setTimeout(() => { initialPositioned = true; }, 800);
});

window.addEventListener('scroll', () => {
  saveAnchor(); // also for programmatic scrolls (cursor sync), see "Position anchor"
  if (scrollingCount > 0) return;

  if (scrollRafPending) return;
  scrollRafPending = true;
  requestAnimationFrame(() => {
    scrollRafPending = false;
    if (scrollingCount > 0) return;

    const currentScrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollingDown = currentScrollTop > lastScrollTop;
    lastScrollTop = currentScrollTop;

    // Find the element at/just above the viewport top and interpolate a fractional
    // line number so the editor tracks the exact scroll position.
    // Both sourceLine and sourceFile are anchored to the same file (the midpoint file)
    // so the line sent to the editor always belongs to the file that's active.
    const elements = Array.from(document.querySelectorAll('[data-source-line]'));
    let sourceLine = 0;
    let sourceFile = null;
    let midLine = 0;

    // Determine the active file from the viewport midpoint: the file owning the
    // last annotated element whose top is at or above the midpoint.
    const midY = headerH() + (window.innerHeight - headerH()) / 5;
    let midAbove = null, midBelow = null;
    for (const el of elements) {
      const top = el.getBoundingClientRect().top;
      if (top <= midY) midAbove = el;
      else { midBelow = el; break; }
    }
    sourceFile = midAbove
      ? midAbove.getAttribute('data-source-file')
      : (elements.length ? elements[0].getAttribute('data-source-file') : null);

    // Interpolate midLine (line at the viewport midpoint, within sourceFile)
    if (midAbove && midBelow && midAbove.getAttribute('data-source-file') === midBelow.getAttribute('data-source-file')) {
      const maLine = parseInt(midAbove.getAttribute('data-source-line'));
      const mbLine = parseInt(midBelow.getAttribute('data-source-line'));
      const maY = midAbove.getBoundingClientRect().top;
      const mbY = midBelow.getBoundingClientRect().top;
      const span = mbY - maY;
      midLine = maLine + (span > 0 ? Math.min(1, Math.max(0, (midY - maY) / span)) : 0) * (mbLine - maLine);
    } else {
      midLine = midAbove ? parseInt(midAbove.getAttribute('data-source-line')) : 0;
    }

    // Interpolate sourceLine (line at the viewport top, within sourceFile only)
    // Restrict to elements of sourceFile so a file boundary at the top doesn't
    // bleed a line number from the wrong file into the editor reveal.
    if (sourceFile) {
      const fileEls = elements.filter(el => el.getAttribute('data-source-file') === sourceFile);
      const topY = headerH();
      let topAbove = null, topBelow = null;
      for (const el of fileEls) {
        const top = el.getBoundingClientRect().top;
        if (top <= topY) topAbove = el;
        else { topBelow = el; break; }
      }
      const topAnchor = topAbove || topBelow;
      if (topAnchor) {
        if (topAbove && topBelow) {
          const aLine = parseInt(topAbove.getAttribute('data-source-line'));
          const bLine = parseInt(topBelow.getAttribute('data-source-line'));
          const aY = topAbove.getBoundingClientRect().top;
          const bY = topBelow.getBoundingClientRect().top;
          const span = bY - aY;
          sourceLine = aLine + (span > 0 ? Math.min(1, Math.max(0, (topY - aY) / span)) : 0) * (bLine - aLine);
        } else {
          sourceLine = parseInt(topAnchor.getAttribute('data-source-line'));
        }
      }
    }

    // Find current heading hierarchy
    const headings = document.querySelectorAll('h1, h2, h3, h4, h5, h6');
    let currentHeadings = [];

    for (const h of headings) {
      const rect = h.getBoundingClientRect();
      if (rect.top <= 100 + headerH()) {
        const level = parseInt(h.tagName.substring(1));
        const text = h.textContent.trim();
        currentHeadings = currentHeadings.filter(item => item.level < level);
        currentHeadings.push({ level, text });
      } else {
        // Stop when we reach headings below viewport top
        break;
      }
    }

    // Build heading path, ensuring deepest level is always visible
    // Trim from left if too long (VS Code titles are left-aligned)
    let headingPath = '';
    if (currentHeadings.length > 0) {
      const fullPath = currentHeadings.map(h => h.text).join(' > ');

      // If longer than 60 chars, trim from left to keep deepest levels
      if (fullPath.length > 60 && currentHeadings.length > 1) {
        // Try progressively shorter paths starting from deeper levels
        for (let startIdx = 1; startIdx < currentHeadings.length; startIdx++) {
          const trimmedPath = currentHeadings.slice(startIdx).map(h => h.text).join(' > ');
          if (trimmedPath.length <= 54) { // Leave room for '... > ' prefix
            headingPath = '... > ' + trimmedPath;
            break;
          }
        }
        // If still too long, just show the deepest heading
        if (!headingPath) {
          const deepest = currentHeadings[currentHeadings.length - 1].text;
          headingPath = deepest.length > 60 ? '... > ' + deepest.substring(deepest.length - 54) : deepest;
        }
      } else {
        headingPath = fullPath;
      }
    }

    // Suppress ALL scroll processing until the preview has been positioned at its target
    // (see the initialPositioned comment at the top).
    if (initialPositioned) {
      vscode.postMessage({ type: 'scroll', sourceLine, sourceFile, midLine, scrollingDown, headingPath });

      const docHeight = document.documentElement.scrollHeight;
      const viewportHeight = window.innerHeight;
      const distanceFromTop = currentScrollTop;
      const distanceFromBottom = docHeight - currentScrollTop - viewportHeight;

      if (distanceFromTop < viewportHeight * 0.5 && !loadingPrevious) {
        loadingPrevious = true;
        vscode.postMessage({ type: 'loadPrevious', sourceFile, sourceLine });
      } else if (distanceFromBottom < viewportHeight * 0.5) {
        vscode.postMessage({ type: 'loadNext', count: 2, sourceFile, sourceLine });
      }
    }
  });
});

window.addEventListener('focus', () => {
  vscode.postMessage({ type: 'focus' });
});

// Scrolling with the mouse wheel over the preview (e.g. in the side bar) does not give the
// webview the keyboard focus, so the 'focus' event above does not fire. Any direct use of
// the preview therefore also tells the extension that the user is driving the preview, so
// that the editor follows the preview's scrolling.
let lastUserInput = 0;
function userDrivesPreview() {
  clearCursorLine();
  const now = Date.now();
  if (now - lastUserInput < 200) return;
  lastUserInput = now;
  vscode.postMessage({ type: 'focus' });
}
['wheel', 'mousedown', 'keydown', 'touchstart'].forEach(type =>
  window.addEventListener(type, userDrivesPreview, { passive: true }));

// ── Cursor line highlight ────────────────────────────────────────────────────────────
// While the editor drives the sync (cursor moves, typing), the preview element that
// contains the cursor's source line is highlighted (class sp-cursor-line, styled by the
// preview header CSS), so the edited line is easy to find. Cleared when the user drives
// the preview.
let cursorEl = null;
function highlightCursorLine(fractionalLine, sourceFile) {
  let best = null;
  for (const el of getAnnotatedElements(sourceFile)) {
    if (parseInt(el.getAttribute('data-source-line')) <= fractionalLine) best = el; // innermost/last element starting at or before the line
    else break;
  }
  if (best !== cursorEl) {
    clearCursorLine();
    if (best) { best.classList.add('sp-cursor-line'); cursorEl = best; }
  }
  positionCursorBar();
}
function clearCursorLine() {
  if (cursorEl) cursorEl.classList.remove('sp-cursor-line');
  cursorEl = null;
  const bar = document.getElementById && document.getElementById('sp-cursor-hl');
  if (bar) bar.style.display = 'none';
}
// The highlight is a separate bar over almost the full page width (styled by the preview
// header CSS), so its left/right marks do not cover bullets or numbering of the element.
function positionCursorBar() {
  if (!cursorEl || !document.getElementById || !document.createElement || !document.body) return;
  let bar = document.getElementById('sp-cursor-hl');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'sp-cursor-hl';
    document.body.appendChild(bar);
  }
  const r = cursorEl.getBoundingClientRect();
  bar.style.top = (r.top + window.scrollY - 2) + 'px';
  bar.style.height = (r.height + 4) + 'px';
  bar.style.display = 'block';
}
// Keep the bar on its element when the layout changes (window size, images loading)
window.addEventListener('resize', positionCursorBar);
window.addEventListener('load', positionCursorBar, true);

// ── Tracked change navigation ──────────────────────────────────────────────────────
// Adjacent change markup (e.g. <del>old</del><ins>new</ins>, or consecutive inserted
// paragraphs) forms one change. The change jumped to is placed at CHANGE_ANCHOR_FRACTION
// of the viewport height. Without a previous jump, the search starts at the viewport top.
const CHANGE_SELECTOR = 'ins, del, .diff-ins-block, .diff-del-block';
const CHANGE_ANCHOR_FRACTION = 0.3;
let lastChangeJump = null; // { index, scrollY } of the last jump, to step past clamped targets

function changeGroups() {
  const groups = [];
  const els = Array.from(document.querySelectorAll(CHANGE_SELECTOR))
    .filter(el => !(el.parentElement && el.parentElement.closest(CHANGE_SELECTOR)));
  for (const el of els) {
    const isBlock = el.classList.contains('diff-ins-block') || el.classList.contains('diff-del-block');
    if (!isBlock && !el.textContent.trim() && !el.querySelector('img, svg')) continue; // whitespace-only markup
    const rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    const top = rect.top + window.scrollY;
    const bottom = rect.bottom + window.scrollY;
    const last = groups[groups.length - 1];
    if (last && top <= last.bottom + 8) {
      last.els.push(el);
      last.bottom = Math.max(last.bottom, bottom);
    } else {
      groups.push({ top, bottom, els: [el] });
    }
  }
  return groups;
}

/** Source position of the first annotated element at/below the viewport top (for window slides). */
function viewportTopSource() {
  for (const el of document.querySelectorAll('[data-source-line]')) {
    if (el.getBoundingClientRect().bottom > headerH()) {
      return { sourceFile: el.getAttribute('data-source-file'), sourceLine: parseInt(el.getAttribute('data-source-line')) || 0 };
    }
  }
  return { sourceFile: null, sourceLine: 0 };
}

function flashChange(els) {
  els.forEach(el => el.classList.add('sp-change-flash'));
  setTimeout(() => els.forEach(el => el.classList.remove('sp-change-flash')), 1200);
}

function gotoChange(direction) {
  const groups = changeGroups();
  let index = -1;
  if (lastChangeJump && Math.abs(window.scrollY - lastChangeJump.scrollY) < 2 && groups[lastChangeJump.index]) {
    // Not scrolled since the last jump: step from that change (also works when the
    // target could not be scrolled to the reference line, e.g. at the end of the page)
    index = lastChangeJump.index + direction;
    if (index < 0 || index >= groups.length) index = -1;
  } else {
    // Search from the viewport top: "next" includes changes already visible on screen
    const ref = window.scrollY + headerH();
    if (direction > 0) index = groups.findIndex(g => g.top > ref + 2);
    else for (let i = groups.length - 1; i >= 0; i--) { if (groups[i].top < ref - 2) { index = i; break; } }
  }
  if (index < 0) {
    lastChangeJump = null;
    vscode.postMessage(Object.assign({ type: 'noMoreChanges', direction, total: groups.length }, viewportTopSource()));
    return;
  }
  const g = groups[index];
  window.scrollTo(0, Math.max(0, g.top - headerH() - (window.innerHeight - headerH()) * CHANGE_ANCHOR_FRACTION));
  lastChangeJump = { index, scrollY: window.scrollY };
  flashChange(g.els);
  vscode.postMessage({ type: 'changeNavigated', index: index + 1, total: groups.length });
}

// Cross references ([x](file.md#x.x.1), rendered as <a href="#sec_…" data-ref-file=…>):
// jump to the target if it is part of the rendered preview, otherwise open the target
// file at the referenced line (the preview follows the editor).
window.addEventListener('click', (e) => {
  const link = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
  if (!link) return;
  const id = decodeURIComponent(link.getAttribute('href').slice(1));
  const target = id && document.getElementById(id);
  if (target) {
    e.preventDefault();
    target.scrollIntoView({ block: 'start' });
    return;
  }
  const file = link.getAttribute('data-ref-file');
  if (file) {
    e.preventDefault();
    vscode.postMessage({ type: 'openFile', sourceFile: file, sourceLine: parseInt(link.getAttribute('data-ref-line')) || 0 });
  }
});

window.addEventListener('dblclick', (e) => {
  let el = e.target;
  while (el && !el.getAttribute('data-source-file')) {
    el = el.parentElement;
  }
  if (!el) return;
  const sourceLine = parseInt(el.getAttribute('data-source-line')) || 0;
  const sourceFile = el.getAttribute('data-source-file') || null;
  vscode.postMessage({ type: 'openFile', sourceLine, sourceFile });
});

window.addEventListener('contextmenu', (e) => {
  let el = e.target;
  while (el && !el.getAttribute('data-source-line')) {
    el = el.parentElement;
  }
  if (!el) return;
  vscode.postMessage({
    type: 'contextTarget',
    sourceLine: parseInt(el.getAttribute('data-source-line')),
    sourceFile: el.getAttribute('data-source-file') || null
  });
});

window.addEventListener('message', event => {
  const message = event.data;
  if (message.type === 'scrollTo') {
    // Editor → preview sync (pure scrolling): scroll the given source line to the top
    // of the viewport. This mirrors "the editor's visible top maps to the preview's
    // visible top", which feels natural while scrolling either pane.
    scrollingCount++;
    initialPositioned = true;
    scrollToLine(message.sourceLine, message.sourceFile);
    setTimeout(() => scrollingCount = Math.max(0, scrollingCount - 1), 100);
  } else if (message.type === 'scrollToCursor') {
    // Editor → preview sync (cursor-driven): bring the cursor's line into view
    // side-by-side with the viewport rather than pinning it to the top. This matters
    // when a single source line (e.g. a large image or diagram) spans much more
    // height in the preview than the one line it occupies in the editor — pinning it
    // to the top would otherwise hide the content next to where the user is typing.
    scrollingCount++;
    initialPositioned = true;
    const fraction = typeof message.viewportFraction === 'number' ? message.viewportFraction : 0.4;
    if (message.settle) restoreAnchorOrCursor(message.sourceLine, message.sourceFile, fraction);
    // Typing in the same line: leave the preview alone while that line is visible.
    // Cursor moves: only scroll when the line has drifted away from its target height.
    else if (message.sameLine ? !isLineVisible(message.sourceLine, message.sourceFile)
      : !isNearCursorTarget(message.sourceLine, message.sourceFile, fraction)) scrollToLineAt(message.sourceLine, message.sourceFile, fraction);
    highlightCursorLine(message.sourceLine, message.sourceFile);
    setTimeout(() => scrollingCount = Math.max(0, scrollingCount - 1), 100);
  } else if (message.type === 'gotoChange') {
    // Jump to the next/previous tracked change (toolbar buttons, Alt+F5 / Shift+Alt+F5)
    gotoChange(message.direction > 0 ? 1 : -1);
  } else if (message.type === 'scrollToFile') {
    // Position the preview at a specific file+line: initial open, live-update re-anchor,
    // and lazy-load slide restore all use this.
    const file = message.file;
    const line = message.line || 0;
    let best = null;
    let bestDist = Infinity;
    document.querySelectorAll('[data-source-file]').forEach(el => {
      if (el.getAttribute('data-source-file') === file) {
        const elLine = parseInt(el.getAttribute('data-source-line')) || 0;
        const dist = Math.abs(elLine - line);
        if (dist < bestDist) { bestDist = dist; best = el; }
      }
    });
    if (best) {
      // Position the target at the TOP of the viewport (not centered) and keep it there
      // while subsequent files below finish loading, so a short section isn't left
      // partway down the page.
      scrollElementToTop(best);
    }
    // Whether or not a match was found, allow edge-loading / scroll reporting to proceed.
    initialPositioned = true;
  }
});
