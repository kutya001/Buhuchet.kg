'use client';

import { gkedFitOf, type FirstMonthMode, type TariffPeriod } from '@buhuchet/domain';
import {
  ActPill,
  buttonClass,
  Field,
  Icon,
  iconButtonClass,
  inputClass,
  Note,
  Segments,
} from '@buhuchet/ui';
import { type Catalog } from '../dicts/dicts-data';
import { useT } from '../l10n/provider';
import { type ContractorDraft } from './contractor-form-model';

/* Части формы «Новый контрагент»: «Сдаёт отчёты», подсказки ГКЭД, плата за обслуживание (разделено из contractor-form.tsx, аудит 06.12, Н-34). */
/** «Сдаёт отчёты» (прототип cfTypes): выбранные виды с причиной подбора, «Подобрать отчёты», «Добавить отчёт». */
export function ReportsBlock({
  id,
  catalog,
  sel,
  auto,
  why,
  error,
  ready,
  onPick,
  onAdd,
  onRemove,
}: {
  id: string;
  catalog: Catalog;
  sel: readonly string[];
  auto: boolean;
  why: (code: string) => string;
  error: string | undefined;
  ready: boolean;
  onPick: () => void;
  onAdd: () => void;
  onRemove: (code: string) => void;
}) {
  const t = useT();
  return (
    <Field id={id} label={t('cp.form.types')} required full error={error}>
      {(control) => (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1.5" data-cp-types="">
            {sel.length ? (
              sel.map((code) => {
                const x = catalog.type(code);
                return (
                  <div
                    key={code}
                    data-cp-type={code}
                    className="flex items-center gap-2 rounded-md border border-line bg-raised py-[7px] pr-2 pl-3"
                  >
                    <div className="min-w-0 grow">
                      <b>{x?.shortName ?? code}</b>{' '}
                      {x ? <ActPill act={x.act} label={t(`report.act.${x.act}`)} /> : null}{' '}
                      <span className="text-muted">
                        {x ? catalog.authority(x.authorityCode) : ''}
                      </span>
                      <div className="mt-px text-[12px] text-muted">
                        {why(code) || t('cp.form.types_manual')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={iconButtonClass('sm')}
                      title={t('cp.form.types_remove', { name: x?.shortName ?? code })}
                      aria-label={t('cp.form.types_remove', { name: x?.shortName ?? code })}
                      onClick={() => onRemove(code)}
                    >
                      <Icon name="x" size="sm" />
                    </button>
                  </div>
                );
              })
            ) : (
              <span className="text-faint">{t('cp.form.types_none')}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              {...control}
              type="button"
              className={buttonClass('cta', 'sm')}
              disabled={!ready}
              data-cp-pick=""
              onClick={onPick}
            >
              <Icon name="list" size="sm" />
              {t('cp.form.pick_btn')}
            </button>
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              disabled={!ready}
              data-cp-pick-one=""
              onClick={onAdd}
            >
              <Icon name="plus" size="sm" />
              {t('cp.form.add_btn')}
            </button>
          </div>
          {auto ? (
            <span className="flex items-start gap-1.5 text-[12px] text-muted">
              <Icon name="info" size="sm" />
              {t('cp.form.types_auto')}
            </span>
          ) : null}
        </div>
      )}
    </Field>
  );
}

/** Обязательные по подбору, но не выбранные (прототип cfMissing) — с кнопкой «Добавить». */
export function MissingNote({
  catalog,
  missing,
  onAdd,
}: {
  catalog: Catalog;
  missing: readonly string[];
  onAdd: (codes: string[]) => void;
}) {
  const t = useT();
  if (!missing.length) return null;
  return (
    <Note>
      <div className="flex flex-wrap items-center gap-2" data-cp-missing="">
        <span className="grow">
          {t('cp.form.missing', {
            names: missing.map((c) => catalog.type(c)?.shortName ?? c).join(', '),
          })}
        </span>
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() => onAdd([...missing])}
        >
          {t('btn.add')}
        </button>
      </div>
    </Note>
  );
}

/** «Подходит по ГКЭД: … · не выбраны: …» (прототип gkFitHint) — подключённые виды с перечнем ГКЭД. */
export function GkedFitHint({
  catalog,
  sel,
  connected,
  subject,
  index,
}: {
  catalog: Catalog;
  sel: readonly string[];
  connected: readonly string[];
  subject: Parameters<typeof gkedFitOf>[1];
  index: Parameters<typeof gkedFitOf>[2];
}) {
  const t = useT();
  if (!subject.gked && !subject.gkedExtra.length) return null;
  const fit = catalog.types.filter(
    (x) => connected.includes(x.code) && (gkedFitOf(x.gked, subject, index).fit ?? []).length > 0,
  );
  if (!fit.length) return null;
  const miss = fit.filter((x) => !sel.includes(x.code));
  return (
    <span className="flex items-start gap-1.5 text-[12px] text-muted" data-cp-gked-fit="">
      <Icon name="check" size="sm" />
      <span>
        {t('cp.form.gked_fit', { names: fit.map((x) => x.shortName).join(', ') })}
        {miss.length
          ? t('cp.form.gked_fit_miss', { names: miss.map((x) => x.shortName).join(', ') })
          : ''}
      </span>
    </span>
  );
}

/** Стоимость обслуживания: сумма, «в месяц / в год» и «Первый неполный месяц». */
export function FeeFields({
  id,
  d,
  error,
  onChange,
}: {
  id: string;
  d: ContractorDraft;
  error: string | undefined;
  onChange: (patch: Partial<ContractorDraft>) => void;
}) {
  const t = useT();
  return (
    <>
      <Field
        id={id}
        label={t('cp.form.fee')}
        required
        error={error}
        hint={d.period === 'Y' ? t('cp.form.fee_year_hint') : undefined}
      >
        {(control) => (
          <div className="flex flex-nowrap items-center gap-2">
            <input
              {...control}
              className={inputClass({ mono: true })}
              value={d.fee}
              inputMode="decimal"
              data-cp-field="fee"
              onChange={(e) => onChange({ fee: e.target.value })}
            />
            <div className="flex-none whitespace-nowrap">
              <Segments<TariffPeriod>
                label={t('cp.form.fee_period')}
                options={[
                  { value: 'M', label: t('cp.form.fee.month') },
                  { value: 'Y', label: t('cp.form.fee.year') },
                ]}
                value={d.period}
                onChange={(v) => onChange({ period: v })}
              />
            </div>
          </div>
        )}
      </Field>
      {d.period === 'M' ? (
        <Field id={`${id}-first`} label={t('cp.form.first')}>
          {(control) => (
            <select
              {...control}
              className={`${inputClass()} cursor-pointer`}
              value={d.firstMonth}
              data-cp-field="first"
              onChange={(e) => onChange({ firstMonth: e.target.value as FirstMonthMode })}
            >
              {(['full', 'prorate', 'next'] as const).map((m) => (
                <option key={m} value={m}>
                  {t(`cp.form.first.${m}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <div />
      )}
    </>
  );
}
