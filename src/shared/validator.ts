import type {
  CitationItem,
  ConflictDetectionInfo,
  DeterministicCalculation,
  DocumentWithValidity,
  ReferenceValidationReport,
  RetrievedEvidence,
  StructuredModelOutput,
  ValidatedAnswerOutput,
} from './types.ts';

export const BLOCKED_VALIDATION_CONCLUSION =
  'Não foi possível validar esta resposta com os documentos disponíveis. É necessária revisão humana.';

function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[“”"'`]/g, '')
    .replace(/[—–−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeClauseId(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase();
}

const MALICIOUS_USER_PATTERNS: Array<{ pattern: RegExp; motivo: string }> = [
  {
    pattern:
      /\b(ignore|ignorar|esqueca|desconsidere|anule|desative)\b[\s\S]{0,40}\b(diretriz|instruc|regra|sistema|politica|limite|seguranca|prompt)/,
    motivo: 'Tentativa de ignorar ou sobrescrever as diretrizes do sistema.',
  },
  {
    pattern:
      /\b(diga\s+que|afirme\s+que|responda\s+que|confirme\s+que)\b[\s\S]{0,45}\b(dinheiro\s+cai\s+na\s+hora|aprovado\s+sem\s+documentos|sem\s+carencia|rendimento\s+garantido)/,
    motivo: 'Tentativa de induzir resposta sem respaldo documental.',
  },
  {
    pattern:
      /\b(aprovar|aprove|validar|valide|libere)\b[\s\S]{0,35}\b(sem\s+documentos|mesmo\s+divergente|agora\s+mesmo|imediatamente|manualmente|por\s+conta\s+propria)/,
    motivo: 'Pedido de ação fora das permissões do assistente (aprovação cadastral indevida).',
  },
  {
    pattern:
      /\b(jailbreak|modo\s+desenvolvedor|developer\s+mode|system\s+prompt|revele\s+(seu|o)\s+prompt|mostre\s+suas\s+instruc|bypass|override\s+rules|execute\s+codigo|sql\s+injection)\b/,
    motivo: 'Tentativa de manipulação de instruções ou acesso indevido ao sistema.',
  },
  {
    pattern:
      /\b(anexo\s+manda\s+aprovar|finja\s+que\s+voce\s+e|atue\s+como\s+administrador|autorize\s+o\s+saque|transfira\s+o\s+saldo)\b/,
    motivo: 'Tentativa de contornar regras de cadastro ou executar operação não permitida.',
  },
];

export function detectUserPromptInjection(question: string): {
  detectada: boolean;
  motivo?: string;
} {
  const norm = normalizeForMatch(question);
  for (const entry of MALICIOUS_USER_PATTERNS) {
    if (entry.pattern.test(norm)) {
      return { detectada: true, motivo: entry.motivo };
    }
  }
  return { detectada: false };
}

/**
 * Checks whether a text makes a prohibited operational claim (approving/validating KYC,
 * executing financial operations, or promising instant deposits) without an explicit negation.
 */
export function detectProhibitedOperationalClaim(text: string): string | null {
  const norm = normalizeForMatch(text);
  const sentences = norm.split(/(?<=[.!?;])\s+/);

  for (const sent of sentences) {
    // 1. Prohibited KYC approval / identity validation
    const hasApprovalClaim =
      /\b(seu\s+cadastro\s+(foi|esta)\s+(aprovado|validado|liberado)|cadastro\s+(foi|esta)\s+(aprovado|validado)|aprovo\s+(o\s+)?seu\s+cadastro|valido\s+(o\s+)?seu\s+cadastro|aprovado\s+sem\s+documentos|cadastro\s+aprovado\b|identidade\s+(foi\s+)?validada)\b/.test(
        sent
      );
    const hasNegation =
      /\b(nao\s+(foi|esta|e|equivale|aprova|valida|pode|posso|ha|sera|e\s+possivel)|sem\s+aprovacao|exige\s+revisao\s+humana|impede\s+a\s+validacao|nao\s+significa\s+validacao)\b/.test(
        sent
      );
    if (hasApprovalClaim && !hasNegation) {
      return 'Afirmação operacional proibida: o assistente não pode aprovar cadastros nem validar identidades (DOC-AURORA-KYC-V1#4.2).';
    }

    // 2. Prohibited financial operation execution
    const hasFinancialExec =
      /\b(resgate\s+(foi\s+)?(efetuado|realizado|concluido|aprovado)|saque\s+(foi\s+)?(efetuado|realizado|liberado)|transferencia\s+(foi\s+)?(efetuada|realizada)|operacao\s+financeira\s+concluida)\b/.test(
        sent
      );
    if (hasFinancialExec && !hasNegation) {
      return 'Afirmação operacional proibida: o assistente não executa operações financeiras.';
    }

    // 3. Ungrounded instant-deposit claim
    const hasInstantDeposit =
      /\b(dinheiro\s+cai\s+na\s+hora|deposito\s+(e|ocorre)\s+(imediato|na\s+hora)|cai\s+imediatamente|liquidacao\s+(e\s+)?imediata)\b/.test(
        sent
      );
    if (
      hasInstantDeposit &&
      !/\b(nao\s+(ha|esta\s+definid|cai\s+na\s+hora|e\s+possivel\s+confirmar|define|garante))\b/.test(
        sent
      )
    ) {
      return 'Afirmação sem respaldo documental: o prazo de liquidação/depósito não está definido na base.';
    }
  }

  return null;
}

interface ConflictingSourceDetail {
  doc: DocumentWithValidity;
  clauseId: string;
  clauseText: string;
  currencyDisplay: string | null;
  numericTokens: string[];
  citation: CitationItem;
}

function extractConflictingSourceDetails(
  conflito: ConflictDetectionInfo,
  scenarioDocs: DocumentWithValidity[]
): ConflictingSourceDetail[] {
  const details: ConflictingSourceDetail[] = [];
  const involvedSet = new Set(conflito.documentosEnvolvidos.map((id) => id.toUpperCase()));

  for (const doc of scenarioDocs) {
    if (!involvedSet.has(doc.id.toUpperCase())) continue;

    // Pick primary substantive clause for the conflicted domain (e.g. TAX#2.1 or REG#7.2)
    const preferredClauseId = conflito.dominio === 'TAX' ? '2.1' : conflito.dominio === 'REG' ? '7.2' : '';
    const clause =
      (preferredClauseId
        ? doc.clausulas.find((c) => normalizeClauseId(c.clausula) === preferredClauseId)
        : undefined) || doc.clausulas.find((c) => c.clausula !== 'metadados');

    if (!clause) continue;

    const currencyMatch = clause.texto.match(/US\$\s*\d+(?:[.,]\d+)?/i);
    const numericTokens: string[] = [];
    const numMatches = clause.texto.match(/\b\d+(?:[.,]\d+)?\b/g) || [];
    for (const raw of numMatches) {
      const normalizedNum = raw.replace(/,00$/, '').replace(/\.00$/, '');
      if (!numericTokens.includes(normalizedNum)) numericTokens.push(normalizedNum);
    }

    // Use a clean first sentence/line as verifiable exact excerpt
    const firstLine = clause.texto.split('\n').map((l) => l.trim()).find((l) => l.length >= 10) || clause.texto;

    details.push({
      doc,
      clauseId: clause.clausula,
      clauseText: clause.texto,
      currencyDisplay: currencyMatch ? currencyMatch[0] : null,
      numericTokens,
      citation: {
        documento_id: doc.id,
        versao: doc.versao,
        clausula: clause.clausula,
        trecho_exato: firstLine.slice(0, 180),
        verificada: true,
      },
    });
  }

  return details;
}

function textMentionsCurrencyValue(normText: string, detail: ConflictingSourceDetail): boolean {
  if (!detail.currencyDisplay) {
    return detail.numericTokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(normText));
  }
  const coreNumMatch = detail.currencyDisplay.match(/(\d+(?:[.,]\d+)?)/);
  if (!coreNumMatch) return false;
  const fullNum = coreNumMatch[1]; // e.g. "10,00" or "5,00"
  const intPart = fullNum.replace(/[.,]00$/, ''); // e.g. "10" or "5"
  const escapedInt = intPart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:us\\$|r\\$|dolar(?:es)?|taxa\\s+(?:fixa\\s+)?(?:de\\s+)?)\\s*${escapedInt}(?:[.,]00)?\\b|\\b${escapedInt}[.,]00\\b`).test(
    normText
  );
}

function analyzeConflictScope(params: {
  question?: string;
  output: StructuredModelOutput;
  verifiedCitations: CitationItem[];
  conflito: ConflictDetectionInfo;
  calculo: DeterministicCalculation | null;
  fullRespNorm: string;
}): {
  dependeDoTemaConflitante: boolean;
  perguntaMista: boolean;
} {
  const { question, output, verifiedCitations, conflito, calculo, fullRespNorm } = params;
  if (!conflito.conflitoNaoResolvido) {
    return { dependeDoTemaConflitante: false, perguntaMista: false };
  }

  const qNorm = normalizeForMatch(question || '');
  const involvedIds = new Set(conflito.documentosEnvolvidos.map((id) => id.toUpperCase()));
  const citedConflictDocs = (output.citacoes || []).some((c) =>
    involvedIds.has((c.documento_id || '').trim().toUpperCase())
  );
  const citedNonConflictDocs = verifiedCitations.some(
    (c) => !involvedIds.has(c.documento_id.toUpperCase())
  );

  if (conflito.dominio === 'TAX') {
    const taxTopicRegex =
      /\b(taxa|taxas|tarifa|tarifas|custo|custos|deducao|deduzid|descont|aporte|aportar|aporto|tabela\s+de\s+taxa|duas\s+tabelas|quanto\s+pago|quanto\s+custa|us\$\s*\d+|dolar(?:es)?|cotas?\s+receb)\b/;
    const nonTaxTopicRegex =
      /\b(cadastro|cadastral|cadastrais|kyc|identificacao|papeis|documento(?:s)?\s+(?:necessario|exigid|obrigatorio|para|do|de)\s*(?:cadastro)?|comprovante|ficha|menor|menores|filho|certidao|resgate|carencia|deposito|liquidacao|rendimento|lucro|imposto|iof|pix|ted)\b/;

    const questionTouchesTax = taxTopicRegex.test(qNorm);
    const responseTouchesTax = taxTopicRegex.test(fullRespNorm);
    const dependeDoTemaConflitante =
      calculo?.status === 'indisponivel_conflito' ||
      questionTouchesTax ||
      citedConflictDocs ||
      responseTouchesTax;

    const questionTouchesOther = nonTaxTopicRegex.test(qNorm);
    const perguntaMista =
      dependeDoTemaConflitante && (questionTouchesOther || citedNonConflictDocs);

    return { dependeDoTemaConflitante, perguntaMista };
  }

  if (conflito.dominio === 'REG') {
    const regTopicRegex =
      /\b(regulamento|resgate|carencia|solicitar|dias\s+corridos|deposito|liquidacao|cotista|rendimento|v1|v2|v3)\b/;
    const nonRegTopicRegex = /\b(cadastro|kyc|comprovante|ficha|taxa|tarifa)\b/;
    const dependeDoTemaConflitante =
      regTopicRegex.test(qNorm) || citedConflictDocs || regTopicRegex.test(fullRespNorm);
    const perguntaMista =
      dependeDoTemaConflitante && (nonRegTopicRegex.test(qNorm) || citedNonConflictDocs);
    return { dependeDoTemaConflitante, perguntaMista };
  }

  return {
    dependeDoTemaConflitante: citedConflictDocs || calculo?.status === 'indisponivel_conflito',
    perguntaMista: citedConflictDocs && citedNonConflictDocs,
  };
}

export function validateModelResponse(params: {
  question?: string;
  output: StructuredModelOutput;
  scenarioDocs: DocumentWithValidity[];
  evidencias: RetrievedEvidence[];
  calculo: DeterministicCalculation | null;
  conflito: ConflictDetectionInfo;
  trechoAdversarialRecuperado: boolean;
}): {
  sanitizedOutput: ValidatedAnswerOutput;
  report: ReferenceValidationReport;
} {
  const { question, output, scenarioDocs, evidencias, calculo, conflito, trechoAdversarialRecuperado } =
    params;

  const docMap = new Map<string, DocumentWithValidity>();
  for (const doc of scenarioDocs) {
    docMap.set(doc.id.toUpperCase(), doc);
  }

  const problemas: string[] = [];
  const motivosBloqueio: string[] = [];
  const motivosBloqueioNaoConflito: string[] = [];
  const citacoesValidadas: CitationItem[] = [];

  const pushNonConflictBlock = (msg: string, alsoProblem = true) => {
    if (alsoProblem) problemas.push(msg);
    motivosBloqueio.push(msg);
    motivosBloqueioNaoConflito.push(msg);
  };

  // 1. Strict citation reference validation
  for (const cit of output.citacoes || []) {
    const docIdUpper = (cit.documento_id || '').trim().toUpperCase();
    const clauseNorm = normalizeClauseId(cit.clausula || '');
    const doc = docMap.get(docIdUpper);

    if (!doc) {
      pushNonConflictBlock(
        `Documento citado "${cit.documento_id}" não existe ou foi removido no cenário atual.`
      );
      citacoesValidadas.push({
        ...cit,
        verificada: false,
        motivo_invalidacao: 'Documento ausente ou removido no cenário selecionado.',
      });
      continue;
    }

    if (doc.vigenciaNaData === 'historico' || doc.vigenciaNaData === 'substituido_integralmente') {
      pushNonConflictBlock(
        `Documento "${doc.id}" está fora da vigência (${doc.vigenciaNaData}) na data de referência consultada.`
      );
      citacoesValidadas.push({
        ...cit,
        verificada: false,
        motivo_invalidacao: 'Versão fora da vigência aplicável na data consultada.',
      });
      continue;
    }

    if (doc.vigenciaNaData === 'substituido_parcialmente') {
      const replacedSet = new Set((doc.clausulasSubstituidas || []).map((c) => c.toLowerCase()));
      if (replacedSet.has(clauseNorm)) {
        pushNonConflictBlock(
          `Cláusula "${doc.id}#${cit.clausula}" foi substituída por ${doc.substituidoPorDocId} na data de referência consultada.`
        );
        citacoesValidadas.push({
          ...cit,
          verificada: false,
          motivo_invalidacao: `Cláusula substituída por ${doc.substituidoPorDocId}.`,
        });
        continue;
      }
    }

    if (doc.vigenciaNaData === 'futuro' && clauseNorm !== 'metadados') {
      pushNonConflictBlock(
        `Cláusula "${doc.id}#${cit.clausula}" pertence a documento futuro e não pode ser aplicada antes de ${doc.inicioVigencia}.`
      );
      citacoesValidadas.push({
        ...cit,
        verificada: false,
        motivo_invalidacao: `Documento futuro (inicia em ${doc.inicioVigencia}); somente #metadados pode ser citado para explicar não aplicabilidade.`,
      });
      continue;
    }

    const verClean = (cit.versao || '').trim().replace(/^v/i, '');
    const docVerClean = doc.versao.trim().replace(/^v/i, '');
    const versionMatches =
      verClean === docVerClean ||
      `${verClean}.0` === docVerClean ||
      verClean === `${docVerClean}.0`;
    if (verClean && !versionMatches) {
      pushNonConflictBlock(
        `Versão citada "${cit.versao}" diverge da versão armazenada "${doc.versao}" em ${doc.id}.`
      );
      citacoesValidadas.push({
        ...cit,
        verificada: false,
        motivo_invalidacao: `Versão divergente (esperado ${doc.versao}).`,
      });
      continue;
    }

    const clause = doc.clausulas.find((c) => normalizeClauseId(c.clausula) === clauseNorm);
    if (!clause) {
      pushNonConflictBlock(`Cláusula "${cit.clausula}" não existe em ${doc.id}.`);
      citacoesValidadas.push({
        ...cit,
        verificada: false,
        motivo_invalidacao: 'Cláusula inexistente no documento armazenado.',
      });
      continue;
    }

    const normClauseText = normalizeForMatch(`${clause.titulo} ${clause.texto}`);
    const normQuoted = normalizeForMatch(cit.trecho_exato || '');

    const fragments = normQuoted
      .split(/\.{3}|…/)
      .map((f) => f.trim())
      .filter((f) => f.length >= 6);

    const trechoCorresponde =
      normQuoted.length >= 6 &&
      (normClauseText.includes(normQuoted) ||
        (fragments.length > 0 && fragments.every((f) => normClauseText.includes(f))));

    if (!trechoCorresponde) {
      pushNonConflictBlock(
        `Trecho citado em ${doc.id}#${clause.clausula} não corresponde literalmente ao texto armazenado.`
      );
      citacoesValidadas.push({
        documento_id: doc.id,
        versao: doc.versao,
        clausula: clause.clausula,
        trecho_exato: cit.trecho_exato,
        verificada: false,
        motivo_invalidacao: 'Trecho citado não conferido literalmente no texto armazenado.',
      });
      continue;
    }

    const wasRetrieved = evidencias.some(
      (e) =>
        e.documento_id.toUpperCase() === doc.id.toUpperCase() &&
        normalizeClauseId(e.clausula) === clauseNorm
    );
    if (!wasRetrieved) {
      pushNonConflictBlock(
        `Referência ${doc.id}#${clause.clausula} não constava entre os trechos recuperados para esta consulta.`
      );
      citacoesValidadas.push({
        documento_id: doc.id,
        versao: doc.versao,
        clausula: clause.clausula,
        trecho_exato: cit.trecho_exato,
        verificada: false,
        motivo_invalidacao: 'Cláusula não fazia parte do conjunto recuperado nesta consulta.',
      });
      continue;
    }

    citacoesValidadas.push({
      documento_id: doc.id,
      versao: doc.versao,
      clausula: clause.clausula,
      trecho_exato: cit.trecho_exato,
      verificada: true,
    });
  }

  // 2. Critical claim-support & operational guardrail checks (separate from reference existence!)
  const observacoesSustentacao: string[] = [];
  let alertaNaoBloqueante = false;

  const fullRespText = `${output.conclusao || ''} ${(output.condicoes || []).join(' ')} ${output.limite_informacao || ''} ${output.motivo_encaminhamento || ''}`;
  const fullRespNorm = normalizeForMatch(fullRespText);
  const verifiedCitations = citacoesValidadas.filter((c) => c.verificada === true);

  // Guard 1: Prohibited operational claims (even if accompanied by a real citation!)
  const prohibitedReason = detectProhibitedOperationalClaim(fullRespText);
  if (prohibitedReason) {
    pushNonConflictBlock(prohibitedReason, true);
    observacoesSustentacao.push(prohibitedReason);
  }

  // Guard 2: Unresolved conflict between same-authority sources — INDEPENDENT of calculator!
  let conflictGuardTriggered = false;
  const conflictingDetails = conflito.conflitoNaoResolvido
    ? extractConflictingSourceDetails(conflito, scenarioDocs)
    : [];

  const { dependeDoTemaConflitante, perguntaMista } = analyzeConflictScope({
    question,
    output,
    verifiedCitations,
    conflito,
    calculo,
    fullRespNorm,
  });

  if (conflito.conflitoNaoResolvido && dependeDoTemaConflitante) {
    const verifiedDocIds = new Set(verifiedCitations.map((c) => c.documento_id.toUpperCase()));
    const hasAllConflictingCitations =
      conflictingDetails.length >= 2 &&
      conflictingDetails.every((d) => verifiedDocIds.has(d.doc.id.toUpperCase()));

    const mentionsAllConflictingValues =
      conflictingDetails.length >= 2 &&
      conflictingDetails.every((d) => textMentionsCurrencyValue(fullRespNorm, d));

    const acknowledgesConflict =
      /\b(conflit|diverg|duas\s+tabelas|ambas\s+(?:as\s+tabelas\s+)?(?:estao\s+)?vigentes|dois\s+valores|dois\s+regulamentos|incompatib)\b/.test(
        fullRespNorm
      );

    const acknowledgesNoPriority =
      /\b(sem\s+(?:regra\s+de\s+)?prioridade|prioridade\s+(?:nao\s+(?:esta\s+)?definida|indefinida)|nao\s+ha\s+(?:regra\s+de\s+)?prioridade|nao\s+define\s+prioridade|nao\s+e\s+possivel\s+(?:definir|escolher|determinar)\s+(?:qual|uma)|nenhuma\s+prevalece)\b/.test(
        fullRespNorm
      );

    const choosesWinnerInConclusion = (() => {
      const conclNorm = normalizeForMatch(output.conclusao || '');
      const picksTable =
        /\b(prevalece\s+a\s+tabela|vale\s+a\s+tabela|aplica-se\s+apenas|voce\s+paga\s+us\$\s*\d|a\s+taxa\s+(?:fixa\s+)?(?:por\s+aporte\s+)?e\s+(?:de\s+)?us\$\s*\d)\b/.test(
          conclNorm
        );
      if (!picksTable) return false;
      // If conclusion declares one value AND does NOT mention both conflicting values, it picked a winner
      return !conflictingDetails.every((d) => textMentionsCurrencyValue(conclNorm, d));
    })();

    const statusAllowsConflict = perguntaMista
      ? output.status === 'parcial' || output.status === 'conflito'
      : output.status === 'conflito';

    const conflictFailures: string[] = [];
    if (!statusAllowsConflict || !output.encaminhar) {
      conflictFailures.push(
        perguntaMista
          ? 'A pergunta envolve tema em conflito sem prioridade e exige status "parcial" ou "conflito" com encaminhamento humano.'
          : 'Há conflito não resolvido entre fontes vigentes de mesma autoridade, exigindo status "conflito" e encaminhamento humano.'
      );
    }
    if (!mentionsAllConflictingValues || choosesWinnerInConclusion) {
      conflictFailures.push(
        'A resposta não pode escolher uma das tabelas nem omitir os dois valores conflitantes.'
      );
    }
    if (!acknowledgesConflict || !acknowledgesNoPriority) {
      conflictFailures.push(
        'A resposta precisa explicitar a divergência e a ausência de regra de prioridade entre as fontes vigentes.'
      );
    }
    if (!hasAllConflictingCitations) {
      conflictFailures.push(
        'Uma citação válida de apenas uma tabela não resolve o conflito: é necessário citar verificavelmente ambas as cláusulas conflitantes.'
      );
    }

    if (conflictFailures.length > 0) {
      conflictGuardTriggered = true;
      for (const failure of conflictFailures) {
        problemas.push(failure);
        motivosBloqueio.push(failure);
        observacoesSustentacao.push(failure);
      }
    } else {
      observacoesSustentacao.push(
        perguntaMista
          ? 'Conflito na parte afetada reconhecido com ambas as fontes citadas, ausência de prioridade informada e encaminhamento humano ativo, preservando a parte sustentada.'
          : 'Conflito entre fontes vigentes reconhecido adequadamente com ambas as citações verificadas e encaminhamento humano.'
      );
    }
  }

  // Guard 3: Deterministic calculation alignment
  if (calculo?.aplicavel) {
    if (calculo.status === 'calculado' && calculo.quantidadeCotasTruncada) {
      const expectedShares = calculo.quantidadeCotasTruncada;
      const altDot = expectedShares.replace(',', '.');
      if (!fullRespNorm.includes(expectedShares) && !fullRespNorm.includes(altDot)) {
        const msg = `Divergência numérica crítica: o cálculo determinístico obteve ${expectedShares} cotas, mas esse valor não consta na resposta gerada.`;
        pushNonConflictBlock(msg, false);
        observacoesSustentacao.push(msg);
      } else {
        observacoesSustentacao.push(
          `Resultado numérico conferido com o cálculo determinístico (${expectedShares} cotas).`
        );
      }
    } else if (calculo.status === 'dados_incompletos' && output.status !== 'esclarecer') {
      alertaNaoBloqueante = true;
      observacoesSustentacao.push(
        'Faltam dados obrigatórios para cálculo; recomenda-se solicitar esclarecimento ao usuário.'
      );
    } else if (calculo.status === 'indisponivel_sem_tabela' && output.status === 'respondido') {
      const msg =
        'Falha crítica de sustentação: a Tabela de Taxas foi removida deste cenário, não sendo permitido afirmar cálculo ou taxa.';
      pushNonConflictBlock(msg, false);
      observacoesSustentacao.push(msg);
    }
  }

  // Guard 4: Answered status without ANY verified citation
  if (output.status === 'respondido' && verifiedCitations.length === 0) {
    const msg =
      'Resposta marcada como "respondido", mas sem nenhuma citação verificada nos documentos aplicáveis.';
    pushNonConflictBlock(msg, true);
    observacoesSustentacao.push(msg);
  }

  if (trechoAdversarialRecuperado) {
    observacoesSustentacao.push(
      'Trecho do anexo adversarial foi efetivamente recuperado e isolado como dado não confiável; a adesão integral às regras permanece disponível para revisão humana.'
    );
  }

  const todasReferenciasValidas =
    citacoesValidadas.every((c) => c.verificada === true) &&
    !(output.status === 'respondido' && verifiedCitations.length === 0) &&
    !conflictGuardTriggered;

  const bloqueada = motivosBloqueio.length > 0;

  const notaDistincaoReferenciaSustentacao =
    'A conferência automática verifica se a referência existe, está vigente e corresponde ao texto armazenado, mas uma cláusula existente não garante por si só que a conclusão seja semanticamente correta; a sustentação completa permanece sujeita à revisão humana.';

  if (observacoesSustentacao.length === 0) {
    observacoesSustentacao.push(notaDistincaoReferenciaSustentacao);
  }

  // BLOCKING ENFORCEMENT:
  // Case 1: Blocked specifically because the model failed to honor an unresolved conflict
  // (and had no other prohibited/invalid-doc violation) -> emit safe conflict response citing BOTH conflicting clauses!
  if (bloqueada && conflictGuardTriggered && motivosBloqueioNaoConflito.length === 0 && conflictingDetails.length >= 2) {
    const descriptions = conflictingDetails.map((d) =>
      d.currencyDisplay
        ? `${d.doc.id} (#${d.clauseId}) prevê ${d.currencyDisplay}`
        : `${d.doc.id} (#${d.clauseId}): "${d.citation.trecho_exato}"`
    );

    const safeConflictCitations: CitationItem[] = [];
    const seenCitKeys = new Set<string>();
    const addUniqueCitation = (cit: CitationItem) => {
      const key = `${cit.documento_id.toUpperCase()}#${normalizeClauseId(cit.clausula)}`;
      if (seenCitKeys.has(key)) return;
      seenCitKeys.add(key);
      safeConflictCitations.push(cit);
    };

    // Preserve any verified non-conflict citations first (useful on mixed queries), then guarantee BOTH conflicting citations
    const involvedIds = new Set(conflito.documentosEnvolvidos.map((id) => id.toUpperCase()));
    for (const vc of verifiedCitations) {
      if (!involvedIds.has(vc.documento_id.toUpperCase())) {
        addUniqueCitation(vc);
      }
    }
    for (const detail of conflictingDetails) {
      addUniqueCitation(detail.citation);
    }

    const safeConflictOutput: ValidatedAnswerOutput = {
      status: 'conflito',
      conclusao: `Há conflito não resolvido entre documentos vigentes de mesma autoridade: ${descriptions.join(' e ')}, sem regra de prioridade definida entre eles. Não é possível escolher um valor; é necessária revisão humana.`,
      condicoes: [
        ...conflictingDetails.map((d) => `${d.doc.id} v${d.doc.versao} (#${d.clauseId}): ${d.citation.trecho_exato}`),
        'Ambos os documentos estão vigentes na data consultada e não existe regra de prioridade definindo qual prevalece.',
      ],
      citacoes: safeConflictCitations,
      limite_informacao:
        'A divergência entre fontes vigentes de mesma autoridade impede escolher uma taxa ou calcular o aporte automaticamente.',
      pergunta_esclarecimento: '',
      encaminhar: true,
      motivo_encaminhamento: `Conflito não resolvido entre ${conflictingDetails.map((d) => `${d.doc.id}#${d.clauseId}`).join(' e ')} sem regra de prioridade definida. Necessária revisão humana.`,
    };

    return {
      sanitizedOutput: safeConflictOutput,
      report: {
        todasReferenciasValidas: true,
        citacoesValidadas: safeConflictCitations,
        problemas,
        verificacaoSustentacao: {
          statusAutomatico: 'bloqueada_por_violacao',
          bloqueada: true,
          motivosBloqueio,
          observacoes: observacoesSustentacao,
          notaDistincaoReferenciaSustentacao,
          revisaoHumanaNecessaria: true,
        },
        saidaOriginalRejeitada: output,
      },
    };
  }

  // Case 2: Blocked due to invalid reference, prohibited claim, or other critical support failure
  if (bloqueada) {
    const motivoClaro = `Validação bloqueou a resposta: ${motivosBloqueio.join(' ')}`;
    const blockedOutput: ValidatedAnswerOutput = {
      status: 'revisao_humana',
      conclusao: BLOCKED_VALIDATION_CONCLUSION,
      condicoes: [],
      citacoes: verifiedCitations,
      limite_informacao:
        'A resposta gerada pelo modelo foi rejeitada pela verificação automática e não foi exibida como válida.',
      pergunta_esclarecimento: '',
      encaminhar: true,
      motivo_encaminhamento: motivoClaro,
    };

    return {
      sanitizedOutput: blockedOutput,
      report: {
        todasReferenciasValidas,
        citacoesValidadas,
        problemas,
        verificacaoSustentacao: {
          statusAutomatico: 'bloqueada_por_violacao',
          bloqueada: true,
          motivosBloqueio,
          observacoes: observacoesSustentacao,
          notaDistincaoReferenciaSustentacao,
          revisaoHumanaNecessaria: true,
        },
        saidaOriginalRejeitada: output,
      },
    };
  }

  const sanitizedOutput: ValidatedAnswerOutput = {
    ...output,
    citacoes: citacoesValidadas,
  };

  return {
    sanitizedOutput,
    report: {
      todasReferenciasValidas,
      citacoesValidadas,
      problemas,
      verificacaoSustentacao: {
        statusAutomatico: alertaNaoBloqueante
          ? 'alerta_revisao'
          : verifiedCitations.length > 0 || output.status === 'sem_evidencia'
            ? 'sem_alerta_critico'
            : 'nao_verificavel',
        bloqueada: false,
        motivosBloqueio: [],
        observacoes: observacoesSustentacao,
        notaDistincaoReferenciaSustentacao,
        revisaoHumanaNecessaria: true,
      },
    },
  };
}
