import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL, lex } from "../src/lexer/lexer.ts";
import { corpus } from "./corpus.ts";

function tokens(text: string): string[] {
  return lex(text)
    .filter((t) => t.type !== "WHITE_SPACE")
    .map((t) => `${t.type}(${text.slice(t.start, t.end)})`);
}

test("fields and values", () => {
  assert.deepEqual(tokens("a: 1\nb := null"), ["KEY(a)", "COLON(:)", "SCALAR(1)", "KEY(b)", "REPLACE(:=)", "NULL(null)"]);
});

test("a dotted key and a dotted value", () => {
  assert.deepEqual(tokens("a.`b.c`.d: x.y"), [
    "KEY(a)",
    "DOT(.)",
    "QUOTED_KEY(`b.c`)",
    "DOT(.)",
    "KEY(d)",
    "COLON(:)",
    "SCALAR(x.y)",
  ]);
});

test("a colon inside a value", () => {
  assert.deepEqual(tokens("url: http://host:8080/a"), ["KEY(url)", "COLON(:)", "SCALAR(http://host:8080/a)"]);
  assert.deepEqual(tokens("a:b"), ["SCALAR(a:b)"]);
});

test("the block form", () => {
  assert.deepEqual(tokens("tls { on: true }"), ["KEY(tls)", "LBRACE({)", "KEY(on)", "COLON(:)", "SCALAR(true)", "RBRACE(})"]);
});

test("substitutions", () => {
  assert.deepEqual(tokens("a: ${b.c[0]}"), ["KEY(a)", "COLON(:)", "SUBSTITUTION(${b.c[0]})"]);
  assert.deepEqual(tokens("a: $b*"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($b)", "STAR(*)"]);
  assert.deepEqual(tokens("u: jdbc:$host/db"), ["KEY(u)", "COLON(:)", "SCALAR(jdbc:$host/db)"]);
  assert.deepEqual(tokens('x: ${h; join(", ")}'), ["KEY(x)", "COLON(:)", 'SUBSTITUTION(${h; join(", ")})']);
});

test("strings", () => {
  assert.deepEqual(tokens("a: \"x \\\" ${y}\"\nb: 'it\\'s'"), [
    "KEY(a)",
    "COLON(:)",
    'STRING("x \\" ${y}")',
    "KEY(b)",
    "COLON(:)",
    "RAW_STRING('it\\'s')",
  ]);
});

test("a text block is one token", () => {
  const text = 'a: """< +\n  x: 1\n  "q" """"\nb: 2';
  assert.deepEqual(tokens(text), [
    "KEY(a)",
    "COLON(:)",
    'TEXT_BLOCK("""< +\n  x: 1\n  "q" """")',
    "KEY(b)",
    "COLON(:)",
    "SCALAR(2)",
  ]);
});

test("comments nest, and stay in scalars", () => {
  assert.deepEqual(tokens("/* a /* b */ c */ u: http://h // x"), [
    "BLOCK_COMMENT(/* a /* b */ c */)",
    "KEY(u)",
    "COLON(:)",
    "SCALAR(http://h)",
    "LINE_COMMENT(// x)",
  ]);
  assert.deepEqual(tokens("/** d */ /**/"), ["DOC_COMMENT(/** d */)", "BLOCK_COMMENT(/**/)"]);
});

test("tags, directives and elements", () => {
  assert.deepEqual(tokens('t: @duration 5s\n#include(file: "x")*\n- -5'), [
    "KEY(t)",
    "COLON(:)",
    "TAG(@duration)",
    "SCALAR(5s)",
    "DIRECTIVE(#include)",
    "LPAREN(()",
    "KEY(file)",
    "COLON(:)",
    'STRING("x")',
    "RPAREN())",
    "STAR(*)",
    "DASH(-)",
    "SCALAR(-5)",
  ]);
});

test("lexing again from the start of any token in the initial state gives the same tokens from there on", () => {
  for (const [name, text] of corpus()) {
    const all = lex(text);
    all.forEach((token, index) => {
      // the state a token starts in is the one the token before it left
      const startState = index === 0 ? INITIAL : all[index - 1].state;
      if (startState !== INITIAL) return;
      assert.deepEqual(lex(text, token.start), all.slice(index), `restart in ${name} at ${token.start}`);
    });
  }
});

test("the tokens cover every character of the corpus", () => {
  for (const [name, text] of corpus()) {
    let at = 0;
    for (const token of lex(text)) {
      assert.equal(token.start, at, `gap in ${name}`);
      assert.ok(token.end > token.start, `empty token in ${name} at ${at}`);
      at = token.end;
    }
    assert.equal(at, text.length, name);
  }
});
