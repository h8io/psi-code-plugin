import * as Interpolation from "../lexer/interpolation.ts";
import type { Range, Substitution } from "../lexer/interpolation.ts";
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
  [T.DIRECTIVE]: ["keyword", []],
  [T.COLON]: ["operator", []],
  [T.REPLACE]: ["operator", []],
  [T.DASH]: ["operator", []],
  [T.STAR]: ["psiSpread", []],
  [T.LINE_COMMENT]: ["comment", []],
  [T.BLOCK_COMMENT]: ["comment", []],
  [T.DOC_COMMENT]: ["comment", ["documentation"]],
};

/** A range inside a token and its colour; none for a dot of a path, which keeps the editor's, as punctuation does. */
type Part = [Range, HighlightType | undefined];

/**
 * The colours of a source: each token's, and inside a token what psi-idea-plugin's `PsiCfgAnnotator` paints, the parts
 * of its substitutions, its escapes and a block's markers. Ranges do not overlap and come in order.
 */
export function highlights(text: string, tokens: readonly Token[]): Highlight[] {
  const out: Highlight[] = [];
  for (const token of tokens) {
    const colour = COLOURS[token.type];
    if (colour === undefined) continue;
    const [type, modifiers] = colour;
    const tokenText = text.slice(token.start, token.end);
    const inner = parts(tokenText, token.type);
    let p = 0;
    for (const [range, partType] of inner) {
      if (p < range.start) out.push({ start: token.start + p, end: token.start + range.start, type, modifiers });
      if (partType !== undefined)
        out.push({ start: token.start + range.start, end: token.start + range.end, type: partType, modifiers: [] });
      p = range.end;
    }
    if (p < tokenText.length) out.push({ start: token.start + p, end: token.end, type, modifiers });
  }
  return out;
}

/** What a token holds that has a colour of its own, in order, not overlapping. */
function parts(text: string, type: TokenType): Part[] {
  const found: Part[] = [];
  const blockMarkers = type === T.TEXT_BLOCK || type === T.RAW_TEXT_BLOCK ? Interpolation.markers(text) : undefined;
  if (blockMarkers !== undefined) found.push([blockMarkers, "decorator"]);
  for (const s of Interpolation.find(text, type)) found.push(...substitutionParts(text, s));
  for (const escape of Interpolation.escapes(text, type)) {
    if (blockMarkers === undefined || escape.end <= blockMarkers.start || escape.start >= blockMarkers.end)
      found.push([escape, "psiEscape"]);
  }
  found.sort((a, b) => a[0].start - b[0].start);
  // an escape inside a substitution's string argument: the substitution's part wins
  const out: Part[] = [];
  let end = 0;
  for (const part of found) {
    if (part[0].start >= end) {
      out.push(part);
      end = part[0].end;
    }
  }
  return out;
}

/**
 * A substitution cut into ranges that do not overlap, each with its colour: the keys of its path, the dots between
 * them, the formatter's name and the strings among its arguments; the rest is what it is written with.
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
  if (s.formatter !== undefined) {
    own.push([s.formatter, "function"]);
    const end = s.range.end;
    let q = s.formatter.end;
    while (q < end) {
      const e = text[q] === '"' ? Scan.string(text, q + 1, end) : text[q] === "'" ? Scan.rawString(text, q + 1, end) : -1;
      if (e > q) {
        own.push([{ start: q, end: e }, "string"]);
        q = e;
      } else q++;
    }
  }
  const out: Part[] = [];
  let p = s.range.start;
  for (const [range, type] of own) {
    if (p < range.start) out.push([{ start: p, end: range.start }, "psiSubstitution"]);
    out.push([range, type]);
    p = range.end;
  }
  if (p < s.range.end) out.push([{ start: p, end: s.range.end }, "psiSubstitution"]);
  return out;
}
