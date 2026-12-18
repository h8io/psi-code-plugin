/** The tokens of the editor's lexer, as psi-idea-plugin's `PsiCfgTokenTypes` names them. */
export const T = {
  /** A bare key, in a field, a dotted key or a directive's named argument. */
  KEY: "KEY",
  /** A key in backticks. */
  QUOTED_KEY: "QUOTED_KEY",
  /** The `.` of a dotted key. */
  DOT: "DOT",
  COLON: "COLON",
  /** `:=`, the replacing form of `:`. */
  REPLACE: "REPLACE",
  LBRACE: "LBRACE",
  RBRACE: "RBRACE",
  LBRACKET: "LBRACKET",
  RBRACKET: "RBRACKET",
  LPAREN: "LPAREN",
  RPAREN: "RPAREN",
  COMMA: "COMMA",
  /** The `*` that makes a substitution or a directive an injection. */
  STAR: "STAR",
  /** The `- ` of a sequence element. */
  DASH: "DASH",
  /** `@name`, the name included. */
  TAG: "TAG",
  /** `!`, the mark of a secret, before what it marks: a quoted string, a substitution, a call, a block or a sequence. */
  SECRET: "SECRET",
  /** `#name`, the name included; its arguments follow as tokens of their own. */
  DIRECTIVE: "DIRECTIVE",
  /** An unquoted scalar, which may hold substitutions: `jdbc:$host/db`. */
  SCALAR: "SCALAR",
  /** `null` in value position, the one reserved word. */
  NULL: "NULL",
  /** A substitution standing alone as a value: `$a.b`, `$?a`, `$.x`. */
  SUBSTITUTION: "SUBSTITUTION",
  /** `"…"`, one line, with escapes, substitutions `{$…}` and calls `{#…}`. */
  STRING: "STRING",
  /** `'…'`, one line, raw. */
  RAW_STRING: "RAW_STRING",
  /** `"""…"""`, a block, its markers and its closing delimiter included. */
  TEXT_BLOCK: "TEXT_BLOCK",
  /** `'''…'''`, a raw block. */
  RAW_TEXT_BLOCK: "RAW_TEXT_BLOCK",
  LINE_COMMENT: "LINE_COMMENT",
  /** `/* … *\/`, nested ones included. */
  BLOCK_COMMENT: "BLOCK_COMMENT",
  /** `/** … *\/`, reserved for documentation. */
  DOC_COMMENT: "DOC_COMMENT",
  WHITE_SPACE: "WHITE_SPACE",
  BAD_CHARACTER: "BAD_CHARACTER",
} as const;

export type TokenType = (typeof T)[keyof typeof T];

export const COMMENTS: ReadonlySet<TokenType> = new Set([T.LINE_COMMENT, T.BLOCK_COMMENT, T.DOC_COMMENT]);

export const KEYS: ReadonlySet<TokenType> = new Set([T.KEY, T.QUOTED_KEY]);

/** Neither whitespace nor a comment: what the parser reads. */
export function isSignificant(type: TokenType): boolean {
  return type !== T.WHITE_SPACE && !COMMENTS.has(type);
}

/** A token: its type and where it stands, `end` excluded, in UTF-16 code units as a JavaScript string counts. */
export interface Token {
  readonly type: TokenType;
  readonly start: number;
  readonly end: number;
}
