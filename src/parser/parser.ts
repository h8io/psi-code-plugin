import { lex, type LexedToken } from "../lexer/lexer.ts";
import { T, type TokenType } from "../lexer/tokens.ts";
import { Builder } from "./builder.ts";
import { E, type Node, type NodeType } from "./tree.ts";

/** A source as the editor reads it: its text, every token of it, and the tree. */
export interface Parsed {
  readonly text: string;
  readonly tokens: readonly LexedToken[];
  readonly root: Node;
}

/** Where the items of a block end: at its `}`, at a line starting left of its width, or at the end of the source. */
type Region = { readonly kind: "top" } | { readonly kind: "braced" } | { readonly kind: "indented"; readonly width: number };

const TOP: Region = { kind: "top" };
const BRACED: Region = { kind: "braced" };

/**
 * The parser of the editor, ported from psi-idea-plugin's `PsiCfgParser`: it builds the tree that the outline, folding
 * and navigation read, and reports nothing. Any input gives a tree, what it cannot place left as tokens where they
 * stand; cfg-psi reports the errors.
 *
 * Indentation is read as cfg-psi reads it (format.md §4): at the top level and inside `{…}`, never inside `[…]` or a
 * directive's `(…)`; a `key:` ending its line opens a block of the lines indented deeper, holding fields, `- ` elements
 * or one value; a line starting further left ends it, and a `}` ends every block opened inside its own.
 */
export function parse(text: string): Parsed {
  const tokens = lex(text);
  const b = new Builder(text, tokens);
  new Parsing(b).document();
  return { text, tokens, root: b.root(E.FILE) };
}

const SCALARS: ReadonlySet<TokenType | undefined> = new Set([
  T.SCALAR,
  T.NULL,
  T.STRING,
  T.RAW_STRING,
  T.TEXT_BLOCK,
  T.RAW_TEXT_BLOCK,
]);

class Parsing {
  private readonly b: Builder;

  constructor(b: Builder) {
    this.b = b;
  }

  document(): void {
    this.items(TOP);
    while (!this.b.eof()) this.b.advance();
  }

  /** The current token; a call rather than a property, so that a check of it narrows nothing after an advance. */
  private tok(): TokenType | undefined {
    return this.b.token;
  }

  private isKey(): boolean {
    return this.tok() === T.KEY || this.tok() === T.QUOTED_KEY;
  }

  private closes(): boolean {
    return this.tok() === T.RBRACE || this.tok() === T.RBRACKET || this.tok() === T.RPAREN;
  }

  private ends(region: Region): boolean {
    if (this.b.eof()) return true;
    switch (region.kind) {
      case "top":
        return false;
      case "braced":
        return this.tok() === T.RBRACE;
      case "indented":
        return this.closes() || (this.b.atLineStart() && this.b.column() < region.width);
    }
  }

  /** The fields, injections and other items of a block, up to where `region` ends. */
  private items(region: Region): void {
    while (!this.ends(region)) {
      const before = this.b.offset;
      if (this.tok() === T.COMMA || this.closes()) this.b.advance();
      else if (this.isKey()) this.field();
      else if (this.tok() === T.DASH) this.indentedSequence(this.b.column());
      else if (!this.value()) this.b.advance();
      if (this.b.offset === before && !this.b.eof()) this.b.advance();
    }
  }

  private field(): void {
    const field = this.b.mark();
    const keyColumn = this.b.column();
    this.keyPath();
    if (this.tok() === T.COLON || this.tok() === T.REPLACE) {
      this.b.advance();
      this.fieldValue(keyColumn);
    } else if (this.tok() === T.LBRACE) this.map();
    else if (this.marked()) this.fieldValue(keyColumn);
    this.b.done(field, E.FIELD);
  }

  private keyPath(): void {
    const path = this.b.mark();
    this.key();
    while (this.tok() === T.DOT) {
      this.b.advance();
      if (this.isKey()) this.key();
      else break;
    }
    this.b.done(path, E.KEY_PATH);
  }

  private key(): void {
    const key = this.b.mark();
    this.b.advance();
    this.b.done(key, E.KEY);
  }

  /** A tag or the mark of a secret, written before a value or last on the line of a block's key or `- `. */
  private marked(): boolean {
    return this.tok() === T.TAG || this.tok() === T.SECRET;
  }

  /** What follows a `:`: a tag and a mark, then a value on the same line, or a block indented deeper than the key below it. */
  private fieldValue(keyColumn: number): void {
    while (this.marked() && !this.b.atLineStart()) this.b.advance();
    if (this.b.eof()) return;
    if (this.b.atLineStart()) {
      const column = this.b.column();
      if (column > keyColumn && !this.closes()) this.indentedBlock(column);
    } else this.value();
  }

  /** A block opened by indentation at `width`: `- ` elements, fields, or one value. */
  private indentedBlock(width: number): void {
    if (this.tok() === T.DASH) this.indentedSequence(width);
    else if (this.isKey()) this.indentedMap(width);
    else if (this.isInjection() && this.nextLineContinues(width)) this.indentedMap(width);
    else this.value();
  }

  private indentedMap(width: number): void {
    const map = this.b.mark();
    this.items({ kind: "indented", width });
    this.b.done(map, E.MAP);
  }

  /** Whether the current token is a substitution or a directive followed by `*`, after a mark if any: `!$a*`. */
  private isInjection(): boolean {
    const probe = this.b.mark();
    while (this.marked()) this.b.advance();
    if (this.tok() !== T.SUBSTITUTION && this.tok() !== T.DIRECTIVE) {
      this.b.rollback(probe);
      return false;
    }
    this.b.advance();
    if (this.tok() === T.LPAREN) {
      let depth = 0;
      while (!this.b.eof()) {
        if (this.tok() === T.LPAREN) depth++;
        if (this.tok() === T.RPAREN && --depth === 0) {
          this.b.advance();
          break;
        }
        this.b.advance();
      }
    }
    const star = this.tok() === T.STAR;
    this.b.rollback(probe);
    return star;
  }

  /** Whether, past the current line, another line of the block at `width` follows: two items make a map. */
  private nextLineContinues(width: number): boolean {
    const probe = this.b.mark();
    this.b.advance();
    while (!this.b.eof() && !this.b.atLineStart()) this.b.advance();
    const continues = !this.b.eof() && this.b.column() === width && !this.closes();
    this.b.rollback(probe);
    return continues;
  }

  /** `- ` elements, each starting a line at `width`; the first may stand after another `- `. */
  private indentedSequence(width: number): void {
    const sequence = this.b.mark();
    let first = true;
    while (this.tok() === T.DASH && (first || (this.b.atLineStart() && this.b.column() === width))) {
      this.element();
      first = false;
    }
    this.b.done(sequence, E.SEQUENCE);
  }

  private element(): void {
    const element = this.b.mark();
    const dashColumn = this.b.column();
    this.b.advance();
    while (this.marked() && !this.b.atLineStart()) this.b.advance();
    if (this.b.eof()) {
      // nothing after the dash
    } else if (this.b.atLineStart()) {
      const column = this.b.column();
      if (column > dashColumn && !this.closes()) this.indentedBlock(column);
    } else if (this.tok() === T.DASH) this.indentedSequence(this.b.column());
    else if (this.isKey()) this.indentedMap(this.b.column());
    else this.value();
    this.b.done(element, E.ELEMENT);
  }

  /** A value with its tag and mark; false, nothing consumed but those, if none starts here. */
  private value(): boolean {
    while (this.marked()) this.b.advance();
    const token = this.tok();
    if (token === T.LBRACE) this.map();
    else if (token === T.LBRACKET) this.sequence();
    else if (SCALARS.has(token)) this.leaf(E.SCALAR);
    else if (token === T.SUBSTITUTION) this.injectable(this.leaf(E.SUBSTITUTION));
    else if (token === T.DIRECTIVE) this.injectable(this.directive());
    else if (this.isKey()) this.field();
    else return false;
    return true;
  }

  private leaf(type: NodeType): Node {
    const marker = this.b.mark();
    this.b.advance();
    return this.b.done(marker, type);
  }

  /** A substitution or a directive, which a `*` right after it makes an injection. */
  private injectable(done: Node): void {
    if (this.tok() === T.STAR) {
      const injection = this.b.precede(done);
      this.b.advance();
      this.b.done(injection, E.INJECTION);
    }
  }

  private map(): void {
    const map = this.b.mark();
    this.b.advance();
    this.items(BRACED);
    if (this.tok() === T.RBRACE) this.b.advance();
    this.b.done(map, E.MAP);
  }

  private sequence(): void {
    const sequence = this.b.mark();
    this.b.advance();
    while (!this.b.eof() && this.tok() !== T.RBRACKET && this.tok() !== T.RBRACE && this.tok() !== T.RPAREN) {
      const before = this.b.offset;
      if (this.tok() === T.COMMA || this.tok() === T.DASH) this.b.advance();
      else if (!this.value()) this.b.advance();
      if (this.b.offset === before && !this.b.eof()) this.b.advance();
    }
    if (this.tok() === T.RBRACKET) this.b.advance();
    this.b.done(sequence, E.SEQUENCE);
  }

  private directive(): Node {
    const directive = this.b.mark();
    this.b.advance();
    if (this.tok() === T.LPAREN && !this.b.atLineStart()) this.arguments();
    return this.b.done(directive, E.DIRECTIVE);
  }

  /**
   * A directive's arguments: each `name: value`, `name { … }` or a value alone, a value being anything a field can hold;
   * indentation means nothing here, but inside a `{` an argument opens it does as anywhere.
   */
  private arguments(): void {
    const args = this.b.mark();
    this.b.advance();
    while (!this.b.eof() && this.tok() !== T.RPAREN && this.tok() !== T.RBRACE && this.tok() !== T.RBRACKET) {
      const before = this.b.offset;
      if (this.tok() === T.COMMA || this.tok() === T.DASH) this.b.advance();
      else if (this.isKey()) {
        const argument = this.b.mark();
        this.key();
        if (this.tok() === T.COLON || this.tok() === T.REPLACE) {
          this.b.advance();
          this.value();
        } else if (this.tok() === T.LBRACE) this.map();
        this.b.done(argument, E.ARGUMENT);
      } else {
        const argument = this.b.mark();
        if (this.value()) this.b.done(argument, E.ARGUMENT);
      }
      if (this.b.offset === before && !this.b.eof()) this.b.advance();
    }
    if (this.tok() === T.RPAREN) this.b.advance();
    this.b.done(args, E.ARGUMENTS);
  }
}
