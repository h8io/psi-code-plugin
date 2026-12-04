import type { PathStep } from "../lexer/interpolation.ts";
import { fields, items, keyName, keys, valueOf } from "../parser/elements.ts";
import { E, isNode, type Node } from "../parser/tree.ts";

/** Where a path stands: a source or a map, the node at one key of a field's path, or an element of a sequence. */
export type PathNode =
  | { readonly kind: "container"; readonly container: Node }
  | { readonly kind: "atKey"; readonly field: Node; readonly index: number }
  | { readonly kind: "item"; readonly item: Node };

/**
 * Looks a substitution's path up in the source it is written in, as cfg-psi looks it up in the merged tree, after
 * psi-idea-plugin's `PathResolver`: a key in every field that defines it, dotted keys and repeated blocks alike, since
 * they merge. What only merging other sources, an include or resolution would add is not found; a path that finds
 * nothing here is not an error.
 *
 * A relative path, `$.x`, starts at the container the value it is written in stands in, and each further dot goes a
 * level up (format.md §9): that container is found as a path from the root, so that every field defining it is looked
 * in. A directive's arguments stand where the directive stands. A source read by `#include` counts from where it is
 * included, which it does not know: here it counts from its own root, and a path going up past it finds nothing.
 */
export class PathResolver {
  private readonly text: string;
  private readonly root: Node;

  constructor(text: string, root: Node) {
    this.text = text;
    this.root = root;
  }

  /** What a node stands for in the editor: the key that defines it, or the element. */
  target(node: PathNode): Node {
    switch (node.kind) {
      case "container":
        return node.container;
      case "atKey":
        return keys(node.field)[node.index];
      case "item":
        return node.item;
    }
  }

  get top(): PathNode {
    return { kind: "container", container: this.root };
  }

  /** The nodes each step of `path` leads to from `start`, the root unless given, one list a step. */
  walk(path: readonly PathStep[], start: readonly PathNode[] = [this.top]): PathNode[][] {
    let nodes: readonly PathNode[] = start;
    const result: PathNode[][] = [];
    for (const step of path) {
      const next = step.key !== undefined ? this.children(nodes, step.key) : this.index(nodes, step.index);
      result.push(next);
      nodes = next;
    }
    return result;
  }

  /**
   * Where a path written in `value` with `up` dots before it starts: the root for none, the container `value` stands in
   * for one, and one level up for each further dot; undefined where that cannot be told, above the root or in a value
   * that stands in no tree.
   */
  start(value: Node, up: number): PathNode[] | undefined {
    if (up === 0) return [this.top];
    const container = containerPath(this.text, value);
    if (container === undefined || container.length < up - 1) return undefined;
    const path = container.slice(0, container.length - (up - 1));
    return path.length === 0 ? [this.top] : this.walk(path)[path.length - 1];
  }

  /** The keys found under `nodes`, each name once, with the first key that defines it: for completion. */
  keys(nodes: readonly PathNode[]): [string, Node][] {
    const found = new Map<string, Node>();
    const add = (name: string, key: Node) => {
      if (!found.has(name)) found.set(name, key);
    };
    const visit = (node: PathNode | undefined): void => {
      if (node === undefined) return;
      if (node.kind === "container") {
        for (const f of fields(node.container)) {
          const first = keys(f)[0];
          if (first !== undefined) add(keyName(this.text, first), first);
        }
      } else if (node.kind === "atKey" && node.index < keys(node.field).length - 1) {
        const key = keys(node.field)[node.index + 1];
        add(keyName(this.text, key), key);
      } else visit(this.asContainer(node));
    };
    nodes.forEach(visit);
    return [...found];
  }

  private children(nodes: readonly PathNode[], key: string): PathNode[] {
    return nodes.flatMap((node): PathNode[] => {
      if (node.kind === "container") {
        return fields(node.container)
          .filter((f) => {
            const first = keys(f)[0];
            return first !== undefined && keyName(this.text, first) === key;
          })
          .map((field) => ({ kind: "atKey", field, index: 0 }));
      }
      if (node.kind === "atKey") {
        const ks = keys(node.field);
        if (node.index < ks.length - 1)
          return keyName(this.text, ks[node.index + 1]) === key
            ? [{ kind: "atKey", field: node.field, index: node.index + 1 }]
            : [];
      }
      const container = this.asContainer(node);
      return container === undefined ? [] : this.children([container], key);
    });
  }

  private index(nodes: readonly PathNode[], index: number | undefined): PathNode[] {
    if (index === undefined) return [];
    return nodes.flatMap((node): PathNode[] => {
      const sequence = this.value(node);
      if (!isNode(sequence, E.SEQUENCE)) return [];
      const all = items(sequence);
      const item = all[index >= 0 ? index : all.length + index];
      return item === undefined ? [] : [{ kind: "item", item }];
    });
  }

  /** The value a node stands for, if written in this source. */
  private value(node: PathNode): Node | undefined {
    switch (node.kind) {
      case "container":
        return node.container;
      case "atKey":
        return node.index === keys(node.field).length - 1 ? valueOf(node.field) : undefined;
      case "item":
        return node.item.type === E.ELEMENT ? valueOf(node.item) : node.item;
    }
  }

  private asContainer(node: PathNode): PathNode | undefined {
    const value = this.value(node);
    return isNode(value, E.MAP) ? { kind: "container", container: value } : undefined;
  }
}

const NOWHERE = { start: 0, end: 0 };

function keyStep(text: string, key: Node): PathStep {
  return { range: NOWHERE, key: keyName(text, key), index: undefined };
}

function indexStep(index: number): PathStep {
  return { range: NOWHERE, key: undefined, index };
}

/** The path from the root of the node `value` is, as written: a field's value, or an element of a sequence. */
function nodePath(text: string, value: Node): PathStep[] | undefined {
  const parent = value.parent;
  if (parent === undefined) return undefined;
  switch (parent.type) {
    case E.INJECTION:
    case E.ELEMENT:
      return nodePath(text, parent);
    case E.FIELD:
      return containerPath(text, parent)?.concat(keys(parent).map((k) => keyStep(text, k)));
    case E.SEQUENCE:
      return nodePath(text, parent)?.concat(indexStep(items(parent).indexOf(value)));
    default:
      return undefined;
  }
}

/** The path from the root of the container `node` stands in: a field's block, or a sequence. */
function containerPath(text: string, node: Node): PathStep[] | undefined {
  const parent = node.parent;
  if (parent === undefined) return undefined;
  switch (parent.type) {
    case E.FILE:
      return [];
    case E.INJECTION:
      return containerPath(text, parent);
    case E.FIELD:
      return containerPath(text, parent)?.concat(keys(parent).slice(0, -1).map((k) => keyStep(text, k)));
    case E.ELEMENT:
      return parent.parent === undefined ? undefined : nodePath(text, parent.parent);
    // a field among elements is a block of its own
    case E.SEQUENCE:
      return node.type === E.FIELD
        ? nodePath(text, parent)?.concat(indexStep(items(parent).indexOf(node)))
        : nodePath(text, parent);
    case E.MAP:
      return nodePath(text, parent);
    // an argument stands where its directive does
    case E.ARGUMENT: {
      let d: Node | undefined = parent.parent;
      while (d !== undefined && d.type !== E.DIRECTIVE) d = d.parent;
      return d === undefined ? undefined : containerPath(text, d);
    }
    default:
      return undefined;
  }
}
