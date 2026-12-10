import type { ContractorService } from '@buhuchet/shared';
import type { Translate } from '../l10n/translate';

/**
 * Периоды обслуживания словами с месяцами «Без обслуживания» (доработки 10.12.2026, блок 3; прототип v202
 * core/org.js `periodsText`): «01.2026–…; без обслуживания: 11.2026, 01.2027».
 */
export function servicePeriodsText(
  t: Translate,
  s: Pick<ContractorService, 'periodsText' | 'offMonths'>,
): string {
  if (!s.offMonths.length) return s.periodsText;
  const months = s.offMonths.map((m) => `${m.slice(5, 7)}.${m.slice(0, 4)}`).join(', ');
  return t('svc.periods_off', { text: s.periodsText, months });
}
