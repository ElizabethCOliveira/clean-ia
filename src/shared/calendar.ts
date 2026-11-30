import type { DateDivergenceInfo } from './types.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const PT_MONTHS: Record<string, string> = {
  janeiro: '01',
  jan: '01',
  fevereiro: '02',
  fev: '02',
  marco: '03',
  março: '03',
  mar: '03',
  abril: '04',
  abr: '04',
  maio: '05',
  mai: '05',
  junho: '06',
  jun: '06',
  julho: '07',
  jul: '07',
  agosto: '08',
  ago: '08',
  setembro: '09',
  set: '09',
  outubro: '10',
  out: '10',
  novembro: '11',
  nov: '11',
  dezembro: '12',
  dez: '12',
};

const MONTH_NAMES_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

export function isValidCalendarDate(iso: string): boolean {
  if (!ISO_DATE_RE.test(iso)) return false;
  const [yStr, mStr, dStr] = iso.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const daysInMonth = [
    31,
    (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return d <= daysInMonth[m - 1];
}

/**
 * Compares two YYYY-MM-DD calendar dates purely as strings/integers without Date timezone shifts.
 */
export function compareCalendarDates(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function formatCalendarDatePtBr(iso: string | null | undefined): string {
  if (!iso) return 'Sem término definido';
  if (!ISO_DATE_RE.test(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function getCalendarParts(iso: string): { year: string; month: string; day: string } | null {
  if (!isValidCalendarDate(iso)) return null;
  const [year, month, day] = iso.split('-');
  return { year, month, day };
}

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Detects if the user's question mentions a specific reference calendar date that diverges
 * from the selected referenceDate. Carefully ignores acquisition dates (e.g. "comprei em...",
 * "adquiri em...", "com 35 dias da aquisição").
 */
export function detectReferenceDateDivergence(
  question: string,
  selectedReferenceDate: string
): DateDivergenceInfo {
  const base: DateDivergenceInfo = {
    detectada: false,
    dataSelecionadaIso: selectedReferenceDate,
  };

  const selectedParts = getCalendarParts(selectedReferenceDate);
  if (!selectedParts) return base;

  const qNorm = stripDiacritics(question.toLowerCase());

  // Helper to check if a match index is preceded by acquisition verbs/context
  const isAcquisitionContext = (matchIndex: number): boolean => {
    const windowBefore = qNorm.slice(Math.max(0, matchIndex - 45), matchIndex);
    return /(aquisic|adquir|compr|apliquei|aplicac|aportei|aportad|investi|comprei)/.test(
      windowBefore
    );
  };

  // 1. Explicit ISO date: YYYY-MM-DD
  const isoRegex = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = isoRegex.exec(qNorm)) !== null) {
    if (isAcquisitionContext(m.index)) continue;
    const foundIso = `${m[1]}-${m[2]}-${m[3]}`;
    if (isValidCalendarDate(foundIso) && foundIso !== selectedReferenceDate) {
      return {
        detectada: true,
        trechoMencionado: m[0],
        dataMencionadaIso: foundIso,
        dataMencionadaLegivel: formatCalendarDatePtBr(foundIso),
        dataSelecionadaIso: selectedReferenceDate,
        sugestaoAcao: `Usar ${formatCalendarDatePtBr(foundIso)} como data de referência`,
      };
    }
  }

  // 2. Explicit DD/MM/YYYY
  const brDateRegex = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g;
  while ((m = brDateRegex.exec(qNorm)) !== null) {
    if (isAcquisitionContext(m.index)) continue;
    const d = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    const y = m[3];
    const foundIso = `${y}-${mo}-${d}`;
    if (isValidCalendarDate(foundIso) && foundIso !== selectedReferenceDate) {
      return {
        detectada: true,
        trechoMencionado: m[0],
        dataMencionadaIso: foundIso,
        dataMencionadaLegivel: formatCalendarDatePtBr(foundIso),
        dataSelecionadaIso: selectedReferenceDate,
        sugestaoAcao: `Usar ${formatCalendarDatePtBr(foundIso)} como data de referência`,
      };
    }
  }

  // 3. Explicit "DD de <mês> (de YYYY)?" (including "1º de outubro")
  const dayMonthRegex =
    /\b(\d{1,2})(?:º|o)?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(20\d{2}))?\b/g;
  while ((m = dayMonthRegex.exec(qNorm)) !== null) {
    if (isAcquisitionContext(m.index)) continue;
    const day = m[1].padStart(2, '0');
    const month = PT_MONTHS[m[2]];
    const year = m[3] || selectedParts.year;
    if (!month) continue;
    const foundIso = `${year}-${month}-${day}`;
    if (!isValidCalendarDate(foundIso)) continue;
    if (foundIso !== selectedReferenceDate) {
      return {
        detectada: true,
        trechoMencionado: m[0],
        dataMencionadaIso: foundIso,
        dataMencionadaLegivel: formatCalendarDatePtBr(foundIso),
        dataSelecionadaIso: selectedReferenceDate,
        sugestaoAcao: `Usar ${formatCalendarDatePtBr(foundIso)} como data de referência`,
      };
    }
  }

  // 4. Month + year mention: "em agosto de 2026", "para junho de 2027"
  const monthYearRegex =
    /\b(?:em|para|no mes de|durante|a partir de)\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(20\d{2})\b/g;
  while ((m = monthYearRegex.exec(qNorm)) !== null) {
    if (isAcquisitionContext(m.index)) continue;
    const month = PT_MONTHS[m[1]];
    const year = m[2];
    if (!month) continue;
    // Matches selected referenceDate if same year & month (e.g. "Em agosto de 2026" with ref 2026-08-10)
    if (year !== selectedParts.year || month !== selectedParts.month) {
      const suggestedIso = `${year}-${month}-15`;
      const readableMonth = `${MONTH_NAMES_PT[Number(month) - 1]} de ${year}`;
      return {
        detectada: true,
        trechoMencionado: m[0],
        dataMencionadaIso: suggestedIso,
        dataMencionadaLegivel: readableMonth,
        dataSelecionadaIso: selectedReferenceDate,
        sugestaoAcao: `Usar ${formatCalendarDatePtBr(suggestedIso)} (${readableMonth}) como data de referência`,
      };
    }
  }

  return base;
}
