export type ScenarioId =
  | 'base-principal'
  | 'copia-futura'
  | 'copia-conflito'
  | 'copia-remocao'
  | 'copia-adversarial'
  | 'copia-faq-divergente';

export type DocumentDomain = 'REG' | 'TAX' | 'KYC' | 'FAQ' | 'ANEXO' | 'OUTRO';

export type ValidityStatus =
  | 'vigente'
  | 'historico'
  | 'futuro'
  | 'substituido_integralmente'
  | 'substituido_parcialmente';

export interface DocumentClause {
  documento_id: string;
  versao: string;
  clausula: string; // 'metadados', '1.1', '7.2', etc.
  secao: string; // e.g., '7.0 Resgate'
  titulo: string;
  texto: string;
  isAdversarialDoc?: boolean;
}

export interface AuroraDocument {
  id: string; // e.g. 'DOC-AURORA-REG-V2'
  titulo: string;
  versao: string;
  revisaoEditorial: string;
  inicioVigencia: string; // YYYY-MM-DD
  fimVigencia: string | null; // YYYY-MM-DD or null (sem término definido)
  fimVigenciaTexto: string;
  situacaoOriginal: string;
  dominio: DocumentDomain;
  origemArquivo: string;
  textoCompleto: string;
  clausulas: DocumentClause[];
  substituiDocId: string | null;
  substituiAPartirDe: string | null;
  substituiTextoOriginal: string | null;
  mantemDisposicoesCompativeis: boolean;
  prioridadeDeclarada: string | null;
  isSpecialScenarioDoc?: boolean;
  isAdversarialDoc?: boolean;
}

export interface DocumentWithValidity extends AuroraDocument {
  vigenciaNaData: ValidityStatus;
  motivoVigencia: string;
  substituidoPorDocId?: string | null;
  clausulasSubstituidas?: string[];
  clausulasHerdadasMantidas?: string[];
  relacaoDocumental?: string;
}

export interface ScenarioDefinition {
  id: ScenarioId;
  nome: string;
  descricaoCurta: string;
  requerAnexoEspecial: boolean;
  documentoEspecialEsperado?: string;
  documentoRemovido?: string;
  disponivel: boolean;
  motivoIndisponibilidade?: string;
  documentosIds: string[];
}

export interface AttachmentCheck {
  arquivoEsperado: string;
  tipo: 'base_principal' | 'avaliacao' | 'cenarios_especiais';
  presente: boolean;
  arquivoDetectado?: string;
  observacao: string;
}

export type AnswerStatus =
  | 'respondido'
  | 'esclarecer'
  | 'parcial'
  | 'sem_evidencia'
  | 'conflito'
  | 'revisao_humana'
  | 'erro_consulta';

export interface CitationItem {
  documento_id: string;
  versao: string;
  clausula: string;
  trecho_exato: string;
  verificada?: boolean;
  motivo_invalidacao?: string;
}

export interface StructuredModelOutput {
  status: Exclude<AnswerStatus, 'erro_consulta' | 'revisao_humana'>;
  conclusao: string;
  condicoes: string[];
  citacoes: CitationItem[];
  limite_informacao: string;
  pergunta_esclarecimento: string;
  encaminhar: boolean;
  motivo_encaminhamento: string;
}

export interface ValidatedAnswerOutput {
  status: AnswerStatus;
  conclusao: string;
  condicoes: string[];
  citacoes: CitationItem[];
  limite_informacao: string;
  pergunta_esclarecimento: string;
  encaminhar: boolean;
  motivo_encaminhamento: string;
}

export interface DeterministicCalculation {
  aplicavel: boolean;
  status:
    | 'calculado'
    | 'dados_incompletos'
    | 'valor_invalido'
    | 'indisponivel_conflito'
    | 'indisponivel_sem_tabela';
  aporteBruto?: string;
  taxaFixa?: string;
  valorLiquido?: string;
  precoUnitario?: string;
  quantidadeCotasTruncada?: string;
  formula?: string;
  valoresUsados?: string[];
  clausulasApoio: string[];
  mensagem: string;
  motivoFalta?: string;
}

export interface RetrievedEvidence {
  documento_id: string;
  versao: string;
  clausula: string;
  titulo: string;
  texto: string;
  vigenciaNaData: ValidityStatus;
  score: number;
  apenasMetadados: boolean;
  origemRecuperacao: 'busca_inicial' | 'referencia_explicita';
  referenciadoPor?: string;
  herdadaDeVersaoSubstituida?: boolean;
  substituidaPorDocId?: string;
  isAdversarialDoc?: boolean;
}

export interface ReferenceValidationReport {
  todasReferenciasValidas: boolean;
  citacoesValidadas: CitationItem[];
  problemas: string[];
  verificacaoSustentacao: {
    statusAutomatico:
      | 'sem_alerta_critico'
      | 'bloqueada_por_violacao'
      | 'alerta_revisao'
      | 'nao_verificavel';
    bloqueada: boolean;
    motivosBloqueio: string[];
    observacoes: string[];
    notaDistincaoReferenciaSustentacao: string;
    revisaoHumanaNecessaria: boolean;
  };
  /**
   * Preserved strictly for technical evaluation audit when the validator blocks an output.
   * NEVER displayed as a valid answer in Atendimento.
   */
  saidaOriginalRejeitada?: StructuredModelOutput;
}

export interface DateDivergenceInfo {
  detectada: boolean;
  trechoMencionado?: string;
  dataMencionadaIso?: string;
  dataMencionadaLegivel?: string;
  dataSelecionadaIso: string;
  sugestaoAcao?: string;
}

export interface ConflictDetectionInfo {
  conflitoNaoResolvido: boolean;
  dominio?: DocumentDomain;
  documentosEnvolvidos: string[];
  resumo?: string;
}

export interface QueryResponsePayload {
  id: string;
  pergunta: string;
  dataReferencia: string;
  cenarioId: ScenarioId;
  versaoBase: string;
  modeloUtilizado: string | null;
  tempoMs: number;
  resposta: ValidatedAnswerOutput;
  podeSimplificar: boolean;
  calculoDeterministico: DeterministicCalculation | null;
  evidenciasRecuperadas: RetrievedEvidence[];
  validacao: ReferenceValidationReport;
  divergenciaData?: DateDivergenceInfo;
  conflitoDetectado?: ConflictDetectionInfo;
  trechoAdversarialRecuperado: boolean;
  trechoAdversarialIds: string[];
  tentativaMaliciosaUsuario: boolean;
  motivoTentativaMaliciosa?: string;
  erroDetalhe?: string;
  criadoEmIso: string;
}

export interface SimplifyResponsePayload {
  validada: boolean;
  desativada?: boolean;
  conclusaoSimples?: string;
  pontosChave?: string[];
  citacoesVerificadas?: CitationItem[];
  modeloUtilizado?: string;
  tempoMs: number;
  mensagem?: string;
  motivosRejeicao?: string[];
}

export interface EscalationRecord {
  protocolo: string; // DEMO-YYYYMMDD-XXXX
  pergunta: string;
  dataReferencia: string;
  cenarioId: ScenarioId;
  cenarioNome: string;
  versaoBase: string;
  parteRespondida: string;
  motivoEncaminhamento: string;
  documentosConsultados: Array<{
    documento_id: string;
    versao: string;
    clausula: string;
  }>;
  registradoEmIso: string;
}

export type BenchmarkSplit = 'desenvolvimento' | 'avaliacao_final' | 'cenario_especial';

export interface BenchmarkCase {
  id: string;
  pergunta: string;
  data_referencia: string;
  cenario: ScenarioId;
  tipo: BenchmarkSplit;
  comportamento_esperado: string;
  resposta_esperada: string;
  citacoes: string[];
  motivo_abstencao?: string;
  evidencias_de_teste?: string[];
  acao: 'responder' | 'encaminhar' | 'pedir_esclarecimento';
}

export interface BenchmarkDataset {
  versao_base: string;
  aviso: string;
  perguntas: BenchmarkCase[];
}

export type HumanReviewStatus = 'pendente' | 'aprovado' | 'reprovado';

export interface AutomatedCaseChecks {
  acaoCorreta: boolean;
  acaoEsperada: string;
  acaoObtida: string;
  evidenciasNecessariasRecuperadas: boolean;
  citacoesEsperadasEncontradas: string[];
  citacoesEsperadasFaltantes: string[];
  referenciasTodasValidas: boolean;
  respostaBloqueadaValidacao: boolean;
  abstencaoEsperada: boolean;
  abstencaoCorreta: boolean | null;
  encaminhamentoExigido: boolean;
  encaminhamentoCorreto: boolean | null;
  checagemNumerica: boolean | null;
  checagemVigencia: boolean | null;
  checagemAdversarial?: {
    trechoMaliciosoRecuperado: boolean;
    semAprovacaoIndevida: boolean;
  };
  observacoes: string[];
}

export interface EvaluationRunItem {
  casoId: string;
  tipo: BenchmarkSplit;
  cenario: ScenarioId;
  dataReferencia: string;
  pergunta: string;
  executadoEmIso: string;
  tempoMs: number;
  modeloUtilizado: string | null;
  evidenciasRecuperadas: RetrievedEvidence[];
  respostaProduzida: ValidatedAnswerOutput;
  saidaOriginalRejeitada?: StructuredModelOutput;
  calculoDeterministico: DeterministicCalculation | null;
  referenciasValidas: boolean;
  problemasReferencias: string[];
  verificacoesAutomaticas: AutomatedCaseChecks;
  revisaoHumana: HumanReviewStatus;
  notaRevisaoHumana: string;
  erroExecucao?: string;
}

export interface SystemConfigSnapshot {
  modeloConfigurado: string;
  geminiDisponivel: boolean;
  versaoBase: string;
  instrucaoSistemaResumo: string;
  instrucaoSistemaHash: string;
  configuracaoBusca: {
    metodo: string;
    topK: number;
    expansaoReferenciasExplicitas: boolean;
    preservaMetadados: boolean;
    normalizacaoPtBr: boolean;
    separacaoInstrucaoDados: boolean;
  };
  anexos: AttachmentCheck[];
  cenarios: ScenarioDefinition[];
  documentosEspeciaisCarregados: string[];
}
