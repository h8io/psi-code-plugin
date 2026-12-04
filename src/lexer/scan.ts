/**
 * Scanning shared by the lexer and by what reads substitutions and calls inside a token: each function takes the text,
 * where to start and where the text ends, and gives where what it scans ends. None fails: an unterminated construct
 * ends at the end of its line, or of the text for a block.
 *
 * Characters are UTF-16 code units, as psi-idea-plugin's `Scan` reads Java's `char`s: a letter outside the BMP is not
 * one here either, and cfg-psi reports it.
 */

const LETTER = /^\p{L}$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{Nd}]$/u;
const SPACE_SEPARATOR = /^[\p{Zs}\p{Zl}\p{Zp}]$/u;

export function at(s: string, p: number, end: number, c: string): boolean {
  return p < end && s[p] === c;
}

/** Java's `Character.isISOControl`: U+0000–U+001F and U+007F–U+009F. */
function isControl(c: string): boolean {
  const code = c.charCodeAt(0);
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** Whitespace and what cfg-psi reports and then reads as whitespace: CR, other Unicode spaces, controls. */
export function isWhitespace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || SPACE_SEPARATOR.test(c) || isControl(c);
}

/** `Id.SafeKeyPattern`: `^[\p{L}_][\p{L}\p{N}_-]*$`. */
export function isKeyStart(c: string): boolean {
  return c === "_" || LETTER.test(c);
}

export function isKeyPart(c: string): boolean {
  return c === "_" || c === "-" || LETTER_OR_DIGIT.test(c);
}

export function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

export function lineEnd(s: string, p: number, end: number): number {
  let q = p;
  while (q < end && s[q] !== "\n" && s[q] !== "\r") q++;
  return q;
}

/** The end of a key at `p`, bare or in backticks; a quoted key not closed ends at its line's end. */
export function keyEnd(s: string, p: number, end: number): number {
  if (s[p] === "`") {
    let q = p + 1;
    while (q < end && s[q] !== "`" && s[q] !== "\n" && s[q] !== "\r") q += s[q] === "\\" ? 2 : 1;
    return q < end && s[q] === "`" ? q + 1 : Math.min(q, end);
  }
  let q = p + 1;
  while (q < end && isKeyPart(s[q])) q++;
  return q;
}

/** Whether the key from `p` to `q` is one: bare, or in backticks closed. */
export function isWholeKey(s: string, p: number, q: number): boolean {
  return s[p] === "`" ? q - p >= 2 && s[q - 1] === "`" : q > p;
}

/** `"…"` from after its quote, to after the closing one or to its line's end; `{$…}` and `{#…}` skipped whole. */
export function string(s: string, p: number, end: number): number {
  let q = p;
  while (q < end) {
    switch (s[q]) {
      case "\n":
      case "\r":
        return q;
      case "\\":
        q += 2;
        break;
      case '"':
        return q + 1;
      case "{":
        q = interpolation(s, q, end);
        break;
      default:
        q++;
    }
  }
  return end;
}

/** After a `{` in quotes at `p`: past `{$…}` or `{#…}` when it opens one, closed on its line, or past the `{` alone. */
export function interpolation(s: string, p: number, end: number): number {
  const close = at(s, p + 1, end, "$") ? closing(s, p + 2, end) : at(s, p + 1, end, "#") ? call(s, p + 2, end) : -1;
  return close >= 0 ? close + 1 : p + 1;
}

/** The `}` from `p` on, past literals in quotes, before the end of the line; -1 with none, as cfg-psi skips. */
export function closing(s: string, p: number, end: number): number {
  let q = p;
  while (q < end) {
    switch (s[q]) {
      case "\n":
      case "\r":
        return -1;
      case "}":
        return q;
      case '"':
      case "'": {
        const e = literal(s, q + 1, end, s[q]);
        if (e < 0) return -1;
        q = e;
        break;
      }
      default:
        q++;
    }
  }
  return -1;
}

/** After the closing quote of a literal from `p` on, a backslash escaping the character after it; -1 with none on the line. */
function literal(s: string, p: number, end: number, quote: string): number {
  let q = p;
  while (q < end) {
    const c = s[q];
    if (c === "\n" || c === "\r") return -1;
    if (c === "\\") q += 2;
    else if (c === quote) return q + 1;
    else q++;
  }
  return -1;
}

/**
 * The `}` closing a call in quotes, from after its `{#`, on its line: its arguments are read as outside quotes, so a
 * `"` or a `}` in a string among them closes nothing, nor does one of a block or a sequence; -1 with none.
 */
export function call(s: string, p: number, end: number): number {
  let q = p;
  let depth = 0;
  while (q < end) {
    switch (s[q]) {
      case "\n":
      case "\r":
        return -1;
      case '"':
        q = string(s, q + 1, end);
        break;
      case "'":
        q = rawString(s, q + 1, end);
        break;
      case "`":
        q = keyEnd(s, q, end);
        break;
      case "(":
      case "[":
      case "{":
        depth++;
        q++;
        break;
      case ")":
      case "]":
        if (depth > 0) depth--;
        q++;
        break;
      case "}":
        if (depth === 0) return q;
        depth--;
        q++;
        break;
      default:
        q++;
    }
  }
  return -1;
}

/** `'…'` from after its quote. */
export function rawString(s: string, p: number, end: number): number {
  let q = p;
  while (q < end) {
    switch (s[q]) {
      case "\n":
      case "\r":
        return q;
      case "\\":
        q += at(s, q + 1, end, "'") || at(s, q + 1, end, "\\") ? 2 : 1;
        break;
      case "'":
        return q + 1;
      default:
        q++;
    }
  }
  return end;
}

/** A block from after its opening delimiter, to after the last of the run of quotes that closes it. */
export function textBlock(s: string, p: number, end: number, quote: '"' | "'"): number {
  let q = p;
  while (q < end) {
    const c = s[q];
    if (c === "\\") {
      q += quote === '"' || at(s, q + 1, end, "'") || at(s, q + 1, end, "\\") ? 2 : 1;
    } else if (c === quote && at(s, q + 1, end, quote) && at(s, q + 2, end, quote)) {
      q += 3;
      while (at(s, q, end, quote)) q++;
      return q;
    } else if (quote === '"' && c === "{") {
      q = interpolation(s, q, end);
    } else q++;
  }
  return end;
}

/**
 * A path as `Id.path` writes it, from `p`: a key, then `.key` and `[index]` as long as they follow, an index from the
 * end with a `-`; `p` itself when no key starts there. What does not continue the path, a `.` with no key after it, is
 * left out. Relative, with dots before it, its first step may be an index: `.[0]`; dots with no step after them are no
 * path.
 */
export function path(s: string, p: number, end: number): number {
  let q = p;
  while (at(s, q, end, ".")) q++;
  if (q > p && at(s, q, end, "[")) {
    const i = index(s, q, end);
    if (i === q) return p;
    q = i;
  } else {
    if (q >= end || !(isKeyStart(s[q]) || s[q] === "`")) return p;
    const k = keyEnd(s, q, end);
    if (!isWholeKey(s, q, k)) return k;
    q = k;
  }
  while (q < end) {
    if (s[q] === "." && q + 1 < end && (isKeyStart(s[q + 1]) || s[q + 1] === "`")) {
      const k = keyEnd(s, q + 1, end);
      if (!isWholeKey(s, q + 1, k)) return k;
      q = k;
    } else if (s[q] === "[") {
      const i = index(s, q, end);
      if (i === q) return q;
      q = i;
    } else return q;
  }
  return q;
}

/** After an `[index]` at `p`, the index decimal, from the end with a `-`; `p` itself when none stands there. */
function index(s: string, p: number, end: number): number {
  let k = p + 1;
  if (at(s, k, end, "-")) k++;
  const digits = k;
  while (k < end && isDigit(s[k])) k++;
  return k === digits || !at(s, k, end, "]") ? p : k + 1;
}
