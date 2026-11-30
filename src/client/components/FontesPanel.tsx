import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  FileText,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { formatCalendarDatePtBr } from '../../shared/calendar.js';
import type {
  AttachmentCheck,
  DocumentWithValidity,
  ScenarioDefinition,
  ScenarioId,
} from '../../shared/types.js';
import type { SourcesResponse } from '../api.js';
import { resetSpecialScenarios, uploadSpecialScenariosFile } from '../api.js';
import { VALIDITY_META } from '../statusLabels.js';

interface FontesPanelProps {
  scenarioId: ScenarioId;
  scenarios: ScenarioDefinition[];
  referenceDate: string;
  sourcesData: SourcesResponse | null;
  attachments: AttachmentCheck[];
  highlightedTarget: { docId: string; clausula: string; nonce: number } | null;
  onChangeScenario: (next: ScenarioId) => void;
  onChangeReferenceDate: (next: string) => void;
  onRefreshSystem: () => Promise<void>;
  focusPreparationNonce: number;
}

export const FontesPanel: React.FC<FontesPanelProps> = ({
  scenarioId,
  scenarios,
  referenceDate,
  sourcesData,
  attachments,
  highlightedTarget,
  onChangeScenario,
  onChangeReferenceDate,
  onRefreshSystem,
  focusPreparationNonce,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [uploadStatus, setUploadStatus] = useState<{
    type: 'idle' | 'success' | 'error';
    message: string;
  }>({ type: 'idle', message: '' });
  const [uploading, setUploading] = useState(false);

  const prepRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const docs: DocumentWithValidity[] = sourcesData?.documentos || [];

  // Keep selected doc synchronized with scenario or citation click
  useEffect(() => {
    if (highlightedTarget && docs.some((d) => d.id === highlightedTarget.docId)) {
      setSelectedDocId(highlightedTarget.docId);
      setTimeout(() => {
        const elId = `clause-${highlightedTarget.docId}-${highlightedTarget.clausula}`;
        const el = document.getElementById(elId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus?.();
        }
      }, 100);
      return;
    }

    if (docs.length > 0 && !docs.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(docs[0].id);
    }
  }, [highlightedTarget, docs, selectedDocId]);

  useEffect(() => {
    if (focusPreparationNonce > 0 && prepRef.current) {
      prepRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusPreparationNonce]);

  const activeDoc = docs.find((d) => d.id === selectedDocId) || docs[0] || null;

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadStatus({ type: 'idle', message: '' });
    try {
      const text = await file.text();
      const result = await uploadSpecialScenariosFile(file.name, text);
      await onRefreshSystem();
      setUploadStatus({
        type: 'success',
        message: `${result.documentosExtraidos.length} documento(s) extraído(s): ${result.documentosExtraidos
          .map((d) => d.id)
          .join(', ')}. Seções de orientação ao avaliador foram descartadas.`,
      });
    } catch (err) {
      setUploadStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao processar arquivo.',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResetSpecial = async () => {
    await resetSpecialScenarios();
    await onRefreshSystem();
    setUploadStatus({
      type: 'idle',
      message: 'Documentos especiais importados manualmente foram limpos.',
    });
  };

  return (
    <div className="space-y-8">
      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="sources-scenario" className="block text-xs font-semibold text-[#0B1739] mb-1">
              Cenário exibido
            </label>
            <select
              id="sources-scenario"
              value={scenarioId}
              onChange={(e) => onChangeScenario(e.target.value as ScenarioId)}
              className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-[#0B1739]"
            >
              {scenarios.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.nome}
                  {sc.disponivel ? '' : ' (Pendente)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sources-date" className="block text-xs font-semibold text-[#0B1739] mb-1">
              Data de referência
            </label>
            <div className="relative">
              <Calendar
                className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="sources-date"
                type="date"
                value={referenceDate}
                onChange={(e) => e.target.value && onChangeReferenceDate(e.target.value)}
                className="h-10 pl-9 pr-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-[#0B1739]"
              />
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-600 tabular-nums">
          Situação avaliada para{' '}
          <strong className="font-mono text-[#0B1739]">{formatCalendarDatePtBr(referenceDate)}</strong>{' '}
          · {docs.length} documento(s) no cenário
        </div>
      </div>

      {/* Removed / Conflict Scenario Alerts */}
      {sourcesData?.documentoRemovido && (
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-700">
          <strong className="text-[#0B1739]">Documento removido neste cenário:</strong>{' '}
          <span className="font-mono">{sourcesData.documentoRemovido}</span> não faz parte desta
          lista, não entra no índice de busca e nunca é enviado ao modelo.
        </div>
      )}

      {sourcesData?.conflitoDetectado?.conflitoNaoResolvido && (
        <div className="p-4 rounded-xl bg-[#FEF3F2] border border-[#F5C2B8] text-sm text-[#8A2C17]">
          <strong>Conflito de mesma autoridade detectado:</strong>{' '}
          {sourcesData.conflitoDetectado.resumo}
        </div>
      )}

      {/* Document Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Document List */}
        <nav
          aria-label="Lista de documentos do cenário"
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden"
        >
          {docs.map((doc) => {
            const isSelected = activeDoc?.id === doc.id;
            const valMeta = VALIDITY_META[doc.vigenciaNaData];
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => setSelectedDocId(doc.id)}
                className={`w-full text-left p-4 transition-colors ${
                  isSelected ? 'bg-[#F5F8FF]' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#14243B]">{doc.id}</span>
                  <span className="font-mono text-[11px] text-[#526176]">v{doc.versao}</span>
                </div>
                <p className="text-sm font-semibold text-[#14243B] mt-1">{doc.titulo}</p>
                <div className="mt-2 text-xs text-[#526176] tabular-nums">
                  Vigência: {formatCalendarDatePtBr(doc.inicioVigencia)} até{' '}
                  {doc.fimVigencia ? formatCalendarDatePtBr(doc.fimVigencia) : 'sem término'}
                </div>
                <div className={`mt-1 text-xs font-semibold ${valMeta.textClass}`}>
                  {valMeta.label}
                </div>
                {doc.relacaoDocumental && (
                  <p className="mt-1 text-[11px] text-[#526176] leading-snug">
                    {doc.relacaoDocumental}
                  </p>
                )}
              </button>
            );
          })}
        </nav>

        {/* Full Document & Clauses Viewer */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
          {!activeDoc ? (
            <p className="text-sm text-slate-500">Selecione um documento para inspecionar.</p>
          ) : (
            <>
              <header className="pb-4 border-b border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#0B1739]">
                    {activeDoc.id} · Versão {activeDoc.versao}
                  </span>
                  <span
                    className={`text-xs font-semibold ${VALIDITY_META[activeDoc.vigenciaNaData].textClass}`}
                  >
                    {VALIDITY_META[activeDoc.vigenciaNaData].label}
                  </span>
                </div>
                <h2 className="text-lg font-bold text-[#0B1739]">{activeDoc.titulo}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-slate-600 tabular-nums">
                  <div>
                    <span className="text-slate-500 block">Início da vigência</span>
                    <strong className="font-mono text-[#14243B]">
                      {formatCalendarDatePtBr(activeDoc.inicioVigencia)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Fim da vigência</span>
                    <strong className="font-mono text-[#14243B]">
                      {activeDoc.fimVigencia
                        ? `${formatCalendarDatePtBr(activeDoc.fimVigencia)} (inclusive)`
                        : activeDoc.fimVigenciaTexto}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Situação na data consultada</span>
                    <strong className="text-[#14243B]">{activeDoc.motivoVigencia}</strong>
                  </div>
                </div>
                {(activeDoc.relacaoDocumental || activeDoc.prioridadeDeclarada) && (
                  <div className="mt-3 p-3 rounded-lg bg-[#F5F7FB] border border-[#E2E8F0] text-xs text-[#243247] space-y-1">
                    {activeDoc.relacaoDocumental && (
                      <div>
                        <strong className="text-[#14243B]">Relação documental:</strong>{' '}
                        {activeDoc.relacaoDocumental}
                      </div>
                    )}
                    {activeDoc.prioridadeDeclarada && (
                      <div>
                        <strong className="text-[#14243B]">Prioridade declarada:</strong>{' '}
                        {activeDoc.prioridadeDeclarada}
                      </div>
                    )}
                  </div>
                )}
              </header>

              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>Cláusulas e texto integral ({activeDoc.clausulas.length})</span>
                </div>

                <div className="space-y-3">
                  {activeDoc.clausulas.map((cl) => {
                    const isHighlighted =
                      highlightedTarget &&
                      highlightedTarget.docId === activeDoc.id &&
                      highlightedTarget.clausula.toLowerCase() === cl.clausula.toLowerCase();
                    const isSupersededClause =
                      activeDoc.vigenciaNaData === 'substituido_parcialmente' &&
                      (activeDoc.clausulasSubstituidas || []).includes(cl.clausula);
                    const isInheritedClause =
                      activeDoc.vigenciaNaData === 'substituido_parcialmente' &&
                      (activeDoc.clausulasHerdadasMantidas || []).includes(cl.clausula);

                    return (
                      <div
                        key={`${activeDoc.id}-${cl.clausula}`}
                        id={`clause-${activeDoc.id}-${cl.clausula}`}
                        tabIndex={-1}
                        className={`p-4 rounded-[12px] border transition-colors ${
                          isHighlighted
                            ? 'bg-[#FFFBEB] border-[#FDE68A] ring-2 ring-[#92400E]/20'
                            : isSupersededClause
                              ? 'bg-slate-50 border-slate-200 opacity-75'
                              : 'bg-[#F9FBFE] border-[#E2E8F0]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#14243B]">
                              #{cl.clausula}
                            </span>
                            <span className="text-sm font-semibold text-[#14243B]">{cl.titulo}</span>
                            {isSupersededClause && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E]">
                                Substituída por {activeDoc.substituidoPorDocId} (não aplicável nesta data)
                              </span>
                            )}
                            {isInheritedClause && (
                              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-[#F5F8FF] border border-[#C7D7F7] text-[#2457D6]">
                                Disposição compatível mantida ({activeDoc.substituidoPorDocId}#9.2)
                              </span>
                            )}
                          </div>
                          {cl.secao && (
                            <span className="text-[11px] text-[#526176]">{cl.secao}</span>
                          )}
                        </div>
                        <p className="text-[15px] text-[#243247] whitespace-pre-line leading-[1.6]">
                          {cl.texto}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Base Preparation & Attachment Audit Section */}
      <section
        ref={prepRef}
        aria-label="Preparação da base e conferência de anexos"
        className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#0B1739]">
              Preparação da base e conferência de anexos
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Verifica todos os arquivos esperados para a base principal, o gabarito isolado de
              avaliação e os cenários especiais. Quando algum anexo está ausente, a pendência é
              exibida explicitamente sem inventar conteúdo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.txt"
              onChange={handleFileSelected}
              className="sr-only"
              id="upload-special-scenarios"
            />
            <label
              htmlFor="upload-special-scenarios"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] cursor-pointer transition-colors whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {uploading ? 'Processando...' : 'Importar cenarios-especiais.md'}
            </label>
            <button
              type="button"
              onClick={handleResetSpecial}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Restaurar padrão
            </button>
          </div>
        </div>

        {uploadStatus.message && (
          <div
            role="status"
            className={`p-3.5 rounded-lg text-xs border ${
              uploadStatus.type === 'error'
                ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                : uploadStatus.type === 'success'
                  ? 'bg-[#EEF8F4] border-[#B9E2D2] text-[#0B4F3A]'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            {uploadStatus.message}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">Arquivo esperado</th>
                <th className="py-2.5 px-4 font-semibold">Finalidade</th>
                <th className="py-2.5 px-4 font-semibold">Situação</th>
                <th className="py-2.5 pl-4 font-semibold">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attachments.map((att) => (
                <tr key={att.arquivoEsperado} className="hover:bg-slate-50/70">
                  <td className="py-3 pr-4 font-mono font-medium text-[#0B1739] whitespace-nowrap">
                    <span className="inline-flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      {att.arquivoEsperado}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                    {att.tipo === 'base_principal'
                      ? 'Base principal'
                      : att.tipo === 'avaliacao'
                        ? 'Exclusivo da avaliação'
                        : 'Cenários especiais'}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {att.presente ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B5D42]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Carregado
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#9A6B0C]">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Pendente (ausente)
                      </span>
                    )}
                  </td>
                  <td className="py-3 pl-4 text-slate-600 leading-relaxed">{att.observacao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
