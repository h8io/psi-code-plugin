import assert from "node:assert/strict";
import { test } from "node:test";
import { bracketed, keyPath, ownSecret, ownTag, replaces, tagBefore, textOf, valueOf } from "../src/parser/elements.ts";
import { parse } from "../src/parser/parser.ts";
import { descendants, E, type Child, type Node } from "../src/parser/tree.ts";
import { corpus } from "./corpus.ts";

/** The tree as psi-idea-plugin's ParserTest prints it. */
function outline(text: string): string {
  const out: string[] = [];
  const walk = (node: Node, depth: number) => {
    let line: string | undefined;
    switch (node.type) {
      case E.FIELD: {
        const path = keyPath(node);
        const tag = ownTag(text, node);
        line =
          "field " +
          (path === undefined ? "" : textOf(text, path)) +
          (replaces(node) ? " :=" : "") +
          (tag === undefined ? "" : " @" + tag) +
          (ownSecret(node) ? " !" : "");
        break;
      }
      case E.MAP:
        line = bracketed(node) ? "{map}" : "map";
        break;
      case E.SEQUENCE:
        line = bracketed(node) ? "[seq]" : "seq";
        break;
      case E.ELEMENT: {
        const tag = ownTag(text, node);
        line = "-" + (tag === undefined ? "" : " @" + tag) + (ownSecret(node) ? " !" : "");
        break;
      }
      case E.SCALAR:
        line = "scalar " + textOf(text, node).split("\n")[0];
        break;
      case E.INJECTION:
        line = "inject " + textOf(text, node);
        break;
    }
    const next = line === undefined ? depth : depth + 1;
    if (line !== undefined) out.push("  ".repeat(depth) + line);
    if (node.type !== E.INJECTION) for (const child of node.children) if (child.kind === "node") walk(child, next);
  };
  walk(parse(text).root, 0);
  return out.join("\n");
}

function dedent(s: string): string {
  const lines = s.replace(/^\n/, "").replace(/\n\s*$/, "").split("\n");
  const indent = Math.min(...lines.filter((l) => l.trim() !== "").map((l) => l.match(/^ */)![0].length));
  return lines.map((l) => l.slice(indent)).join("\n");
}

test("braced and indented", () => {
  const text = dedent(`
    server:
      host: example.com
      ports:
        - 80
        - 443
      tls { enabled: true, protocols: [TLSv1.3] }
    a.b := @t x
  `);
  assert.equal(
    outline(text),
    dedent(`
      field server
        map
          field host
            scalar example.com
          field ports
            seq
              -
                scalar 80
              -
                scalar 443
          field tls
            {map}
              field enabled
                scalar true
              field protocols
                [seq]
                  scalar TLSv1.3
      field a.b := @t
        scalar x
    `),
  );
});

test("maps as elements", () => {
  const text = dedent(`
    servers:
      - host: a
        port: 1
      - host: b
    top: 1
  `);
  assert.equal(
    outline(text),
    dedent(`
      field servers
        seq
          -
            map
              field host
                scalar a
              field port
                scalar 1
          -
            map
              field host
                scalar b
      field top
        scalar 1
    `),
  );
});

test("injections and directives", () => {
  assert.equal(
    outline('#include(file: "x")*\nb { $a*, x: 3 }\nc: [$d*, e]'),
    dedent(`
      inject #include(file: "x")*
      field b
        {map}
          inject $a*
          field x
            scalar 3
      field c
        [seq]
          inject $d*
          scalar e
    `),
  );
});

test("a directive's arguments are values", () => {
  const text = 'a: #env(name: x, default { min: 1 }, [1, $b], #e(y), opts: { k: "{$.v}" })';
  assert.equal(
    outline(text),
    dedent(`
      field a
        scalar x
        {map}
          field min
            scalar 1
        [seq]
          scalar 1
        scalar y
        {map}
          field k
            scalar "{$.v}"
    `),
  );
  const directive = [...descendants(parse(text).root)].find((n) => n.type === E.DIRECTIVE)!;
  const args = directive.children
    .find((c): c is Node => c.kind === "node" && c.type === E.ARGUMENTS)!
    .children.filter((c): c is Node => c.kind === "node" && c.type === E.ARGUMENT);
  assert.deepEqual(
    args.map((a) => {
      const key = a.children.find((c): c is Node => c.kind === "node" && c.type === E.KEY);
      return key === undefined ? null : textOf(text, key);
    }),
    ["name", "default", null, null, "opts"],
  );
  assert.deepEqual(
    args.map((a) => valueOf(a)?.type),
    [E.SCALAR, E.MAP, E.SEQUENCE, E.DIRECTIVE, E.MAP],
  );
});

test("`!` stands where a tag does: before a value, last on the line of a block's key or `- `, before an injection", () => {
  const text = dedent(`
    db.password: @pg !"x"
    api: !
      key: k
      hosts: [a, b]
    list:
      - !
        k: v
      - !$a
    c { !$d*, e: 1 }
    n: !hunter2
  `);
  assert.equal(
    outline(text),
    dedent(`
      field db.password @pg !
        scalar "x"
      field api !
        map
          field key
            scalar k
          field hosts
            [seq]
              scalar a
              scalar b
      field list
        seq
          - !
            map
              field k
                scalar v
          - !
      field c
        {map}
          inject $d*
          field e
            scalar 1
      field n
        scalar !hunter2
    `),
  );
  const scalar = [...descendants(parse(text).root)].find((n) => n.type === E.SCALAR)!;
  assert.equal(tagBefore(text, scalar), "pg");
});

test("a marked injection opens a block as an unmarked one does", () => {
  assert.equal(
    outline("a:\n  !$x*\n  b: 1"),
    dedent(`
      field a
        map
          inject $x*
          field b
            scalar 1
    `),
  );
});

test("a brace closes the blocks indented inside it", () => {
  assert.equal(
    outline("a {\n  b:\n    c: 1 }\nd: 2"),
    dedent(`
      field a
        {map}
          field b
            map
              field c
                scalar 1
      field d
        scalar 2
    `),
  );
});

test("a `!` marks the block below past a comment", () => {
  assert.equal(outline("api: ! // c\n  k: v\nz: 1"), "field api !\n  map\n    field k\n      scalar v\nfield z\n  scalar 1");
});

// a line that starts with a doc comment starts where the comment does; any other comment is indentation
test("a doc comment starts its line", () => {
  const sources: [string, string][] = [
    [
      "a:\n  /** d */ b: 1\n  c: 2",
      "field a\n  map\n    field b\n      scalar 1\n    field c\n      scalar 2",
    ],
    [
      "a:\n  /** d\n  e */ b: 1\n  c: 2",
      "field a\n  map\n    field b\n      scalar 1\n    field c\n      scalar 2",
    ],
    [
      "a:\n  x: 1\n/** d */ b: 2",
      "field a\n  map\n    field x\n      scalar 1\nfield b\n  scalar 2",
    ],
    [
      "/** d */ a:\n  b: 1",
      "field a\n  map\n    field b\n      scalar 1",
    ],
    [
      "a:\n/** d */ b: 1",
      "field a\nfield b\n  scalar 1",
    ],
    [
      "a:\n  b:\n  /** d */ c: 1",
      "field a\n  map\n    field b\n    field c\n      scalar 1",
    ],
    [
      "a:\n  - /** d */ b: 1\n    c: 2",
      "field a\n  seq\n    -\n      map\n        field b\n          scalar 1\n        field c\n          scalar 2",
    ],
    [
      "a:\n  /* c */ /** d */ b: 1\n          c: 2",
      "field a\n  map\n    field b\n      scalar 1\n    field c\n      scalar 2",
    ],
    [
      "a:\n      /** d */\n  b: 1\n  c: 2",
      "field a\n  map\n    field b\n      scalar 1\n    field c\n      scalar 2",
    ],
    [
      "a:\n  /* c */ b: 1\n          c: 2",
      "field a\n  map\n    field b\n      scalar 1\n    field c\n      scalar 2",
    ],
  ];
  for (const [source, tree] of sources) assert.equal(outline(source), tree, source);
});

/** Every significant token of the text, once, in order, from the tree's leaves. */
function leaves(node: Node): Child[] {
  return node.children.flatMap((c) => (c.kind === "node" ? leaves(c) : [c]));
}

function checkWhole(name: string, text: string) {
  const parsed = parse(text);
  const significant = parsed.tokens.filter((t) => t.type !== "WHITE_SPACE" && !t.type.endsWith("COMMENT"));
  assert.deepEqual(
    leaves(parsed.root).map((l) => [l.type, l.start, l.end]),
    significant.map((t) => [t.type, t.start, t.end]),
    name,
  );
  assert.equal(parsed.root.start, 0, name);
  assert.equal(parsed.root.end, text.length, name);
}

test("every source of the corpus gives a tree holding all of its tokens", () => {
  for (const [name, text] of corpus()) checkWhole(name, text);
});

test("broken input still parses", () => {
  for (const text of ["a:", "{", "}", "]", "a: [", "a: {b: ", "#x(", "- ", "a:\n  - x\n b: 1", '"""\nabc', "`a", ""]) {
    checkWhole(JSON.stringify(text), text);
  }
});
