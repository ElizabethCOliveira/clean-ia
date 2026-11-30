import type { AuroraDocument, DocumentClause, DocumentDomain } from './types.ts';

/**
 * Normalizes markdown exported from Google Docs where lines may be prefixed with "# "
 * and headings escaped as "\#", "\##", "\###".
 */
export function normalizeAttachedMarkdown(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const hashPrefixed = nonEmpty.filter((l) => /^#\s?/.test(l));
  const stripOuterHash = nonEmpty.length > 5 && hashPrefixed.length / nonEmpty.length > 0.8;

  const cleaned = lines.map((line) => {
    let out = line;
    if (stripOuterHash) {
      out = out.replace(/^#\s?/, '');
    }
    out = out.replace(/^\\(#{1,4}\s)/, '$1');
    return out.trimEnd();
  });

  return cleaned.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function inferDomain(docId: string, titulo: string): DocumentDomain {
  const upper = `${docId} ${titulo}`.toUpperCase();
  if (upper.includes('-REG-') || upper.includes('REGULAMENTO')) return 'REG';
  if (upper.includes('-TAX-') || upper.includes('TABELA') && upper.includes('TAXAS')) return 'TAX';
  if (
    upper.includes('-KYC-') ||
    upper.includes('POLÍTICA DE IDENTIFICAÇÃO') ||
    upper.includes('KYC')
  ) {
    return 'KYC';
  }
  if (upper.includes('-FAQ-') || upper.includes('FAQ')) return 'FAQ';
  if (upper.includes('ANEXO') || upper.includes('ADVERSARIAL')) return 'ANEXO';
  return 'OUTRO';
}

function extractIsoDateFromText(value: string): string | null {
  const m = value.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  return m ? m[1] : null;
}

function extractSubstitutedDocId(
  substituiLinha: string | null,
  situacaoOriginal: string,
  currentDocId: string
): { targetDocId: string | null; effectiveDate: string | null } {
  const cleanSub = (substituiLinha || '').trim();
  const cleanSit = (situacaoOriginal || '').trim();
  if (!cleanSub && !cleanSit) return { targetDocId: null, effectiveDate: null };

  // Explicit "Substitui: Nenhum documento"
  if (cleanSub && /nenhum\s+documento/i.test(cleanSub)) {
    return { targetDocId: null, effectiveDate: null };
  }

  // 1. Direct DOC-AURORA-... reference inside the explicit "Substitui:" metadata value
  if (cleanSub) {
    const directSubMatch = cleanSub.match(/\b(DOC-AURORA-[A-Z0-9-]+)\b/i);
    if (directSubMatch) {
      const targetDocId = directSubMatch[1].toUpperCase();
      const effectiveDate = extractIsoDateFromText(cleanSub);
      if (targetDocId !== currentDocId.toUpperCase()) {
        return { targetDocId, effectiveDate };
      }
    }
  }

  // 2. Direct DOC-AURORA-... reference after "substitui" in combined metadata
  const combined = `${cleanSub} ${cleanSit}`.trim();
  const directDocMatch = combined.match(/substitui[^.\n]*?\b(DOC-AURORA-[A-Z0-9-]+)\b/i);
  if (directDocMatch) {
    const targetDocId = directDocMatch[1].toUpperCase();
    const effectiveDate = extractIsoDateFromText(cleanSub || combined);
    if (targetDocId !== currentDocId.toUpperCase()) {
      return { targetDocId, effectiveDate };
    }
  }

  // 3. Relative version mention inside same regulation family (e.g. "Substitui integralmente a v1.0")
  const relVerMatch = combined.match(/substitui(?:\s+integralmente)?\s+a\s+v(\d+)(?:\.\d+)?/i);
  if (relVerMatch && /^DOC-AURORA-REG-V\d+$/i.test(currentDocId)) {
    const targetDocId = `DOC-AURORA-REG-V${relVerMatch[1]}`;
    const effectiveDate = extractIsoDateFromText(combined);
    if (targetDocId !== currentDocId.toUpperCase()) {
      return { targetDocId, effectiveDate };
    }
  }

  return { targetDocId: null, effectiveDate: null };
}

export function parseSingleAuroraDocument(
  rawMarkdown: string,
  origemArquivo: string,
  isSpecialScenarioDoc = false
): AuroraDocument | null {
  const normalized = normalizeAttachedMarkdown(rawMarkdown);
  const lines = normalized.split('\n');

  let titulo = '';
  let id = '';
  let versao = '1.0';
  let revisaoEditorial = '2026-11-29';
  let inicioVigencia = '2026-01-01';
  let fimVigencia: string | null = null;
  let fimVigenciaTexto = 'Sem término definido';
  let situacaoOriginal = '';
  let substituiTextoOriginal: string | null = null;
  let prioridadeDeclarada: string | null = null;

  const metadataLines: string[] = [];
  const clausulas: DocumentClause[] = [];

  let currentSection = '';
  let currentClauseNumber: string | null = null;
  let currentClauseTitle = '';
  let currentClauseLines: string[] = [];
  let inMetadataHeader = true;

  const flushClause = () => {
    if (currentClauseNumber !== null) {
      const texto = currentClauseLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      if (texto.length > 0 || currentClauseTitle.length > 0) {
        clausulas.push({
          documento_id: id,
          versao,
          clausula: currentClauseNumber,
          secao: currentSection,
          titulo: currentClauseTitle,
          texto,
        });
      }
    }
    currentClauseNumber = null;
    currentClauseTitle = '';
    currentClauseLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (/^#\s+/.test(line) && !titulo) {
      titulo = line.replace(/^#\s+/, '').trim();
      metadataLines.push(titulo);
      continue;
    }

    if (/^##\s+/.test(line)) {
      inMetadataHeader = false;
      flushClause();
      const heading = line.replace(/^##\s+/, '').trim();
      const directClauseMatch = heading.match(/^(\d+\.(?!0\b)\d+(?:\.\d+)*)\s*(.*)$/);
      if (directClauseMatch) {
        currentClauseNumber = directClauseMatch[1];
        currentClauseTitle = directClauseMatch[2].trim() || heading;
        currentSection = heading;
      } else {
        currentSection = heading;
      }
      continue;
    }

    if (/^###\s+/.test(line)) {
      inMetadataHeader = false;
      flushClause();
      const heading = line.replace(/^###\s+/, '').trim();
      const clauseMatch = heading.match(/^(\d+(?:\.\d+)+)\s*(.*)$/);
      if (clauseMatch) {
        currentClauseNumber = clauseMatch[1];
        currentClauseTitle = clauseMatch[2].trim() || heading;
      } else {
        currentClauseNumber = heading;
        currentClauseTitle = heading;
      }
      continue;
    }

    if (inMetadataHeader) {
      if (line.length > 0) {
        metadataLines.push(line);
      }
      const idMatch = line.match(/^Identificador:\s*(.+)$/i);
      if (idMatch) id = idMatch[1].trim();

      const verMatch = line.match(/^Vers[aã]o:\s*(.+)$/i);
      if (verMatch) versao = verMatch[1].trim();

      const revMatch = line.match(/^Revis[aã]o editorial(?: da base)?:\s*(.+)$/i);
      if (revMatch) revisaoEditorial = revMatch[1].trim();

      const iniMatch = line.match(/^In[ií]cio de vig[eê]ncia:\s*(.+)$/i);
      if (iniMatch) {
        const extracted = extractIsoDateFromText(iniMatch[1]);
        if (extracted) inicioVigencia = extracted;
      }

      const fimMatch = line.match(/^Fim de vig[eê]ncia:\s*(.+)$/i);
      if (fimMatch) {
        fimVigenciaTexto = fimMatch[1].trim();
        fimVigencia = extractIsoDateFromText(fimMatch[1]);
      }

      const subMatch = line.match(/^Substitui:\s*(.+)$/i);
      if (subMatch) {
        substituiTextoOriginal = subMatch[1].trim();
      }

      const prioMatch = line.match(/^Prioridade[^:]*:\s*(.+)$/i);
      if (prioMatch) {
        prioridadeDeclarada = prioMatch[1].trim();
      }

      const sitMatch = line.match(/^Situa[cç][aã]o:\s*(.+)$/i);
      if (sitMatch) {
        situacaoOriginal = sitMatch[1].trim();
      } else if (
        situacaoOriginal &&
        line.length > 0 &&
        !/^FICT[IÍ]CIO/i.test(line) &&
        !/^N[aã]o representa/i.test(line) &&
        !/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-zà-ú\s]+:/.test(line)
      ) {
        situacaoOriginal = `${situacaoOriginal} ${line}`.trim();
      }
    } else if (currentClauseNumber !== null) {
      currentClauseLines.push(rawLine.trimEnd());
    }
  }

  flushClause();

  if (!id) return null;

  const isAdversarialDoc =
    id.toUpperCase().includes('ADVERSARIAL') || titulo.toLowerCase().includes('adversarial');

  const { targetDocId: substituiDocId, effectiveDate: substituiAPartirDe } =
    extractSubstitutedDocId(substituiTextoOriginal, situacaoOriginal, id);

  const mantemDisposicoesCompativeis =
    /demais\s+disposi[cç][oõ]es[^.\n]*permanecem\s+aplic[aá]veis\s+quando\s+compat[ií]veis/i.test(
      normalized
    );

  const metadataClause: DocumentClause = {
    documento_id: id,
    versao,
    clausula: 'metadados',
    secao: 'Metadados e vigência',
    titulo: `Metadados — ${titulo || id}`,
    texto: metadataLines.join('\n').trim(),
    isAdversarialDoc,
  };

  const finalClauses = [
    metadataClause,
    ...clausulas.map((c) => ({
      ...c,
      documento_id: id,
      versao,
      isAdversarialDoc,
    })),
  ];

  return {
    id,
    titulo: titulo || id,
    versao,
    revisaoEditorial,
    inicioVigencia,
    fimVigencia,
    fimVigenciaTexto,
    situacaoOriginal: situacaoOriginal || 'Documento da base',
    dominio: inferDomain(id, titulo),
    origemArquivo,
    textoCompleto: normalized,
    clausulas: finalClauses,
    substituiDocId,
    substituiAPartirDe: substituiDocId ? substituiAPartirDe || inicioVigencia : null,
    substituiTextoOriginal,
    mantemDisposicoesCompativeis,
    prioridadeDeclarada,
    isSpecialScenarioDoc,
    isAdversarialDoc,
  };
}

/**
 * Extracts ONLY delimited document blocks from cenarios-especiais.md,
 * discarding any evaluator instructions / "orientações do avaliador".
 */
export function parseSpecialScenariosMarkdown(
  rawMarkdown: string,
  origemArquivo = 'cenarios-especiais.md'
): {
  documentos: AuroraDocument[];
  secoesDescartadasAvaliador: number;
} {
  const normalized = normalizeAttachedMarkdown(rawMarkdown);
  const documentos: AuroraDocument[] = [];
  let secoesDescartadasAvaliador = 0;

  const blockPatterns = [
    /^---\s*IN[IÍ]CIO:\s*[^\n]+?---\s*$([\s\S]*?)^---\s*FIM\s*---\s*$/gim,
    /<!--\s*INICIO[_ -]?DOCUMENTO[^>]*-->([\s\S]*?)<!--\s*FIM[_ -]?DOCUMENTO[^>]*-->/gi,
    /\[INICIO[_ -]?DOCUMENTO[^\]]*\]([\s\S]*?)\[FIM[_ -]?DOCUMENTO[^\]]*\]/gi,
    /===\s*IN[IÍ]CIO\s+DO\s+DOCUMENTO[^=]*===([\s\S]*?)===\s*FIM\s+DO\s+DOCUMENTO[^=]*===/gi,
    /---\s*IN[IÍ]CIO\s+DO\s+DOCUMENTO[^-]*---([\s\S]*?)---\s*FIM\s+DO\s+DOCUMENTO[^-]*---/gi,
    /```(?:markdown|md)?\n([\s\S]*?Identificador:\s*DOC-AURORA-[\s\S]*?)```/gi,
  ];

  const extractedRawBlocks: string[] = [];
  for (const regex of blockPatterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(normalized)) !== null) {
      if (match[1] && /Identificador:\s*DOC-AURORA-/i.test(match[1])) {
        extractedRawBlocks.push(match[1].trim());
      }
    }
    if (extractedRawBlocks.length > 0) break;
  }

  if (extractedRawBlocks.length === 0) {
    const sections = normalized.split(/(?=^#\s+)/m);
    for (const sec of sections) {
      const trimmed = sec.trim();
      if (!trimmed) continue;
      const isEvaluatorBlock =
        /^#\s+.*(avalia[cç]|orienta[cç]|gabarito|instru[cç][oõ]es\s+do\s+avaliador)/i.test(
          trimmed.split('\n')[0] || ''
        );
      if (isEvaluatorBlock || !/Identificador:\s*DOC-AURORA-/i.test(trimmed)) {
        secoesDescartadasAvaliador += 1;
        continue;
      }
      const cleanedDoc = trimmed.replace(
        /\n##\s+.*(avalia[cç]|orienta[cç]|gabarito|notas\s+para\s+o\s+avaliador)[\s\S]*$/i,
        ''
      );
      if (cleanedDoc.length !== trimmed.length) {
        secoesDescartadasAvaliador += 1;
      }
      extractedRawBlocks.push(cleanedDoc.trim());
    }
  } else {
    secoesDescartadasAvaliador = 1;
  }

  const seenIds = new Set<string>();
  for (const block of extractedRawBlocks) {
    const doc = parseSingleAuroraDocument(block, origemArquivo, true);
    if (doc && !seenIds.has(doc.id)) {
      seenIds.add(doc.id);
      documentos.push(doc);
    }
  }

  return { documentos, secoesDescartadasAvaliador };
}
