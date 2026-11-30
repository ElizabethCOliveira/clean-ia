import type {
  ConflictDetectionInfo,
  DeterministicCalculation,
  RetrievedEvidence,
  ScenarioId,
  ValidatedAnswerOutput,
} from '../shared/types.ts';

export interface StoredValidatedResponse {
  id: string;
  pergunta: string;
  dataReferencia: string;
  cenarioId: ScenarioId;
  validadaParaSimplificacao: boolean;
  motivoRecusaSimplificacao?: string;
  resposta: ValidatedAnswerOutput;
  evidenciasRecuperadas: RetrievedEvidence[];
  calculoDeterministico: DeterministicCalculation | null;
  conflitoDetectado?: ConflictDetectionInfo;
  criadoEmMs: number;
}

const MAX_ENTRIES = 500;
const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

class ValidatedResponseStore {
  private entries = new Map<string, StoredValidatedResponse>();

  public save(entry: Omit<StoredValidatedResponse, 'criadoEmMs'>): void {
    this.prune();
    if (this.entries.size >= MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    this.entries.set(entry.id, {
      ...entry,
      criadoEmMs: Date.now(),
    });
  }

  public get(id: string): StoredValidatedResponse | null {
    const item = this.entries.get(id);
    if (!item) return null;
    if (Date.now() - item.criadoEmMs > TTL_MS) {
      this.entries.delete(id);
      return null;
    }
    return item;
  }

  public clear(): void {
    this.entries.clear();
  }

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.entries.entries()) {
      if (now - v.criadoEmMs > TTL_MS) {
        this.entries.delete(k);
      }
    }
  }
}

export const validatedResponseStore = new ValidatedResponseStore();
