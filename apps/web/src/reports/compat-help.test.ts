import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { compatText, pickHelp } from './compat-help';

const t = makeTranslate(defaultUiTexts());
const type = { shortName: 'ЕНД', regimes: ['Общий режим'] };

// Доработки 03.12.2026, часть А, П1 (прототип v188 `compatHelp`, `compatTxt`, `pkDescHtml`).
describe('«Почему не подходит и что сделать»', () => {
  it('причина правила — развёрнуто, одной строкой для подсказки — «… Что сделать: …»', () => {
    const help = pickHelp('Для ИП назначается «ЕНД для ИП»', { reason: 'for_ip' }, type, t);
    expect(help).toEqual({
      why: 'Этот вид — для организаций, а контрагент — ИП.',
      todo: 'назначьте «ЕНД для ИП».',
    });
    expect(compatText(help, t)).toBe(
      'Этот вид — для организаций, а контрагент — ИП. Что сделать: назначьте «ЕНД для ИП».',
    );
  });

  it('иная причина подбора — её текст и «ничего — этот отчёт контрагенту не нужен»', () => {
    expect(pickHelp('Не для этой формы собственности', undefined, type, t)).toEqual({
      why: 'Не для этой формы собственности.',
      todo: 'ничего — этот отчёт контрагенту не нужен.',
    });
  });
});
