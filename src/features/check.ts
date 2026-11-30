import { check as psiCheck, type PsiError } from "@h8io/psi";
import type { Token } from "../lexer/tokens.ts";
import { Lines } from "./lines.ts";

export type Severity = "error" | "warning";

/** An error placed in the text: where, how serious, and what cfg-psi says about it. */
export interface Problem {
  readonly start: number;
  readonly end: number;
  readonly severity: Severity;
  readonly kind: string | undefined;
  readonly message: string;
  readonly hint: string | undefined;
}

/**
 * A marker or a formatter `Psi` does not know may be one the application registers on its own loader: a warning, as in
 * psi-idea-plugin. Read by the error's kind, which @h8io/psi gives from the version that has it (h8io/cfg#234); before
 * it, every error is an error.
 */
const WARNINGS: ReadonlySet<string> = new Set(["UnknownMarker", "UnknownFormatter"]);

/**
 * The errors cfg-psi finds in the syntax of a source, with its messages and hints, by `check`: nothing read, no
 * directive run, no substitution resolved, so an unknown directive, a missing include or a substitution that finds
 * nothing is not among them.
 */
export function check(name: string, text: string, tokens: readonly Token[]): Problem[] {
  return place(text, tokens, psiCheck(name, text));
}

/** cfg-psi's errors placed in the text: each on the token it points at, or one character, or the end of its line. */
export function place(text: string, tokens: readonly Token[], errors: readonly PsiError[]): Problem[] {
  const lines = new Lines(text);
  return errors.map((error) => {
    const kind = (error as { readonly kind?: unknown }).kind;
    const known = typeof kind === "string" ? kind : undefined;
    const start = offset(text, lines, error.line, error.column);
    const [from, to] = range(text, tokens, start);
    return {
      start: from,
      end: to,
      severity: known !== undefined && WARNINGS.has(known) ? "warning" : "error",
      kind: known,
      message: error.message,
      hint: error.hint,
    };
  });
}

/** The offset of a 1-based line and column, the column counted in code points as cfg-psi counts it; clamped. */
export function offset(text: string, lines: Lines, line: number, column: number): number {
  if (line < 1) return 0;
  if (line > lines.starts.length) return text.length;
  const start = lines.starts[line - 1];
  const lineEnd = line < lines.starts.length ? lines.starts[line] : text.length;
  let at = start;
  let remaining = column - 1;
  while (remaining > 0 && at < lineEnd) {
    at += (text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1;
    remaining--;
  }
  return Math.min(at, text.length);
}

/** What to underline for an error at `offset`: the token starting there, or one character, or the end of the line. */
export function range(text: string, tokens: readonly Token[], offset: number): [number, number] {
  if (offset >= text.length) return [text.length, text.length];
  const token = tokenAt(tokens, offset);
  if (token !== undefined && token.start === offset && token.type !== "WHITE_SPACE") return [token.start, token.end];
  const c = text[offset];
  if (c === "\n" || c === "\r") return [offset, offset];
  return [offset, offset + ((text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1)];
}

/** The token holding `offset`. */
export function tokenAt<T extends Token>(tokens: readonly T[], offset: number): T | undefined {
  const i = tokenIndex(tokens, offset);
  return i < 0 ? undefined : tokens[i];
}

/** The index of the token holding `offset`, -1 if none does. */
export function tokenIndex(tokens: readonly Token[], offset: number): number {
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const token = tokens[mid];
    if (offset < token.start) hi = mid - 1;
    else if (offset >= token.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}
