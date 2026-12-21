'use client';

import {
  enRatePeriodBlank,
  enRateVariantBlank,
  type EnRatePeriodDraft,
  type EnRateVariantDraft,
} from '@buhuchet/domain';
import { buttonClass, Icon, iconButtonClass, inputClass, linkButtonClass } from '@buhuchet/ui';
import { useT } from '../l10n/provider';

/*
 * «Ставки по датам» в окне ставки единого налога (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213
 * admin/gked-admin.js erPerHtml): периоды с датами и статьёй, у периода варианты — название, ставка или пара
 * «безнал + нал». Проверки и итоговое значение — `enRatePeriodsProblem`, `enRatePeriodsOut` домена.
 */

const small = `${inputClass({ full: false })} min-w-0`;
/** Ставка поля: к числу дописывается « %» (`enRatePct`), в справочнике — не длиннее 40 знаков (схема `EnRatePeriod`). */
const RATE_MAX = 37;
/** Не больше периодов и вариантов, чем принимает сервер (`AdminEnRateGkedForm`, `EnRatePeriod`). */
const PERIODS_MAX = 20;
const VARS_MAX = 10;

export function EnPeriodsFields({
  id,
  periods,
  error,
  onChange,
}: {
  id: string;
  periods: EnRatePeriodDraft[];
  error?: string;
  onChange: (next: EnRatePeriodDraft[]) => void;
}) {
  const t = useT();
  const setPeriod = (i: number, patch: Partial<EnRatePeriodDraft>) =>
    onChange(periods.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const setVariant = (i: number, j: number, patch: Partial<EnRateVariantDraft>) =>
    setPeriod(i, {
      vars: periods[i]!.vars.map((o, k) => (k === j ? { ...o, ...patch } : o)),
    });

  return (
    <div className="col-span-full flex flex-col gap-2" data-en-periods="">
      <span className="text-[12px] font-semibold tracking-[.01em] text-muted">
        {t('pdicts.enrate.per.label')}
      </span>
      <span id={`${id}-per-hint`} className="text-[12px] leading-[1.4] text-muted">
        {t('pdicts.enrate.per.hint')}
      </span>
      {periods.map((p, i) => (
        <div
          key={i}
          className="flex flex-col gap-2 rounded-lg border border-line bg-raised px-2.5 py-2"
          data-en-period={i}
        >
          <div className="flex items-center gap-2">
            <b className="grow text-[13px]">{t('pdicts.enrate.per.title', { n: i + 1 })}</b>
            <button
              type="button"
              className={iconButtonClass('sm')}
              aria-label={t('pdicts.enrate.per.del', { n: i + 1 })}
              title={t('pdicts.enrate.per.del', { n: i + 1 })}
              onClick={() => onChange(periods.filter((_, k) => k !== i))}
            >
              <Icon name="trash" size="sm" />
            </button>
          </div>
          <div className="grid grid-cols-[1fr_1fr_1.4fr] gap-2 max-md:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1 text-[12px] text-muted">
              {t('pdicts.enrate.per.from')}
              <input
                type="date"
                className={small}
                value={p.from}
                data-en-from={i}
                onChange={(e) => setPeriod(i, { from: e.target.value })}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-[12px] text-muted">
              {t('pdicts.enrate.per.to')}
              <input
                type="date"
                className={small}
                value={p.to}
                data-en-to={i}
                onChange={(e) => setPeriod(i, { to: e.target.value })}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-[12px] text-muted max-md:col-span-full">
              {t('pdicts.enrate.per.art')}
              <input
                className={small}
                value={p.art}
                maxLength={200}
                onChange={(e) => setPeriod(i, { art: e.target.value })}
              />
            </label>
          </div>
          <div className="flex flex-col gap-1.5">
            {p.vars.map((o, j) => (
              <div
                key={j}
                className="grid grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,.7fr))_28px] items-center gap-1.5 max-md:grid-cols-[1fr_1fr_1fr_28px]"
                data-en-var={`${i}.${j}`}
              >
                <input
                  className={`${small} max-md:col-span-full`}
                  value={o.n}
                  maxLength={120}
                  placeholder={t('pdicts.enrate.per.var')}
                  aria-label={t('pdicts.enrate.per.var_label')}
                  onChange={(e) => setVariant(i, j, { n: e.target.value })}
                />
                <input
                  className={small}
                  value={o.rate}
                  maxLength={RATE_MAX}
                  placeholder={t('pdicts.enrate.per.rate')}
                  aria-label={t('pdicts.enrate.per.rate')}
                  onChange={(e) => setVariant(i, j, { rate: e.target.value })}
                />
                <input
                  className={small}
                  value={o.cl}
                  maxLength={RATE_MAX}
                  placeholder={t('pdicts.enrate.per.cl')}
                  aria-label={t('pdicts.enrate.per.cl_label')}
                  onChange={(e) => setVariant(i, j, { cl: e.target.value })}
                />
                <input
                  className={small}
                  value={o.ca}
                  maxLength={RATE_MAX}
                  placeholder={t('pdicts.enrate.per.ca')}
                  aria-label={t('pdicts.enrate.per.ca_label')}
                  onChange={(e) => setVariant(i, j, { ca: e.target.value })}
                />
                {p.vars.length > 1 ? (
                  <button
                    type="button"
                    className={iconButtonClass('sm')}
                    aria-label={t('pdicts.enrate.per.var_del')}
                    title={t('pdicts.enrate.per.var_del')}
                    onClick={() => setPeriod(i, { vars: p.vars.filter((_, k) => k !== j) })}
                  >
                    <Icon name="x" size="sm" />
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
            {p.vars.length < VARS_MAX ? (
              <button
                type="button"
                className={`${linkButtonClass()} inline-flex items-center gap-1 self-start text-[13px]`}
                onClick={() => setPeriod(i, { vars: [...p.vars, enRateVariantBlank()] })}
              >
                <Icon name="plus" size="sm" />
                {t('pdicts.enrate.per.var_add')}
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {periods.length < PERIODS_MAX ? (
        <button
          type="button"
          className={`${buttonClass('default', 'sm')} self-start`}
          data-en-add=""
          onClick={() => onChange([...periods, enRatePeriodBlank(periods)])}
        >
          <Icon name="plus" size="sm" />
          {t('pdicts.enrate.per.add')}
        </button>
      ) : null}
      {error ? (
        <div
          id={`${id}-per-err`}
          role="alert"
          className="flex items-start gap-[5px] text-[12px] text-danger"
        >
          <Icon name="alert" size="sm" className="mt-px" />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}
