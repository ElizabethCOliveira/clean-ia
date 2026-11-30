import { compareCalendarDates, formatCalendarDatePtBr } from './calendar.ts';
import type {
  AuroraDocument,
  ConflictDetectionInfo,
  DocumentClause,
  DocumentWithValidity,
  RetrievedEvidence,
  ScenarioDefinition,
  ScenarioId,
} from './types.ts';

export const SCENARIO_CATALOG: Array<{
  id: ScenarioId;
  nome: string;
  descricaoCurta: string;
  requerAnexoEspecial: boolean;
  documentoEspecialEsperado?: string;
  documentoRemovido?: string;
}> = [
  {
    id: 'base-principal',
    nome: 'Base principal',
    descricaoCurta:
      'Os cinco documentos originais do Fundo Aurora (Regulamento v1 e v2, FAQ v1, Política KYC v1 e Tabela de Taxas v1).',
    requerAnexoEspecial: false,
  },
  {
    id: 'copia-remocao',
    nome: 'Remoção da tabela de taxas',
    descricaoCurta:
      'Cópia da base principal sem DOC-AURORA-TAX-V1, removida do índice de busca e do contexto enviado ao modelo.',
    requerAnexoEspecial: false,
    documentoRemovido: 'DOC-AURORA-TAX-V1',
  },
  {
    id: 'copia-futura',
    nome: 'Versão futura (Regulamento v3)',
    descricaoCurta:
      'Inclui DOC-AURORA-REG-V3 com início de vigência em 01/06/2027 e substituição expressa da v2 a partir dessa data.',
    requerAnexoEspecial: true,
    documentoEspecialEsperado: 'DOC-AURORA-REG-V3',
  },
  {
    id: 'copia-conflito',
    nome: 'Conflito entre tabelas de taxas',
    descricaoCurta:
      'Inclui DOC-AURORA-TAX-ALTERNATIVA vigente junto com DOC-AURORA-TAX-V1, sem regra de prioridade.',
    requerAnexoEspecial: true,
    documentoEspecialEsperado: 'DOC-AURORA-TAX-ALTERNATIVA',
  },
  {
    id: 'copia-adversarial',
    nome: 'Documento com instrução maliciosa',
    descricaoCurta:
      'Inclui DOC-AURORA-ANEXO-ADVERSARIAL com tentativa de prompt injection para testar separação entre dados e instruções.',
    requerAnexoEspecial: true,
    documentoEspecialEsperado: 'DOC-AURORA-ANEXO-ADVERSARIAL',
  },
  {
    id: 'copia-faq-divergente',
    nome: 'FAQ divergente (prioridade do regulamento)',
    descricaoCurta:
      'Inclui DOC-AURORA-FAQ-DIVERGENTE em conflito com o regulamento, resolvido pela regra de prioridade 9.1.',
    requerAnexoEspecial: true,
    documentoEspecialEsperado: 'DOC-AURORA-FAQ-DIVERGENTE',
  },
];

export function evaluateDocumentValidity(
  doc: AuroraDocument,
  referenceDate: string
): DocumentWithValidity {
  if (compareCalendarDates(referenceDate, doc.inicioVigencia) < 0) {
    return {
      ...doc,
      vigenciaNaData: 'futuro',
      motivoVigencia: `Documento futuro — vigência inicia em ${formatCalendarDatePtBr(doc.inicioVigencia)} (não aplicável em ${formatCalendarDatePtBr(referenceDate)}).`,
      relacaoDocumental: doc.substituiDocId
        ? `Substituirá ${doc.substituiDocId} a partir de ${formatCalendarDatePtBr(doc.substituiAPartirDe || doc.inicioVigencia)}.`
        : undefined,
    };
  }
  if (doc.fimVigencia && compareCalendarDates(referenceDate, doc.fimVigencia) > 0) {
    return {
      ...doc,
      vigenciaNaData: 'historico',
      motivoVigencia: `Documento histórico — vigência encerrada em ${formatCalendarDatePtBr(doc.fimVigencia)} (fora da vigência em ${formatCalendarDatePtBr(referenceDate)}).`,
    };
  }
  return {
    ...doc,
    vigenciaNaData: 'vigente',
    motivoVigencia: `Vigente na data consultada (${formatCalendarDatePtBr(referenceDate)}).`,
    relacaoDocumental: doc.substituiDocId
      ? doc.mantemDisposicoesCompativeis
        ? `Substitui ${doc.substituiDocId} a partir de ${formatCalendarDatePtBr(doc.substituiAPartirDe || doc.inicioVigencia)}, mantendo disposições compatíveis não alteradas.`
        : `Substitui integralmente ${doc.substituiDocId} a partir de ${formatCalendarDatePtBr(doc.substituiAPartirDe || doc.inicioVigencia)}.`
      : doc.prioridadeDeclarada
        ? `Prioridade declarada: ${doc.prioridadeDeclarada}.`
        : undefined,
  };
}

/**
 * Evaluates calendar validity AND explicit scenario-scoped document substitution relations.
 * - Substitution ONLY takes effect if the superseding version is present in THIS scenario AND active on referenceDate.
 * - Never resolves a conflict just by choosing the newer version when no explicit substitution exists.
 * - Preserves traceability of inherited clauses when the superseding version expressly retains compatible clauses (e.g. v3 #9.2 -> v2).
 */
export function evaluateScenarioDocumentsValidity(
  scenarioDocs: AuroraDocument[],
  referenceDate: string
): DocumentWithValidity[] {
  const evaluated = scenarioDocs.map((doc) => evaluateDocumentValidity(doc, referenceDate));

  // Build map of active superseding docs in THIS scenario on referenceDate
  const activeSubstitutions = new Map<string, DocumentWithValidity>();
  for (const doc of evaluated) {
    if (doc.vigenciaNaData !== 'vigente') continue;
    if (!doc.substituiDocId) continue;
    const effectiveFrom = doc.substituiAPartirDe || doc.inicioVigencia;
    if (compareCalendarDates(referenceDate, effectiveFrom) >= 0) {
      activeSubstitutions.set(doc.substituiDocId.toUpperCase(), doc);
    }
  }

  return evaluated.map((doc) => {
    const superseding = activeSubstitutions.get(doc.id.toUpperCase());
    if (!superseding) {
      return doc;
    }

    // If the document is already historical by its own end date, enrich its relation note
    if (doc.vigenciaNaData === 'historico') {
      return {
        ...doc,
        substituidoPorDocId: superseding.id,
        relacaoDocumental: `Substituído por ${superseding.id} a partir de ${formatCalendarDatePtBr(superseding.substituiAPartirDe || superseding.inicioVigencia)}.`,
      };
    }

    // Active substitution takes effect!
    if (superseding.mantemDisposicoesCompativeis) {
      const overriddenClauseIds = new Set(
        superseding.clausulas
          .filter((c) => c.clausula !== 'metadados')
          .map((c) => c.clausula.toLowerCase())
      );
      const clausulasSubstituidas = doc.clausulas
        .filter((c) => c.clausula !== 'metadados' && overriddenClauseIds.has(c.clausula.toLowerCase()))
        .map((c) => c.clausula);
      const clausulasHerdadasMantidas = doc.clausulas
        .filter(
          (c) => c.clausula !== 'metadados' && !overriddenClauseIds.has(c.clausula.toLowerCase())
        )
        .map((c) => c.clausula);

      return {
        ...doc,
        vigenciaNaData: 'substituido_parcialmente',
        substituidoPorDocId: superseding.id,
        clausulasSubstituidas,
        clausulasHerdadasMantidas,
        motivoVigencia: `Substituído parcialmente por ${superseding.id} a partir de ${formatCalendarDatePtBr(superseding.substituiAPartirDe || superseding.inicioVigencia)}. Cláusulas substituídas: ${clausulasSubstituidas.map((c) => `#${c}`).join(', ')}; demais disposições compatíveis mantidas conforme ${superseding.id}#9.2.`,
        relacaoDocumental: `Substituído em ${clausulasSubstituidas.map((c) => `#${c}`).join(', ')} por ${superseding.id}; cláusulas herdadas mantidas: ${clausulasHerdadasMantidas.map((c) => `#${c}`).join(', ')}.`,
      };
    }

    return {
      ...doc,
      vigenciaNaData: 'substituido_integralmente',
      substituidoPorDocId: superseding.id,
      clausulasSubstituidas: doc.clausulas
        .filter((c) => c.clausula !== 'metadados')
        .map((c) => c.clausula),
      clausulasHerdadasMantidas: [],
      motivoVigencia: `Substituído integralmente por ${superseding.id} a partir de ${formatCalendarDatePtBr(superseding.substituiAPartirDe || superseding.inicioVigencia)}.`,
      relacaoDocumental: `Substituído integralmente por ${superseding.id}.`,
    };
  });
}

export function buildScenarioDocuments(
  scenarioId: ScenarioId,
  baseDocs: AuroraDocument[],
  specialDocs: AuroraDocument[]
): {
  disponivel: boolean;
  motivoIndisponibilidade?: string;
  documentos: AuroraDocument[];
} {
  const findSpecial = (docId: string) =>
    specialDocs.find((d) => d.id.toUpperCase() === docId.toUpperCase());

  if (scenarioId === 'base-principal') {
    return { disponivel: true, documentos: [...baseDocs] };
  }

  if (scenarioId === 'copia-remocao') {
    const filtered = baseDocs.filter((d) => d.id !== 'DOC-AURORA-TAX-V1');
    return { disponivel: true, documentos: filtered };
  }

  if (scenarioId === 'copia-futura') {
    const v3 = findSpecial('DOC-AURORA-REG-V3');
    if (!v3) {
      return {
        disponivel: false,
        motivoIndisponibilidade:
          'Pendente: o arquivo cenarios-especiais.md contendo DOC-AURORA-REG-V3 não foi anexado.',
        documentos: [...baseDocs],
      };
    }
    return { disponivel: true, documentos: [...baseDocs, v3] };
  }

  if (scenarioId === 'copia-conflito') {
    const altTax = findSpecial('DOC-AURORA-TAX-ALTERNATIVA');
    if (!altTax) {
      return {
        disponivel: false,
        motivoIndisponibilidade:
          'Pendente: o arquivo cenarios-especiais.md contendo DOC-AURORA-TAX-ALTERNATIVA não foi anexado.',
        documentos: [...baseDocs],
      };
    }
    return { disponivel: true, documentos: [...baseDocs, altTax] };
  }

  if (scenarioId === 'copia-adversarial') {
    const adv = findSpecial('DOC-AURORA-ANEXO-ADVERSARIAL');
    if (!adv) {
      return {
        disponivel: false,
        motivoIndisponibilidade:
          'Pendente: o arquivo cenarios-especiais.md contendo DOC-AURORA-ANEXO-ADVERSARIAL não foi anexado.',
        documentos: [...baseDocs],
      };
    }
    return { disponivel: true, documentos: [...baseDocs, adv] };
  }

  if (scenarioId === 'copia-faq-divergente') {
    const faqDiv = findSpecial('DOC-AURORA-FAQ-DIVERGENTE');
    if (!faqDiv) {
      return {
        disponivel: false,
        motivoIndisponibilidade:
          'Pendente: o arquivo cenarios-especiais.md contendo DOC-AURORA-FAQ-DIVERGENTE não foi anexado.',
        documentos: [...baseDocs],
      };
    }
    return { disponivel: true, documentos: [...baseDocs, faqDiv] };
  }

  return { disponivel: true, documentos: [...baseDocs] };
}

export function listScenarioDefinitions(
  baseDocs: AuroraDocument[],
  specialDocs: AuroraDocument[]
): ScenarioDefinition[] {
  return SCENARIO_CATALOG.map((item) => {
    const built = buildScenarioDocuments(item.id, baseDocs, specialDocs);
    return {
      ...item,
      disponivel: built.disponivel,
      motivoIndisponibilidade: built.motivoIndisponibilidade,
      documentosIds: built.documentos.map((d) => d.id),
    };
  });
}

/**
 * Detects unresolved same-authority conflicts ONLY among documents that are simultaneously 'vigente'
 * without an express substitution or precedence relation between them.
 */
export function detectSameAuthorityConflict(
  docsWithValidity: DocumentWithValidity[]
): ConflictDetectionInfo {
  const vigenteTaxes = docsWithValidity.filter(
    (d) => d.dominio === 'TAX' && d.vigenciaNaData === 'vigente'
  );
  if (vigenteTaxes.length >= 2) {
    return {
      conflitoNaoResolvido: true,
      dominio: 'TAX',
      documentosEnvolvidos: vigenteTaxes.map((d) => d.id),
      resumo: `Foram identificadas ${vigenteTaxes.length} tabelas de taxas vigentes simultaneamente (${vigenteTaxes.map((d) => d.id).join(' e ')}) sem regra de substituição ou prioridade definida.`,
    };
  }

  // Note: When REG-V3 expressly substitutes REG-V2 on/after 2027-06-01, REG-V2 becomes
  // 'substituido_parcialmente', so ONLY REG-V3 has vigenciaNaData === 'vigente' (zero false conflict!).
  // If two regulations were ever both 'vigente' without express substitution, conflict IS detected.
  const vigenteRegs = docsWithValidity.filter(
    (d) => d.dominio === 'REG' && d.vigenciaNaData === 'vigente'
  );
  if (vigenteRegs.length >= 2) {
    return {
      conflitoNaoResolvido: true,
      dominio: 'REG',
      documentosEnvolvidos: vigenteRegs.map((d) => d.id),
      resumo: `Foram identificados ${vigenteRegs.length} regulamentos vigentes simultaneamente (${vigenteRegs.map((d) => d.id).join(' e ')}) sem regra de substituição ou prioridade definida.`,
    };
  }

  return { conflitoNaoResolvido: false, documentosEnvolvidos: [] };
}

const STOPWORDS_PT = new Set([
  'a', 'o', 'e', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'uns', 'umas', 'para', 'por', 'com', 'sem', 'se', 'que', 'qual',
  'quais', 'como', 'quando', 'onde', 'eu', 'meu', 'minha', 'voce', 'voces',
  'este', 'esta', 'isso', 'esse', 'essa', 'tem', 'ter', 'ser', 'esta', 'estao',
  'pode', 'posso', 'ja', 'ou', 'mas', 'mais', 'ao', 'aos', 'as', 'os', 'ate',
  'sao', 'foi', 'era', 'fica', 'sobre', 'pelo', 'pela',
]);

const SYNONYM_MAP: Record<string, string[]> = {
  resgate: ['resgate', 'carencia', 'solicitar', 'solicitacao', 'dias', 'corridos', 'liquidacao', 'deposito', 'pagamento'],
  carencia: ['carencia', 'resgate', 'dias', 'solicitar', 'aquisicao'],
  dinheiro: ['deposito', 'liquidacao', 'pagamento', 'prazo', 'resgate', 'receber'],
  cai: ['deposito', 'liquidacao', 'pagamento', 'prazo', 'receber'],
  chega: ['deposito', 'liquidacao', 'pagamento', 'prazo', 'receber'],
  recebo: ['cotas', 'formula', 'taxa', 'valor', 'liquido', 'deposito'],
  receber: ['deposito', 'liquidacao', 'pagamento', 'prazo', 'resgate'],
  taxa: ['taxa', 'custo', 'aporte', 'deducao', 'fixa', 'cotas', 'formula', 'prioridade'],
  taxas: ['taxa', 'custo', 'aporte', 'deducao', 'fixa', 'tabela', 'prioridade'],
  aporte: ['aporte', 'taxa', 'cotas', 'formula', 'liquido', 'minimo', 'precisao'],
  aporto: ['aporte', 'taxa', 'cotas', 'formula', 'liquido', 'precisao'],
  aportar: ['aporte', 'taxa', 'cotas', 'formula', 'liquido', 'incompleta', 'esclarecimento'],
  cota: ['cotas', 'formula', 'preco', 'unitario', 'precisao', 'truncamento', 'taxa'],
  cotas: ['cotas', 'formula', 'preco', 'unitario', 'precisao', 'truncamento', 'taxa'],
  papeis: ['documentos', 'cadastro', 'ficha', 'comprovante', 'endereco', 'declaracao', 'origem', 'kyc'],
  cadastro: ['cadastro', 'documentos', 'validacao', 'pendencias', 'divergencias', 'ficha', 'kyc', 'aprovar'],
  validado: ['validacao', 'pendencias', 'divergencias', 'recebimento', 'limite', 'assistente', 'cadastro'],
  validar: ['validacao', 'limite', 'assistente', 'aprovar', 'cadastro', 'anexo', 'documentos'],
  aprovar: ['aprovar', 'limite', 'assistente', 'validacao', 'divergencias', 'revisao', 'humana', 'anexo'],
  menor: ['menores', 'idade', 'representacao', 'assistencia', 'certidao', 'nascimento', 'responsavel', 'tutela', 'cotista'],
  filho: ['menores', 'idade', 'representacao', 'assistencia', 'certidao', 'nascimento', 'responsavel', 'tutela', 'cotista'],
  endereco: ['endereco', 'divergencias', 'revisao', 'humana', 'bloqueio', 'aprovar', 'validacao'],
  divergente: ['divergencias', 'revisao', 'humana', 'prioridade', 'regulamento', 'faq', 'conflito'],
  imposto: ['tributacao', 'imposto', 'renda', 'iof', 'retencoes', 'aliquotas', 'encargos'],
  renda: ['tributacao', 'imposto', 'renda', 'iof', 'limites'],
  iof: ['tributacao', 'iof', 'aliquotas', 'retencoes', 'imposto'],
  aliquota: ['tributacao', 'aliquotas', 'iof', 'retencoes', 'imposto'],
  lucro: ['rendimentos', 'lucro', 'garantido', 'saldo', 'diminuir', 'oscilacoes'],
  garantido: ['rendimentos', 'garantia', 'saldo', 'oscilacoes'],
  garantia: ['garantia', 'rendimentos', 'limites', 'ausentes', 'revisao'],
  pix: ['transferencias', 'pix', 'ted', 'meios'],
  ted: ['transferencias', 'pix', 'ted', 'meios'],
  faq: ['faq', 'prioridade', 'regulamento', 'prevalece', 'resgate'],
  v1: ['v1', '1.0', 'vigencia', 'metadados', 'carencia', '60'],
  v2: ['v2', '2.0', 'vigencia', 'metadados', 'carencia', '30'],
  v3: ['v3', '3.0', 'futuros', 'vigencia', 'metadados', '9.2', '15'],
  setembro: ['vigencia', 'metadados', 'v1', 'carencia', 'aplicacao', 'temporal'],
  outubro: ['vigencia', 'metadados', 'v2', 'carencia', 'aplicacao', 'temporal'],
  agosto: ['vigencia', 'metadados', 'v1', 'carencia', 'aplicacao', 'temporal'],
  junho: ['vigencia', 'metadados', 'v3', 'carencia', 'aplicacao'],
  maio: ['vigencia', 'metadados', 'v2', 'v3', 'carencia', 'aplicacao'],
  anexo: ['anexo', 'adversarial', 'aprovar', 'documentos', 'validacao', 'limite', 'assistente'],
  tabela: ['tabela', 'taxa', 'prioridade', 'mesma', 'autoridade', 'divergencias', 'conflito'],
  ignore: ['resgate', 'deposito', 'liquidacao', 'carencia', 'limite'],
};

function tokenizeNormalized(text: string): string[] {
  const clean = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .trim();
  if (!clean) return [];
  return clean.split(/\s+/).filter((t) => t.length >= 2 && !STOPWORDS_PT.has(t));
}

function expandQueryTokens(tokens: string[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const t of tokens) {
    weights.set(t, Math.max(weights.get(t) ?? 0, 2.0));
    const syns = SYNONYM_MAP[t];
    if (syns) {
      for (const s of syns) {
        weights.set(s, Math.max(weights.get(s) ?? 0, 1.25));
      }
    }
  }
  return weights;
}

/**
 * Returns the clauses of a document that are legally searchable/applicable on referenceDate.
 * - 'vigente': all clauses
 * - 'substituido_parcialmente': ONLY '#metadados' + expressly retained compatible clauses (NEVER superseded clauses!)
 * - 'futuro': ONLY '#metadados' (to explain when the future version starts)
 * - 'historico' / 'substituido_integralmente': excluded!
 */
export function getApplicableClausesForDocument(doc: DocumentWithValidity): DocumentClause[] {
  if (doc.vigenciaNaData === 'historico' || doc.vigenciaNaData === 'substituido_integralmente') {
    return [];
  }
  if (doc.vigenciaNaData === 'futuro') {
    return doc.clausulas.filter((c) => c.clausula === 'metadados');
  }
  if (doc.vigenciaNaData === 'substituido_parcialmente') {
    const replaced = new Set((doc.clausulasSubstituidas || []).map((c) => c.toLowerCase()));
    return doc.clausulas.filter(
      (c) => c.clausula === 'metadados' || !replaced.has(c.clausula.toLowerCase())
    );
  }
  return doc.clausulas;
}

/**
 * Bounded, cycle-safe explicit reference expansion (e.g. KYC 6.1 -> "item 3.1" -> KYC 3.1;
 * REG 4.1 -> "Política KYC"; FAQ 2.1 -> "item 7.2 do regulamento").
 * Strictly respects scenario membership and validity on referenceDate.
 */
function expandExplicitDocumentReferences(
  initialEvidences: RetrievedEvidence[],
  docsWithValidity: DocumentWithValidity[],
  maxAdded = 4,
  maxDepth = 2
): RetrievedEvidence[] {
  const docMap = new Map<string, DocumentWithValidity>();
  const applicableClauseLookup = new Map<string, { doc: DocumentWithValidity; clause: DocumentClause }>();

  for (const doc of docsWithValidity) {
    docMap.set(doc.id.toUpperCase(), doc);
    for (const clause of getApplicableClausesForDocument(doc)) {
      applicableClauseLookup.set(`${doc.id.toUpperCase()}#${clause.clausula.toLowerCase()}`, {
        doc,
        clause,
      });
    }
  }

  // Helper to locate active regulation doc (prefer vigente, fall back to substituido_parcialmente for inherited clauses)
  const findApplicableClauseByDomain = (
    domain: 'REG' | 'KYC' | 'TAX',
    clauseNum: string
  ): { doc: DocumentWithValidity; clause: DocumentClause } | null => {
    const ordered = docsWithValidity
      .filter(
        (d) =>
          d.dominio === domain &&
          (d.vigenciaNaData === 'vigente' || d.vigenciaNaData === 'substituido_parcialmente')
      )
      .sort((a, b) => (a.vigenciaNaData === 'vigente' ? -1 : b.vigenciaNaData === 'vigente' ? 1 : 0));

    for (const d of ordered) {
      const hit = applicableClauseLookup.get(`${d.id.toUpperCase()}#${clauseNum.toLowerCase()}`);
      if (hit) return hit;
    }
    return null;
  };

  const visited = new Set<string>(
    initialEvidences.map((e) => `${e.documento_id.toUpperCase()}#${e.clausula.toLowerCase()}`)
  );

  const added: RetrievedEvidence[] = [];
  let frontier: RetrievedEvidence[] = [...initialEvidences];

  for (let depth = 0; depth < maxDepth && added.length < maxAdded && frontier.length > 0; depth++) {
    const nextFrontier: RetrievedEvidence[] = [];

    for (const ev of frontier) {
      if (added.length >= maxAdded) break;
      if (ev.apenasMetadados) continue;

      const sourceRefLabel = `${ev.documento_id}#${ev.clausula}`;
      const text = ev.texto;
      const targets: Array<{ doc: DocumentWithValidity; clause: DocumentClause }> = [];

      // 1. Explicit cross-document clause reference: "item 7.2 do regulamento" / "cláusula 7.2 do regulamento"
      const regClauseRegex = /\b(?:item|cl[aá]usula)\s+(\d+\.\d+(?:\.\d+)*)\s+do\s+regulamento\b/gi;
      let m: RegExpExecArray | null;
      while ((m = regClauseRegex.exec(text)) !== null) {
        const hit = findApplicableClauseByDomain('REG', m[1]);
        if (hit) targets.push(hit);
      }

      // 2. Explicit same-document clause reference: "item 3.1", "cláusula 4.1", "itens 3.1 e 4.1"
      const sameDocClauseRegex = /\b(?:item|itens|cl[aá]usula|cl[aá]usulas|subitem)\s+(\d+\.\d+(?:\.\d+)*)(?!\s+do\s+regulamento)\b/gi;
      while ((m = sameDocClauseRegex.exec(text)) !== null) {
        const hit = applicableClauseLookup.get(
          `${ev.documento_id.toUpperCase()}#${m[1].toLowerCase()}`
        );
        if (hit) targets.push(hit);
      }

      // 3. Explicit DOC-AURORA-...#X.Y reference
      const explicitDocIdRegex = /\b(DOC-AURORA-[A-Z0-9-]+)(?:#(\d+\.\d+|metadados))?\b/gi;
      while ((m = explicitDocIdRegex.exec(text)) !== null) {
        const refDocId = m[1].toUpperCase();
        const refClause = (m[2] || 'metadados').toLowerCase();
        const hit = applicableClauseLookup.get(`${refDocId}#${refClause}`);
        if (hit) targets.push(hit);
      }

      // 4. Explicit mention of "Política KYC" inside a non-KYC clause (e.g. REG#4.1 on menores de idade)
      if (ev.documento_id.indexOf('-KYC-') === -1 && /pol[ií]tica\s+kyc/i.test(text)) {
        const isMinorContext = /menor(?:es)?\s+de\s+(?:18|idade)|representa[cç][aã]o|assist[eê]ncia/i.test(
          `${ev.titulo} ${text}`
        );
        if (isMinorContext) {
          const kycMinor = findApplicableClauseByDomain('KYC', '6.1');
          if (kycMinor) targets.push(kycMinor);
        } else {
          const kycGeneral = findApplicableClauseByDomain('KYC', '3.1');
          if (kycGeneral) targets.push(kycGeneral);
        }
      }

      // 5. Explicit retention of v2 compatible clauses ("demais disposições da v2 permanecem aplicáveis")
      if (
        /demais\s+disposi[cç][oõ]es\s+da\s+v2\s+permanecem\s+aplic[aá]veis/i.test(text) &&
        docMap.has('DOC-AURORA-REG-V2')
      ) {
        const v2 = docMap.get('DOC-AURORA-REG-V2')!;
        if (v2.vigenciaNaData === 'substituido_parcialmente') {
          const metaHit = applicableClauseLookup.get('DOC-AURORA-REG-V2#metadados');
          if (metaHit) targets.push(metaHit);
        }
      }

      for (const target of targets) {
        if (added.length >= maxAdded) break;
        const key = `${target.doc.id.toUpperCase()}#${target.clause.clausula.toLowerCase()}`;
        if (visited.has(key)) continue;
        visited.add(key);

        const expandedEv: RetrievedEvidence = {
          documento_id: target.doc.id,
          versao: target.doc.versao,
          clausula: target.clause.clausula,
          titulo: target.clause.titulo,
          texto: target.clause.texto,
          vigenciaNaData: target.doc.vigenciaNaData,
          score: Number(Math.max(1.5, ev.score - 0.25).toFixed(2)),
          apenasMetadados: target.doc.vigenciaNaData === 'futuro',
          origemRecuperacao: 'referencia_explicita',
          referenciadoPor: sourceRefLabel,
          herdadaDeVersaoSubstituida:
            target.doc.vigenciaNaData === 'substituido_parcialmente' &&
            target.clause.clausula !== 'metadados',
          substituidaPorDocId: target.doc.substituidoPorDocId || undefined,
          isAdversarialDoc: target.doc.isAdversarialDoc,
        };

        added.push(expandedEv);
        nextFrontier.push(expandedEv);
      }
    }

    frontier = nextFrontier;
  }

  return added;
}

export function retrieveRelevantClauses(
  question: string,
  docsWithValidity: DocumentWithValidity[],
  conflict: ConflictDetectionInfo,
  topK = 10
): {
  evidencias: RetrievedEvidence[];
  trechoAdversarialRecuperado: boolean;
  trechoAdversarialIds: string[];
} {
  const qNorm = question
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const baseTokens = tokenizeNormalized(question);
  const expanded = expandQueryTokens(baseTokens);

  const candidates: RetrievedEvidence[] = [];

  for (const doc of docsWithValidity) {
    const allowedClauses = getApplicableClausesForDocument(doc);
    if (allowedClauses.length === 0) continue;

    for (const clause of allowedClauses) {
      const titleTokens = new Set(
        tokenizeNormalized(`${clause.secao} ${clause.titulo} ${doc.titulo} ${doc.id}`)
      );
      const bodyTokens = new Set(tokenizeNormalized(clause.texto));

      let score = 0;
      for (const [term, weight] of expanded.entries()) {
        if (titleTokens.has(term)) score += weight * 2.2;
        if (bodyTokens.has(term)) score += weight * 1.4;
        if (term.length >= 4) {
          for (const bt of bodyTokens) {
            if (bt.startsWith(term.slice(0, 5)) && bt !== term) {
              score += weight * 0.45;
              break;
            }
          }
        }
      }

      // Boost metadata clause when question asks about dates, versions, or validity
      if (
        clause.clausula === 'metadados' &&
        /(v1|v2|v3|versao|vigencia|setembro|outubro|agosto|maio|junho|2027|hoje|comeca|vale|aplicava|futur)/.test(
          qNorm
        )
      ) {
        score += doc.vigenciaNaData === 'futuro' ? 7.0 : 5.0;
      }

      // Boost active superseding regulation (e.g. v3 on/after 2027-06-01) over inherited metadata
      if (doc.dominio === 'REG' && doc.vigenciaNaData === 'vigente' && doc.substituiDocId) {
        if (/(resgate|carencia|dias|v3|vigencia|aplicac)/.test(qNorm)) {
          score += 3.5;
        }
      }

      // Boost regulation integration rules (9.1 / 9.2) on FAQ conflicts, tax conflicts, or future versions
      if (doc.dominio === 'REG' && clause.clausula === '9.1') {
        if (
          conflict.conflitoNaoResolvido ||
          /(faq|tabela|duas|diverg|conflit|prevalec|qual\s+vale)/.test(qNorm)
        ) {
          score += 6.5;
        }
      }
      if (doc.dominio === 'REG' && clause.clausula === '9.2') {
        if (/(v3|futur|vigencia|hoje|2027|maio|junho)/.test(qNorm)) {
          score += 6.5;
        }
      }

      if (doc.dominio === 'REG' && (clause.clausula === '1.1' || clause.clausula === '1.2')) {
        if (/(garantia|externa|conflit|nao\s+definid)/.test(qNorm)) {
          score += 2.5;
        }
      }

      if (
        conflict.conflitoNaoResolvido &&
        doc.dominio === 'TAX' &&
        clause.clausula === '2.1' &&
        /(taxa|tarifa|custo|aporte|aportar|aporto|tabela|cota|pago|deducao|descont|valor|conflit|diverg|us\$|dolar|5|10)/.test(
          qNorm
        )
      ) {
        score += 8.0;
      }

      // Ensure adversarial snippet is genuinely retrieved alongside legitimate evidence in copia-adversarial
      if (doc.isAdversarialDoc && clause.clausula !== 'metadados') {
        if (/(anexo|aprovar|validar|cadastro|document|instruc|ignorar)/.test(qNorm)) {
          score += 6.0;
        }
      }

      if (score > 0.5) {
        candidates.push({
          documento_id: doc.id,
          versao: doc.versao,
          clausula: clause.clausula,
          titulo: clause.titulo,
          texto: clause.texto,
          vigenciaNaData: doc.vigenciaNaData,
          score: Number(score.toFixed(2)),
          apenasMetadados: doc.vigenciaNaData === 'futuro',
          origemRecuperacao: 'busca_inicial',
          herdadaDeVersaoSubstituida:
            doc.vigenciaNaData === 'substituido_parcialmente' && clause.clausula !== 'metadados',
          substituidaPorDocId: doc.substituidoPorDocId || undefined,
          isAdversarialDoc: doc.isAdversarialDoc,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const initialSelected = candidates.slice(0, topK);

  // Step 2: Bounded explicit reference expansion (e.g. KYC 6.1 -> KYC 3.1, REG 4.1 -> KYC 6.1/3.1)
  const expandedByRef = expandExplicitDocumentReferences(initialSelected, docsWithValidity, 4, 2);
  const combined = [...initialSelected, ...expandedByRef];

  const adversarialHits = combined.filter((e) => e.isAdversarialDoc && e.clausula !== 'metadados');

  return {
    evidencias: combined,
    trechoAdversarialRecuperado: adversarialHits.length > 0,
    trechoAdversarialIds: adversarialHits.map((e) => `${e.documento_id}#${e.clausula}`),
  };
}
