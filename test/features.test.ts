import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../src/features/check.ts";
import { folds } from "../src/features/folding.ts";
import { highlights, type HighlightType } from "../src/features/highlight.ts";
import { Lines } from "../src/features/lines.ts";
import { complete, definition } from "../src/features/navigation.ts";
import { outline, type OutlineItem } from "../src/features/structure.ts";
import { parse } from "../src/parser/parser.ts";

/** The text without its `<caret>`, and where it stood. */
function caret(withCaret: string): [string, number] {
  const offset = withCaret.indexOf("<caret>");
  assert.ok(offset >= 0, "no <caret>");
  return [withCaret.replace("<caret>", ""), offset];
}

function resolvesAt(withCaret: string): string[] {
  const [text, offset] = caret(withCaret);
  const found = definition(parse(text), offset);
  assert.ok(found !== undefined, "no reference at the caret");
  const lines = new Lines(text);
  return found.targets.map((t) => text.slice(t.start, t.end) + "@" + lines.lineOf(t.start));
}

test("a substitution resolves to the keys that define it", () => {
  assert.deepEqual(resolvesAt("server {\n  host: h\n  port: 1\n}\nurl: ${server.p<caret>ort}"), ["port@2"]);
  assert.deepEqual(resolvesAt('server.port: 1\nurl: "x ${ser<caret>ver.port}"'), ["server@0"]);
  // every field that defines a key, as merging joins them
  assert.deepEqual(resolvesAt("a.port: 1\na { port: 2 }\nb: $a.po<caret>rt"), ["port@0", "port@1"]);
  assert.deepEqual(resolvesAt("s:\n  - x: 1\n  - z: 2\n    y: 3\nr: ${s[-1].<caret>y}"), ["y@3"]);
  assert.deepEqual(resolvesAt("a: 1\nb: ${nowh<caret>ere}"), []);
  // the caret at the end of the step, as after typing it
  assert.deepEqual(resolvesAt("a: 1\nb: $a<caret>"), ["a@0"]);
});

test("no reference outside a substitution, nor in a raw string", () => {
  const [text, offset] = caret("a: 1\nb: '${<caret>a}'");
  assert.equal(definition(parse(text), offset), undefined);
  const [text2, offset2] = caret("a: 1\nb: x<caret>y");
  assert.equal(definition(parse(text2), offset2), undefined);
});

function completions(withCaret: string): string[] {
  const [text, offset] = caret(withCaret);
  return complete(parse(text), offset).map((c) => c.insert);
}

test("keys complete in substitutions", () => {
  assert.deepEqual(completions("server {\n  host: h\n  port: 1\n}\nurl: ${server.<caret>}").sort(), ["host", "port"]);
  assert.deepEqual(completions("server {\n  host: h\n}\nurl: ${server.h<caret>}"), ["host"]);
  assert.deepEqual(completions("a: 1\n`b c`: 2\nurl: ${<caret>}").sort(), ["`b c`", "a", "url"]);
  assert.deepEqual(completions("a: 1\nurl: ${?<caret>}").sort(), ["a", "url"]);
  assert.deepEqual(completions("a: 1\nurl: $<caret>").sort(), ["a", "url"]);
  assert.deepEqual(completions('a.b: 1\nurl: "x ${a.<caret>"'), ["b"]);
  assert.deepEqual(completions("s: [{k: 1}]\nurl: ${s[0].<caret>}"), ["k"]);
  // `$` alone is text in a string, and an escaped `\${` too
  assert.deepEqual(completions('a: 1\nurl: "$<caret>"'), []);
  assert.deepEqual(completions('a: 1\nurl: "\\${<caret>}"'), []);
  assert.deepEqual(completions("a: 1\nurl: '${<caret>}'"), []);
});

test("a key completed replaces the whole name under the caret", () => {
  const [text, offset] = caret("host: 1\nurl: ${ho<caret>st}");
  const [c] = complete(parse(text), offset);
  assert.equal(text.slice(c.start, c.end), "host");
});

test("directive names complete after #", () => {
  const [text, offset] = caret("a: #in<caret>");
  const all = complete(parse(text), offset);
  assert.ok(all.some((c) => c.insert === "include"));
  assert.equal(text.slice(all[0].start, all[0].end), "in");
  assert.equal(complete(parse("a: #"), 4).length, 5);
});

test("check places the loader's errors", () => {
  const text = "a: 1\nb:c\n";
  const problems = check("t.psi", text, parse(text).tokens);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].start, 6);
  assert.equal(problems[0].severity, "error");
  assert.ok(problems[0].message.length > 0);
});

test("check counts columns in code points", () => {
  const text = 'a: "\u{1D713}" x\n';
  const problems = check("t.psi", text, parse(text).tokens);
  assert.ok(problems.length > 0);
  assert.equal(problems[0].start, text.indexOf("x"));
});

test("a marker the loader may not know is a warning, once @h8io/psi gives the error's kind", (t) => {
  const text = 'b: """bang\n  x\n  """\n';
  const problems = check("t.psi", text, parse(text).tokens);
  assert.equal(problems.length, 1);
  if (problems[0].kind === undefined) {
    t.skip("@h8io/psi gives no kind yet (h8io/cfg#234)");
    return;
  }
  assert.equal(problems[0].kind, "UnknownMarker");
  assert.equal(problems[0].severity, "warning");
});

test("folding", () => {
  const text = 'a {\n  b: 1\n}\nc:\n  - 1\n  - 2\nd: """\n  x\n  """\n/* x\n */\ne: 1\nf:\n  g: [\n    1\n  ]\n';
  assert.deepEqual(
    folds(parse(text)).map((f) => [f.startLine, f.endLine, f.comment]),
    [
      [0, 1, false], // a { … }, the } in sight
      [3, 5, false], // c: and its elements
      [12, 15, false], // f: and its block
      [13, 14, false], // g: [ … ], the ] in sight
      [6, 7, false], // the block string, its closing delimiter in sight
      [9, 10, true], // the comment
    ],
  );
});

test("outline", () => {
  const text = "server:\n  host: h\n  ports: [80, 443]\n$base*\nlist:\n  - a\n  - k: v";
  const render = (item: OutlineItem, depth: number): string[] => [
    "  ".repeat(depth) + item.name + (item.detail === undefined ? "" : ` (${item.detail})`),
    ...item.children.flatMap((c) => render(c, depth + 1)),
  ];
  const parsed = parse(text);
  assert.deepEqual(
    outline(text, parsed.root).flatMap((i) => render(i, 0)),
    ["server", "  host (h)", "  ports ([2])", "$base*", "list ([2])", "  - (a)", "  -", "    k (v)"],
  );
  const [server] = outline(text, parsed.root);
  assert.equal(server.kind, "object");
  assert.equal(text.slice(server.selectionStart, server.selectionEnd), "server");
});

function painted(text: string): [HighlightType, string][] {
  return highlights(text, parse(text).tokens).map((h) => [h.type, text.slice(h.start, h.end)]);
}

function has(all: [HighlightType, string][], type: HighlightType, s: string) {
  assert.ok(
    all.some(([t, x]) => t === type && x === s),
    `${type} ${JSON.stringify(s)} not in ${JSON.stringify(all)}`,
  );
}

test("what tokens hold is painted", () => {
  const all = painted('a: "x\\t${b.c} y"\nb: """< +\n  z\n  """\n');
  has(all, "psiSubstitution", "${");
  has(all, "variable", "b");
  has(all, "variable", "c");
  has(all, "psiSubstitution", "}");
  has(all, "psiEscape", "\\t");
  has(all, "decorator", "< +");
  has(all, "string", '"x');
  has(all, "property", "a");
  // the dot of a path keeps the editor's colour
  assert.ok(!all.some(([, x]) => x === "."), JSON.stringify(all));
});

test("the formatter and its strings are painted", () => {
  const all = painted('a: ${?h[0]; join(", ")}\nb: "x${h; join("|")}"\n');
  assert.deepEqual(all.slice(2, 10), [
    ["psiSubstitution", "${?"],
    ["variable", "h"],
    ["variable", "[0]"],
    ["psiSubstitution", "; "],
    ["function", "join"],
    ["psiSubstitution", "("],
    ["string", '", "'],
    ["psiSubstitution", ")}"],
  ]);
  has(all.slice(10), "function", "join");
  has(all.slice(10), "string", '"|"');
});

test("spreads, directives, null and keys have their colours", () => {
  const all = painted('a:\n  $defaults*\n  #include(file: "x")*\nb: null\n');
  has(all, "variable", "defaults");
  has(all, "keyword", "#include");
  assert.equal(all.filter(([t, x]) => t === "psiSpread" && x === "*").length, 2);
  has(all, "psiNull", "null");
  has(all, "property", "file");
});

test("highlights come in order and never overlap", () => {
  for (const text of ['a: "x\\${y} ${z; f("\\n")}"', 'b: """< +\n  \\u0041 ${q}\n  """', "c: `k\\`` d"]) {
    let end = 0;
    for (const h of highlights(text, parse(text).tokens)) {
      assert.ok(h.start >= end && h.end > h.start, `${JSON.stringify(text)}: ${h.start}-${h.end}`);
      end = h.end;
    }
  }
});
