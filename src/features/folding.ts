import { isSignificant, T } from "../lexer/tokens.ts";
import { bracketed } from "../parser/elements.ts";
import type { Parsed } from "../parser/parser.ts";
import { descendants, E } from "../parser/tree.ts";
import { tokenIndex } from "./check.ts";
import { Lines } from "./lines.ts";

/** A fold, by lines from 0: VS Code keeps `startLine` in sight and hides the lines after it up to `endLine`. */
export interface Fold {
  readonly startLine: number;
  readonly endLine: number;
  readonly comment: boolean;
}

/**
 * Folds what spans lines, as psi-idea-plugin's `PsiCfgFoldingBuilder`: a map or a sequence, in brackets or opened by
 * indentation, a block string, a comment. A block opened by indentation folds from the line of what opens it, its key's
 * `:` or a `-`, so the key stays in sight; a closing bracket or delimiter that starts its line stays in sight too.
 */
export function folds(parsed: Parsed): Fold[] {
  const { text, tokens, root } = parsed;
  const lines = new Lines(text);
  const out: Fold[] = [];
  /** A fold from `startLine` to the line of `end - 1`, or the line before it when `closer`, where a closing bracket or
   * delimiter stands, starts that line. */
  const add = (startLine: number, end: number, closer: number | undefined, comment: boolean) => {
    let endLine = lines.lineOf(Math.max(end - 1, 0));
    if (closer !== undefined && text.slice(lines.starts[endLine], closer).trim() === "") endLine--;
    if (endLine > startLine) out.push({ startLine, endLine, comment });
  };
  for (const node of descendants(root)) {
    if (node.type !== E.MAP && node.type !== E.SEQUENCE) continue;
    if (bracketed(node)) {
      const last = node.children[node.children.length - 1];
      const closes = last?.kind === "leaf" && (last.type === T.RBRACE || last.type === T.RBRACKET);
      add(lines.lineOf(node.start), node.end, closes ? last.start : undefined, false);
    } else {
      // a block that starts its line folds from what opens it, its key's `:` or a `-`; a map after `- ` from its own
      // first line, the element's marker and first field left in sight
      const line = lines.lineOf(node.start);
      const startsLine = text.slice(lines.starts[line], node.start).trim() === "";
      const opener = startsLine ? previousSignificant(parsed, node.start) : undefined;
      add(opener !== undefined ? lines.lineOf(opener) : line, node.end, undefined, false);
    }
  }
  for (const token of tokens) {
    if (token.type === T.TEXT_BLOCK || token.type === T.RAW_TEXT_BLOCK) {
      const quote = text[token.start];
      let closer = token.end;
      while (closer > token.start + 3 && text[closer - 1] === quote) closer--;
      // the closing run starts at the last three quotes of it or more; an unterminated block has none
      add(lines.lineOf(token.start), token.end, closer + 3 <= token.end ? closer : undefined, false);
    } else if (token.type === T.BLOCK_COMMENT || token.type === T.DOC_COMMENT) {
      add(lines.lineOf(token.start), token.end, undefined, true);
    }
  }
  return out;
}

/** Where the significant token before `offset` starts. */
function previousSignificant(parsed: Parsed, offset: number): number | undefined {
  const { tokens } = parsed;
  const at = tokenIndex(tokens, offset);
  for (let i = (at < 0 ? tokens.length : at) - 1; i >= 0; i--) if (isSignificant(tokens[i].type)) return tokens[i].start;
  return undefined;
}
