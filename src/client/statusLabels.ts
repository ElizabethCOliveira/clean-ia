import type { AnswerStatus, ValidityStatus } from '../shared/types.js';

export const ANSWER_STATUS_META: Record<
  AnswerStatus,
  {
    label: string;
    shortBadge: string;
    tone: 'supported' | 'pending' | 'neutral';
    textClass: string;
    surfaceClass: string;
    borderClass: string;
  }
> = {
  respondido: {
    label: 'Respondido com fonte',
    shortBadge: 'Fonte encontrada',
    tone: 'supported',
    textClass: 'text-[#166534]',
    surfaceClass: 'bg-[#F0FDF4]',
    borderClass: 'border-[#BBF7D0]',
  },
  esclarecer: {
    label: 'Preciso de uma informação',
    shortBadge: 'Precisa de esclarecimento',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  parcial: {
    label: 'Respondido parcialmente',
    shortBadge: 'Precisa de revisão',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  sem_evidencia: {
    label: 'Informação não localizada',
    shortBadge: 'Precisa de revisão',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  conflito: {
    label: 'Conflito entre fontes',
    shortBadge: 'Precisa de revisão',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  revisao_humana: {
    label: 'Revisão humana necessária',
    shortBadge: 'Precisa de revisão',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  erro_consulta: {
    label: 'Erro na consulta',
    shortBadge: 'Consulta indisponível',
    tone: 'pending',
    textClass: 'text-[#92400E]',
    surfaceClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
};

export const VALIDITY_META: Record<
  ValidityStatus,
  {
    label: string;
    textClass: string;
  }
> = {
  vigente: {
    label: 'Vigente na data consultada',
    textClass: 'text-[#166534]',
  },
  substituido_parcialmente: {
    label: 'Substituído parcialmente — apenas cláusulas compatíveis mantidas',
    textClass: 'text-[#92400E]',
  },
  substituido_integralmente: {
    label: 'Substituído integralmente por versão vigente nesta data',
    textClass: 'text-[#526176]',
  },
  historico: {
    label: 'Histórico — fora da vigência nesta data',
    textClass: 'text-[#526176]',
  },
  futuro: {
    label: 'Futura — ainda não vigente nesta data',
    textClass: 'text-[#92400E]',
  },
};
