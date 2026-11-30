import * as vscode from "vscode";
import { check, type Problem } from "./features/check.ts";
import { folds } from "./features/folding.ts";
import { highlights, TOKEN_MODIFIERS, TOKEN_TYPES } from "./features/highlight.ts";
import { Lines } from "./features/lines.ts";
import { complete, definition } from "./features/navigation.ts";
import { outline, type OutlineItem, type SymbolKind } from "./features/structure.ts";
import { parse, type Parsed } from "./parser/parser.ts";

const LANGUAGE = "psi";
const SELECTOR: vscode.DocumentSelector = { language: LANGUAGE };

/** How long typing pauses before a document is checked again. */
const CHECK_DELAY_MS = 200;

/** The last parse of each open document, by its URI, kept while its version stays the same. */
const parses = new Map<string, { readonly version: number; readonly parsed: Parsed }>();

function parsed(document: vscode.TextDocument): Parsed {
  const key = document.uri.toString();
  const cached = parses.get(key);
  if (cached !== undefined && cached.version === document.version) return cached.parsed;
  const fresh = parse(document.getText());
  parses.set(key, { version: document.version, parsed: fresh });
  return fresh;
}

function range(document: vscode.TextDocument, start: number, end: number): vscode.Range {
  return new vscode.Range(document.positionAt(start), document.positionAt(end));
}

/** The name cfg-psi gives the source in its errors: the file's name, as psi-idea-plugin gives it. */
function sourceName(document: vscode.TextDocument): string {
  const path = document.uri.path;
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Ψ (Psi)", { log: true });
  const diagnostics = vscode.languages.createDiagnosticCollection(LANGUAGE);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const diagnose = (document: vscode.TextDocument) => {
    if (document.languageId !== LANGUAGE) return;
    let problems: Problem[];
    try {
      const p = parsed(document);
      problems = check(sourceName(document), p.text, p.tokens);
    } catch (e) {
      // a bug of the check must not take the editor with it; it is no error of the source
      log.error(`check failed on ${document.uri.toString()}`, e);
      problems = [];
    }
    diagnostics.set(
      document.uri,
      problems.map((problem) => {
        const message = problem.hint === undefined ? problem.message : problem.message + "\n" + problem.hint;
        const severity =
          problem.severity === "warning" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
        const diagnostic = new vscode.Diagnostic(range(document, problem.start, problem.end), message, severity);
        diagnostic.source = "psi";
        if (problem.kind !== undefined) diagnostic.code = problem.kind;
        return diagnostic;
      }),
    );
  };

  const schedule = (document: vscode.TextDocument) => {
    if (document.languageId !== LANGUAGE) return;
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        diagnose(document);
      }, CHECK_DELAY_MS),
    );
  };

  const forget = (document: vscode.TextDocument) => {
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.delete(key);
    parses.delete(key);
    diagnostics.delete(document.uri);
  };

  const legend = new vscode.SemanticTokensLegend([...TOKEN_TYPES], [...TOKEN_MODIFIERS]);

  context.subscriptions.push(
    log,
    diagnostics,
    { dispose: () => timers.forEach((timer) => clearTimeout(timer)) },
    vscode.workspace.onDidOpenTextDocument(diagnose),
    vscode.workspace.onDidChangeTextDocument((event) => schedule(event.document)),
    vscode.workspace.onDidCloseTextDocument(forget),

    vscode.languages.registerDocumentSemanticTokensProvider(
      SELECTOR,
      {
        provideDocumentSemanticTokens(document) {
          const p = parsed(document);
          const lines = new Lines(p.text);
          const builder = new vscode.SemanticTokensBuilder(legend);
          for (const h of highlights(p.text, p.tokens)) {
            const type = TOKEN_TYPES.indexOf(h.type);
            const modifiers = h.modifiers.reduce((bits, m) => bits | (1 << TOKEN_MODIFIERS.indexOf(m)), 0);
            // a token spans lines in a block string or a comment, and VS Code takes them a line at a time
            for (let line = lines.lineOf(h.start); line < lines.starts.length && lines.starts[line] < h.end; line++) {
              const from = Math.max(h.start, lines.starts[line]);
              const to = Math.min(h.end, lines.lineEnd(p.text, line));
              if (to > from) builder.push(line, from - lines.starts[line], to - from, type, modifiers);
            }
          }
          return builder.build();
        },
      },
      legend,
    ),

    vscode.languages.registerDocumentSymbolProvider(SELECTOR, {
      provideDocumentSymbols(document) {
        const p = parsed(document);
        const symbol = (item: OutlineItem): vscode.DocumentSymbol => {
          const s = new vscode.DocumentSymbol(
            item.name,
            item.detail ?? "",
            SYMBOL_KINDS[item.kind],
            range(document, item.start, item.end),
            range(document, item.selectionStart, item.selectionEnd),
          );
          s.children = item.children.map(symbol);
          return s;
        };
        return outline(p.text, p.root).map(symbol);
      },
    }),

    vscode.languages.registerFoldingRangeProvider(SELECTOR, {
      provideFoldingRanges(document) {
        return folds(parsed(document)).map(
          (fold) =>
            new vscode.FoldingRange(
              fold.startLine,
              fold.endLine,
              fold.comment ? vscode.FoldingRangeKind.Comment : undefined,
            ),
        );
      },
    }),

    vscode.languages.registerDefinitionProvider(SELECTOR, {
      provideDefinition(document, position) {
        const found = definition(parsed(document), document.offsetAt(position));
        if (found === undefined || found.targets.length === 0) return undefined;
        const origin = range(document, found.origin.start, found.origin.end);
        return found.targets.map(
          (target): vscode.LocationLink => ({
            originSelectionRange: origin,
            targetUri: document.uri,
            targetRange: range(document, target.start, target.end),
          }),
        );
      },
    }),

    vscode.languages.registerCompletionItemProvider(
      SELECTOR,
      {
        provideCompletionItems(document, position) {
          return complete(parsed(document), document.offsetAt(position)).map((c) => {
            const item = new vscode.CompletionItem(
              { label: c.label, description: c.detail },
              c.kind === "directive" ? vscode.CompletionItemKind.Keyword : vscode.CompletionItemKind.Property,
            );
            item.insertText = c.insert;
            item.filterText = c.insert;
            item.range = range(document, c.start, c.end);
            return item;
          });
        },
      },
      "#",
      ".",
      "{",
      "$",
      "?",
    ),
  );

  vscode.workspace.textDocuments.forEach(diagnose);
}

export function deactivate(): void {
  parses.clear();
}

const SYMBOL_KINDS: Record<SymbolKind, vscode.SymbolKind> = {
  object: vscode.SymbolKind.Object,
  array: vscode.SymbolKind.Array,
  property: vscode.SymbolKind.Property,
  module: vscode.SymbolKind.Module,
};
