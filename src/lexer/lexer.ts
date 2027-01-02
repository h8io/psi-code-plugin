import { wholeSubstitution } from "./interpolation.ts";
import * as Scan from "./scan.ts";
import { T, type Token, type TokenType } from "./tokens.ts";

export const INITIAL = 0;
export const IN_KEY_PATH = 1;

/** A token with the state the lexer was left in after it, which lexing restarts from. */
export interface LexedToken extends Token {
  readonly state: number;
}

/**
 * The lexer of the editor, ported from psi-idea-plugin's `PsiCfgLexer`: lenient, it never fails and reports nothing;
 * cfg-psi's own lexer and parser report the errors (`check`).
 *
 * cfg-psi's lexer is driven by the parser, which asks for the next token in key mode or in value mode. Here the role of
 * a word is told by looking ahead instead, by the same rule: a key path is keys joined by dots, followed by a `:` or
 * `:=` with whitespace or the end of the line after it, or by a `{`. Anything else in that place is a value, so
 * `url: http://host:8080` stays one scalar. A multi-line string and a nested comment are one token each, so every token
 * can be lexed from its own start; the only state is being inside a dotted key, where `.` is a token. A `!` marking a
 * secret is a token of its own; before a bare word it is text.
 */
export function lex(text: string, start = 0, end = text.length, initialState = INITIAL): LexedToken[] {
  const tokens: LexedToken[] = [];
  let state = initialState;
  let p = start;
  while (p < end) {
    const [type, q, next] = token(text, p, end, state);
    tokens.push({ type, start: p, end: q, state: next });
    state = next;
    p = q;
  }
  return tokens;
}

/** The token at `p`: its type, its end and the state after it. */
function token(s: string, p: number, end: number, state: number): [TokenType, number, number] {
  const inKeyPath = state === IN_KEY_PATH;
  const at = (i: number, c: string) => Scan.at(s, i, end, c);
  const c = s[p];
  if (Scan.isWhitespace(c)) {
    let q = p + 1;
    while (q < end && Scan.isWhitespace(s[q])) q++;
    return [T.WHITE_SPACE, q, INITIAL];
  }
  if (c === "/" && at(p + 1, "/")) return [T.LINE_COMMENT, Scan.lineEnd(s, p, end), INITIAL];
  if (c === "/" && at(p + 1, "*")) return blockComment(s, p, end);
  if (c === "*" && at(p + 1, "/")) return [T.BAD_CHARACTER, p + 2, INITIAL];
  if (inKeyPath && c === ".") return [T.DOT, p + 1, IN_KEY_PATH];
  if (inKeyPath && (Scan.isKeyStart(c) || c === "`")) return key(s, p, end);
  switch (c) {
    case "{":
      return [T.LBRACE, p + 1, INITIAL];
    case "}":
      return [T.RBRACE, p + 1, INITIAL];
    case "[":
      return [T.LBRACKET, p + 1, INITIAL];
    case "]":
      return [T.RBRACKET, p + 1, INITIAL];
    case "(":
      return [T.LPAREN, p + 1, INITIAL];
    case ")":
      return [T.RPAREN, p + 1, INITIAL];
    case ",":
      return [T.COMMA, p + 1, INITIAL];
    case "*":
      return [T.STAR, p + 1, INITIAL];
    case ":":
      return at(p + 1, "=") ? [T.REPLACE, p + 2, INITIAL] : [T.COLON, p + 1, INITIAL];
  }
  if (c === "-" && (p + 1 >= end || Scan.isWhitespace(s[p + 1]))) return [T.DASH, p + 1, INITIAL];
  if (c === "!" && marks(s, p + 1, end)) return [T.SECRET, p + 1, INITIAL];
  if (c === "@") return [T.TAG, name(s, p + 1, end), INITIAL];
  if (c === "#") return [T.DIRECTIVE, name(s, p + 1, end), INITIAL];
  if (c === '"' && at(p + 1, '"') && at(p + 2, '"')) return [T.TEXT_BLOCK, Scan.textBlock(s, p + 3, end, '"'), INITIAL];
  if (c === "'" && at(p + 1, "'") && at(p + 2, "'"))
    return [T.RAW_TEXT_BLOCK, Scan.textBlock(s, p + 3, end, "'"), INITIAL];
  if (c === '"') return [T.STRING, Scan.string(s, p + 1, end), INITIAL];
  if (c === "'") return [T.RAW_STRING, Scan.rawString(s, p + 1, end), INITIAL];
  if (c === "`") return key(s, p, end);
  if (Scan.isKeyStart(c) && isKeyPath(s, p, end)) return key(s, p, end);
  return scalar(s, p, end);
}

function blockComment(s: string, p: number, end: number): [TokenType, number, number] {
  const doc = Scan.at(s, p + 2, end, "*") && !Scan.at(s, p + 3, end, "/");
  let depth = 1;
  let q = p + 2;
  while (q < end && depth > 0) {
    if (s[q] === "/" && Scan.at(s, q + 1, end, "*")) {
      depth++;
      q += 2;
    } else if (s[q] === "*" && Scan.at(s, q + 1, end, "/")) {
      depth--;
      q += 2;
    } else q++;
  }
  return [doc ? T.DOC_COMMENT : T.BLOCK_COMMENT, q, INITIAL];
}

/** A key at `p`, bare or in backticks; inside a dotted key if a `.` and another key follow. */
function key(s: string, p: number, end: number): [TokenType, number, number] {
  const q = Scan.keyEnd(s, p, end);
  const inPath = Scan.at(s, q, end, ".") && q + 1 < end && (Scan.isKeyStart(s[q + 1]) || s[q + 1] === "`");
  return [s[p] === "`" ? T.QUOTED_KEY : T.KEY, q, inPath ? IN_KEY_PATH : INITIAL];
}

/**
 * Whether a `!` before `p` marks what follows it secret, as cfg-psi tells: a value in quotes, a substitution, a call, a
 * block or a sequence touching it, the end of its line, past whitespace and comments or not, or a second `!` or a tag, which cfg-psi reports. Before anything
 * else it is text, as in `!hunter2`.
 */
function marks(s: string, p: number, end: number): boolean {
  if (endsLine(s, p, end)) return true;
  switch (s[p]) {
    case '"':
    case "'":
    case "#":
    case "{":
    case "[":
    case "!":
    case "@":
      return true;
    case "$":
      return Scan.at(s, p + 1, end, "{") || wholeSubstitution(s, p, end) >= 0;
    default:
      return false;
  }
}

/** Whether nothing but whitespace and comments stands between `p` and the end of its line, a doc comment being more. */
function endsLine(s: string, p: number, end: number): boolean {
  let q = p;
  while (q < end) {
    if (s[q] === "\n" || (s[q] === "\r" && Scan.at(s, q + 1, end, "\n")) || s.startsWith("//", q)) return true;
    if (s[q] === " " || s[q] === "\t") q++;
    else if (s.startsWith("/*", q)) {
      if (Scan.at(s, q + 2, end, "*") && !Scan.at(s, q + 3, end, "/")) return false;
      q = commentEnd(s, q, end);
      // one with no end, which cfg-psi reports, ends nothing
      if (q < 0) return false;
    } else return false;
  }
  return true;
}

/** The end of the block comment, nested ones inside it, that starts at `p`, or -1. */
function commentEnd(s: string, p: number, end: number): number {
  let depth = 0;
  let q = p;
  while (q + 1 < end) {
    if (s[q] === "/" && s[q + 1] === "*") depth++;
    else if (s[q] === "*" && s[q + 1] === "/") depth--;
    else {
      q++;
      continue;
    }
    q += 2;
    if (depth === 0) return q;
  }
  return -1;
}

/** The end of the name of a tag or a directive, whose sign stands before `p`. */
function name(s: string, p: number, end: number): number {
  return p < end && (Scan.isKeyStart(s[p]) || s[p] === "`") ? Scan.keyEnd(s, p, end) : p;
}

/**
 * Whether a key path starting at `p` is followed by what makes it one: `:` or `:=` and whitespace, or `{` where a key
 * may stand. After a `:` on its line a word is a value, and a `{` in it ordinary: `a: f{1` is the scalar `f{1`.
 */
function isKeyPath(s: string, p: number, end: number): boolean {
  let q = p;
  for (;;) {
    if (q >= end || !(Scan.isKeyStart(s[q]) || s[q] === "`")) return false;
    const k = Scan.keyEnd(s, q, end);
    if (!Scan.isWholeKey(s, q, k)) return false;
    q = k;
    if (Scan.at(s, q, end, ".")) q++;
    else break;
  }
  while (q < end && (s[q] === " " || s[q] === "\t")) q++;
  if (q >= end) return false;
  if (s[q] === "{") return !afterColon(s, p);
  if (s[q] === ":") {
    const next = Scan.at(s, q + 1, end, "=") ? q + 2 : q + 1;
    return next >= end || Scan.isWhitespace(s[next]);
  }
  return false;
}

/**
 * Whether `:` or `:=` and then spaces or tabs stand right before `p`: a value's position, which the text before it
 * tells without a state, so that lexing can still restart at any token.
 */
function afterColon(s: string, p: number): boolean {
  let q = p - 1;
  while (q >= 0 && (s[q] === " " || s[q] === "\t")) q--;
  if (q === p - 1 || q < 0) return false;
  return s[q] === ":" || (s[q] === "=" && q > 0 && s[q - 1] === ":");
}

/**
 * An unquoted scalar: to whitespace, `,`, `}`, `]`, or a `)` it did not open. A `$path` in it is read whole, a key in
 * backticks included; one standing alone is a substitution.
 */
function scalar(s: string, p: number, end: number): [TokenType, number, number] {
  let q = p;
  let parens = 0;
  loop: while (q < end) {
    switch (s[q]) {
      case ",":
      case "}":
      case "]":
        break loop;
      case ")":
        if (parens === 0) break loop;
        parens--;
        q++;
        break;
      case "(":
        parens++;
        q++;
        break;
      // `${`, and `{$` or `{#` past the start: braces outside quotes open nothing, and cfg-psi reads them as text up
      // to the `}` closing them on their line
      case "$":
        q = Scan.at(s, q + 1, end, "{") ? pastBraces(s, q, end) : Math.max(wholeSubstitution(s, q, end), q + 1);
        break;
      case "{":
        q = q > p && (Scan.at(s, q + 1, end, "$") || Scan.at(s, q + 1, end, "#")) ? pastBraces(s, q, end) : q + 1;
        break;
      default:
        if (Scan.isWhitespace(s[q])) break loop;
        q++;
    }
  }
  if (q === p) q = p + 1;
  const whole = wholeSubstitution(s, p, q);
  if (whole === q) return [T.SUBSTITUTION, q, INITIAL];
  // `$a*`: the star after a substitution makes it an injection
  if (whole === q - 1 && s[q - 1] === "*") return [T.SUBSTITUTION, q - 1, INITIAL];
  if (q - p === 4 && s.slice(p, q) === "null") return [T.NULL, q, INITIAL];
  return [T.SCALAR, q, INITIAL];
}

/** After `${`, `{$` or `{#` at `p` in an unquoted scalar: past the `}` closing it on its line, or past the two. */
function pastBraces(s: string, p: number, end: number): number {
  const close = Scan.closing(s, p + 2, end);
  return close >= 0 ? close + 1 : p + 2;
}
