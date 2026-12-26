import { compile, evaluate, formatDiagnostics, initialState } from './core/index.ts'

// Live cards start from their declared state, without Playground's streaming recovery.
export function validateLiveSpec(spec: string): {
  stage: 'compilation' | 'evaluation'
  diagnostics: string
} | null {
  const { program, diagnostics } = compile(spec)
  if (!program) return { stage: 'compilation', diagnostics: formatDiagnostics(diagnostics) }

  const result = evaluate(program, initialState(program), new Map())
  const errors = result.diagnostics.filter((d) => d.severity === 'error')
  return errors.length ? { stage: 'evaluation', diagnostics: formatDiagnostics(errors) } : null
}
