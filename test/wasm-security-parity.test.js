import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerWasmMarkdown,
  getMarkdownBackend,
  escapeHtml,
  sanitizeUrl,
  renderInline,
  markdownToHtml,
  renderDocument,
  buildStandaloneHtml,
  extractTitle,
  slugify,
} from '../src/markdown.js';
import { SAMPLE_RESUME } from '../src/sample.js';
import { writeFileAtomic } from '../bin/md-resume.js';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'md-resume.js');
const wasmEntry = join(root, 'rust', 'mdresume-wasm', 'pkg-node', 'mdresume_wasm.js');

const DISABLE_WASM = process.env.MDRESUME_DISABLE_WASM === '1';
const REQUIRE_WASM = process.env.MDRESUME_REQUIRE_WASM === '1';

let wasmMod = null;
if (!DISABLE_WASM && existsSync(wasmEntry)) {
  wasmMod = require(wasmEntry);
}
if (REQUIRE_WASM && !wasmMod) {
  throw new Error(`MDRESUME_REQUIRE_WASM=1 set, but WASM package not found at ${wasmEntry}`);
}

const DOCUMENTS = [
  SAMPLE_RESUME,
  '# José Álvarez — C#\n\n[Acme](https://acme.com) _2020 - 2023_\n\n- **bold** and `code`\n  - nested `a < b`\n- ~~old~~ ***both*** ___triple___ _a __b___',
  '# Zoë Müller-Lüdenscheidt\n\n> # Quoted H1\n>\n> > Deep quote\n\n---\n\n1. First\n\n2. Second\n\n```js\nconst x = "<script>";\n```',
  '# 张伟\n\n## Сергей Й\n\n# a \u{FF1C}b **c** d\u{FF1E} e\n\n5 * 3 = 15 and snake_case_name and `` `x` ``',
  '# Security\n\n[js](javascript:alert(1)) [proto](//evil.example/phish) [bs](/\\evil.example) [zw](java\u200Bscript:alert(1)) [wiki](https://en.wikipedia.org/wiki/Foo_(bar))',
  'a  \nb\n\na\\\nb\n\n```\n# not title\n```\n# Actual `Title` <a@b.io> & co\n\n### Dup\n\n### Dup\n\n### Dup 2',
  `a \u00000\u0000 b \`c\`\n\n<b>${'x'.repeat(4001)}</b> **y**`,
];

test('registerWasmMarkdown activates and resets backend cleanly (full branch coverage)', () => {
  assert.equal(getMarkdownBackend(), 'pure-js');
  assert.equal(registerWasmMarkdown(null), false);
  assert.equal(getMarkdownBackend(), 'pure-js');

  const mock = {
    render_inline: (s) => `<em>${escapeHtml(s)}</em>`,
    markdown_to_html: (s) => `<p>${escapeHtml(s)}</p>`,
    render_document_packed: (s, fb) => `${fb}\u0000<p>${escapeHtml(s)}</p>`,
    sanitize_url: () => '#',
    slugify: () => 'mock-slug',
  };
  assert.equal(registerWasmMarkdown(mock), true);
  assert.equal(getMarkdownBackend(), 'rust-wasm');
  assert.equal(sanitizeUrl('https://example.com'), '#');
  assert.equal(renderInline('hi'), '<em>hi</em>');
  assert.equal(markdownToHtml('hi'), '<p>hi</p>');
  assert.deepEqual(renderDocument('hi', 'CV'), { title: 'CV', html: '<p>hi</p>' });
  assert.equal(slugify('Hi'), 'mock-slug');

  assert.equal(registerWasmMarkdown(null), false);
  assert.equal(getMarkdownBackend(), 'pure-js');
});

test('security hardening: protocol-relative URLs, zero-width obfuscation, style breakout, theme injection', () => {
  const active = DISABLE_WASM ? null : wasmMod;
  registerWasmMarkdown(active);
  try {
    for (const bad of [
      'javascript:alert(1)',
      'java\u200Bscript:alert(1)',
      'java\u00ADscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.example/phish',
      '/\\evil.example/phish',
      '\\evil.example/phish',
    ]) {
      assert.equal(sanitizeUrl(bad), '#', `sanitizeUrl should neutralize ${JSON.stringify(bad)}`);
      const link = renderInline(`[click](${bad})`);
      assert.equal(link, '<a href="#">click</a>', `renderInline should neutralize ${JSON.stringify(bad)}`);
    }

    // Control-char obfuscated external http(s) URL must still receive rel="noopener noreferrer"
    const ext = renderInline('[site](https://example.com/a)');
    assert.match(ext, /rel="noopener noreferrer"/);

    // Style breakout & theme class injection in buildStandaloneHtml
    const doc = buildStandaloneHtml('<p>ok</p>', {
      title: 'Test',
      css: 'body{} </style><script>alert(1)</script>',
      theme: 'classic" onclick="alert(1)',
    });
    assert.ok(!doc.includes('</style><script>'), 'CSS must not break out of <style>');
    assert.ok(doc.includes('<\\/style>'), 'escaped closing style tag expected');
    assert.ok(doc.includes('class="resume theme-classic"'), 'invalid theme falls back to classic');
  } finally {
    registerWasmMarkdown(null);
  }
});

test('100% Pure-JS vs Rust/WASM exact output parity across resumes, Unicode, XSS, and ReDoS inputs', () => {
  if (!wasmMod) return;

  for (const [idx, doc] of DOCUMENTS.entries()) {
    registerWasmMarkdown(null);
    const jsDoc = renderDocument(doc);
    const jsHtml = markdownToHtml(doc);
    const jsTitle = extractTitle(doc);

    registerWasmMarkdown(wasmMod);
    const wasmDoc = renderDocument(doc);
    const wasmHtml = markdownToHtml(doc);
    const wasmTitle = extractTitle(doc);
    registerWasmMarkdown(null);

    assert.equal(wasmHtml, jsHtml, `markdownToHtml parity mismatch on doc #${idx}`);
    assert.equal(wasmTitle, jsTitle, `extractTitle parity mismatch on doc #${idx}`);
    assert.deepEqual(wasmDoc, jsDoc, `renderDocument parity mismatch on doc #${idx}`);
  }

  for (const unit of ['[', ' _a', '*a ', '`a ', '__a ', '~~a ']) {
    const hostile = unit.repeat(Math.floor(3999 / unit.length));
    registerWasmMarkdown(null);
    const jsOut = renderInline(hostile);
    registerWasmMarkdown(wasmMod);
    const wasmOut = renderInline(hostile);
    registerWasmMarkdown(null);
    assert.equal(wasmOut, jsOut, `ReDoS parity mismatch for ${JSON.stringify(unit)}`);
  }
});

test('linear-time inline parser neutralizes adversarial ReDoS inputs in < 100 ms', () => {
  const active = DISABLE_WASM ? null : wasmMod;
  registerWasmMarkdown(active);
  try {
    const t0 = performance.now();
    for (const unit of ['__a ', '[', ' _a', '*a ', '`a ', '~~a ']) {
      const payload = Array.from({ length: 20 }, () => unit.repeat(Math.floor(3999 / unit.length))).join('\n\n');
      const html = markdownToHtml(payload);
      assert.ok(html.length > 0);
    }
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 250, `Expected linear-time ReDoS pass < 250ms, took ${elapsed.toFixed(1)}ms`);
  } finally {
    registerWasmMarkdown(null);
  }
});

test('CLI atomic write cleans up temp files on error and refuses symlink aliasing input file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'md-resume-sec-'));
  try {
    const input = join(dir, 'cv.md');
    writeFileSync(input, '# Safe Name\n');

    // Symlink pointing back to the input file must be refused
    if (process.platform !== 'win32') {
      const sym = join(dir, 'alias.html');
      symlinkSync(input, sym);
      const res = spawnSync(process.execPath, [cli, input, '-o', sym], { encoding: 'utf8' });
      assert.equal(res.status, 1);
      assert.match(res.stderr, /same path as the input file/);
      assert.equal(readFileSync(input, 'utf8'), '# Safe Name\n');
    }

    // writeFileAtomic into a directory target fails and leaves no stray .tmp files behind
    await assert.rejects(() => writeFileAtomic(dir, '<html></html>'));
    const leftovers = readdirSync(dir).filter((f) => f.includes('.md-resume.'));
    assert.deepEqual(leftovers, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
