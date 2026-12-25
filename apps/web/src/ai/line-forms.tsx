import type { AiProposal, AiProposalLine } from '@buhuchet/shared';
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import { ReportLineForm } from './report-line-form';

/** Обычная форма для строки предложения (доработки 25.12.2026, П15): «Дополнить», «Открыть отчёт». */
export interface AiLineFormProps {
  p: AiProposal;
  line: AiProposalLine;
  open: boolean;
  /** Закрыли форму; сохранённая строка придёт с перечитанным предложением (`['ai', 'proposal', id]`). */
  onClose: () => void;
}

/** Вид предложения → форма его строки. Строку закрывает сервер: `takeLineByForm` в методе сохранения. */
export const AI_LINE_FORMS: Readonly<Record<string, ComponentType<AiLineFormProps>>> = {
  rep_done: ReportLineForm,
  cp_new: dynamic(() => import('./new-contractor-line').then((m) => m.NewContractorLine)),
};

/** Одна ждущая строка нового контрагента: ссылка открывает сразу заполненную форму, без таблицы. */
export function directFormLine(p: AiProposal): AiProposalLine | null {
  const [line] = p.lines;
  return p.kind === 'cp_new' &&
    p.lines.length === 1 &&
    p.state === 'wait' &&
    !p.stop &&
    p.limit?.left !== 0 &&
    line?.need
    ? line
    : null;
}
