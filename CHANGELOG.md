# Changelog

All notable changes to the SpecPress Extension for VS Code will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.3] - 2026-12-22

### Added

- **New specification workspace** - "SpecPress: Initialize New Specification Workspace" (Command Palette; Explorer context menu while the workspace is empty; *Initialize new specification* in the SpecPress Preview side bar while no `specpress.specificationRootPath` is configured) populates an empty workspace folder (a `.git` folder is allowed) after a confirmation: specification root `specification` with `00 preface/02 Contents.md` (table of contents placeholder), `03 Foreword.md`, `04 References.md`, `01 Introduction.md`, `assets/specFrontPage.json` and `history/`; the folders `comments`, `cached` and `export`; `.vscode/settings.json` with the SpecPress settings, the markdownlint rules (`markdownlint.config`) and the replacement of curly quotes on save; `README.md`, `.gitignore` and `.gitattributes`. It asks for the release in which the specification is introduced (default 20), writes it as `INITIAL_RELEASE` into the front page data and sets up git with `Rel-<release>` as the first branch and no `main` (`git init` if there is no repository; in an empty clone the unborn `main` is replaced; a repository with commits is left alone; nothing is committed). In a non-empty folder the command stops with an error; existing files are never overwritten. Afterwards, `specFrontPage.json` is opened in the editor and a dialog asks to fill in the front page information; the side bar switches to *Enable preview* without a reload.
- **Create new CR branch** - In "Releases and CRs", the button *Create new CR branch* (enabled once a release branch such as *Rel-20* is chosen; not for *main*) asks for CR number, source company and title, creates the branch `CR####_COMPANY_TITLE` from the latest published version of the release (after the uncommitted-changes dialog of a branch switch, if needed; an existing branch of that name is offered for switching instead), switches to it and writes `history/CRxxxx.json` with `CR`, `Title`, `Source to WG` and `Release`. The file opens in the editor, and a dialog lists the fields still to be filled in.
- **"Release" of a CR is checked against its branch** - "Releases and CRs" and the export with the CR cover page warn if the CR branch was created from another release branch than `Release` in `CRxxxx.json` says, as long as the branch `Rel-<Release>` exists.
- **Curly quotation marks in the specification are marked and replaced** (specpress `findCurlyQuotes`, `replaceCurlyQuotes`) - Curly quotes in the markdown files of the specification (outside code blocks and inline code) are warnings in the editor and the Problems panel, with quick fixes for one quote or all in the file. The code action `source.fixAll.specpress` replaces them all; with `"editor.codeActionsOnSave": { "source.fixAll.specpress": "explicit" }` (for `[markdown]`) on every save. This replaces the custom markdownlint rule (JavaScript in the repository) of the example specification.

### Changed

- **RELEASE, VERSION and DATE of the specification front page are derived from git** (specpress `deriveFrontPageFields`, `withFrontPageFields`) - instead of being maintained in `specFrontPage.json` (values there are ignored). RELEASE: the release branch of the shown version (the working copy's or the given branch `Rel-N`; else the lowest release branch that contains the commit; else, on a CR branch, the release branch it was created from). VERSION: the latest version tag (`x.y.z`) reachable from the commit; on a CR branch the latest of its release branch, as "Current version" of the CR cover page. DATE: the month of the commit (working copy: HEAD). Unknown values (no git, no commit, the branch *main*) are shown as `??`. Used in the live and multi-page previews, the extension's exports and the CLI exports; the export CLIs have a new option `--branch` (the CI template passes `CI_COMMIT_BRANCH` and fetches the branches and tags for the normal export). The front page data gets `INITIAL_RELEASE` (the release in which the specification was introduced, not shown).
- **"Specification" of the CR cover page is derived** (specpress `specificationOf`, `withSpecification`) - Taken from `SPEC_NUMBER` of the front page data (e.g. "TS 38.413" gives "38.413"; for exports of another version from that version's front page data) in the previews, the extension's exports and the CLI/CI exports (`--front-page-data`; the CI template now also passes `FRONT_PAGE_DATA` to the DIFF exports). The `finalize-cr` CI job writes it into the approved `CR####.json` (`cr-fields.js --front-page-data`). "Specification" is no longer a required field of `CRxxxx.json`; a value in the file is replaced by the derived one, and is kept if the front page has no number.

**Updating existing specification repositories:** remove `RELEASE`, `VERSION` and `DATE` from `specFrontPage.json` and add `INITIAL_RELEASE`; keep the specification on `Rel-N` branches (on *main*, the front page shows `Release ??`); take over the new `ci_templates/.gitlab-ci.yml` (branch and tags for the front page, `FRONT_PAGE_DATA` for the DIFF exports and `finalize-cr`). The custom markdownlint rule (`.markdownlint/`, `customRules`) can be replaced by the setting above.

## [0.9.2] - 2026-12-21

### Fixed

- **Test of the export form failed without Word and LibreOffice** (e.g. on the GitHub runner, which stopped the release of 0.9.1): the test of the CR cover page of another branch assumed a DOCX backend for a DIFF of two versions. The export form tests now use a fixed backend and also check the case without one. No change of the extension itself.

## [0.9.1] - 2026-12-21

### Added

- **"Clauses affected" of the CR cover page is computed** (specpress `computeClausesAffected`, `changedClauses`) — The clauses that differ between the branch point of the CR branch with its target release (`Release`, else `Current version`, else *main*) and the CR's version, in document order; a clause whose subsections all changed is listed instead of them. Shown in the CR preview, the cover page in the live and multi-page preview, the extension's HTML/DOCX exports (for the exported version) and the CLI/CI DIFF exports (from `--base` and the last revision; single exports with `--clauses-base <ref>`). The `finalize-cr` CI job writes them into the approved `CR####.json` for the change history table (new CLI `lib/cli/cr-fields.js`; the job now uses the `node:20-alpine` image). "Clauses affected" is no longer a required field of `CRxxxx.json` and is not filled in by authors (a value in the file is replaced by the computed one).
- **"Current version" of the CR cover page is derived** (specpress `deriveCurrentVersion`) — The latest version tag (x.y.z; TDoc tags are ignored) of the release branch `Rel-<Release>`; if that branch does not exist yet (no version of the new release published), the previous release branch is used, and so on, finally *main*. Remote-tracking branches (e.g. `origin/Rel-20`) count if there is no local branch. Shown in the previews, the extension's and the CLI/CI exports; the `finalize-cr` CI job writes it into the approved `CR####.json` (`lib/cli/cr-fields.js`). "Current version" is no longer a required field of `CRxxxx.json`; a value in the file is replaced by the derived one. "Releases and CRs" and exports with the CR cover page therefore no longer warn about an outdated or mismatching "Current version", only if `Release` is missing or if the latest version is not merged into the CR branch.
- **"Date" of the CR cover page is optional** (specpress `commitDateSync`, `withDate`) — If `CRxxxx.json` has no "Date", the cover page shows the date of the last commit of the CR branch (previews and exports of the working copy: HEAD; exports of another version: that commit). The `finalize-cr` CI job writes the date of the last commit of the merged CR branch (the second parent of the merge commit, else HEAD) into the approved `CR####.json` (`cr-fields.js --date-of <ref>`). A date given in the file is kept.
- **DIFF of a CR as merged into the latest target branch** (specpress `crDiffVersions`, new CLI `lib/cli/cr-diff-versions.js`) — The DIFF of a CR now compares the latest target branch (`Rel-<Release>` of the CR meta data, else *main*) with the CR as merged into it. Git computes this "virtual merge" without changing any branch (`git merge-tree`, stored as a commit on no branch; git 2.38 or later), so the DIFF shows exactly what the CR changes on top of the latest target, also before the target was merged into the CR branch. If the CR conflicts with the target, the DIFF falls back to the branch point and the conflicting files are named; for a merged CR, the target before the merge and the commit that brought the CR in are compared (the merge commit; after a squash or rebase merge, the first commit of the target that contains all changes of the CR), so the DIFF can be rebuilt afterwards. The CI template's DIFF exports use these versions (with a warning on conflicts); in the export form, the highlighted button *CR DIFF against its target* (on CR branches) sets them. The DIFF of the changes within the branch can still be chosen in the form.

### Security

- **Webviews accept only the extension's own scripts** — The preview, the comment, filter and band combination views, the JsonTable editor and the mermaid renderer now have a Content-Security-Policy: scripts need a nonce that only the extension's own script elements carry. Scripts and inline event handlers in rendered content (raw HTML in markdown, JSON tables, comments) no longer run. The comment detail view no longer uses inline `onclick` handlers.
- **Comment hovers can no longer run arbitrary commands** — The hover of a commented line showed the comment text as trusted markdown, so a `command:` link in a (shared) comment file could run any VS Code command when clicked. Only the command that opens the comment in the side bar is allowed now; author names are escaped.
- **Git references are no longer passed to a shell** — A commit reference typed into the version picker (change tracking, exports) was inserted into a shell command. References are now resolved with `git rev-parse --verify` without a shell; references starting with `-` are rejected. Word and the file manager are started without a shell, too.
- **Commit cache folders are always named after the commit hash** — The commit unpacked for change tracking, exports and the link check was stored in a temp folder named after the typed reference, and that folder is deleted when incomplete: a reference such as `..` could have deleted the system's temp folder. The reference is now resolved to its hash first (via specpress `createCommitResolver`), and only a folder named after a commit hash is deleted.
- **Values inserted into HTML are escaped** (via specpress `escapeHtml`) — table of contents entries, the code of mermaid/MSC-Gen diagrams and JsonTable fences that cannot be rendered, the source file attribute of ASN.1 blocks, the CR cover page fields TDoc Number, Specification, Current version, Date, Category and Release, the front page values, the CR revision in the change history, and author names and comment IDs in the comment view. JsonTable column alignments other than `left`, `center` and `right` are ignored.
- **JsonTable editor** — Cells no longer render raw HTML, and messages from the editor's webview are checked (row and column indices, column keys such as `__proto__` are rejected).
- **`specpress.renderers` only from the user settings** — The custom renderers are JavaScript run in the extension host; values from workspace settings (e.g. a cloned repository's `.vscode/settings.json`) are ignored now.
- **Comment links are checked** — "Show comment" from a hover and "JSON" in the comment view only open comment files of the configured specification roots.

### Changed

- **DOCX export parses markdown like the preview** (via specpress `createSpecMarkdownIt`) — URLs become links, typographic replacements apply (`--` → –, `...` → …, `(c)` → ©; quotes stay straight), emoji are shown, task list items `- [ ]` / `- [x]` get a ballot box (☐ / ☑), and hard line breaks (two trailing spaces or a backslash) and `<br>` are line breaks. Inline math `$…$` is not changed by the typographer.
- **Captions of mermaid and MSC-Gen diagrams in DOCX** — Only a paragraph starting with "Figure" directly after a diagram is its caption (as in the preview and HTML export), and it keeps its formatting (bold, italic, links). Before, any paragraph after a diagram was exported as plain caption text.
- **Version selection without blocking VS Code** — The branch and version lists of the export form and of the version picker (change tracking) are read with asynchronous git calls (specpress `git()`, new `getGitLogAsync()`), so the editor stays responsive in large repositories while they load.
- **One data model for the CR cover page** (specpress `buildCRCoverViewModel`) — The HTML and DOCX cover pages show the same derived values (CR and revision number, release, affected areas, other specs, impact analysis). "Clauses affected" given as a single string is now shown in HTML too (before only in DOCX). The HTML template is read once instead of on every preview update.
- **Preview header: options easier to find and to use** — The *⋯* button (Releases and CRs; Export) is a highlighted button. Only one of its sections is open at a time: opening one folds the other. While a version list of the export form is open, the options area may use the whole height of the view, so the list is no longer cut off at the lower edge of the header.
- **Versions of a branch without the commits merged in** — In the export form's version list of a branch, "Only commits of this branch (not merged in)" (ticked by default, remembered) lists only the commits made on that branch (`git log --first-parent`): commits that came in by merging e.g. *main* into a feature branch are left out; the merge commits themselves are listed. The version list of a feature/CR branch ends at its **branch point** (the version of *main* or the release it was created from, marked BRANCH POINT); older versions of *main* are no longer listed there.
- **"Release, Version, CR" is now "Releases and CRs"**, laid out in two boxes (no version is chosen there): *Specification releases* (main and the release branches) and *Change requests* (filter, *all releases*, the CR branches), each with its own button in the lower right corner, *Switch to specification Rel-20* and *Switch to CR 'name'*. The buttons are grey until a branch other than the working copy's is chosen. The *CRs of …* button is gone: the CR branches are always listed (those of the chosen release, or all if none is chosen). The heading shows the branch of the working copy also while folded (*selected: main*, *selected: Rel-20*, *selected: CR 'name'*) and follows branch switches outside SpecPress.
- **Merged CR branches are recognised** — On a CR branch that has already been merged into its release branch or *main* (local or remote-tracking: the branch's commit is part of it, or it has the finalized `history/CR####.json` of the CR number, also after a squash merge), "Releases and CRs" and exports with the CR cover page no longer ask to merge the latest version into it; they say that the branch is merged and that further changes need a new CR branch.
- **Outline closed at start, prepared in the background** — The preview's outline no longer reopens after VS Code starts (it stays open across reloads of the preview while typing). While it is closed, its headings are collected in the background (after typing pauses, in short slices that let typing and scrolling go first), so the outline is ready when *Outline* is clicked. The outline and the options area (*⋯*) exclude each other: opening one closes the other (both open crowded the view, and the outline could cover the unfolded options).
- **"Enable preview" without a specification file in the editor** opens the first file of the specification root in the editor and shows its preview, instead of asking to open one.
- **The version picker of change tracking (*Changes*) opens at once** — Its branch list (step 1) is read in the background a few seconds after the start, with a lower process priority, and read again when a branch, a commit or the checked-out branch changes (`.git/HEAD`, `refs/heads`, `packed-refs`). Failed git calls of the picker are reported instead of showing an empty list.
- **Start page of the preview**: the explanation of *Enable preview* is its tooltip now.
- **CR cover page of another branch** — The CR cover page option of the export form and of the multi-page preview follows the exported (newest) version: if it is a commit of a CR branch with `history/CRxxxx.json`, the CR cover page is offered and its meta data is read from that commit (specpress `loadCRCoverPageDataFromCommit`), so a CR can be exported (also as a DIFF and with its derived fields) without switching to its branch. The proposed CR file name uses that meta data, too. In the export form, the cover page is chosen after the versions (above *Sections*).
- **Former export commands hidden** — "SpecPress: Export as DOCX", "Export as HTML" and "Export to HTML" are no longer listed in the Command Palette ("SpecPress: Export" replaced them in 0.9.0); they still work, e.g. from keybindings, and open the export form with the format preset.
- **LibreOffice can be set with `SOFFICE_BIN`** — like `CHROME_BIN` and `MSCGEN_BIN`, for installations outside the usual paths (CLI and CI).
- **Selecting a comment in the Comments view** (e.g. "Show Comment" from a hover, jumping from the detail view) also finds replies below their parent and expands comments with replies; the two copies of this code are merged.
- **Tests on GitHub for every pull request and push to `main`** (`.github/workflows/ci.yml`); before, only the release workflow ran them. The GitHub Actions are pinned to commit SHAs (kept up to date by Dependabot), the release workflow has no default permissions, and the Open VSX token is passed via the environment to a pinned `ovsx` version.
- **The VSIX contains the license files of the bundled packages** (their licenses require the notices; `.vscodeignore` removed them). `documentation/` is no longer packaged (the README links to it on GitHub).
- **Webview scripts and styles in their own files** (`src/vscode/webview/`) instead of JavaScript and CSS in strings: the preview (about 800 of the 1150 lines of `previewView.js`), the comment detail and filter views, the band combination filter, validation and preview, and the JsonTable editor (about 1900 lines in all). The generated pages are unchanged: the files are read once (`webviewAsset`) and put into the nonce'd `<script>` / `<style>` elements.
- **Extension tests on `node:test`** (`test/vscode`) — the 27 files had each their own runner, pass/fail counting and `vscode` hook; they now use `node:test` like the library tests and run in one batch (each file in its own process, failures with stack traces). Shared support in `test/vscode/support/`: a `vscode` mock (`createVscodeMock`, `installVscodeMock`), temporary git repositories (`makeTempRepo`) and a fake DOM for the webview scripts (`createFakeDom`). Three assertions of the comment position tests ran after their test had ended and were never checked; they are awaited now (one of them expected a wrong position and is corrected).
- **Local test runs yield to other work** — `scripts/run-tests.js` runs with "below normal" priority (inherited by all test processes, browsers and Word/LibreOffice) and with half of the CPU cores' worth of library test files in parallel; CI keeps the defaults. Overrides: `SPECPRESS_TEST_PRIORITY`, `SPECPRESS_TEST_CONCURRENCY`.
- **Extension activation split by feature** — `activate()` (about 940 lines in `src/extension.js`) is split into the modules of `src/vscode/activation/`: preview side bar, preview commands, comments, language features, and workspace listeners. No change of behaviour; a smoke test checks that every command of `package.json` is registered once.
- **Code cleanup** (specpress) — removed unused functions and modules (`scopeSvgIds`, `canFetchMermaid`, the deprecated `renderCRHistoryDOCX` / `renderCRHistoryHTML`, the re-export modules `md2docx/handlers/mermaidHandler.js` / `mscgenHandler.js`, `lib/types.js`, `src/vscode/markdownEditorToolbar.js`) and unused imports; the CR history rows (`lib/common/crHistory.js`), the NOTE pattern, the A4 section properties and the diagram cache lookup are defined once; the HTML change history renderer moved to `lib/md2html/`. RAN4: `InvalidCarrierBandwidthException` and `InvalidSpecificationException` are defined once (`instanceof` now matches both modules' errors), and `LessThanTwoContiguousCarriersException` is spelled correctly (the old name remains as an alias).
- **One git wrapper** — All git calls of the extension's specification features and of specpress go through specpress `git()` / `gitSync()` (no shell, timeout, git's error output captured instead of printed); typed refs are resolved with the new `describeCommit()`. The band combination pane keeps its own calls (also without a shell now).

### Removed

- **Keyboard shortcuts `Alt+F5` / `Shift+Alt+F5`** (next/previous tracked change, added in 0.9.0) — they did not work reliably. The header buttons and "SpecPress: Go to Next / Previous Change" in the Command Palette remain; shortcuts can be assigned to these commands in the Keyboard Shortcuts editor.
- **Unused development files**: `scripts/compare.vbs` (Word comparison via COM, not used by the DOCX DIFF), `scripts/test-docx-diff.js` (replaced by `lib/cli/export-docx-diff.js`), `test/lib/ran4/PerfTest.ts`, and `test/integration/` with `npm run test:integration` (never functional since VS Code 1.118). `test/lib/ran4/ReferenceDataTest.ts` stays as a manual check before/after RAN4 refactoring; it takes the data folder as argument now and is described in `documentation/Band-Combinations.md`.

### Fixed

- **HTML export from the export form without derived CR fields** — "Clauses affected", "Current version" and "Date" were derived for the DOCX export only; the HTML export now shows them, too.
- **Mermaid diagrams containing the word "PORT" were not rendered** (headless browser, CLI and preview): the result was posted to a wrong address and the rendering timed out after 55 s. Text such as `</script>` in a diagram no longer breaks the rendering page either.
- **Mermaid rendering in VS Code for DOCX exports did not work** — The webview renderer, used for diagrams that are not cached yet, failed with a syntax error (an ES module import inside a function), so such diagrams were exported as source code. It now uses the local mermaid bundle.
- **"Set Comment Anchor" from the Command Palette failed** (it called a function that no longer exists); it now checks the positions of all comments, like "Validate Comment Positions".
- **Commands that did nothing were listed in the Command Palette** — "Validate Band Combinations", "Open Validation Log" and "Open Comment JSON" were declared but never implemented as commands (their buttons in the views work as before) and are removed. "Show Comment", "Edit this section" and "Open Band Combination Preview" need a comment, a preview position or a file and are no longer offered in the Command Palette.
- **ASN.1 highlighting in the preview and HTML export** — `<`, `>` and `&` in ASN.1 code were shown as `&lt;` etc. (the escaped text was highlighted as words), and block comments over several lines produced broken markup. Comments and code are now separated first and escaped piece by piece; code after a block comment on the same line is highlighted, too.
- **Diagram cache cleanup deleted diagrams of `.markdown` files** — Only `.md` files were scanned for diagrams still in use. All specification file types are now defined in one place (specpress `specFiles.js`).
- **The DOCX and DOCX DIFF CLIs left their temp directory behind on errors** (`process.exit` skipped the cleanup).
- **Band combination preview**: links to referenced band combinations did nothing when the preview had been opened for several entries first. The validation view opens only the validation logs it lists.
- **Next/previous tracked change outside the shown part of the live preview was slow** — The preview window moved file by file, with a render (about 1–2 s) each, until a change was found. SpecPress now determines the files with changes for the entire specification root once (specpress `changedFiles`, the same section matching as the tracked changes; cached until the content changes, unsaved editor content included) and jumps to the next of them with one render; it reports at once when there is no further change.
- **"Releases and CRs" took several seconds to show its content** — Its git calls ran one after another (each git process takes about 0.1–0.5 s on Windows), and some blocked the extension host. They now run in parallel and fewer of them are needed (e.g. one `cat-file --batch-check` for all finalized-CR lookups, `for-each-ref --contains` instead of one ancestry check per branch): on a CR branch about 1 s instead of 3–4.5 s in a test repository. The derived "Current version" and "Clauses affected" of the CR cover page are computed without blocking VS Code (specpress `deriveCurrentVersionAsync`, `computeClausesAffectedAsync`: a commit is read with two git processes instead of being unpacked), and the repository root of a folder is looked up once (specpress `getRepoRoot`).
- **Branch switched outside SpecPress** (status bar, Source Control, terminal): the export form and "Releases and CRs" showed the previous branch as *THIS* until a section was reopened; they now update when `.git/HEAD` changes.
- **Highlighted buttons in the preview header's forms** ("Switch to ...", *Export*, selected options) turned grey when hovered; they keep their colour.

## [0.9.0] - 2026-12-17

### Added

- **"Check" in the preview header** — checks the linked files and cross references of the entire specification root (as "SpecPress: Check Linked Files" on the root folder); problems are listed in the Problems panel.
- **Cross references checked while editing** — Markdown files of the specification are checked when opened, saved and while typing: missing images, JsonTables and linked files, and references whose target heading/figure/table does not exist, are shown in the editor and the Problems panel (the same check as before exports).
- **Tooltip on cross references** — Hovering a reference such as `[x](03%20Diagrams.md#Figure-x.x.1-2)` shows the derived number and the heading or caption text of the target (e.g. **Figure 4.3.1-2**: Message flow, *03 Diagrams.md, line 7*), or that the target does not exist.
- **Markdown in the long text fields of the CR cover page** — "Reason for change", "Summary of change", "Consequences if not approved" and "Other comments" (CR meta data, `history/CRxxxx.json`) are rendered as markdown in the HTML and DOCX cover page: `\n` is a line break, an empty line (`\n\n`) starts a new paragraph, and **bold**, *italic*, `code`, bullet and numbered lists and tables work. Raw HTML is shown as text.
- **"Release, Version, CR" in the preview side bar** — A foldable section of the header's options (*⋯*), above the now also foldable *Export* section: shows the branch of the working copy, its target release and uncommitted changes; lists *main* and the release branches (*Rel-20*, *Rel-21*, …) to switch to their latest version (fetch, switch, fast-forward), and per release its CR branches (local and remote-only, newest first, filterable) to switch to. Target release of a CR branch: the `Release` field of its CR meta data, else the release branch it was created from, else *main*. Uncommitted changes are explained before switching, with the choice to commit, stash or discard them.
- **Warning if a CR is not based on the latest version of its release** — On a CR branch, "Release, Version, CR" and exports with the CR cover page warn if "Current version" in `history/CRxxxx.json` is not the latest version tag (x.y.z) of the target release branch, if that version is not merged into the CR branch, or if "Current version" and "Release" do not match. Without "Release", the target release is deduced from "Current version" (2.0.6 → Rel-2).
- **Export form in the preview side bar** — HTML and DOCX exports are set up in one form (preview header *⋯*, also on the view's start page) instead of a sequence of drop-down menus and a save dialog: format, *Entire specification* / *Selected files*, cover page, version (two steps: first the branch — *This branch (name)*, *Main branch*, the release branches *Rel-20*, *Rel-21*, … and the others — then its versions, with the tag in front of tagged versions and untagged ones indented; any hash/tag can be typed), *+ revision* for DIFFs (*1st revision*, *2nd revision*, …; DOCX with author per revision, default *Rev1*, …, the tag of a tagged version, and *A* for the former suggestion), only changed / all sections, target folder (editable, *Choose ...*, *Open folder*) and file name (proposed, editable, *↻*). The settings are remembered per workspace. The Explorer's "SpecPress: Export" (replaces "Export as DOCX" / "Export as HTML") opens the form with the selected files preset.
- **Document outline in the preview** — The *Outline* button in the preview's header shows a foldable list of all numbered headings with their derived section numbers on the left of the preview, as in MS Word's navigation pane (live preview: all files of the specification root, unsaved editor content included; multi-page preview and static comparison: the shown files). Headings deeper than level 4 are folded at first; *Expand* / *Collapse* / *Default* (back to the initial folding); the width can be dragged. Folders without a file of their own appear with the heading derived from the folder name. A click jumps to the section in the preview (the editor follows); headings outside the rendered part open in the editor. The current section is marked while scrolling. If the page would get less than its own width (its max-width in the stylesheet, 750 px by default), the outline lies over the page and closes after a click. Open state, width and folding are kept while typing (the live update reloads the preview).
- **Choosing the scope of the multi-page preview** — *Multi* in the preview's header (and "SpecPress: Multi-Page Preview of ...") offers the entire specification and the recently used selections (files/folders and versions, kept per workspace); other selections are made in the Explorer. `Ctrl+Shift+M` shows the last multi-page preview started by the user; static comparisons opened by following a git diff no longer replace it.
- **The preview follows git diffs** — When a git diff of a specification file (markdown or ASN.1) is opened from the Source Control pane or the Git Graph/Timeline, the preview shows the same two versions. Working copy vs. a commit: live preview with change tracking against that commit (the preview always renders the right side, also when the left side is clicked). Commit vs. commit: static comparison of this file, with scroll sync in both directions. A diff against the index (unstaged changes) is compared against HEAD. Enabling or disabling change tracking manually while a diff is shown overrides it; otherwise, leaving the diff restores the change tracking that was active before. New setting `specpress.followDiffEditor` (default `true`). Not covered yet: diffs opened with "Open Changes" from a file's context menu.

### Changed

- **The preview is shown in the secondary side bar** — The preview (live, multi-page, static comparison and CR cover page) is now the **SpecPress Preview** view in the secondary side bar instead of an editor tab. Files therefore always open in the editor area, also while the preview has the focus; the preview no longer moves editors between editor groups and no longer opens additional editor columns. "SpecPress: Open Preview" and "Preview Selected" open the view; the view itself offers **Enable preview**. A fixed header at the top of the preview replaces the title bar buttons and the preview's context menu: mode and current heading, previous/next tracked change, change tracking on/off, *Multi* (last multi-page preview) or *Live* (back from the multi-page preview), *✕* (close) and *⋯* for further options ("Follow git diffs"); "Edit this section" is a double-click into the preview. While typing, the edited line is shown at the same relative height in the preview as in the editor (instead of always at 40 %); typing within the same line does not scroll the preview, and the live update after a pause in typing returns to the exact previous position instead of jumping. While the editor drives the scroll sync, the preview element of the cursor line is highlighted (light background over almost the full page width, small bars at its left and right edges); the highlight disappears when you scroll or click in the preview. Around many short files, the live preview renders more neighbouring files (sized by content instead of a fixed 4 files per side), so scrolling no longer gets stuck there. While the user scrolls in the preview, it keeps control: files it opens in the editor no longer take over the scroll position; the editor takes over again on a click, cursor key or typing. Requires VS Code 1.130 or later.

### Fixed

- **Change tracking kept showing baseline images of the previous commit** after switching the baseline from one commit to another while the preview was open (the preview's resource roots still pointed to the old commit's files); the preview panel is now recreated when the baseline commit changes.
- **DOCX DIFF export failed in MS Word when the author name contained non-ASCII characters** — e.g. the default author derived from the commit message *"Finalize CR0002: rename CRxxxx.json → CR0002.json"* (written by the `finalize-cr` CI job). Author names are now reduced to printable ASCII before they are passed to MS Word or LibreOffice: arrows, dashes and typographic quotes become ASCII equivalents (`→` → `->`), accents are removed (`ö` → `o`), double quotes and backslashes become `'` and `/`, and other characters become `_` (via specpress `sanitizeAuthorName`).

## [0.8.1] - 2026-12-17

### Fixed

- **The 0.8.0 VSIX from GitHub/Open VSX could not be installed** — VS Code aborted with *"Extract: ENOENT: no such file or directory, mkdir '…\c:\cached'"*. A library test used the fake specification root `c:/spec`, so on the Linux build runner its rendered mermaid diagrams were cached in a folder literally named `c:/cached` inside the repository, which was packaged into the VSIX. The test now uses a temporary directory, and the release workflow stops if the tests leave any files in the working tree. (Locally built VSIX files were not affected; on Windows the test wrote to `C:\cached` instead.)

## [0.8.0] - 2026-12-17

### Added

- **Cross references** — "SpecPress: Insert Reference" (editor context menu, `Ctrl+Alt+R` / `Cmd+Alt+R`) first asks for Heading, Figure or Table and then lists all of them with their resolved numbers (filter by typing number, title or file); it inserts a link such as `[x](../03%20Diagrams.md#Figure-x.x.1-2)`, using selected text as link text. In the preview and the HTML/DOCX exports, the link points to the target and `x` is replaced by the resolved number (via specpress). Clicking a reference in the preview jumps to the target, or opens the target file if it is not part of the rendered part. The link check reports references whose target does not exist.
- **Check linked files** — New Explorer context menu entry "SpecPress: Check Linked Files" (above the export entries) checks that all images, JsonTable files and other files linked from the selected markdown files exist; problems are listed in the Problems panel. The same check runs at the start of every HTML and DOCX export (for each exported version, also git commits); if linked files are missing or invalid, a dialog lists them and asks whether to export anyway (via specpress `checkLinks`).
- **Section numbering diagnostics** — Numbering problems that the preview marks with `E.R.R.O.R` are now also shown as errors in the editor and the Problems panel with an explanation, e.g. *"Heading level '###' (3) does not match the level of section number 'x.x.x.1' (4)"*. Quick fixes correct heading levels, placeholder depths and manually written section numbers. Sibling files/folders with the same section number (e.g. a file left next to the folder it was split into) are reported as well.
- **Error tooltips in the preview** — Headings and captions with numbering errors are shown in red with the explanation as tooltip.
- **Heading auto-completion** — Typing `#` at the start of an empty line in a spec file offers headings with the correct level and x-placeholder: the file's own heading (e.g. `## x.x` in `05_Arch/01_Overview.md`) or the next sibling / first sub-section of the heading above (e.g. `### x.x.2`, `#### x.x.1.1`). Between existing sections, a letter suffix is proposed (`### x.x.1a`).
- **Caption auto-completion** — Typing `Figure ` or `Table ` at the start of an empty line (or `Ctrl+Space` after a partial keyword) offers the caption number: the x-placeholder of the nearest numbered heading above and the next running number of that caption type in its section, e.g. `Figure x.x.x-2: ` below `### x.x.1`. Between existing captions, a letter suffix is proposed (`Table x.x-1a: `).
- **Letter-suffixed section numbers** (`05_Arch/01a_Title.md` → `5.1a`) for sections inserted after the freeze, via specpress.
- **Superscript, subscript and straight quotes** (via specpress) — `^text^` / `~text~` are shown in the preview (also in the JsonTable editor) and exported to HTML and DOCX; curly quotation marks are replaced by straight ones in the preview and exports, and the preview no longer turns straight quotes into curly ones.
- **Go to next/previous tracked change** — Arrow buttons in the preview's title bar (also `Alt+F5` / `Shift+Alt+F5` and the preview's context menu) jump between tracked changes in the live preview with change tracking and in static version comparisons. The change is highlighted briefly and its position ("change 3 of 12") is shown in the status bar. In the live preview, the search continues into files beyond the rendered part by loading them.
- **DIFF export of only the changed sections** — DOCX DIFF and HTML diff exports ask whether to include *Only changed sections* or *All selected sections*. With the first option, every (sub-)section that is identical in all selected versions is replaced by "=== unmodified sections omitted ===", so exporting the whole specification root yields just the changed sub-sections with placeholders before, between and after them. Sections whose heading number changed (renumbering) count as changed.

### Changed

- **SpecPress library merged into this repository** — The conversion library (formerly the separate `specpress` npm package, including its git history) now lives in `lib/`, with its tests in `test/lib/`, the CLI tools in `lib/cli/` and the CI templates in `ci_templates/`. The extension uses it directly instead of `node_modules/specpress`, so library and extension changes are developed, tested and released together. The RAN4 TypeScript sources are compiled to `dist/` by `npm run build`. Library documentation: [SpecPress library](documentation/SpecPress-library.md), earlier library changes: [SpecPress library changelog](documentation/SpecPress-library-CHANGELOG.md). The old standalone tools (`sp_start`, `sp_export`, …) are dropped.
- **Local release build** — `npm run release` checks the version and the CHANGELOG (empty or no "Unreleased" section, a section for the new version), lists outdated dependencies, runs `npm audit` / `npm audit fix` and the full test suite, and builds `vsix/specpressext-<version>.vsix`. It does not commit, tag, push or publish; the tests run at below-normal priority. `npm run deploy` publishes a released version: after checking branch (`main`), working tree, local VSIX, CHANGELOG, sync with GitHub and that the tag does not exist yet, it runs the tests again and pushes the tag `v<version>`, which starts the GitHub workflow (now builds the tagged commit, checks it against `package.json` and no longer commits a version bump). `build.cmd` and `co-develop.cmd` are removed; F5 now runs `npm run build` before launching.
- **Shorter Explorer menu titles** — "SpecPress: Export Selected to DOCX" / "… to HTML" are now "SpecPress: Export as DOCX" / "SpecPress: Export as HTML"; "SpecPress: Check Linked Files" is listed above them.
- **No more question about omitted-section placeholders in DOCX DIFF exports** — Placeholders are now always inserted where parts of the specification are left out, unless the entire specification root is exported (same rule as for single-version exports and HTML diffs).

### Fixed

- **The band combination CLI tools did not start** — `lib/cli/validate-38101.js` and `lib/cli/normalize-json-file.js` failed with "Cannot use import statement outside a module"; they now load the RAN4 library with dynamic `import()`.
- **NOTE or Editor's Note between nested bullets was indented too far in the preview and HTML export** — A paragraph that is indented only to keep the following bullets nested (e.g. a NOTE between `2>` bullets) is now shown at body level, as in DOCX (via specpress). This requires the built-in stylesheet or a custom `specpress.cssFile` with the corresponding `p[data-list-depth]` rules. A NOTE written at column 0 between nested bullets (e.g. between `3>` and `4>`) no longer turns the following bullets into a code block.
- **Exporting a single CR JSON file to DOCX failed** with "loadCRCoverPageData is not defined" (missing import).
- **Change tracking marked whole files as deleted and re-added** when the live preview's context window spanned folders of different depths (baseline files were concatenated in the wrong order; fixed in specpress).
- **Change tracking corrupted the preview after a JsonTable link mentioned in inline code** — e.g. ``a link like `[JsonTable](assets/JsonTable.json)` ``. The baseline markdown was searched textually for such links and the JSON was pasted in as a code fence, even inside inline code, which showed the JSON as a large deletion and garbled the following sections. The textual replacement is removed; the baseline table is now read from the baseline version by specpress itself, so changes to linked JSON tables are tracked as well.
- **Change tracking showed many false changes after files were added, removed, renamed or split** — Tracked changes are now computed section by section (sections matched by their headings, see specpress), and the live preview selects the baseline range by document position and extends it to the window's first/last headings instead of filtering baseline files by the window's first and last file names. Splitting a file into a folder of files, renaming or reordering files, and renumbering now only show the actual edits (and changed numbers). Unchanged sections keep their source line mapping, so scroll sync stays precise with change tracking enabled.

## [0.7.13] - 2026-10-19

### Changed

- **Updated to specpress 3.4.18** — Pulls in fixes for: spurious tracked changes in DOCX/HTML diff exports caused by cached diagram SVGs and plain-markdown-linked SVG images round-tripping with CRLF instead of LF line endings (now normalized silently on read/embed, including when `FileResolver` unpacks a git commit to its temp directory); and a stale/incomplete git-commit cache directory that could cause `ENOENT` errors during DOCX/HTML export or diff after an interrupted process or crash. Also includes a code-fence color scheme update (light-grey background, matching the printed 3GPP look) for fenced code blocks and ASN.1 syntax highlighting in both HTML and DOCX output. See the [specpress changelog](documentation/SpecPress-library-CHANGELOG.md#3418---2026-10-19) for details.

## [0.7.12] - 2026-10-13

### Added

- **Enhanced Git version selection by branch** — The commit picker used for change tracking, HTML export, and DOCX export now offers a two-step flow: pick a branch (with the current/parent branch and protected branches tagged, plus "Local files" and "HEAD" pinned at the top) and then drill down into that branch's commit history. Branches sharing a commit are shown as ref decorations in commit descriptions.

### Fixed

- **Cached diagrams failed to load when the specification is not inside a git repository** — `resolveRepoRootForSpec()` previously fell back to the specification root itself when no git repository could be found, excluding the sibling `cached/` directory (where specpress always places rendered mermaid/MSC-Gen SVGs) from the `FileResolver`'s root and from the webview's `localResourceRoots`. This silently broke cached diagram rendering in the live preview (empty figure box, no error). Fixed to fall back to the spec root's *parent* directory instead, keeping the sibling `cached/` directory covered whether or not git is available.
- **Mermaid/MSC-Gen diagram cache leaking into the local `cached/` folder during DOCX DIFF export** — Each revision's `Md2Docx` converter now passes the commit resolver's own `cacheDir` so that rendering a historical revision's diagrams caches into that resolver's temp directory instead of the real local working tree, where they previously showed up as spurious untracked files.
- **One-sided "unmodified sections omitted" marker in multi-file DIFF preview** — The omitted-section marker was applied only to the baseline (old) version of a partial file selection, never to the compare (new) version, before diffing. This made `htmldiff-js` treat the marker as a spurious one-sided deletion/insertion, most noticeable when the selection also contained genuinely new content (e.g. a newly added subsection with new images) — the marker artifact got tangled up with the real insertion. Fixed by applying the same marker symmetrically to both versions.
- **Scroll sync broke when editing a markdown file containing links to large images** — Fixed cursor-driven scroll synchronization between the editor and the live preview webview when the document contains large embedded images.

### Changed

- **Updated to specpress 3.4.17** — Pulls in fixes for: SVG images embedded via plain markdown links not rendering in DOCX export; mermaid/MSC-Gen diagram caching writing into the real local `cached/` folder instead of a git commit resolver's temp directory during change-tracking diffs (affecting HTML export, DOCX export, and the live preview); and baseline images referenced relative to a co-located `assets/` folder not resolving in HTML export/diff when renamed locally. See the [specpress changelog](documentation/SpecPress-library-CHANGELOG.md#3416---2026-10-13) for details.

## [0.7.11] - 2026-09-07

### Added

- **`specpress.tdocPattern` setting** — Regex pattern for TDoc Number validation. When set, overrides the default 3GPP pattern from the CR cover page schema. Use to allow non-standard patterns (e.g. `^6GSM-[0-9]{6}$`) or restrict to a specific working group (e.g. `^R2-[0-9]{7}$`).
- **`configLoader.getTdocPattern()`** — Returns the configured `specpress.tdocPattern` value, or `null` if not set.

### Fixed

- **Band Combinations validation byte counter** — Reset the cumulative read-size counter before each validation run to avoid false "file too large" alarms on repeated validations within the same session.

### Changed

- **CR cover page validation decoupled from export** — Invalid CR metadata no longer blocks DOCX export. Instead, a modal warning is shown with "Continue" and "Open CR File" options, allowing export to proceed despite validation errors. The `validate-cr` CI job remains the authoritative gate for blocking merges.
- **`loadCRCoverPageData()` always returns data** — Previously returned `data: null` on validation failure; now always returns the parsed object so callers can render with a warning rather than being blocked.
- **`coverPageSelector.js`** — CR cover page is always offered in the picker regardless of validation errors. If the user selects it and validation errors exist, a modal warning is shown with "Continue" and "Open CR meta data" options. Dismissing or choosing "Open CR meta data" returns `null`; "Continue" proceeds with the data as-is.
- **`exportDocx.js`** — Callers only need to check for `null` from `selectCoverPage()` — no separate error-handling logic needed.

## [0.7.10] - 2026-08-02

### Changed

- **SpecPress update** - Inherit latest SpecPress library version which by default embeds images in BASE64 encoding into exported HTML files instead of a separate "media" folder and which changes the image-width statement to the `{width=50%}` syntax (e.g. `![alt](image.png){width=50%}`).

## [0.7.9] - 2026-07-27

### Added

- **SpecPress update** - Inherit latest SpecPress library version to get support for image-width statement, e.g. `![alt](image.png =50%x)` — display at 50% of the page/body width

## [0.7.8] - 2026-07-27

### Changed

- **Smoother Scroll-Sync** - Improved scroll sync to run smoothly and to open adjacent source files (MD/ASN) when the preview moves therein.

## [0.7.7] - 2026-07-24

### Changed

- **CSS colors** - Adjusted colors for HTML DIFF view
- **SpecPress update** - Enforce latest SpecPress library

## [0.7.6] - 2026-07-22

### Added

- **MSC-Gen diagram support** — MSC-Gen sequence, block, and graph diagrams (fenced `mscgen` code blocks) are now rendered in the live preview, multi-file preview, HTML export, and DOCX export. Requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool. A warning is shown if it is not installed.
- **HTML export from Explorer context menu** — "Export Selected to HTML" is now available directly from the Explorer pane (right-click on files/folders), mirroring the DOCX export workflow. Supports version selection and optional HTML diff export between two git versions (insertions/deletions highlighted inline, filename encodes both hashes e.g. `...DIFF_abc1234_vs_def5678.html`).
- **`mermaidWebviewRenderer.js`** — Extracted VS Code webview-based mermaid renderer into its own module, sharing `buildMermaidPageScript()` from specpress for consistent render logic between the webview and headless browser paths.
- **`pickVersions()` helper** — Unified version picker used by both HTML and DOCX export. Prompts for a base version and up to N additional versions, with optional author name input for each transition (used by DOCX diff).
- **`warnIfMscgenMissing()` helper** — Shows a VS Code warning with an install link if msc-gen is not found before HTML or DOCX export.

### Changed

- **`exportHtml` command** — Completely rewritten to delegate all file I/O and rendering to specpress's new `exportHtml()` library function. The command now works from the Explorer context menu (selected files/folders) rather than from the preview panel.
- **`diffRenderer.js`** — Simplified significantly: the word-level HTML diff logic is now delegated to specpress's `diffHtml()` function. Baseline file access uses `FileResolver` instead of a flat in-memory map.
- **`previewManager.js`** — Refactored to use `FileResolver` for all file access in both single-file and multi-file preview. The webview panel is recreated only when `localResourceRoots` need to change (e.g. when change tracking is toggled), avoiding unnecessary focus disruption.
- **`multiFilePreviewBuilder.js`** — Refactored to use `FileResolver` for git-commit image resolution (replaces the old `extractFilesFromCommit` + base64 data URI approach). Multi-file preview now also supports HTML diff between two versions.
- **`exportDocx.js`** — Refactored: single-version and multi-version (diff) export are now separate internal functions. Uses `FileResolver` for git-commit file access. DOCX diff version/author selection is now handled by the shared `pickVersions()` helper. LibreOffice is now supported as a merge backend (cross-platform, no MS Word required).
- **`makeMermaidRenderer()`** — Updated to use `renderMermaidCached` from `specpress/lib/common/diagramRenderers` and `renderMermaidViaWebview` from the new local `mermaidWebviewRenderer.js` module.
- **Removed obsolete files** — `src/vscode/compareDocx.js` and `src/vscode/crCoverPageHelper.js` deleted (logic moved to specpress or consolidated into other modules).
- **All specpress imports consolidated to `require('specpress')`** — All 14 source files previously importing via direct paths (e.g. `require('specpress/lib/common/...')`) now import exclusively through the package entry point, in line with specpress restricting its public API to `lib/index.js`.
- Updated to specpress 3.3.4.

### Fixed

- **Change tracking scroll sync** — Fixed scroll sync breaking when change tracking was enabled.
- **vscode-resource URIs in HTML export** — Fixed webview-specific URIs leaking into exported HTML files.
- **Double front page in export** — Fixed front page being injected twice in certain export paths.

## [0.7.5] - 2026-07-02

### Added

- **Section number decorations** - When `specpress.deriveSectionNumbers` is enabled, files and folders inside `specificationRootPath` show their derived section number and heading as a tooltip in the Explorer pane
- **Outline view with resolved headings** - The VS Code Outline panel shows resolved section headings (e.g. `3.2 Abbreviations`) instead of raw x-placeholders (e.g. `x.x Abbreviations`) for files inside the spec root
- **Hover tooltips for section headings** - Hovering over a heading line containing an x-placeholder in the markdown editor shows the resolved section heading (e.g. `§ 3.2 Abbreviations`)
- **Hover tooltips for figure/table captions** - Hovering over a `Figure x.x-1:` or `Table x.x-1:` caption line shows the resolved caption with the derived section number

## [0.7.4] - 2026-07-02

### Added

- **Band Combinations** - Dedicated side pane for browsing, filtering, validating, and previewing RAN4 band combination data (TS 38.101)
  - Tree view listing all band combinations sorted by BC-ID
  - Rich filter pane: band numbers (Any of / At Least / Only), number of carriers, number of bands, properties (Intra/Inter, FR1/FR2, Contiguous/Non-contiguous, NR only, SUL), UL/DL notes, git-modified status
  - Run schema and content validation with results written to a log file
  - Right-click a JSON file to normalize it (canonical key ordering, consistent formatting)

### Changed

- Updated to specpress 3.2.6

## [0.7.3] - 2026-07-01

### Added

- **DOCX DIFF e2e test** - Automated end-to-end test for multi-version DOCX comparison; gracefully skipped on non-Windows or when Microsoft Word is not installed

### Changed

- **DOCX DIFF** - Enhanced multi-version tracked-changes comparison:
  - Compare 2-5 versions (commits or local files) in a single operation (previously limited to 2)
  - Author attribution per version transition with smart defaults from commit hash + message
  - CR-based filename generation when `spec/history/CRxxxx.json` exists
  - Headless Word automation runs invisibly in the background
  - See [detailed DOCX DIFF documentation](documentation/DOCX-DIFF.md)
- **Refactoring** - Extracted `findWinword` into `src/utils/winword.js` (no VS Code dependency) so it can be shared between extension code and tests
- Updated to specpress 3.2.4

### Security

- Updated dependencies to fix 3 vulnerabilities: `linkify-it` (high), `markdown-it` (moderate), `qs` (moderate)

## [0.7.2] - 2026-06-01

### Added

- **Multi-File Preview Cover Page Selection** - When previewing spec root, users can now choose between CR cover page, standard front page, or no cover page (same options as DOCX export)
- **.vscode/settings.json** - Settings for indentation and JSON formatting.

### Changed

- Update to specpress 3.2.3

### Fixed

- Bundle missing icons with VSIX package.

### Removed

- **Reconfirm Comment Position** command - Removed redundant command (replaced by automatic validation on save and "Validate Comment Positions" with multi-select)

## [0.7.1] - 2026-05-28

### Added

- **Commenting System** - Collaborative document review with threaded comments
  - Add comments at specific line/column positions in markdown and ASN.1 files
  - Nested replies with unlimited depth
  - Resolve/unresolve workflow with status indicators (red/yellow/green)
  - Position tracking with ±20 character context snippets
  - Automatic detection when comments move due to text edits
  - Position validation and automatic updates when saving MD/ASN.1 files
  - Reconfirm position button to manually update comment locations
  - Rich filtering by text, author, and resolution status
  - Tree view showing comments grouped by file
  - Detail view with inline markdown editor
  - Editor decorations (gutter markers, hover tooltips)
  - Multi-author collision warnings
  - 5-minute in-memory cache for performance
  - Git-friendly JSON file storage
- **Improved Live Preview** - Loads preceding and subsequent files/sections when scrolling and thereby reduces the need to toggle between single- and multi-page preview.
- **CR Cover Page** support
  - JSON schema for CR cover pages provides interactive help, auto completion and syntax checking when filling the meta data for the CR cover page.
  - Interactive selection dialog for DOCX export
  - Automatic detection of CR JSON files in `history/` folder
  - Comprehensive validation with detailed error messages
  - Quick pick dialog with available options:
    - CR Cover Page (with filename)
    - Standard Front Page (if configured)
    - No Front Page
  - Invalid CR files shown as disabled with error description
  - "Open CR File" button for quick access to fix validation errors
  - Works in both export and preview modes
  - No configuration needed - fully interactive
- **Debug Logging** - Optional debug logging to temp file for troubleshooting
  - Enable via `specpress.enableDebugLogging` setting
  - View log with "SpecPress: Show Debug Log" command
  - Useful when running in Extension Development Host

### Changed

- **Configuration** - Renamed `specpress.coverPageData` to `specpress.frontPageData` (old name deprecated but still works)
- **Multi-File Preview** - Improved performance with better caching
- **Preview Manager** - Fixed bug where specRoot was used before being defined in multi-file preview
- Updated to specpress 3.2.2

### Fixed

- **Preview Rendering** - Fixed crashes due to undefined variables in CR cover page detection
- **HTML Escaping** - Fixed escapeHtml function to handle non-string values
- **Comment Position Validation** - Fixed fuzzy matching for whitespace changes

## [0.6.13] - 2024-01-15

### Added

- Initial public release
- Live preview of markdown and ASN.1 files
- Multi-file preview with folder selection
- HTML export with media directory
- DOCX export with 3GPP styling
- DOCX DIFF for tracked-changes comparison
- Cover page support with template and data files
- Section numbering from folder/file hierarchy
- Mermaid diagram rendering
- LaTeX equation rendering
- ASN.1 syntax highlighting
- Synchronized scrolling in preview
- JsonTable support
- JsonTable Editor - WYSIWYG table editor for JsonTable files
- Change Tracking Preview - Show tracked changes in live preview

### Changed

- Updated to specpress 3.1.0

### Fixed

- Various stability improvements

## [0.6.0] - 2023-12-01

### Added

- Initial beta release
- Basic preview functionality
- DOCX export support

[Unreleased]: https://github.com/Ericsson/SpecPressExt/compare/v0.9.0...HEAD
[0.9.0]: https://github.com/Ericsson/SpecPressExt/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/Ericsson/SpecPressExt/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.13...v0.8.0
[0.7.13]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.12...v0.7.13
[0.7.12]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.11...v0.7.12
[0.7.11]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.10...v0.7.11
[0.7.10]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.9...v0.7.10
[0.7.9]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.8...v0.7.9
[0.7.8]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.7...v0.7.8
[0.7.7]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.6...v0.7.7
[0.7.6]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/Ericsson/SpecPressExt/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/Ericsson/SpecPressExt/compare/v0.6.13...v0.7.1
[0.6.13]: https://github.com/Ericsson/SpecPressExt/releases/tag/v0.6.13
[0.6.0]: https://github.com/Ericsson/SpecPressExt/releases/tag/v0.6.0
