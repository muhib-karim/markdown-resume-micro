<p align="center">
  <img src="docs/assets/brand/banner.png" alt="markdown-resume-micro banner" width="100%">
</p>

<!-- vet-brand-kit:start -->
<p align="center">
  <img src="docs/assets/brand/logo.svg" alt="Markdown Resume Micro logo" width="60" height="60">
</p>

<p align="center">
  <a href="https://muhib-karim.github.io/markdown-resume-micro/"><img src="docs/assets/brand/btn-site.svg" alt="Open Live Builder"></a>
  <a href="#quick-start"><img src="docs/assets/brand/btn-quickstart.svg" alt="Quickstart"></a>
  <a href="#features"><img src="docs/assets/brand/btn-themes.svg" alt="Features"></a>
  <a href="SECURITY.md"><img src="docs/assets/brand/btn-security.svg" alt="Security"></a>
</p>
<!-- vet-brand-kit:end -->


<p align="center"><b>Write your resume in Markdown. Print it as a PDF. Nothing leaves your browser.</b></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/muhib-karim/markdown-resume-micro"></a>
  <img alt="Top language" src="https://img.shields.io/github/languages/top/muhib-karim/markdown-resume-micro">
  <a href="https://github.com/muhib-karim/markdown-resume-micro/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/muhib-karim/markdown-resume-micro/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/muhib-karim/markdown-resume-micro/stargazers"><img src="https://img.shields.io/github/stars/muhib-karim/markdown-resume-micro?style=for-the-badge&color=FBBF24&label=Stars" alt="GitHub Stars"></a>
  <a href="https://github.com/muhib-karim/markdown-resume-micro/network/members"><img src="https://img.shields.io/github/forks/muhib-karim/markdown-resume-micro?style=for-the-badge&color=38BDF8&label=Forks" alt="GitHub Forks"></a>
  <a href="https://buymeacoffee.com/muhib.karim"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=071222&labelColor=0B192E" alt="Buy Me a Coffee"></a>
</p>

# markdown-resume-micro

A free, open-source Markdown resume builder that runs **100% client-side**. Type Markdown on the left, see a print-ready resume on the right, then save it as a PDF through your browser's print dialog or export a self-contained HTML file. There is no backend, no account, no analytics and no third-party scripts: the app is plain HTML, CSS and vanilla JavaScript ES modules with **zero runtime or dev dependencies**.


<!-- vet-poster:start -->
<p align="center">
  <img src="docs/assets/brand/poster.png" alt="Markdown Resume Micro architecture overview" width="100%">
</p>
<!-- vet-poster:end -->

## Features

- **Live preview**: the resume re-renders on every keystroke.
- **Print / Save as PDF**: dedicated print stylesheet hides the editor and toolbar and lays out an A4/Letter page; use the browser's "Save as PDF" destination.
- **Export HTML**: downloads a single standalone `.html` file with the resume stylesheet inlined.
- **Open / Save `.md`**: import an existing Markdown file or download your current source.
- **3 themes**: Classic, Modern and Compact (tighter spacing to fit one page).
- **Local autosave**: content and theme are kept in `localStorage` in your browser only; the status line says so if the browser could not save.
- **No tracking**: no network requests besides loading the app's own files; a Content-Security-Policy restricts scripts, styles and connections to the same origin.
- **Safe linear-time rendering**: raw HTML in the Markdown is escaped, link URLs are restricted to `http(s)`, `mailto`, `tel` and safe relative links (`javascript:`, `data:`, `vbscript:`, zero-width/control-char obfuscation, and protocol-relative `//` / `/\` URLs are neutralised), and `buildStandaloneHtml` neutralises `</style` breakouts and invalid theme classes. Both the zero-dependency pure-JS parser and optional fat-LTO Rust/WASM engine (`rust/mdresume-wasm`) run in strict O(N) linear time (zero backtracking / ReDoS-proof). Exported HTML files carry their own Content-Security-Policy that forbids scripts altogether.
- **Keyboard friendly**: every toolbar control and both panes can be reached with <kbd>Tab</kbd>.
- **Offline CLI**: `node bin/md-resume.js` (or `md-resume` after `npm link`) converts a `.md` file into the same standalone HTML from the terminal.

Supported Markdown: `#`–`######` headings, paragraphs, hard line breaks (trailing `\` or two spaces), `**bold**` / `__bold__`, `*italic*` / `_italic_`, `***both***`, `~~strike~~`, `` `code` `` (double backticks work too), `[links](url)`, nested bulleted and numbered lists, `>` blockquotes, `---` rules and fenced code blocks. Tables, images and a few other constructs are not supported (see [Limitations](#roadmap--limitations)).

## Quick start

**Use it online:** <https://muhib-karim.github.io/markdown-resume-micro/>: published by the included GitHub Pages workflow once Pages is enabled for the repository (Settings → Pages → Source: *GitHub Actions*).

**Run locally** (requires only a static file server, because browsers block ES modules over `file://`):

```bash
git clone https://github.com/muhib-karim/markdown-resume-micro.git
cd markdown-resume-micro
python3 -m http.server 8000
# open http://localhost:8000
```

Any static server works (`npx serve`, etc.). There is nothing to install or build.

## Usage

### Web app

1. Edit the Markdown in the left pane (a sample resume is loaded on first visit; **Load sample** restores it).
2. Pick a theme from the toolbar.
3. Click **Print / Save as PDF** and choose *Save as PDF* as the destination. Turning off the browser's "Headers and footers" option gives the cleanest result.
4. Or click **Export HTML** / **Save .md** to download files.

A minimal resume:

```markdown
# Jane Doe

Systems Engineer · Toronto, ON\
[jane@example.com](mailto:jane@example.com) · [github.com/janedoe](https://github.com/janedoe)

## Experience

### Systems Engineer — Example Corp
*2023 – Present*

- Automated provisioning with `Terraform`
- Built CI pipelines with GitHub Actions
```

The first `#` heading becomes the page title and the download filename (e.g. `jane-doe.html`).

### CLI (Node.js 22.8+)

```bash
node bin/md-resume.js --help
node bin/md-resume.js examples/resume.md -o resume.html --theme modern
node bin/md-resume.js examples/resume.md --output=resume.html --theme=compact
node bin/md-resume.js examples/resume.md > resume.html   # stdout
npm run example                                           # builds examples/resume.html
```

Open the generated HTML in a browser and print to PDF; it prints with the same 14 mm page margins as the web app.

The package is not published to npm. To get an `md-resume` command on your `PATH`, run `npm link` in the repository. Exit codes: `0` success, `1` runtime failure (for example an unreadable input file), `2` usage error. The CLI refuses to write its output over the input file.

## Architecture

The Markdown renderer is a small, pure module with no DOM access, shared by the browser app, the CLI and the test suite.

```mermaid
flowchart LR
    subgraph Browser
        ED[textarea editor] -->|input event| APP[src/app.js]
        APP -->|markdownToHtml| MD[src/markdown.js]
        MD --> PV[preview article<br/>styles/resume.css]
        APP <-->|autosave| LS[(localStorage)]
        PV -->|window.print| PDF[Browser print dialog<br/>Save as PDF]
        APP -->|buildStandaloneHtml + Blob| HTML[resume.html download]
    end
    CLI[bin/md-resume.js] -->|markdownToHtml| MD
    TESTS[test/*.test.js<br/>node:test] --> MD
    TESTS --> CLI
```

- `src/markdown.js`: single-pass line-based block parser (`renderDocument`) plus zero-allocation O(N) linear-time inline renderer with optional fat-LTO Rust/WASM acceleration (`registerWasmMarkdown` -> `rust/mdresume-wasm`). All input is HTML-escaped first, URLs pass through a strict allow-list, and generated tags are kept behind unforgeable placeholders.
- `rust/mdresume-wasm/`: optional Rust/WASM crate (`opt-level = 3`, fat LTO, `85.4 KB` stripped `.wasm`, `0` clippy warnings) with 100%-parity output against `src/markdown.js`.
- `src/app.js`: DOM wiring: single-pass rendering with unchanged-source caching (avoiding redundant re-parses and DOM thrashing on theme switches and `afterprint`), debounced autosave (flushed when the tab is hidden or closed), file import and Blob downloads.
- `src/storage.js`: `localStorage` wrapper that reports whether a write really happened.
- `styles/app.css`: editor/preview layout and the `@media print` rules that hide the UI.
- `styles/resume.css`: resume typography and themes; also inlined, print rules included, into exported HTML.
- `scripts/build-site.js`: copies the static files into `_site/` for GitHub Pages.
- `scripts/lint.js`: the dependency-free lint described below.

## Performance & Rust/WASM Acceleration

Both `src/markdown.js` and the optional Rust/WASM crate ([`rust/mdresume-wasm/`](rust/mdresume-wasm/)) replace quadratic regex passes with zero-aux-allocation O(N) linear-time scanners and single-pass document + title rendering (`renderDocument`).

Verified benchmarks on Node `v22.23.5` (`linux-x64`, reproducible via `npm run bench:rust` -> [`benchmarks/results-rust-accel.json`](benchmarks/results-rust-accel.json), 100% output parity verified):

| Workload | Before (v1.0.0 Regex / 2-Pass) | After (Linear Pure-JS) | After (Rust/WASM) | Speedup |
|---|---:|---:|---:|---:|
| Full resume render + title (51,392 lines) | `260.46 ms` | `131.69 ms` (`1.98×`) | **`55.15 ms`** | **`4.72×`** vs before / **`2.39×`** vs JS |
| Adversarial ReDoS suite (120 × 4k unclosed delimiters) | `831.64 ms` | `19.57 ms` (`42.5×`) | **`16.88 ms`** | **`49.3×`** vs before / **`1.16×`** vs JS |
| Rich inline formatting (50,000 resume bullets) | `533.96 ms` | `458.64 ms` (`1.16×`) | **`317.71 ms`** | **`1.68×`** vs before / **`1.44×`** vs JS |

### Security & Reliability Audit Fixes

- **ReDoS elimination (`src/markdown.js` & `rust/mdresume-wasm`)**: replaced quadratic backtracking regexes for code spans, links, emphasis, and strikethrough with strictly O(N) scalar-cursor scanners (`49.3×` faster on adversarial payloads).
- **XSS & style hardening (`src/markdown.js`)**: blocked protocol-relative (`//`, `/\`), backslash, and zero-width/bidi-obfuscated URLs in `sanitizeUrl`; escaped `</style` sequences and validated theme class names in `buildStandaloneHtml`; ensured `rel="noopener noreferrer"` checks normalized schemes.
- **CLI atomic writes & symlink guard (`bin/md-resume.js`)**: replaced raw `writeFile` with atomic same-directory temp-file + `rename` (`writeFileAtomic` with cleanup on error), detected symlink aliasing to the input file via `realpath`, and switched to single-pass `renderDocument`.
- **Browser render caching (`src/app.js`)**: avoided double parsing on every keystroke and skipped redundant `preview.innerHTML` rebuilds during theme switches and `afterprint`.

## Testing

```bash
npm run lint            # node --check on every JS file + text hygiene + project rules
npm test                # node --test: renderer, CLI, storage, site, parity and browser suites
npm run test:coverage   # the same suites with 95/90/90 coverage gate (needs Node 22.8+)
npm run build           # assemble the static site into _site/
npm run build:wasm      # optional: compile rust/mdresume-wasm via wasm-pack
npm run bench:rust      # optional: run 51k-line + ReDoS benchmark
```

`npm run check` is kept as an alias of `npm run lint`.

The tests use Node's built-in `node:test` runner: no packages to install. They cover inline formatting, block parsing, nested lists, XSS cases (script tags, `javascript:` / `data:` URLs, attribute break-out), inputs that used to freeze or overflow the renderer, CRLF and byte-order-mark input, title/filename extraction, the standalone HTML wrapper, the storage wrapper and the CLI (`--help`, argument errors, exit codes, running through a symlinked `bin`, file and stdout output). `test/site.test.js` checks that `index.html`, `src/app.js` and the Pages build agree with each other.

`test/browser.test.js` drives the real page in headless Chrome or Chromium: keyboard access, contrast, autosave, import, export and print: using only Node built-ins. It needs Node 22.8+ and a Chrome/Chromium binary (set `CHROME_BIN` if it is not on your `PATH`) and skips itself otherwise. Set `REQUIRE_BROWSER=1` to turn a missing browser into a failure, as CI does.

`scripts/lint.js` syntax-checks every JavaScript file, rejects CRLF, tabs, trailing whitespace and invisible control characters, and enforces three project rules: no dependencies, GitHub Actions pinned to commit SHAs, and no broken relative links in this README.

CI (`.github/workflows/ci.yml`) runs the lint, the tests and the site build on Node 22, 24 and 26, including the coverage gate (95 % lines, 90 % branches, 90 % functions) and the browser tests. `.github/workflows/pages.yml` runs the same checks and then deploys `_site/` to GitHub Pages on pushes to `main`. Actions are pinned to commit SHAs and kept current by Dependabot.

## Project structure

```
.
├── index.html               # app shell (toolbar, editor, preview)
├── src/
│   ├── markdown.js          # pure Markdown → HTML renderer
│   ├── app.js               # browser UI logic
│   ├── storage.js           # localStorage wrapper that reports failed writes
│   └── sample.js            # starter resume
├── styles/
│   ├── app.css              # layout + print rules
│   └── resume.css           # resume themes
├── bin/md-resume.js         # CLI
├── examples/resume.md       # sample resume (kept in sync with src/sample.js by a test)
├── scripts/
│   ├── build-site.js        # GitHub Pages build
│   └── lint.js              # dependency-free lint
├── rust/mdresume-wasm/      # optional Rust/WASM linear-time Markdown & sanitizer crate
├── benchmarks/              # reproducible 51k-line & ReDoS benchmark (`bench_rust_accel.mjs`)
├── test/                    # node:test suites (unit, CLI, security/WASM parity, site, browser)
├── docs/banner.svg
├── CONTRIBUTING.md
├── SECURITY.md
└── .github/                 # workflows/ci.yml, workflows/pages.yml, dependabot.yml
```

## Roadmap / limitations

- PDF export relies on the browser's print dialog; there is no in-app PDF generator, so output varies slightly between browsers.
- The renderer is a deliberately small Markdown subset: no tables, images, inline HTML, reference-style links, autolinks (`<https://…>`), link titles, backslash escapes or HTML entities (`&nbsp;` is shown literally).
- Unbalanced mixes of bold and italic markers, such as `**a *b***`, can produce mis-nested tags; keep the markers balanced.
- To stay responsive on hostile input, inline formatting is applied to at most 4,000 characters at a time: a longer paragraph is formatted line by line, and a single longer line or list item is shown as plain text. Blockquotes nest at most 32 levels deep.
- Autosave is per-browser `localStorage`; clearing site data deletes it, so keep a `.md` copy with **Save .md**.
- The app needs a browser with ES modules and regular-expression lookbehind: any current Chrome, Edge or Firefox, or Safari 16.4 and newer. The automated browser tests run against headless Chrome only.
- Possible next steps: tables, more themes, a two-column layout, page-break hints.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Before opening a pull request, run `npm run lint` and `npm test`. Please keep each pull request focused and say how you tested it.

To report a security problem, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.


## Support

<p align="center">
  If <strong>Markdown Resume</strong> saves you time, consider supporting ongoing development:
</p>
<p align="center">
  <a href="https://buymeacoffee.com/muhib.karim" target="_blank" rel="noopener noreferrer">
    <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="48">
  </a>
</p>
## License

[MIT](LICENSE) © 2026 Muhib Al Karim
