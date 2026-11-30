# Ψ (Psi) for VS Code

[![build](https://github.com/h8io/psi-code-plugin/actions/workflows/build.yaml/badge.svg)](https://github.com/h8io/psi-code-plugin/actions/workflows/build.yaml)

A VS Code extension for [Psi](https://cfg.h8.io/psi/), the configuration format of [cfg](https://github.com/h8io/cfg):
files `.psi`, `.ψ` and `.Ψ`. It works in VSCodium and other editors that install from Open VSX too, and on the web
(vscode.dev, github.dev): it needs no Java.

## Features

- Syntax highlighting. Substitutions, escapes and the markers of a block string are coloured inside values, and a key
  is told from a value the way the format tells them: `url: http://host:8080` is one value.
- Syntax errors as cfg-psi itself reports them, with its messages and hints. It is the same parser, compiled to
  JavaScript (`@h8io/psi`).
- Outline, and folding of maps, sequences, blocks opened by indentation, block strings and comments.
- Go to the keys a substitution refers to, `${server.port}` or `$server.port`. Completion of keys in a substitution,
  and of directive names after `#`.
- `//` and nested `/* */` comments, bracket and quote matching.

## What it does not see

- Errors that only directives and substitutions find: an unknown directive, a missing `#include`, a `${…}` that finds
  nothing. The editor checks the syntax alone (`check`), reading no file and running nothing.
- A marker or a formatter that plain `Psi` does not know is a warning, not an error: it may be one the application
  registers on its own loader.
- A substitution is looked up in the file it is written in. What another source, an include, `#prop` or `#env` would
  bring is not found, and a path that finds nothing is not marked.

## Installing

From the VS Code Marketplace or Open VSX, as `h8io.psi`. Or build it (below) and install the `.vsix` with
*Extensions → ⋯ → Install from VSIX…*. It needs VS Code 1.90 or later.

## Building

```bash
npm ci
npm test              # the lexer, the parser, the features, the TextMate grammar
npm run check         # types
npm run package       # psi-<version>.vsix
```

Press F5 in VS Code with this folder open to try it in an Extension Development Host (after `npm run build`).

## License

[Apache License 2.0](LICENSE), as cfg's.
