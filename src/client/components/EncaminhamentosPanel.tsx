import React, { useMemo, useState } from 'react';
import { BookOpen, Download, Info, Trash2, UserCheck } from 'lucide-react';
import { formatCalendarDatePtBr } from '../../shared/calendar.js';
import type { EscalationRecord, ScenarioId } from '../../shared/types.js';
import { downloadJsonFile } from '../api.js';

interface EncaminhamentosPanelProps {
  records: EscalationRecord[];
  onClearRecords: () => void;
  onOpenCitation: (docId: string, clausula: string, scenarioId: ScenarioId) => void;
}

export const EncaminhamentosPanel: React.FC<EncaminhamentosPanelProps> = ({
  records,
  onClearRecords,
  onOpenCitation,
}) => {
  const [filterScenario, setFilterScenario] = useState<string>('todos');

  const filtered = useMemo(() => {
    if (filterScenario === 'todos') return records;
    return records.filter((r) => r.cenarioId === filterScenario);
  }, [records, filterScenario]);

  const handleExport = () => {
    downloadJsonFile(`clean-ia-encaminhamentos-${new Date().toISOString().slice(0, 10)}.json`, {
      aviso: 'Encaminhamentos simulados registrados localmente. Nenhuma mensagem foi enviada a uma equipe externa.',
      exportadoEmIso: new Date().toISOString(),
      totalRegistros: filtered.length,
      registros: filtered,
    });
  };

  return (
    <div className="space-y-6">
      {/* Permanent simulation notice */}
      <div className="p-4 rounded-xl bg-[#FDF8EC] border border-[#E5C97B] text-sm text-[#5C4108] flex items-start gap-3">
        <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#9A6B0C]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold text-[#0B1739]">
            Encaminhamento simulado registrado localmente. Nenhuma mensagem foi enviada a uma equipe externa.
          </p>
          <p className="text-xs text-[#6E4B0A]">
            Todos os protocolos possuem prefixo <span className="font-mono font-semibold">DEMO</span>.
            Não informe CPF, dados bancários ou documentos pessoais nesta demonstração.
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="esc-filter" className="text-xs font-semibold text-[#0B1739]">
            Filtrar por cenário
          </label>
          <select
            id="esc-filter"
            value={filterScenario}
            onChange={(e) => setFilterScenario(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg text-[#0B1739]"
          >
            <option value="todos">Todos os cenários ({records.length})</option>
            <option value="base-principal">Base principal</option>
            <option value="copia-remocao">Remoção da tabela</option>
            <option value="copia-futura">Versão futura</option>
            <option value="copia-conflito">Conflito entre tabelas</option>
            <option value="copia-adversarial">Anexo adversarial</option>
            <option value="copia-faq-divergente">FAQ divergente</option>
          </select>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2457D6] rounded-[10px] hover:bg-[#1D47B5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Exportar JSON
          </button>
          {records.length > 0 && (
            <button
              type="button"
              onClick={onClearRecords}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Limpar registros locais
            </button>
          )}
        </div>
      </div>

      {/* Records List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <UserCheck className="h-7 w-7 text-slate-400 mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#0B1739]">
            Nenhum encaminhamento simulado registrado
          </h3>
          <p className="text-xs text-[#526176] max-w-md mx-auto leading-relaxed">
            Quando uma consulta apresentar lacuna documental, conflito não resolvido ou divergência
            cadastral, clique em “Registrar revisão humana” na aba Atendimento para gerar um
            protocolo com prefixo DEMO.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((rec) => (
            <article
              key={rec.protocolo}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-[#0B1739]">{rec.protocolo}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="text-slate-600">Cenário: {rec.cenarioNome}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-mono text-slate-600">Base {rec.versaoBase}</span>
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  Ref.: {formatCalendarDatePtBr(rec.dataReferencia)} · Registrado em{' '}
                  {new Date(rec.registradoEmIso).toLocaleString('pt-BR')}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold text-slate-500">Pergunta</h4>
                  <p className="text-[#0B1739] font-medium">{rec.pergunta}</p>
                </div>

                <div className="space-y-1">
                  <h4 className="text-xs font-semibold text-slate-500">Motivo do encaminhamento</h4>
                  <p className="text-[#0B1739]">{rec.motivoEncaminhamento}</p>
                </div>
              </div>

              {rec.parteRespondida && (
                <div className="space-y-1 text-sm">
                  <h4 className="text-xs font-semibold text-slate-500">Parte respondida</h4>
                  <p className="text-slate-700">{rec.parteRespondida}</p>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-semibold text-slate-500">
                  Documentos e cláusulas consultados ({rec.documentosConsultados.length})
                </h4>
                {rec.documentosConsultados.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhuma cláusula aplicável localizada.</p>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {rec.documentosConsultados.map((d, idx) => (
                      <button
                        key={`${d.documento_id}-${d.clausula}-${idx}`}
                        type="button"
                        onClick={() => onOpenCitation(d.documento_id, d.clausula, rec.cenarioId)}
                        className="inline-flex items-center gap-1.5 text-xs font-mono text-[#0B1739] underline decoration-[#66C7F4] underline-offset-4 hover:text-[#1D4ED8]"
                      >
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                        {d.documento_id} v{d.versao} #{d.clausula}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
