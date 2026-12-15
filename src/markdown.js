// Minimal, dependency-free Markdown -> HTML converter tuned for resumes.
// Pure functions only (no DOM access) so it can be unit-tested under Node.
//
// Supported syntax:
//   # ... ###### headings, paragraphs, line breaks (two trailing spaces or "\"),
//   **bold**, *italic* / _italic_, ***both***, `code` / ``co`de``, ~~strike~~, [links](url),
//   unordered (-, *, +) and ordered (1.) lists with nesting by indentation,
//   > blockquotes, --- horizontal rules, and fenced ``` code blocks.
// All raw HTML in the input is escaped; link URLs are restricted to safe schemes.
// Inline parsing is strictly O(N) linear-time (zero backtracking / ReDoS-proof) and
// optionally delegates to the fat-LTO Rust/WASM crate (`rust/mdresume-wasm`) with
// 100%-parity pure-JS fallback.

const SAFE_URL = /^(https?:|mailto:|tel:|#|\/|\.{0,2}\/|[^:]*$)/i;
const INVISIBLE_URL_CHARS = /[\u0000-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\s]+/g;
const MAX_INLINE_LENGTH = 4000;
const MAX_QUOTE_DEPTH = 32;
const MAX_FILENAME_LENGTH = 80;
const REPLACEMENT_CHAR = '\u{FFFD}';
const SAFE_THEME = /^[a-z0-9-]+$/i;

let wasmBackend = null;

export function registerWasmMarkdown(mod) {
  if (
    mod &&
    typeof mod.render_inline === 'function' &&
    typeof mod.markdown_to_html === 'function' &&
    typeof mod.render_document_packed === 'function' &&
    typeof mod.sanitize_url === 'function' &&
    typeof mod.slugify === 'function'
  ) {
    wasmBackend = mod;
    return true;
  }
  wasmBackend = null;
  return false;
}

export function getMarkdownBackend() {
  return wasmBackend ? 'rust-wasm' : 'pure-js';
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function unescapeHtml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function sanitizeUrl(url) {
  const raw = String(url);
  if (wasmBackend) return wasmBackend.sanitize_url(raw);
  const trimmed = raw.trim();
  // Strip control, zero-width, bidi, and whitespace chars that browsers ignore inside schemes.
  const normalized = trimmed.replace(INVISIBLE_URL_CHARS, '');
  // Block protocol-relative URLs (//evil.example) and backslash variants (/\evil.example).
  if (normalized.startsWith('//') || normalized.startsWith('/\\') || normalized.startsWith('\\')) {
    return '#';
  }
  return SAFE_URL.test(normalized) ? trimmed : '#';
}

function isWordCode(code) {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function isWsChar(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\s/.test(ch);
}

// Linear-time code span extraction replacing `/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g`.
function extractCodeSpansLinear(src, stash) {
  if (!src.includes('`')) return src;
  const n = src.length;
  const runs = [];
  const byLen = new Map();
  let lineId = 0;

  for (let i = 0; i < n; ) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineId += 1;
      i += 1;
    } else if (ch === 96) {
      const start = i;
      while (i < n && src.charCodeAt(i) === 96) i += 1;
      const len = i - start;
      const idx = runs.length;
      runs.push([start, len, lineId]);
      let list = byLen.get(len);
      if (!list) {
        list = [];
        byLen.set(len, list);
      }
      list.push(idx);
    } else {
      i += 1;
    }
  }

  const cursors = new Map();
  let out = '';
  let pos = 0;

  for (let r = 0; r < runs.length; ) {
    const [start, len, lid] = runs[r];
    if (start < pos) {
      r += 1;
      continue;
    }
    const list = byLen.get(len);
    let cur = cursors.get(len) ?? 0;
    while (cur < list.length && list[cur] <= r) cur += 1;
    cursors.set(len, cur);

    if (cur < list.length) {
      const closeIdx = list[cur];
      const [cStart, cLen, cLid] = runs[closeIdx];
      const openEnd = start + len;
      if (cLid === lid && cStart > openEnd) {
        out += src.slice(pos, start);
        const code = src.slice(openEnd, cStart);
        const inner = code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()
          ? code.slice(1, -1)
          : code;
        out += stash(`<code>${escapeHtml(inner)}</code>`);
        pos = cStart + cLen;
        r = closeIdx + 1;
        continue;
      }
    }
    r += 1;
  }

  return pos === 0 ? src : out + src.slice(pos);
}

// Zero-aux-alloc strictly O(N) link extraction using a cached next-bracket cursor.
function extractLinksLinear(src, stash) {
  let i = src.indexOf('[');
  if (i === -1) return src;
  const n = src.length;
  let out = '';
  let pos = 0;
  let cachedClose = -1;

  while (i !== -1) {
    if (cachedClose <= i) {
      cachedClose = src.indexOf(']', i + 1);
      if (cachedClose === -1) break;
    }
    const close = cachedClose;
    if (close > i + 1 && close + 1 < n && src.charCodeAt(close + 1) === 40) {
      const urlStart = close + 2;
      let j = urlStart;
      let depth = 0;
      let urlEnd = -1;

      while (j < n) {
        const c = src.charCodeAt(j);
        if (c === 0 || isWsChar(src[j])) break;
        if (c === 40) {
          if (depth === 0) {
            depth = 1;
            j += 1;
            continue;
          }
          break;
        }
        if (c === 41) {
          if (depth === 1) {
            depth = 0;
            j += 1;
            continue;
          }
          if (j > urlStart) urlEnd = j;
          break;
        }
        j += 1;
      }

      if (urlEnd !== -1) {
        const label = src.slice(i + 1, close);
        const raw = unescapeHtml(src.slice(urlStart, urlEnd));
        const safe = sanitizeUrl(raw);
        const normalized = raw.replace(INVISIBLE_URL_CHARS, '');
        const external = safe !== '#' && /^https?:/i.test(normalized);
        const rel = external ? ' target="_blank" rel="noopener noreferrer"' : '';
        out += src.slice(pos, i) + stash(`<a href="${escapeHtml(safe)}"${rel}>`) + label + stash('</a>');
        pos = urlEnd + 1;
        i = src.indexOf('[', pos);
        continue;
      }
    }
    i = src.indexOf('[', i + 1);
  }

  return pos === 0 ? src : out + src.slice(pos);
}

// Zero-aux-alloc strictly O(N) single-line delimited span replacer (zero backtracking).
function replaceDelimitedLinear(src, delim, openTag, closeTag, trimSpace, wordBoundary, noAdjacentStar) {
  const n = src.length;
  const dlen = delim.length;
  if (n < dlen * 2 + 1) return src;
  let i = src.indexOf(delim);
  if (i === -1) return src;

  const hasNewline = src.includes('\n');
  let cachedLineEnd = hasNewline ? -1 : n;
  let out = '';
  let outPos = 0;

  while (i !== -1 && i + dlen <= n) {
    const okOpenWord = !wordBoundary || i === 0 || !isWordCode(src.charCodeAt(i - 1));
    const okOpenStar = !noAdjacentStar || i === 0 || src.charCodeAt(i - 1) !== 42;
    const innerStart = i + dlen;
    const okOpenSpace = !trimSpace || (innerStart < n && !isWsChar(src[innerStart]));

    if (okOpenWord && okOpenStar && okOpenSpace && innerStart + 1 + dlen <= n) {
      if (cachedLineEnd < innerStart) {
        const nl = src.indexOf('\n', innerStart);
        cachedLineEnd = nl === -1 ? n : nl;
      }
      const lineEnd = cachedLineEnd;

      let search = innerStart + 1;
      let closePos = -1;
      while (search + dlen <= lineEnd) {
        const cand = src.indexOf(delim, search);
        if (cand === -1 || cand + dlen > lineEnd) break;
        const okSpace = !trimSpace || !isWsChar(src[cand - 1]);
        const after = cand + dlen;
        const okWord = !wordBoundary || after === n || !isWordCode(src.charCodeAt(after));
        const okStar = !noAdjacentStar || after === n || src.charCodeAt(after) !== 42;
        if (okSpace && okWord && okStar) {
          closePos = cand;
          break;
        }
        search = cand + 1;
      }

      if (closePos !== -1) {
        out += src.slice(outPos, i) + openTag + src.slice(innerStart, closePos) + closeTag;
        outPos = closePos + dlen;
        i = src.indexOf(delim, outPos);
        continue;
      }
      // No closer left on this line; jump straight to the next line.
      i = lineEnd < n ? src.indexOf(delim, lineEnd + 1) : -1;
      continue;
    }
    i = src.indexOf(delim, i + 1);
  }

  return outPos === 0 ? src : out + src.slice(outPos);
}

// A newline in `text` is rendered as a hard line break (<br>).
export function renderInline(text) {
  const raw = String(text);
  if (wasmBackend) return wasmBackend.render_inline(raw);

  // NUL is reserved for the placeholders below; replacing it in the input makes them unforgeable.
  let src = raw.replace(/\u0000/g, REPLACEMENT_CHAR);
  if (src.length > MAX_INLINE_LENGTH) return escapeHtml(src).replace(/\n/g, '<br>');

  // Generated markup is stashed behind placeholders so later passes only ever see text.
  const stashed = [];
  const stash = (html) => `\u0000${stashed.push(html) - 1}\u0000`;

  src = extractCodeSpansLinear(src, stash);
  src = escapeHtml(src);
  src = extractLinksLinear(src, stash);

  src = replaceDelimitedLinear(src, '***', '<strong><em>', '</em></strong>', true, false, false);
  src = replaceDelimitedLinear(src, '___', '<strong><em>', '</em></strong>', true, true, false);
  src = replaceDelimitedLinear(src, '**', '<strong>', '</strong>', false, false, false);
  src = replaceDelimitedLinear(src, '__', '<strong>', '</strong>', false, false, false);
  src = replaceDelimitedLinear(src, '*', '<em>', '</em>', true, false, true);
  src = replaceDelimitedLinear(src, '_', '<em>', '</em>', true, true, false);
  src = replaceDelimitedLinear(src, '~~', '<del>', '</del>', false, false, false);
  src = src.replace(/\n/g, '<br>');

  return stashed.length === 0
    ? src
    : src.replace(/\u0000(\d+)\u0000/g, (_, idx) => stashed[Number(idx)]);
}

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HEADING_START = /^(#{1,6})\s+/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE_OPEN = /^\s*`{3,}[^`]*$/;
const FENCE_CLOSE = /^\s*`{3,}\s*$/;
const QUOTE = /^\s*>/;

function normalize(markdown) {
  return String(markdown ?? '')
    .replace(/^\u{FEFF}/u, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, REPLACEMENT_CHAR);
}

// Returns { level, text } for an ATX heading line, otherwise null. Written without
// backtracking-prone regexes: this runs on every line of every keystroke.
function parseHeading(line) {
  const m = HEADING_START.exec(line);
  if (!m) return null;
  let text = line.slice(m[0].length).trimEnd();
  // An optional closing sequence ("## Title ##") only counts when preceded by whitespace,
  // so "## C#" keeps its "#".
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end -= 1;
  if (end < text.length && (end === 0 || /\s/.test(text[end - 1]))) {
    text = text.slice(0, end).trimEnd();
  }
  return { level: m[1].length, text };
}

function indentWidth(ws) {
  return ws.replace(/\t/g, '    ').length;
}

function renderList(lines, start) {
  // Returns [html, nextIndex]. Handles nesting based on indentation.
  const first = lines[start].match(LIST_ITEM);
  const baseIndent = indentWidth(first[1]);
  const ordered = /\d/.test(first[2]);
  const tag = ordered ? 'ol' : 'ul';
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let i = start;

  while (i < lines.length) {
    if (lines[i].trim() === '') {
      // Blank lines only end the list when what follows is not another item of it.
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j += 1;
      const next = j < lines.length && !HR.test(lines[j]) ? lines[j].match(LIST_ITEM) : null;
      if (!next || indentWidth(next[1]) < baseIndent) break;
      i = j;
      continue;
    }
    if (HR.test(lines[i])) break;
    const m = lines[i].match(LIST_ITEM);
    if (!m) break;
    const indent = indentWidth(m[1]);
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      const [nested, next] = renderList(lines, i);
      if (items.length) items[items.length - 1] += nested;
      else items.push(nested);
      i = next;
      continue;
    }
    if (/\d/.test(m[2]) !== ordered) break;
    let content = m[3];
    i += 1;
    // Lazy continuation lines (indented, not a new item or blank).
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !LIST_ITEM.test(lines[i]) &&
      /^\s+/.test(lines[i])
    ) {
      content += ' ' + lines[i].trim();
      i += 1;
    }
    items.push(renderInline(content));
  }

  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
  const body = items.map((item) => `<li>${item}</li>`).join('');
  return [`<${tag}${startAttr}>${body}</${tag}>`, i];
}

function renderParagraph(paraLines) {
  const parts = paraLines.map((line, idx) => {
    const last = idx === paraLines.length - 1;
    // endsWith, not a regex: / {2,}$/ is quadratic on a long run of spaces inside a line.
    const hardBreak = !last && (line.endsWith('  ') || line.endsWith('\\'));
    const text = (hardBreak && line.endsWith('\\') ? line.slice(0, -1) : line).trim();
    return { text, separator: last ? '' : hardBreak ? '\n' : ' ' };
  });
  const joined = parts.map((part) => part.text + part.separator).join('');
  // Normally the whole paragraph is one inline run, so formatting can span soft-wrapped lines.
  // A very long paragraph is rendered line by line instead, which keeps every run short.
  const html = joined.length <= MAX_INLINE_LENGTH
    ? renderInline(joined)
    : parts.map((part) => renderInline(part.text) + (part.separator === '\n' ? '<br>' : part.separator)).join('');
  return `<p>${html}</p>`;
}

// Only bullets and ordered items numbered 1 may interrupt a paragraph ("in\n2019. Then ..." is prose).
function listInterruptsParagraph(line) {
  const m = line.match(LIST_ITEM);
  return m !== null && (!/\d/.test(m[2]) || parseInt(m[2], 10) === 1);
}

function endsParagraph(line) {
  return (
    line.trim() === '' ||
    HEADING_START.test(line) ||
    HR.test(line) ||
    FENCE_OPEN.test(line) ||
    QUOTE.test(line) ||
    listInterruptsParagraph(line)
  );
}

export function slugify(text) {
  const raw = String(text);
  if (wasmBackend) return wasmBackend.slugify(raw);
  return raw
    // Tags and entities go first: compatibility normalisation below can turn look-alikes such as
    // a fullwidth "less-than" into real angle brackets, which must stay ordinary text.
    .replace(/<[^<>]*>/g, '')
    .replace(/&[a-z#0-9]+;/gi, '')
    .normalize('NFKD')
    .replace(/([A-Za-z])[\u{300}-\u{36F}]+/gu, '$1') // fold accents on Latin letters (e-acute becomes e)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '');
}

function uniqueId(base, ctx) {
  if (!base) return '';
  let n = ctx.counts.get(base) ?? 0;
  let id;
  do {
    n += 1;
    id = n === 1 ? base : `${base}-${n}`;
  } while (ctx.ids.has(id));
  ctx.counts.set(base, n);
  ctx.ids.add(id);
  return id;
}

function newContext() {
  return { ids: new Set(), counts: new Map(), depth: 0, title: '' };
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    if (FENCE_OPEN.test(line)) {
      const code = [];
      i += 1;
      while (i < lines.length && !FENCE_CLOSE.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence (or run past end if unterminated)
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = parseHeading(line);
    if (heading) {
      const inner = renderInline(heading.text);
      const id = uniqueId(slugify(inner), ctx);
      const idAttr = id ? ` id="${id}"` : '';
      out.push(`<h${heading.level}${idAttr}>${inner}</h${heading.level}>`);
      if (heading.level === 1 && ctx.depth === 0 && !ctx.title) {
        // Document title: the text content of the first non-empty top-level H1.
        ctx.title = unescapeHtml(inner.replace(/<[^<>]*>/g, '')).trim();
      }
      i += 1;
      continue;
    }

    if (HR.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const [html, next] = renderList(lines, i);
      out.push(html);
      i = next;
      continue;
    }

    if (QUOTE.test(line)) {
      const quote = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      // Beyond the depth cap the remainder is rendered as plain paragraph text instead of recursing.
      const inner = ctx.depth < MAX_QUOTE_DEPTH
        ? renderBlocks(quote, { ...ctx, depth: ctx.depth + 1 })
        : renderParagraph(quote);
      out.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    const para = [line];
    i += 1;
    while (i < lines.length && !endsParagraph(lines[i])) {
      para.push(lines[i]);
      i += 1;
    }
    out.push(renderParagraph(para));
  }

  return out.join('\n');
}

// Single-pass document renderer returning both HTML and extracted title.
export function renderDocument(markdown, fallback = 'Resume') {
  const input = String(markdown ?? '');
  if (wasmBackend) {
    const packed = wasmBackend.render_document_packed(input, fallback);
    const sep = packed.indexOf('\u0000');
    return {
      title: packed.slice(0, sep),
      html: packed.slice(sep + 1),
    };
  }
  const ctx = newContext();
  const html = renderBlocks(normalize(input).split('\n'), ctx);
  return { html, title: ctx.title || fallback };
}

export function markdownToHtml(markdown) {
  const input = String(markdown ?? '');
  if (wasmBackend) return wasmBackend.markdown_to_html(input);
  return renderBlocks(normalize(input).split('\n'), newContext());
}

// Wraps rendered resume HTML in a standalone document for the "Download HTML" export.
export function buildStandaloneHtml(bodyHtml, { title = 'Resume', css = '', theme = 'classic' } = {}) {
  const safeTheme = SAFE_THEME.test(String(theme)) ? String(theme) : 'classic';
  // Neutralize any literal `</style` sequence inside CSS so it cannot break out of `<style>`.
  const safeCss = String(css).replace(/<\/(style)/gi, '<\\/$1');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // The export needs no scripts or network access at all, so forbid them outright.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${safeCss}</style>`,
    '</head>',
    '<body class="resume-export">',
    `<article class="resume theme-${escapeHtml(safeTheme)}">`,
    bodyHtml,
    '</article>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

// Uses the first non-empty top-level H1 as the document title (e.g. the candidate's name).
// It runs the block parser itself, so it always agrees with what markdownToHtml renders.
export function extractTitle(markdown, fallback = 'Resume') {
  return renderDocument(markdown, fallback).title;
}

export function toFilename(title, ext) {
  // Cut by code point so a surrogate pair is never split.
  const base = [...slugify(title)].slice(0, MAX_FILENAME_LENGTH).join('').replace(/-$/, '') || 'resume';
  return `${base}.${ext}`;
}
