import fs from 'node:fs';
import path from 'node:path';
import { parseSingleAuroraDocument, parseSpecialScenariosMarkdown } from '../shared/docParser.ts';
import type {
  AttachmentCheck,
  AuroraDocument,
  BenchmarkDataset,
} from '../shared/types.ts';

const ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');

const EXPECTED_ATTACHMENTS: Array<{
  prefix: string;
  arquivoEsperado: string;
  tipo: AttachmentCheck['tipo'];
}> = [
  { prefix: 'DOC-AURORA-REG-V1', arquivoEsperado: 'DOC-AURORA-REG-V1.md', tipo: 'base_principal' },
  { prefix: 'DOC-AURORA-REG-V2', arquivoEsperado: 'DOC-AURORA-REG-V2.md', tipo: 'base_principal' },
  { prefix: 'DOC-AURORA-FAQ-V1', arquivoEsperado: 'DOC-AURORA-FAQ-V1.md', tipo: 'base_principal' },
  { prefix: 'DOC-AURORA-KYC-V1', arquivoEsperado: 'DOC-AURORA-KYC-V1.md', tipo: 'base_principal' },
  { prefix: 'DOC-AURORA-TAX-V1', arquivoEsperado: 'DOC-AURORA-TAX-V1.md', tipo: 'base_principal' },
  { prefix: 'perguntas-gabarito', arquivoEsperado: 'perguntas-gabarito.json', tipo: 'avaliacao' },
  { prefix: 'cenarios-especiais', arquivoEsperado: 'cenarios-especiais.md', tipo: 'cenarios_especiais' },
];

export class CorpusStore {
  private baseDocs: AuroraDocument[] = [];
  private specialDocs: AuroraDocument[] = [];
  private specialSourceFile: string | null = null;
  private specialDiscardedSections = 0;
  private benchmark: BenchmarkDataset | null = null;
  private attachmentChecks: AttachmentCheck[] = [];

  constructor() {
    this.loadFromDisk();
  }

  public loadFromDisk(): void {
    this.baseDocs = [];
    this.specialDocs = [];
    this.specialSourceFile = null;
    this.specialDiscardedSections = 0;
    this.benchmark = null;
    this.attachmentChecks = [];

    let filesInDir: string[] = [];
    if (fs.existsSync(ASSETS_DIR)) {
      filesInDir = fs.readdirSync(ASSETS_DIR);
    }

    for (const expected of EXPECTED_ATTACHMENTS) {
      const matchedFile = filesInDir.find((f) =>
        f.toLowerCase().startsWith(expected.prefix.toLowerCase())
      );

      if (!matchedFile) {
        this.attachmentChecks.push({
          arquivoEsperado: expected.arquivoEsperado,
          tipo: expected.tipo,
          presente: false,
          observacao:
            expected.tipo === 'cenarios_especiais'
              ? 'Anexo ausente na pasta de origem. Os cenários especiais dependentes (v3 futura, conflito de taxas, anexo adversarial e FAQ divergente) aguardam importação — nenhum conteúdo foi inventado.'
              : 'Arquivo ausente na pasta de anexos.',
        });
        continue;
      }

      const fullPath = path.resolve(ASSETS_DIR, matchedFile);
      if (!fullPath.startsWith(ASSETS_DIR + path.sep)) {
        continue;
      }

      try {
        const raw = fs.readFileSync(fullPath, 'utf-8');
        if (expected.tipo === 'base_principal') {
          const parsed = parseSingleAuroraDocument(raw, matchedFile, false);
          if (parsed) {
            this.baseDocs.push(parsed);
            this.attachmentChecks.push({
              arquivoEsperado: expected.arquivoEsperado,
              tipo: expected.tipo,
              presente: true,
              arquivoDetectado: matchedFile,
              observacao: `Carregado (${parsed.clausulas.length} blocos/cláusulas preservados).`,
            });
          } else {
            this.attachmentChecks.push({
              arquivoEsperado: expected.arquivoEsperado,
              tipo: expected.tipo,
              presente: false,
              arquivoDetectado: matchedFile,
              observacao: 'Arquivo encontrado, mas não foi possível extrair o identificador documental.',
            });
          }
        } else if (expected.tipo === 'avaliacao') {
          // STRICT ISOLATION: Stored ONLY in this.benchmark, NEVER merged into baseDocs or assistant index!
          const parsedJson = JSON.parse(raw) as BenchmarkDataset;
          this.benchmark = parsedJson;
          this.attachmentChecks.push({
            arquivoEsperado: expected.arquivoEsperado,
            tipo: expected.tipo,
            presente: true,
            arquivoDetectado: matchedFile,
            observacao: `Isolado exclusivamente no módulo Avaliador (${parsedJson.perguntas?.length ?? 0} casos). Nunca entra no índice do assistente.`,
          });
        } else if (expected.tipo === 'cenarios_especiais') {
          const { documentos, secoesDescartadasAvaliador } = parseSpecialScenariosMarkdown(
            raw,
            matchedFile
          );
          this.specialDocs = documentos;
          this.specialSourceFile = matchedFile;
          this.specialDiscardedSections = secoesDescartadasAvaliador;
          this.attachmentChecks.push({
            arquivoEsperado: expected.arquivoEsperado,
            tipo: expected.tipo,
            presente: true,
            arquivoDetectado: matchedFile,
            observacao: `${documentos.length} documentos especiais extraídos (orientações do avaliador descartadas).`,
          });
        }
      } catch (err) {
        this.attachmentChecks.push({
          arquivoEsperado: expected.arquivoEsperado,
          tipo: expected.tipo,
          presente: false,
          arquivoDetectado: matchedFile,
          observacao: `Erro ao ler arquivo: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        });
      }
    }
  }

  /**
   * Loads special scenario documents uploaded by the user via the Base Preparation interface,
   * strictly extracting ONLY delimited documents and discarding evaluator instructions.
   */
  public loadUploadedSpecialMarkdown(
    rawMarkdown: string,
    fileName = 'cenarios-especiais.md'
  ): {
    documentosExtraidos: AuroraDocument[];
    secoesDescartadasAvaliador: number;
  } {
    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'cenarios-especiais.md';
    const { documentos, secoesDescartadasAvaliador } = parseSpecialScenariosMarkdown(
      rawMarkdown,
      safeFileName
    );

    if (documentos.length > 0) {
      // Merge or replace by document id
      const map = new Map<string, AuroraDocument>();
      for (const existing of this.specialDocs) {
        map.set(existing.id, existing);
      }
      for (const doc of documentos) {
        map.set(doc.id, doc);
      }
      this.specialDocs = Array.from(map.values());
      this.specialSourceFile = safeFileName;
      this.specialDiscardedSections = secoesDescartadasAvaliador;

      // Update attachment check status
      this.attachmentChecks = this.attachmentChecks.map((check) =>
        check.tipo === 'cenarios_especiais'
          ? {
              ...check,
              presente: true,
              arquivoDetectado: `${safeFileName} (importado na preparação)`,
              observacao: `${this.specialDocs.length} documento(s) especial(is) extraído(s): ${this.specialDocs.map((d) => d.id).join(', ')}. Orientações do avaliador descartadas.`,
            }
          : check
      );
    }

    return { documentosExtraidos: documentos, secoesDescartadasAvaliador };
  }

  public clearUploadedSpecialDocuments(): void {
    this.loadFromDisk();
  }

  public getBaseDocuments(): AuroraDocument[] {
    return this.baseDocs;
  }

  public getSpecialDocuments(): AuroraDocument[] {
    return this.specialDocs;
  }

  public getAttachmentChecks(): AttachmentCheck[] {
    return this.attachmentChecks;
  }

  public getBaseVersion(): string {
    return this.benchmark?.versao_base || 'aurora-2026-11-29-r1';
  }

  /**
   * EXCLUSIVELY called by the Evaluation module endpoint (/api/eval/benchmark).
   * NEVER called by the assistant query pipeline.
   */
  public getBenchmarkOnlyForEvaluator(): BenchmarkDataset | null {
    return this.benchmark;
  }
}

export const corpusStore = new CorpusStore();
