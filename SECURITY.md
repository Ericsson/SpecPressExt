# Security

This document describes the security model of SpecPress (the library in `lib/`) and the SpecPress VS Code extension (`src/`), the measures in place, the known limitations, and how to report vulnerabilities. Security fixes are listed in [CHANGELOG.md](CHANGELOG.md) under **Security**.

## Trust model

SpecPress renders and exports specification repositories that are shared through git. Their content (markdown, ASN.1, JSON tables, comment files, CR meta data, settings in `.vscode/settings.json`) is treated as **untrusted data**: opening a cloned repository must not run code or commands, and must not read or write files outside the places described below.

The extension requires a trusted VS Code workspace (it declares no `untrustedWorkspaces` capability, so VS Code does not activate it in Restricted Mode).

## Webviews

The preview, the comment and band combination views, the JsonTable editor and the mermaid renderer are webviews. All of them:

- get a **Content-Security-Policy** (`withCsp()` in `src/vscode/webviewUtils.js`): `default-src 'none'`, scripts only with a nonce, images and styles only from the webview's own resources (`data:` images; the preview also allows `https:` images);
- run only the extension's own scripts: they are written as `<script nonce="${NONCE}">`, and the placeholder is random per session and replaced by a fresh nonce on every load. Scripts and inline event handlers in rendered content (raw HTML in markdown, JSON tables, comments) do not run;
- use no inline event handlers (`onclick=` …) themselves; buttons carry their action in `data-*` attributes;
- check the messages they receive: commands from the preview header against an allowlist, comment IDs and log paths against the known comments and logs, JsonTable row/column indices and column keys (`__proto__` etc. are rejected).

Values inserted into HTML that are not rendered markdown are escaped with `escapeHtml` (`lib/common/htmlEscape.js`), e.g. table of contents entries, CR cover page and front page fields, comment authors and IDs. Markdown in CR cover page fields, comments and JsonTable editor cells is rendered without raw HTML.

The hover of a commented line is trusted markdown for exactly one command (`specpress.showCommentFromHover`); `command:` links in comment texts do not run.

## Running external programs

- **git** is called through `git()` / `gitSync()` (`lib/common/gitHelpers.js`) without a shell: arguments are passed as an array. Refs typed by the user are resolved with `resolveCommit()` / `describeCommit()`, which reject refs starting with `-` (so they cannot be read as git options).
- Microsoft Word, LibreOffice, msc-gen, the headless browser for mermaid and the system's file manager are started with an argument array, without a shell.
- `specpress.renderers` (custom renderers, JavaScript run in the extension host) is read from the **user settings only**; values in workspace settings are ignored.

## Files

### Specification root

The specification root (`specpress.specificationRootPath`) contains the specification files (markdown, ASN.1), images, JsonTable files and the CR meta data (`history/CRxxxx.json`, `history/CR####.json`). Links in markdown are resolved relative to the linking file.

### Commit snapshots

To render or export a git commit, SpecPress unpacks it (`git archive`) to `<temp>/specpress-cache/<commit hash>/`. The folder is always named after the full commit hash (refs are resolved first), and only such a folder is deleted and recreated when it is incomplete.

### Comments folder

Comments are JSON files in `specpress.commentFolder`, by default outside the specification root (relative paths are resolved from the spec root's parent, e.g. `"comments"` creates a sibling folder). The setting has no default: the commenting feature only works once it is configured, so that the location is a conscious decision. Absolute paths are allowed (e.g. for shared comment storage); absolute paths containing `..` are rejected.

### CR meta data

The draft CR is `history/CRxxxx.json` in the specification root; approved CRs are `history/CR####.json`. Only files matching these names in that folder are read. `loadCRCoverPageData()` accepts only `.json` files.

### Diagram cache

Rendered mermaid and MSC-Gen diagrams are cached in `cached/`, a sibling of the specification root. File names are SHA-256 hashes of the diagram source and configuration; no user input is used in paths. Unused cache files are removed after local exports.

### Front page data

`specpress.frontPageData` points to a JSON file chosen by the user, inside or outside the specification root. Placing it inside the specification root (e.g. `assets/frontpage.json`) is recommended.

## Known limitations

- **Linked files are not confined to the repository.** Image and JsonTable paths in markdown (also absolute paths and `../` paths) are read wherever they point, and exports embed them. A specification from an untrusted source could therefore embed local files into an exported HTML or DOCX file, e.g. in a CI job that publishes exports.
- **Exported HTML keeps raw HTML** of the markdown (specifications use it on purpose); exported HTML files have no Content-Security-Policy.
- **Mermaid is loaded from a CDN** (`cdn.jsdelivr.net`, mermaid 10) by the headless browser and for the local bundle, without an integrity check.
- **Resource limits:** large files, large repositories or many diagrams can use a lot of memory and time; JSON files of the band combination data are limited to 10 MB each and 100 MB per validation run.

Only open specification repositories from sources you trust, and review merge requests before exporting them in CI.

## Checklist for new features

- [ ] Content from the repository is treated as data: escaped when inserted into HTML, never evaluated or run.
- [ ] New webview HTML uses `withCsp()`, `<script nonce="${NONCE}">` and no inline event handlers; received messages are validated.
- [ ] External programs are started with an argument array (no shell); refs and paths from user input are validated first.
- [ ] Files outside the specification root are only accessed at explicitly configured locations.
- [ ] Settings that point to code or executables are not read from workspace settings.
- [ ] The behaviour is documented here and in the setting's description.

## Reporting security issues

Please do not open a public GitHub issue for a vulnerability. Report it privately to the maintainers, e.g. via GitHub's private vulnerability reporting (Security tab › *Report a vulnerability*, if enabled for this repository), with a description, steps to reproduce, the potential impact and, if possible, a suggested fix.
