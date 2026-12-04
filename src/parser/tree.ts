import type { TokenType } from "../lexer/tokens.ts";

/** The nodes of the tree, as psi-idea-plugin's `PsiCfgElementTypes` names them. */
export const E = {
  FILE: "FILE",
  /** A field: its key path, `:` or `:=` and a value, or the block form `key { … }`. */
  FIELD: "FIELD",
  /** The keys of a field, joined by dots. */
  KEY_PATH: "KEY_PATH",
  /** One key of a key path, or the name of a directive's argument. */
  KEY: "KEY",
  /** A map: `{ … }`, or fields in a block opened by indentation. */
  MAP: "MAP",
  /** A sequence: `[ … ]`, or `- ` elements in a block opened by indentation. */
  SEQUENCE: "SEQUENCE",
  /** A `- ` element and its value. */
  ELEMENT: "ELEMENT",
  /** A scalar, quoted or not, or `null`. */
  SCALAR: "SCALAR",
  /** A substitution standing as a whole value. */
  SUBSTITUTION: "SUBSTITUTION",
  /** A substitution or a directive marked with `*`. */
  INJECTION: "INJECTION",
  /** `#name`, with its arguments if any. */
  DIRECTIVE: "DIRECTIVE",
  /** A directive's `( … )`. */
  ARGUMENTS: "ARGUMENTS",
  /** One argument: `name: value`, `name { … }` or a value alone. */
  ARGUMENT: "ARGUMENT",
} as const;

export type NodeType = (typeof E)[keyof typeof E];

/** A token in the tree: whitespace and comments are not in it, only in the document's tokens. */
export interface Leaf {
  readonly kind: "leaf";
  readonly type: TokenType;
  readonly start: number;
  readonly end: number;
  parent: Node | undefined;
}

export interface Node {
  readonly kind: "node";
  readonly type: NodeType;
  readonly start: number;
  readonly end: number;
  readonly children: readonly Child[];
  parent: Node | undefined;
}

export type Child = Node | Leaf;

export function isNode(child: Child | undefined, type?: NodeType): child is Node {
  return child !== undefined && child.kind === "node" && (type === undefined || child.type === type);
}

export function isLeaf(child: Child | undefined, type?: TokenType): child is Leaf {
  return child !== undefined && child.kind === "leaf" && (type === undefined || child.type === type);
}

/** Every node under `root`, `root` included, in the order of the text. */
export function* descendants(root: Node): Generator<Node> {
  yield root;
  for (const child of root.children) if (child.kind === "node") yield* descendants(child);
}
