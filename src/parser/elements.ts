import { unquote } from "../lexer/interpolation.ts";
import { T } from "../lexer/tokens.ts";
import { E, isLeaf, isNode, type Child, type Node } from "./tree.ts";

/** Accessors over the tree, after psi-idea-plugin's `PsiCfgElements`. */

const VALUES: ReadonlySet<string> = new Set([E.MAP, E.SEQUENCE, E.SCALAR, E.SUBSTITUTION, E.DIRECTIVE, E.INJECTION]);

/** A node of the tree as written: a map, a sequence, a scalar, a substitution, a directive, an injection. */
export function isValue(child: Child | undefined): child is Node {
  return isNode(child) && VALUES.has(child.type);
}

export function textOf(text: string, child: { start: number; end: number }): string {
  return text.slice(child.start, child.end);
}

/** The fields of a source or a map, those under an injection or a directive left out. */
export function fields(container: Node): Node[] {
  return container.children.filter((c): c is Node => isNode(c, E.FIELD));
}

export function keyPath(field: Node): Node | undefined {
  return field.children.find((c): c is Node => isNode(c, E.KEY_PATH));
}

/** The keys of a field, joined by dots in its key path. */
export function keys(field: Node): Node[] {
  return keyPath(field)?.children.filter((c): c is Node => isNode(c, E.KEY)) ?? [];
}

/** The name a key stands for. */
export function keyName(text: string, key: Node): string {
  return unquote(textOf(text, key));
}

/** `:=`, which replaces rather than merges. */
export function replaces(field: Node): boolean {
  return field.children.some((c) => isLeaf(c, T.REPLACE));
}

/** The value of a field or a `- ` element: after `:` or `:=`, in a block below, or the block of `key { … }`. */
export function valueOf(node: Node): Node | undefined {
  return node.children.find(isValue);
}

/** The tag of a field's or an element's value, written before it or, for a block below, after the `:` or `-`. */
export function ownTag(text: string, node: Node): string | undefined {
  const tag = node.children.find((c) => isLeaf(c, T.TAG));
  return tag === undefined ? undefined : unquote(textOf(text, tag).slice(1));
}

/** Whether a field's or an element's value is marked secret, `!` written before it or after the `:` or `-` of a block below. */
export function ownSecret(node: Node): boolean {
  return node.children.some((c) => isLeaf(c, T.SECRET));
}

/** The tag written right before a value, by name only: `@duration` gives `duration`; a secret's `!` may stand between. */
export function tagBefore(text: string, value: Node): string | undefined {
  const siblings = value.parent?.children ?? [];
  let i = siblings.indexOf(value) - 1;
  if (isLeaf(siblings[i], T.SECRET)) i--;
  const before = siblings[i];
  return isLeaf(before, T.TAG) ? unquote(textOf(text, before).slice(1)) : undefined;
}

/** `{ … }` or `[ … ]` rather than a block opened by indentation. */
export function bracketed(node: Node): boolean {
  const first = node.children[0];
  return isLeaf(first, T.LBRACE) || isLeaf(first, T.LBRACKET);
}

/** The items of a sequence: each `- ` element, or each value between the brackets. */
export function items(sequence: Node): Node[] {
  return sequence.children.filter(
    (c): c is Node => isNode(c) && (VALUES.has(c.type) || c.type === E.FIELD || c.type === E.ELEMENT),
  );
}

/** A directive's name, without its `#`. */
export function directiveName(text: string, directive: Node): string {
  const sign = directive.children[0];
  return sign === undefined ? "" : unquote(textOf(text, sign).slice(1));
}

/** The innermost node holding `offset`, the root if none other does; a node's end counts as in it when `inclusive`. */
export function nodeAt(root: Node, offset: number, inclusive = false): Node {
  let node = root;
  for (;;) {
    const child = node.children.find(
      (c): c is Node => isNode(c) && c.start <= offset && (offset < c.end || (inclusive && offset === c.end)),
    );
    if (child === undefined) return node;
    node = child;
  }
}
