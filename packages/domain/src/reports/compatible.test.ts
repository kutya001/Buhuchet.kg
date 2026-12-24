import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import type { PayerKind, ReportKind } from '../platform-dicts/catalog';
import fixture from './__fixtures__/compatible.json';
import {
  activeSingleTax,
  incompatibilityHelp,
  incompatibilityText,
  typeIncompatibility,
  type Incompatibility,
} from './compatible';

// Эталон — прототип (packages/domain/scripts/oracle-compatible.mjs): compatible на контрагентах demoDB.json и
// придуманных случаях каждой ветки.
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
const types = fixture.types.map((x) => ({
  ...x,
  payer: x.payer as PayerKind,
  kind: x.kind as ReportKind,
}));

describe('Подходит ли вид отчёта контрагенту', () => {
  it.each(fixture.cases.map((c, i) => ({ ...c, i })))('#$i $name — как в прототипе', (c) => {
    const subject = {
      form: { ...c.subject.form, declarationFor: c.subject.form.declarationFor as 'org' | 'ip' },
      regimes: c.subject.regimes,
      singleTax: activeSingleTax(c.subject.assignments),
    };
    const got = Object.fromEntries(
      types.map((type) => {
        const x = typeIncompatibility(type, subject, fixture.rates, fixture.date, t);
        return [type.code, x ? incompatibilityText(x, t) : ''];
      }),
    );
    expect(got).toEqual(c.expected);
  });

  it('снятое назначение единого налога не в счёт', () => {
    expect(
      activeSingleTax([
        {
          reportTypeCode: 'enq',
          endedOn: '2026-09-30',
          enRates: [{ code: 'ЕНС-15', variant: null }],
        },
        { reportTypeCode: 'nds', endedOn: null, enRates: [] },
      ]),
    ).toEqual([]);
  });
});

// Доработки 03.12.2026, часть А, П1 (прототип v188 core/reference.js `compatHelp`): причина развёрнуто и
// что сделать — в «Подборе отчётов», в подсказке строки «Массово назначить» и штриховке «Кто что сдаёт».
describe('«Почему не подходит и что сделать» — как compatHelp прототипа', () => {
  const type = { shortName: 'НДС', regimes: ['Общий режим', 'Единый налог'] };

  it('вид для организаций у ИП и вид для ИП у организации — назначить другой ЕНД', () => {
    expect(incompatibilityHelp({ reason: 'for_ip' }, type, t)).toEqual({
      why: 'Этот вид — для организаций, а контрагент — ИП.',
      todo: 'назначьте «ЕНД для ИП».',
    });
    expect(incompatibilityHelp({ reason: 'for_org' }, type, t)).toEqual({
      why: 'Этот вид — для ИП, а контрагент — организация.',
      todo: 'назначьте «ЕНД для организаций».',
    });
  });

  it('(прототип v218) вид не ЕНД не той формы собственности — кто сдаёт, без совета назначить ЕНД', () => {
    const ip = { code: 'ФС-10', name: 'ИП', declarationFor: 'ip' as const };
    const llc = { code: 'ФС-01', name: 'ОсОО', declarationFor: 'org' as const };
    const why = (code: string, payer: PayerKind, form: typeof ip | typeof llc) =>
      typeIncompatibility(
        { code, payer, kind: 'cross', regimes: [] },
        { form, regimes: [], singleTax: [] },
        [],
        '2026-12-24',
        t,
      )!;
    const farm = why('sh4', 'org', ip);
    expect(incompatibilityText(farm, t)).toBe(
      'Сдают только организации, у контрагента форма собственности «ИП»',
    );
    const todo =
      'ничего — этот отчёт контрагенту не нужен. Если форма собственности указана неверно, исправьте её в карточке — «Изменить» → «Форма собственности».';
    expect(incompatibilityHelp(farm, type, t)).toEqual({
      why: 'Этот вид — для организаций, а контрагент — ИП.',
      todo,
    });
    const self = why('pipm', 'ip', llc);
    expect(incompatibilityText(self, t)).toBe(
      'Сдают только ИП, у контрагента форма собственности «ОсОО»',
    );
    expect(incompatibilityHelp(self, type, t)).toEqual({
      why: 'Этот вид — для ИП, а контрагент — организация.',
      todo,
    });
    expect(why('endo', 'org', ip)).toEqual({ reason: 'for_ip' });
    expect(why('endi', 'ip', llc)).toEqual({ reason: 'for_org' });
  });

  it('режим: режимы вида через запятую, режимы контрагента через «+», что сделать — сменить режим в карточке', () => {
    expect(
      incompatibilityHelp(
        { reason: 'regime', regimes: ['Патент', 'Налог на основе обязательного патента'] },
        type,
        t,
      ),
    ).toEqual({
      why: 'Вид «НДС» сдают на режиме: Общий режим, Единый налог. У контрагента режим «Патент + Налог на основе обязательного патента», поэтому назначить его нельзя.',
      todo: 'если контрагент перешёл на другой режим или ведёт второй, укажите это в карточке — «Изменить» → «Налоговый режим» или «Дополнительный режим»; после сохранения вид станет доступен.',
    });
  });

  it('остальные причины — краткая причина с точкой и «ничего — этот отчёт не нужен»', () => {
    const todo =
      'ничего — этот отчёт контрагенту не нужен; он станет доступен, если режим или ставка изменятся.';
    for (const x of [
      { reason: 'declaration_regime', regime: 'Патент' },
      { reason: 'declaration_farm' },
      { reason: 'declaration_zero', rates: ['ЕНС-0'] },
    ] satisfies Incompatibility[]) {
      expect(incompatibilityHelp(x, type, t)).toEqual({
        why: `${incompatibilityText(x, t)}.`,
        todo,
      });
    }
  });
});
