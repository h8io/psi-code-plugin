import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../src/features/check.ts";
import { folds } from "../src/features/folding.ts";
import { highlights, type HighlightType } from "../src/features/highlight.ts";
import { Lines } from "../src/features/lines.ts";
import { complete, definition } from "../src/features/navigation.ts";
import { outline, type OutlineItem } from "../src/features/structure.ts";
import { parse } from "../src/parser/parser.ts";
import { corpus } from "./corpus.ts";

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
  assert.deepEqual(resolvesAt("server {\n  host: h\n  port: 1\n}\nurl: $server.p<caret>ort"), ["port@2"]);
  assert.deepEqual(resolvesAt('server.port: 1\nurl: "x {$ser<caret>ver.port}"'), ["server@0"]);
  // every field that defines a key, as merging joins them
  assert.deepEqual(resolvesAt("a.port: 1\na { port: 2 }\nb: $a.po<caret>rt"), ["port@0", "port@1"]);
  assert.deepEqual(resolvesAt('s:\n  - x: 1\n  - z: 2\n    y: 3\nr: "{$s[-1].<caret>y}"'), ["y@3"]);
  assert.deepEqual(resolvesAt("a: 1\nb: $nowh<caret>ere"), []);
  // the caret at the end of the step, as after typing it
  assert.deepEqual(resolvesAt("a: 1\nb: $a<caret>"), ["a@0"]);
});

test("a relative path starts where the value stands", () => {
  assert.deepEqual(resolvesAt("a:\n  x: 9\n  b:\n    y: 1\n    z: $.<caret>y\n"), ["y@3"]);
  // each further dot a level up
  assert.deepEqual(resolvesAt("a:\n  x: 9\n  b:\n    y: 1\n    w: $..<caret>x\n"), ["x@1"]);
  // a dotted key is nested blocks: `a.b.c` stands in `a.b`
  assert.deepEqual(resolvesAt('a.x: 1\na.b.c: "{$.<caret>x}"\na.b.x: 2\n'), ["x@2"]);
  // a sequence is the container of its elements, and a block in it of its fields
  assert.deepEqual(resolvesAt("s:\n  host: h\n  hosts: [{ first: $...<caret>host }]\n"), ["host@1"]);
  // a call's arguments stand where the call does
  assert.deepEqual(
    resolvesAt('db {\n  name: n\n  user: #env("{$.pre<caret>fix}_USER", default: $.name)\n  prefix: P\n}'),
    ["prefix@3"],
  );
  assert.deepEqual(resolvesAt("db {\n  name: n\n  user: #env(x, default: $.na<caret>me)\n}"), ["name@1"]);
  // and so do those of a call in quotes
  assert.deepEqual(resolvesAt('db {\n  name: n\n  user: "{#env(x, default: $.na<caret>me)}"\n}'), ["name@1"]);
  // up past the root finds nothing
  assert.deepEqual(resolvesAt("a: $..<caret>a"), []);
});

test("no reference outside a substitution, nor in a raw string", () => {
  const [text, offset] = caret("a: 1\nb: '{$<caret>a}'");
  assert.equal(definition(parse(text), offset), undefined);
  const [text2, offset2] = caret("a: 1\nb: x<caret>y");
  assert.equal(definition(parse(text2), offset2), undefined);
  // braces outside quotes open nothing
  const [text3, offset3] = caret("a: 1\nb: ${<caret>a}");
  assert.equal(definition(parse(text3), offset3), undefined);
});

function completions(withCaret: string): string[] {
  const [text, offset] = caret(withCaret);
  return complete(parse(text), offset).map((c) => c.insert);
}

test("keys complete in substitutions", () => {
  assert.deepEqual(completions("server {\n  host: h\n  port: 1\n}\nurl: $server.<caret>").sort(), ["host", "port"]);
  assert.deepEqual(completions('server {\n  host: h\n}\nurl: "{$server.h<caret>}"'), ["host"]);
  assert.deepEqual(completions('a: 1\n`b c`: 2\nurl: "{$<caret>}"').sort(), ["`b c`", "a", "url"]);
  assert.deepEqual(completions('a: 1\nurl: "{$?<caret>}"').sort(), ["a", "url"]);
  assert.deepEqual(completions("a: 1\nurl: $<caret>").sort(), ["a", "url"]);
  assert.deepEqual(completions("a: 1\nurl: $?<caret>").sort(), ["a", "url"]);
  assert.deepEqual(completions('s: [{k: 1}]\nurl: "{$s[0].<caret>}"'), ["k"]);
  // `$` alone is text in a string, and an escaped `\{$` too, and `${` outside quotes
  assert.deepEqual(completions('a: 1\nurl: "$<caret>"'), []);
  assert.deepEqual(completions('a: 1\nurl: "\\{$<caret>}"'), []);
  assert.deepEqual(completions("a: 1\nurl: '{$<caret>}'"), []);
});

test("keys complete in a relative path, from where it stands", () => {
  assert.deepEqual(completions('server {\n  host: h\n  url: "{$.<caret>}"\n}').sort(), ["host", "url"]);
  assert.deepEqual(completions("a:\n  x: 1\n  b:\n    y: $..<caret>\n").sort(), ["b", "x"]);
  assert.deepEqual(completions("a:\n  x:\n    k: 1\n  y: $.x.<caret>\n"), ["k"]);
  assert.deepEqual(completions('db {\n  name: n\n  user: "{#env(x, default: $.<caret>)}"\n}').sort(), ["name", "user"]);
  // up past the root
  assert.deepEqual(completions("a: $..<caret>"), []);
});

test("a key completed replaces the whole name under the caret", () => {
  const [text, offset] = caret("host: 1\nurl: $ho<caret>st");
  const [c] = complete(parse(text), offset);
  assert.equal(text.slice(c.start, c.end), "host");
});

test("directive names complete after #", () => {
  const [text, offset] = caret("a: #in<caret>");
  const all = complete(parse(text), offset);
  assert.ok(all.some((c) => c.insert === "include"));
  assert.equal(text.slice(all[0].start, all[0].end), "in");
  assert.equal(complete(parse("a: #"), 4).length, 8);
});

test("@h8io/psi 0.10.1's built-ins complete: text, base64 and now", () => {
  const all = complete(parse("a: #"), 4).map((c) => c.insert);
  for (const name of ["text", "base64", "now"]) assert.ok(all.includes(name), name);
});

test("check places the loader's errors", () => {
  const text = "a: 1\nb:c\n";
  const problems = check("t.psi", text, parse(text).tokens);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].start, 6);
  assert.equal(problems[0].severity, "error");
  assert.ok(problems[0].message.length > 0);
});

/** cfg-psi's own example: braces around a substitution or a call outside quotes, each reported where it stands. */
test("check reports braces outside quotes", () => {
  const text = corpus().find(([name]) => name === "brace-errors__source.psi")![1];
  const problems = check("source.psi", text, parse(text).tokens);
  const lines = new Lines(text);
  assert.deepEqual(
    problems.map((p) => lines.lineOf(p.start) + 1),
    [4, 5, 8, 9],
  );
  assert.ok(problems[0].message.includes("'${' outside quotes"), problems[0].message);
});

test("check counts columns in code points", () => {
  const text = 'a: "\u{1D713}" x\n';
  const problems = check("t.psi", text, parse(text).tokens);
  assert.ok(problems.length > 0);
  assert.equal(problems[0].start, text.indexOf("x"));
});

test("a transformer the loader may not know is a warning, a marker that is none of the four an error", () => {
  const text = 'b: """; bang\n  x\n  """\nc: "{$b; bang}"\n';
  const problems = check("t.psi", text, parse(text).tokens);
  assert.deepEqual(
    problems.map((p) => [p.kind, p.severity]),
    [
      ["UnknownTransformer", "warning"],
      ["UnknownTransformer", "warning"],
    ],
  );
  for (const opening of ["|", "bang", "++", "02"]) {
    const block = `b: """${opening}\n  x\n  """\n`;
    assert.deepEqual(
      check("t.psi", block, parse(block).tokens).map((p) => p.severity),
      ["error"],
      opening,
    );
  }
  const clean = 'b: """2+; join(",")\n  x\n  """\n';
  assert.deepEqual(check("t.psi", clean, parse(clean).tokens), []);
});

/** cfg-psi's own example of secrets reads clean, and its errors of the mark are each reported on their line. */
test("check reads secrets", () => {
  for (const name of ["secrets__1-reference.psi", "secrets__2-application.psi"]) {
    const text = corpus().find(([n]) => n === name)![1];
    assert.deepEqual(check(name, text, parse(text).tokens), [], name);
  }
  const text = corpus().find(([name]) => name === "secret-errors__source.psi")![1];
  const problems = check("source.psi", text, parse(text).tokens);
  const lines = new Lines(text);
  assert.deepEqual([...new Set(problems.map((p) => lines.lineOf(p.start) + 1))], [2, 3, 5, 6, 7, 9, 11, 13]);
  for (const secret of ["abc", "hunter2", "'wo'"]) {
    assert.ok(!problems.some((p) => p.message.includes(secret)), secret);
  }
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

test("the outline shows the mark", () => {
  const text = 'pw: @pg !"x"\napi: !\n  key: k\nlist:\n  - !$a';
  const render = (item: OutlineItem, depth: number): string[] => [
    "  ".repeat(depth) + item.name + (item.detail === undefined ? "" : ` (${item.detail})`),
    ...item.children.flatMap((c) => render(c, depth + 1)),
  ];
  assert.deepEqual(
    outline(text, parse(text).root).flatMap((i) => render(i, 0)),
    ['pw (@pg ! "x")', "api (!)", "  key (k)", "list ([1])", "  - (! $a)"],
  );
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
  const all = painted('a: "x\\t{$b.c} y"\nb: """< +\n  z\n  """\n');
  has(all, "psiSubstitution", "{$");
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
  const all = painted('a: "{$?h[0]; join(", ")}"\nb: "x{$h; join("|")}"\n');
  assert.deepEqual(all.slice(3, 11), [
    ["psiSubstitution", "{$?"],
    ["variable", "h"],
    ["variable", "[0]"],
    ["psiSubstitution", "; "],
    ["function", "join"],
    ["psiSubstitution", "("],
    ["string", '", "'],
    ["psiSubstitution", ")}"],
  ]);
  has(all.slice(11), "function", "join");
  has(all.slice(11), "string", '"|"');
});

test("every link of a chain is painted", () => {
  const all = painted('a: "{$h; join(",")~>upper}"\nb: "{#env(X); trim ~> pad(" ")}"\n');
  has(all, "function", "join");
  has(all, "string", '","');
  has(all, "function", "upper");
  has(all, "function", "trim");
  has(all, "function", "pad");
  has(all, "string", '" "');
});

test("a block's markers and formatter are painted", () => {
  const raw = "'".repeat(3);
  const text = `a: """<+; trim ~> pad(";")\n  x\n  """\nb: ${raw}2\n  y\n  ${raw}\nc: """; upper\n  z {$a}\n  """\n`;
  const all = painted(text);
  assert.deepEqual(
    all.filter(([t]) => t !== "property" && t !== "operator" && t !== "string"),
    [
      ["decorator", "<+"],
      ["decorator", "; "],
      ["function", "trim"],
      ["decorator", " ~> "],
      ["function", "pad"],
      ["decorator", "("],
      ["decorator", ")"],
      ["decorator", "2"],
      ["decorator", "; "],
      ["function", "upper"],
      ["psiSubstitution", "{$"],
      ["variable", "a"],
      ["psiSubstitution", "}"],
    ],
  );
  has(all, "string", '";"');
});

test("a relative path is painted", () => {
  const all = painted("a: $..x[0]\n");
  has(all, "psiSubstitution", "$..");
  has(all, "variable", "x");
  has(all, "variable", "[0]");
});

test("a call in quotes is painted", () => {
  const all = painted('a: "x{#env(name: "H}\\"", default: $.d}); join(",")}y \\{#no}"\n');
  has(all, "psiSubstitution", "{");
  has(all, "keyword", "#env");
  has(all, "property", "name");
  has(all, "operator", ":");
  has(all, "string", '"H}');
  has(all, "psiEscape", '\\"');
  has(all, "psiSubstitution", "$.");
  has(all, "variable", "d");
  has(all, "function", "join");
  has(all, "string", '","');
  has(all, "psiEscape", "\\{");
  assert.ok(!all.some(([t, x]) => t === "keyword" && x === "#no"), JSON.stringify(all));
  // punctuation among the arguments keeps the editor's colour, as outside quotes
  assert.ok(!all.some(([, x]) => x === ","), JSON.stringify(all));
  assert.deepEqual(
    all.filter(([, x]) => x.includes("(")),
    [["psiSubstitution", "("]],
  );
});

test("spreads, directives, null and keys have their colours", () => {
  const all = painted('a:\n  $defaults*\n  #include(file: "x")*\nb: null\n');
  has(all, "variable", "defaults");
  has(all, "keyword", "#include");
  assert.equal(all.filter(([t, x]) => t === "psiSpread" && x === "*").length, 2);
  has(all, "psiNull", "null");
  has(all, "property", "file");
});

test("the mark has its colour, and before a bare word it is text", () => {
  const all = painted('a: !"x"\nb: !x');
  has(all, "psiSecret", "!");
  has(all, "psiScalar", "!x");
});

test("highlights come in order and never overlap", () => {
  for (const text of [
    'a: "x\\{$y} {$z; f("\\n")}"',
    'b: """< +\n  \\u0041 {$q} {#d(k: "\\t", [$.a])}\n  """',
    "c: `k\\`` d",
    'e: "{#x({ y: "{#z("\\n")}" }); f("}")}"',
  ]) {
    let end = 0;
    for (const h of highlights(text, parse(text).tokens)) {
      assert.ok(h.start >= end && h.end > h.start, `${JSON.stringify(text)}: ${h.start}-${h.end}`);
      end = h.end;
    }
  }
});
