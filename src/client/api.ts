import type {
  BenchmarkDataset,
  ConflictDetectionInfo,
  DocumentWithValidity,
  QueryResponsePayload,
  ScenarioId,
  SystemConfigSnapshot,
} from '../shared/types.js';

export interface SourcesResponse {
  scenarioId: ScenarioId;
  scenarioNome: string;
  referenceDate: string;
  disponivel: boolean;
  motivoIndisponibilidade?: string;
  documentoRemovido: string | null;
  conflitoDetectado: ConflictDetectionInfo;
  documentos: DocumentWithValidity[];
}

export async function fetchSystemStatus(): Promise<SystemConfigSnapshot> {
  const res = await fetch('/api/status');
  if (!res.ok) {
    throw new Error('Falha ao carregar configuração da base.');
  }
  return res.json();
}

export async function fetchScenarioSources(
  scenarioId: ScenarioId,
  referenceDate: string
): Promise<SourcesResponse> {
  const params = new URLSearchParams({
    scenario: scenarioId,
    referenceDate,
  });
  const res = await fetch(`/api/sources?${params.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Falha ao carregar fontes do cenário.');
  }
  return res.json();
}

export async function queryAssistant(params: {
  question: string;
  referenceDate: string;
  scenarioId: ScenarioId;
  confirmSelectedDate?: boolean;
  includeAuditRecord?: boolean;
}): Promise<QueryResponsePayload> {
  const res = await fetch('/api/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => null);
  if (!data || !data.resposta) {
    throw new Error(data?.error || 'Erro inesperado ao consultar os documentos.');
  }
  return data as QueryResponsePayload;
}

export async function uploadSpecialScenariosFile(
  fileName: string,
  content: string
): Promise<{
  ok: boolean;
  documentosExtraidos: Array<{
    id: string;
    titulo: string;
    versao: string;
    inicioVigencia: string;
    clausulasCount: number;
  }>;
  secoesDescartadasAvaliador: number;
}> {
  const res = await fetch('/api/corpus/upload-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, content }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Falha ao importar cenarios-especiais.md.');
  }
  return data;
}

export async function resetSpecialScenarios(): Promise<void> {
  await fetch('/api/corpus/reset-special', { method: 'POST' });
}

/**
 * EXCLUSIVELY called by the Evaluation panel. Never called from Atendimento.
 */
export async function fetchEvaluationBenchmark(): Promise<BenchmarkDataset> {
  const res = await fetch('/api/eval/benchmark');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Falha ao carregar perguntas-gabarito.json.');
  }
  return data as BenchmarkDataset;
}

export function generateDemoProtocol(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `DEMO-${y}${m}${d}-${rand}`;
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
