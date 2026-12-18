import {
  directiveName,
  isValue,
  items,
  keyPath,
  ownSecret,
  ownTag,
  textOf,
  valueOf,
} from "../parser/elements.ts";
import { E, isNode, type Node } from "../parser/tree.ts";

export type SymbolKind = "object" | "array" | "property" | "module";

/** A node of the outline: what it shows, where it stands, and what it holds. */
export interface OutlineItem {
  readonly name: string;
  readonly detail: string | undefined;
  readonly kind: SymbolKind;
  readonly start: number;
  readonly end: number;
  /** What to select when the item is picked: a field's key path, or the whole node. */
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly children: readonly OutlineItem[];
}

/**
 * The outline of a source, as psi-idea-plugin's structure view shows it: a field with its key path and a glimpse of its
 * value, a sequence's element, an injection; a field's children are what its map or sequence holds.
 */
export function outline(text: string, root: Node): OutlineItem[] {
  return children(root).map((node) => item(text, node));
}

function item(text: string, node: Node): OutlineItem {
  const path = node.type === E.FIELD ? keyPath(node) : undefined;
  return {
    name: name(text, node),
    detail: node.type === E.FIELD || node.type === E.ELEMENT ? describe(text, node) : undefined,
    kind: kind(node),
    start: node.start,
    end: node.end,
    selectionStart: path?.start ?? node.start,
    selectionEnd: path?.end ?? node.end,
    children: children(node).map((child) => item(text, child)),
  };
}

function firstLine(s: string): string {
  return s.split(/\r\n|\r|\n/, 1)[0];
}

function name(text: string, node: Node): string {
  switch (node.type) {
    case E.FIELD: {
      const path = keyPath(node);
      return path === undefined ? textOf(text, node) : textOf(text, path);
    }
    case E.ELEMENT:
      return "-";
    case E.INJECTION:
      return firstLine(textOf(text, node));
    default:
      // VS Code takes no symbol without a name
      return glimpse(text, node) ?? (node.type === E.SEQUENCE ? "[…]" : "{…}");
  }
}

function kind(node: Node): SymbolKind {
  if (node.type === E.INJECTION) return "module";
  const value = node.type === E.FIELD || node.type === E.ELEMENT ? valueOf(node) : node;
  if (isNode(value, E.MAP)) return "object";
  if (isNode(value, E.SEQUENCE)) return "array";
  return "property";
}

/** What a node holds in the outline: a source's or a map's items, a sequence's elements. */
function children(node: Node): Node[] {
  switch (node.type) {
    case E.FILE:
    case E.MAP:
      return node.children
        .filter((c): c is Node => isNode(c) && (c.type === E.FIELD || c.type === E.INJECTION || c.type === E.SEQUENCE))
        .flatMap((c) => (c.type === E.SEQUENCE ? children(c) : [c]));
    case E.SEQUENCE:
      return items(node).filter((c) =>
        [E.ELEMENT, E.INJECTION, E.MAP, E.SEQUENCE, E.FIELD].includes(c.type as never),
      );
    case E.FIELD:
    case E.ELEMENT: {
      const value = valueOf(node);
      return isNode(value, E.MAP) || isNode(value, E.SEQUENCE) ? children(value) : [];
    }
    default:
      return [];
  }
}

function describe(text: string, node: Node): string | undefined {
  const tag = ownTag(text, node);
  const value = valueOf(node);
  const parts = [
    tag === undefined ? undefined : "@" + tag,
    ownSecret(node) ? "!" : undefined,
    value === undefined ? undefined : glimpse(text, value),
  ];
  const joined = parts.filter((p) => p !== undefined).join(" ");
  return joined === "" ? undefined : joined;
}

/** A value in a few characters: a scalar's first line, `[n]`, a directive's name; none for a map. */
function glimpse(text: string, value: Node): string | undefined {
  if (!isValue(value)) return undefined;
  switch (value.type) {
    case E.SCALAR:
    case E.SUBSTITUTION: {
      const line = firstLine(textOf(text, value));
      return line.length > 40 ? line.slice(0, 39) + "…" : line;
    }
    case E.DIRECTIVE:
      return "#" + directiveName(text, value);
    case E.SEQUENCE:
      return "[" + items(value).length + "]";
    case E.INJECTION:
      return firstLine(textOf(text, value));
    default:
      return undefined;
  }
}

