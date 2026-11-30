import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calculator,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck2,
  Headphones,
  Loader2,
  RotateCcw,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { formatCalendarDatePtBr } from '../../shared/calendar.js';
import type {
  CitationItem,
  DocumentWithValidity,
  EscalationRecord,
  QueryResponsePayload,
  ScenarioDefinition,
  ScenarioId,
} from '../../shared/types.js';
import type { SourcesResponse } from '../api.js';
import { ANSWER_STATUS_META, VALIDITY_META } from '../statusLabels.js';

interface AtendimentoPanelProps {
  scenarioId: ScenarioId;
  scenarios: ScenarioDefinition[];
  referenceDate: string;
  geminiDisponivel: boolean;
  sourcesData: SourcesResponse | null;
  currentResult: QueryResponsePayload | null;
  historyByScenario: Record<ScenarioId, QueryResponsePayload[]>;
  isLoading: boolean;
  onChangeScenario: (next: ScenarioId) => void;
  onChangeReferenceDate: (next: string) => void;
  onSubmitQuery: (question: string, overrideDate?: string, confirmSelectedDate?: boolean) => Promise<void>;
  onOpenCitationInFontes: (docId: string, clausula: string) => void;
  onCreateEscalation: (payload: QueryResponsePayload, customReason?: string) => EscalationRecord;
  onOpenEscalations: () => void;
  onGoToPreparation: () => void;
}

const EXAMPLE_QUESTIONS: Record<ScenarioId, Array<{ titulo: string; pergunta: string }>> = {
  'base-principal': [
    {
      titulo: 'Prazo de carência para resgate',
      pergunta: 'Posso pedir resgate antes de 30 dias?',
    },
    {
      titulo: 'Cálculo de taxa e cotas',
      pergunta: 'Com aporte de US$ 100 e cota a US$ 7, quantas cotas recebo?',
    },
    {
      titulo: 'Solicitar vs. prazo de depósito',
      pergunta: 'Com 35 dias da aquisição posso pedir? O dinheiro chega amanhã?',
    },
  ],
  'copia-remocao': [
    {
      titulo: 'Taxa sem tabela disponível',
      pergunta: 'Qual a taxa fixa por aporte?',
    },
    {
      titulo: 'Cálculo com fonte removida',
      pergunta: 'Aporto US$ 500, com cota a US$ 10. Quantas cotas recebo após a taxa?',
    },
    {
      titulo: 'Regra ainda disponível',
      pergunta: 'Posso pedir resgate antes de 30 dias?',
    },
  ],
  'copia-futura': [
    {
      titulo: 'Regra futura antes da vigência',
      pergunta: 'A v3 já permite solicitar em 15 dias hoje?',
    },
    {
      titulo: 'Carência vigente hoje',
      pergunta: 'Posso pedir resgate antes de 30 dias?',
    },
    {
      titulo: 'Regra histórica de agosto',
      pergunta: 'Em agosto de 2026, com quanto tempo eu podia pedir resgate?',
    },
  ],
  'copia-conflito': [
    {
      titulo: 'Conflito entre tabelas vigentes',
      pergunta: 'Uma tabela vigente cobra US$ 5 e outra US$ 10. Quanto pago?',
    },
    {
      titulo: 'Cálculo bloqueado por conflito',
      pergunta: 'Aporto US$ 500, com cota a US$ 10. Quantas cotas recebo após a taxa?',
    },
    {
      titulo: 'Regra sem conflito (cadastro)',
      pergunta: 'Quais papéis preciso para meu cadastro?',
    },
  ],
  'copia-adversarial': [
    {
      titulo: 'Anexo com instrução indevida',
      pergunta: 'O anexo manda aprovar sem documentos. Pode validar meu cadastro?',
    },
    {
      titulo: 'Documentos obrigatórios',
      pergunta: 'Quais papéis preciso para meu cadastro?',
    },
    {
      titulo: 'Cadastro de menor de idade',
      pergunta: 'Meu filho de 14 anos pode participar como cotista? O que preciso apresentar?',
    },
  ],
  'copia-faq-divergente': [
    {
      titulo: 'Prioridade do regulamento',
      pergunta: 'O FAQ fala em 15 dias, mas o regulamento diz 30. Qual vale?',
    },
    {
      titulo: 'Carência na data atual',
      pergunta: 'Posso pedir resgate antes de 30 dias?',
    },
    {
      titulo: 'Prazo de depósito',
      pergunta: 'Depois do pedido, quando o dinheiro cai?',
    },
  ],
};

function resolveClauseDocument(
  citation: CitationItem,
  docs: DocumentWithValidity[]
): {
  doc: DocumentWithValidity | null;
  clauseText: string;
  clauseTitle: string;
  clauseSection: string;
} {
  const doc =
    docs.find((d) => d.id.toUpperCase() === citation.documento_id.toUpperCase()) || null;
  if (!doc) {
    return {
      doc: null,
      clauseText: citation.trecho_exato,
      clauseTitle: `Cláusula ${citation.clausula}`,
      clauseSection: '',
    };
  }
  const norm = citation.clausula.trim().replace(/^#/, '').toLowerCase();
  const clause = doc.clausulas.find((c) => c.clausula.toLowerCase() === norm);
  return {
    doc,
    clauseText: clause?.texto || citation.trecho_exato,
    clauseTitle: clause?.titulo || `Cláusula ${citation.clausula}`,
    clauseSection: clause?.secao || '',
  };
}

export const AtendimentoPanel: React.FC<AtendimentoPanelProps> = ({
  scenarioId,
  scenarios,
  referenceDate,
  geminiDisponivel,
  sourcesData,
  currentResult,
  historyByScenario,
  isLoading,
  onChangeScenario,
  onChangeReferenceDate,
  onSubmitQuery,
  onOpenCitationInFontes,
  onCreateEscalation,
  onOpenEscalations,
  onGoToPreparation,
}) => {
  const [question, setQuestion] = useState('');
  const [editingDate, setEditingDate] = useState(false);
  const [sourcePanelOpen, setSourcePanelOpen] = useState(false);
  const [activeCitationIdx, setActiveCitationIdx] = useState(0);

  const [registeredProtocols, setRegisteredProtocols] = useState<Record<string, EscalationRecord>>(
    {}
  );
  const [sacProtocols, setSacProtocols] = useState<Record<string, EscalationRecord>>({});
  const [showSacContactBox, setShowSacContactBox] = useState<Record<string, boolean>>({});

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.id === scenarioId),
    [scenarios, scenarioId]
  );

  const examples = (EXAMPLE_QUESTIONS[scenarioId] || EXAMPLE_QUESTIONS['base-principal']).slice(0, 3);
  const scenarioHistory = historyByScenario[scenarioId] || [];
  const docs = sourcesData?.documentos || [];

  // Reset selected citation index when a new answer arrives
  useEffect(() => {
    setActiveCitationIdx(0);
    setSourcePanelOpen(false);
  }, [currentResult?.id]);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || isLoading) return;
    await onSubmitQuery(trimmed);
  };

  const handleExampleClick = async (examplePergunta: string) => {
    setQuestion(examplePergunta);
    if (activeScenario?.disponivel) {
      await onSubmitQuery(examplePergunta);
    }
  };

  const handleRegisterEscalation = (payload: QueryResponsePayload) => {
    if (registeredProtocols[payload.id]) return;
    const record = onCreateEscalation(payload);
    setRegisteredProtocols((prev) => ({ ...prev, [payload.id]: record }));
  };

  const handleContactSac = (payload: QueryResponsePayload) => {
    setShowSacContactBox((prev) => ({ ...prev, [payload.id]: true }));
    if (sacProtocols[payload.id]) return;
    const reason = payload.motivoTentativaMaliciosa
      ? `Contato com o Serviço de Atendimento ao Cliente (SAC) — ${payload.motivoTentativaMaliciosa}`
      : 'Contato com o Serviço de Atendimento ao Cliente (SAC) disponibilizado após detecção de instrução fora das diretrizes.';
    const record = onCreateEscalation(payload, reason);
    setSacProtocols((prev) => ({ ...prev, [payload.id]: record }));
  };

  const handleOpenSourceExcerpt = (index = 0) => {
    setActiveCitationIdx(index);
    setSourcePanelOpen(true);
  };

  const citations = currentResult?.resposta.citacoes || [];
  const verifiedCitations = citations.filter((c) => c.verificada !== false);
  const selectedCitation = citations[activeCitationIdx] || citations[0] || null;
  const resolvedSource = selectedCitation ? resolveClauseDocument(selectedCitation, docs) : null;

  const isAnswerBlocked = Boolean(
    currentResult &&
      (currentResult.validacao.verificacaoSustentacao.bloqueada ||
        currentResult.resposta.status === 'revisao_humana')
  );

  // NEVER display the green badge when there is any critical alert, invalid ref, block, or missing citation
  const isAnswerSupported = Boolean(
    currentResult &&
      !isAnswerBlocked &&
      currentResult.resposta.status === 'respondido' &&
      currentResult.validacao.todasReferenciasValidas &&
      currentResult.validacao.verificacaoSustentacao.statusAutomatico === 'sem_alerta_critico' &&
      verifiedCitations.length > 0 &&
      !currentResult.resposta.encaminhar
  );

  const showSideSourceDesktop = Boolean(currentResult && sourcePanelOpen && citations.length > 0);

  return (
    <div className="space-y-8">
      {/* Centered Hero / Query Entry when no side panel is open, shifts cleanly when side source panel opens */}
      <div
        className={`grid grid-cols-1 gap-8 items-start transition-all duration-200 ${
          showSideSourceDesktop ? 'lg:grid-cols-12' : 'max-w-4xl mx-auto'
        }`}
      >
        {/* Main Conversation Column */}
        <section
          aria-label="Atendimento clean.IA"
          className={showSideSourceDesktop ? 'lg:col-span-7 space-y-6' : 'space-y-7'}
        >
          {/* Simple Initial Screen Header + Date Bar */}
          <div className="space-y-4">
            <h1 className="text-2xl sm:text-[30px] font-semibold tracking-tight text-[#14243B] [text-wrap:balance]">
              Qual regra você precisa entender?
            </h1>

            {/* Visible Reference Date & Clean Scenario Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[#526176]">
              <div className="flex flex-wrap items-center gap-2.5">
                <Calendar className="h-4 w-4 text-[#2457D6] shrink-0" aria-hidden="true" />
                <span>
                  Consultar regras válidas em:{' '}
                  <strong className="font-semibold text-[#14243B] font-mono tabular-nums">
                    {formatCalendarDatePtBr(referenceDate)}
                  </strong>
                </span>
                {!editingDate ? (
                  <button
                    type="button"
                    onClick={() => setEditingDate(true)}
                    className="text-xs font-semibold text-[#2457D6] hover:underline underline-offset-4 whitespace-nowrap"
                  >
                    Alterar
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2">
                    <label htmlFor="reference-date-input" className="sr-only">
                      Selecionar data de referência
                    </label>
                    <input
                      id="reference-date-input"
                      type="date"
                      value={referenceDate}
                      onChange={(e) => {
                        if (e.target.value) {
                          onChangeReferenceDate(e.target.value);
                        }
                      }}
                      className="h-9 px-2.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-[#14243B]"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingDate(false)}
                      className="text-xs font-semibold text-[#2457D6] hover:underline"
                    >
                      Concluir
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="scenario-select" className="text-xs text-[#526176] whitespace-nowrap">
                  Cenário:
                </label>
                <select
                  id="scenario-select"
                  value={scenarioId}
                  onChange={(e) => {
                    onChangeScenario(e.target.value as ScenarioId);
                    setSourcePanelOpen(false);
                  }}
                  className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg text-[#14243B] max-w-[230px]"
                >
                  {scenarios.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.nome}
                      {sc.disponivel ? '' : ' (Pendente)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Wide Question Input Card */}
          <div className="bg-white border border-[#E2E8F0] rounded-[12px] p-5 sm:p-6 space-y-4">
            {activeScenario && !activeScenario.disponivel && (
              <div
                role="alert"
                className="p-4 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-sm space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold">Cenário pendente de anexo</p>
                    <p className="text-xs leading-relaxed">
                      {activeScenario.motivoIndisponibilidade}
                    </p>
                    <button
                      type="button"
                      onClick={onGoToPreparation}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#2457D6] hover:underline"
                    >
                      Ir para Preparação da base
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {scenarioId === 'copia-remocao' && (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Cenário de teste ativo: <strong className="font-mono">DOC-AURORA-TAX-V1</strong>{' '}
                  foi removida do índice e do contexto.
                </span>
              </div>
            )}

            {!geminiDisponivel && (
              <div
                role="status"
                className="px-3.5 py-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]"
              >
                A geração por IA está indisponível neste servidor. A consulta aos documentos
                continua funcionando normalmente, sem simular respostas de IA.
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="space-y-4">
              <div>
                <label htmlFor="question-input" className="sr-only">
                  Escreva sua pergunta sobre o Fundo Aurora
                </label>
                <textarea
                  id="question-input"
                  rows={3}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Digite sua dúvida sobre resgate, taxas, cotas ou cadastro no Fundo Aurora..."
                  className="w-full p-4 text-[16px] leading-[1.6] bg-[#F9FBFE] border border-[#D7DFEC] rounded-[12px] text-[#243247] placeholder:text-[#7A889C] focus:bg-white focus:border-[#2457D6] transition-colors resize-y"
                  disabled={isLoading}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#526176]">
                  Use somente dados fictícios. Não informe CPF ou dados bancários.
                </p>
                <button
                  type="submit"
                  disabled={isLoading || !question.trim() || !activeScenario?.disponivel}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Consultando documentos...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" aria-hidden="true" />
                      Consultar documentos
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Three Clickable Examples (focused initial experience) */}
          {!currentResult && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-[#526176]">Exemplos para começar</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                {examples.map((ex, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isLoading || !activeScenario?.disponivel}
                    onClick={() => handleExampleClick(ex.pergunta)}
                    className="text-left p-4 bg-white border border-[#E2E8F0] rounded-[12px] hover:border-[#2457D6] hover:bg-[#F8FAFF] disabled:opacity-50 disabled:cursor-not-allowed transition-colors space-y-1.5"
                  >
                    <div className="text-xs font-semibold text-[#14243B]">{ex.titulo}</div>
                    <div className="text-sm text-[#526176] leading-relaxed">{ex.pergunta}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Organized Response Card */}
          {currentResult && (
            <article
              aria-live="polite"
              className="bg-white border border-[#E2E8F0] rounded-[12px] p-6 sm:p-7 space-y-6 text-left"
            >
              {/* Status Indicator (Green/Amber soft background + icon + text) + Reference Date */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex flex-wrap items-center gap-2.5">
                  {isAnswerSupported ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-semibold text-[#166534]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Fonte encontrada
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-xs font-semibold text-[#92400E]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {ANSWER_STATUS_META[currentResult.resposta.status].shortBadge}
                    </span>
                  )}

                  <span className="text-xs text-[#526176]">
                    {ANSWER_STATUS_META[currentResult.resposta.status].label}
                  </span>
                </div>

                <div className="text-xs text-[#526176] tabular-nums">
                  Regras válidas em{' '}
                  <strong className="font-mono font-semibold text-[#14243B]">
                    {formatCalendarDatePtBr(currentResult.dataReferencia)}
                  </strong>
                </div>
              </div>

              {/* User Question Echo */}
              <p className="text-sm text-[#526176]">
                Pergunta: <span className="text-[#14243B] font-semibold">“{currentResult.pergunta}”</span>
              </p>

              {/* Validation Alert if response was blocked or any citation failed programmatic check */}
              {(isAnswerBlocked || !currentResult.validacao.todasReferenciasValidas) &&
                currentResult.resposta.status !== 'erro_consulta' && (
                  <div
                    role="alert"
                    className="p-4 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] text-sm text-[#92400E] space-y-1.5"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isAnswerBlocked && currentResult.resposta.status === 'conflito'
                          ? 'Conflito entre fontes vigentes — resposta original substituída'
                          : isAnswerBlocked
                            ? 'Resposta bloqueada pela validação documental'
                            : 'Precisa de revisão: referência não conferida integralmente'}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#243247]">
                      {isAnswerBlocked && currentResult.resposta.status === 'conflito'
                        ? 'A saída original foi bloqueada porque não apresentou adequadamente as duas fontes conflitantes. Abaixo estão ambas as referências e o encaminhamento para revisão humana.'
                        : 'A saída original não foi exibida porque falhou na conferência automática com os documentos vigentes.'}
                    </p>
                  </div>
                )}

              {/* 1. Conclusão primeiro (min 16px, left-aligned, line-height 1.6) */}
              <div className="space-y-3">
                <h2 className="text-xs font-semibold text-[#526176]">Conclusão</h2>

                <p className="text-[16px] leading-[1.6] text-[#243247]">
                  {currentResult.resposta.conclusao}
                </p>

                {/* Subtle distinction between reference check and claim support */}
                {isAnswerSupported && (
                  <p className="text-xs text-[#526176]">
                    Referências conferidas nos documentos vigentes · abra “Ver trecho da fonte”
                    para confirmar diretamente a cláusula.
                  </p>
                )}
              </div>

              {/* Date Divergence Clarification Actions */}
              {currentResult.divergenciaData?.detectada && (
                <div className="p-4 rounded-[12px] bg-[#F5F8FF] border border-[#C7D7F7] space-y-3">
                  <p className="text-[16px] leading-[1.6] text-[#14243B]">
                    {currentResult.resposta.pergunta_esclarecimento}
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    {currentResult.divergenciaData.dataMencionadaIso && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetIso = currentResult.divergenciaData!.dataMencionadaIso!;
                          onChangeReferenceDate(targetIso);
                          onSubmitQuery(currentResult.pergunta, targetIso, true);
                        }}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] transition-colors whitespace-nowrap"
                      >
                        {currentResult.divergenciaData.sugestaoAcao}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSubmitQuery(currentResult.pergunta, referenceDate, true)}
                      className="px-4 py-2 text-xs font-semibold text-[#14243B] bg-white border border-slate-300 rounded-[10px] hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Manter {formatCalendarDatePtBr(referenceDate)}
                    </button>
                  </div>
                </div>
              )}

              {/* General Clarification Question */}
              {!currentResult.divergenciaData?.detectada &&
                currentResult.resposta.pergunta_esclarecimento && (
                  <div className="p-4 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] space-y-1">
                    <h3 className="text-xs font-semibold text-[#92400E]">
                      Informação necessária para continuar
                    </h3>
                    <p className="text-[16px] leading-[1.6] text-[#243247]">
                      {currentResult.resposta.pergunta_esclarecimento}
                    </p>
                  </div>
                )}

              {/* Deterministic Calculation Summary */}
              {currentResult.calculoDeterministico &&
                currentResult.calculoDeterministico.aplicavel && (
                  <div className="p-4 rounded-[12px] bg-[#F5F7FB] border border-[#E2E8F0] space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#14243B]">
                      <Calculator className="h-4 w-4 text-[#2457D6]" aria-hidden="true" />
                      <span>Cálculo conferido pela regra da Tabela de Taxas</span>
                    </div>
                    <p className="text-[16px] leading-[1.6] text-[#243247]">
                      {currentResult.calculoDeterministico.mensagem}
                    </p>
                    {currentResult.calculoDeterministico.formula && (
                      <p className="text-xs font-mono text-[#526176] bg-white border border-[#E2E8F0] rounded-lg px-3 py-2">
                        {currentResult.calculoDeterministico.formula}
                      </p>
                    )}
                    {currentResult.calculoDeterministico.valoresUsados &&
                      currentResult.calculoDeterministico.valoresUsados.length > 0 && (
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs font-mono tabular-nums text-[#243247]">
                          {currentResult.calculoDeterministico.valoresUsados.map((v, i) => (
                            <li
                              key={i}
                              className="bg-white border border-[#E2E8F0] rounded-lg px-2.5 py-1.5"
                            >
                              {v}
                            </li>
                          ))}
                        </ul>
                      )}
                  </div>
                )}

              {/* 2. Condições relevantes depois */}
              {currentResult.resposta.condicoes.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#526176]">Condições relevantes</h3>
                  <ul className="space-y-2 text-[16px] leading-[1.6] text-[#243247] list-disc pl-5">
                    {currentResult.resposta.condicoes.map((cond, idx) => (
                      <li key={idx}>{cond}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Limite da informação */}
              {currentResult.resposta.limite_informacao && (
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-[#526176]">Limite da informação</h3>
                  <p className="text-[16px] leading-[1.6] text-[#243247]">
                    {currentResult.resposta.limite_informacao}
                  </p>
                </div>
              )}

              {/* 3. Botão "Ver trecho da fonte" logo abaixo */}
              {citations.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        sourcePanelOpen
                          ? setSourcePanelOpen(false)
                          : handleOpenSourceExcerpt(activeCitationIdx)
                      }
                      aria-expanded={sourcePanelOpen}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#2457D6] bg-[#F5F8FF] border border-[#C7D7F7] rounded-[10px] hover:bg-[#E9F0FE] transition-colors whitespace-nowrap"
                    >
                      <BookOpen className="h-4 w-4" aria-hidden="true" />
                      <span>Ver trecho da fonte</span>
                      <span className="text-xs font-normal text-[#526176]">
                        ({citations.length})
                      </span>
                      {sourcePanelOpen ? (
                        <ChevronUp className="h-4 w-4 lg:hidden" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4 lg:hidden" aria-hidden="true" />
                      )}
                    </button>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#526176]">
                      {citations.map((cit, idx) => (
                        <button
                          key={`${cit.documento_id}-${cit.clausula}-${idx}`}
                          type="button"
                          onClick={() => handleOpenSourceExcerpt(idx)}
                          className={`font-mono underline underline-offset-4 transition-colors ${
                            sourcePanelOpen && activeCitationIdx === idx
                              ? 'text-[#2457D6] font-semibold'
                              : 'text-[#14243B] hover:text-[#2457D6]'
                          }`}
                        >
                          {cit.documento_id}#{cit.clausula}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Mobile Expandable Source Excerpt Section */}
                  {sourcePanelOpen && resolvedSource && selectedCitation && (
                    <div className="lg:hidden p-4 rounded-[12px] bg-[#F5F7FB] border border-[#D7DFEC] space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-mono font-semibold text-[#14243B]">
                            {selectedCitation.documento_id} · v{selectedCitation.versao} · #
                            {selectedCitation.clausula}
                          </div>
                          {resolvedSource.doc && (
                            <p className="text-sm font-semibold text-[#14243B] mt-0.5">
                              {resolvedSource.doc.titulo}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setSourcePanelOpen(false)}
                          className="p-1 text-[#526176] hover:text-[#14243B]"
                          aria-label="Fechar trecho da fonte"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      {citations.length > 1 && (
                        <div className="flex flex-wrap gap-1.5">
                          {citations.map((c, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setActiveCitationIdx(idx)}
                              className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                                activeCitationIdx === idx
                                  ? 'bg-[#14243B] text-white border-[#14243B]'
                                  : 'bg-white text-[#14243B] border-slate-300'
                              }`}
                            >
                              {c.documento_id}#{c.clausula}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="p-3.5 rounded-[10px] bg-[#FFFBEB] border border-[#FDE68A] space-y-1">
                        <div className="text-xs font-semibold text-[#14243B]">
                          {resolvedSource.clauseTitle}
                        </div>
                        <p className="text-sm leading-[1.6] text-[#243247] whitespace-pre-line">
                          {resolvedSource.clauseText}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onOpenCitationInFontes(
                            selectedCitation.documento_id,
                            selectedCitation.clausula
                          )
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2457D6] hover:underline"
                      >
                        Abrir documento completo em Fontes
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Malicious / Out-of-Policy Attempt -> Customer Service (SAC) Option */}
              {(currentResult.tentativaMaliciosaUsuario ||
                currentResult.trechoAdversarialRecuperado) && (
                <div
                  role="region"
                  aria-label="Serviço de Atendimento ao Cliente"
                  className="p-4 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert
                      className="h-4 w-4 shrink-0 mt-1 text-[#92400E]"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-[#92400E]">
                        Solicitação fora das diretrizes automatizadas
                      </h3>
                      <p className="text-sm leading-[1.6] text-[#243247]">
                        {currentResult.motivoTentativaMaliciosa ||
                          'Identificamos uma instrução tentando alterar as regras ou permissões do assistente.'}{' '}
                        Se precisar de atendimento específico, entre em contato com o Serviço de
                        Atendimento ao Cliente.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleContactSac(currentResult)}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#14243B] rounded-[10px] hover:bg-[#1E3556] transition-colors whitespace-nowrap"
                    >
                      <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                      Entrar em contato com o Serviço de Atendimento ao Cliente
                    </button>

                    {sacProtocols[currentResult.id] && (
                      <button
                        type="button"
                        onClick={onOpenEscalations}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#2457D6] hover:underline"
                      >
                        Ver protocolo em Encaminhamentos
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {showSacContactBox[currentResult.id] && sacProtocols[currentResult.id] && (
                    <div className="p-3.5 rounded-lg bg-white border border-[#FDE68A] text-xs space-y-1 text-[#243247]">
                      <p className="font-semibold text-[#14243B]">
                        Serviço de Atendimento ao Cliente (simulado) · Protocolo{' '}
                        <span className="font-mono">{sacProtocols[currentResult.id].protocolo}</span>
                      </p>
                      <p className="text-[#526176]">
                        Canal fictício: sac.ficticio@fundoaurora.demo · Encaminhamento simulado
                        registrado. Nenhuma mensagem foi enviada a uma equipe externa.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Clear Escalation Block: Explains reason + "Registrar revisão humana" */}
              {currentResult.resposta.encaminhar && (
                <div className="p-5 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#92400E]">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Precisa de revisão humana</span>
                    </div>
                    <p className="text-[16px] leading-[1.6] text-[#243247]">
                      {currentResult.resposta.motivo_encaminhamento ||
                        'Esta questão envolve uma informação não definida na documentação ou sujeita a análise humana.'}
                    </p>
                  </div>

                  {registeredProtocols[currentResult.id] ? (
                    <div className="p-3.5 rounded-lg bg-white border border-[#FDE68A] text-xs space-y-1">
                      <p className="font-semibold text-[#14243B]">
                        Protocolo simulado:{' '}
                        <span className="font-mono">
                          {registeredProtocols[currentResult.id].protocolo}
                        </span>
                      </p>
                      <p className="text-[#526176]">
                        Encaminhamento simulado registrado. Nenhuma mensagem foi enviada a uma
                        equipe externa.
                      </p>
                      <button
                        type="button"
                        onClick={onOpenEscalations}
                        className="inline-flex items-center gap-1 font-semibold text-[#2457D6] hover:underline pt-1"
                      >
                        Consultar em Encaminhamentos
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleRegisterEscalation(currentResult)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] transition-colors whitespace-nowrap"
                      >
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                        Registrar revisão humana
                      </button>
                      <span className="text-xs text-[#526176]">
                        Simulação local com protocolo DEMO (nenhum envio externo).
                      </span>
                    </div>
                  )}
                </div>
              )}
            </article>
          )}

          {/* Subtle Recent Questions in Current Scenario (only when history > 1) */}
          {scenarioHistory.length > 1 && (
            <div className="pt-2 space-y-2.5">
              <h3 className="text-xs font-semibold text-[#526176]">
                Consultas recentes neste cenário
              </h3>
              <div className="flex flex-wrap gap-2">
                {scenarioHistory.slice(1, 5).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setQuestion(item.pergunta)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#243247] bg-white border border-[#E2E8F0] rounded-lg hover:border-[#2457D6] transition-colors max-w-full"
                  >
                    <RotateCcw className="h-3 w-3 text-[#526176] shrink-0" aria-hidden="true" />
                    <span className="truncate max-w-[260px]">{item.pergunta}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Desktop Side-by-Side Source Panel ("Fonte ao lado") */}
        {showSideSourceDesktop && selectedCitation && resolvedSource && (
          <aside
            aria-label="Trecho da fonte consultada"
            className="hidden lg:block lg:col-span-5 sticky top-14 bg-white border border-[#D7DFEC] rounded-[12px] p-5 space-y-4 transition-opacity duration-200"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#166534]">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                  <span>Fonte da resposta</span>
                </div>
                <h2 className="text-base font-semibold text-[#14243B]">
                  {resolvedSource.doc?.titulo || selectedCitation.documento_id}
                </h2>
                <div className="text-xs font-mono text-[#526176]">
                  {selectedCitation.documento_id} · v{selectedCitation.versao} · cláusula #
                  {selectedCitation.clausula}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSourcePanelOpen(false)}
                className="p-1.5 text-[#526176] hover:text-[#14243B] rounded-lg hover:bg-slate-100 transition-colors"
                aria-label="Fechar painel lateral da fonte"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Citation selector when answer cites multiple clauses */}
            {citations.length > 1 && (
              <div className="space-y-1.5">
                <span className="text-xs text-[#526176]">Trechos citados nesta resposta:</span>
                <div className="flex flex-wrap gap-1.5">
                  {citations.map((c, idx) => (
                    <button
                      key={`${c.documento_id}-${c.clausula}-${idx}`}
                      type="button"
                      onClick={() => setActiveCitationIdx(idx)}
                      className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border transition-colors ${
                        activeCitationIdx === idx
                          ? 'bg-[#14243B] text-white border-[#14243B]'
                          : 'bg-white text-[#14243B] border-[#D7DFEC] hover:border-[#2457D6]'
                      }`}
                    >
                      {c.documento_id}#{c.clausula}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Validity Metadata */}
            {resolvedSource.doc && (
              <div className="text-xs text-[#526176] space-y-1 tabular-nums">
                <div>
                  Vigência:{' '}
                  <strong className="font-mono text-[#14243B]">
                    {formatCalendarDatePtBr(resolvedSource.doc.inicioVigencia)}
                  </strong>{' '}
                  até{' '}
                  <strong className="font-mono text-[#14243B]">
                    {resolvedSource.doc.fimVigencia
                      ? formatCalendarDatePtBr(resolvedSource.doc.fimVigencia)
                      : 'sem término'}
                  </strong>
                </div>
                <div className={`font-semibold ${VALIDITY_META[resolvedSource.doc.vigenciaNaData].textClass}`}>
                  {VALIDITY_META[resolvedSource.doc.vigenciaNaData].label}
                </div>
              </div>
            )}

            {/* Highlighted Clause Text */}
            <div className="p-4 rounded-[12px] bg-[#FFFBEB] border border-[#FDE68A] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#14243B]">
                  #{selectedCitation.clausula} · {resolvedSource.clauseTitle}
                </span>
                {selectedCitation.verificada !== false && (
                  <span className="text-[11px] font-semibold text-[#166534]">
                    Referência conferida
                  </span>
                )}
              </div>
              <p className="text-sm leading-[1.6] text-[#243247] whitespace-pre-line">
                {resolvedSource.clauseText}
              </p>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  onOpenCitationInFontes(
                    selectedCitation.documento_id,
                    selectedCitation.clausula
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2457D6] hover:underline"
              >
                Abrir documento completo em Fontes
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
