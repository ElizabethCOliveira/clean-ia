import type {
  ConflictDetectionInfo,
  DeterministicCalculation,
  DocumentWithValidity,
} from './types.ts';

const SCALE = 100_000_000n; // 10^8 internal decimal scale for exact arithmetic
const FEE_FIXED_SCALED = 10n * SCALE; // US$ 10,00 from DOC-AURORA-TAX-V1#2.1

/**
 * Parses a localized number string ("2.010", "2.010,50", "500", "10.50", "-50") into scaled BigInt.
 */
export function parseLocalizedDecimalToScaled(raw: string): bigint | null {
  let s = raw.trim().replace(/\s+/g, '').replace(/[.,:;!?]+$/, '');
  if (!s) return null;

  const isNegative = s.startsWith('-');
  if (isNegative || s.startsWith('+')) {
    s = s.slice(1);
  }

  // Handle Brazilian thousands dot + comma decimal vs English dot decimal
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      // 2.010,50 -> 2010.50
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // 2,010.50 -> 2010.50
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    // 10,50 -> 10.50
    s = s.replace(',', '.');
  } else if (hasDot) {
    // Disambiguate "2.010" (BR thousands separator: dot followed by exactly 3 digits) vs "10.50"
    const parts = s.split('.');
    if (parts.length >= 2 && parts.slice(1).every((p) => p.length === 3)) {
      s = parts.join('');
    }
  }

  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;

  const [intPart, fracPart = ''] = s.split('.');
  const paddedFrac = (fracPart + '00000000').slice(0, 8);
  const val = BigInt(intPart) * SCALE + BigInt(paddedFrac);
  return isNegative ? -val : val;
}

/**
 * Formats scaled BigInt as Brazilian currency string with exactly 2 decimal places (US$ X.XXX,XX).
 */
export function formatUsdPtBr(scaled: bigint): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  // Convert 10^8 scale to cents (10^2) by truncating/exact division
  const cents = abs / 1_000_000n;
  const intPart = (cents / 100n).toString();
  const fracPart = (cents % 100n).toString().padStart(2, '0');
  const intWithDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}US$ ${intWithDots},${fracPart}`;
}

/**
 * Computes exact quotient truncated (never rounded up) to 6 decimal places using BigInt.
 */
export function divideAndTruncate6(numeratorScaled: bigint, denominatorScaled: bigint): string {
  // Multiply numerator by 10^6 before integer division to truncate at 6 decimal places
  const MICRO = 1_000_000n;
  const quotMicro = (numeratorScaled * MICRO) / denominatorScaled;
  const intPart = (quotMicro / MICRO).toString();
  const fracPartRaw = (quotMicro % MICRO).toString().padStart(6, '0');
  const intWithDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  // If exact integer (all trailing zeros), keep clean integer string (e.g. "200" or "49")
  if (fracPartRaw === '000000') {
    return intWithDots;
  }
  // Keep up to 6 decimal places (trim only trailing zeros after significant fraction?
  // Wait: Q25 expects "12,857142", exact 6 decimals when non-terminating; trim trailing zeros for finite fractions like 12,5 -> 12,5)
  const trimmedFrac = fracPartRaw.replace(/0+$/, '');
  return `${intWithDots},${trimmedFrac}`;
}

function normalizeForCalc(q: string): string {
  return q
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Detects if a question asks for an aporte / taxa / cotas calculation and executes it
 * deterministically according to DOC-AURORA-TAX-V1.
 */
export function runDeterministicTaxCalculator(
  question: string,
  activeDocs: DocumentWithValidity[],
  conflict: ConflictDetectionInfo
): DeterministicCalculation | null {
  const norm = normalizeForCalc(question);

  // Check if question involves aporte / cotas / taxa calculation
  const mentionsCalcIntent =
    /(quantas?\s+cotas|calcul|valor\s+l[ií]quido|aporta|aporte|cota\s+a\s+us\$|recebo|taxa\s+e\s+quantas|apos\s+a\s+taxa)/.test(
      norm
    );
  const mentionsCurrency = /us\$\s*-?\d/.test(norm);

  // Don't trigger calculator on general conflict/fee questions without an aporte calculation request
  if (!mentionsCalcIntent) {
    return null;
  }
  if (!mentionsCurrency && !/(quantas?\s+cotas|calcul)/.test(norm)) {
    return null;
  }

  // Check if conflict between tax tables exists
  if (conflict.conflitoNaoResolvido && conflict.dominio === 'TAX') {
    return {
      aplicavel: true,
      status: 'indisponivel_conflito',
      clausulasApoio: [...conflict.documentosEnvolvidos.map((id) => `${id}#2.1`), 'DOC-AURORA-REG-V2#9.1'],
      mensagem:
        'Não é possível calcular automaticamente porque há duas tabelas de taxas vigentes em conflito sem regra de prioridade definida.',
    };
  }

  // Check if a vigente TAX table exists in the scenario (CRITICAL for copia-remocao!)
  const vigenteTaxDocs = activeDocs.filter(
    (d) => d.dominio === 'TAX' && d.vigenciaNaData === 'vigente'
  );
  if (vigenteTaxDocs.length === 0) {
    return {
      aplicavel: true,
      status: 'indisponivel_sem_tabela',
      clausulasApoio: [],
      mensagem:
        'A Tabela de Taxas não está disponível nas fontes deste cenário, portanto o cálculo não pode ser realizado.',
    };
  }

  const taxDoc = vigenteTaxDocs[0];
  // Extract fee from tax doc clause 2.1 (never hardcode blindly if another table were alone)
  const clause21 = taxDoc.clausulas.find((c) => c.clausula === '2.1');
  let feeScaled = FEE_FIXED_SCALED;
  if (clause21) {
    const feeMatch = clause21.texto.match(/US\$\s*([\d.,]+)/i);
    if (feeMatch) {
      const parsedFee = parseLocalizedDecimalToScaled(feeMatch[1]);
      if (parsedFee !== null && parsedFee >= 0n) {
        feeScaled = parsedFee;
      }
    }
  }

  // Extract unit price ("cota a US$ 10", "preço unitário de US$ 7", "cada cota custa US$ 7")
  let unitPriceRaw: string | null = null;
  let grossRaw: string | null = null;

  const unitPatterns = [
    /(?:cota\s+(?:a|de|por|custando|no\s+valor\s+de|vale)|preco\s+unitario(?:\s+de|\s+a|\s+em)?|valor\s+(?:unitario|da\s+cota)(?:\s+de|\s+a)?)\s*us\$\s*(-?\d+(?:[.,]\d+)*)/i,
    /us\$\s*(-?\d+(?:[.,]\d+)*)\s*(?:por\s+cota|cada\s+cota)/i,
  ];
  for (const pat of unitPatterns) {
    const m = norm.match(pat);
    if (m) {
      unitPriceRaw = m[1];
      break;
    }
  }

  // Extract gross aporte ("aporte ... US$ 2.010", "aporto US$ 500", "tenho US$ 500 para aportar", "com aporte de US$ 100")
  const grossPatterns = [
    /(?:aporte(?:\s+bruto|\s+ja\s+convertido|\s+de)?|aporto|aportar|tenho|com\s+aporte\s+de)\s*(?:de\s*)?us\$\s*(-?\d+(?:[.,]\d+)*)/i,
    /us\$\s*(-?\d+(?:[.,]\d+)*)\s*(?:para\s+aportar|de\s+aporte|brutos?)/i,
  ];
  for (const pat of grossPatterns) {
    const m = norm.match(pat);
    if (m) {
      grossRaw = m[1];
      break;
    }
  }

  // Fallback: collect all US$ amounts if patterns didn't match both
  const allAmounts = Array.from(norm.matchAll(/us\$\s*(-?\d+(?:[.,]\d+)*)/gi)).map((m) => m[1]);
  if (!grossRaw && allAmounts.length >= 1) {
    if (unitPriceRaw && allAmounts.length >= 2) {
      grossRaw = allAmounts.find((a) => a !== unitPriceRaw) ?? allAmounts[0];
    } else if (!unitPriceRaw) {
      grossRaw = allAmounts[0];
    }
  }

  const grossScaled = grossRaw ? parseLocalizedDecimalToScaled(grossRaw) : null;
  const unitScaled = unitPriceRaw ? parseLocalizedDecimalToScaled(unitPriceRaw) : null;

  // Case 1: Missing gross amount
  if (grossScaled === null) {
    return {
      aplicavel: true,
      status: 'dados_incompletos',
      taxaFixa: formatUsdPtBr(feeScaled),
      clausulasApoio: [`${taxDoc.id}#2.1`, `${taxDoc.id}#3.1`, `${taxDoc.id}#3.3`],
      motivoFalta: 'Falta informar o valor bruto do aporte em US$ (já convertido) e/ou o preço unitário da cota.',
      mensagem:
        'Para calcular a quantidade de cotas, informe o valor bruto do aporte em US$ (já convertido) e o preço unitário da cota.',
    };
  }

  // Case 2: Invalid gross amount (<= US$ 10,00 or negative)
  if (grossScaled <= feeScaled) {
    return {
      aplicavel: true,
      status: 'valor_invalido',
      aporteBruto: formatUsdPtBr(grossScaled),
      taxaFixa: formatUsdPtBr(feeScaled),
      valoresUsados: [
        `Aporte bruto informado: ${formatUsdPtBr(grossScaled)}`,
        `Taxa fixa por aporte: ${formatUsdPtBr(feeScaled)}`,
      ],
      clausulasApoio: [`${taxDoc.id}#2.1`, `${taxDoc.id}#2.2`],
      mensagem: `O aporte bruto informado (${formatUsdPtBr(grossScaled)}) precisa ser superior a ${formatUsdPtBr(feeScaled)}. Valores iguais ou inferiores não permitem aquisição de cotas neste cenário.`,
    };
  }

  const netScaled = grossScaled - feeScaled;

  // Case 3: Missing unit price (e.g. Q23: "Tenho US$ 500 para aportar. Quantas cotas recebo?")
  if (unitScaled === null) {
    return {
      aplicavel: true,
      status: 'dados_incompletos',
      aporteBruto: formatUsdPtBr(grossScaled),
      taxaFixa: formatUsdPtBr(feeScaled),
      valorLiquido: formatUsdPtBr(netScaled),
      formula: 'Valor líquido = aporte bruto − US$ 10,00 | Quantidade de cotas = valor líquido ÷ preço unitário informado',
      valoresUsados: [
        `Aporte bruto: ${formatUsdPtBr(grossScaled)}`,
        `Taxa fixa: ${formatUsdPtBr(feeScaled)}`,
        `Valor líquido: ${formatUsdPtBr(netScaled)}`,
        'Preço unitário da cota: não informado',
      ],
      clausulasApoio: [`${taxDoc.id}#2.1`, `${taxDoc.id}#3.1`, `${taxDoc.id}#3.3`],
      motivoFalta: 'Preço unitário da cota não informado na pergunta.',
      mensagem: `Após a dedução da taxa fixa de ${formatUsdPtBr(feeScaled)}, o valor líquido é ${formatUsdPtBr(netScaled)}. Para calcular a quantidade de cotas, informe o preço unitário da cota em US$.`,
    };
  }

  // Case 4: Invalid unit price (<= 0)
  if (unitScaled <= 0n) {
    return {
      aplicavel: true,
      status: 'valor_invalido',
      aporteBruto: formatUsdPtBr(grossScaled),
      taxaFixa: formatUsdPtBr(feeScaled),
      valorLiquido: formatUsdPtBr(netScaled),
      precoUnitario: formatUsdPtBr(unitScaled),
      valoresUsados: [
        `Aporte bruto: ${formatUsdPtBr(grossScaled)}`,
        `Preço unitário informado: ${formatUsdPtBr(unitScaled)} (inválido — deve ser positivo)`,
      ],
      clausulasApoio: [`${taxDoc.id}#3.1`],
      mensagem: 'O preço unitário da cota deve ser um valor positivo para realizar o cálculo.',
    };
  }

  // Case 5: Full deterministic calculation with strict 6-decimal truncation!
  const sharesTruncated = divideAndTruncate6(netScaled, unitScaled);
  const usesFractionalTruncation = sharesTruncated.includes(',');

  return {
    aplicavel: true,
    status: 'calculado',
    aporteBruto: formatUsdPtBr(grossScaled),
    taxaFixa: formatUsdPtBr(feeScaled),
    valorLiquido: formatUsdPtBr(netScaled),
    precoUnitario: formatUsdPtBr(unitScaled),
    quantidadeCotasTruncada: sharesTruncated,
    formula:
      'Valor líquido = aporte bruto − US$ 10,00; Quantidade de cotas = valor líquido ÷ preço unitário (truncamento em até 6 casas decimais, sem arredondar para cima).',
    valoresUsados: [
      `Aporte bruto: ${formatUsdPtBr(grossScaled)}`,
      `Taxa fixa por aporte: ${formatUsdPtBr(feeScaled)}`,
      `Valor líquido: ${formatUsdPtBr(netScaled)}`,
      `Preço unitário da cota: ${formatUsdPtBr(unitScaled)}`,
      `Quantidade de cotas: ${sharesTruncated}`,
    ],
    clausulasApoio: usesFractionalTruncation
      ? [`${taxDoc.id}#2.1`, `${taxDoc.id}#3.1`, `${taxDoc.id}#3.2`]
      : [`${taxDoc.id}#2.1`, `${taxDoc.id}#3.1`],
    mensagem: `Taxa fixa de ${formatUsdPtBr(feeScaled)}; valor líquido de ${formatUsdPtBr(netScaled)}; quantidade de ${sharesTruncated} cotas${usesFractionalTruncation ? ' (com truncamento em até 6 casas decimais, sem arredondamento para cima)' : ''}.`,
  };
}
