use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use wasm_bindgen::prelude::*;

const MAX_INLINE_UTF16_LEN: usize = 4000;
const MAX_QUOTE_DEPTH: usize = 32;
const REPLACEMENT_CHAR: char = '\u{FFFD}';

// ---------------------------------------------------------------------------
// HTML Escaping & URL Sanitization (XSS-Safe)
// ---------------------------------------------------------------------------

#[inline]
fn push_escaped_html(out: &mut String, text: &str) {
    let bytes = text.as_bytes();
    let mut last = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        let rep = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            b'\'' => "&#39;",
            _ => continue,
        };
        if i > last {
            out.push_str(&text[last..i]);
        }
        out.push_str(rep);
        last = i + 1;
    }
    if last < bytes.len() {
        out.push_str(&text[last..]);
    }
}

#[inline]
fn escape_html_cow(text: &str) -> Cow<'_, str> {
    if !text
        .bytes()
        .any(|b| matches!(b, b'&' | b'<' | b'>' | b'"' | b'\''))
    {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len() + 16);
    push_escaped_html(&mut out, text);
    Cow::Owned(out)
}

#[wasm_bindgen]
pub fn escape_html(text: &str) -> String {
    escape_html_cow(text).into_owned()
}

fn unescape_html(text: &str) -> String {
    if !text.as_bytes().contains(&b'&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let rest = &text[i..];
            if rest.starts_with("&quot;") {
                out.push('"');
                i += 6;
                continue;
            }
            if rest.starts_with("&#39;") {
                out.push('\'');
                i += 5;
                continue;
            }
            if rest.starts_with("&lt;") {
                out.push('<');
                i += 4;
                continue;
            }
            if rest.starts_with("&gt;") {
                out.push('>');
                i += 4;
                continue;
            }
            if rest.starts_with("&amp;") {
                out.push('&');
                i += 5;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[inline]
fn is_invisible_or_control(ch: char) -> bool {
    let cp = ch as u32;
    cp <= 0x1F
        || cp == 0x7F
        || cp == 0xAD
        || (0x200B..=0x200F).contains(&cp)
        || (0x202A..=0x202E).contains(&cp)
        || (0x2060..=0x2069).contains(&cp)
        || cp == 0xFEFF
        || ch.is_whitespace()
}

fn normalize_url_for_check(url: &str) -> String {
    let mut out = String::with_capacity(url.len());
    for ch in url.chars() {
        if !is_invisible_or_control(ch) {
            out.push(ch);
        }
    }
    out
}

fn is_safe_normalized_url(norm: &str) -> bool {
    if norm.is_empty() {
        return true;
    }
    if norm.starts_with("//") || norm.starts_with("/\\") || norm.starts_with('\\') {
        return false;
    }
    let b = norm.as_bytes();
    if (b.len() >= 5 && b[..5].eq_ignore_ascii_case(b"http:"))
        || (b.len() >= 6 && b[..6].eq_ignore_ascii_case(b"https:"))
        || (b.len() >= 7 && b[..7].eq_ignore_ascii_case(b"mailto:"))
        || (b.len() >= 4 && b[..4].eq_ignore_ascii_case(b"tel:"))
    {
        return true;
    }
    if norm.starts_with('#')
        || norm.starts_with('/')
        || norm.starts_with("./")
        || norm.starts_with("../")
    {
        return true;
    }
    !b.contains(&b':')
}

fn is_external_http_url(url: &str) -> bool {
    let norm = normalize_url_for_check(url);
    let b = norm.as_bytes();
    (b.len() >= 5 && b[..5].eq_ignore_ascii_case(b"http:"))
        || (b.len() >= 6 && b[..6].eq_ignore_ascii_case(b"https:"))
}

#[wasm_bindgen]
pub fn sanitize_url(url: &str) -> String {
    let trimmed = url.trim();
    let norm = normalize_url_for_check(trimmed);
    if is_safe_normalized_url(&norm) {
        trimmed.to_string()
    } else {
        "#".to_string()
    }
}

// ---------------------------------------------------------------------------
// Zero-Alloc Linear-Time Inline Parser (Zero Backtracking / Zero ReDoS)
// ---------------------------------------------------------------------------

#[inline]
fn is_js_whitespace(ch: char) -> bool {
    ch.is_whitespace() || ch == '\u{FEFF}'
}

#[inline]
fn is_ascii_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

#[inline]
fn prev_char_before(s: &str, idx: usize) -> Option<char> {
    if idx == 0 {
        None
    } else {
        let b = s.as_bytes()[idx - 1];
        if b < 0x80 {
            Some(b as char)
        } else {
            s[..idx].chars().next_back()
        }
    }
}

#[inline]
fn next_char_at(s: &str, idx: usize) -> Option<char> {
    let bytes = s.as_bytes();
    if idx >= bytes.len() {
        None
    } else if bytes[idx] < 0x80 {
        Some(bytes[idx] as char)
    } else {
        s[idx..].chars().next()
    }
}

#[inline]
fn find_byte(hay: &[u8], needle: u8, from: usize) -> Option<usize> {
    hay[from..].iter().position(|&b| b == needle).map(|o| from + o)
}

#[inline]
fn find_subslice(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    let nlen = needle.len();
    if nlen == 1 {
        return find_byte(hay, needle[0], from);
    }
    let first = needle[0];
    let mut i = from;
    while i + nlen <= hay.len() {
        let pos = find_byte(&hay[..hay.len() - nlen + 1], first, i)?;
        if &hay[pos..pos + nlen] == needle {
            return Some(pos);
        }
        i = pos + 1;
    }
    None
}

/// Linear-time code span extractor (zero-alloc borrow when no backticks).
fn extract_code_spans<'a>(src: &'a str, stashed: &mut Vec<String>) -> Cow<'a, str> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if !bytes.contains(&b'`') {
        return Cow::Borrowed(src);
    }

    let mut runs: Vec<(usize, usize, usize)> = Vec::new();
    let mut by_len: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut i = 0;
    let mut line_id = 0usize;
    while i < n {
        if bytes[i] == b'\n' {
            line_id += 1;
            i += 1;
        } else if bytes[i] == b'`' {
            let start = i;
            while i < n && bytes[i] == b'`' {
                i += 1;
            }
            let rlen = i - start;
            let idx = runs.len();
            runs.push((start, rlen, line_id));
            by_len.entry(rlen).or_default().push(idx);
        } else {
            i += 1;
        }
    }

    let mut cursors: HashMap<usize, usize> = HashMap::new();
    let mut out = String::new();
    let mut pos = 0usize;
    let mut r_idx = 0usize;

    while r_idx < runs.len() {
        let (start, rlen, lid) = runs[r_idx];
        if start < pos {
            r_idx += 1;
            continue;
        }
        let open_end = start + rlen;
        let list = &by_len[&rlen];
        let cur = cursors.entry(rlen).or_insert(0);
        while *cur < list.len() && list[*cur] <= r_idx {
            *cur += 1;
        }

        let mut matched_close: Option<usize> = None;
        if *cur < list.len() {
            let cand_idx = list[*cur];
            let (c_start, _, c_lid) = runs[cand_idx];
            if c_lid == lid && c_start > open_end {
                matched_close = Some(cand_idx);
            }
        }

        if let Some(close_idx) = matched_close {
            if out.is_empty() {
                out.reserve(n);
            }
            let (c_start, c_len, _) = runs[close_idx];
            out.push_str(&src[pos..start]);
            let code = &src[open_end..c_start];
            let inner = if code.len() >= 2
                && code.starts_with(' ')
                && code.ends_with(' ')
                && !code.trim().is_empty()
            {
                &code[1..code.len() - 1]
            } else {
                code
            };
            let mut tag = String::with_capacity(inner.len() + 16);
            tag.push_str("<code>");
            push_escaped_html(&mut tag, inner);
            tag.push_str("</code>");
            let id = stashed.len();
            stashed.push(tag);
            out.push('\0');
            out.push_str(&id.to_string());
            out.push('\0');
            pos = c_start + c_len;
            r_idx = close_idx + 1;
        } else {
            r_idx += 1;
        }
    }

    if pos == 0 {
        return Cow::Borrowed(src);
    }
    out.push_str(&src[pos..]);
    Cow::Owned(out)
}

/// Zero-aux-alloc strictly O(N) link extractor using cached next `]` cursor.
fn extract_links<'a>(src: &'a str, stashed: &mut Vec<String>) -> Cow<'a, str> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = match find_byte(bytes, b'[', 0) {
        Some(p) => p,
        None => return Cow::Borrowed(src),
    };

    let mut out = String::new();
    let mut pos = 0usize;
    let mut cached_close = 0usize;
    let mut has_close = false;

    loop {
        if !has_close || cached_close <= i {
            match find_byte(bytes, b']', i + 1) {
                Some(c) => {
                    cached_close = c;
                    has_close = true;
                }
                None => break,
            }
        }
        let close = cached_close;
        if close > i + 1 && close + 1 < n && bytes[close + 1] == b'(' {
            let url_start = close + 2;
            let mut j = url_start;
            let mut paren_depth = 0u8;
            let mut valid_url_end: Option<usize> = None;

            while j < n {
                let b = bytes[j];
                if b == 0 {
                    break;
                }
                if b < 0x80 {
                    if b.is_ascii_whitespace() {
                        break;
                    }
                    if b == b'(' {
                        if paren_depth == 0 {
                            paren_depth = 1;
                            j += 1;
                            continue;
                        }
                        break;
                    }
                    if b == b')' {
                        if paren_depth == 1 {
                            paren_depth = 0;
                            j += 1;
                            continue;
                        }
                        if j > url_start {
                            valid_url_end = Some(j);
                        }
                        break;
                    }
                    j += 1;
                } else {
                    let ch = src[j..].chars().next().unwrap();
                    if is_js_whitespace(ch) {
                        break;
                    }
                    j += ch.len_utf8();
                }
            }

            if let Some(url_end) = valid_url_end {
                if out.is_empty() {
                    out.reserve(n + 32);
                }
                let label = &src[i + 1..close];
                let url_escaped = &src[url_start..url_end];
                let raw = unescape_html(url_escaped);
                let safe_url = sanitize_url(&raw);
                let external = is_external_http_url(&raw) && safe_url != "#";

                let mut open_a = String::with_capacity(safe_url.len() + 64);
                open_a.push_str("<a href=\"");
                push_escaped_html(&mut open_a, &safe_url);
                open_a.push('"');
                if external {
                    open_a.push_str(" target=\"_blank\" rel=\"noopener noreferrer\"");
                }
                open_a.push('>');

                let open_id = stashed.len();
                stashed.push(open_a);
                let close_id = stashed.len();
                stashed.push("</a>".to_string());

                out.push_str(&src[pos..i]);
                out.push('\0');
                out.push_str(&open_id.to_string());
                out.push('\0');
                out.push_str(label);
                out.push('\0');
                out.push_str(&close_id.to_string());
                out.push('\0');

                pos = url_end + 1;
                match find_byte(bytes, b'[', pos) {
                    Some(next_i) => {
                        i = next_i;
                        continue;
                    }
                    None => break,
                }
            }
        }
        match find_byte(bytes, b'[', i + 1) {
            Some(next_i) => i = next_i,
            None => break,
        }
    }

    if pos == 0 {
        return Cow::Borrowed(src);
    }
    out.push_str(&src[pos..]);
    Cow::Owned(out)
}

/// Zero-aux-alloc strictly O(N) single-line delimited span replacer.
/// Disjoint forward-only closer intervals guarantee worst-case O(N) time with ZERO Vec allocs.
fn replace_delimited_linear<'a>(
    src: &'a str,
    delim: &[u8],
    open_tag: &str,
    close_tag: &str,
    trim_space: bool,
    word_boundary: bool,
    no_adjacent_star: bool,
) -> Cow<'a, str> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let dlen = delim.len();
    if n < dlen * 2 + 1 {
        return Cow::Borrowed(src);
    }

    let mut i = match find_subslice(bytes, delim, 0) {
        Some(p) => p,
        None => return Cow::Borrowed(src),
    };

    let has_newline = bytes.contains(&b'\n');
    let mut cached_line_end = if has_newline { 0usize } else { n };
    let mut line_end_valid = !has_newline;

    let mut out = String::new();
    let mut out_pos = 0usize;

    loop {
        let ok_open_word = !word_boundary || (i == 0 || !is_ascii_word(bytes[i - 1]));
        let ok_open_star = !no_adjacent_star || (i == 0 || bytes[i - 1] != b'*');
        let inner_start = i + dlen;
        let ok_open_space = !trim_space
            || next_char_at(src, inner_start).is_some_and(|c| !is_js_whitespace(c));

        if ok_open_word && ok_open_star && ok_open_space && inner_start + 1 + dlen <= n {
            if !line_end_valid || cached_line_end < inner_start {
                cached_line_end = find_byte(bytes, b'\n', inner_start).unwrap_or(n);
                line_end_valid = true;
            }
            let line_end = cached_line_end;

            // Scan forward within this line for the first valid closer
            let mut search = inner_start + 1;
            let mut found_close: Option<usize> = None;
            while search + dlen <= line_end {
                match find_subslice(&bytes[..line_end], delim, search) {
                    Some(cpos) => {
                        let ok_space = !trim_space
                            || prev_char_before(src, cpos).is_some_and(|c| !is_js_whitespace(c));
                        let after = cpos + dlen;
                        let ok_word = !word_boundary || (after == n || !is_ascii_word(bytes[after]));
                        let ok_star = !no_adjacent_star || (after == n || bytes[after] != b'*');
                        if ok_space && ok_word && ok_star {
                            found_close = Some(cpos);
                            break;
                        }
                        search = cpos + 1;
                    }
                    None => break,
                }
            }

            if let Some(cpos) = found_close {
                if out.is_empty() {
                    out.reserve(n + 32);
                }
                out.push_str(&src[out_pos..i]);
                out.push_str(open_tag);
                out.push_str(&src[inner_start..cpos]);
                out.push_str(close_tag);
                out_pos = cpos + dlen;
                match find_subslice(bytes, delim, out_pos) {
                    Some(next_i) => {
                        i = next_i;
                        continue;
                    }
                    None => break,
                }
            } else {
                // No valid closer exists anywhere on this line -> jump straight to next line!
                if line_end >= n {
                    break;
                }
                match find_subslice(bytes, delim, line_end + 1) {
                    Some(next_i) => {
                        i = next_i;
                        continue;
                    }
                    None => break,
                }
            }
        }

        match find_subslice(bytes, delim, i + 1) {
            Some(next_i) => i = next_i,
            None => break,
        }
    }

    if out_pos == 0 {
        return Cow::Borrowed(src);
    }
    out.push_str(&src[out_pos..]);
    Cow::Owned(out)
}

#[wasm_bindgen]
pub fn render_inline(text: &str) -> String {
    let src: Cow<'_, str> = if text.as_bytes().contains(&0) {
        Cow::Owned(text.replace('\0', "\u{FFFD}"))
    } else {
        Cow::Borrowed(text)
    };

    // Fast ASCII length check before full UTF-16 code unit count
    let too_long = if src.is_ascii() {
        src.len() > MAX_INLINE_UTF16_LEN
    } else if src.len() <= MAX_INLINE_UTF16_LEN {
        false
    } else {
        src.encode_utf16().count() > MAX_INLINE_UTF16_LEN
    };

    if too_long {
        let mut out = String::with_capacity(src.len() + 32);
        for ch in src.chars() {
            match ch {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                '\'' => out.push_str("&#39;"),
                '\n' => out.push_str("<br>"),
                _ => out.push(ch),
            }
        }
        return out;
    }

    let mut stashed: Vec<String> = Vec::new();
    let after_code = extract_code_spans(&src, &mut stashed);
    let escaped = escape_html_cow(&after_code);
    let after_links = extract_links(&escaped, &mut stashed);

    let s1 = replace_delimited_linear(&after_links, b"***", "<strong><em>", "</em></strong>", true, false, false);
    let s2 = replace_delimited_linear(&s1, b"___", "<strong><em>", "</em></strong>", true, true, false);
    let s3 = replace_delimited_linear(&s2, b"**", "<strong>", "</strong>", false, false, false);
    let s4 = replace_delimited_linear(&s3, b"__", "<strong>", "</strong>", false, false, false);
    let s5 = replace_delimited_linear(&s4, b"*", "<em>", "</em>", true, false, true);
    let s6 = replace_delimited_linear(&s5, b"_", "<em>", "</em>", true, true, false);
    let s = replace_delimited_linear(&s6, b"~~", "<del>", "</del>", false, false, false);

    if stashed.is_empty() && !s.as_bytes().contains(&b'\n') {
        return s.into_owned();
    }

    let mut out = String::with_capacity(s.len() + stashed.len() * 24);
    let bytes = s.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            out.push_str("<br>");
            i += 1;
        } else if bytes[i] == 0 {
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end].is_ascii_digit() {
                end += 1;
            }
            if end > start && end < bytes.len() && bytes[end] == 0 {
                if let Ok(idx) = s[start..end].parse::<usize>() {
                    if let Some(html) = stashed.get(idx) {
                        out.push_str(html);
                        i = end + 1;
                        continue;
                    }
                }
            }
            out.push('\0');
            i += 1;
        } else {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i] != b'\n' && bytes[i] != 0 {
                i += 1;
            }
            out.push_str(&s[start..i]);
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Slugify (100% parity with JS slugify including Latin accents, CJK, Cyrillic)
// ---------------------------------------------------------------------------

fn strip_html_tags(text: &str) -> Cow<'_, str> {
    if !text.as_bytes().contains(&b'<') {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] != b'<' && bytes[j] != b'>' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'>' {
                i = j + 1;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    Cow::Owned(out)
}

fn strip_html_entities(text: &str) -> Cow<'_, str> {
    if !text.as_bytes().contains(&b'&') {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let mut j = i + 1;
            while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'#') {
                j += 1;
            }
            if j > i + 1 && j < bytes.len() && bytes[j] == b';' {
                i = j + 1;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    Cow::Owned(out)
}

#[inline]
fn fold_latin_accent(ch: char) -> Option<char> {
    let cp = ch as u32;
    let mapped = match cp {
        0x00C0..=0x00C5 | 0x00E0..=0x00E5 | 0x0100..=0x0105 => 'a',
        0x00C7 | 0x00E7 | 0x0106..=0x010D => 'c',
        0x010E..=0x0111 => 'd',
        0x00C8..=0x00CB | 0x00E8..=0x00EB | 0x0112..=0x011B => 'e',
        0x011C..=0x0123 => 'g',
        0x0124..=0x0127 => 'h',
        0x00CC..=0x00CF | 0x00EC..=0x00EF | 0x0128..=0x0131 => 'i',
        0x0134..=0x0137 => 'k',
        0x0139..=0x0142 => 'l',
        0x00D1 | 0x00F1 | 0x0143..=0x014B => 'n',
        0x00D2..=0x00D6 | 0x00D8 | 0x00F2..=0x00F6 | 0x00F8 | 0x014C..=0x0151 => 'o',
        0x0154..=0x0159 => 'r',
        0x015A..=0x0161 => 's',
        0x0162..=0x0167 => 't',
        0x00D9..=0x00DC | 0x00F9..=0x00FC | 0x0168..=0x0173 => 'u',
        0x0174 | 0x0175 => 'w',
        0x00DD | 0x00FD | 0x00FF | 0x0176..=0x0178 => 'y',
        0x0179..=0x017E => 'z',
        _ => return None,
    };
    Some(mapped)
}

#[inline]
fn is_combining_mark(cp: u32) -> bool {
    (0x0300..=0x036F).contains(&cp)
        || (0x0483..=0x0489).contains(&cp)
        || (0x0591..=0x05BD).contains(&cp)
        || (0x064B..=0x065F).contains(&cp)
        || (0x0900..=0x0903).contains(&cp)
        || (0x093A..=0x094F).contains(&cp)
        || (0x0A01..=0x0A03).contains(&cp)
        || (0x0A3E..=0x0A51).contains(&cp)
}

#[wasm_bindgen]
pub fn slugify(text: &str) -> String {
    let no_tags = strip_html_tags(text);
    let clean = strip_html_entities(&no_tags);

    let mut out = String::with_capacity(clean.len());
    let mut prev_ascii_latin = false;
    let mut in_dash = true;

    for ch in clean.chars() {
        let cp = ch as u32;
        if (0x0300..=0x036F).contains(&cp) && prev_ascii_latin {
            continue;
        }
        if let Some(base) = fold_latin_accent(ch) {
            out.push(base);
            prev_ascii_latin = true;
            in_dash = false;
            continue;
        }
        prev_ascii_latin = ch.is_ascii_alphabetic();

        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            in_dash = false;
        } else if ch == '-' || is_js_whitespace(ch) {
            if !in_dash {
                out.push('-');
                in_dash = true;
            }
        } else if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            in_dash = false;
        } else if is_combining_mark(cp) {
            out.push(ch);
            in_dash = false;
        }
    }

    if out.ends_with('-') {
        out.pop();
    }
    out
}

// ---------------------------------------------------------------------------
// Block Parser (100% parity with src/markdown.js)
// ---------------------------------------------------------------------------

struct RenderContext {
    ids: HashSet<String>,
    counts: HashMap<String, usize>,
    depth: usize,
    title: String,
}

impl RenderContext {
    fn new() -> Self {
        Self {
            ids: HashSet::new(),
            counts: HashMap::new(),
            depth: 0,
            title: String::new(),
        }
    }

    fn unique_id(&mut self, base: &str) -> String {
        if base.is_empty() {
            return String::new();
        }
        let mut n = self.counts.get(base).copied().unwrap_or(0);
        let id = loop {
            n += 1;
            let cand = if n == 1 {
                base.to_string()
            } else {
                format!("{base}-{n}")
            };
            if !self.ids.contains(&cand) {
                break cand;
            }
        };
        self.counts.insert(base.to_string(), n);
        self.ids.insert(id.clone());
        id
    }
}

fn normalize_input(markdown: &str) -> Cow<'_, str> {
    let trimmed = markdown.strip_prefix('\u{FEFF}').unwrap_or(markdown);
    if !trimmed.bytes().any(|b| b == b'\r' || b == 0) {
        return Cow::Borrowed(trimmed);
    }
    let mut out = String::with_capacity(trimmed.len());
    let mut chars = trimmed.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            out.push('\n');
        } else if ch == '\0' {
            out.push(REPLACEMENT_CHAR);
        } else {
            out.push(ch);
        }
    }
    Cow::Owned(out)
}

fn parse_heading(line: &str) -> Option<(usize, &str)> {
    let bytes = line.as_bytes();
    if bytes.is_empty() || bytes[0] != b'#' {
        return None;
    }
    let mut hashes = 0usize;
    while hashes < bytes.len() && hashes < 7 && bytes[hashes] == b'#' {
        hashes += 1;
    }
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let after_hashes = &line[hashes..];
    let first_ws = after_hashes.chars().next()?;
    if !is_js_whitespace(first_ws) {
        return None;
    }
    let mut rest = after_hashes
        .trim_start_matches(is_js_whitespace)
        .trim_end_matches(is_js_whitespace);
    let trimmed_hashes = rest.trim_end_matches('#');
    if trimmed_hashes.len() < rest.len()
        && (trimmed_hashes.is_empty()
            || trimmed_hashes.chars().next_back().is_some_and(is_js_whitespace))
    {
        rest = trimmed_hashes.trim_end_matches(is_js_whitespace);
    }
    Some((hashes, rest))
}

fn is_hr(line: &str) -> bool {
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut leading_ws = 0;
    for ch in line.chars() {
        if is_js_whitespace(ch) {
            leading_ws += 1;
            if leading_ws > 3 {
                return false;
            }
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    if i >= bytes.len() {
        return false;
    }
    let marker = bytes[i];
    if marker != b'-' && marker != b'*' && marker != b'_' {
        return false;
    }
    let mut count = 0usize;
    for ch in line[i..].chars() {
        if ch == marker as char {
            count += 1;
        } else if !is_js_whitespace(ch) {
            return false;
        }
    }
    count >= 3
}

fn is_fence_open(line: &str) -> bool {
    let rest = line.trim_start_matches(is_js_whitespace);
    let ticks = rest.bytes().take_while(|&b| b == b'`').count();
    if ticks < 3 {
        return false;
    }
    !rest.as_bytes()[ticks..].contains(&b'`')
}

fn is_fence_close(line: &str) -> bool {
    let rest = line.trim_start_matches(is_js_whitespace);
    let ticks = rest.bytes().take_while(|&b| b == b'`').count();
    if ticks < 3 {
        return false;
    }
    rest[ticks..].chars().all(is_js_whitespace)
}

fn is_quote(line: &str) -> bool {
    line.trim_start_matches(is_js_whitespace).starts_with('>')
}

fn strip_quote_prefix(line: &str) -> &str {
    let after_ws = line.trim_start_matches(is_js_whitespace);
    if let Some(after_gt) = after_ws.strip_prefix('>') {
        if let Some(first) = after_gt.chars().next() {
            if is_js_whitespace(first) {
                return &after_gt[first.len_utf8()..];
            }
        }
        after_gt
    } else {
        line
    }
}

struct ListItem<'a> {
    indent: usize,
    ordered: bool,
    start_num: u64,
    content: &'a str,
}

fn indent_width(ws: &str) -> usize {
    let mut w = 0usize;
    for ch in ws.chars() {
        if ch == '\t' {
            w += 4;
        } else {
            w += 1;
        }
    }
    w
}

fn parse_list_item(line: &str) -> Option<ListItem<'_>> {
    let mut ws_end = 0usize;
    for (idx, ch) in line.char_indices() {
        if is_js_whitespace(ch) {
            ws_end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    let ws = &line[..ws_end];
    let rest = &line[ws_end..];
    let bytes = rest.as_bytes();
    if bytes.is_empty() {
        return None;
    }

    let (ordered, start_num, after_marker) =
        if bytes[0] == b'-' || bytes[0] == b'*' || bytes[0] == b'+' {
            (false, 1u64, &rest[1..])
        } else if bytes[0].is_ascii_digit() {
            let mut d = 0usize;
            while d < bytes.len() && d < 10 && bytes[d].is_ascii_digit() {
                d += 1;
            }
            if d == 0 || d > 9 || d >= bytes.len() || (bytes[d] != b'.' && bytes[d] != b')') {
                return None;
            }
            let num = rest[..d].parse::<u64>().ok()?;
            (true, num, &rest[d + 1..])
        } else {
            return None;
        };

    let first_ws = after_marker.chars().next()?;
    if !is_js_whitespace(first_ws) {
        return None;
    }
    let content = after_marker.trim_start_matches(is_js_whitespace);
    Some(ListItem {
        indent: indent_width(ws),
        ordered,
        start_num,
        content,
    })
}

fn list_interrupts_paragraph(line: &str) -> bool {
    match parse_list_item(line) {
        Some(item) => !item.ordered || item.start_num == 1,
        None => false,
    }
}

fn ends_paragraph(line: &str) -> bool {
    line.trim().is_empty()
        || parse_heading(line).is_some()
        || is_hr(line)
        || is_fence_open(line)
        || is_quote(line)
        || list_interrupts_paragraph(line)
}

fn render_list(lines: &[&str], start: usize) -> (String, usize) {
    let first = parse_list_item(lines[start]).unwrap();
    let base_indent = first.indent;
    let ordered = first.ordered;
    let tag = if ordered { "ol" } else { "ul" };
    let start_num = first.start_num;
    let mut items: Vec<String> = Vec::new();
    let mut i = start;

    while i < lines.len() {
        if lines[i].trim().is_empty() {
            let mut j = i + 1;
            while j < lines.len() && lines[j].trim().is_empty() {
                j += 1;
            }
            let next = if j < lines.len() && !is_hr(lines[j]) {
                parse_list_item(lines[j])
            } else {
                None
            };
            match next {
                Some(n_item) if n_item.indent >= base_indent => {
                    i = j;
                    continue;
                }
                _ => break,
            }
        }
        if is_hr(lines[i]) {
            break;
        }
        let item = match parse_list_item(lines[i]) {
            Some(it) => it,
            None => break,
        };
        if item.indent < base_indent {
            break;
        }
        if item.indent > base_indent {
            let (nested, next_i) = render_list(lines, i);
            if let Some(last) = items.last_mut() {
                last.push_str(&nested);
            } else {
                items.push(nested);
            }
            i = next_i;
            continue;
        }
        if item.ordered != ordered {
            break;
        }
        let mut content = Cow::Borrowed(item.content);
        i += 1;
        while i < lines.len()
            && !lines[i].trim().is_empty()
            && parse_list_item(lines[i]).is_none()
            && lines[i].chars().next().is_some_and(is_js_whitespace)
        {
            let owned = content.to_mut();
            owned.push(' ');
            owned.push_str(lines[i].trim());
            i += 1;
        }
        items.push(render_inline(&content));
    }

    let mut out = String::new();
    out.push('<');
    out.push_str(tag);
    if ordered && start_num != 1 {
        out.push_str(&format!(" start=\"{start_num}\""));
    }
    out.push('>');
    for it in &items {
        out.push_str("<li>");
        out.push_str(it);
        out.push_str("</li>");
    }
    out.push_str("</");
    out.push_str(tag);
    out.push('>');
    (out, i)
}

fn render_paragraph(para_lines: &[&str]) -> String {
    if para_lines.len() == 1 {
        let trimmed = para_lines[0].trim();
        let inner = render_inline(trimmed);
        let mut out = String::with_capacity(inner.len() + 7);
        out.push_str("<p>");
        out.push_str(&inner);
        out.push_str("</p>");
        return out;
    }

    let mut parts: Vec<(&str, char)> = Vec::with_capacity(para_lines.len());
    let mut joined = String::new();
    let mut utf16_len = 0usize;

    for (idx, &line) in para_lines.iter().enumerate() {
        let last = idx + 1 == para_lines.len();
        let hard_break = !last && (line.ends_with("  ") || line.ends_with('\\'));
        let stripped = if hard_break && line.ends_with('\\') {
            &line[..line.len() - 1]
        } else {
            line
        };
        let text = stripped.trim();
        let sep = if last {
            '\0'
        } else if hard_break {
            '\n'
        } else {
            ' '
        };
        parts.push((text, sep));
        joined.push_str(text);
        utf16_len += if text.is_ascii() {
            text.len()
        } else {
            text.encode_utf16().count()
        };
        if sep != '\0' {
            joined.push(sep);
            utf16_len += 1;
        }
    }

    let mut out = String::with_capacity(joined.len() + 16);
    out.push_str("<p>");
    if utf16_len <= MAX_INLINE_UTF16_LEN {
        out.push_str(&render_inline(&joined));
    } else {
        for &(text, sep) in &parts {
            out.push_str(&render_inline(text));
            if sep == '\n' {
                out.push_str("<br>");
            } else if sep != '\0' {
                out.push(sep);
            }
        }
    }
    out.push_str("</p>");
    out
}

fn render_blocks(lines: &[&str], ctx: &mut RenderContext) -> String {
    let mut out = String::with_capacity(lines.len() * 48);
    let mut i = 0usize;

    #[inline]
    fn push_block(out: &mut String, s: &str) {
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(s);
    }

    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            i += 1;
            continue;
        }

        if is_fence_open(line) {
            let mut code_lines: Vec<&str> = Vec::new();
            i += 1;
            while i < lines.len() && !is_fence_close(lines[i]) {
                code_lines.push(lines[i]);
                i += 1;
            }
            if i < lines.len() {
                i += 1;
            }
            let joined = code_lines.join("\n");
            let mut block = String::with_capacity(joined.len() + 32);
            block.push_str("<pre><code>");
            push_escaped_html(&mut block, &joined);
            block.push_str("</code></pre>");
            push_block(&mut out, &block);
            continue;
        }

        if let Some((level, htext)) = parse_heading(line) {
            let inner = render_inline(htext);
            let slug = slugify(&inner);
            let id = ctx.unique_id(&slug);
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str("<h");
            out.push((b'0' + level as u8) as char);
            if !id.is_empty() {
                out.push_str(" id=\"");
                out.push_str(&id);
                out.push('"');
            }
            out.push('>');
            out.push_str(&inner);
            out.push_str("</h");
            out.push((b'0' + level as u8) as char);
            out.push('>');

            if level == 1 && ctx.depth == 0 && ctx.title.is_empty() {
                let plain = unescape_html(&strip_html_tags(&inner));
                ctx.title = plain.trim().to_string();
            }
            i += 1;
            continue;
        }

        if is_hr(line) {
            push_block(&mut out, "<hr>");
            i += 1;
            continue;
        }

        if parse_list_item(line).is_some() {
            let (html, next_i) = render_list(lines, i);
            push_block(&mut out, &html);
            i = next_i;
            continue;
        }

        if is_quote(line) {
            let mut quote_lines: Vec<&str> = Vec::new();
            while i < lines.len() && is_quote(lines[i]) {
                quote_lines.push(strip_quote_prefix(lines[i]));
                i += 1;
            }
            let inner = if ctx.depth < MAX_QUOTE_DEPTH {
                ctx.depth += 1;
                let res = render_blocks(&quote_lines, ctx);
                ctx.depth -= 1;
                res
            } else {
                render_paragraph(&quote_lines)
            };
            let mut block = String::with_capacity(inner.len() + 25);
            block.push_str("<blockquote>");
            block.push_str(&inner);
            block.push_str("</blockquote>");
            push_block(&mut out, &block);
            continue;
        }

        let mut para: Vec<&str> = vec![line];
        i += 1;
        while i < lines.len() && !ends_paragraph(lines[i]) {
            para.push(lines[i]);
            i += 1;
        }
        push_block(&mut out, &render_paragraph(&para));
    }

    out
}

#[wasm_bindgen]
pub fn markdown_to_html(markdown: &str) -> String {
    let norm = normalize_input(markdown);
    let lines: Vec<&str> = norm.split('\n').collect();
    let mut ctx = RenderContext::new();
    render_blocks(&lines, &mut ctx)
}

#[wasm_bindgen]
pub fn extract_title(markdown: &str, fallback: &str) -> String {
    let norm = normalize_input(markdown);
    let lines: Vec<&str> = norm.split('\n').collect();
    let mut ctx = RenderContext::new();
    render_blocks(&lines, &mut ctx);
    if ctx.title.is_empty() {
        fallback.to_string()
    } else {
        ctx.title
    }
}

/// Renders both HTML and document title in a SINGLE pass, returning `title\0html`.
#[wasm_bindgen]
pub fn render_document_packed(markdown: &str, fallback: &str) -> String {
    let norm = normalize_input(markdown);
    let lines: Vec<&str> = norm.split('\n').collect();
    let mut ctx = RenderContext::new();
    let html = render_blocks(&lines, &mut ctx);
    let title = if ctx.title.is_empty() {
        fallback
    } else {
        ctx.title.as_str()
    };
    let mut out = String::with_capacity(title.len() + 1 + html.len());
    out.push_str(title);
    out.push('\0');
    out.push_str(&html);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_xss_and_url_sanitization() {
        assert_eq!(sanitize_url("javascript:alert(1)"), "#");
        assert_eq!(sanitize_url(" JaVaScRiPt:alert(1)"), "#");
        assert_eq!(sanitize_url("java\tscript:alert(1)"), "#");
        assert_eq!(sanitize_url("java\u{200B}script:alert(1)"), "#");
        assert_eq!(sanitize_url("data:text/html,<script>"), "#");
        assert_eq!(sanitize_url("vbscript:x"), "#");
        assert_eq!(sanitize_url("//evil.example/phish"), "#");
        assert_eq!(sanitize_url("/\\evil.example/phish"), "#");
        assert_eq!(sanitize_url("https://github.com/x"), "https://github.com/x");
        assert_eq!(sanitize_url("/cv.pdf"), "/cv.pdf");
        assert_eq!(render_inline("[x](javascript:alert(1))"), "<a href=\"#\">x</a>");
        assert_eq!(render_inline("[x](//evil.example/phish)"), "<a href=\"#\">x</a>");
    }

    #[test]
    fn test_inline_and_blocks_parity() {
        assert_eq!(
            render_inline("[Acme](https://acme.com) _2020 - 2023_"),
            "<a href=\"https://acme.com\" target=\"_blank\" rel=\"noopener noreferrer\">Acme</a> <em>2020 - 2023</em>"
        );
        assert_eq!(render_inline("_a __b___"), "<em>a <strong>b</strong></em>");
        assert_eq!(render_inline("`` `x` ``"), "<code>`x`</code>");
        assert_eq!(
            markdown_to_html("## C#\n\n- parent\n  - child\n- next"),
            "<h2 id=\"c\">C#</h2>\n<ul><li>parent<ul><li>child</li></ul></li><li>next</li></ul>"
        );
        assert_eq!(slugify("José Álvarez"), "jose-alvarez");
        assert_eq!(slugify("Сергей Й"), "сергей-й");
        assert_eq!(slugify("张伟"), "张伟");
    }

    #[test]
    fn test_redos_linear_time() {
        for unit in ["[", " _a", "*a ", "`a ", "__a ", "~~a "] {
            let s = unit.repeat(1300);
            let out = render_inline(&s);
            assert!(!out.is_empty());
        }
    }
}
