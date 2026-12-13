# AGENTS.md

Guidance for coding agents working in this repository. Claude Code reads it through `CLAUDE.md`, which imports it;
anything specific to one agent goes in that agent's own file, everything shared goes here.

## What this is

A VS Code extension for Ψ (Psi), the configuration format of [cfg](https://github.com/h8io/cfg), published to the VS
Code Marketplace. The format is defined in cfg, in `design/format.md` (the design notes, with a decision log) and
`docs/psi/` (the user's guide); this repository follows it and never decides it.

It is the sibling of [psi-idea-plugin](https://github.com/h8io/psi-idea-plugin), the IntelliJ plugin, and ports its
lexer, parser and features: a change to how the editor reads Psi is made in both, and the two keep the same names
(`T.KEY`, `E.FIELD`, `PathResolver`, …) so that one can be read against the other.

## Commands

```bash
npm ci
npm test                                   # node --test over test/**/*.test.ts, TypeScript run as is
node --test test/lexer.test.ts             # one file
npm run check                              # tsc, types only
npm run build                              # dist/extension.cjs (desktop) and dist/web/extension.js (web)
npm run package                            # psi-<version>.vsix, minified
```

Node 22.18 or later runs the tests: it strips the types itself, so the sources use erasable syntax only (no `enum`, no
parameter properties) and import each other with `.ts` extensions. The package is an ES module; esbuild bundles it to
CommonJS, which VS Code loads, `.cjs` on the desktop.

The version is `0.0.0` in `package.json` and comes from the tag at a release: pushing `vX.Y.Z` that points at the head
of `main` makes `release.yaml` check both, set the version, test, package and create the GitHub release with the
`.vsix`. A job of its own then publishes that same `.vsix` to the Marketplace, and can be rerun alone. It holds no
secret: the publisher `h8io` trusts GitHub Actions for `h8io/psi-code-plugin` and `release.yaml` (trusted publishing,
set on the Marketplace's management page), and `vsce publish --oidc` trades the job's OIDC token for a key; renaming the
workflow breaks it until the Marketplace is told.

Dependabot (`.github/dependabot.yml`) keeps the npm packages and the workflows' actions up to date with a pull
request each, `@h8io/psi` included. Two stay by hand: `@types/vscode`, which moves with `engines.vscode` (vsce
packages no types newer than the oldest VS Code claimed, and raising `engines` drops the older ones), and the majors
of `@types/node`, since the extension runs on the Node inside VS Code, not on the one CI tests with.

### Checking a change

- `npm run check && npm test && npm run package`, which is what CI runs.
- A change to what the editor shows is tried in an Extension Development Host as well (F5): the tests cover the lexer,
  the parser, the features as data and the TextMate grammar, not how VS Code renders them.
- Report what was checked, and any check that could not be run.

## Architecture

Two parsers, on purpose, as in psi-idea-plugin.

- **The editor's own** (`src/lexer`, `src/parser`) builds the tree that the outline, folding and navigation read, and
  the tokens that semantic highlighting reads. It is lenient: any text gives a tree, and it reports nothing.
- **cfg-psi's**, as the npm package `@h8io/psi` (Scala.js, bundled in), reports the errors: `features/check.ts` calls
  `check(name, text)`, which lexes and parses only, and places each error by its line and column, the column in code
  points. The messages and hints are the loader's, so the editor never disagrees with a program loading the file, and
  a change to the syntax reaches the editor with a new `@h8io/psi`. Never re-implement an error check here. An error
  is read by its `kind` (`UnknownTransformer`, …), never by its message.

Highlighting comes in two layers. Semantic tokens (`features/highlight.ts`) come from the lexer and are exact; the
TextMate grammar (`syntaxes/psi.tmLanguage.json`) colours a file before they arrive and in themes that take none. It
reads a line at a time with regular expressions, so it cannot follow everything the lexer does, but it tells a key from
a value by the same rule, and `grammar.test.ts` holds it to the lexer on the corpus.

### Layout

- **`src/lexer`** — `lex`: tells a key from a value by looking ahead, as cfg-psi's parser-driven lexer decides by
  mode. A multi-line token is one token, and the only state is being inside a dotted key, so lexing can restart at any
  token in state 0. `scan.ts` holds the scanning the lexer and `interpolation.ts` share; `interpolation.ts` finds
  substitutions, their path steps, calls in quotes and escapes inside a token's text; a call's arguments are lexed
  again by `lex`, as outside quotes. Characters are UTF-16 code units, as Java's `char`s are in psi-idea-plugin.
- **`src/parser`** — `parse`, on `Builder`, a small `PsiBuilder` (mark, done, precede, rollback): indentation read as
  format.md §4 says. `tree.ts` is the tree, significant tokens as its leaves; `elements.ts` the accessors that
  psi-idea-plugin's `PsiCfgElements` are.
- **`src/features`** — each feature as a function of the parsed source giving plain data, offsets in UTF-16 code
  units: `check`, `highlight`, `folding`, `structure`, `navigation` (definition and completion), `resolver` (a path
  looked up as merging would, a relative one, `$.x`, from its container found as a path from the root).
- **`src/extension.ts`** — the only file that imports `vscode`: it turns that data into VS Code's types and registers
  the providers. Keep the features free of `vscode`, so that `node --test` runs them.

## Following the format

When cfg changes the syntax:

1. Bump `@h8io/psi`: the errors follow by themselves.
2. Update the lexer and parser where the tree or the colours would be wrong, here and in psi-idea-plugin; they need
   not reject what is invalid. Update the TextMate grammar where it would now disagree.
3. Refresh `test/corpus/` from cfg's `impl/psi/jvm/src/test/resources/examples/` and the sources next to it (its
   `README.md` says how the files are named), and add a test for the new construct.
4. Update `DIRECTIVES` in `features/navigation.ts` if the built-in set changed.

## Conventions

- TypeScript, strict, no runtime dependencies besides what esbuild bundles.
- Tests are `node:test` with `node:assert/strict`, of what a feature gives as data.
