import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  registerWasmMarkdown,
  renderInline,
  renderDocument,
  markdownToHtml,
  extractTitle,
  escapeHtml,
  sanitizeUrl,
} from '../src/markdown.js';
import { SAMPLE_RESUME } from '../src/sample.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const wasmMod = require(join(root, 'rust', 'mdresume-wasm', 'pkg-node', 'mdresume_wasm.js'));

// Legacy v1.0.0 quadratic-regex inline renderer (exact pre-audit implementation)
function legacyUnescapeHtml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function legacyRenderInline(text) {
  let src = String(text).replace(/\u0000/g, '\u{FFFD}');
  if (src.length > 4000) return escapeHtml(src).replace(/\n/g, '<br>');
  const stashed = [];
  const stash = (html) => `\u0000${stashed.push(html) - 1}\u0000`;
  src = src.replace(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, ticks, code) => {
    const inner = /^ .* $/.test(code) && code.trim() ? code.slice(1, -1) : code;
    return stash(`<code>${escapeHtml(inner)}</code>`);
  });
  src = escapeHtml(src);
  src = src.replace(/\[([^\]]+)\]\(((?:[^()\s\u0000]|\([^()\s\u0000]*\))+)\)/g, (_, label, url) => {
    const raw = legacyUnescapeHtml(url);
    const external = /^https?:/i.test(raw.trim());
    const rel = external ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `${stash(`<a href="${escapeHtml(sanitizeUrl(raw))}"${rel}>`)}${label}${stash('</a>')}`;
  });
  src = src
    .replace(/\*\*\*(?!\s)(.+?)(?<!\s)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/(^|[^\w_])___(?!\s)(.+?)(?<!\s)___(?![\w_])/g, '$1<strong><em>$2</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)(?<!\s)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/\n/g, '<br>');
  return src.replace(/\u0000(\d+)\u0000/g, (_, i) => stashed[Number(i)]);
}

function medianMs(iters, fn) {
  const times = [];
  for (let i = 0; i < iters; i += 1) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

// Build a 50,000+ line realistic Markdown resume corpus (~1,150 copies of SAMPLE_RESUME)
const sampleLines = SAMPLE_RESUME.split('\n').length;
const repeats = Math.ceil(50_000 / sampleLines);
const largeDoc = Array.from({ length: repeats }, (_, i) =>
  i === 0 ? SAMPLE_RESUME : SAMPLE_RESUME.replace('# Jane Doe', `## Experience Archive ${i}`),
).join('\n\n');
const totalLines = largeDoc.split('\n').length;

// 50,000 rich inline lines
const richLines = Array.from({ length: 50_000 }, (_, i) =>
  `Built **distributed** *services* in \`Rust\` & \`TypeScript\` for [Acme ${i}](https://acme.example/p/${i}) — ~~legacy~~ _v2_`,
);

// Adversarial ReDoS corpus: 120 × ~3,999-char worst-case unclosed delimiter runs
const redosInputs = [];
for (const unit of ['__a ', '[', ' _a', '*a ', '`a ', '~~a ']) {
  const s = unit.repeat(Math.floor(3999 / unit.length));
  for (let k = 0; k < 20; k += 1) redosInputs.push(s);
}

console.log(`markdown-resume-micro Benchmark (${totalLines.toLocaleString()} lines, Node ${process.version})`);

// Verify 100% parity on the 50k-line document
registerWasmMarkdown(null);
const jsFull = renderDocument(largeDoc);
registerWasmMarkdown(wasmMod);
const wasmFull = renderDocument(largeDoc);
registerWasmMarkdown(null);
if (jsFull.title !== wasmFull.title || jsFull.html !== wasmFull.html) {
  throw new Error('50k-line document parity mismatch between Pure-JS and Rust/WASM!');
}

// 1. Full 50k-line Document Render + Title Extraction
// BEFORE: v1.0.0 called markdownToHtml(doc) + extractTitle(doc) (2 full parses!)
registerWasmMarkdown(null);
const docBeforeDoublePassJsMs = medianMs(3, () => {
  const h = markdownToHtml(largeDoc);
  const t = extractTitle(largeDoc);
  if (!h || !t) throw new Error('empty');
});
const docAfterPureJsMs = medianMs(3, () => {
  const r = renderDocument(largeDoc);
  if (!r.html || !r.title) throw new Error('empty');
});
registerWasmMarkdown(wasmMod);
const docAfterWasmMs = medianMs(3, () => {
  const r = renderDocument(largeDoc);
  if (!r.html || !r.title) throw new Error('empty');
});
registerWasmMarkdown(null);

// 2. Adversarial ReDoS Stress Suite (120 × 3,999-char unclosed delimiters)
const redosBeforeMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < redosInputs.length; i += 1) len += legacyRenderInline(redosInputs[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(null);
const redosPureJsMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < redosInputs.length; i += 1) len += renderInline(redosInputs[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(wasmMod);
const redosWasmMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < redosInputs.length; i += 1) len += renderInline(redosInputs[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(null);

// 3. Rich Inline Rendering (50,000 resume bullets)
const inlineLegacyMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < richLines.length; i += 1) len += legacyRenderInline(richLines[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(null);
const inlinePureJsMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < richLines.length; i += 1) len += renderInline(richLines[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(wasmMod);
const inlineWasmMs = medianMs(3, () => {
  let len = 0;
  for (let i = 0; i < richLines.length; i += 1) len += renderInline(richLines[i]).length;
  if (len === 0) throw new Error('empty');
});
registerWasmMarkdown(null);

const results = {
  nodeVersion: process.version,
  platform: `${process.platform}-${process.arch}`,
  documentLines: totalLines,
  inlineLines: richLines.length,
  redosPayloads: redosInputs.length,
  benchmarks: {
    documentRenderAndTitle50kLines: {
      beforeDoubleParseJsMs: Number(docBeforeDoublePassJsMs.toFixed(2)),
      afterSinglePassPureJsMs: Number(docAfterPureJsMs.toFixed(2)),
      afterSinglePassRustWasmMs: Number(docAfterWasmMs.toFixed(2)),
      speedupPureJsVsBefore: Number((docBeforeDoublePassJsMs / docAfterPureJsMs).toFixed(2)),
      speedupRustWasmVsBefore: Number((docBeforeDoublePassJsMs / docAfterWasmMs).toFixed(2)),
      speedupRustWasmVsPureJs: Number((docAfterPureJsMs / docAfterWasmMs).toFixed(2)),
    },
    adversarialReDoS120x4k: {
      beforeLegacyRegexMs: Number(redosBeforeMs.toFixed(2)),
      afterLinearPureJsMs: Number(redosPureJsMs.toFixed(2)),
      afterLinearRustWasmMs: Number(redosWasmMs.toFixed(2)),
      speedupPureJsVsBefore: Number((redosBeforeMs / redosPureJsMs).toFixed(1)),
      speedupRustWasmVsBefore: Number((redosBeforeMs / redosWasmMs).toFixed(1)),
      speedupRustWasmVsPureJs: Number((redosPureJsMs / redosWasmMs).toFixed(2)),
    },
    richInline50kLines: {
      beforeLegacyRegexMs: Number(inlineLegacyMs.toFixed(2)),
      afterLinearPureJsMs: Number(inlinePureJsMs.toFixed(2)),
      afterLinearRustWasmMs: Number(inlineWasmMs.toFixed(2)),
      speedupPureJsVsBefore: Number((inlineLegacyMs / inlinePureJsMs).toFixed(2)),
      speedupRustWasmVsBefore: Number((inlineLegacyMs / inlineWasmMs).toFixed(2)),
      speedupRustWasmVsPureJs: Number((inlinePureJsMs / inlineWasmMs).toFixed(2)),
    },
  },
};

writeFileSync(join(root, 'benchmarks', 'results-rust-accel.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
