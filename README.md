# 1 SpecPress Extension for VS-Code

The SpecPress Extension for VS-Code offers functionality to convert 3GPP specifications (written in a tree of markdown, asn, json... files) into an HTML or DOCX file that offers the same look&feel as 3GPP's traditional DOCX specifications.

The extension integrates into VS-Code/VS-Codium where it renders a live preview of the opened/selected documents or folders and offers menu options to export the files in HTML or DOCX format.

The extension is a thin VS Code integration layer on top of the [SpecPress library](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md) in this repository's `lib/` folder, which contains the core conversion logic (markdown-to-HTML, markdown-to-DOCX, section numbering, ASN.1 handling, etc.).

## 1.1 Feature Overview

- **Live preview** - Live preview of the currently edited Markdown- or ASN.1 file in the secondary side bar, with real time updates, synchronized scrolling and a document outline with the derived section numbers.
- **Multiple File Preview** - Shows a concatenated live preview of all selected files and/or folders in the VSC explorer pane.
- **HTML Export** - Export the entire specification or the selected files/folders to a standalone HTML file with all images embedded. Supports exporting from local files or from any git commit/branch/tag. Supports exporting a tracked-changes HTML diff between two versions.
- **DOCX Export** - Exports the selected files/folders as a DOCX document in 3GPP style including appropriate style settings. Supports exporting from local files or from any git commit/branch/tag.
- **DOCX DIFF** - Generates tracked-changes comparisons between 2-5 versions (commits or local files) with proper author attribution. See [detailed DOCX DIFF documentation](documentation/DOCX-DIFF.md).
- **Check Linked Files** - Checks that all images, JsonTable files and other files linked from the selected markdown files exist (Explorer context menu "SpecPress: Check Linked Files", *Check* in the preview header; problems are listed in the Problems panel). Markdown files are also checked while you edit them. The check also runs at the start of every HTML or DOCX export and asks whether to export anyway if linked files are missing.
- **Cross references** - "SpecPress: Insert Reference" (`Ctrl+Alt+R`) inserts a link to any heading, figure or table of the specification, chosen from a list with resolved numbers. The preview and the HTML/DOCX exports show the resolved number as clickable link (see [1.5.9 Section numbering](#159-section-numbering)).
- **Change Tracking Preview** - Shows tracked changes (insertions/deletions) directly in the live preview by comparing the current version against any git baseline commit. The preview also follows git diffs opened in the editor (see [1.5.15](#1515-following-git-diffs)).
- **Releases and CRs** - Switches the working copy to a release branch or a CR branch without git knowledge, creates new CR branches with their CR meta data, and checks the CR meta data against the latest version of its release (see [1.5.1](#151-live-preview)).
- **Section numbering support** - Numbering problems are shown in the editor and the Problems panel with quick fixes; typing `#`, `Figure ` or `Table ` offers headings and captions with the right number (see [1.5.9](#159-section-numbering)).
- **Straight quotation marks** - 3GPP specifications use only `"` and `'`. Curly quotation marks (`“ ” „ ‟ ‘ ’ ‚ ‛`) in the markdown files of the specification are marked as warnings (outside code blocks and inline code), with quick fixes for one or all of them in the file. With `"[markdown]": { "editor.codeActionsOnSave": { "source.fixAll.specpress": "explicit" } }` in `.vscode/settings.json` they are replaced when saving (new workspaces get this setting). The HTML and DOCX output always shows straight quotes.
- **Specification front page** - Auto-generated specification front page based on meta data provided in a JSON file (`specpress.frontPageData`: `SPEC_NUMBER`, `TITLE`, `TSG`, `DOC_TYPE`, `KEYWORDS`, `INITIAL_RELEASE`). Release, version and date are not part of the file: SpecPress derives them from git for the shown version (see [1.4](#14-configuration)). It is included when exporting the entire specification in HTML or DOCX format.
- **CR cover page** - [Auto-generated CR cover page](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/CR-Cover-Page.md) based on meta data provided in a JSON file. It may be included instead of the specification front page when exporting to HTML or DOCX.
- **JsonTable Editor** - A WYSIWYG table editor for JsonTable files (JSON-defined tables used by specpress). Double-click cells to edit markdown content, drag to reorder rows/columns, merge cells via context menu, and see rendered output in real time.
- **Commenting** - Use the commenting pane to add, read, answer and resolve comments on specification source files. The comments are stored as JSON files that may be stored and committed in the git repository, too. See the [detailed commenting documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/Commenting.md) for workflows and configuration.
- **MSC-Gen diagrams** - Renders MSC-Gen sequence, block, and graph diagrams (fenced `mscgen` code blocks) in the live preview, multi-file preview, HTML export, and DOCX export. Requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool.
- **Band Combinations** - A dedicated side pane for browsing, filtering, validating, and previewing RAN4 band combination data (TS 38.101). Supports CA, DC, and band files with rich filtering by band numbers, carriers, properties, and notes.

## 1.2 Installation

Ensure that VS-Code or VS-Codium is installed.

**VS-Codium (recommended): install from the Open VSX registry.** VS-Codium uses [Open VSX](https://open-vsx.org/extension/ericsson/specpressext) as its extension marketplace, where every release of SpecPress is published. Install and update it like any other extension:

- In the **Extensions** view (`Ctrl+Shift+X`), search for "SpecPress" and click *Install*. VS-Codium then updates the extension automatically.
- Or on the command line:

  ```bash
  codium --install-extension ericsson.specpressext
  ```

**VS-Code, or without access to Open VSX: install the VSIX file.** Download the latest `.vsix` file from the [GitHub Releases](https://github.com/Ericsson/SpecPressExt/releases) page and follow the instructions at [Install from a VSIX](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix). Alternatively, use the command line as follows:

- **VS-Code**: Run:

  ```bash
  code --install-extension specpressext-x.y.z.vsix
  ```

- **VS-Codium**: Run:

  ```bash
  codium --install-extension specpressext-x.y.z.vsix
  ```

An extension installed from a VSIX file is not updated automatically; install the VSIX of a newer release the same way.

### 1.2.1 Building from Source

If you prefer to build the VSIX locally instead of downloading from [GitHub Releases](https://github.com/Ericsson/SpecPressExt/releases):

```bash
git clone https://github.com/Ericsson/SpecPressExt.git
cd SpecPressExt
npm install
npm run release
```

Requires Node.js 20 or higher. `npm run release` is interactive and performs the following steps:

1. Checks the version in [package.json](package.json). If `vsix/specpressext-<version>.vsix` already exists, it asks whether to overwrite it or to use a new version number (e.g. 0.9.0 → 0.9.1).
2. Checks [CHANGELOG.md](CHANGELOG.md): the `Unreleased` section must be empty or absent, and a section for the version (e.g. `## [0.9.1] - 2026-12-17`) must exist. It then asks whether the CHANGELOG is up to date; the default answer (Enter) is *yes* if both checks pass and *no* otherwise.
3. Lists outdated dependencies (nothing is upgraded, the versions are pinned), runs `npm audit` and `npm audit fix` (non-breaking fixes only).
4. Runs the full test suite (`npm test`) — aborts if any test fails.
5. Packages the extension into `vsix/specpressext-<version>.vsix`.

The script does not commit, tag, push or publish anything. To only package the current state without these checks, run `npm run package`.

Install the resulting file as described in [1.2 Installation](#12-installation).

For standalone (CLI) usage and CI pipeline integration, see the [SpecPress library documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md).

## 1.3 Getting started

To try SpecPress with an example specification:

1. **Install Git** if not already available: download from [https://git-scm.com/](https://git-scm.com/) and follow the installation instructions for your platform.

2. **Clone the example specification** to a local directory:

   ```bash
   git clone https://forge.3gpp.org/rep/fs_6gspecs_new/guides
   ```

3. **Open the cloned folder in VS Code** (File → Open Folder, or `code guides`).

4. **Preview a single file**: Open any `.md` file in the editor, right-click and choose `SpecPress: Open Preview`. A live preview appears in the secondary side bar (right side).

5. **Switch to the multi-page preview**: In the Explorer pane, select the specification root folder (`guides` inside the cloned folder), right-click and choose `SpecPress: Preview Selected`. Press Enter to preview the local version.

This example repository already includes the necessary SpecPress configuration (in `.vscode/settings.json`). For details on configuration options see [1.4 Configuration](#14-configuration). For the full set of features see [1.5 Usage](#15-usage).

To start a **new specification repository**, open an empty folder (e.g. a freshly cloned, empty repository) in VS Code and run "**SpecPress: Initialize New Specification Workspace**" from the Command Palette (or the Explorer context menu, or *Initialize new specification* in the SpecPress Preview side bar). After a confirmation, SpecPress asks for the release in which the specification is introduced (default 20) and creates the specification root `specification` with `00 preface` (Contents, Foreword, References), `01 Introduction.md`, `assets/specFrontPage.json` (front page data to be edited; `INITIAL_RELEASE` set to the chosen release; release, version and date of the front page are derived from git) and `history`, the folders `comments`, `cached` and `export`, `.vscode/settings.json` with the SpecPress settings, the markdownlint rules (`markdownlint.config`) and the replacement of curly quotation marks on save (see 1.1, *Straight quotation marks*), a `README.md`, `.gitignore` and `.gitattributes`. It also sets up git with `Rel-<release>` (e.g. `Rel-20`) as the first branch, since 3GPP specifications are maintained on release branches and need no `main`: a folder without git gets `git init`; in an empty clone (no commits yet) the unborn `main` is replaced by `Rel-<release>`; a repository with commits is left as it is. Nothing is committed. On the first push, `Rel-<release>` normally becomes the default branch of the empty project on the server (otherwise set it in the project settings). Do not use "Initialize Repository" of the Source Control view for a new specification: it creates `main`. The command refuses to run in a folder that contains anything other than `.git`. When done, it opens `specFrontPage.json` in the editor and asks to fill in the front page information.

## 1.4 Configuration

The VSC extension requires a few configuration parameters. It is recommended to configure those in the `settings.json` inside the workspace in which you develop your specification. This ensures that all users use the same settings and that individual users don't need to configure the settings themselves.

The following settings can be configured in VS-Code's workspace or user settings under the `specpress` prefix:

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `specpress.specificationRootPath` | string or string[] | `""` | (*mandatory*) Path(s) to the specification root folder(s), relative to workspace root or absolute, e.g. `"specification"`. Set it to `"."` if your specification root is equal to your workspace root. |
| `specpress.deriveSectionNumbers` | boolean | `false` | Enable automatic section number derivation from folder/file hierarchy. |
| `specpress.frontPageData` | string | `""` | Path to a JSON file with front page placeholder values, relative to workspace root: `SPEC_NUMBER`, `TITLE`, `TSG`, `DOC_TYPE`, `KEYWORDS` and `INITIAL_RELEASE` (the release in which the specification was introduced; not shown on the front page). **RELEASE**, **VERSION** and **DATE** of the front page are derived from git for the shown version (values in the file are ignored): the release of its release branch (the working copy's branch `Rel-N`, else the lowest release branch that contains the commit, else, on a CR branch, the release branch it was created from), the latest version tag (`x.y.z`) reachable from the commit (on a CR branch: the latest of its release branch, as "Current version" of the CR cover page), and the month of the commit (working copy: HEAD). Where they cannot be derived (no git, no commit yet, the branch *main*), the front page shows `??`. |
| `specpress.defaultExportFolder` | string | `""` | Default folder for HTML and DOCX export dialogs. Relative to workspace root or absolute. Overridden by the last chosen folder during the session. Example: `"export"`. |
| `specpress.multiPagePreviewDefaultPath` | string | `""` | Default path for "SpecPress: Show multi-page preview" (`Ctrl+Shift+M`) as long as no multi-page preview has been started in the workspace. Relative paths are resolved from the workspace root. |
| `specpress.commentFolder` | string | `""` | Folder for comment files. Required for commenting feature. Relative paths are resolved from spec root parent (e.g., `"comments"` creates a sibling folder). |
| `specpress.userId` | string | `""` | User ID for comments (no spaces, lowercase recommended). |
| `specpress.userName` | string | `""` | Display name for comments. |
| `specpress.renderers` | object | `{}` | Custom HTML renderers for markdown elements (advanced). They are JavaScript run by the extension, so they are read from the user settings only; values in workspace settings are ignored. |
| `specpress.cssFile` | string | SpecPress default | Path to a custom CSS file for HTML preview and export, relative to workspace root. It is recommended not to set this parameter and rather rely on the default CSS provided with the SpecPressExtension. |
| `specpress.mermaidConfigFile` | string | SpecPress default | Path to a mermaid configuration JSON file, relative to workspace root. It is recommended not to set this parameter and rather rely on the default configuration provided with the SpecPressExtension. |
| `specpress.enableDebugLogging` | boolean | `false` | Enable debug logging to temp file for troubleshooting. Useful when running in Extension Development Host. |
| `specpress.followDiffEditor` | boolean | `true` | When a git diff of a specification file is shown (e.g. "Open Changes", Timeline), the preview shows the same two versions: working copy vs. a commit as live preview with change tracking against that commit, commit vs. commit as static comparison of this file. Leaving the diff restores the previous change tracking. |
| `specpress.tdocPattern` | string | `""` | Regex pattern for TDoc Number validation. When set, overrides the default 3GPP pattern from the schema. Use to allow non-standard patterns (e.g. `^6GSM-[0-9]{6}$`) or restrict to a specific working group (e.g. `^R2-[0-9]{7}$`). |
| `specpress.bandCombinationFolder` | string | `""` | Path to the root of the TS 38.101 data repository (containing `common/`, `ts-38.101-1/`, … with the `CA_*.json`, `DC_*.json` and `n*.json` files). Relative to workspace root or absolute. Required for the Band Combinations side pane. |

## 1.5 Usage

### 1.5.1 Live preview

After installing and configuring the extension, open a markdown- or ASN.1 file within your `specificationRootPath` in the VSC editor. Right-click into the editor to open the context menu and choose `SpecPress: Open Preview`. The preview opens in the **SpecPress Preview** view in the secondary side bar (right side). Alternatively, open that view yourself and click **Enable preview** (if the editor shows no specification file, it opens the first file of the specification root). The live preview updates as you edit your source file and scrolls accordingly. If you scroll up- or downwards it shows a preview of the adjacent source files, too. Double clicking therein opens the corresponding source file in the editor. Because the preview is not an editor tab, newly opened files always open in the editor area, also while the preview has the focus.

The fixed header at the top of the preview shows the mode (e.g. "Live (changes vs abc1234)") and the current heading, and has buttons for the document outline, the previous/next tracked change, change tracking on/off, *Multi* (the last multi-page preview, also `Ctrl+Shift+M`; in the multi-page preview, *Live* switches back to the live preview of the file in the editor), *Check* (linked files and cross references of the entire specification, listed in the Problems panel) and *✕* (closes the preview). The *⋯* button unfolds further options.

**Outline** opens a foldable list of all numbered headings with their derived section numbers on the left of the preview (like the navigation pane in MS Word): in the live preview of all files of the specification, in the multi-page preview of the shown files. Headings deeper than level 4 are folded at first; *Expand* / *Collapse* unfold and fold everything, *Default* returns to the initial folding, and the edge between outline and page can be dragged. Folders without a file of their own are listed with the heading the preview derives from the folder name. A click on a heading jumps there in the preview (the editor follows); a heading outside the rendered part opens in the editor and the preview follows. The heading of the section at the top of the preview is marked. If the page would get less than its own width next to the outline (the page width set in the stylesheet, 750 px in the built-in 3GPP stylesheet), the outline lies over the page and closes after a click. Clicking *Outline* again closes it; opening the options (*⋯*) closes it, too, and opening the outline folds the options. The outline is closed when VS Code starts; it is prepared in the background, so it shows at once when opened. The outline needs `specpress.deriveSectionNumbers`.

*⋯* in the header unfolds the options: "Follow git diffs" and two foldable sections, **Releases and CRs** and **Export** (see 1.5.4).

**Releases and CRs** helps to switch the working copy without git knowledge. Its heading shows the branch of the working copy also while folded (e.g. *selected: main*, *selected: Rel-20*, *selected: CR 'CR0007-x'*):

- The first line shows the branch of the working copy, its target release (for a CR branch) and whether there are uncommitted changes.
- The box *Specification releases* lists the protected branches: *main* and the release branches (*Rel-20*, *Rel-21*, …). Choose one and click *Switch to …* (lower right; grey while nothing or the working copy's branch is chosen): SpecPress fetches from the remote (`git fetch`), switches to the branch and updates it to its latest published version.
- The box *Change requests* lists the CR branches (all other branches, also those that exist only on the remote), newest first: those of the release chosen above (all, if none is chosen); type to filter, *all releases* shows those of all releases. Choose one and click *Switch to …* (blue once a branch other than the working copy's is chosen).
- **Create new CR branch** (lower left of *Change requests*; grey until a release branch such as *Rel-20* is chosen above, and while *main* is chosen) starts a new CR for the chosen release. After a confirmation (and, if the working copy has uncommitted changes, the dialog described below) it asks for the **CR number**, the **source company** and the **CR title**, and shows the resulting branch name `CR####_COMPANY_TITLE` (e.g. `CR0042_Ericsson_Correction_of_the_handover`; spaces in the company become `-`, other characters of the title `_`, the title part is cut after 60 characters). SpecPress fetches from the remote; if the branch exists already, it offers to switch to it. Otherwise, after a final confirmation, it creates the local branch from the latest published version of the release (without upstream, so a push does not go to the release branch), switches to it and writes `history/CRxxxx.json` with `CR`, `Title`, `Source to WG` and `Release` (from `Rel-<N>`). `Specification` is not written: like `Current version`, `Clauses affected` and `Date`, SpecPress derives it (from `SPEC_NUMBER` of the front page data). The file opens in the editor, and a dialog lists the fields still to be filled in before writing the actual CR. The file and the branch are not committed or pushed.
- The target release of a CR branch is the `Release` field of its CR meta data (`history/CRxxxx.json`, as the CI pipeline uses it), otherwise the release branch it was created from, otherwise *main*.
- On a CR branch, the section also checks the CR meta data against the target release. **"Current version"** is not filled in by authors: SpecPress derives it from `Release` as the latest specification version tagged on `Rel-<Release>` (tags with a version number x.y.z, e.g. `20.2.0`; TDoc-number tags are ignored). If that branch does not exist yet, the previous release branches are used, and finally *main*. The section shows the derived version and warns if it is not merged into the CR branch yet, e.g. *the latest version of Rel-20 (20.2.0) is not merged into this branch yet — merge Rel-20 into it*, or if `Release` is missing. It also warns if the CR branch was created from another release branch than `Release` says (e.g. created from `Rel-21`, but `"Release": 20`), as long as the branch `Rel-<Release>` exists (a CR for a release whose branch is not created yet starts from an earlier release branch). If the CR branch has already been merged into its release branch or *main* (its current version is part of that branch, or that branch has the finalized `history/CR####.json` of its CR number, e.g. after a squash merge), it says so instead: a merged CR branch should not be continued; create a new CR branch for further changes. A DOCX or HTML export with the CR cover page shows the same warning first.
- If the working copy has uncommitted changes, a dialog explains the choices before switching: **Commit** (save them as a new version of the current branch in the local repository; published only when you push), **Stash** (put them aside without publishing; get them back later on any branch via Source Control › Stashes or `git stash pop`) or **Discard** (throw them away, after a second confirmation; files git does not track are kept).

*Multi* in the header asks for the scope of the multi-page preview: the entire specification or one of the recently used selections (files/folders and versions). Other selections are made in the Explorer ("SpecPress: Preview Selected"). `Ctrl+Shift+M` shows the last multi-page preview you started.

While you type or move the cursor, the preview keeps the edited line visible at the same height as in the editor: a cursor near the bottom of the editor puts the corresponding preview content near the bottom of the preview. When you scroll in the preview, the editor follows.

![Live preview of markdown files](https://raw.githubusercontent.com/Ericsson/SpecPressExt/main/images/01_using_live_preview.png)

Figure 1.5.1-1: Live preview of markdown files

When you switch to another source file the live preview updates, too.

When you close the preview (*✕* in its header) it remains closed until you re-open it via the context menu or the **Enable preview** button.

### 1.5.2 Multi-File Preview

We expect the specification to be split into many markdown-, ASN.1- and JSON files which represent one or a few sub-section each. Furthermore, those markdown files should be ordered in a suitable folder structure (e.g. by sections).

To preview a rendered version of some or all source files, select the files and/or folders in the explorer pane (using Ctrl- or Shift) and right-click to open the context menu. Choose "SpecPress: Preview Selected".

SpecPress asks for the version that you would like to preview. Press *ENTER* to see the current version of the local files. Alternatively, choose a Git commit from the drop-down menu or by pasting a hash.

![Context menu multi-file operation](https://raw.githubusercontent.com/Ericsson/SpecPressExt/main/images/02_context_menue_multi-file.png)

Figure 1.5.2-1: Context menu multi-file operation

Assume that you scroll in the multi-page preview and would like to edit a specific section. To open the corresponding source file in the editor pane, double-click into the respective section of the preview. If you later want to switch to the previous multi-page preview, press "Ctrl-Shift-M" or click *Multi* in the header; *Live* switches back to the live preview.

### 1.5.3 ASN.1 files

Beyond regular markdown files SpecPress also comprehends *asn* files. If a live preview is activated for such files, the plug-in loads the content of those files and interprets it as content of a fenced code block of type *asn* (see below) and hence renders them in the same way. And when generating a preview of an entire folder (and possible sub-folders) the preview loads also the contained *asn* files and embeds them into the preview.

In the multi-page preview, SpecPress extracts leading comment lines (if any) and the module name from the *asn* file and creates a delimiting section heading for this ASN.1 module as well as a descriptive paragraph prior to the actual ASN.1 code.

![Live preview of ASN.1 files](https://raw.githubusercontent.com/Ericsson/SpecPressExt/main/images/03_live_preview_of_asn1.png)

Figure 1.5.3-1: Live preview of ASN.1 files

### 1.5.4 Export form (HTML and DOCX)

HTML and DOCX exports are configured in the **Export** form of the SpecPress Preview view: click *⋯* in the preview's header (the form is also shown on the view's start page). To export selected files or folders, select them in the Explorer, right-click and choose "**SpecPress: Export**": the view opens with the form and *Selected files* preset. All options are shown side by side and are remembered per workspace:

- **Format** — *DOCX* or *HTML*.
- **Scope** — *Entire specification* or *Selected files*: the files/folders chosen in the Explorer via "SpecPress: Export", otherwise the file open in the editor (*current file* switches back to it).
- **Version** — the version to export (or the base of a DIFF), chosen in two steps: first *Local files* or a branch (*This branch (name)*, *Main branch*, the release branches *Rel-20*, *Rel-21*, …, then the other branches), then a version of that branch. Tagged versions (e.g. TDoc numbers on feature branches, specification versions on Rel-x branches) show the tag in front; untagged versions are indented. Typing filters the list; any hash, tag or branch can also be typed or pasted.
- **CR DIFF against its target** — on a CR branch (any branch other than *main* and the release branches): sets the base version to the latest target branch (`Rel-<Release>` of the CR meta data, else *main*) and the 1st revision to this branch's last commit as merged into it. Git computes that merge without changing any branch, so the DIFF shows exactly what the CR changes on top of the latest target, also before the target was merged into the CR branch. If the CR conflicts with the target, the DIFF falls back to the branch point and the conflicting files are named (merge the target into the CR branch and resolve them). For a CR that is merged already: the target just before the merge and the commit that brought the CR in (the merge commit; after a squash or rebase merge the commit on the target that contains the CR's changes), so the DIFF can be rebuilt afterwards. To see only the changes within the branch, choose the versions yourself (e.g. *BRANCH POINT* and *This branch*). The CI pipeline uses the same versions for its DIFF exports.
- **+ revision** — adds a *1st revision*, *2nd revision*, … for a DIFF with tracked changes. DOCX: each revision has an author (default *Rev1*, *Rev2*, …; a tagged version fills in its tag, e.g. the TDoc number; *A* fills in the former suggestion from hash and commit message). Up to 5 versions with Microsoft Word, 2 with LibreOffice; HTML compares 2 versions.
- **Cover page** — No cover page, the standard front page (`specpress.frontPageData`) or the CR cover page (if the exported version, i.e. the last revision of a DIFF, has a `history/CRxxxx.json`). The CR meta data is taken from that version, so a CR branch can be exported, also as a DIFF, while another branch (e.g. its release branch) is checked out. Invalid CR data asks once whether to continue. The check against the latest version of the release (see 1.5.1) is made for the working copy's CR only.
- **Sections** (DIFF only) — *Only changed* or *All selected* sections.
- **Folder** — the target folder (default: `specpress.defaultExportFolder` or the last one used): type it, or *Choose ...* opens a folder dialog in the entered folder (or its nearest existing parent); *Open folder* opens it in the system's file manager.
- **File name** — proposed with a timestamp and the version(s) (CR file name for a DIFF with CR cover page); edit it, or *↻* for the proposal again.
- **Export** — runs the export. Missing linked files (images, JsonTables) are reported first, as before.

#### 1.5.4.1 HTML export

The function converts and exports the concatenated files including an embedded CSS. All images are embedded in the HTML file (as base64 data), so it is a single self-contained file. For git-sourced exports, images are read directly from the git commit. With a revision, it produces a tracked-changes HTML diff with insertions and deletions highlighted inline.

The HTML file can be shared and opened in a browser.

### 1.5.5 DOCX export

The extension collects all markdown and ASN.1 files of the scope, processes section numbers, renders mermaid diagrams, converts equations, and generates the DOCX file with 3GPP-style formatting. See the [CR Cover Page documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/CR-Cover-Page.md) for details on creating CR files.

**Standalone CR Cover Page Export:**

You can export just a CR cover page without specification content:

1. Navigate to `spec/history/` folder
2. Right-click on a CR JSON file (e.g., `CR1234.json` or `CRxxxx.json`)
3. Select "SpecPress: Export" and export as DOCX
4. The extension exports only the CR cover page as a DOCX file

![DOCX file in MS-Word](https://raw.githubusercontent.com/Ericsson/SpecPressExt/main/images/06_docx_file_in_MS-Word.png)

Figure 1.5.5-1: A DOCX file exported by the SpecPress extension and opened in MS-Word

To generate a **PDF** version of the specification, it is recommended to generate the DOCX version and to convert that into PDF.

### 1.5.6 DOCX DIFF (Change Request)

A DOCX DIFF (*+ revision* in the export form, see 1.5.4) generates a tracked-changes comparison between 2-5 versions of your specification. This is useful for creating Change Requests (CRs) or reviewing changes across multiple versions.

**Quick Start:**
1. Select files/folders in the Explorer pane
2. Right-click → "**SpecPress: Export**", choose *DOCX* in the form
3. Choose the version and add revisions with *+ revision* (up to 5 versions in total)
4. Enter the author of each revision (*A* fills in hash and commit message)
5. Choose the sections to include: **Only changed** or **All selected**
6. Click *Export* (file name proposed automatically)

Placeholders ("=== unmodified sections omitted ===") are inserted automatically wherever content is left out, unless the entire specification root is exported. With **Only changed sections**, every (sub-)section that is identical in all versions is left out, e.g. when 3 of 5 sub-sections in 2 files were changed and the whole specification root is selected, only those 3 sub-sections are exported, with placeholders before, between and after them. Sections are matched between versions by their headings, so renamed, moved or split files do not cause unchanged sections to be included. The same choice is offered for an HTML export of two versions (HTML diff).

**Key Features:**
- Compare 2-5 versions in a single operation
- Each version transition gets its own author name (default *Rev1*, *Rev2*, …, the tag of a tagged version, or *A* for hash and commit message)
- CR-based filename generation when available

For detailed documentation including version selection, author naming, filename generation, testing, and troubleshooting, see [DOCX DIFF documentation](documentation/DOCX-DIFF.md).

Microsoft Word or LibreOffice must be installed for this function to work.

### 1.5.7 Change tracking preview

The live preview (single-file or multi-file) can show tracked changes against a baseline commit. This is useful for reviewing what has changed since a previous version without leaving the editor.

To enable change tracking, click *Changes* in the preview's header (or run '**SpecPress: Enable Change Tracking**'). A commit picker appears — select the baseline commit to compare against. The preview then highlights:

- **Insertions** — shown in blue with underline
- **Deletions** — shown in red with strikethrough
- **Changed images/diagrams** — shown side by side (old and new)

The preview header shows 'Live (changes vs …)' while change tracking is active. Edits to the source files are reflected in real time, with the diff updating as you type.

To disable change tracking, click *Changes ✓* in the header (or run '**SpecPress: Disable Change Tracking**'). The preview returns to its normal rendering.

While tracked changes are shown (live preview with change tracking, or a static multi-file preview comparing two versions), the arrow buttons in the preview's header jump to the previous/next change (also "SpecPress: Go to Next / Previous Change" in the Command Palette, to which you can assign keyboard shortcuts). The change is placed in the upper third of the preview and briefly highlighted; the status bar shows its position (e.g. "tracked change 3 of 12 in the preview"). In the live preview, the search continues beyond the currently rendered files: if there is no further change in the rendered part, the preview loads the following (or preceding) files and searches on until a change is found or the end (start) of the specification is reached.

Changes are compared section by section: sections are matched between the two versions by their resolved heading (number and title), and only matched sections are compared word by word. This keeps the tracked changes limited to real edits when files are renamed, added, removed, reordered or split into a folder of files (e.g. one file per subsection), because the headings stay the same. A changed heading number (renumbering before the freeze) is shown as a tracked change of the number only. In the live preview, the baseline is taken from the corresponding range of the baseline version, extended outwards until the first and last headings of the preview window are found, so content shifted by renumbering is still matched; baseline sections that belong outside the window are not shown as deleted.

### 1.5.8 3GPP style rendering

The SpecPress library performs extensive 3GPP-style rendering of markdown content (bullet styles, figure/table captions, NOTE/EXAMPLE/Editor's Note paragraphs, ASN.1 syntax highlighting, LaTeX equations, Annex headings, hyperlinks, JsonTable, etc.).

For full documentation of the rendering rules, see the [Conversion Features of the SpecPress library](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md#conversion-features).

![Example of a JsonTable in VS Code](https://raw.githubusercontent.com/Ericsson/SpecPressExt/main/images/05_example_of_JsonTable_in_vscode.png)

Figure 1.5.8-1: Screenshot of a JsonTable in VS-Code

### 1.5.9 Section numbering

Section numbering is a core feature of the SpecPress library. It derives section numbers automatically from the folder and file hierarchy using x-placeholders in headings and captions. Enable it by setting `specpress.deriveSectionNumbers` to `true`.

For full documentation of the section numbering rules (folder/file structure, x-placeholders, auto-generated headings), see [Section Numbering in the SpecPress library documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md#section-numbering).

Numbering problems are reported as errors in the editor and in the Problems panel, e.g. *"Heading level '###' (3) does not match the level of section number 'x.x.x.1' (4). Use '####'."* Where the correction is unambiguous, a quick fix (`Ctrl+.`) is offered. Detected problems:

- heading level (`###`) not matching the level of its section number,
- x-placeholder with the wrong number of `x` components for the file's derived section number,
- heading above the file's level, or a second heading at the file's level,
- manually written section numbers (quick fix converts them to a placeholder),
- placeholders in files whose path provides no section number,
- caption placeholders (`Table x.x-1`) not matching the current section,
- sibling files or folders deriving the same section number (e.g. a file left next to the folder it was split into).

In the preview, affected headings and captions still show the `E.R.R.O.R` marker, now in red with the explanation as tooltip. Exports keep the marker so that problems remain visible in the output.

Typing `#` at the start of an empty line offers headings with the correct level and placeholder. In a file without heading, this is the file's own heading derived from its path (e.g. `## x.x` or `## x.x Overview` in `05_Arch/01_Overview.md`). Below an existing heading, it is the next section at each level and the first sub-section, e.g. `#### x.x.1.2`, `##### x.x.1.1.1` and `### x.x.2` below `#### x.x.1.1`. If the next number already exists further down (frozen specification), a letter suffix is proposed instead, e.g. `### x.x.1a` between `x.x.1` and `x.x.2`. Typing more `#`s narrows the list to deeper levels.

**Cross references** to headings, figures and tables are links whose fragment is the target's number as written in the target file. Use `x` as link text to get the resolved number:

| Markdown | Rendered |
|---|---|
| `[x](03%20Diagrams.md#x.x.1)` | 4.3.1 (heading `### x.x.1 …`) |
| `[x](03%20Diagrams.md#Figure-x.x.1-2)` | Figure 4.3.1-2 (second figure below heading `x.x.1`) |
| `[x](#Table-x.x-1)` | Table 4.1-1 (same file) |

Figures and tables are identified by the number of their enclosing heading plus the running number, since caption placeholders such as `x.x.x-1` repeat within a file; the fragment must not contain spaces. Instead of writing such links by hand, use **SpecPress: Insert Reference** (editor context menu or `Ctrl+Alt+R`): choose Heading, Figure or Table, filter the list (shown with resolved numbers) by typing, and press Enter. Selected text becomes the link text. In the preview, clicking a reference jumps to the target or opens the target file; in HTML and DOCX exports it is an internal hyperlink. References whose target does not exist are shown as `E.R.R.O.R` in the preview and are reported in the editor and the Problems panel while you edit the file (and by "SpecPress: Check Linked Files" / *Check* in the preview header for the entire specification). Hovering a reference in the editor shows the derived number and the heading or caption text of its target, e.g. **Figure 4.3.1-2**: Message flow.

Captions are completed the same way: typing `Figure ` or `Table ` at the start of an empty line (or pressing `Ctrl+Space` after a partial keyword such as `Fig`) offers the caption with the placeholder of the nearest numbered heading above and the next running number of that caption type in its section. For example, below `### x.x.1` with one figure already present, `Figure x.x.x-2: ` is proposed (resolved `Figure 5.1.1-2`). Between existing captions, a letter suffix is proposed, e.g. `Table x.x-1a: ` between tables `-1` and `-2`.

### 1.5.10 Mermaid diagram caching

When exporting to DOCX, mermaid diagrams are rendered to SVG using a hidden VS-Code webview. The mermaid library (`mermaid.min.js`) is automatically downloaded from CDN on first use and cached in VS-Code's global storage. It is refreshed every 24 hours; if offline, the stale cache is reused.

The rendered SVGs are cached on disk (in a `cached/` directory next to the spec root) so that unchanged diagrams are never re-rendered. For full documentation of the SVG caching mechanism (cache location, cache keys, cleanup), see [Diagram Caching in the SpecPress library documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md#diagram-caching-mermaid-and-msc-gen).

### 1.5.11 MSC-Gen diagrams

Fenced code blocks tagged `mscgen` are rendered as MSC-Gen diagrams in the live preview, multi-file preview, HTML export, and DOCX export.

Three diagram types are supported:

- **signalling** (default) — MSC sequence diagram
- **block** — MSC block diagram
- **graph** — Graphviz DOT graph (auto-detected when the code starts with `graph {`)

The type can be set explicitly with an `@type=` directive on its own line:

````markdown
```mscgen
@type=block
msc { ... }
```
````

Rendering requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool to be installed. If it is not found, a warning is shown before export and diagrams are skipped with a placeholder.

The diagram style defaults (hscale, defstyle) are the built-in defaults of the specpress library (`lib/css/mscgen-config.json`). The CLI tools accept another configuration with `--mscgen-config <file>`.

### 1.5.12 Band Combinations

The extension provides a dedicated side pane for working with RAN4 band combination data (TS 38.101). It allows browsing, filtering, validating, and previewing band combination JSON files directly in VS Code.

**Configuration:**

To enable the Band Combinations pane, configure the `specpress.bandCombinationFolder` setting to point to the folder containing your band combination JSON files:

```json
{
  "specpress.bandCombinationFolder": "path/to/your/bc-data"
}
```

The folder should contain `CA_*.json`, `DC_*.json`, and `n*.json` files as described in the [Band Combinations documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/Band-Combinations.md).

**Features:**

- **Tree view** — Lists all band combinations sorted by BC-ID. Toggle between CA, DC, and Band file types.
- **Filter pane** — Filter by band numbers (Any of / At Least / Only), number of carriers, number of bands, properties (Intra/Inter, FR1/FR2, Contiguous/Non-contiguous, NR only, SUL), UL/DL notes, and git-modified status.
- **Preview** — Click a BC entry to see a rendered preview of its data.
- **Validation** — Run schema and content validation against the loaded data, with results written to a log file.
- **Normalize** — Right-click a JSON file to rewrite it with canonical key ordering and consistent formatting.

The pane is the **Band Combinations** container in the activity bar with the views *Filter*, *Validation* and *Band Combinations* (tree). The tree's title bar has *Refresh*, *Normalize*, *Preview Filtered* (preview of all filtered entries), *Export Git Diff* (diff of the data between two commits, saved to the export folder) and *Toggle Auto Preview*. "Configure Band Combination Folder" sets `specpress.bandCombinationFolder`.

### 1.5.13 JsonTable editor

JsonTables (tables defined in JSON files, see [1.5.8 3GPP style rendering](#158-3gpp-style-rendering)) can be edited in a table view instead of as JSON:

- Explorer or editor context menu on a `.json` file: "**SpecPress: JsonTable Editor**".
- In a markdown file, right-click on a link such as `[JsonTable](tables/table1.json)` and choose "**SpecPress: Open/Create JsonTable**": the file opens in the editor, or it is created with an empty table first.

Cells show the rendered markdown; double-click a cell to edit its markdown (toolbar for bold, italic, code and line breaks). Rows and columns can be added, deleted and reordered by dragging; cells can be merged with the cell above or to the left via the context menu; each column has an alignment and a "merge on absence" setting. Every change is written to the JSON file and saved.

### 1.5.14 Commenting

The **SpecPress Comments** container in the activity bar has the views *Filter*, *Comments* (tree of all comments per file) and *Details* (the selected comment with its replies: Resolve, Reply, Set Anchor Position, JSON, Delete; double-click the text to edit it). "SpecPress: Add Comment" (editor context menu) adds a comment at the cursor; hovering a commented line shows the comments. The comments are JSON files in `specpress.commentFolder`, and `specpress.userId` / `specpress.userName` identify the author. See the [commenting documentation](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/Commenting.md).

### 1.5.15 Following git diffs

When a git diff of a specification file (markdown or ASN.1) is opened from the Source Control pane or the Git Graph/Timeline, the preview shows the same two versions (setting `specpress.followDiffEditor`, also "Follow git diffs" under *⋯* in the preview header):

- **Working copy vs. a commit:** live preview with change tracking against that commit. The preview always renders the right side, also when the left side is clicked.
- **Commit vs. commit:** static comparison of this file, with scroll sync in both directions.
- A diff against the index (unstaged changes) is compared against HEAD.

Enabling or disabling change tracking manually while a diff is shown overrides it; otherwise, leaving the diff restores the change tracking that was active before. Not covered yet: diffs opened with "Open Changes" from a file's context menu.

### 1.5.16 Commands

| Command | Where | What it does |
| --- | --- | --- |
| SpecPress: Open Preview | Editor context menu, Command Palette | Live preview of the file in the editor (1.5.1) |
| SpecPress: Preview Selected | Explorer context menu | Multi-page preview of the selected files/folders (1.5.2) |
| SpecPress: Show multi-page preview (`Ctrl+Shift+M`) | Command Palette, preview header *Multi* | The last multi-page preview started (1.5.1) |
| SpecPress: Multi-Page Preview of ... | Command Palette | Choose the scope of the multi-page preview (1.5.1) |
| SpecPress: Enable / Disable Change Tracking | Command Palette, preview header | Change tracking against a commit (1.5.7) |
| SpecPress: Go to Next / Previous Change | Preview header, Command Palette | Jump between tracked changes (1.5.7) |
| SpecPress: Export | Explorer context menu, Command Palette | Opens the export form (1.5.4) |
| SpecPress: Check Linked Files | Explorer context menu | Link check of the selected files (1.1) |
| SpecPress: Check Linked Files of the Specification | Command Palette, preview header *Check* | Link and reference check of the specification root |
| SpecPress: Insert Reference (`Ctrl+Alt+R`) | Editor context menu | Link to a heading, figure or table (1.5.9) |
| SpecPress: JsonTable Editor, SpecPress: Open/Create JsonTable | Explorer / editor context menu | JsonTable editor (1.5.13) |
| SpecPress: Add Comment, SpecPress: Validate Comment Positions, SpecPress: Refresh Comments | Editor context menu, Comments view | Commenting (1.5.14) |
| SpecPress: Normalize Band Combination, Refresh Band Combinations, Configure Band Combination Folder | Explorer context menu, Band Combinations view | Band combinations (1.5.12) |
| SpecPress: Show Debug Log | Command Palette | Path of the debug log (`specpress.enableDebugLogging`) |
| SpecPress: Initialize New Specification Workspace | Command Palette, Explorer context menu (empty workspace only), preview side bar without spec root | Populates an empty workspace with the folders, files and settings of a new specification (1.3) |

## 1.6 Development and Testing

### 1.6.1 Getting the source code

Clone the repository and install dependencies as described in [1.2.1 Building from Source](#121-building-from-source).

### 1.6.2 Running in debug mode

When you want to run the plugin in debug/development mode you should load this repo as workspace in VS-Code. Then you may press F5 to start the launch script (see ".vscode" subfolder). But before doing so, make sure that you cloned also an example specification e.g. from `https://forge.3gpp.org/rep/fs_6gspecs_new/guides`.

The SpecPress library is part of this repository (`lib/`), so changes to the library and to the extension are developed, tested and released together. The TypeScript sources of the RAN4 band combination library (`lib/ran4/`) are compiled to `dist/` by `npm run build`; the F5 launch configuration runs this build automatically.

The recommended development workflow:

1. `npm install` — once, or after dependency changes
2. `npm run test:quick` — builds `dist/` and runs the unit tests of the library and the extension
3. Press F5 — manual testing in the Extension Development Host
4. `npm run release` — full test run and VSIX build (see [1.2.1 Building from Source](#121-building-from-source))
5. `npm run deploy` — publishes the released version (see below)

To publish a version, first release it locally with `npm run release`, try the VSIX, commit the new version and CHANGELOG on `main` and push them. Then run `npm run deploy`. It checks that:

- the current branch is `main` and the working tree is clean,
- `vsix/specpressext-<version>.vsix` exists for the version in `package.json` (and asks if it is older than the last commit),
- CHANGELOG.md has a section for the version and no "Unreleased" entries (else it asks),
- after `git fetch`, `main` is neither ahead of nor behind `origin/main`,
- the tag `v<version>` does not exist yet, locally or on GitHub.

After a confirmation, it runs all tests again (at below-normal priority) and pushes the tag `v<version>`; nothing else is pushed and the version is not changed. The tag starts the GitHub workflow ([.github/workflows/release.yml](.github/workflows/release.yml)), which checks that the tag matches `package.json` and is on `main`, builds and tests the VSIX on a clean runner, attaches it to a GitHub Release and publishes it to Open VSX.

### 1.6.3 Running tests

All tests run with Node.js and do not require VS-Code. After `npm install`, run the test suite:

```bash
npm test
```

The full test suite includes DOCX DIFF end-to-end tests that require Microsoft Word or LibreOffice, and tests that need Chrome/Edge for mermaid. If these programs are not installed, the tests are skipped with a message. On GitHub, the workflow `.github/workflows/ci.yml` runs `npm test` for every pull request and every push to `main`.

For faster testing during development, use the quick mode which skips slow tests:

```bash
npm run test:quick
```

Local test runs yield to other work: the test runner (`scripts/run-tests.js`) lowers the priority of itself and of every process it starts (tests, headless browsers, Word/LibreOffice) to "below normal" (nice 10 on Linux/macOS), and runs half of the CPU cores' worth of library test files in parallel. In CI (environment variable `CI` set) both keep their defaults. `SPECPRESS_TEST_PRIORITY=normal` and `SPECPRESS_TEST_CONCURRENCY=<n>` override this.

The tests are organized as follows:

- `test/lib/` — library tests: conversion (markdown-to-HTML, markdown-to-DOCX, section numbering, ASN.1, etc.), RAN4 band combinations, and end-to-end export tests (skipped by `npm run test:quick`).
- `test/vscode/` — extension tests with a mocked `vscode` module (ConfigLoader, StateManager, preview view, export form, outline, JsonTable editor, commenting, Band Combinations, webview security, etc.). They use `node:test` like the library tests and run in one batch, each file in its own process. Shared support in `test/vscode/support/`: `vscode.js` (`createVscodeMock()` with the parts of the API the extension uses and recorded messages/commands, `installVscodeMock()` to make `require('vscode')` return a mock), `gitRepo.js` (`makeTempRepo()` for temporary git repositories) and `fakeDom.js` (`createFakeDom()` to run the webview scripts of `src/vscode/webview/` in node, with clicks and messages).
- `test/scripts/` — tests of the release script helpers.

### 1.6.4 Architecture principles

This extension is a **thin VS Code shell** around the [SpecPress library](https://github.com/Ericsson/SpecPressExt/blob/main/documentation/SpecPress-library.md) in `lib/`. The boundary is strict:

- Extension code (`src/vscode/`) handles ONLY VS Code integration: commands, webviews, configuration, UI.
- All markdown parsing, conversion, rendering, and file processing logic lives in `lib/`.
- Never duplicate library logic in the extension. `lib/` must not depend on VS Code.

Key patterns:

- **ConfigLoader** — centralized settings access with caching; invalidated on `onDidChangeConfiguration`, re-reads lazily.
- **StateManager** — single object for all runtime state; no scattered module-level variables.
- **Command isolation** — each command handler is a self-contained async function in its own file under `src/vscode/`, receiving `state`, `config`, and `context` as parameters.
- **Activation by feature** — `src/extension.js` only creates `config` and `state` and calls the activation modules in `src/vscode/activation/`: `previewSetup.js` (preview side bar, export form, "Releases and CRs", git watchers), `previewCommands.js` (preview, multi-page preview, change tracking, export and link check commands), `commentSetup.js` (comment system and its commands), `languageFeatures.js` (section numbers, cross references, live link check, curly quotation marks, JsonTable editor, band combination pane) and `workspaceSetup.js` (debug log, editor/tab/settings/save listeners). "Initialize New Specification Workspace" (`src/vscode/initWorkspace.js`) is registered directly. Each module registers its own commands and listeners; a new feature gets its own module.
- **Single preview** — one preview webview (the SpecPress Preview view in the secondary side bar); clean up on disposal.
- **Lifecycle management** — tie listener disposal to panel disposal; push all disposables to `context.subscriptions`.
- **Webview security** — every webview gets a Content-Security-Policy via `withCsp()` (`src/vscode/webviewUtils.js`); the extension's own scripts are written as `<script nonce="${NONCE}">`, no inline event handlers, and values inserted into HTML are escaped with `escapeHtml`.
- **Webview scripts in files** — the scripts and styles of the webviews are plain files in `src/vscode/webview/`: the preview (`header`, `outline`, `sections`, `export`, `releases`), `comments/`, `bandcombinations/` and `jsonTable/`. The HTML generators insert them with `webviewAsset('comments/detail.js')` (`webviewUtils.js`, read once) inside their nonce'd `<script>` / `<style>` elements; `scrollSync.js` is inserted the same way by `previewManager.js`. Data reaches the scripts through messages or a few `window.__sp…` globals, listed in the header comment of each file. A test checks that every referenced file exists and every file is used.
- **Git calls** — through the library's `git()` (async) and `gitSync()` (`lib/common/gitHelpers.js`): no shell, arguments as an array. Refs typed by the user are resolved with `describeCommit()` / `resolveCommit()`, which reject refs starting with `-`.

### 1.6.5 Coding style

- **CommonJS** modules (`require()` / `module.exports`)
- **2-space indentation**, no semicolons
- **Single quotes** for strings, template literals for HTML/multi-line
- **camelCase** for functions and variables, **PascalCase** for classes
- **Command IDs**: `specpress.` prefix (e.g., `specpress.preview`)
- Import dependencies at the top, grouped: VS Code API → Node.js built-ins → SpecPress library (`lib/`)

### 1.6.6 Anti-patterns to avoid

- ❌ Implementing conversion logic in the extension — delegate to the SpecPress library
- ❌ Scattered module-level `let` variables — use StateManager
- ❌ Hardcoded path separators — use `path.join()`
- ❌ Ignoring user cancellation (null from dialogs/pickers) — always check and return early
- ❌ Creating new panels on every invocation — reuse with singleton pattern
