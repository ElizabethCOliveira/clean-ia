/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  FileCheck2,
  MessageSquare,
  RotateCcw,
  UserCheck,
} from 'lucide-react';
import type {
  EscalationRecord,
  QueryResponsePayload,
  ScenarioId,
  SystemConfigSnapshot,
} from './shared/types.js';
import {
  fetchScenarioSources,
  fetchSystemStatus,
  generateDemoProtocol,
  queryAssistant,
  resetSpecialScenarios,
  type SourcesResponse,
} from './client/api.js';
import { AtendimentoPanel } from './client/components/AtendimentoPanel.js';
import { AvaliacaoPanel } from './client/components/AvaliacaoPanel.js';
import { EncaminhamentosPanel } from './client/components/EncaminhamentosPanel.js';
import { FontesPanel } from './client/components/FontesPanel.js';

type ActiveTab = 'atendimento' | 'fontes' | 'encaminhamentos' | 'avaliacao';

const INITIAL_REFERENCE_DATE = '2026-11-29';
const ESCALATIONS_STORAGE_KEY = 'clean_ia_demo_escalations_v1';

const EMPTY_HISTORY: Record<ScenarioId, QueryResponsePayload[]> = {
  'base-principal': [],
  'copia-remocao': [],
  'copia-futura': [],
  'copia-conflito': [],
  'copia-adversarial': [],
  'copia-faq-divergente': [],
};

function loadSavedEscalations(): EscalationRecord[] {
  try {
    const raw =
      window.localStorage.getItem(ESCALATIONS_STORAGE_KEY) ||
      window.localStorage.getItem('clen_ia_demo_escalations_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('atendimento');
  const [scenarioId, setScenarioId] = useState<ScenarioId>('base-principal');
  const [referenceDate, setReferenceDate] = useState<string>(INITIAL_REFERENCE_DATE);

  const [systemConfig, setSystemConfig] = useState<SystemConfigSnapshot | null>(null);
  const [sourcesData, setSourcesData] = useState<SourcesResponse | null>(null);
  const [currentResult, setCurrentResult] = useState<QueryResponsePayload | null>(null);
  const [historyByScenario, setHistoryByScenario] =
    useState<Record<ScenarioId, QueryResponsePayload[]>>(EMPTY_HISTORY);
  const [isLoadingQuery, setIsLoadingQuery] = useState(false);

  const [escalations, setEscalations] = useState<EscalationRecord[]>(() => loadSavedEscalations());
  const [highlightedCitation, setHighlightedCitation] = useState<{
    docId: string;
    clausula: string;
    nonce: number;
  } | null>(null);
  const [focusPreparationNonce, setFocusPreparationNonce] = useState(0);
  const [demoResetNonce, setDemoResetNonce] = useState(0);
  const [isResettingDemo, setIsResettingDemo] = useState(false);
  const [resetFeedback, setResetFeedback] = useState(false);

  const refreshSystemStatus = useCallback(async () => {
    try {
      const status = await fetchSystemStatus();
      setSystemConfig(status);
    } catch (err) {
      console.error('Erro ao carregar status do sistema:', err);
    }
  }, []);

  const refreshSources = useCallback(
    async (targetScenario: ScenarioId, targetDate: string) => {
      try {
        const data = await fetchScenarioSources(targetScenario, targetDate);
        setSourcesData(data);
      } catch (err) {
        console.error('Erro ao carregar fontes:', err);
      }
    },
    []
  );

  useEffect(() => {
    refreshSystemStatus();
  }, [refreshSystemStatus]);

  useEffect(() => {
    refreshSources(scenarioId, referenceDate);
  }, [scenarioId, referenceDate, systemConfig?.documentosEspeciaisCarregados.length, refreshSources]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ESCALATIONS_STORAGE_KEY, JSON.stringify(escalations));
    } catch {
      // Ignore storage quota errors
    }
  }, [escalations]);

  // Strict scenario isolation: clear active answer & rebuild sources on scenario switch
  const handleChangeScenario = useCallback((nextScenario: ScenarioId) => {
    setScenarioId(nextScenario);
    setCurrentResult(null);
    setSourcesData(null);
    setHighlightedCitation(null);
  }, []);

  const handleChangeReferenceDate = useCallback((nextDate: string) => {
    setReferenceDate(nextDate);
  }, []);

  const handleSubmitQuery = useCallback(
    async (question: string, overrideDate?: string, confirmSelectedDate = false) => {
      const effectiveDate = overrideDate || referenceDate;
      setIsLoadingQuery(true);
      try {
        const payload = await queryAssistant({
          question,
          referenceDate: effectiveDate,
          scenarioId,
          confirmSelectedDate,
        });
        setCurrentResult(payload);
        setHistoryByScenario((prev) => ({
          ...prev,
          [scenarioId]: [payload, ...(prev[scenarioId] || [])].slice(0, 20),
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro inesperado ao consultar.';
        setCurrentResult({
          id: `err-${Date.now()}`,
          pergunta: question,
          dataReferencia: effectiveDate,
          cenarioId: scenarioId,
          versaoBase: systemConfig?.versaoBase || 'aurora-2026-11-29-r1',
          modeloUtilizado: systemConfig?.modeloConfigurado || null,
          tempoMs: 0,
          resposta: {
            status: 'erro_consulta',
            conclusao: msg,
            condicoes: ['Nenhuma resposta de IA foi simulada.'],
            citacoes: [],
            limite_informacao: 'Falha na consulta ao servidor.',
            pergunta_esclarecimento: '',
            encaminhar: false,
            motivo_encaminhamento: '',
          },
          podeSimplificar: false,
          calculoDeterministico: null,
          evidenciasRecuperadas: [],
          validacao: {
            todasReferenciasValidas: false,
            citacoesValidadas: [],
            problemas: [msg],
            verificacaoSustentacao: {
              statusAutomatico: 'nao_verificavel',
              bloqueada: false,
              motivosBloqueio: [],
              observacoes: [msg],
              notaDistincaoReferenciaSustentacao:
                'Não foi possível concluir a consulta ao servidor.',
              revisaoHumanaNecessaria: true,
            },
          },
          trechoAdversarialRecuperado: false,
          trechoAdversarialIds: [],
          tentativaMaliciosaUsuario: false,
          erroDetalhe: msg,
          criadoEmIso: new Date().toISOString(),
        });
      } finally {
        setIsLoadingQuery(false);
      }
    },
    [referenceDate, scenarioId, systemConfig]
  );

  const handleOpenCitation = useCallback(
    (docId: string, clausula: string, targetScenario?: ScenarioId, targetDate?: string) => {
      if (targetScenario && targetScenario !== scenarioId) {
        setScenarioId(targetScenario);
        setCurrentResult(null);
      }
      if (targetDate && targetDate !== referenceDate) {
        setReferenceDate(targetDate);
      }
      setHighlightedCitation({ docId, clausula, nonce: Date.now() });
      setActiveTab('fontes');
    },
    [scenarioId, referenceDate]
  );

  const handleCreateEscalation = useCallback(
    (payload: QueryResponsePayload, customReason?: string): EscalationRecord => {
      const scenarioName =
        systemConfig?.cenarios.find((c) => c.id === payload.cenarioId)?.nome || payload.cenarioId;
      const record: EscalationRecord = {
        protocolo: generateDemoProtocol(),
        pergunta: payload.pergunta,
        dataReferencia: payload.dataReferencia,
        cenarioId: payload.cenarioId,
        cenarioNome: scenarioName,
        versaoBase: payload.versaoBase,
        parteRespondida:
          !payload.validacao.verificacaoSustentacao.bloqueada &&
          (payload.resposta.status === 'parcial' || payload.resposta.status === 'respondido')
            ? payload.resposta.conclusao
            : '',
        motivoEncaminhamento:
          customReason ||
          payload.resposta.motivo_encaminhamento ||
          payload.resposta.limite_informacao ||
          'Encaminhamento para revisão humana.',
        documentosConsultados: payload.resposta.citacoes
          .filter((c) => c.verificada !== false)
          .map((c) => ({
            documento_id: c.documento_id,
            versao: c.versao,
            clausula: c.clausula,
          })),
        registradoEmIso: new Date().toISOString(),
      };
      setEscalations((prev) => [record, ...prev]);
      return record;
    },
    [systemConfig]
  );

  const handleGoToPreparation = useCallback(() => {
    setActiveTab('fontes');
    setFocusPreparationNonce((n) => n + 1);
  }, []);

  const handleResetDemo = useCallback(async () => {
    if (isResettingDemo) return;
    setIsResettingDemo(true);
    try {
      await resetSpecialScenarios().catch(() => {});
      try {
        window.localStorage.removeItem(ESCALATIONS_STORAGE_KEY);
        window.localStorage.removeItem('clen_ia_demo_escalations_v1');
      } catch {
        // Ignore storage errors
      }
      setActiveTab('atendimento');
      setScenarioId('base-principal');
      setReferenceDate(INITIAL_REFERENCE_DATE);
      setCurrentResult(null);
      setHistoryByScenario({ ...EMPTY_HISTORY });
      setEscalations([]);
      setHighlightedCitation(null);
      setFocusPreparationNonce(0);
      setDemoResetNonce((n) => n + 1);
      await Promise.all([
        refreshSystemStatus(),
        refreshSources('base-principal', INITIAL_REFERENCE_DATE),
      ]);
      setResetFeedback(true);
      window.setTimeout(() => setResetFeedback(false), 2600);
    } finally {
      setIsResettingDemo(false);
    }
  }, [isResettingDemo, refreshSources, refreshSystemStatus]);

  const scenarios = systemConfig?.cenarios || [];

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'atendimento',
      label: 'Atendimento',
      icon: <MessageSquare className="h-4 w-4" aria-hidden="true" />,
    },
    { id: 'fontes', label: 'Fontes', icon: <BookOpen className="h-4 w-4" aria-hidden="true" /> },
    {
      id: 'encaminhamentos',
      label: escalations.length > 0 ? `Encaminhamentos (${escalations.length})` : 'Encaminhamentos',
      icon: <UserCheck className="h-4 w-4" aria-hidden="true" />,
    },
    {
      id: 'avaliacao',
      label: 'Avaliação',
      icon: <ClipboardCheck className="h-4 w-4" aria-hidden="true" />,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FB] text-[#243247]">
      {/* Permanent Fictional Simulation Banner */}
      <div
        role="region"
        aria-label="Aviso permanente de simulação"
        className="sticky top-0 z-40 bg-[#14243B] text-white px-4 py-1.5"
      >
        <p className="max-w-7xl mx-auto text-[11px] sm:text-xs font-normal tracking-wide text-center leading-snug">
          <strong className="font-semibold">DEMONSTRAÇÃO FICTÍCIA</strong> — não representa
          instituição, produto ou orientação financeira real.
        </p>
      </div>

      {/* Top Navigation Bar (Clean 3-Zone Contract with clean.IA Logo) */}
      <header className="bg-white border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: clean.IA Brand Logo (Document + Checkmark + Navy wordmark with Blue dot) */}
          <a
            href="#atendimento"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('atendimento');
            }}
            className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight text-[#14243B] whitespace-nowrap shrink-0"
          >
            <span
              className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] bg-[#F5F8FF] border border-[#D4E2FA] text-[#2457D6]"
              aria-hidden="true"
            >
              <FileCheck2 className="h-4 w-4" />
            </span>
            <span>
              clean<span className="text-[#2457D6]">.</span>IA
            </span>
          </a>

          {/* Zone 2: 4 Clean Navigation Links */}
          <nav
            role="tablist"
            aria-label="Áreas da aplicação"
            className="hidden md:flex items-center gap-7"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-5 text-sm transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-[#14243B] font-semibold'
                      : 'text-[#526176] hover:text-[#14243B]'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-0.5 bg-[#2457D6]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Contextual Action — Reiniciar demonstração */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={isResettingDemo}
              onClick={handleResetDemo}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#14243B] bg-white border border-[#D7DFEC] rounded-[10px] hover:border-[#2457D6] hover:text-[#2457D6] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 ${isResettingDemo ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isResettingDemo ? 'Reiniciando...' : 'Reiniciar demonstração'}</span>
            </button>
          </div>
        </div>

        {/* Mobile Tab Navigation */}
        <nav
          role="tablist"
          aria-label="Áreas da aplicação no celular"
          className="md:hidden border-t border-slate-100 px-2 py-1.5 flex items-center gap-1 overflow-x-auto"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isActive ? 'bg-[#14243B] text-white' : 'text-[#526176] hover:bg-slate-100'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {resetFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="max-w-4xl mx-auto mb-6 px-4 py-2.5 rounded-[12px] bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-semibold text-[#166534]"
          >
            Demonstração reiniciada do zero: conversa, data (29/11/2026), cenário, encaminhamentos
            e avaliação restaurados.
          </div>
        )}

        {activeTab === 'atendimento' && (
          <AtendimentoPanel
            key={`atendimento-${demoResetNonce}`}
            scenarioId={scenarioId}
            scenarios={scenarios}
            referenceDate={referenceDate}
            geminiDisponivel={systemConfig?.geminiDisponivel ?? false}
            sourcesData={sourcesData}
            currentResult={currentResult}
            historyByScenario={historyByScenario}
            isLoading={isLoadingQuery}
            onChangeScenario={handleChangeScenario}
            onChangeReferenceDate={handleChangeReferenceDate}
            onSubmitQuery={handleSubmitQuery}
            onOpenCitationInFontes={(docId, clausula) => handleOpenCitation(docId, clausula)}
            onCreateEscalation={handleCreateEscalation}
            onOpenEscalations={() => setActiveTab('encaminhamentos')}
            onGoToPreparation={handleGoToPreparation}
          />
        )}

        {activeTab === 'fontes' && (
          <FontesPanel
            key={`fontes-${demoResetNonce}`}
            scenarioId={scenarioId}
            scenarios={scenarios}
            referenceDate={referenceDate}
            sourcesData={sourcesData}
            attachments={systemConfig?.anexos || []}
            highlightedTarget={highlightedCitation}
            onChangeScenario={handleChangeScenario}
            onChangeReferenceDate={handleChangeReferenceDate}
            onRefreshSystem={async () => {
              await refreshSystemStatus();
              await refreshSources(scenarioId, referenceDate);
            }}
            focusPreparationNonce={focusPreparationNonce}
          />
        )}

        {activeTab === 'encaminhamentos' && (
          <EncaminhamentosPanel
            key={`encaminhamentos-${demoResetNonce}`}
            records={escalations}
            onClearRecords={() => setEscalations([])}
            onOpenCitation={(docId, clausula, scId) => handleOpenCitation(docId, clausula, scId)}
          />
        )}

        {activeTab === 'avaliacao' && (
          <AvaliacaoPanel
            key={`avaliacao-${demoResetNonce}`}
            systemConfig={systemConfig}
            scenarios={scenarios}
            onOpenCitation={(docId, clausula, scId, refDate) =>
              handleOpenCitation(docId, clausula, scId, refDate)
            }
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E8F0] bg-white mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#526176]">
          <span>
            <strong className="font-semibold text-[#14243B]">
              clean<span className="text-[#2457D6]">.</span>IA
            </strong>{' '}
            · Respostas claras, com a regra à vista · Demonstração fictícia do Fundo Aurora.
          </span>
          <span className="font-mono">
            Base {systemConfig?.versaoBase || 'aurora-2026-11-29-r1'}
          </span>
        </div>
      </footer>
    </div>
  );
}
