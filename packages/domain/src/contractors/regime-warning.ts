import type { SingleTaxRateText } from '../dicts/value-guide';
import type { Translate } from '../l10n/texts';
import { SINGLE_TAX_REGIME } from './gked';

/*
 * Режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10; прототип v211
 * modules/report-pick.js: regWarn). Предупреждение в карточке, списке и «Подборе отчётов»; сохранить
 * оно не мешает — решение за бухгалтером. Статьи — по разбору темы «Налоги» от 19.12.2026 (НК в
 * редакции № 145 от 06.08.2026).
 */

/** Основания «Импорт из ЕАЭС» и «Импорт из третьих стран» (прототип RW_IMP). */
export const IMPORT_BASES: readonly string[] = ['importEAEU', 'importOther'];
/** Основание «Экспорт в ЕАЭС» (прототип RW_EXP). */
export const EXPORT_BASES: readonly string[] = ['exportEAEU'];
/** Основания, при которых режим проверяется. */
export const REGIME_WARNING_BASES: readonly string[] = [...IMPORT_BASES, ...EXPORT_BASES];

/** «Патент» (ст. 416 ч. 4 п. 2). */
const PATENT_REGIME = 'РЕЖ-02';
/** «Зона торговли» — налог в зоне торговли с особым режимом (ст. 457 ч. 2). */
const TRADE_ZONE_REGIME = 'РЕЖ-09';
/** Режимы, у которых предупреждение возможно: остальным проверка не нужна. */
export const REGIME_WARNING_REGIMES: readonly string[] = [
  PATENT_REGIME,
  SINGLE_TAX_REGIME,
  TRADE_ZONE_REGIME,
];

/** Контрагент или черновик: тип обслуживания, коды оснований, режимы по порядку, строки ЕНС подбора. */
export interface RegimeWarningSubject {
  kind?: 'regular' | 'oneoff';
  bases: readonly string[];
  regimes: readonly { code: string; name: string }[];
  /** Строки ЕНС, как у «Подбора отчётов» (`PickSubject.enCodes`, прототип pkEn). */
  enCodes: readonly string[];
}

export interface RegimeWarning {
  who: 'import' | 'export';
  /** Название режима в тексте: «Патент», «Единый налог 0,5 %», «Зона торговли». */
  regime: string;
  /** «ст. 416 ч. 4 п. 2». */
  article: string;
  text: string;
}

/**
 * Предупреждение о режиме (прототип regWarn): импорт — патент, единый налог 0,5 % или 0 %, зона
 * торговли; экспорт в ЕАЭС — патент или единый налог 0 %. Проверяются основной и дополнительный режим;
 * ставка единого налога — по строкам ЕНС подбора (текст ставки начинается с «0,5 %» или «0 %»).
 * У разового контрагента — нет.
 */
export function regimeWarning(
  s: RegimeWarningSubject,
  rates: readonly Pick<SingleTaxRateText, 'code' | 'rate'>[],
  t: Translate,
): RegimeWarning | null {
  if (s.kind === 'oneoff') return null;
  const imp = IMPORT_BASES.some((k) => s.bases.includes(k));
  const exp = EXPORT_BASES.some((k) => s.bases.includes(k));
  if (!imp && !exp) return null;
  const regime = (code: string) => s.regimes.find((r) => r.code === code);
  const single = regime(SINGLE_TAX_REGIME);
  const en = single
    ? s.enCodes
        .map((code) => rates.find((r) => r.code === code))
        .filter((r): r is Pick<SingleTaxRateText, 'code' | 'rate'> => !!r)
    : [];
  const enRate = (pct: string) => en.some((r) => r.rate.startsWith(`${pct} %`));
  const hit = (who: 'import' | 'export') => {
    const patent = regime(PATENT_REGIME);
    if (patent) return { regime: patent.name, article: t('cp.rwarn.art.patent') };
    const half = who === 'import' && enRate('0,5');
    if (single && (half || enRate('0'))) {
      return {
        regime: t('cp.rwarn.en', { regime: single.name, pct: half ? '0,5' : '0' }),
        article: t('cp.rwarn.art.en'),
      };
    }
    const zone = who === 'import' ? regime(TRADE_ZONE_REGIME) : undefined;
    return zone ? { regime: zone.name, article: t('cp.rwarn.art.zone') } : null;
  };
  const found = (imp && hit('import')) || null;
  const who = found ? 'import' : 'export';
  const r = found ?? (exp ? hit('export') : null);
  if (!r) return null;
  return {
    who,
    ...r,
    text: t('cp.rwarn.text', { regime: r.regime, who: t(`cp.rwarn.who.${who}`), art: r.article }),
  };
}
