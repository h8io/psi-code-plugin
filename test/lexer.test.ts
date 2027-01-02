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

/** After a `:` a word followed by `{` is a value, the `{` ordinary in it; where a key may stand it opens a block. */
test("a brace after a word in a value", () => {
  assert.deepEqual(tokens("a: f{1"), ["KEY(a)", "COLON(:)", "SCALAR(f{1)"]);
  assert.deepEqual(tokens("a :=\tf{1"), ["KEY(a)", "REPLACE(:=)", "SCALAR(f{1)"]);
  assert.deepEqual(tokens('a: x{#env(name: "HOME")}.d'), ["KEY(a)", "COLON(:)", 'SCALAR(x{#env(name: "HOME")}.d)']);
  assert.deepEqual(tokens("a { b { c: 1 } }"), [
    "KEY(a)",
    "LBRACE({)",
    "KEY(b)",
    "LBRACE({)",
    "KEY(c)",
    "COLON(:)",
    "SCALAR(1)",
    "RBRACE(})",
    "RBRACE(})",
  ]);
  assert.deepEqual(tokens("a: { b {} }"), ["KEY(a)", "COLON(:)", "LBRACE({)", "KEY(b)", "LBRACE({)", "RBRACE(})", "RBRACE(})"]);
  assert.deepEqual(tokens("- k {}"), ["DASH(-)", "KEY(k)", "LBRACE({)", "RBRACE(})"]);
});

test("substitutions", () => {
  assert.deepEqual(tokens("a: $b.c[0]"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($b.c[0])"]);
  assert.deepEqual(tokens("a: $b*"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($b)", "STAR(*)"]);
  assert.deepEqual(tokens("u: jdbc:$host/db"), ["KEY(u)", "COLON(:)", "SCALAR(jdbc:$host/db)"]);
  assert.deepEqual(tokens("a: $?`odd key`"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($?`odd key`)"]);
});

test("relative paths", () => {
  assert.deepEqual(tokens("a: $.x"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($.x)"]);
  assert.deepEqual(tokens("a: $..[0].y"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($..[0].y)"]);
  assert.deepEqual(tokens("a: $?.x*"), ["KEY(a)", "COLON(:)", "SUBSTITUTION($?.x)", "STAR(*)"]);
  // dots with nothing after them are no path
  assert.deepEqual(tokens("a: $."), ["KEY(a)", "COLON(:)", "SCALAR($.)"]);
});

/** Outside quotes `${`, `{$` and `{#` open nothing: cfg-psi reports them and reads them as text to their `}`. */
test("braces outside quotes are text", () => {
  assert.deepEqual(tokens('a: ${h; join(", ")}'), ["KEY(a)", "COLON(:)", 'SCALAR(${h; join(", ")})']);
  assert.deepEqual(tokens('a: /x{#env(name: "HOME")}.d'), ["KEY(a)", "COLON(:)", 'SCALAR(/x{#env(name: "HOME")}.d)']);
  assert.deepEqual(tokens("a: 5{$h}"), ["KEY(a)", "COLON(:)", "SCALAR(5{$h})"]);
  // at the start of a value a `{` opens a block
  assert.deepEqual(tokens("a: {$b*}"), ["KEY(a)", "COLON(:)", "LBRACE({)", "SUBSTITUTION($b)", "STAR(*)", "RBRACE(})"]);
});

test("calls in quotes", () => {
  // a quote or a brace in a call's arguments closes nothing
  const call = '"<{#prop(name: "p", default: "}\\"")}> {$h; join("}")}"';
  assert.deepEqual(tokens(`a: ${call}`), ["KEY(a)", "COLON(:)", `STRING(${call})`]);
  const nested = '"{#d(x: { y: [1, "{#e(z)}"] })}"';
  assert.deepEqual(tokens(`a: ${nested}`), ["KEY(a)", "COLON(:)", `STRING(${nested})`]);
  // an escaped `\{` opens nothing, and `${` in quotes is text
  assert.deepEqual(tokens('a: "\\{#x ${y}"'), ["KEY(a)", "COLON(:)", 'STRING("\\{#x ${y}")']);
  // a call left open is a `{` and text
  assert.deepEqual(tokens('a: "{#d(" x'), ["KEY(a)", "COLON(:)", 'STRING("{#d(")', "SCALAR(x)"]);
  const block = '"""\n  {#d(x: "}\\"")} z\n  """';
  assert.deepEqual(tokens(`a: ${block}`), ["KEY(a)", "COLON(:)", `TEXT_BLOCK(${block})`]);
});

test("a directive's arguments are values", () => {
  assert.deepEqual(tokens("#env(name: x, default { min: 1 }, $a.b)"), [
    "DIRECTIVE(#env)",
    "LPAREN(()",
    "KEY(name)",
    "COLON(:)",
    "SCALAR(x)",
    "COMMA(,)",
    "KEY(default)",
    "LBRACE({)",
    "KEY(min)",
    "COLON(:)",
    "SCALAR(1)",
    "RBRACE(})",
    "COMMA(,)",
    "SUBSTITUTION($a.b)",
    "RPAREN())",
  ]);
});

test("strings", () => {
  assert.deepEqual(tokens("a: \"x \\\" {$y}\"\nb: 'it\\'s'"), [
    "KEY(a)",
    "COLON(:)",
    'STRING("x \\" {$y}")',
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

test("`!` marks what is not a bare word, after a tag if any; before a bare word, or followed by a space, it is text", () => {
  assert.deepEqual(tokens('p: !"x"'), ["KEY(p)", "COLON(:)", "SECRET(!)", 'STRING("x")']);
  assert.deepEqual(tokens("p: @pg !'x'"), ["KEY(p)", "COLON(:)", "TAG(@pg)", "SECRET(!)", "RAW_STRING('x')"]);
  assert.deepEqual(tokens("p: !$a.b"), ["KEY(p)", "COLON(:)", "SECRET(!)", "SUBSTITUTION($a.b)"]);
  assert.deepEqual(tokens("p: !$?.x"), ["KEY(p)", "COLON(:)", "SECRET(!)", "SUBSTITUTION($?.x)"]);
  assert.deepEqual(tokens("p: !#env(PW)"), ["KEY(p)", "COLON(:)", "SECRET(!)", "DIRECTIVE(#env)", "LPAREN(()", "SCALAR(PW)", "RPAREN())"]);
  assert.deepEqual(tokens("p: ![a]"), ["KEY(p)", "COLON(:)", "SECRET(!)", "LBRACKET([)", "SCALAR(a)", "RBRACKET(])"]);
  assert.deepEqual(tokens("p: !{k: v}"), ["KEY(p)", "COLON(:)", "SECRET(!)", "LBRACE({)", "KEY(k)", "COLON(:)", "SCALAR(v)", "RBRACE(})"]);
  assert.deepEqual(tokens("p: !\n  k: v"), ["KEY(p)", "COLON(:)", "SECRET(!)", "KEY(k)", "COLON(:)", "SCALAR(v)"]);
  assert.deepEqual(tokens("p: !\r\n  k: v"), ["KEY(p)", "COLON(:)", "SECRET(!)", "KEY(k)", "COLON(:)", "SCALAR(v)"]);
  assert.deepEqual(tokens("- !"), ["DASH(-)", "SECRET(!)"]);
  assert.deepEqual(tokens("c { !$a* }"), ["KEY(c)", "LBRACE({)", "SECRET(!)", "SUBSTITUTION($a)", "STAR(*)", "RBRACE(})"]);
  // a second mark and a mark before a tag are cfg-psi's errors, lexed as marks
  assert.deepEqual(tokens('a: !!"x"'), ["KEY(a)", "COLON(:)", "SECRET(!)", "SECRET(!)", 'STRING("x")']);
  assert.deepEqual(tokens('b: !@t "x"'), ["KEY(b)", "COLON(:)", "SECRET(!)", "TAG(@t)", 'STRING("x")']);
  // text
  assert.deepEqual(tokens("n: !hunter2"), ["KEY(n)", "COLON(:)", "SCALAR(!hunter2)"]);
  assert.deepEqual(tokens("n: !$5"), ["KEY(n)", "COLON(:)", "SCALAR(!$5)"]);
  assert.deepEqual(tokens("n: ! x"), ["KEY(n)", "COLON(:)", "SCALAR(!)", "SCALAR(x)"]);
  assert.deepEqual(tokens('n: a!"b"'), ["KEY(n)", "COLON(:)", 'SCALAR(a!"b")']);
});

test("`!` marks the block below past whitespace and comments", () => {
  const marked = (text: string) => tokens(text).includes("SECRET(!)");
  assert.equal(marked("p: ! \n  k: v"), true);
  assert.equal(marked("p: ! // c\n  k: v"), true);
  assert.equal(marked("p: !// c\n  k: v"), true);
  assert.equal(marked("p: ! /* c */ \t/**/ // d\n  k: v"), true);
  assert.equal(marked("p: ! /* a /* b */ c */\n  k: v"), true);
  assert.equal(marked("p: !/* c\n */\n  k: v"), true);
  assert.equal(marked("n: ! /* c */ x"), false);
  assert.equal(marked("n: ! /** d */"), false);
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
