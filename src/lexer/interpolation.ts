import * as Scan from "./scan.ts";
import { T, type TokenType } from "./tokens.ts";

/** A range of a text, `end` excluded. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** One step of a substitution's path: a key, unquoted, or an index, negative from the end; its range in the text. */
export interface PathStep {
  readonly range: Range;
  readonly key: string | undefined;
  readonly index: number | undefined;
}

/**
 * A substitution found in a text: its whole range, whether it is optional (`${?…}`), the steps of its path, and the
 * range of the formatter's name after the `;`, if any.
 */
export interface Substitution {
  readonly range: Range;
  readonly optional: boolean;
  readonly path: readonly PathStep[];
  readonly formatter: Range | undefined;
}

/**
 * Where a substitution starting at `p` ends if it runs to `q` or one before it: `${…}`, or `$path`, `$?path`; `-1` when
 * the text from `p` is none.
 */
export function wholeSubstitution(s: string, p: number, q: number): number {
  if (p >= q || s[p] !== "$") return -1;
  if (Scan.at(s, p + 1, q, "{")) return Scan.substitution(s, p + 2, q);
  const start = Scan.at(s, p + 1, q, "?") ? p + 2 : p + 1;
  const e = Scan.path(s, start, q);
  return e === start ? -1 : e;
}

/**
 * The substitutions in `text`, a token of type `type`: in an unquoted scalar or a substitution every `$` opens one,
 * `${…}` or `$path`; in `"…"` and `"""…"""` only `${`, an escaped `\${` being text; in a raw string none.
 */
export function find(text: string, type: TokenType): Substitution[] {
  const quoted = type === T.STRING || type === T.TEXT_BLOCK;
  const unquoted = type === T.SCALAR || type === T.SUBSTITUTION;
  if (!quoted && !unquoted) return [];
  const end = text.length;
  const found: Substitution[] = [];
  let p = type === T.TEXT_BLOCK ? Scan.lineEnd(text, 0, end) : 0;
  while (p < end) {
    const c = text[p];
    if (quoted && c === "\\") {
      p += 2;
    } else if (c === "$" && Scan.at(text, p + 1, end, "{")) {
      const close = Scan.substitution(text, p + 2, end);
      found.push(braced(text, p, close));
      p = close;
    } else if (unquoted && c === "$") {
      const optional = Scan.at(text, p + 1, end, "?");
      const start = optional ? p + 2 : p + 1;
      const e = Scan.path(text, start, end);
      if (e > start) found.push({ range: { start: p, end: e }, optional, path: steps(text, start, e), formatter: undefined });
      p = Math.max(e, p + 1);
    } else p++;
  }
  return found;
}

function braced(text: string, p: number, close: number): Substitution {
  const optional = Scan.at(text, p + 2, close, "?");
  const start = optional ? p + 3 : p + 2;
  const e = Scan.path(text, start, close);
  let q = e;
  while (q < close && text[q] !== ";" && text[q] !== "}") q++;
  let formatter: Range | undefined;
  if (q < close && text[q] === ";") {
    let f = q + 1;
    while (f < close && (text[f] === " " || text[f] === "\t")) f++;
    if (f < close && (Scan.isKeyStart(text[f]) || text[f] === "`")) formatter = { start: f, end: Scan.keyEnd(text, f, close) };
  }
  return { range: { start: p, end: close }, optional, path: steps(text, start, e), formatter };
}

/** The steps of a path written from `p` to `q`, as `Scan.path` scanned it. */
export function steps(text: string, p: number, q: number): PathStep[] {
  const out: PathStep[] = [];
  let k = p;
  while (k < q) {
    if (text[k] === ".") {
      k++;
    } else if (text[k] === "[") {
      let close = text.indexOf("]", k);
      if (close < 0 || close > q) close = q;
      const digits = text.slice(k + 1, close);
      const index = /^-?[0-9]+$/.test(digits) ? Number.parseInt(digits, 10) : undefined;
      out.push({ range: { start: k, end: Math.min(close + 1, q) }, key: undefined, index });
      k = close + 1;
    } else {
      const e = Scan.keyEnd(text, k, q);
      out.push({ range: { start: k, end: e }, key: unquote(text.slice(k, e)), index: undefined });
      k = e;
    }
  }
  return out;
}

/** The name a key stands for: a bare key as written, a quoted one without its backticks and its escapes read. */
export function unquote(key: string): string {
  if (key.length === 0 || key[0] !== "`") return key;
  const end = key.length >= 2 && key[key.length - 1] === "`" ? key.length - 1 : key.length;
  let out = "";
  let i = 1;
  while (i < end) {
    const c = key[i];
    if (c === "\\" && i + 1 < end) {
      const e = key[i + 1];
      switch (e) {
        case "b":
          out += "\b";
          break;
        case "f":
          out += "\f";
          break;
        case "n":
          out += "\n";
          break;
        case "r":
          out += "\r";
          break;
        case "t":
          out += "\t";
          break;
        case "u": {
          const hex = key.slice(i + 2, i + 6);
          if (i + 6 <= end && /^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(Number.parseInt(hex, 16));
            i += 6;
            continue;
          }
          out += e;
          break;
        }
        default:
          out += e;
      }
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The ranges of the escapes in `text`, a token of type `type`: every `\x` in `"…"`, `"""…"""` and backticks, `\'` and
 * `\\` in a raw one. */
export function escapes(text: string, type: TokenType): Range[] {
  const raw = type === T.RAW_STRING || type === T.RAW_TEXT_BLOCK;
  const cooked = type === T.STRING || type === T.TEXT_BLOCK || type === T.QUOTED_KEY;
  if (!raw && !cooked) return [];
  const ranges: Range[] = [];
  let i = 0;
  while (i < text.length - 1) {
    if (text[i] === "\\") {
      const next = text[i + 1];
      if (cooked) {
        const len = next === "u" ? Math.min(6, text.length - i) : 2;
        ranges.push({ start: i, end: i + len });
        i += len;
        continue;
      } else if (next === "'" || next === "\\") {
        ranges.push({ start: i, end: i + 2 });
        i += 2;
        continue;
      }
    }
    i++;
  }
  return ranges;
}

/** The range of a block's markers, between its opening delimiter and the end of its line; undefined if none. */
export function markers(text: string): Range | undefined {
  if (text.length < 3) return undefined;
  const e = Scan.lineEnd(text, 3, text.length);
  return e > 3 ? { start: 3, end: e } : undefined;
}

/** A key as a path writes it: bare if it can be, in backticks otherwise. */
export function quoted(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(name) ? name : "`" + name.replaceAll("\\", "\\\\").replaceAll("`", "\\`") + "`";
}
