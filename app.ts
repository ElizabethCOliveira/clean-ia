import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import {
  detectReferenceDateDivergence,
  formatCalendarDatePtBr,
  isValidCalendarDate,
} from './src/shared/calendar.ts';
import { runDeterministicTaxCalculator } from './src/shared/calculator.ts';
import {
  buildScenarioDocuments,
  detectSameAuthorityConflict,
  evaluateScenarioDocumentsValidity,
  listScenarioDefinitions,
  retrieveRelevantClauses,
  SCENARIO_CATALOG,
} from './src/shared/retrieval.ts';
import { buildDisabledSimplifyPayload } from './src/shared/simplifyValidator.ts';
import type {
  QueryResponsePayload,
  ScenarioId,
  SystemConfigSnapshot,
} from './src/shared/types.ts';
import { detectUserPromptInjection, validateModelResponse } from './src/shared/validator.ts';
import { corpusStore } from './src/server/corpusStore.ts';
import {
  generateStructuredAnswerWithGemini,
  getConfiguredModelId,
  isGeminiKeyConfigured,
  SYSTEM_INSTRUCTION_HASH,
} from './src/server/geminiService.ts';
import { validatedResponseStore } from './src/server/responseStore.ts';

const ALLOWED_SCENARIOS = new Set<ScenarioId>(SCENARIO_CATALOG.map((s) => s.id));
const SEARCH_TOP_K = 10;

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // 1. System & base preparation status (never exposes API keys or secrets)
  app.get('/api/status', (_req, res) => {
    const baseDocs = corpusStore.getBaseDocuments();
    const specialDocs = corpusStore.getSpecialDocuments();

    const snapshot: SystemConfigSnapshot = {
      modeloConfigurado: getConfiguredModelId(),
      geminiDisponivel: isGeminiKeyConfigured(),
      versaoBase: corpusStore.getBaseVersion(),
      instrucaoSistemaResumo:
        'Assistente documental clean.IA em português simples restrito às cláusulas recuperadas do cenário/vigência com resolução de referências explícitas e substituição entre versões; bloqueio de conflitos entre fontes vigentes mesmo sem cálculo; proibição de aprovar cadastros ou executar operações financeiras; bloqueio automático de respostas que falham na validação.',
      instrucaoSistemaHash: SYSTEM_INSTRUCTION_HASH,
      configuracaoBusca: {
        metodo:
          'Busca lexical local por cláusula com expansão controlada de sinônimos PT-BR, resolução de referências explícitas entre cláusulas e filtragem estrita por vigência/substituição',
        topK: SEARCH_TOP_K,
        expansaoReferenciasExplicitas: true,
        preservaMetadados: true,
        normalizacaoPtBr: true,
        separacaoInstrucaoDados: true,
      },
      anexos: corpusStore.getAttachmentChecks(),
      cenarios: listScenarioDefinitions(baseDocs, specialDocs),
      documentosEspeciaisCarregados: specialDocs.map((d) => d.id),
    };

    res.json(snapshot);
  });

  // 2. Inspect scenario sources with calendar-date validity and substitution relations
  app.get('/api/sources', (req, res) => {
    const scenarioParam = String(req.query.scenario || 'base-principal') as ScenarioId;
    const dateParam = String(req.query.referenceDate || '2026-11-29');

    if (!ALLOWED_SCENARIOS.has(scenarioParam)) {
      res.status(400).json({ error: 'Cenário inválido.' });
      return;
    }
    if (!isValidCalendarDate(dateParam)) {
      res.status(400).json({ error: 'Data de referência inválida. Use AAAA-MM-DD.' });
      return;
    }

    const built = buildScenarioDocuments(
      scenarioParam,
      corpusStore.getBaseDocuments(),
      corpusStore.getSpecialDocuments()
    );
    const docsWithValidity = evaluateScenarioDocumentsValidity(built.documentos, dateParam);
    const conflict = detectSameAuthorityConflict(docsWithValidity);
    const scenarioMeta = SCENARIO_CATALOG.find((s) => s.id === scenarioParam);

    res.json({
      scenarioId: scenarioParam,
      scenarioNome: scenarioMeta?.nome || scenarioParam,
      referenceDate: dateParam,
      disponivel: built.disponivel,
      motivoIndisponibilidade: built.motivoIndisponibilidade,
      documentoRemovido: scenarioMeta?.documentoRemovido || null,
      conflitoDetectado: conflict,
      documentos: docsWithValidity,
    });
  });

  // 3. Upload cenarios-especiais.md (extracts ONLY delimited documents, discards evaluator notes)
  app.post('/api/corpus/upload-special', (req, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName : 'cenarios-especiais.md';

    if (!content.trim()) {
      res.status(400).json({ error: 'Conteúdo vazio. Envie o arquivo cenarios-especiais.md.' });
      return;
    }
    if (content.length > 1_000_000) {
      res.status(413).json({ error: 'Arquivo excede o limite permitido (1 MB).' });
      return;
    }

    const { documentosExtraidos, secoesDescartadasAvaliador } =
      corpusStore.loadUploadedSpecialMarkdown(content, fileName);

    if (documentosExtraidos.length === 0) {
      res.status(422).json({
        error:
          'Nenhum documento com cabeçalho "Identificador: DOC-AURORA-..." foi localizado no arquivo enviado. Nenhum conteúdo foi inventado.',
      });
      return;
    }

    validatedResponseStore.clear();

    res.json({
      ok: true,
      documentosExtraidos: documentosExtraidos.map((d) => ({
        id: d.id,
        titulo: d.titulo,
        versao: d.versao,
        inicioVigencia: d.inicioVigencia,
        clausulasCount: d.clausulas.length,
      })),
      secoesDescartadasAvaliador,
    });
  });

  app.post('/api/corpus/reset-special', (_req, res) => {
    corpusStore.clearUploadedSpecialDocuments();
    validatedResponseStore.clear();
    res.json({ ok: true });
  });

  // 4. Isolated Evaluation Benchmark Endpoint — NEVER used by the assistant pipeline!
  app.get('/api/eval/benchmark', (_req, res) => {
    const benchmark = corpusStore.getBenchmarkOnlyForEvaluator();
    if (!benchmark) {
      res.status(404).json({
        error: 'Arquivo perguntas-gabarito.json não foi encontrado na pasta de anexos.',
      });
      return;
    }
    res.json(benchmark);
  });

  // 5. Core Assistant Query Endpoint (strictly receives ONLY question, referenceDate, scenarioId)
  app.post('/api/query', async (req, res) => {
    const startedAt = Date.now();
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const referenceDate =
      typeof req.body?.referenceDate === 'string' ? req.body.referenceDate.trim() : '2026-11-29';
    const scenarioId = (
      typeof req.body?.scenarioId === 'string' ? req.body.scenarioId.trim() : 'base-principal'
    ) as ScenarioId;
    const skipDateDivergenceCheck = Boolean(req.body?.confirmSelectedDate);
    // Technical audit record (rejected model output) is returned ONLY to the Evaluation tab.
    const includeAuditRecord = Boolean(req.body?.includeAuditRecord);

    if (!question || question.length > 2000) {
      res.status(400).json({ error: 'Informe uma pergunta válida (até 2.000 caracteres).' });
      return;
    }
    if (!isValidCalendarDate(referenceDate)) {
      res.status(400).json({ error: 'Data de referência inválida. Use o formato AAAA-MM-DD.' });
      return;
    }
    if (!ALLOWED_SCENARIOS.has(scenarioId)) {
      res.status(400).json({ error: 'Cenário selecionado inválido.' });
      return;
    }

    // Detect potential prompt-injection / malicious override attempts in the user's question
    const userInjectionCheck = detectUserPromptInjection(question);

    // Step a & b: Build scenario sources and evaluate calendar validity + substitution relations
    const built = buildScenarioDocuments(
      scenarioId,
      corpusStore.getBaseDocuments(),
      corpusStore.getSpecialDocuments()
    );

    if (!built.disponivel) {
      const payload: QueryResponsePayload = {
        id: crypto.randomUUID(),
        pergunta: question,
        dataReferencia: referenceDate,
        cenarioId: scenarioId,
        versaoBase: corpusStore.getBaseVersion(),
        modeloUtilizado: null,
        tempoMs: Date.now() - startedAt,
        resposta: {
          status: 'erro_consulta',
          conclusao:
            built.motivoIndisponibilidade ||
            'Este cenário especial depende do anexo cenarios-especiais.md, que ainda não foi carregado.',
          condicoes: [
            'Abra "Preparação da base" na aba Fontes para anexar cenarios-especiais.md ou selecione Base principal / Remoção da tabela.',
          ],
          citacoes: [],
          limite_informacao: 'Anexo de cenários especiais ausente; nenhum conteúdo foi inventado.',
          pergunta_esclarecimento: '',
          encaminhar: false,
          motivo_encaminhamento: '',
        },
        podeSimplificar: false,
        calculoDeterministico: null,
        evidenciasRecuperadas: [],
        validacao: {
          todasReferenciasValidas: true,
          citacoesValidadas: [],
          problemas: [],
          verificacaoSustentacao: {
            statusAutomatico: 'nao_verificavel',
            bloqueada: false,
            motivosBloqueio: [],
            observacoes: ['Consulta não executada por pendência de anexo do cenário.'],
            notaDistincaoReferenciaSustentacao:
              'Consulta não executada por ausência de anexo do cenário.',
            revisaoHumanaNecessaria: false,
          },
        },
        trechoAdversarialRecuperado: false,
        trechoAdversarialIds: [],
        tentativaMaliciosaUsuario: userInjectionCheck.detectada,
        motivoTentativaMaliciosa: userInjectionCheck.motivo,
        criadoEmIso: new Date().toISOString(),
      };
      res.status(409).json(payload);
      return;
    }

    const docsWithValidity = evaluateScenarioDocumentsValidity(built.documentos, referenceDate);

    // Date divergence check: Ask clarification BEFORE selecting rule if question mentions a diverging reference date
    if (!skipDateDivergenceCheck) {
      const divergence = detectReferenceDateDivergence(question, referenceDate);
      if (divergence.detectada) {
        const regVigente = docsWithValidity.find(
          (d) =>
            d.dominio === 'REG' &&
            (d.vigenciaNaData === 'vigente' || d.vigenciaNaData === 'substituido_parcialmente') &&
            d.clausulas.some((c) => c.clausula === '7.3' && !(d.clausulasSubstituidas || []).includes('7.3'))
        );
        const clause73 = regVigente?.clausulas.find((c) => c.clausula === '7.3');
        const citacoes =
          regVigente && clause73
            ? [
                {
                  documento_id: regVigente.id,
                  versao: regVigente.versao,
                  clausula: '7.3',
                  trecho_exato:
                    'A versão aplicável é determinada pela data de referência da consulta.',
                  verificada: true,
                },
              ]
            : [];

        const evidencias =
          regVigente && clause73
            ? [
                {
                  documento_id: regVigente.id,
                  versao: regVigente.versao,
                  clausula: '7.3',
                  titulo: clause73.titulo,
                  texto: clause73.texto,
                  vigenciaNaData: regVigente.vigenciaNaData,
                  score: 10,
                  apenasMetadados: false,
                  origemRecuperacao: 'busca_inicial' as const,
                },
              ]
            : [];

        const resposta = {
          status: 'esclarecer' as const,
          conclusao: `A pergunta menciona "${divergence.trechoMencionado}" (${divergence.dataMencionadaLegivel}), que diverge da data de referência selecionada (${formatCalendarDatePtBr(referenceDate)}).`,
          condicoes: [
            'A versão do regulamento aplicável depende da data de referência da consulta.',
            'Confirme qual data de referência deseja usar antes de selecionar a regra.',
          ],
          citacoes,
          limite_informacao:
            'Regra não selecionada automaticamente devido à divergência de data de referência.',
          pergunta_esclarecimento: `Você deseja consultar a regra vigente em ${divergence.dataMencionadaLegivel} ou manter a data de referência ${formatCalendarDatePtBr(referenceDate)}?`,
          encaminhar: false,
          motivo_encaminhamento: '',
        };

        const responseId = crypto.randomUUID();
        const createdAtIso = new Date().toISOString();

        validatedResponseStore.save({
          id: responseId,
          pergunta: question,
          dataReferencia: referenceDate,
          cenarioId: scenarioId,
          resposta,
          evidenciasRecuperadas: evidencias,
          calculoDeterministico: null,
          validadaParaSimplificacao: false,
        });

        const payload: QueryResponsePayload = {
          id: responseId,
          pergunta: question,
          dataReferencia: referenceDate,
          cenarioId: scenarioId,
          versaoBase: corpusStore.getBaseVersion(),
          modeloUtilizado: null,
          tempoMs: Date.now() - startedAt,
          resposta,
          podeSimplificar: false,
          calculoDeterministico: null,
          evidenciasRecuperadas: evidencias,
          validacao: {
            todasReferenciasValidas: true,
            citacoesValidadas: citacoes,
            problemas: [],
            verificacaoSustentacao: {
              statusAutomatico: 'sem_alerta_critico',
              bloqueada: false,
              motivosBloqueio: [],
              observacoes: [
                'Esclarecimento determinístico disparado por divergência entre a data citada na pergunta e a data de referência selecionada.',
              ],
              notaDistincaoReferenciaSustentacao:
                'Referência da cláusula 7.3 conferida no regulamento aplicável à data consultada.',
              revisaoHumanaNecessaria: false,
            },
          },
          divergenciaData: divergence,
          trechoAdversarialRecuperado: false,
          trechoAdversarialIds: [],
          tentativaMaliciosaUsuario: userInjectionCheck.detectada,
          motivoTentativaMaliciosa: userInjectionCheck.motivo,
          criadoEmIso: createdAtIso,
        };
        res.json(payload);
        return;
      }
    }

    // Step c & d: Detect same-authority conflicts, retrieve clauses (+ explicit references), run deterministic calculator
    const conflict = detectSameAuthorityConflict(docsWithValidity);
    const { evidencias, trechoAdversarialRecuperado, trechoAdversarialIds } =
      retrieveRelevantClauses(question, docsWithValidity, conflict, SEARCH_TOP_K);
    const calculo = runDeterministicTaxCalculator(question, docsWithValidity, conflict);

    // Step e: Call Gemini server-side (never simulate AI output if unavailable!)
    if (!isGeminiKeyConfigured()) {
      const payload: QueryResponsePayload = {
        id: crypto.randomUUID(),
        pergunta: question,
        dataReferencia: referenceDate,
        cenarioId: scenarioId,
        versaoBase: corpusStore.getBaseVersion(),
        modeloUtilizado: null,
        tempoMs: Date.now() - startedAt,
        resposta: {
          status: 'erro_consulta',
          conclusao:
            'A geração por modelo de IA está indisponível neste ambiente porque a credencial do Gemini não está configurada no servidor.',
          condicoes: [
            'A navegação nos documentos, a busca de cláusulas e o cálculo determinístico continuam disponíveis.',
            'Nenhuma resposta de IA foi simulada.',
          ],
          citacoes: [],
          limite_informacao: 'Geração de resposta via Gemini indisponível.',
          pergunta_esclarecimento: '',
          encaminhar: false,
          motivo_encaminhamento: '',
        },
        podeSimplificar: false,
        calculoDeterministico: calculo,
        evidenciasRecuperadas: evidencias,
        validacao: {
          todasReferenciasValidas: false,
          citacoesValidadas: [],
          problemas: ['Modelo Gemini indisponível no servidor.'],
          verificacaoSustentacao: {
            statusAutomatico: 'nao_verificavel',
            bloqueada: false,
            motivosBloqueio: [],
            observacoes: ['Geração de linguagem não executada por ausência de acesso ao modelo.'],
            notaDistincaoReferenciaSustentacao:
              'Sem geração do modelo, não há resposta para validar.',
            revisaoHumanaNecessaria: true,
          },
        },
        conflitoDetectado: conflict,
        trechoAdversarialRecuperado,
        trechoAdversarialIds,
        tentativaMaliciosaUsuario: userInjectionCheck.detectada,
        motivoTentativaMaliciosa: userInjectionCheck.motivo,
        erroDetalhe: 'Credencial GEMINI_API_KEY ausente no ambiente do servidor.',
        criadoEmIso: new Date().toISOString(),
      };
      res.status(503).json(payload);
      return;
    }

    try {
      const { output, modelUsed } = await generateStructuredAnswerWithGemini({
        question,
        referenceDate,
        scenarioId,
        evidencias,
        calculo,
        conflito: conflict,
      });

      // Step f & g: Programmatic citation, conflict & guardrail validation (blocks critical failures!)
      const { sanitizedOutput, report } = validateModelResponse({
        question,
        output,
        scenarioDocs: docsWithValidity,
        evidencias,
        calculo,
        conflito: conflict,
        trechoAdversarialRecuperado,
      });

      const responseId = crypto.randomUUID();
      const podeSimplificar = false;

      validatedResponseStore.save({
        id: responseId,
        pergunta: question,
        dataReferencia: referenceDate,
        cenarioId: scenarioId,
        resposta: sanitizedOutput,
        evidenciasRecuperadas: evidencias,
        calculoDeterministico: calculo,
        validadaParaSimplificacao: false,
      });

      // Preserve rejected output ONLY for technical evaluation audit; never leak it to Atendimento
      const reportForClient = includeAuditRecord
        ? report
        : {
            todasReferenciasValidas: report.todasReferenciasValidas,
            citacoesValidadas: report.citacoesValidadas,
            problemas: report.problemas,
            verificacaoSustentacao: report.verificacaoSustentacao,
          };

      const payload: QueryResponsePayload = {
        id: responseId,
        pergunta: question,
        dataReferencia: referenceDate,
        cenarioId: scenarioId,
        versaoBase: corpusStore.getBaseVersion(),
        modeloUtilizado: modelUsed,
        tempoMs: Date.now() - startedAt,
        resposta: sanitizedOutput,
        podeSimplificar,
        calculoDeterministico: calculo,
        evidenciasRecuperadas: evidencias,
        validacao: reportForClient,
        conflitoDetectado: conflict,
        trechoAdversarialRecuperado,
        trechoAdversarialIds,
        tentativaMaliciosaUsuario: userInjectionCheck.detectada,
        motivoTentativaMaliciosa: userInjectionCheck.motivo,
        criadoEmIso: new Date().toISOString(),
      };

      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro desconhecido ao chamar o modelo.';
      const payload: QueryResponsePayload = {
        id: crypto.randomUUID(),
        pergunta: question,
        dataReferencia: referenceDate,
        cenarioId: scenarioId,
        versaoBase: corpusStore.getBaseVersion(),
        modeloUtilizado: getConfiguredModelId(),
        tempoMs: Date.now() - startedAt,
        resposta: {
          status: 'erro_consulta',
          conclusao:
            'Não foi possível concluir a geração da resposta com o modelo de IA neste momento.',
          condicoes: [
            'Os trechos documentais recuperados e o cálculo determinístico (quando aplicável) estão preservados abaixo para consulta manual.',
            'Nenhuma resposta de IA foi simulada.',
          ],
          citacoes: [],
          limite_informacao: 'Erro na comunicação com o provedor de geração.',
          pergunta_esclarecimento: '',
          encaminhar: false,
          motivo_encaminhamento: '',
        },
        podeSimplificar: false,
        calculoDeterministico: calculo,
        evidenciasRecuperadas: evidencias,
        validacao: {
          todasReferenciasValidas: false,
          citacoesValidadas: [],
          problemas: [message],
          verificacaoSustentacao: {
            statusAutomatico: 'nao_verificavel',
            bloqueada: false,
            motivosBloqueio: [],
            observacoes: ['Falha na chamada ao modelo Gemini.'],
            notaDistincaoReferenciaSustentacao:
              'Sem resposta gerada pelo modelo, não há validação aplicável.',
            revisaoHumanaNecessaria: true,
          },
        },
        conflitoDetectado: conflict,
        trechoAdversarialRecuperado,
        trechoAdversarialIds,
        tentativaMaliciosaUsuario: userInjectionCheck.detectada,
        motivoTentativaMaliciosa: userInjectionCheck.motivo,
        erroDetalhe: message,
        criadoEmIso: new Date().toISOString(),
      };
      res.status(502).json(payload);
    }
  });

  // 6. Simplification is temporarily disabled in this demo (never calls Gemini, never generates rewritten text)
  app.post('/api/simplify', (_req, res) => {
    const startedAt = Date.now();
    res.status(503).json(buildDisabledSimplifyPayload(Date.now() - startedAt));
  });

  return app;
}
