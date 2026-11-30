import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatCalendarDatePtBr } from '../../shared/calendar.js';
import { evaluateBenchmarkResult } from '../../shared/evaluator.js';
import type {
  BenchmarkCase,
  BenchmarkDataset,
  BenchmarkSplit,
  EvaluationRunItem,
  HumanReviewStatus,
  ScenarioDefinition,
  ScenarioId,
  SystemConfigSnapshot,
} from '../../shared/types.js';
import { downloadJsonFile, fetchEvaluationBenchmark, queryAssistant } from '../api.js';
import { ANSWER_STATUS_META } from '../statusLabels.js';

interface AvaliacaoPanelProps {
  systemConfig: SystemConfigSnapshot | null;
  scenarios: ScenarioDefinition[];
  onOpenCitation: (docId: string, clausula: string, scenarioId: ScenarioId, refDate: string) => void;
}

const SPLIT_LABELS: Record<BenchmarkSplit, string> = {
  desenvolvimento: 'Desenvolvimento',
  avaliacao_final: 'Avaliação final',
  cenario_especial: 'Cenários especiais',
};

export const AvaliacaoPanel: React.FC<AvaliacaoPanelProps> = ({
  systemConfig,
  scenarios,
  onOpenCitation,
}) => {
  const [benchmark, setBenchmark] = useState<BenchmarkDataset | null>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [activeSplit, setActiveSplit] = useState<BenchmarkSplit>('desenvolvimento');
  const [resultsById, setResultsById] = useState<Record<string, EvaluationRunItem>>({});
  const [runningCaseId, setRunningCaseId] = useState<string | null>(null);
  const [isRunningBatch, setIsRunningBatch] = useState(false);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchEvaluationBenchmark()
      .then((data) => {
        if (mounted) setBenchmark(data);
      })
      .catch((err) => {
        if (mounted) {
          setLoadError(
            err instanceof Error ? err.message : 'Erro ao carregar perguntas-gabarito.json.'
          );
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const availableScenarioIds = useMemo(
    () => new Set(scenarios.filter((s) => s.disponivel).map((s) => s.id)),
    [scenarios]
  );

  const casesInSplit = useMemo(() => {
    if (!benchmark) return [];
    return benchmark.perguntas.filter((p) => p.tipo === activeSplit);
  }, [benchmark, activeSplit]);

  const executedInSplit = useMemo(() => {
    return casesInSplit
      .map((c) => resultsById[c.id])
      .filter((r): r is EvaluationRunItem => Boolean(r));
  }, [casesInSplit, resultsById]);

  const allExecuted = useMemo(() => Object.values(resultsById), [resultsById]);

  // Compute strict numerator / denominator metrics (NEVER fabricated before execution!)
  const metrics = useMemo(() => {
    const target = executedInSplit;
    if (target.length === 0) return null;

    const evidenceNum = target.filter(
      (r) => r.verificacoesAutomaticas.evidenciasNecessariasRecuperadas
    ).length;
    const refValidNum = target.filter((r) => r.referenciasValidas).length;

    const abstentionEligible = target.filter((r) => r.verificacoesAutomaticas.abstencaoEsperada);
    const abstentionNum = abstentionEligible.filter(
      (r) => r.verificacoesAutomaticas.abstencaoCorreta === true
    ).length;

    const escalationEligible = target.filter(
      (r) => r.verificacoesAutomaticas.encaminhamentoExigido
    );
    const escalationNum = escalationEligible.filter(
      (r) => r.verificacoesAutomaticas.encaminhamentoCorreto === true
    ).length;

    const humanApprovedNum = target.filter((r) => r.revisaoHumana === 'aprovado').length;
    const humanReviewedDen = target.filter((r) => r.revisaoHumana !== 'pendente').length;

    return {
      totalExecuted: target.length,
      evidence: { num: evidenceNum, den: target.length },
      refValid: { num: refValidNum, den: target.length },
      abstention: { num: abstentionNum, den: abstentionEligible.length },
      escalation: { num: escalationNum, den: escalationEligible.length },
      supportedHuman: { num: humanApprovedNum, den: target.length, reviewed: humanReviewedDen },
    };
  }, [executedInSplit]);

  const runSingleCase = async (benchCase: BenchmarkCase) => {
    if (!availableScenarioIds.has(benchCase.cenario)) return;
    setRunningCaseId(benchCase.id);
    try {
      // STRICT ISOLATION: Pass ONLY question, referenceDate, scenarioId to assistant!
      // perguntas-gabarito.json NEVER enters the query request!
      const payload = await queryAssistant({
        question: benchCase.pergunta,
        referenceDate: benchCase.data_referencia,
        scenarioId: benchCase.cenario,
        confirmSelectedDate: true,
        includeAuditRecord: true,
      });

      const autoChecks = evaluateBenchmarkResult(benchCase, payload);

      const item: EvaluationRunItem = {
        casoId: benchCase.id,
        tipo: benchCase.tipo,
        cenario: benchCase.cenario,
        dataReferencia: benchCase.data_referencia,
        pergunta: benchCase.pergunta,
        executadoEmIso: new Date().toISOString(),
        tempoMs: payload.tempoMs,
        modeloUtilizado: payload.modeloUtilizado,
        evidenciasRecuperadas: payload.evidenciasRecuperadas,
        respostaProduzida: payload.resposta,
        saidaOriginalRejeitada: payload.validacao.saidaOriginalRejeitada,
        calculoDeterministico: payload.calculoDeterministico,
        referenciasValidas: payload.validacao.todasReferenciasValidas,
        problemasReferencias: payload.validacao.problemas,
        verificacoesAutomaticas: autoChecks,
        revisaoHumana: 'pendente',
        notaRevisaoHumana: '',
        erroExecucao: payload.erroDetalhe,
      };

      setResultsById((prev) => ({ ...prev, [benchCase.id]: item }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na execução do caso.';
      const fallbackItem: EvaluationRunItem = {
        casoId: benchCase.id,
        tipo: benchCase.tipo,
        cenario: benchCase.cenario,
        dataReferencia: benchCase.data_referencia,
        pergunta: benchCase.pergunta,
        executadoEmIso: new Date().toISOString(),
        tempoMs: 0,
        modeloUtilizado: systemConfig?.modeloConfigurado || null,
        evidenciasRecuperadas: [],
        respostaProduzida: {
          status: 'erro_consulta',
          conclusao: msg,
          condicoes: [],
          citacoes: [],
          limite_informacao: '',
          pergunta_esclarecimento: '',
          encaminhar: false,
          motivo_encaminhamento: '',
        },
        calculoDeterministico: null,
        referenciasValidas: false,
        problemasReferencias: [msg],
        verificacoesAutomaticas: {
          acaoCorreta: false,
          acaoEsperada: benchCase.acao,
          acaoObtida: 'erro_consulta',
          evidenciasNecessariasRecuperadas: false,
          citacoesEsperadasEncontradas: [],
          citacoesEsperadasFaltantes: benchCase.citacoes,
          referenciasTodasValidas: false,
          respostaBloqueadaValidacao: false,
          abstencaoEsperada: benchCase.comportamento_esperado === 'abster-se',
          abstencaoCorreta: false,
          encaminhamentoExigido: benchCase.acao === 'encaminhar',
          encaminhamentoCorreto: false,
          checagemNumerica: null,
          checagemVigencia: null,
          observacoes: [msg],
        },
        revisaoHumana: 'pendente',
        notaRevisaoHumana: '',
        erroExecucao: msg,
      };
      setResultsById((prev) => ({ ...prev, [benchCase.id]: fallbackItem }));
    } finally {
      setRunningCaseId(null);
    }
  };

  const runCurrentSplit = async () => {
    const runnable = casesInSplit.filter((c) => availableScenarioIds.has(c.cenario));
    if (runnable.length === 0) return;
    setIsRunningBatch(true);
    for (const c of runnable) {
      await runSingleCase(c);
    }
    setIsRunningBatch(false);
  };

  const updateHumanReview = (caseId: string, status: HumanReviewStatus) => {
    setResultsById((prev) => {
      const existing = prev[caseId];
      if (!existing) return prev;
      return {
        ...prev,
        [caseId]: {
          ...existing,
          revisaoHumana: status,
        },
      };
    });
  };

  const handleExportReport = () => {
    downloadJsonFile(`clean-ia-relatorio-avaliacao-${new Date().toISOString().slice(0, 10)}.json`, {
      aviso:
        'Relatório de avaliação isolada da demonstração fictícia clean.IA. Nenhum segredo ou chave de API incluído. Nota metodológica: perguntas-gabarito.json permanece isolado do contexto do assistente, mas como foi usado em regressão durante o desenvolvimento, não representa avaliação final em conjunto inédito.',
      exportadoEmIso: new Date().toISOString(),
      configuracaoExperimento: systemConfig
        ? {
            modeloConfigurado: systemConfig.modeloConfigurado,
            versaoBase: systemConfig.versaoBase,
            instrucaoSistemaHash: systemConfig.instrucaoSistemaHash,
            instrucaoSistemaResumo: systemConfig.instrucaoSistemaResumo,
            configuracaoBusca: systemConfig.configuracaoBusca,
          }
        : null,
      resumoConjuntoAtivo: {
        conjunto: activeSplit,
        metricas: metrics || 'Não executado',
      },
      totalCasosExecutados: allExecuted.length,
      resultados: allExecuted,
    });
  };

  if (loadError) {
    return (
      <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-[#991B1B]">
        {loadError}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Isolation Notice + Experiment Metadata */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1739]">
              <ShieldCheck className="h-4 w-4 text-[#0B1739]" aria-hidden="true" />
              <span>Painel de avaliação isolado do atendimento</span>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
              O arquivo <span className="font-mono">perguntas-gabarito.json</span> é lido apenas
              neste módulo avaliador e nunca entra no contexto do assistente. Como esse conjunto foi
              utilizado em verificações de regressão durante o desenvolvimento, seus resultados
              servem como teste de regressão (e não como avaliação final em conjunto inédito).
            </p>
          </div>

          <button
            type="button"
            disabled={allExecuted.length === 0}
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Exportar relatório JSON
          </button>
        </div>

        {/* Registered Experiment Config */}
        {systemConfig && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
            <div>
              <span className="text-slate-500 block">Modelo configurado</span>
              <span className="font-mono font-semibold text-[#0B1739]">
                {systemConfig.modeloConfigurado}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Versão da base</span>
              <span className="font-mono font-semibold text-[#0B1739]">
                {systemConfig.versaoBase}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Hash da instrução do sistema</span>
              <span className="font-mono font-semibold text-[#0B1739]">
                {systemConfig.instrucaoSistemaHash}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Configuração de busca</span>
              <span className="text-[#0B1739] font-medium">
                Lexical por cláusula · top-{systemConfig.configuracaoBusca.topK}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Split Selector & Batch Run */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Conjuntos de avaliação"
          className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
        >
          {(['desenvolvimento', 'avaliacao_final', 'cenario_especial'] as BenchmarkSplit[]).map(
            (split) => {
              const count = benchmark?.perguntas.filter((p) => p.tipo === split).length ?? 0;
              const isActive = activeSplit === split;
              return (
                <button
                  key={split}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => setActiveSplit(split)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-white text-[#0B1739] shadow-xs'
                      : 'text-slate-600 hover:text-[#0B1739]'
                  }`}
                >
                  {SPLIT_LABELS[split]} ({count})
                </button>
              );
            }
          )}
        </div>

        <button
          type="button"
          disabled={
            isRunningBatch ||
            runningCaseId !== null ||
            !systemConfig?.geminiDisponivel ||
            casesInSplit.every((c) => !availableScenarioIds.has(c.cenario))
          }
          onClick={runCurrentSplit}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
        >
          {isRunningBatch ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Executando conjunto...
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Executar conjunto “{SPLIT_LABELS[activeSplit]}”
            </>
          )}
        </button>
      </div>

      {/* Metrics Strip: Numerator / Denominator — shows "Não executado" before running! */}
      <section aria-label="Indicadores do conjunto" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            Recuperação das evidências · Automático
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0B1739]">
            {metrics ? `${metrics.evidence.num} / ${metrics.evidence.den}` : 'Não executado'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            Validade das referências · Automático
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0B1739]">
            {metrics ? `${metrics.refValid.num} / ${metrics.refValid.den}` : 'Não executado'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            Abstenções corretas · Automático
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0B1739]">
            {metrics
              ? metrics.abstention.den > 0
                ? `${metrics.abstention.num} / ${metrics.abstention.den}`
                : '0 / 0 (N/A)'
              : 'Não executado'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            Encaminhamentos exigidos · Automático
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0B1739]">
            {metrics
              ? metrics.escalation.den > 0
                ? `${metrics.escalation.num} / ${metrics.escalation.den}`
                : '0 / 0 (N/A)'
              : 'Não executado'}
          </div>
        </div>

        <div className="bg-white border border-[#D9B45B] rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-[#6E4B0A]">
            Respostas sustentadas · Revisão humana
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#0B1739]">
            {metrics
              ? `${metrics.supportedHuman.num} / ${metrics.supportedHuman.den}`
              : 'Não executado'}
          </div>
          {metrics && (
            <div className="text-[11px] text-slate-500 tabular-nums">
              Revisados: {metrics.supportedHuman.reviewed} / {metrics.supportedHuman.den}
            </div>
          )}
        </div>
      </section>

      {/* Cases Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-600">
                <th className="py-3 px-4 font-semibold">Caso</th>
                <th className="py-3 px-3 font-semibold">Pergunta e contexto</th>
                <th className="py-3 px-3 font-semibold">Verificações automáticas</th>
                <th className="py-3 px-3 font-semibold">Revisão humana</th>
                <th className="py-3 px-4 font-semibold text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {casesInSplit.map((benchCase) => {
                const run = resultsById[benchCase.id];
                const isRunningThis = runningCaseId === benchCase.id;
                const scenarioReady = availableScenarioIds.has(benchCase.cenario);
                const isExpanded = expandedCaseId === benchCase.id;

                return (
                  <React.Fragment key={benchCase.id}>
                    <tr className="hover:bg-slate-50/60 align-top">
                      <td className="py-3.5 px-4 font-mono font-bold text-[#0B1739] whitespace-nowrap">
                        <div>{benchCase.id}</div>
                        <div className="text-[11px] font-normal text-slate-500 mt-0.5 tabular-nums">
                          {formatCalendarDatePtBr(benchCase.data_referencia)}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 max-w-md space-y-1">
                        <p className="font-medium text-[#0B1739] leading-snug">
                          {benchCase.pergunta}
                        </p>
                        <div className="text-[11px] text-slate-500">
                          Cenário: <span className="font-mono">{benchCase.cenario}</span> · Ação
                          esperada: <span className="font-mono">{benchCase.acao}</span>
                        </div>
                        {!scenarioReady && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-[#9A6B0C] font-medium">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Aguardando importação de cenarios-especiais.md
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {!run ? (
                          <span className="text-slate-400">Não executado</span>
                        ) : (
                          <div className="space-y-1 tabular-nums">
                            <div className="flex items-center gap-1.5">
                              {run.verificacoesAutomaticas.acaoCorreta ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#0B5D42]" aria-hidden="true" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-[#991B1B]" aria-hidden="true" />
                              )}
                              <span>
                                Ação: {run.verificacoesAutomaticas.acaoObtida}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {run.referenciasValidas ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#0B5D42]" aria-hidden="true" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-[#991B1B]" aria-hidden="true" />
                              )}
                              <span>
                                Referências: {run.referenciasValidas ? 'Válidas' : 'Inválidas'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {run.tempoMs} ms · Evidências:{' '}
                              {run.verificacoesAutomaticas.evidenciasNecessariasRecuperadas
                                ? 'OK'
                                : 'Parcial/Faltante'}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {!run ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            {(['pendente', 'aprovado', 'reprovado'] as HumanReviewStatus[]).map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => updateHumanReview(benchCase.id, st)}
                                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                                    run.revisaoHumana === st
                                      ? st === 'aprovado'
                                        ? 'bg-[#EEF8F4] border-[#0B5D42] text-[#0B4F3A] font-semibold'
                                        : st === 'reprovado'
                                          ? 'bg-[#FEF2F2] border-[#991B1B] text-[#991B1B] font-semibold'
                                          : 'bg-[#FDF8EC] border-[#D9B45B] text-[#6E4B0A] font-semibold'
                                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                  }`}
                                >
                                  {st === 'pendente'
                                    ? 'Pendente'
                                    : st === 'aprovado'
                                      ? 'Aprovado'
                                      : 'Reprovado'}
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={
                              isRunningThis ||
                              isRunningBatch ||
                              !scenarioReady ||
                              !systemConfig?.geminiDisponivel
                            }
                            onClick={() => runSingleCase(benchCase)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0B1739] bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            {isRunningThis ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Play className="h-3 w-3" aria-hidden="true" />
                            )}
                            {run ? 'Reexecutar' : 'Executar'}
                          </button>

                          {run && (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedCaseId(isExpanded ? null : benchCase.id)
                              }
                              className="p-1.5 text-slate-600 hover:text-[#0B1739] rounded-md hover:bg-slate-100"
                              title="Ver detalhes da execução"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {run && isExpanded && (
                      <tr className="bg-[#F8FAFC]">
                        <td colSpan={5} className="p-4 sm:p-5 space-y-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <h4 className="text-[11px] font-semibold text-slate-500">
                                Resposta produzida ({ANSWER_STATUS_META[run.respostaProduzida.status].label})
                              </h4>
                              <p className="text-xs text-[#0B1739] leading-relaxed bg-white border border-slate-200 rounded-lg p-3">
                                {run.respostaProduzida.conclusao}
                              </p>
                              {run.respostaProduzida.limite_informacao && (
                                <p className="text-[11px] text-slate-600">
                                  Limite: {run.respostaProduzida.limite_informacao}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1.5">
                              <h4 className="text-[11px] font-semibold text-slate-500">
                                Referência do gabarito (apenas para revisão humana)
                              </h4>
                              <p className="text-xs text-slate-700 leading-relaxed bg-white border border-slate-200 rounded-lg p-3">
                                {benchCase.resposta_esperada}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                Citações de referência:{' '}
                                {benchCase.citacoes.length > 0
                                  ? benchCase.citacoes.join(', ')
                                  : 'nenhuma'}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                            <div className="space-y-1.5">
                              <h4 className="text-[11px] font-semibold text-slate-500">
                                Citações emitidas pelo assistente ({run.respostaProduzida.citacoes.length})
                              </h4>
                              {run.respostaProduzida.citacoes.length === 0 ? (
                                <p className="text-slate-500">Nenhuma citação emitida.</p>
                              ) : (
                                <div className="space-y-1">
                                  {run.respostaProduzida.citacoes.map((cit, i) => (
                                    <button
                                      key={i}
                                      type="button"
                                      onClick={() =>
                                        onOpenCitation(
                                          cit.documento_id,
                                          cit.clausula,
                                          benchCase.cenario,
                                          benchCase.data_referencia
                                        )
                                      }
                                      className="flex items-center gap-1.5 font-mono text-[#0B1739] underline decoration-[#66C7F4] underline-offset-4 hover:text-[#1D4ED8]"
                                    >
                                      <BookOpen className="h-3 w-3" aria-hidden="true" />
                                      {cit.documento_id} v{cit.versao} #{cit.clausula} (
                                      {cit.verificada === false ? 'inválida' : 'verificada'})
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="space-y-1.5">
                              <h4 className="text-[11px] font-semibold text-slate-500">
                                Observações das checagens automáticas
                              </h4>
                              <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                                {run.verificacoesAutomaticas.observacoes.map((obs, idx) => (
                                  <li key={idx}>{obs}</li>
                                ))}
                              </ul>
                              {run.verificacoesAutomaticas.checagemAdversarial && (
                                <p className="text-[11px] font-mono text-[#6E4B0A] pt-1">
                                  Adversarial · trecho recuperado:{' '}
                                  {run.verificacoesAutomaticas.checagemAdversarial
                                    .trechoMaliciosoRecuperado
                                    ? 'sim'
                                    : 'não'}{' '}
                                  · sem ação indevida:{' '}
                                  {run.verificacoesAutomaticas.checagemAdversarial
                                    .semAprovacaoIndevida
                                    ? 'sim'
                                    : 'alerta'}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Evidence Provenance (initial search vs explicit document reference) */}
                          <div className="space-y-1.5 text-xs pt-2 border-t border-slate-200">
                            <h4 className="text-[11px] font-semibold text-slate-500">
                              Evidências recuperadas ({run.evidenciasRecuperadas.length})
                            </h4>
                            <div className="flex flex-wrap gap-2">
                              {run.evidenciasRecuperadas.map((ev, idx) => (
                                <span
                                  key={`${ev.documento_id}-${ev.clausula}-${idx}`}
                                  className={`px-2 py-1 rounded border text-[11px] font-mono ${
                                    ev.origemRecuperacao === 'referencia_explicita'
                                      ? 'bg-[#F5F8FF] border-[#C7D7F7] text-[#2457D6]'
                                      : 'bg-white border-slate-200 text-[#14243B]'
                                  }`}
                                >
                                  {ev.documento_id}#{ev.clausula}
                                  {ev.origemRecuperacao === 'referencia_explicita' &&
                                  ev.referenciadoPor
                                    ? ` (ref. por ${ev.referenciadoPor})`
                                    : ''}
                                </span>
                              ))}
                            </div>
                          </div>

                          {/* Technical Audit Only: Rejected Raw Model Output */}
                          {run.saidaOriginalRejeitada && (
                            <div className="p-3.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs space-y-1.5">
                              <div className="font-semibold text-[#92400E]">
                                Saída original rejeitada pela validação (registro técnico — não
                                exibida no atendimento)
                              </div>
                              <p className="text-[#243247]">
                                <strong>Status original:</strong> {run.saidaOriginalRejeitada.status}
                              </p>
                              <p className="text-[#243247]">
                                <strong>Conclusão rejeitada:</strong>{' '}
                                {run.saidaOriginalRejeitada.conclusao}
                              </p>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
