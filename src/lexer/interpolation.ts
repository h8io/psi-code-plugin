import { INITIAL, lex } from "./lexer.ts";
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
 * A substitution found in a text: its whole range, whether it is optional (`$?…`), how many dots start its path (0 for
 * one from the root, 1 for `$.x`, which starts at the container the value stands in), the steps of its path, and the
 * ranges of the names of its formatter's links after the `;`, `t1 ~> t2(…)`, none if it has no formatter.
 */
export interface Substitution {
  readonly range: Range;
  readonly optional: boolean;
  readonly up: number;
  readonly path: readonly PathStep[];
  readonly formatter: readonly Range[];
}

/**
 * A call in quotes, `{#name(…)}` or `{#name(…); t1 ~> t2(…)}`: its whole range, the directive's `#name`, its arguments
 * with their parentheses if written, and the ranges of the names of its formatter's links.
 */
export interface Call {
  readonly range: Range;
  readonly directive: Range;
  readonly arguments: Range | undefined;
  readonly formatter: readonly Range[];
}

/**
 * The opening line of a block, after its delimiter: the range of its markers, undefined if none, and of its formatter
 * from the `;` to the end of the line, with the names of its links: `< +` and `; trim ~> upper` in a block opened
 * `< +; trim ~> upper`.
 */
export interface Opening {
  readonly markers: Range | undefined;
  readonly formatter: Range | undefined;
  readonly links: readonly Range[];
}

/** Where a substitution `$path` or `$?path` starting at `p` ends, short of `q`; `-1` when the text from `p` is none. */
export function wholeSubstitution(s: string, p: number, q: number): number {
  if (p >= q || s[p] !== "$") return -1;
  const start = Scan.at(s, p + 1, q, "?") ? p + 2 : p + 1;
  const e = Scan.path(s, start, q);
  return e === start ? -1 : e;
}

function quotedType(type: TokenType): boolean {
  return type === T.STRING || type === T.TEXT_BLOCK;
}

/**
 * The substitutions in `text`, a token of type `type`, those in the arguments of its calls included: in an unquoted
 * scalar or a substitution every `$` with a path after it is one; in `"…"` and `"""…"""` every `{$…}`; in a raw string
 * none. Those in calls are left out when not `nested`.
 */
export function find(text: string, type: TokenType, nested = true): Substitution[] {
  const found: Substitution[] = [];
  if (type === T.SCALAR || type === T.SUBSTITUTION) {
    let p = 0;
    while (p < text.length) {
      const e = text[p] === "$" ? wholeSubstitution(text, p, text.length) : -1;
      if (e > p) {
        found.push(bare(text, p, e));
        p = e;
      } else p++;
    }
  } else if (quotedType(type)) {
    scan(
      text,
      type,
      (s) => found.push(s),
      (call) => {
        if (nested && call.arguments !== undefined)
          inside(text, call.arguments, (t, tt, at) => found.push(...find(t, tt).map((s) => shift(s, at))));
      },
    );
  }
  return found;
}

/** The calls `{#…}` in `text`, a token of type `type`; nested ones, in their arguments, left out. */
export function calls(text: string, type: TokenType): Call[] {
  const found: Call[] = [];
  if (quotedType(type)) scan(text, type, () => {}, (call) => found.push(call));
  return found;
}

/** Each token of the arguments of a call at `range` in `text`, lexed as outside quotes, with where it starts. */
export function inside(text: string, range: Range, each: (token: string, type: TokenType, at: number) => void): void {
  for (const token of lex(text, range.start, range.end, INITIAL)) each(text.slice(token.start, token.end), token.type, token.start);
}

/** The substitutions and the calls in a quoted token, in order, escapes and a block's markers passed over. */
function scan(text: string, type: TokenType, substitution: (s: Substitution) => void, call: (c: Call) => void): void {
  const end = text.length;
  let p = type === T.TEXT_BLOCK ? Scan.lineEnd(text, 0, end) : 0;
  while (p < end) {
    const c = text[p];
    if (c === "\\") p += 2;
    else if (c === "{" && Scan.at(text, p + 1, end, "$")) {
      const close = Scan.closing(text, p + 2, end);
      if (close >= 0) {
        substitution(braced(text, p, close + 1));
        p = close + 1;
      } else p += 2;
    } else if (c === "{" && Scan.at(text, p + 1, end, "#")) {
      const close = Scan.call(text, p + 2, end);
      if (close >= 0) {
        call(callAt(text, p, close + 1));
        p = close + 1;
      } else p += 2;
    } else p++;
  }
}

function bare(text: string, p: number, e: number): Substitution {
  const optional = Scan.at(text, p + 1, e, "?");
  const start = optional ? p + 2 : p + 1;
  const up = dots(text, start, e);
  return { range: { start: p, end: e }, optional, up, path: steps(text, start + up, e), formatter: [] };
}

function dots(text: string, p: number, q: number): number {
  let k = p;
  while (k < q && text[k] === ".") k++;
  return k - p;
}

/** `{$…}` from `p` to `close`, after its `}`. */
function braced(text: string, p: number, close: number): Substitution {
  const optional = Scan.at(text, p + 2, close, "?");
  const start = optional ? p + 3 : p + 2;
  const e = Scan.path(text, start, close);
  const up = dots(text, start, e);
  return { range: { start: p, end: close }, optional, up, path: steps(text, start + up, e), formatter: formatter(text, e, close) };
}

/** `{#…}` from `p` to `close`, after its `}`. */
function callAt(text: string, p: number, close: number): Call {
  const name = p + 1;
  const nameEnd =
    Scan.at(text, name + 1, close, "`") || (name + 1 < close && Scan.isKeyStart(text[name + 1]))
      ? Scan.keyEnd(text, name + 1, close)
      : name + 1;
  let args: Range | undefined;
  let q = nameEnd;
  if (Scan.at(text, q, close, "(")) {
    const k = parenthesized(text, q, close - 1);
    args = { start: q, end: k };
    q = k;
  }
  return { range: { start: p, end: close }, directive: { start: name, end: nameEnd }, arguments: args, formatter: formatter(text, q, close) };
}

/**
 * Where the arguments opened by the `(` at `p` end, after their `)`, short of `end`: a call's own scanning, with the
 * parenthesis as its opening bracket.
 */
function parenthesized(text: string, p: number, end: number): number {
  let depth = 0;
  let k = p;
  while (k < end) {
    const c = text[k];
    if (c === '"') k = Scan.string(text, k + 1, end);
    else if (c === "'") k = Scan.rawString(text, k + 1, end);
    else if (c === "`") k = Scan.keyEnd(text, k, end);
    else if (c === "(" || c === "[" || c === "{") {
      depth++;
      k++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth--;
      k++;
      if (depth === 0) break;
    } else k++;
  }
  return k;
}

/** The names of the links of a formatter after a `;` from `p` on, before the `}` that `close` follows; none if none. */
function formatter(text: string, p: number, close: number): Range[] {
  let q = p;
  while (q < close && text[q] !== ";" && text[q] !== "}") q++;
  return q >= close || text[q] !== ";" ? [] : links(text, q + 1, close - 1);
}

/**
 * The names of the links of a chain written from `p` on, short of `end`: `t1 ~> t2(…)`, whitespace optional around a
 * `~>`; it stops where no link follows.
 */
function links(text: string, p: number, end: number): Range[] {
  const names: Range[] = [];
  let q = spaces(text, p, end);
  while (q < end && (Scan.isKeyStart(text[q]) || text[q] === "`")) {
    const e = Scan.keyEnd(text, q, end);
    names.push({ start: q, end: e });
    q = spaces(text, e, end);
    if (Scan.at(text, q, end, "(")) q = spaces(text, parenthesized(text, q, end), end);
    if (q + 1 < end && text[q] === "~" && text[q + 1] === ">") q = spaces(text, q + 2, end);
    else break;
  }
  return names;
}

function spaces(text: string, p: number, end: number): number {
  let q = p;
  while (q < end && (text[q] === " " || text[q] === "\t")) q++;
  return q;
}

function shiftRange(r: Range, by: number): Range {
  return { start: r.start + by, end: r.end + by };
}

function shift(s: Substitution, by: number): Substitution {
  return {
    ...s,
    range: shiftRange(s.range, by),
    path: s.path.map((step) => ({ ...step, range: shiftRange(step.range, by) })),
    formatter: s.formatter.map((r) => shiftRange(r, by)),
  };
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

/**
 * The opening line of a block, `text`, after its delimiter: its markers up to a `;`, and from the `;` to the end of the
 * line its formatter. Markers hold no `;`, so the first one on the line starts the formatter.
 */
export function opening(text: string): Opening {
  if (text.length < 3) return { markers: undefined, formatter: undefined, links: [] };
  const e = Scan.lineEnd(text, 3, text.length);
  let semicolon = 3;
  while (semicolon < e && text[semicolon] !== ";") semicolon++;
  const markers = semicolon > 3 ? { start: 3, end: semicolon } : undefined;
  return semicolon < e
    ? { markers, formatter: { start: semicolon, end: e }, links: links(text, semicolon + 1, e) }
    : { markers, formatter: undefined, links: [] };
}

/** A key as a path writes it: bare if it can be, in backticks otherwise. */
export function quoted(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(name) ? name : "`" + name.replaceAll("\\", "\\\\").replaceAll("`", "\\`") + "`";
}
