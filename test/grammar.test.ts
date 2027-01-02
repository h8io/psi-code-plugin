import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import oniguruma from "vscode-oniguruma";
import textmate from "vscode-textmate";
import { lex } from "../src/lexer/lexer.ts";
import { corpus } from "./corpus.ts";

/** The TextMate grammar run by the library VS Code runs it with, Oniguruma included. */
const require = createRequire(import.meta.url);
const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);

const registry = new textmate.Registry({
  onigLib: Promise.resolve({
    createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
    createOnigString: (s: string) => new oniguruma.OnigString(s),
  }),
  loadGrammar: async (scopeName: string) =>
    scopeName === "source.psi"
      ? textmate.parseRawGrammar(
          readFileSync(join(import.meta.dirname, "..", "syntaxes", "psi.tmLanguage.json"), "utf8"),
          "psi.tmLanguage.json",
        )
      : null,
});
const grammar = (await registry.loadGrammar("source.psi"))!;

/**
 * The pieces of `text` with the innermost scope each gets, its `.psi` suffix dropped: neighbours with the same scope
 * joined, a line's whitespace left out unless it is inside one.
 */
function scopes(text: string): [string, string][] {
  const out: [string, string][] = [];
  let stack = textmate.INITIAL;
  for (const line of text.split("\n")) {
    const result = grammar.tokenizeLine(line, stack);
    let last: [string, string] | undefined;
    for (const token of result.tokens) {
      const piece = line.slice(token.startIndex, token.endIndex);
      const scope = token.scopes[token.scopes.length - 1].replace(/\.psi$/, "");
      if (last !== undefined && last[1] === scope) last[0] += piece;
      else if (scope === "source" && piece.trim() === "") last = undefined;
      else out.push((last = [piece, scope]));
    }
    stack = result.ruleStack;
  }
  return out.map(([piece, scope]) => [piece.trim(), scope]);
}

function scopeOf(text: string, piece: string): string {
  const found = scopes(text).find(([p]) => p === piece);
  assert.ok(found !== undefined, `${JSON.stringify(piece)} not a token of ${JSON.stringify(scopes(text))}`);
  return found[1];
}

const KEY = "support.type.property-name";

test("a key is told from a value by what follows it", () => {
  assert.equal(scopeOf("host: example.com", "host"), KEY);
  assert.equal(scopeOf("host: example.com", "example.com"), "string.unquoted");
  assert.equal(scopeOf("url: http://host:8080/a", "http://host:8080/a"), "string.unquoted");
  assert.equal(scopeOf("a:b", "a:b"), "string.unquoted");
  assert.equal(scopeOf("tls { on: true }", "tls"), KEY);
  assert.equal(scopeOf("tls { on: true }", "on"), KEY);
  assert.equal(scopeOf("x := 1", "x"), KEY);
  assert.equal(scopeOf("a:\n", "a"), KEY);
  assert.equal(scopeOf("`b c`: 1", "`b c`"), KEY);
});

test("a dotted key: keys and dots", () => {
  assert.deepEqual(scopes("a.b: x.y").slice(0, 4), [
    ["a", KEY],
    [".", "punctuation.separator.dot"],
    ["b", KEY],
    [":", "punctuation.separator.key-value"],
  ]);
  assert.equal(scopeOf("a.b: x.y", "x.y"), "string.unquoted");
});

test("comments nest, and stay in scalars", () => {
  assert.deepEqual(scopes("/* a /* b */ c */ u: http://h // x"), [
    ["/* a /* b */ c */", "comment.block"],
    ["u", KEY],
    [":", "punctuation.separator.key-value"],
    ["http://h", "string.unquoted"],
    ["// x", "comment.line.double-slash"],
  ]);
});

test("substitutions, in a value and in quotes", () => {
  assert.deepEqual(scopes("a: $b.c[0]").slice(2), [
    ["$", "punctuation.definition.template-expression.begin"],
    ["b", "variable.other"],
    [".", "punctuation.separator.dot"],
    ["c[0]", "variable.other"],
  ]);
  assert.equal(scopeOf("u: jdbc:$host/db", "host"), "variable.other");
  assert.deepEqual(scopes('s: "x {$y} z"').slice(3, 6), [
    ["{$", "punctuation.definition.template-expression.begin"],
    ["y", "variable.other"],
    ["}", "punctuation.definition.template-expression.end"],
  ]);
  // $ alone is text in quotes, ${ too, and \{ escapes the brace
  assert.equal(scopeOf('s: "x $y"', '"x $y"'), "string.quoted.double");
  assert.equal(scopeOf('s: "x ${y}"', '"x ${y}"'), "string.quoted.double");
  assert.equal(scopeOf('s: "\\{$y}"', "\\{"), "constant.character.escape");
  assert.equal(scopeOf("s: '{$y}'", "'{$y}'"), "string.quoted.single");
  // outside quotes braces open nothing
  assert.equal(scopeOf('a: ${h; join(", ")}', '${h; join(", ")}'), "string.unquoted");
  assert.equal(scopeOf("a: 5{$h}", "5{$h}"), "string.unquoted");
});

test("a relative path", () => {
  assert.deepEqual(scopes("a: $..x[0]").slice(2), [
    ["$", "punctuation.definition.template-expression.begin"],
    ["..", "punctuation.separator.dot"],
    ["x[0]", "variable.other"],
  ]);
  assert.equal(scopeOf("a: $.[1]", "[1]"), "variable.other");
});

test("a call in quotes", () => {
  const all = scopes('a: "x{#env(name: "H}", default: $.d); join(",")}y"');
  const at = (piece: string) => all.find(([p]) => p === piece)?.[1];
  assert.equal(at("#env"), "keyword.control.directive", JSON.stringify(all));
  assert.equal(at("name"), KEY, JSON.stringify(all));
  assert.equal(at('"H}"'), "string.quoted.double", JSON.stringify(all));
  assert.equal(at("d"), "variable.other", JSON.stringify(all));
  assert.equal(at("join"), "entity.name.function.formatter", JSON.stringify(all));
  assert.equal(all.at(-1)?.[0], 'y"', JSON.stringify(all));
  assert.equal(all.at(-1)?.[1], "string.quoted.double", JSON.stringify(all));
});

test("after a colon a word before a brace is a value", () => {
  assert.equal(scopeOf("a: f{1", "f{1"), "string.unquoted");
  assert.equal(scopeOf("a: f{1", "a"), KEY);
  assert.equal(scopeOf("a { b { c: 1 } }", "b"), KEY);
  assert.equal(scopeOf("a: { b {} }", "b"), KEY);
});

test("a formatter and its arguments", () => {
  const all = scopes('x: "{$h; join(", ")}"');
  assert.ok(all.some(([p, s]) => p === "join" && s === "entity.name.function.formatter"), JSON.stringify(all));
  assert.ok(all.some(([p, s]) => p === '", "' && s === "string.quoted.double"), JSON.stringify(all));
});

test("every link of a chain", () => {
  const all = scopes('x: "{$h; join(",") ~> upper}"');
  assert.ok(all.some(([p, s]) => p === "join" && s === "entity.name.function.formatter"), JSON.stringify(all));
  assert.ok(all.some(([p, s]) => p === "upper" && s === "entity.name.function.formatter"), JSON.stringify(all));
  assert.ok(all.some(([p, s]) => p === "~>" && s === "punctuation.separator.chain"), JSON.stringify(all));
});

test("a block's formatter, after its markers", () => {
  for (const delimiter of ['"""', "'".repeat(3)]) {
    const all = scopes(`a: ${delimiter}< +; trim ~> pad(" ")\n  x\n  ${delimiter}\nb: 2`);
    const json = JSON.stringify(all);
    assert.ok(all.some(([p, s]) => p === "< +" && s === "storage.type.annotation.marker"), json);
    assert.ok(all.some(([p, s]) => p === ";" && s === "punctuation.separator.formatter"), json);
    assert.ok(all.some(([p, s]) => p === "trim" && s === "entity.name.function.formatter"), json);
    assert.ok(all.some(([p, s]) => p === "pad" && s === "entity.name.function.formatter"), json);
    assert.ok(all.some(([p, s]) => p === '" "' && s === "string.quoted.double"), json);
    assert.equal(all.find(([p]) => p === "b")?.[1], KEY);
  }
});

test("a text block spans lines, its markers apart", () => {
  const all = scopes('a: """< +\n  x: 1\n  "q" """"\nb: 2');
  assert.ok(all.some(([p, s]) => p === "< +" && s === "storage.type.annotation.marker"), JSON.stringify(all));
  assert.ok(all.some(([p, s]) => p.includes("x: 1") && s === "string.quoted.triple"), JSON.stringify(all));
  assert.equal(all.find(([p]) => p === "b")?.[1], KEY);
});

test("tags, directives, spreads, elements and null", () => {
  const text = 't: @duration 5s\n#include(file: "x")*\n- -5\n$base*\nn: null';
  assert.equal(scopeOf(text, "@duration"), "storage.type.annotation");
  assert.equal(scopeOf(text, "#include"), "keyword.control.directive");
  assert.equal(scopeOf(text, "file"), KEY);
  assert.equal(scopeOf(text, "-"), "punctuation.definition.list.begin");
  assert.equal(scopeOf(text, "-5"), "string.unquoted");
  assert.equal(scopes(text).filter(([p, s]) => p === "*" && s === "keyword.operator.spread").length, 2);
  assert.equal(scopeOf(text, "null"), "constant.language.null");
});

test("the mark of a secret, as the lexer tells it", () => {
  const SECRET = "storage.modifier.secret";
  assert.equal(scopeOf('p: !"x"', "!"), SECRET);
  assert.equal(scopeOf('p: !"x"', '"x"'), "string.quoted.double");
  assert.equal(scopeOf("p: @pg !'x'", "!"), SECRET);
  assert.equal(scopeOf("p: !$a.b", "!"), SECRET);
  assert.equal(scopeOf("p: !$.x", "!"), SECRET);
  assert.equal(scopeOf("p: !#env(PW)", "!"), SECRET);
  assert.equal(scopeOf("p: ![a]", "!"), SECRET);
  assert.equal(scopeOf("p: ! // c", "!"), SECRET);
  assert.equal(scopeOf("p: ! /* c */ ", "!"), SECRET);
  assert.equal(scopeOf("p: !{k: v}", "!"), SECRET);
  assert.equal(scopeOf("p: !{k: v}", "k"), KEY);
  assert.equal(scopeOf("p: !", "!"), SECRET);
  assert.equal(scopeOf("- !", "!"), SECRET);
  assert.equal(scopeOf("c { !$a* }", "!"), SECRET);
  assert.deepEqual(scopes('a: !!"x"').slice(2, 3), [["!!", SECRET]]);
  assert.equal(scopeOf("n: !hunter2", "!hunter2"), "string.unquoted");
  assert.equal(scopeOf("n: !$5", "!$5"), "string.unquoted");
  assert.equal(scopeOf("n: ! x", "!"), "string.unquoted");
  assert.equal(scopeOf('n: a!"b"', 'a!"b"'), "string.unquoted");
});

test("on the corpus, the grammar tells keys from values as the lexer does", () => {
  for (const [name, text] of corpus()) {
    // the scope of every character, line by line
    const scopeAt: string[] = [];
    let stack = textmate.INITIAL;
    for (const line of text.split("\n")) {
      const result = grammar.tokenizeLine(line, stack);
      for (const token of result.tokens)
        // an empty line has a token of length 1
        for (let i = token.startIndex; i < Math.min(token.endIndex, line.length); i++) scopeAt.push(token.scopes.join(" "));
      for (let i = Math.min(result.tokens.at(-1)?.endIndex ?? 0, line.length); i < line.length; i++) scopeAt.push("");
      scopeAt.push("\n");
      stack = result.ruleStack;
    }
    for (const token of lex(text)) {
      const scope = scopeAt[token.start];
      if (token.type === "KEY" || token.type === "QUOTED_KEY")
        assert.ok(scope.endsWith(KEY + ".psi") || scope.includes("comment"), `${name}: key ${text.slice(token.start, token.end)} is ${scope}`);
      if (token.type === "SECRET")
        assert.ok(scope.endsWith("storage.modifier.secret.psi"), `${name}: mark at ${token.start} is ${scope}`);
      if (token.type === "SCALAR")
        assert.ok(!scope.endsWith(KEY + ".psi"), `${name}: scalar ${text.slice(token.start, token.end)} is ${scope}`);
    }
  }
});
