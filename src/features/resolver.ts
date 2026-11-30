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

  /** The nodes each step of `path` leads to from the root, one list a step. */
  walk(path: readonly PathStep[]): PathNode[][] {
    let nodes: PathNode[] = [this.top];
    const result: PathNode[][] = [];
    for (const step of path) {
      nodes = step.key !== undefined ? this.children(nodes, step.key) : this.index(nodes, step.index);
      result.push(nodes);
    }
    return result;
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
