import type { Translate } from '../l10n/translate';

/**
 * Запись сделана передачей дел (версия 223, П3; прототип modules/handover.js: «Ответственный: … → … (передача
 * дел)»): поле `handover` записи истории — пометка в конце строки.
 */
export function withHandover(
  t: Translate,
  changes: readonly { field: string; to?: unknown }[],
  text: string,
): string {
  return text && changes.some((c) => c.field === 'handover' && c.to === true)
    ? t('hist.handover', { text })
    : text;
}
