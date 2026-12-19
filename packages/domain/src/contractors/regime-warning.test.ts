import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import { regimeWarning, type RegimeWarningSubject } from './regime-warning';

const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);

const PATENT = { code: 'РЕЖ-02', name: 'Патент' };
const EN = { code: 'РЕЖ-03', name: 'Единый налог' };
const ZONE = { code: 'РЕЖ-09', name: 'Зона торговли' };
const ONR = { code: 'РЕЖ-01', name: 'ОНР' };
const RATES = [
  { code: 'ЕНС-01', rate: '0,5 %' },
  { code: 'ЕНС-04', rate: '4 % безнал + 6 % нал' },
  { code: 'ЕНС-13', rate: '0 % с 01.08.2026 по 31.07.2031, 1 % с 01.08.2031' },
  { code: 'ЕНС-15', rate: '0 %' },
];

const subject = (o: Partial<RegimeWarningSubject>): RegimeWarningSubject => ({
  kind: 'regular',
  bases: [],
  regimes: [],
  enCodes: [],
  ...o,
});

describe('режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10; прототип v211 regWarn)', () => {
  it('импорт из ЕАЭС или из третьих стран и патент — ст. 416', () => {
    for (const base of ['importEAEU', 'importOther']) {
      const w = regimeWarning(subject({ bases: [base], regimes: [PATENT] }), RATES, t);
      expect(w).toEqual({
        who: 'import',
        regime: 'Патент',
        article: 'ст. 416 ч. 4 п. 2',
        text: 'Режим «Патент» не подходит импортёру (ст. 416 ч. 4 п. 2 НК). Проверьте режим или основание',
      });
    }
  });

  it('импорт и единый налог 0,5 % или 0 % — ст. 423; ставка по строкам ЕНС подбора', () => {
    const half = regimeWarning(
      subject({ bases: ['importOther'], regimes: [EN], enCodes: ['ЕНС-01'] }),
      RATES,
      t,
    );
    expect(half?.text).toBe(
      'Режим «Единый налог 0,5 %» не подходит импортёру (ст. 423 ч. 1 п. 1 «а» и ч. 8 НК). Проверьте режим или основание',
    );
    const zero = regimeWarning(
      subject({ bases: ['importEAEU'], regimes: [EN], enCodes: ['ЕНС-04', 'ЕНС-13'] }),
      RATES,
      t,
    );
    expect(zero?.regime).toBe('Единый налог 0 %');
    // 4 % — не предупреждение
    expect(
      regimeWarning(
        subject({ bases: ['importEAEU'], regimes: [EN], enCodes: ['ЕНС-04'] }),
        RATES,
        t,
      ),
    ).toBeNull();
  });

  it('импорт и зона торговли — ст. 457; основной или дополнительный режим', () => {
    const w = regimeWarning(subject({ bases: ['importEAEU'], regimes: [ONR, ZONE] }), RATES, t);
    expect(w?.article).toBe('ст. 457 ч. 2');
    expect(w?.regime).toBe('Зона торговли');
  });

  it('экспорт в ЕАЭС: патент и единый налог 0 % — да, 0,5 % и зона торговли — нет', () => {
    const p = regimeWarning(subject({ bases: ['exportEAEU'], regimes: [PATENT] }), RATES, t);
    expect(p?.who).toBe('export');
    expect(p?.text).toContain('не подходит экспортёру (ст. 416 ч. 4 п. 2 НК)');
    const zero = regimeWarning(
      subject({ bases: ['exportEAEU'], regimes: [EN], enCodes: ['ЕНС-15'] }),
      RATES,
      t,
    );
    expect(zero?.regime).toBe('Единый налог 0 %');
    expect(
      regimeWarning(
        subject({ bases: ['exportEAEU'], regimes: [EN], enCodes: ['ЕНС-01'] }),
        RATES,
        t,
      ),
    ).toBeNull();
    expect(regimeWarning(subject({ bases: ['exportEAEU'], regimes: [ZONE] }), RATES, t)).toBeNull();
  });

  it('импорт важнее экспорта; без оснований, с ОНР и у разового — нет', () => {
    const both = regimeWarning(
      subject({ bases: ['exportEAEU', 'importOther'], regimes: [PATENT] }),
      RATES,
      t,
    );
    expect(both?.who).toBe('import');
    // экспорт при импорте с неподходящим только экспорту режимом: 0 % у импортёра тоже ст. 423
    const exportOnly = regimeWarning(
      subject({ bases: ['exportEAEU', 'importEAEU'], regimes: [ONR] }),
      RATES,
      t,
    );
    expect(exportOnly).toBeNull();
    expect(regimeWarning(subject({ regimes: [PATENT] }), RATES, t)).toBeNull();
    expect(regimeWarning(subject({ bases: ['importEAEU'], regimes: [ONR] }), RATES, t)).toBeNull();
    expect(
      regimeWarning(
        subject({ kind: 'oneoff', bases: ['importEAEU'], regimes: [PATENT] }),
        RATES,
        t,
      ),
    ).toBeNull();
  });

  it('строки ЕНС без режима «Единый налог» не проверяются', () => {
    expect(
      regimeWarning(
        subject({ bases: ['importEAEU'], regimes: [ONR], enCodes: ['ЕНС-15'] }),
        RATES,
        t,
      ),
    ).toBeNull();
  });
});
