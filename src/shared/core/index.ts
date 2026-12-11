// The UI spec language: compile once (server and client), then evaluate on
// every state change. Pure TypeScript, no eval, no host globals.
import type { Program } from "./ast.ts";
import { LIMITS } from "./catalog.ts";
import { DiagnosticList } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";
import type { Diagnostic } from "./types.ts";
import { validate } from "./validate.ts";

export type { Program } from "./ast.ts";
export { collectLoads, dataKey, MAX_SNIPPET_LINES, parseDataFile, type DataRequest, type LoadedData } from "./data.ts";
export { evaluate, initialState } from "./evaluate.ts";
export { formMessage } from "./form.ts";
export {
  imageSearches,
  specToMarkdown,
  toMarkdown,
  toMarkdownWithImages,
  type SearchedImage,
} from "./markdown.ts";
export { compileStreaming } from "./streaming.ts";

/** Parses and validates a spec. `program` is null iff there is at least one error. */
export function compile(source: string): { program: Program | null; diagnostics: Diagnostic[] } {
  const diagnostics = new DiagnosticList();
  if (source.length > LIMITS.sourceChars) {
    diagnostics.report(
      { line: 1, column: 1 },
      `the spec has ${source.length} characters; the limit is ${LIMITS.sourceChars}`,
    );
    return { program: null, diagnostics: diagnostics.items };
  }
  const statements = parse(tokenize(source, diagnostics), diagnostics);
  // Validating after syntax errors would mostly report their fallout.
  const program = diagnostics.hasErrors ? null : validate(statements, diagnostics);
  const sorted = [...diagnostics.items].sort((a, b) => a.line - b.line || a.column - b.column);
  return { program: diagnostics.hasErrors ? null : program, diagnostics: sorted };
}

/** One diagnostic per line: `3:5 error: message`. */
export function formatDiagnostics(diagnostics: readonly Diagnostic[]): string {
  return diagnostics.map((d) => `${d.line}:${d.column} ${d.severity}: ${d.message}`).join("\n");
}
