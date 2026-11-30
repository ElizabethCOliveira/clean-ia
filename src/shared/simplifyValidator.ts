import type { SimplifyResponsePayload } from './types.ts';

/**
 * Simplification is intentionally disabled for this demo.
 *
 * Rationale:
 * Lexical checks (word overlap, number preservation) and even a second LLM pass
 * do NOT guarantee semantic equivalence (for example, changing "mediante
 * representação legal formalizada" to "livremente", or "a partir de 30 dias"
 * to "antes de 30 dias"). Original responses are therefore generated directly in
 * plain Brazilian Portuguese and preserved with their verified citations.
 */
export const SIMPLIFY_ENABLED = false;

export const SIMPLIFY_DISABLED_MESSAGE =
  'A simplificação de respostas está temporariamente desativada nesta demonstração. A resposta original em português simples e suas citações foram preservadas.';

export function buildDisabledSimplifyPayload(tempoMs = 0): SimplifyResponsePayload {
  return {
    validada: false,
    desativada: true,
    mensagem: SIMPLIFY_DISABLED_MESSAGE,
    tempoMs,
  };
}
