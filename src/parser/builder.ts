import { isSignificant, type Token, type TokenType } from "../lexer/tokens.ts";
import type { Child, Node, NodeType } from "./tree.ts";

/** Where a node starts being built, or where to roll back to. */
export interface Marker {
  readonly index: number;
  readonly pos: number;
}

/**
 * What the parser builds the tree with, after IntelliJ's `PsiBuilder`: it reads the significant tokens, whitespace and
 * comments skipped, and `done` wraps everything read since a marker into a node. Markers nest, as there.
 */
export class Builder {
  readonly text: string;
  private readonly tokens: readonly Token[];
  /** The index in `tokens` of the current token, a significant one, or `tokens.length` at the end. */
  private pos = 0;
  /** What was read and built at the level being built, in order. */
  private readonly items: Child[] = [];

  constructor(text: string, tokens: readonly Token[]) {
    this.text = text;
    this.tokens = tokens;
    this.pos = this.skip(0);
  }

  private skip(from: number): number {
    let i = from;
    while (i < this.tokens.length && !isSignificant(this.tokens[i].type)) i++;
    return i;
  }

  eof(): boolean {
    return this.pos >= this.tokens.length;
  }

  get token(): TokenType | undefined {
    return this.tokens[this.pos]?.type;
  }

  /** Where the current token starts; the text's end at its end. */
  get offset(): number {
    return this.tokens[this.pos]?.start ?? this.text.length;
  }

  advance(): void {
    const token = this.tokens[this.pos];
    if (token === undefined) return;
    this.items.push({ kind: "leaf", type: token.type, start: token.start, end: token.end, parent: undefined });
    this.pos = this.skip(this.pos + 1);
  }

  mark(): Marker {
    return { index: this.items.length, pos: this.pos };
  }

  /** Everything read and built since `marker`, as a node of `type`; an empty node stands where the marker was set. */
  done(marker: Marker, type: NodeType): Node {
    const children = this.items.splice(marker.index);
    const at = this.tokens[marker.pos]?.start ?? this.text.length;
    const node: Node = {
      kind: "node",
      type,
      start: children.length > 0 ? children[0].start : at,
      end: children.length > 0 ? children[children.length - 1].end : at,
      children,
      parent: undefined,
    };
    this.items.push(node);
    return node;
  }

  /** A marker before `node`, the last one built, so that a node built from it holds it. */
  precede(node: Node): Marker {
    return { index: this.items.lastIndexOf(node), pos: this.pos };
  }

  /** Back to where `marker` was set, what was read since unread. */
  rollback(marker: Marker): void {
    this.items.length = marker.index;
    this.pos = marker.pos;
  }

  /**
   * Whether the current token starts its line: a newline outside comments between it and the token before it, or no
   * token before it.
   */
  atLineStart(): boolean {
    for (let i = this.pos - 1; i >= 0; i--) {
      const token = this.tokens[i];
      if (token.type === "WHITE_SPACE") {
        if (this.breaksLine(token)) return true;
      } else if (isSignificant(token.type)) return false;
    }
    return true;
  }

  /** Whether `space`, a whitespace token, holds a newline. */
  private breaksLine(space: Token): boolean {
    return /[\n\r]/.test(this.text.slice(space.start, space.end));
  }

  /**
   * Where the current token's item starts: at the first doc comment before the token on its line, if there is one, and
   * at the token otherwise.
   */
  private itemStart(): number {
    let start = this.offset;
    for (let i = this.pos - 1; i >= 0; i--) {
      const token = this.tokens[i];
      if (token.type === "WHITE_SPACE") {
        if (this.breaksLine(token)) break;
      } else if (token.type === "DOC_COMMENT") start = token.start;
      else if (isSignificant(token.type)) break;
    }
    return start;
  }

  /**
   * The column the current token's item starts at, from 0, in UTF-16 code units: a doc comment on its line is part of
   * the item, any other comment of the indentation.
   */
  column(): number {
    const offset = this.itemStart();
    let p = offset;
    while (p > 0 && this.text[p - 1] !== "\n" && this.text[p - 1] !== "\r") p--;
    return offset - p;
  }

  /** The root, holding everything built; every node's parent set. */
  root(type: NodeType): Node {
    const root = this.done({ index: 0, pos: 0 }, type);
    const root0: Node = { ...root, start: 0, end: this.text.length };
    setParents(root0);
    return root0;
  }
}

function setParents(node: Node): void {
  for (const child of node.children) {
    child.parent = node;
    if (child.kind === "node") setParents(child);
  }
}
