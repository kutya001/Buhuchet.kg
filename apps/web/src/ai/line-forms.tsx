import type { AiProposal, AiProposalLine } from '@buhuchet/shared';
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
};
