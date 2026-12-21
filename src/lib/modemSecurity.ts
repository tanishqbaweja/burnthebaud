/**
 * AST allowlist security verifier for untrusted OpenUI Lang 1.0 payloads received over sound waves.
 * Prevents unknown/injected component calls from silently passing into the acoustic receiver renderer.
 */

export const ACOUSTIC_ALLOWED_COMPONENTS = [
  "Deck",
  "Row",
  "Metric",
  "Banner",
  "Bar",
  "Sparkline",
  "Gauge",
  "Checklist",
  "ChirpBtn",
] as const;

const ALLOWED_SET = new Set<string>(ACOUSTIC_ALLOWED_COMPONENTS);
const CALL_RE = /\b([A-Z][A-Za-z0-9_]*)\s*\(/g;
const DIRECTIVE_RE = /@([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
const UNSAFE_LOWER_CALL_RE = /\b(eval|fetch|import|require|setTimeout|setInterval|alert|confirm|prompt)\s*\(/g;

export type AcousticAstAudit = {
  safe: boolean;
  allowedUsed: string[];
  unknownComponents: string[];
  statementCount: number;
};

export function auditAcousticProgram(program: string): AcousticAstAudit {
  const allowed = new Set<string>();
  const unknown = new Set<string>();
  const lines = program
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));

  for (const line of lines) {
    // Strip quoted string literals first so words/URLs/#colors inside labels aren't misread as calls or comments,
    // then strip trailing inline // or # comments (matching OpenUI Lang 1.0 lexer).
    const stripped = line
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
      .replace(/(?:\/\/|#).*$/, "");
    for (const m of stripped.matchAll(DIRECTIVE_RE)) {
      unknown.add(`@${m[1]!}`);
    }
    const withoutDirectives = stripped.replace(DIRECTIVE_RE, "(");
    for (const m of withoutDirectives.matchAll(CALL_RE)) {
      const comp = m[1]!;
      if (ALLOWED_SET.has(comp)) allowed.add(comp);
      else unknown.add(comp);
    }
    for (const m of withoutDirectives.matchAll(UNSAFE_LOWER_CALL_RE)) {
      unknown.add(m[1]!);
    }
  }

  return {
    safe: unknown.size === 0,
    allowedUsed: [...allowed].sort(),
    unknownComponents: [...unknown].sort(),
    statementCount: lines.length,
  };
}
