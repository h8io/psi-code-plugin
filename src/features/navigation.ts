import * as Interpolation from "../lexer/interpolation.ts";
import type { PathStep, Substitution } from "../lexer/interpolation.ts";
import * as Scan from "../lexer/scan.ts";
import { T, type Token, type TokenType } from "../lexer/tokens.ts";
import { nodeAt } from "../parser/elements.ts";
import type { Parsed } from "../parser/parser.ts";
import { tokenAt } from "./check.ts";
import { PathResolver } from "./resolver.ts";

/** Tokens whose text may hold substitutions. */
const INTERPOLATED: ReadonlySet<TokenType> = new Set([T.SCALAR, T.STRING, T.TEXT_BLOCK, T.SUBSTITUTION]);

/** A range of the text that points at others: the step of a path and the keys that define what it leads to. */
export interface Definition {
  readonly origin: { readonly start: number; readonly end: number };
  readonly targets: readonly { readonly start: number; readonly end: number }[];
}

/** The token holding `offset`, or the one ending there: a caret stands after what it is at. */
function tokenNear(tokens: readonly Token[], offset: number): Token | undefined {
  const at = tokenAt(tokens, offset);
  if (at !== undefined && INTERPOLATED.has(at.type)) return at;
  const before = offset > 0 ? tokenAt(tokens, offset - 1) : undefined;
  return before ?? at;
}

/**
 * The keys a step of a substitution's path refers to, as psi-idea-plugin's `SubstitutionReference` resolves it: every
 * key in this source that defines the node the path leads to up to that step. None when the caret is on no step, or
 * nothing here defines it; what another source defines is not found, and is no error.
 */
export function definition(parsed: Parsed, offset: number): Definition | undefined {
  const token = tokenNear(parsed.tokens, offset);
  if (token === undefined || !INTERPOLATED.has(token.type)) return undefined;
  const text = parsed.text.slice(token.start, token.end);
  const rel = offset - token.start;
  for (const s of Interpolation.find(text, token.type)) {
    const index = s.path.findIndex((step) => step.range.start <= rel && rel <= step.range.end);
    if (index < 0) continue;
    const resolver = new PathResolver(parsed.text, parsed.root);
    const start = resolver.start(nodeAt(parsed.root, token.start), s.up) ?? [];
    const nodes = resolver.walk(s.path.slice(0, index + 1), start)[index];
    const step = s.path[index].range;
    return {
      origin: { start: token.start + step.start, end: token.start + step.end },
      targets: nodes.map((node) => {
        const target = resolver.target(node);
        return { start: target.start, end: target.end };
      }),
    };
  }
  return undefined;
}

/** The directives completed after `#`: the built-in ones and those of cfg-psi-yaml and cfg-psi-hocon. */
export const DIRECTIVES: readonly (readonly [string, string])[] = [
  ["include", "(file: …) — another Psi source"],
  ["text", "(file: …) — a file's text as one string"],
  ["base64", "(file: …) — a file's bytes in Base64"],
  ["prop", '("db.host") — a system property, or those under it'],
  ["env", "(HOME) — an environment variable"],
  ["now", "(UTC) — the moment of the load, in ISO 8601"],
  ["yaml", "(file: …) — a YAML file, with cfg-psi-yaml"],
  ["hocon", "(file: …) — a HOCON file, with cfg-psi-hocon"],
];

export interface Completion {
  /** What is inserted, and what is shown. */
  readonly insert: string;
  readonly label: string;
  readonly detail: string;
  readonly kind: "directive" | "key";
  /** What the completion replaces: the part of a name typed before the caret and the rest of it after. */
  readonly start: number;
  readonly end: number;
}

/**
 * What completes at `offset`: a directive's name after `#`, or a key in a substitution's path, those defined under the
 * path written before it in this source.
 */
export function complete(parsed: Parsed, offset: number): Completion[] {
  const { text, tokens } = parsed;
  const previous = offset > 0 ? tokenAt(tokens, offset - 1) : undefined;
  if (previous?.type === T.DIRECTIVE) {
    return DIRECTIVES.map(([name, detail]) => ({
      insert: name,
      label: "#" + name,
      detail,
      kind: "directive",
      start: previous.start + 1,
      end: previous.end,
    }));
  }
  const token = tokenNear(tokens, offset);
  if (token === undefined || !INTERPOLATED.has(token.type) || offset <= token.start) return [];
  const local = text.slice(token.start, token.end);
  const rel = offset - token.start;
  // the name being typed: from after the `.`, `{$` or `$` before it to the end of the name
  let k = rel;
  while (k > 0 && Scan.isKeyPart(local[k - 1])) k--;
  let e = rel;
  while (e < local.length && Scan.isKeyPart(local[e])) e++;
  const before = parentsAt(local, token.type, k);
  if (before === undefined) return [];
  const resolver = new PathResolver(text, parsed.root);
  const start = resolver.start(nodeAt(parsed.root, token.start), before.up);
  if (start === undefined) return [];
  const nodes = before.steps.length === 0 ? start : resolver.walk(before.steps, start)[before.steps.length - 1];
  return resolver.keys(nodes).map(([name]) => ({
    insert: Interpolation.quoted(name),
    label: Interpolation.quoted(name),
    detail: "key",
    kind: "key",
    start: token.start + k,
    end: token.start + e,
  }));
}

/** The path written before a key being completed: how many dots start it, and the steps after them. */
interface Before {
  readonly up: number;
  readonly steps: readonly PathStep[];
}

/**
 * The path written before a key that starts at `k` in `text`, a token of type `type`: none, from the root, right after
 * `$` or `$?` outside quotes and `{$` or `{$?` in them; relative after the dots that follow those; the steps up to a `.`
 * after a path. Undefined if `k` is in no substitution's path. In a call's arguments in quotes, as outside quotes.
 */
function parentsAt(text: string, type: TokenType, k: number): Before | undefined {
  if (type === T.STRING || type === T.TEXT_BLOCK) {
    for (const call of Interpolation.calls(text, type)) {
      const args = call.arguments;
      if (args === undefined || k <= args.start || k >= args.end) continue;
      let found: Before | undefined;
      Interpolation.inside(text, args, (token, tokenType, at) => {
        if (found === undefined && at <= k && k <= at + token.length) found = parentsAt(token, tokenType, k - at);
      });
      return found;
    }
  }
  const unquoted = type === T.SCALAR || type === T.SUBSTITUTION;
  const opens = (p: number) =>
    p >= 0 &&
    text[p] === "$" &&
    (unquoted || (p > 0 && text[p - 1] === "{" && !escaped(text, p - 1, type)));
  let d = k;
  while (d > 0 && text[d - 1] === ".") d--;
  const up = k - d;
  if (opens(d - 1) || (d > 1 && text[d - 1] === "?" && opens(d - 2))) return { up, steps: [] };
  if (up === 1) {
    const dot = k - 1;
    const s = Interpolation.find(text, type, false).find((sub: Substitution) => sub.range.start < dot && dot <= sub.range.end);
    if (s === undefined) return undefined;
    const steps = s.path.filter((step) => step.range.end <= dot);
    if (steps.length === 0 || steps[steps.length - 1].range.end !== dot) return undefined;
    return { up: s.up, steps };
  }
  return undefined;
}

/** Whether the character at `p` is written after a backslash in a quoted string, which makes it text. */
function escaped(text: string, p: number, type: TokenType): boolean {
  if (type !== T.STRING && type !== T.TEXT_BLOCK) return false;
  let backslashes = 0;
  for (let i = p - 1; i >= 0 && text[i] === "\\"; i--) backslashes++;
  return backslashes % 2 === 1;
}
