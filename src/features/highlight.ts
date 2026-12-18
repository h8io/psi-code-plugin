import * as Interpolation from "../lexer/interpolation.ts";
import type { Call, Range, Substitution } from "../lexer/interpolation.ts";
import * as Scan from "../lexer/scan.ts";
import { T, type Token, type TokenType } from "../lexer/tokens.ts";

/**
 * The kinds of semantic tokens, in the legend's order. The standard ones take the theme's colours; those prefixed
 * `psi` fall back to TextMate scopes, given in package.json's `semanticTokenScopes`, which themes colour.
 */
export const TOKEN_TYPES = [
  "property",
  "string",
  "comment",
  "operator",
  "keyword",
  "decorator",
  "variable",
  "function",
  "psiScalar",
  "psiNull",
  "psiSubstitution",
  "psiSpread",
  "psiEscape",
  "psiSecret",
] as const;

export type HighlightType = (typeof TOKEN_TYPES)[number];

export const TOKEN_MODIFIERS = ["declaration", "documentation"] as const;

export type HighlightModifier = (typeof TOKEN_MODIFIERS)[number];

/** A range of the text and its colour. */
export interface Highlight {
  readonly start: number;
  readonly end: number;
  readonly type: HighlightType;
  readonly modifiers: readonly HighlightModifier[];
}

/**
 * The colour of each token, as psi-idea-plugin's `PsiCfgSyntaxHighlighter` gives it; punctuation and whitespace have
 * none, and keep the editor's.
 */
const COLOURS: Partial<Record<TokenType, [HighlightType, HighlightModifier[]]>> = {
  [T.KEY]: ["property", ["declaration"]],
  [T.QUOTED_KEY]: ["property", ["declaration"]],
  [T.SCALAR]: ["psiScalar", []],
  [T.NULL]: ["psiNull", []],
  [T.STRING]: ["string", []],
  [T.RAW_STRING]: ["string", []],
  [T.TEXT_BLOCK]: ["string", []],
  [T.RAW_TEXT_BLOCK]: ["string", []],
  [T.SUBSTITUTION]: ["psiSubstitution", []],
  [T.TAG]: ["decorator", []],
  [T.SECRET]: ["psiSecret", []],
  [T.DIRECTIVE]: ["keyword", []],
  [T.COLON]: ["operator", []],
  [T.REPLACE]: ["operator", []],
  [T.DASH]: ["operator", []],
  [T.STAR]: ["psiSpread", []],
  [T.LINE_COMMENT]: ["comment", []],
  [T.BLOCK_COMMENT]: ["comment", []],
  [T.DOC_COMMENT]: ["comment", ["documentation"]],
};

/**
 * A range inside a token and its colour; none for what keeps the editor's: a dot of a path, and punctuation among a
 * call's arguments, as outside quotes.
 */
type Part = [Range, HighlightType | undefined];

/**
 * The colours of a source: each token's, and inside a token what psi-idea-plugin's `PsiCfgAnnotator` paints, the parts
 * of its substitutions and of its calls, its escapes and a block's markers and formatter. Ranges do not overlap and come
 * in order.
 */
export function highlights(text: string, tokens: readonly Token[]): Highlight[] {
  const out: Highlight[] = [];
  for (const token of tokens) {
    const colour = COLOURS[token.type];
    if (colour === undefined) continue;
    const [type, modifiers] = colour;
    const tokenText = text.slice(token.start, token.end);
    let p = 0;
    for (const [range, partType] of parts(tokenText, token.type)) {
      if (p < range.start) out.push({ start: token.start + p, end: token.start + range.start, type, modifiers });
      if (partType !== undefined)
        out.push({ start: token.start + range.start, end: token.start + range.end, type: partType, modifiers: [] });
      p = range.end;
    }
    if (p < tokenText.length) out.push({ start: token.start + p, end: token.end, type, modifiers });
  }
  return out;
}

function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * What a token of type `type` holds that has a colour of its own, in order, not overlapping; the rest of it painted
 * `base`, when given, for a token inside a call's arguments, which the token holding the call would paint otherwise.
 */
function parts(text: string, type: TokenType, base?: HighlightType): Part[] {
  const own: Part[] = [];
  if (type === T.TEXT_BLOCK || type === T.RAW_TEXT_BLOCK) {
    const opening = Interpolation.opening(text);
    if (opening.markers !== undefined) own.push([opening.markers, "decorator"]);
    if (opening.formatter !== undefined)
      own.push(...filled(formatterParts(text, opening.links, opening.formatter.end), opening.formatter, "decorator"));
  }
  for (const s of Interpolation.find(text, type, false)) own.push(...substitutionParts(text, s));
  for (const call of Interpolation.calls(text, type)) own.push(...callParts(text, call));
  for (const escape of Interpolation.escapes(text, type)) {
    if (!own.some(([range]) => overlaps(range, escape))) own.push([escape, "psiEscape"]);
  }
  own.sort((a, b) => a[0].start - b[0].start);
  return base === undefined ? own : filled(own, { start: 0, end: text.length }, base);
}

/** `parts` within `range`, the gaps between them painted `type`. */
function filled(parts: readonly Part[], range: Range, type: HighlightType): Part[] {
  const out: Part[] = [];
  let p = range.start;
  for (const part of parts) {
    if (p < part[0].start) out.push([{ start: p, end: part[0].start }, type]);
    out.push(part);
    p = part[0].end;
  }
  if (p < range.end) out.push([{ start: p, end: range.end }, type]);
  return out;
}

/**
 * A substitution cut into ranges that do not overlap, each with its colour: the keys of its path, the dots between
 * them, the names of its formatter's links and the strings among their arguments; the rest is what it is written with.
 */
export function substitutionParts(text: string, s: Substitution): Part[] {
  const own: Part[] = [];
  s.path.forEach((step, i) => {
    if (i > 0) {
      const dot = s.path[i - 1].range.end;
      if (dot < step.range.start && text[dot] === ".") own.push([{ start: dot, end: dot + 1 }, undefined]);
    }
    own.push([step.range, "variable"]);
  });
  own.push(...formatterParts(text, s.formatter, s.range.end));
  return filled(own, s.range, "psiSubstitution");
}

/**
 * A call in quotes: `#name` a directive's colour, its arguments as tokens coloured as outside quotes, its formatter as a
 * substitution's; its braces and the rest what a substitution is written with.
 */
export function callParts(text: string, call: Call): Part[] {
  const own: Part[] = [[call.directive, "keyword"]];
  if (call.arguments !== undefined) {
    Interpolation.inside(text, call.arguments, (token, type, at) => {
      const colour = COLOURS[type];
      const inner: Part[] = colour === undefined ? [[{ start: 0, end: token.length }, undefined]] : parts(token, type, colour[0]);
      for (const [range, partType] of inner) own.push([{ start: range.start + at, end: range.end + at }, partType]);
    });
  }
  own.push(...formatterParts(text, call.formatter, call.range.end));
  return filled(own, call.range, "psiSubstitution");
}

/** The names of a formatter's links, and the strings among their arguments up to `end`. */
function formatterParts(text: string, links: readonly Range[], end: number): Part[] {
  const own: Part[] = [];
  let next = 0;
  let q = links.length > 0 ? links[0].start : end;
  while (q < end) {
    if (next < links.length && q === links[next].start) {
      own.push([links[next], "function"]);
      q = links[next].end;
      next++;
      continue;
    }
    const e = text[q] === '"' ? Scan.string(text, q + 1, end) : text[q] === "'" ? Scan.rawString(text, q + 1, end) : -1;
    if (e > q) {
      own.push([{ start: q, end: e }, "string"]);
      q = e;
    } else q++;
  }
  return own;
}
